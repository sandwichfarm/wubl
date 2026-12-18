//! All positions use the project's 48 kHz clock, including on 44.1 kHz hardware.
use crossbeam_queue::ArrayQueue;
use serde::Deserialize;
use std::sync::{
    atomic::{AtomicU64, Ordering::Relaxed},
    Arc,
};

pub const RATE: u64 = 48_000;
pub const B: usize = 512;
/// Ring layout by capacity, as @wubl/engine's mix.ts: one ring per track
/// (groups are tracks), one per return, then the master chain's output.
pub const TRACKS: usize = 64;
pub const RETURNS: usize = 8;
pub const RINGS: usize = TRACKS + RETURNS + 1;
// The mixer itself only needs the `direct` mask; the index documents the layout and the tests use it.
#[allow(dead_code)]
pub const MASTER_RING: usize = RINGS - 1;
const SLOTS: usize = 32;
pub type Stereo = [f32; 2];
pub type Samples = [f32; B * 2];
const LISTEN_BLOCKS: usize = (12 * RATE as usize).div_ceil(B);

pub struct ListenBlock {
    pub id: u32,
    pub frame: u64,
    pub raw: bool,
    pub samples: Samples,
}

struct Listen {
    block: ListenBlock,
    remaining: usize,
    track: Option<usize>,
}

pub struct Block {
    pub track: usize,
    pub at: u64,
    pub epoch: u64,
    pub samples: Samples,
}

/// Fixed-size arrays longer than serde's built-in 32, read as a list of exactly N.
fn fixed<'de, D, T, const N: usize>(d: D) -> Result<[T; N], D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    let v = Vec::<T>::deserialize(d)?;
    let n = v.len();
    v.try_into()
        .map_err(|_| serde::de::Error::invalid_length(n, &"one value per ring"))
}

fn all_direct() -> [u8; RINGS] {
    [1; RINGS]
}

// Fixed arrays, not boxes: a command is dropped inside the realtime callback, which must not free memory.
#[allow(clippy::large_enum_variant)]
#[derive(Deserialize, Debug)]
#[serde(tag = "t", rename_all = "camelCase", deny_unknown_fields)]
pub enum Command {
    Gains {
        #[serde(deserialize_with = "fixed")]
        gains: [f32; RINGS * 2],
        master: f32,
        /// Per ring: 1 = mixed with its gains, 0 = metered only (the shell
        /// summed it into a group or into MASTER_RING).
        #[serde(default = "all_direct", deserialize_with = "fixed")]
        direct: [u8; RINGS],
    },
    ExpectTracks {
        #[serde(deserialize_with = "fixed")]
        mask: [u8; RINGS],
    },
    Quiet {
        until: u64,
        #[serde(default)]
        reset: bool,
    },
    Click {
        at: u64,
        accent: bool,
    },
    Horizon {
        ms: Option<u32>,
    },
    Flush,
    Listen {
        id: u32,
        track: Option<usize>,
        frame: u64,
        blocks: usize,
    },
    Input {
        arm: bool,
        /// An input's id, or the system default.
        #[serde(default)]
        device: Option<String>,
    },
    /// Hand the Push MIDI ports to the studio's Web MIDI session.
    ReservePush {
        on: bool,
    },
    /// The person asked to hear the output: lift the system's mute, or a volume of 0.
    Unmute,
    Output {
        /// An output's id, or the system default.
        device: Option<String>,
    },
}

#[derive(Clone, Copy)]
pub struct Report {
    pub frame: u64,
    pub target: u64,
    pub restart: u64,
    pub horizon: u32,
    pub peaks: [f32; RINGS],
    pub master: Stereo,
    pub starved: [u64; RINGS],
    pub delay: u64,
    pub callbacks: u64,
    pub late: u64,
    pub onset: u64,
    pub margin: i64,
    pub max_micros: u64,
    pub buffer: usize,
}

// Arrays longer than 32 have no derived Default.
impl Default for Report {
    fn default() -> Self {
        Self {
            frame: 0,
            target: 0,
            restart: 0,
            horizon: 0,
            peaks: [0.; RINGS],
            master: [0.; 2],
            starved: [0; RINGS],
            delay: 0,
            callbacks: 0,
            late: 0,
            onset: 0,
            margin: 0,
            max_micros: 0,
            buffer: 0,
        }
    }
}

pub struct Pipes {
    /// Events in order (quiet, click, flush). A full queue drops the newest and counts it in `lost`.
    pub commands: ArrayQueue<Command>,
    /// State: only the newest gains, expected tracks and horizon lock matter, so each kind keeps one slot and a
    /// newer command replaces an older one the callback has not taken yet. A burst of edits (two state commands
    /// each) can never fill a queue, and before this a full queue ended the audio process.
    pub gains: ArrayQueue<Command>,
    pub expect: ArrayQueue<Command>,
    pub horizon: ArrayQueue<Command>,
    pub blocks: ArrayQueue<Block>,
    pub reports: ArrayQueue<Report>,
    pub capture: ArrayQueue<Samples>,
    pub listen: ArrayQueue<ListenBlock>,
    pub midi: ArrayQueue<(u64, u8, u8)>,
    pub dropped: AtomicU64,
    pub lost: AtomicU64,
    pub frame: AtomicU64,
}
impl Pipes {
    #[cfg(test)]
    pub fn new() -> Arc<Self> {
        Self::starting(0)
    }
    /// Pipes for a clock that starts at `frame` (a restarted engine carries on where the last one stopped).
    pub fn starting(frame: u64) -> Arc<Self> {
        Arc::new(Self {
            commands: ArrayQueue::new(256),
            gains: ArrayQueue::new(1),
            expect: ArrayQueue::new(1),
            horizon: ArrayQueue::new(1),
            blocks: ArrayQueue::new(256),
            reports: ArrayQueue::new(32),
            capture: ArrayQueue::new(16),
            listen: ArrayQueue::new(16),
            midi: ArrayQueue::new(256),
            dropped: AtomicU64::new(0),
            lost: AtomicU64::new(0),
            frame: AtomicU64::new(aligned(frame)),
        })
    }
    /// Queue a command for the callback. Never fails: state replaces state, and a full event queue loses the event.
    pub fn command(&self, cmd: Command) {
        let slot = match cmd {
            Command::Gains { .. } => &self.gains,
            Command::ExpectTracks { .. } => &self.expect,
            Command::Horizon { .. } => &self.horizon,
            _ => {
                if self.commands.push(cmd).is_err() {
                    self.lost.fetch_add(1, Relaxed);
                }
                return;
            }
        };
        // The replaced command is dropped here, on the reader thread, not in the callback.
        let _ = slot.force_push(cmd);
    }
}

// One slot per track and absolute block. A missing tag always reads silence.
struct Slot {
    at: u64,
    samples: Samples,
}

pub struct Mixer {
    pub pipes: Arc<Pipes>,
    slots: Vec<Slot>,
    gains: [f32; RINGS * 2],
    master: f32,
    direct: [u8; RINGS],
    expected: [u8; RINGS],
    listen: Option<Listen>,
    seen: [bool; RINGS],
    epoch: u64,
    quiet: u64,
    clicks: Vec<(u64, bool)>,
    waves: [[f32; 1200]; 2],
    report: Report,
    last_signal: u64,
    missed: [bool; RINGS],
    last_miss: u64,
    /// When the horizon last grew: under continuous starvation it keeps growing (every 1024 frames) up to its cap,
    /// where waiting for a quiet gap between misses left it stuck at its first step.
    last_raise: u64,
    lock: Option<u32>,
    // Fractional hardware rate conversion state survives variable callback sizes.
    phase: u64,
    previous: Stereo,
    current: Stereo,
}

fn aligned(frame: u64) -> u64 {
    frame.div_ceil(B as u64) * B as u64
}

impl Mixer {
    pub fn new(pipes: Arc<Pipes>) -> Self {
        let waves = std::array::from_fn(|accent| {
            std::array::from_fn(|i| {
                let t = i as f64 / RATE as f64;
                let (hz, gain) = if accent == 1 {
                    (1760., 0.5)
                } else {
                    (1320., 0.32)
                };
                ((std::f64::consts::TAU * hz * t).sin() * (-t / 0.0035).exp() * gain) as f32
            })
        });
        // A restarted engine carries the clock on from where the last one stopped (Pipes::starting).
        let start = pipes.frame.load(Relaxed);
        Self {
            pipes,
            slots: (0..SLOTS * RINGS)
                .map(|_| Slot {
                    at: u64::MAX,
                    samples: [0.; B * 2],
                })
                .collect(),
            gains: [0.; RINGS * 2],
            master: 1.,
            direct: [1; RINGS],
            expected: [0; RINGS],
            listen: None,
            seen: [false; RINGS],
            epoch: 0,
            quiet: 0,
            clicks: Vec::with_capacity(64),
            waves,
            last_signal: start,
            report: Report {
                frame: start,
                horizon: 40,
                ..Default::default()
            },
            missed: [false; RINGS],
            last_miss: start,
            last_raise: start,
            lock: None,
            phase: 0,
            previous: [0.; 2],
            current: [0.; 2],
        }
    }

    fn control(&mut self, c: Command) {
        match c {
            Command::Gains {
                gains,
                master,
                direct,
            } => {
                self.gains = gains;
                self.master = master;
                self.direct = direct;
            }
            Command::ExpectTracks { mask } => self.expected = mask,
            Command::Quiet { until, reset } => {
                self.quiet = if reset { until } else { self.quiet.max(until) }
            }
            Command::Click { at, accent } => {
                if at.saturating_add(1200) > self.report.frame
                    && self.clicks.len() < 64
                    && !self.clicks.iter().any(|c| c.0 == at)
                {
                    self.clicks.push((at, accent));
                }
            }
            Command::Listen {
                id,
                track,
                frame,
                blocks,
            } => {
                self.listen = (blocks > 0
                    && blocks <= LISTEN_BLOCKS
                    && frame <= u64::MAX - B as u64 * LISTEN_BLOCKS as u64
                    && track.is_none_or(|t| t < RINGS))
                .then(|| Listen {
                    block: ListenBlock {
                        id,
                        frame: aligned(self.report.frame.max(frame)),
                        raw: false,
                        samples: [0.; B * 2],
                    },
                    remaining: blocks,
                    track,
                });
            }
            Command::Flush => {
                self.listen = None;
                self.epoch += 1;
                self.seen.fill(false);
                self.missed.fill(false);
                for slot in &mut self.slots {
                    slot.at = u64::MAX;
                }
                self.clicks.clear();
                self.previous = [0.; 2];
                self.current = [0.; 2];
            }
            Command::Horizon { ms } => self.lock = ms.map(|v| v.clamp(1, 150)),
            // Handled by the control threads, never the audio callback.
            Command::Input { .. }
            | Command::Output { .. }
            | Command::Unmute
            | Command::ReservePush { .. } => {}
        }
    }

    fn accept(&mut self, b: Block) {
        let now = self.report.frame;
        if b.epoch != self.epoch
            || b.track >= RINGS
            || !b.at.is_multiple_of(512)
            || b.at >= now / 512 * 512 + (B * SLOTS) as u64
        {
            return;
        }
        self.report.margin = b.at as i64 - now as i64;
        if b.at < now {
            self.report.late += 1;
        }
        if b.at + 512 <= now {
            return;
        }
        let slot = &mut self.slots[b.track * SLOTS + (b.at as usize / B) % SLOTS];
        if slot.at == b.at {
            return;
        }
        slot.at = b.at;
        slot.samples = b.samples;
        self.seen[b.track] = true;
    }

    fn next(&mut self) -> Stereo {
        let f = self.report.frame;
        let offset = f as usize % B;
        let index = (f as usize / B) % SLOTS;
        let mut sum = [0.0f32; 2];
        for t in 0..RINGS {
            let slot = &self.slots[t * SLOTS + index];
            if slot.at != f - offset as u64 {
                if self.expected[t] != 0 && self.seen[t] && f >= self.quiet && !self.missed[t] {
                    self.report.starved[t] += 1;
                    self.missed[t] = true;
                }
                continue;
            }
            let metered_only = self.direct[t] == 0;
            for (ch, s) in sum.iter_mut().enumerate() {
                let x = slot.samples[offset * 2 + ch] * self.gains[t * 2 + ch];
                self.report.peaks[t] = self.report.peaks[t].max(x.abs());
                if !metered_only {
                    *s += x;
                }
            }
        }
        let mut click = 0.;
        for &(at, accent) in &self.clicks {
            if f >= at && f - at < 1200 {
                click += self.waves[accent as usize][(f - at) as usize];
            }
        }
        for (i, s) in sum.iter_mut().enumerate() {
            let v = *s * self.master + click;
            self.report.master[i] = self.report.master[i].max(v.abs());
            *s = v.clamp(-1., 1.);
            if s.abs() > 0.001 {
                if f.saturating_sub(self.last_signal) > 4096 {
                    self.report.onset = f;
                }
                self.last_signal = f;
            }
        }
        self.capture_output(f, index, offset, sum);
        self.report.frame += 1;
        if self.report.frame.is_multiple_of(128) {
            self.clicks.retain(|c| c.0.saturating_add(1200) > f);
            self.missed.fill(false);
        }
        sum
    }

    fn capture_output(&mut self, frame: u64, index: usize, offset: usize, output: Stereo) {
        let Some(listen) = &mut self.listen else {
            return;
        };
        if frame < listen.block.frame {
            return;
        }
        let stereo = if let Some(track) = listen.track {
            let slot = &self.slots[track * SLOTS + index];
            listen.block.raw = self.direct[track] == 0;
            if slot.at == frame - offset as u64 {
                let left = slot.samples[offset * 2];
                let right = slot.samples[offset * 2 + 1];
                if listen.block.raw {
                    [left, right]
                } else {
                    [
                        left * self.gains[track * 2],
                        right * self.gains[track * 2 + 1],
                    ]
                }
            } else {
                [0.; 2]
            }
        } else {
            output
        };
        listen.block.samples[offset * 2..offset * 2 + 2].copy_from_slice(&stereo);
        if offset + 1 == B {
            let next = ListenBlock {
                id: listen.block.id,
                frame: listen.block.frame + B as u64,
                raw: false,
                samples: [0.; B * 2],
            };
            let _ = self
                .pipes
                .listen
                .force_push(std::mem::replace(&mut listen.block, next));
            listen.remaining -= 1;
            if listen.remaining == 0 {
                self.listen = None;
            }
        }
    }

    // One callback. All queues and mix storage are allocated before stream start.
    pub fn render<T: cpal::Sample + cpal::FromSample<f32>>(
        &mut self,
        out: &mut [T],
        channels: usize,
        rate: u64,
        delay: u64,
    ) {
        let start = std::time::Instant::now();
        let state = [
            self.pipes.gains.pop(),
            self.pipes.expect.pop(),
            self.pipes.horizon.pop(),
        ];
        for cmd in state.into_iter().flatten() {
            self.control(cmd);
        }
        for _ in 0..256 {
            let Some(cmd) = self.pipes.commands.pop() else {
                break;
            };
            self.control(cmd);
        }
        for _ in 0..128 {
            let Some(block) = self.pipes.blocks.pop() else {
                break;
            };
            self.accept(block);
        }
        let old = self.report.frame;
        let prior = self.report.starved;
        for frame in out.chunks_exact_mut(channels) {
            let stereo = if rate == RATE {
                self.next()
            } else {
                self.phase += RATE;
                while self.phase >= rate {
                    self.phase -= rate;
                    self.previous = self.current;
                    self.current = self.next();
                }
                let x = self.phase as f32 / rate as f32;
                std::array::from_fn(|i| self.previous[i] + x * (self.current[i] - self.previous[i]))
            };
            for (i, s) in frame.iter_mut().enumerate() {
                *s = T::from_sample(if channels == 1 {
                    (stereo[0] + stereo[1]) * 0.5
                } else {
                    stereo.get(i).copied().unwrap_or(0.)
                });
            }
        }
        let r = &mut self.report;
        self.pipes.frame.store(r.frame, Relaxed);
        r.callbacks += 1;
        r.buffer = out.len() / channels;
        r.delay = delay;
        r.max_micros = r.max_micros.max(start.elapsed().as_micros() as u64);
        if r.starved != prior {
            let fresh = r.frame.saturating_sub(self.last_miss) > 1024;
            if self.lock.is_none() && (fresh || r.frame.saturating_sub(self.last_raise) > 1024) {
                r.horizon = (r.horizon * 3 / 2 + 10).min(150);
                self.last_raise = r.frame;
            }
            self.last_miss = r.frame;
        } else if self.lock.is_none()
            && r.frame.saturating_sub(self.last_miss) > RATE * 10
            && r.horizon > 40
        {
            r.horizon = (r.horizon - 10).max(40);
            self.last_miss = r.frame - RATE * 8;
        }
        if r.frame / 512 != old / 512 {
            let lead = self.lock.unwrap_or(r.horizon) as u64 * 48 + 512;
            r.target = aligned(r.frame + lead);
            r.restart = aligned(r.frame + lead / 2);
            // A stalled consumer gets the latest clock, never a backlog of deadlines.
            self.pipes.reports.force_push(*r);
            if r.frame / 1024 != old / 1024 {
                r.peaks.fill(0.);
                r.master = [0.; 2];
                r.max_micros = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> Mixer {
        let mut m = Mixer::new(Pipes::new());
        m.control(Command::Gains {
            gains: [1.; RINGS * 2],
            master: 1.,
            direct: [1; RINGS],
        });
        m.control(Command::ExpectTracks { mask: [1; RINGS] });
        m
    }
    fn block(at: u64) -> Block {
        Block {
            at,
            track: 0,
            samples: [0.5; 1024],
            epoch: 0,
        }
    }

    #[test]
    fn gap_wrap_and_late() {
        let mut m = setup();
        m.accept(block(1024));
        m.accept(block(0));
        let mut out = vec![0.; 3072];
        m.render(&mut out, 2, RATE, 0);
        assert!(out[..1024].iter().all(|v| *v == 0.5));
        assert!(out[1024..2048].iter().all(|v| *v == 0.));
        assert!(out[2048..].iter().all(|v| *v == 0.5));
        assert_eq!(m.report.starved[0], 4);
        m.accept(block(0));
        assert_eq!(m.report.late, 1);
        m.render(&mut vec![0f32; B * SLOTS * 2], 2, RATE, 0);
        assert_eq!(m.next(), [0.; 2]);
    }
    #[test]
    fn quiet_flush_and_generation() {
        let mut m = setup();
        m.control(Command::Quiet {
            until: u64::MAX,
            reset: false,
        });
        m.accept(block(0));
        m.render(&mut [0f32; 2048], 2, RATE, 0);
        assert_eq!(m.report.starved, [0; RINGS]);
        m.control(Command::Quiet {
            until: 1024,
            reset: true,
        });
        m.render(&mut [0f32; 256], 2, RATE, 0);
        assert_eq!(m.report.starved[0], 1);
        m.control(Command::Flush);
        m.accept(block(1536));
        assert!(!m.seen[0]);
    }
    #[test]
    fn irregular_callback_and_conversion() {
        for rate in [44100, 48000, 96000] {
            let mut m = setup();
            for chunk in vec![0i16; rate * 2].chunks_mut(346) {
                m.render(chunk, 2, rate as u64, 0);
            }
            assert_eq!(m.report.frame, RATE);
            let mut last = Report::default();
            while let Some(tick) = m.pipes.reports.pop() {
                last = tick;
            }
            assert!(RATE - last.frame < 512);
            assert_eq!(last.target, aligned(last.frame + 2432));
        }
    }
    #[test]
    fn gain_click_clip() {
        let mut m = setup();
        m.gains[0] = 0.5;
        m.master = 2.;
        m.accept(block(0));
        m.accept(Block {
            track: 1,
            ..block(0)
        });
        m.gains[2] = 0.;
        assert_eq!(m.next(), [0.5, 1.]);
        m.master = 0.;
        m.control(Command::Click {
            at: 1,
            accent: true,
        });
        assert_eq!(m.next(), [0.; 2]);
        assert!((m.next()[0] - 0.1135).abs() < 0.001);
    }

    #[test]
    fn returns_mix_and_a_live_master_chain_meters_the_rest() {
        let mut m = setup();
        m.accept(block(0));
        m.accept(Block {
            track: TRACKS,
            ..block(0)
        });
        m.accept(Block {
            track: MASTER_RING,
            samples: [0.25; 1024],
            ..block(0)
        });
        m.gains[MASTER_RING * 2] = 0.;
        m.gains[MASTER_RING * 2 + 1] = 0.;
        assert_eq!(m.next(), [1., 1.]); // track + return A
        let mut direct = [0; RINGS];
        direct[MASTER_RING] = 1;
        m.control(Command::Gains {
            gains: [1.; RINGS * 2],
            master: 1.,
            direct,
        });
        assert_eq!(m.next(), [0.25, 0.25]); // the master chain's ring alone
        assert_eq!(m.report.peaks[0], 0.5);
        assert_eq!(m.report.peaks[TRACKS], 0.5);
        let c: Command = serde_json::from_str(&format!(
            r#"{{"t":"gains","master":1,"gains":{:?}}}"#,
            [0.5f32; RINGS * 2]
        ))
        .unwrap();
        assert!(matches!(c, Command::Gains { direct, .. } if direct == [1; RINGS]));
        // A grouped track is metered, not mixed: the shell summed it into its group's ring.
        let mut direct = vec![1u8; RINGS];
        direct[0] = 0;
        let c: Command = serde_json::from_str(&format!(
            r#"{{"t":"gains","master":1,"gains":{:?},"direct":{:?}}}"#,
            [0.5f32; RINGS * 2],
            direct
        ))
        .unwrap();
        assert!(matches!(c, Command::Gains { direct, .. } if direct[0] == 0 && direct[1] == 1));
        // A list of the wrong length is refused.
        assert!(serde_json::from_str::<Command>(r#"{"t":"expectTracks","mask":[1,1]}"#).is_err());
    }

    #[test]
    fn native_deadlines_adapt_and_respect_a_lock() {
        let mut m = setup();
        m.accept(block(0));
        m.render(&mut [0f32; 3072], 2, RATE, 0);
        let shock = m.pipes.reports.pop().unwrap();
        assert_eq!(shock.horizon, 70);
        assert_eq!(shock.target, aligned(1536 + 70 * 48 + 512));
        assert_eq!(shock.restart, aligned(1536 + (70 * 48 + 512) / 2));
        m.control(Command::Horizon { ms: Some(20) });
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        let locked = m.pipes.reports.pop().unwrap();
        assert_eq!(locked.target, aligned(2048 + 20 * 48 + 512));
        m.control(Command::Horizon { ms: None });
        m.control(Command::ExpectTracks { mask: [0; RINGS] });
        for _ in 0..1000 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert_eq!(m.report.horizon, 60);
    }

    #[test]
    fn continuous_starvation_keeps_raising_the_horizon() {
        // A shell that falls behind misses every quantum: the horizon must keep growing to its cap, not stop at the
        // first step because the misses never leave a quiet gap.
        let mut m = setup();
        m.accept(block(0));
        for _ in 0..200 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert_eq!(m.report.horizon, 150);
    }

    #[test]
    fn absolute_impulses_cross_callback_boundaries_without_drift() {
        let mut m = setup();
        let mut b = block(512);
        b.samples.fill(0.);
        b.samples[2 * 345] = 0.75;
        b.samples[2 * 345 + 1] = -0.25;
        m.accept(b);
        m.accept(block(512)); // A duplicate cannot replace the original.
        let mut out = [0f32; 2048];
        for chunk in out.chunks_mut(254) {
            m.render(chunk, 2, RATE, 0);
        }
        let offset = 2 * (512 + 345);
        assert_eq!(out[offset..offset + 2], [0.75, -0.25]);
        assert_eq!(out.iter().filter(|x| **x != 0.).count(), 2);
    }

    #[test]
    fn listening_copies_the_actual_mix_or_one_strip_at_the_sample_clock() {
        let mut m = setup();
        m.control(Command::Gains {
            gains: [0.5; RINGS * 2],
            master: 0.75,
            direct: [1; RINGS],
        });
        let input = |at, track, value| Block {
            track,
            at,
            epoch: 0,
            samples: [value; B * 2],
        };
        m.accept(input(0, 0, 0.5));
        m.accept(input(0, 1, 0.25));
        m.control(Command::Listen {
            id: 1,
            track: None,
            frame: 0,
            blocks: 1,
        });
        let mut out = [0f32; B * 2];
        m.render(&mut out, 2, RATE, 0);
        let master = m.pipes.listen.pop().unwrap();
        assert_eq!((master.id, master.frame, master.raw), (1, 0, false));
        assert_eq!(master.samples, [0.28125; B * 2]);
        assert_eq!(master.samples, out);
        assert!(m.listen.is_none());

        m.accept(input(B as u64, 0, 0.5));
        m.accept(input(B as u64, 1, 0.25));
        m.control(Command::Listen {
            id: 2,
            track: Some(0),
            frame: B as u64,
            blocks: 1,
        });
        m.render(&mut out, 2, RATE, 0);
        let stem = m.pipes.listen.pop().unwrap();
        assert_eq!((stem.id, stem.frame, stem.raw), (2, B as u64, false));
        assert_eq!(stem.samples, [0.25; B * 2]);
        assert_eq!(out, master.samples);

        m.direct[0] = 0;
        m.accept(input(B as u64 * 2, 0, 0.5));
        m.control(Command::Listen {
            id: 3,
            track: Some(0),
            frame: B as u64 * 2,
            blocks: 2,
        });
        m.render(&mut out, 2, RATE, 0);
        let metered = m.pipes.listen.pop().unwrap();
        assert!(metered.raw);
        assert_eq!(metered.samples, [0.5; B * 2]);
        m.control(Command::Flush);
        m.render(&mut out, 2, RATE, 0);
        assert!(m.pipes.listen.is_empty());
    }

    #[test]
    fn callback_uses_existing_storage_after_setup() {
        let mut m = setup();
        let slots = m.slots.as_ptr();
        let clicks = m.clicks.as_ptr();
        for at in 0..100 {
            m.control(Command::Click { at, accent: false });
        }
        assert_eq!(m.clicks.len(), 64);
        m.render(&mut [0f32; 4096], 2, RATE, 0);
        assert!(m.clicks.is_empty());
        assert_eq!(slots, m.slots.as_ptr());
        assert_eq!(clicks, m.clicks.as_ptr());
    }
    #[test]
    fn command_bursts_never_overflow_and_state_keeps_the_newest() {
        let p = Pipes::new();
        for i in 0..10_000 {
            p.command(Command::Gains {
                gains: [i as f32 / 10_000.; RINGS * 2],
                master: 1.,
                direct: [1; RINGS],
            });
            p.command(Command::ExpectTracks {
                mask: [(i % 2) as u8; RINGS],
            });
        }
        for _ in 0..1000 {
            p.command(Command::Click {
                at: 0,
                accent: false,
            });
        }
        assert_eq!(p.lost.load(Relaxed), 1000 - 256);
        let mut m = Mixer::new(p);
        m.render(&mut [0f32; 256], 2, RATE, 0);
        assert_eq!(m.gains[0], 9_999. / 10_000.);
        assert_eq!(m.expected, [1; RINGS]);
    }
    #[test]
    fn a_restarted_clock_carries_on() {
        let mut m = Mixer::new(Pipes::starting(96_001));
        assert_eq!(m.report.frame, 96_256);
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        assert_eq!(m.report.frame, 96_768);
        assert_eq!(m.pipes.frame.load(Relaxed), 96_768);
        assert_eq!(m.report.starved, [0; RINGS]);
    }
}
