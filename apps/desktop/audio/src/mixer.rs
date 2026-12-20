//! All positions use the project's 48 kHz clock, including on 44.1 kHz hardware.
#[cfg(feature = "wasm-dsp")]
use crate::dsp::CallbackQuantum;
use crossbeam_queue::ArrayQueue;
use serde::Deserialize;
use std::{
    sync::{
        atomic::{AtomicU64, Ordering::Relaxed},
        Arc,
    },
    time::{Duration, Instant},
};

pub const RATE: u64 = 48_000;
pub const B: usize = 512;
#[cfg(feature = "wasm-dsp")]
pub(crate) const DSP_QUANTUM: usize = 128;
/// Ring layout by capacity, as @wubl/engine's mix.ts: one ring per track
/// (groups are tracks), one per return, then the master chain's output.
pub const TRACKS: usize = 64;
pub const RETURNS: usize = 8;
pub const RINGS: usize = TRACKS + RETURNS + 1;
// The mixer itself only needs the `direct` mask; the index documents the layout and the tests use it.
#[allow(dead_code)]
pub const MASTER_RING: usize = RINGS - 1;
pub(crate) const SLOTS: usize = 32;
pub type Stereo = [f32; 2];
pub type Samples = [f32; B * 2];
pub const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;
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
    pub over_budget_callbacks: u64,
    pub callback_rate: u64,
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
            over_budget_callbacks: 0,
            callback_rate: 0,
            late: 0,
            onset: 0,
            margin: 0,
            max_micros: 0,
            buffer: 0,
        }
    }
}

impl Report {
    fn observe_callback(&mut self, elapsed: Duration, frames: usize, rate: u64) {
        self.callbacks += 1;
        self.buffer = frames;
        self.callback_rate = rate;
        self.max_micros = self.max_micros.max(elapsed.as_micros() as u64);
        // Compare at nanosecond precision before rounding max_micros for telemetry.
        if elapsed.as_nanos() * u128::from(rate) > frames as u128 * 1_000_000_000 {
            self.over_budget_callbacks += 1;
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
    #[cfg(feature = "wasm-dsp")]
    pub dsp: Option<crate::dsp::DspPipes>,
}
impl Pipes {
    #[cfg(test)]
    pub fn new() -> Arc<Self> {
        Self::starting(0, false)
    }
    /// Pipes for a clock that starts at `frame` (a restarted engine carries on where the last one stopped).
    pub fn starting(frame: u64, _sync_dsp: bool) -> Arc<Self> {
        Arc::new(Self {
            #[cfg(feature = "wasm-dsp")]
            dsp: _sync_dsp.then(crate::dsp::DspPipes::new),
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
    #[cfg(feature = "wasm-dsp")]
    dsp_token: Option<u64>,
}

#[cfg(feature = "wasm-dsp")]
fn clear_dsp_slots(slots: &mut [Slot], track: usize, token: u64, until: u64) {
    for slot in &mut slots[track * SLOTS..(track + 1) * SLOTS] {
        if slot.dsp_token == Some(token) && slot.at >= until {
            slot.at = u64::MAX;
            slot.dsp_token = None;
        }
    }
}

pub struct Mixer {
    pub pipes: Arc<Pipes>,
    slots: Vec<Slot>,
    #[cfg(feature = "wasm-dsp")]
    dsp: Option<crate::dsp::DspMixer>,
    #[cfg(feature = "wasm-dsp")]
    dsp_expected: u64,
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
            #[cfg(feature = "wasm-dsp")]
            dsp: pipes.dsp.as_ref().map(|_| crate::dsp::DspMixer::new()),
            #[cfg(feature = "wasm-dsp")]
            dsp_expected: 0,
            pipes,
            slots: (0..SLOTS * RINGS)
                .map(|_| Slot {
                    at: u64::MAX,
                    samples: [0.; B * 2],
                    #[cfg(feature = "wasm-dsp")]
                    dsp_token: None,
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
                #[cfg(feature = "wasm-dsp")]
                {
                    self.dsp_expected = 0;
                    if let Some(dsp) = &mut self.dsp {
                        dsp.flush();
                    }
                }
                self.listen = None;
                self.epoch += 1;
                self.seen.fill(false);
                self.missed.fill(false);
                for slot in &mut self.slots {
                    slot.at = u64::MAX;
                    #[cfg(feature = "wasm-dsp")]
                    {
                        slot.dsp_token = None;
                    }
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
        let duplicate = slot.at == b.at;
        #[cfg(feature = "wasm-dsp")]
        let duplicate = duplicate && slot.dsp_token.is_none();
        if duplicate {
            return;
        }
        slot.at = b.at;
        slot.samples = b.samples;
        #[cfg(feature = "wasm-dsp")]
        {
            slot.dsp_token = None;
        }
        self.seen[b.track] = true;
    }

    #[cfg(feature = "wasm-dsp")]
    fn render_dsp(&mut self, frame: u64, forecast_quantum: Option<CallbackQuantum>) {
        use crate::dsp::Update;
        let (Some(dsp), Some(pipes)) = (&mut self.dsp, &self.pipes.dsp) else {
            return;
        };
        let expected = dsp.render(pipes, frame, forecast_quantum, |update| match update {
            Update::Pcm {
                track,
                token,
                t0,
                samples,
            } => {
                let slot = &mut self.slots[track * SLOTS + (t0 / B as u64) as usize % SLOTS];
                if slot.at == t0 && slot.dsp_token.is_none() {
                    return;
                }
                slot.at = t0;
                slot.samples.copy_from_slice(samples);
                slot.dsp_token = Some(token);
                self.seen[track] = true;
            }
            Update::Clear { track, token } => clear_dsp_slots(&mut self.slots, track, token, 0),
        });
        if frame.is_multiple_of(B as u64) {
            self.dsp_expected = expected;
        } else {
            self.dsp_expected |= expected;
        }
    }

    fn next(&mut self) -> Stereo {
        let f = self.report.frame;
        let offset = f as usize % B;
        #[cfg(feature = "wasm-dsp")]
        if offset == 0 {
            self.render_dsp(f, None);
        }
        let index = (f as usize / B) % SLOTS;
        let mut sum = [0.0f32; 2];
        for t in 0..RINGS {
            let slot = &self.slots[t * SLOTS + index];
            if slot.at != f - offset as u64 {
                let seen = self.seen[t];
                #[cfg(feature = "wasm-dsp")]
                let seen = seen || (t < TRACKS && self.dsp_expected & (1 << t) != 0);
                if self.expected[t] != 0 && seen && f >= self.quiet && !self.missed[t] {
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

    pub fn render<T: cpal::Sample + cpal::FromSample<f32>>(
        &mut self,
        out: &mut [T],
        channels: usize,
        rate: u64,
        delay: u64,
    ) {
        self.render_callback(out, channels, rate, delay, Instant::now());
    }

    // One callback. All queues and mix storage are allocated before stream start.
    pub fn render_callback<T: cpal::Sample + cpal::FromSample<f32>>(
        &mut self,
        out: &mut [T],
        channels: usize,
        rate: u64,
        delay: u64,
        start: Instant,
    ) {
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
        let old = self.report.frame;
        #[cfg(feature = "wasm-dsp")]
        if let (Some(dsp), Some(pipes)) = (&mut self.dsp, &self.pipes.dsp) {
            dsp.control(pipes, old, self.epoch, |track, token, until| {
                clear_dsp_slots(&mut self.slots, track, token, until)
            });
        }
        for _ in 0..128 {
            let Some(block) = self.pipes.blocks.pop() else {
                break;
            };
            self.accept(block);
        }
        #[cfg(feature = "wasm-dsp")]
        if !old.is_multiple_of(B as u64) {
            let quantum = CallbackQuantum::for_spreading(old, out.len() / channels, rate);
            self.render_dsp(old, quantum);
        }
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
        r.delay = delay;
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
        let publish = r.frame / B as u64 != old / B as u64;
        if publish {
            let lead = self.lock.unwrap_or(r.horizon) as u64 * 48 + 512;
            r.target = aligned(r.frame + lead);
            r.restart = aligned(r.frame + lead / 2);
        }
        r.observe_callback(start.elapsed(), out.len() / channels, rate);
        if publish {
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

    #[test]
    fn callback_over_budget_uses_exact_frames_and_rate_and_stays_cumulative() {
        let mut report = Report::default();
        report.observe_callback(Duration::from_nanos(2_666_666), 128, RATE);
        assert_eq!(report.over_budget_callbacks, 0);
        report.observe_callback(Duration::from_nanos(2_666_667), 128, RATE);
        assert_eq!(report.over_budget_callbacks, 1);
        assert_eq!(report.max_micros, 2666);
        report.max_micros = 0;
        report.observe_callback(Duration::from_micros(2800), 128, 44_100);
        report.observe_callback(Duration::from_micros(3100), 256, RATE);
        report.observe_callback(Duration::from_micros(3000), 144, RATE);
        assert_eq!(report.over_budget_callbacks, 1);
        assert_eq!(report.callbacks, 5);
        assert_eq!(report.max_micros, 3100);
        assert_eq!(report.buffer, 144);
        assert_eq!(report.callback_rate, RATE);
    }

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
        let mut m = Mixer::new(Pipes::starting(96_001, false));
        assert_eq!(m.report.frame, 96_256);
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        assert_eq!(m.report.frame, 96_768);
        assert_eq!(m.pipes.frame.load(Relaxed), 96_768);
        assert_eq!(m.report.starved, [0; RINGS]);
    }
}

#[cfg(all(test, feature = "wasm-dsp"))]
mod dsp_tests {
    use super::*;
    use crate::dsp::{DspControl, Request};
    use serde_json::{json, Value};
    use std::{
        alloc::{GlobalAlloc, Layout, System},
        cell::Cell,
    };
    use wubl_dsp_wasmtime::{WasmDeviceKind, WasmDspEngine};

    thread_local! { static ALLOCS: Cell<Option<usize>> = const { Cell::new(None) }; }

    struct CountAlloc;

    #[global_allocator]
    static ALLOCATOR: CountAlloc = CountAlloc;

    unsafe impl GlobalAlloc for CountAlloc {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            let _ = ALLOCS.try_with(|count| {
                if let Some(n) = count.get() {
                    count.set(Some(n + 1));
                }
            });
            unsafe { System.alloc(layout) }
        }

        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            unsafe { System.dealloc(ptr, layout) }
        }
    }

    const POLY: [f64; 24] = [
        0., 0., 9., 0., 80., 70., 25., 3., 2200., 22., 40., 50., 3., 420., 30., 500., 6., 600.,
        75., 420., 1., 0., 40., 15.,
    ];

    fn send(control: &mut DspControl, pipes: &Pipes, command: Value) {
        let request: Request = serde_json::from_value(command).unwrap();
        control
            .handle(request, 0, pipes.dsp.as_ref().unwrap())
            .unwrap();
    }

    fn drain(pipes: &Pipes) -> Vec<Value> {
        std::iter::from_fn(|| pipes.dsp.as_ref().unwrap().replies.pop())
            .map(|reply| reply.json())
            .collect()
    }

    #[test]
    fn the_first_scheduled_block_forecasts_and_promotes_without_allocating_or_playing_early() {
        for frames in [DSP_QUANTUM, B / 2] {
            let p = Pipes::starting(0, true);
            let mut mixer = Mixer::new(p.clone());
            let mut control = DspControl::new();
            mixer.gains[6..8].fill(1.0);
            send(
                &mut control,
                &p,
                json!({"t":"dspOpen","track":3,"token":7,"stages":[
                    {"kind":"poly","params":POLY},{"kind":"fx-saturate","params":[0,6,0,0,0]}
                ]}),
            );
            send(
                &mut control,
                &p,
                json!({"t":"dspBlock","track":3,"token":7,"t0":512,"events":[[
                    {"kind":"on","t":512,"note":65,"vel":0.71}
                ],[]]}),
            );
            let mut scratch = [0.0f32; B];
            let output = &mut scratch[..frames * 2];
            mixer.render(output, 2, RATE, 0);
            assert_eq!(drain(&p), [json!({"t":"dspReady","track":3,"token":7})]);
            for frame in (frames..=B).step_by(frames) {
                ALLOCS.with(|count| count.set(Some(0)));
                mixer.render(output, 2, RATE, 0);
                let allocations = ALLOCS.with(|count| count.replace(None).unwrap());
                assert_eq!(allocations, 0, "{frames}-frame callback at {frame}");
                let replies = drain(&p);
                if frame < B {
                    assert!(output.iter().all(|sample| *sample == 0.0));
                    assert!(replies.is_empty());
                } else {
                    assert!(output.iter().any(|sample| sample.abs() > 0.01));
                    assert_eq!(replies.len(), 1);
                    assert_eq!(replies[0]["t0"], 512);
                }
            }
            let report = p.reports.pop().unwrap();
            assert_eq!(report.buffer, frames);
            assert_eq!(report.callback_rate, RATE);
        }
    }

    #[test]
    fn timed_chain_matches_direct_wasm_and_uses_no_heap_after_warmup() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[0] = 1.0;
        mixer.gains[1] = 1.0;
        send(
            &mut control,
            &p,
            json!({"t":"dspOpen","track":0,"token":7,"stages":[
                {"kind":"poly","params":POLY},{"kind":"fx-saturate","params":[0,6,0,0,0]}
            ]}),
        );
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":7,"t0":0,"events":[
                [{"kind":"on","t":61,"note":65,"vel":0.71},{"kind":"param","t":143,"id":"cutoff","value":1430},
                 {"kind":"off","t":301,"note":65}], []
            ]}),
        );
        let mut actual = [0.0; B * 2];
        for callback in actual.chunks_mut(196) {
            mixer.render(callback, 2, RATE, 0);
        }
        let engine = WasmDspEngine::new().unwrap();
        let mut poly = engine
            .instantiate(WasmDeviceKind::Poly, RATE as f64)
            .unwrap();
        let mut tone = [0.0; B * 2];
        poly.render(61).unwrap();
        tone[..122].copy_from_slice(poly.output(61).unwrap());
        poly.note_on(65.0, 0.71).unwrap();
        poly.render(82).unwrap();
        tone[122..286].copy_from_slice(poly.output(82).unwrap());
        poly.param(8, 1430.0).unwrap();
        poly.render(158).unwrap();
        tone[286..602].copy_from_slice(poly.output(158).unwrap());
        poly.note_off(65.0).unwrap();
        poly.render(211).unwrap();
        tone[602..].copy_from_slice(poly.output(211).unwrap());
        let mut dry = engine
            .instantiate(WasmDeviceKind::FxSaturate, RATE as f64)
            .unwrap();
        dry.param(4, 0.0).unwrap();
        dry.input_mut(B).unwrap().copy_from_slice(&tone);
        dry.render(B).unwrap();
        assert_eq!(&actual, dry.output(B).unwrap());
        assert!(actual[..(61 + 21) * 2].iter().all(|sample| *sample == 0.0));
        assert!(actual[(61 + 21) * 2].abs() > 0.0);
        let replies = drain(&p);
        assert_eq!(replies.len(), 2);
        assert_eq!(replies[0], json!({"t":"dspReady","track":0,"token":7}));
        assert_eq!(replies[1]["t"], "dspDone");
        assert_eq!(replies[1]["t0"], 0);
        assert_eq!(replies[1]["ms"].as_array().unwrap().len(), 2);
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":7,"t0":512,"events":[[],[]]}),
        );
        ALLOCS.with(|count| count.set(Some(0)));
        mixer.render(&mut actual, 2, RATE, 0);
        let allocations = ALLOCS.with(|count| count.replace(None).unwrap());
        assert_eq!(allocations, 0);
        assert_eq!(drain(&p).len(), 1);
        poly.render(B).unwrap();
        dry.input_mut(B)
            .unwrap()
            .copy_from_slice(poly.output(B).unwrap());
        dry.render(B).unwrap();
        assert_eq!(&actual, dry.output(B).unwrap());

        // The instrument view also feeds a segmented effect directly. Each
        // segment must read the corresponding span of the full instrument block.
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":7,"t0":1024,"events":[[],[
                {"kind":"param","t":1120,"id":"mix","value":35}
            ]]}),
        );
        mixer.render(&mut actual, 2, RATE, 0);
        poly.render(B).unwrap();
        let tone = poly.output(B).unwrap();
        let mut expected = [0.0; B * 2];
        let (prefix, suffix) = expected.split_at_mut(96 * 2);
        dry.input_mut(96).unwrap().copy_from_slice(&tone[..96 * 2]);
        dry.render(96).unwrap();
        prefix.copy_from_slice(dry.output(96).unwrap());
        dry.param(4, 35.0).unwrap();
        dry.input_mut(B - 96)
            .unwrap()
            .copy_from_slice(&tone[96 * 2..]);
        dry.render(B - 96).unwrap();
        suffix.copy_from_slice(dry.output(B - 96).unwrap());
        assert_eq!(actual, expected.map(|sample| sample.clamp(-1.0, 1.0)));
    }

    #[test]
    fn immediate_live_events_isolate_generations_and_close_allows_pcm_fallback() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[0] = 1.0;
        mixer.gains[3] = 1.0;
        for (track, token) in [(0, 7), (1, 8)] {
            send(
                &mut control,
                &p,
                json!({"t":"dspOpen","track":track,"token":token,"stages":[
                    {"kind":"poly","params":POLY}
                ]}),
            );
            send(
                &mut control,
                &p,
                json!({"t":"dspBlock","track":track,"token":token,"t0":0,"events":[[]]}),
            );
        }
        let mut output = [0.0f32; 128 * 2];
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.0));
        assert_eq!(drain(&p).len(), 4);
        send(
            &mut control,
            &p,
            json!({"t":"dspLive","track":0,"token":999,"event":{"kind":"on","note":53,"vel":1}}),
        );
        send(
            &mut control,
            &p,
            json!({"t":"dspLive","track":0,"token":7,"event":{"kind":"on","note":65,"vel":1}}),
        );
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output[0].abs() > 0.0);
        assert!(output
            .as_chunks::<2>()
            .0
            .iter()
            .all(|frame| frame[1] == 0.0));
        assert!(drain(&p).is_empty());

        send(
            &mut control,
            &p,
            json!({"t":"dspClose","track":0,"token":7}),
        );
        assert!(p
            .blocks
            .push(Block {
                track: 0,
                at: 0,
                samples: [0.25; B * 2],
                epoch: 0,
            })
            .is_ok());
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output
            .as_chunks::<2>()
            .0
            .iter()
            .all(|frame| *frame == [0.25, 0.0]));
        p.dsp.as_ref().unwrap().reclaim();
    }

    #[test]
    fn a_fault_in_the_first_accepted_sync_block_counts_only_an_audible_hole() {
        for (quiet, ordinary, expected) in [(false, false, 1), (true, false, 0), (false, true, 0)] {
            let p = Pipes::starting(0, true);
            let mut mixer = Mixer::new(p.clone());
            mixer.expected[0] = 1;
            let mut control = DspControl::new();
            send(
                &mut control,
                &p,
                json!({"t":"dspOpen","track":0,"token":7,"stages":[{
                    "kind":"poly","params":POLY
                }]}),
            );
            send(
                &mut control,
                &p,
                json!({"t":"dspBlock","track":0,"token":7,"t0":512,"events":[[
                    {"kind":"on","t":512,"note":1e9,"vel":1}
                ]]}),
            );
            mixer.render(&mut [0.0f32; B * 2], 2, RATE, 0);
            assert_eq!(
                mixer.report.starved[0], 0,
                "an open route before its first plan is idle"
            );
            if quiet {
                mixer.quiet = 1024;
            }
            if ordinary {
                assert!(p
                    .blocks
                    .push(Block {
                        track: 0,
                        at: 512,
                        samples: [0.25; B * 2],
                        epoch: 0,
                    })
                    .is_ok());
            }
            mixer.render(&mut [0.0f32; DSP_QUANTUM * 2], 2, RATE, 0);
            assert_eq!(mixer.report.starved[0], expected);
            let replies = drain(&p);
            assert_eq!(replies.len(), 2);
            assert_eq!(replies[1]["t"], "dspFault");
        }
    }

    #[test]
    fn non_finite_dsp_output_faults_only_its_chain_and_allows_reopening() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[..4].fill(1.0);
        let open = |token| json!({"t":"dspOpen","track":0,"token":token,"stages":[{"kind":"poly","params":POLY}]});
        let plan = |token, t0, pitch| {
            json!({"t":"dspBlock","track":0,"token":token,"t0":t0,"events":[[
                {"kind":"on","t":t0,"note":pitch,"vel":1}
            ]]})
        };
        send(&mut control, &p, open(7));
        send(&mut control, &p, plan(7, 0, 1e9));
        send(&mut control, &p, plan(7, 512, 53.0));
        assert!(p
            .blocks
            .push(Block {
                track: 1,
                at: 0,
                epoch: 0,
                samples: [0.25; B * 2]
            })
            .is_ok());
        let mut output = [0f32; B * 2];
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.25));
        let replies = drain(&p);
        assert_eq!(replies.len(), 2);
        assert_eq!(
            replies[1],
            json!({"t":"dspFault","track":0,"token":7,"message":"Native DSP produced non-finite audio"})
        );
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.0));
        assert!(drain(&p).is_empty());
        p.dsp.as_ref().unwrap().reclaim();
        send(&mut control, &p, open(8));
        send(&mut control, &p, plan(8, 1024, 65.0));
        send(&mut control, &p, plan(8, 1536, 53.0));
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().any(|sample| sample.abs() > 0.01));
        let replies = drain(&p);
        assert_eq!(replies[0]["t"], "dspReady");
        assert_eq!(replies[1]["t"], "dspDone");
        send(
            &mut control,
            &p,
            json!({"t":"dspClose","track":0,"token":8}),
        );
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.0));
        assert!(drain(&p).is_empty());
    }

    #[test]
    fn sync_expression_and_quick_taps_keep_sample_order_across_the_block_boundary() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[..2].fill(1.0);
        send(
            &mut control,
            &p,
            json!({"t":"dspOpen","track":0,"token":7,"stages":[{"kind":"poly","params":POLY}]}),
        );
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":7,"t0":0,"events":[[]]}),
        );
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":7,"t0":512,"events":[[
                {"kind":"on","t":512,"note":60,"vel":0.45},
                {"kind":"data","t":512,"data":{"action":"expression","note":60,"bend":-3.1,"slide":0.3,"pressure":0.31}}
            ]]}),
        );

        let mut before = [0.; (B - 1) * 2];
        mixer.render(&mut before, 2, RATE, 0);
        assert!(before.iter().all(|sample| *sample == 0.0));
        for event in [
            json!({"kind":"on","note":60,"vel":0.9}),
            json!({"kind":"data","data":{"action":"expression","note":60,"bend":5.61,"slide":-0.52,"pressure":0.73}}),
            json!({"kind":"off","note":60}),
            json!({"kind":"on","note":64.125,"vel":0.71}),
            json!({"kind":"off","note":64.125}),
        ] {
            send(
                &mut control,
                &p,
                json!({"t":"dspLive","track":0,"token":7,"event":event}),
            );
        }
        let mut output = [0.0f32; 129 * 2];
        mixer.render(&mut output, 2, RATE, 0);
        assert_ne!(
            output[0], 0.0,
            "the first attack has one sample before its off"
        );

        let engine = WasmDspEngine::new().unwrap();
        let mut direct = engine
            .instantiate(WasmDeviceKind::Poly, RATE as f64)
            .unwrap();
        for (index, param) in POLY.into_iter().enumerate() {
            direct.param(index, param).unwrap();
        }
        direct.render(B - 1).unwrap();
        direct.note_on(60., 0.9).unwrap();
        direct.expression(60., 5.61, -0.52, 0.73).unwrap();
        direct.render(1).unwrap();
        assert_eq!(&output[..2], direct.output(1).unwrap());

        // The carried off ranks before the scheduled retrigger. The second
        // attack from the same input batch is stamped at this new frame.
        direct.note_off(60.).unwrap();
        direct.note_on(60., 0.45).unwrap();
        direct.expression(60., -3.1, 0.3, 0.31).unwrap();
        direct.note_on(64.125, 0.71).unwrap();
        direct.render(1).unwrap();
        assert_eq!(&output[2..4], direct.output(1).unwrap());

        direct.note_off(64.125).unwrap();
        direct.render(B - 1).unwrap();
        assert_eq!(&output[4..], &direct.output(B - 1).unwrap()[..254]);
    }

    #[test]
    fn malformed_expression_is_rejected_by_both_native_event_paths() {
        let p = Pipes::starting(0, true);
        let mut control = DspControl::new();
        send(
            &mut control,
            &p,
            json!({"t":"dspOpen","track":0,"token":7,"stages":[{"kind":"poly","params":POLY}]}),
        );
        for data in [
            Value::Null,
            json!({"action":"unknown","note":60,"bend":1,"slide":0,"pressure":0}),
            json!({"action":"expression","note":60,"bend":1,"pressure":0}),
            json!({"action":"expression","note":"60","bend":1,"slide":0,"pressure":0}),
        ] {
            for envelope in [
                json!({"t":"dspBlock","track":0,"token":7,"t0":0,"events":[[{"kind":"data","t":0,"data":data}]]}),
                json!({"t":"dspLive","track":0,"token":7,"event":{"kind":"data","data":data}}),
            ] {
                let request = serde_json::from_value(envelope).unwrap();
                assert_eq!(
                    control
                        .handle(request, 0, p.dsp.as_ref().unwrap())
                        .unwrap_err(),
                    "Invalid native DSP expression"
                );
            }
        }
    }

    #[test]
    fn sync_cutover_drains_old_blocks_and_preserves_ordinary_pcm_and_real_gaps() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[..2].fill(1.0);
        mixer.expected[0] = 1;
        let open = |token| json!({"t":"dspOpen","track":0,"token":token,"stages":[{"kind":"poly","params":POLY}]});
        let plan = |token, t0, events: Value| json!({"t":"dspBlock","track":0,"token":token,"t0":t0,"events":[events]});
        send(&mut control, &p, open(7));
        send(
            &mut control,
            &p,
            plan(7, 0, json!([{"kind":"on","t":0,"note":65,"vel":1}])),
        );
        send(&mut control, &p, plan(7, 512, json!([])));
        send(&mut control, &p, plan(7, 1024, json!([])));
        send(
            &mut control,
            &p,
            json!({"t":"dspClose","track":0,"token":7,"until":1024}),
        );
        send(&mut control, &p, open(8));
        send(
            &mut control,
            &p,
            plan(8, 1024, json!([{"kind":"on","t":1024,"note":70,"vel":1}])),
        );
        send(&mut control, &p, plan(8, 2048, json!([])));
        assert!(p
            .blocks
            .push(Block {
                track: 0,
                at: 1024,
                epoch: 0,
                samples: [0.375; B * 2],
            })
            .is_ok());

        let mut output = [0.0f32; B * 2];
        for _ in 0..2 {
            mixer.render(&mut output, 2, RATE, 0);
            assert!(output.iter().any(|sample| sample.abs() > 0.01));
        }
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.375));
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.0));
        assert_eq!(mixer.report.starved[0], 4);
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().any(|sample| sample.abs() > 0.01));

        let done: Vec<_> = drain(&p)
            .into_iter()
            .filter(|reply| reply["t"] == "dspDone")
            .map(|reply| {
                (
                    reply["token"].as_u64().unwrap(),
                    reply["t0"].as_u64().unwrap(),
                )
            })
            .collect();
        assert_eq!(done, [(7, 0), (7, 512), (8, 1024), (8, 2048)]);
    }

    #[test]
    fn out_of_range_plan_disables_only_its_token_and_cancels_queued_audio() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[..2].fill(1.0);
        send(
            &mut control,
            &p,
            json!({"t":"dspOpen","track":0,"token":1,"stages":[{"kind":"poly","params":POLY}]}),
        );
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":1,"t0":0,"events":[[
                {"kind":"on","t":0,"note":53,"vel":1}
            ]]}),
        );
        send(
            &mut control,
            &p,
            json!({"t":"dspBlock","track":0,"token":1,"t0":SLOTS * B,"events":[[]]}),
        );
        let mut output = [0f32; B * 2];
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.0));
        let replies = drain(&p);
        assert_eq!(replies.len(), 2);
        assert_eq!(
            replies[1],
            json!({"t":"dspFault","track":0,"token":1,"message":"Native DSP block is outside the mixer ring"})
        );
    }

    #[test]
    fn flush_cancels_pending_native_blocks_and_accepts_new_epoch_requests() {
        let p = Pipes::starting(0, true);
        let mut mixer = Mixer::new(p.clone());
        let mut control = DspControl::new();
        mixer.gains[0] = 1.0;
        let scheduled = json!({"t":"dspBlock","track":0,"token":7,"t0":512,"events":[[
            {"kind":"on","t":512,"note":53,"vel":1}
        ]]});
        send(
            &mut control,
            &p,
            json!({"t":"dspOpen","track":0,"token":7,"stages":[{"kind":"poly","params":POLY}]}),
        );
        send(&mut control, &p, scheduled.clone());
        let mut output = [0.0f32; B * 2];
        mixer.render(&mut output, 2, RATE, 0);
        p.command(Command::Flush);
        mixer.render(&mut output, 2, RATE, 0);
        assert_eq!(drain(&p), [json!({"t":"dspReady","track":0,"token":7})]);
        assert!(output.iter().all(|sample| *sample == 0.0));
        let mut next = scheduled;
        next["t0"] = json!(1024);
        next["events"][0][0]["t"] = json!(1024);
        control
            .handle(
                serde_json::from_value(next).unwrap(),
                1,
                p.dsp.as_ref().unwrap(),
            )
            .unwrap();
        mixer.render(&mut output, 2, RATE, 0);
        assert!(output.iter().any(|sample| sample.abs() > 0.01));
        assert_eq!(drain(&p)[0]["t0"], 1024);
    }
}
