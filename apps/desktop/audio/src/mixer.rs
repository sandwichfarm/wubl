//! All positions use the project's 48 kHz clock, including on 44.1 kHz hardware.
use crate::routing_timeline::RoutingTimeline;
use crate::worker_pcm::{valid_range_boundary, SharedRoutes, WorkerRoutes};
use crossbeam_queue::ArrayQueue;
use serde::Deserialize;
use std::{
    ops::Range,
    sync::{
        atomic::{
            AtomicU64,
            Ordering::{Acquire, Relaxed, Release},
        },
        Arc,
    },
    time::{Duration, Instant},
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
pub(crate) const SLOTS: usize = 32;
pub type Stereo = [f32; 2];
pub type Samples = [f32; B * 2];
pub const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;
const LISTEN_BLOCKS: usize = (12 * RATE as usize).div_ceil(B);
const CHANNEL_GAIN_WORDS: Range<usize> = 0..RINGS * 2;
const DIRECT_MASK_WORDS: Range<usize> = RINGS * 2..RINGS * 3;
const MASTER_GAIN_WORD: usize = RINGS * 3;
const GAIN_SERIAL_WORD: usize = MASTER_GAIN_WORD + 1;
const PRESERVE_ROUTING_WORD: usize = GAIN_SERIAL_WORD + 1;
const GAIN_WORDS: usize = PRESERVE_ROUTING_WORD + 1;

pub struct ListenBlock {
    pub id: u32,
    pub frame: u64,
    pub raw: bool,
    pub missing_frames: u16,
    pub samples: Samples,
}

struct Listen {
    block: ListenBlock,
    remaining: usize,
    track: Option<usize>,
    tail_frames: u16,
}

pub struct Block {
    pub track: usize,
    pub at: u64,
    pub epoch: u64,
    pub worker_token: Option<u64>,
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

fn horizon_boost_ms<'de, D>(d: D) -> Result<u32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let ms = u32::deserialize(d)?;
    if (1..=150).contains(&ms) {
        Ok(ms)
    } else {
        Err(serde::de::Error::custom("horizon boost must be 1..=150 ms"))
    }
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
        at: Option<u64>,
        #[serde(default, rename = "preserveRouting")]
        preserve_routing: bool,
    },
    ExpectTracks {
        #[serde(deserialize_with = "fixed")]
        mask: [u8; RINGS],
        at: Option<u64>,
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
    HorizonTrim {
        ms: u32,
        at: u64,
    },
    HorizonBoost {
        #[serde(deserialize_with = "horizon_boost_ms")]
        ms: u32,
    },
    Flush,
    PcmOpen {
        track: usize,
        token: u64,
        t0: Option<u64>,
    },
    PcmClose {
        track: usize,
        token: u64,
        until: Option<u64>,
    },
    Listen {
        id: u32,
        track: Option<usize>,
        frame: u64,
        blocks: usize,
        #[serde(default, rename = "tailFrames")]
        tail_frames: Option<u16>,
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
    pub max_budget_share: f64,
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
            max_budget_share: 0.,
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
        // Drivers may vary the frame count even within one reporting interval.
        if frames > 0 {
            let share = elapsed.as_secs_f64() * rate as f64 / frames as f64;
            self.max_budget_share = self.max_budget_share.max(share);
        }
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
    gains: ArrayQueue<(u64, Command)>,
    gain_serial: AtomicU64,
    gains_at: RoutingTimeline<GAIN_WORDS>,
    expect_at: RoutingTimeline<RINGS>,
    pub expect: ArrayQueue<Command>,
    pub horizon: ArrayQueue<Command>,
    /// Boosts are transient requests and must never replace a pending manual lock.
    pub horizon_boost: ArrayQueue<Command>,
    horizon_trim: ArrayQueue<Command>,
    pub blocks: ArrayQueue<Block>,
    /// Publishing route ranges stays independent of the bounded audio queues.
    worker_routes: Box<[SharedRoutes]>,
    worker_routes_dirty: AtomicU64,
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
            gain_serial: AtomicU64::new(0),
            gains_at: RoutingTimeline::new(),
            expect_at: RoutingTimeline::new(),
            expect: ArrayQueue::new(1),
            horizon: ArrayQueue::new(1),
            horizon_boost: ArrayQueue::new(1),
            horizon_trim: ArrayQueue::new(1),
            blocks: ArrayQueue::new(256),
            worker_routes: (0..TRACKS).map(|_| SharedRoutes::empty()).collect(),
            worker_routes_dirty: AtomicU64::new(0),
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
        let cmd = match cmd {
            Command::Gains {
                at,
                gains,
                master,
                direct,
                preserve_routing,
            } => {
                let serial = self.gain_serial.fetch_add(1, Relaxed) + 1;
                if let Some(at) = at {
                    let mut state = [0; GAIN_WORDS];
                    for (word, gain) in state[CHANNEL_GAIN_WORDS].iter_mut().zip(gains) {
                        *word = u64::from(gain.to_bits());
                    }
                    for (word, mask) in state[DIRECT_MASK_WORDS].iter_mut().zip(direct) {
                        *word = u64::from(mask);
                    }
                    state[MASTER_GAIN_WORD] = u64::from(master.to_bits());
                    state[GAIN_SERIAL_WORD] = serial;
                    state[PRESERVE_ROUTING_WORD] = u64::from(preserve_routing);
                    if !valid_range_boundary(at) || !self.gains_at.publish(at, state) {
                        self.lost.fetch_add(1, Relaxed);
                    }
                } else {
                    // Coalesce the fader without discarding a routing mask that
                    // is still waiting for the callback to take it.
                    let (direct, preserve_routing) = if preserve_routing {
                        match self.gains.pop() {
                            Some((
                                _,
                                Command::Gains {
                                    direct,
                                    preserve_routing: false,
                                    ..
                                },
                            )) => (direct, false),
                            _ => (direct, true),
                        }
                    } else {
                        (direct, false)
                    };
                    let _ = self.gains.force_push((
                        serial,
                        Command::Gains {
                            gains,
                            master,
                            direct,
                            at: None,
                            preserve_routing,
                        },
                    ));
                }
                return;
            }
            Command::ExpectTracks { mask, at: Some(at) } => {
                if !valid_range_boundary(at) || !self.expect_at.publish(at, mask.map(u64::from)) {
                    self.lost.fetch_add(1, Relaxed);
                }
                return;
            }
            Command::PcmOpen { track, token, t0 } => {
                self.worker_route(track, token, t0, |routes, now| routes.open(token, t0, now));
                return;
            }
            Command::PcmClose {
                track,
                token,
                until,
            } => {
                self.worker_route(track, token, until, |routes, now| {
                    routes.close(token, until, now)
                });
                return;
            }
            Command::Flush => {
                self.gains_at.clear();
                self.expect_at.clear();
                for routes in &self.worker_routes {
                    routes.publish(WorkerRoutes::empty());
                }
                self.worker_routes_dirty.store(u64::MAX, Release);
                Command::Flush
            }
            Command::HorizonBoost { ms } => {
                // Pending boosts coalesce upward: a later smaller request cannot erase an earlier raise.
                let ms = match self.horizon_boost.pop() {
                    Some(Command::HorizonBoost { ms: queued }) => ms.max(queued),
                    _ => ms,
                };
                let _ = self.horizon_boost.force_push(Command::HorizonBoost { ms });
                return;
            }
            cmd => cmd,
        };
        let slot = match cmd {
            Command::ExpectTracks { .. } => &self.expect,
            Command::Horizon { .. } => &self.horizon,
            Command::HorizonTrim { .. } => &self.horizon_trim,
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

    fn worker_route(
        &self,
        track: usize,
        token: u64,
        boundary: Option<u64>,
        change: impl FnOnce(&mut WorkerRoutes, u64),
    ) {
        if track >= TRACKS
            || !(1..=MAX_SAFE_INT).contains(&token)
            || !boundary.is_none_or(valid_range_boundary)
        {
            return;
        }
        let routes = &self.worker_routes[track];
        let mut current = routes
            .snapshot()
            .expect("only the pipe reader writes worker routes");
        change(&mut current, self.frame.load(Relaxed));
        routes.publish(current);
        self.worker_routes_dirty.fetch_or(1 << track, Release);
    }
}

// One slot per track and absolute block. A missing tag always reads silence.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Owner {
    Ordinary,
    Worker(u64),
}

struct Slot {
    at: u64,
    samples: Samples,
    owner: Owner,
}

struct Quantum {
    data: [Stereo; 128],
    until: u64,
    missing: u128,
}

pub struct Mixer {
    quantum: Quantum,
    pub pipes: Arc<Pipes>,
    slots: Vec<Slot>,
    worker_routes: Box<[WorkerRoutes]>,
    worker_leases: u64,
    worker_expected: u64,
    gains: [f32; RINGS * 2],
    master: f32,
    direct: [u8; RINGS],
    expected: [u8; RINGS],
    last_immediate_gain_serial: u64,
    last_gains_at: u64,
    last_expect_at: u64,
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
    /// A step adds at most one block of work per chain. Repeated misses can
    /// raise the target again after 12 blocks, even without a quiet gap.
    last_raise: Option<u64>,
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
            quantum: Quantum {
                data: [[0.; 2]; 128],
                until: 0,
                missing: 0,
            },
            pipes,
            slots: (0..SLOTS * RINGS)
                .map(|_| Slot {
                    at: u64::MAX,
                    samples: [0.; B * 2],
                    owner: Owner::Ordinary,
                })
                .collect(),
            worker_routes: vec![WorkerRoutes::empty(); TRACKS].into_boxed_slice(),
            worker_leases: 0,
            worker_expected: 0,
            gains: [0.; RINGS * 2],
            master: 1.,
            direct: [1; RINGS],
            expected: [0; RINGS],
            last_immediate_gain_serial: 0,
            last_gains_at: 0,
            last_expect_at: 0,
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
            last_raise: None,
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
                preserve_routing,
                ..
            } => {
                self.gains = gains;
                self.master = master;
                if !preserve_routing {
                    self.direct = direct;
                }
            }
            Command::ExpectTracks { mask, .. } => self.expected = mask,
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
                tail_frames,
            } => {
                let tail_frames = tail_frames.unwrap_or(B as u16);
                self.listen = (blocks > 0
                    && blocks <= LISTEN_BLOCKS
                    && (1..=B as u16).contains(&tail_frames)
                    && frame <= u64::MAX - B as u64 * LISTEN_BLOCKS as u64
                    && track.is_none_or(|t| t < RINGS))
                .then(|| Listen {
                    block: ListenBlock {
                        id,
                        frame: aligned(self.report.frame.max(frame)),
                        raw: false,
                        missing_frames: 0,
                        samples: [0.; B * 2],
                    },
                    remaining: blocks,
                    track,
                    tail_frames,
                });
            }
            Command::Flush => {
                self.last_gains_at = 0;
                self.last_expect_at = 0;
                self.listen = None;
                self.epoch += 1;
                self.seen.fill(false);
                self.missed.fill(false);
                for slot in &mut self.slots {
                    slot.at = u64::MAX;
                    slot.owner = Owner::Ordinary;
                }
                self.clicks.clear();
                self.previous = [0.; 2];
                self.current = [0.; 2];
            }
            Command::HorizonTrim { ms, at } => {
                // Refuse stale advice after a miss, a driver restart or another
                // horizon change. Never apply two reductions in one callback.
                let now = self.report.frame;
                if self.lock.is_none()
                    && matches!(ms, 20 | 30)
                    && self.report.horizon == ms + 10
                    && at <= now
                    && now - at <= 4 * B as u64
                    && now.saturating_sub(self.last_miss) >= RATE * 5
                {
                    self.report.horizon = ms;
                }
            }
            Command::Horizon { ms } => self.lock = ms.map(|v| v.clamp(1, 150)),
            Command::HorizonBoost { ms } => {
                if self.lock.is_none() {
                    let raised = self.report.horizon.max(ms.min(150));
                    if raised > self.report.horizon {
                        self.report.horizon = raised;
                        // Treat a boost as a fresh raise so the normal decay grace starts now.
                        self.last_miss = self.report.frame;
                        self.last_raise = Some(self.report.frame);
                    }
                }
            }
            Command::Input { .. }
            | Command::Output { .. }
            | Command::Unmute
            | Command::ReservePush { .. }
            | Command::PcmOpen { .. }
            | Command::PcmClose { .. } => {} // handled outside the callback
        }
    }

    fn sync_worker_route(&mut self, track: usize) {
        let Some(routes) = self.pipes.worker_routes[track].snapshot() else {
            // Stdin may be preempted halfway through an edit. Retry on the next callback.
            self.pipes.worker_routes_dirty.fetch_or(1 << track, Relaxed);
            return;
        };
        for slot in &mut self.slots[track * SLOTS..(track + 1) * SLOTS] {
            if let Owner::Worker(token) = slot.owner {
                if !routes.owns(token, slot.at) {
                    slot.at = u64::MAX;
                    slot.owner = Owner::Ordinary;
                }
            }
        }
        self.worker_routes[track] = routes;
        let bit = 1 << track;
        if routes.has_lease() {
            self.worker_leases |= bit;
        } else {
            self.worker_leases &= !bit;
        }
    }

    fn routing_at(&mut self, frame: u64) {
        self.pipes.gains_at.consume(frame, |at, state| {
            if at < self.last_gains_at {
                return;
            }
            self.last_gains_at = at;
            if state[PRESERVE_ROUTING_WORD] == 0 {
                for (target, word) in self.direct.iter_mut().zip(&state[DIRECT_MASK_WORDS]) {
                    *target = *word as u8;
                }
            }
            let serial = state[GAIN_SERIAL_WORD];
            if serial >= self.last_immediate_gain_serial {
                for (target, word) in self.gains.iter_mut().zip(&state[CHANNEL_GAIN_WORDS]) {
                    *target = f32::from_bits(*word as u32);
                }
                self.master = f32::from_bits(state[MASTER_GAIN_WORD] as u32);
            }
        });
        self.pipes.expect_at.consume(frame, |at, mask| {
            if at >= self.last_expect_at {
                self.last_expect_at = at;
                self.expected = mask.map(|value| value as u8);
            }
        });
        self.worker_expected = 0;
        let mut leases = self.worker_leases;
        while leases != 0 {
            let track = leases.trailing_zeros() as usize;
            if self.worker_routes[track].covers(frame) {
                self.worker_expected |= 1 << track;
            }
            leases &= leases - 1;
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
        let owner = if let Some(token) = b.worker_token {
            if b.track >= TRACKS || token == 0 {
                return;
            }
            let bit = 1 << b.track;
            if self.pipes.worker_routes_dirty.load(Acquire) & bit != 0 {
                self.pipes.worker_routes_dirty.fetch_and(!bit, Acquire);
                self.sync_worker_route(b.track);
            }
            if !self.worker_routes[b.track].owns(token, b.at) {
                return;
            }
            Owner::Worker(token)
        } else {
            Owner::Ordinary
        };
        self.report.margin = b.at as i64 - now as i64;
        if b.at < now {
            self.report.late += 1;
        }
        if b.at + 512 <= now {
            return;
        }
        let slot = &mut self.slots[b.track * SLOTS + (b.at as usize / B) % SLOTS];
        // Ordinary PCM can take over a slot filled by a worker.
        if slot.at == b.at && !(owner == Owner::Ordinary && slot.owner != Owner::Ordinary) {
            return;
        }
        slot.at = b.at;
        slot.samples = b.samples;
        slot.owner = owner;
        self.seen[b.track] = true;
    }

    // Mix contiguous PCM a ring at a time. Stop at the next XRUN quantum
    // or callback boundary. The next callback can deliver a late block, move
    // a fader or revoke a route even in the middle of a project block.
    fn prepare_quantum(&mut self, end: u64) {
        let f = self.report.frame;
        let offset = f as usize % B;
        if offset == 0 {
            self.routing_at(f);
        }
        let count = (end - f).min(128 - f % 128) as usize;
        let index = (f as usize / B) % SLOTS;
        let start = f - offset as u64;
        let quantum = &mut self.quantum;
        quantum.until = f + count as u64;
        quantum.missing = 0;
        let data = &mut quantum.data[f as usize % 128..][..count];
        data.fill([0.; 2]);
        for (t, peak) in self.report.peaks.iter_mut().enumerate() {
            let slot = &self.slots[t * SLOTS + index];
            if slot.at != start {
                let leased = t < TRACKS && self.worker_expected & (1 << t) != 0;
                if self.expected[t] != 0 && (self.seen[t] || leased) {
                    quantum.missing |= 1_u128 << t;
                    if quantum.until > self.quiet && !self.missed[t] {
                        self.report.starved[t] += 1;
                        self.missed[t] = true;
                    }
                }
                continue;
            }
            let direct = self.direct[t] != 0;
            let gl = self.gains[t * 2];
            let gr = self.gains[t * 2 + 1];
            let pcm = &slot.samples[offset * 2..(offset + count) * 2];
            let mut max = *peak;
            for (dst, src) in data.iter_mut().zip(pcm.as_chunks::<2>().0) {
                let left = src[0] * gl;
                let right = src[1] * gr;
                max = max.max(left.abs()).max(right.abs());
                if direct {
                    dst[0] += left;
                    dst[1] += right;
                }
            }
            *peak = max;
        }
    }

    #[cfg(test)]
    fn next(&mut self) -> Stereo {
        self.next_until(self.report.frame + 1)
    }

    fn next_until(&mut self, end: u64) -> Stereo {
        let f = self.report.frame;
        if f >= self.quantum.until {
            self.prepare_quantum(end);
        }
        let index = (f as usize / B) % SLOTS;
        let offset = f as usize % B;
        let mut sum = self.quantum.data[f as usize % 128];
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
        let Some(current) = &self.listen else {
            return;
        };
        if frame < current.block.frame {
            return;
        }
        let track = current.track;
        let missing = frame >= self.quiet
            && match track {
                Some(track) => self.quantum.missing & (1_u128 << track) != 0,
                None => self.quantum.missing != 0,
            };
        let Some(listen) = &mut self.listen else {
            return;
        };
        let requested_frames = if listen.remaining == 1 {
            listen.tail_frames as usize
        } else {
            B
        };
        if missing && offset < requested_frames {
            listen.block.missing_frames += 1;
        }
        let stereo = if let Some(track) = track {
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
                missing_frames: 0,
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
        if let Some((serial, gains)) = self.pipes.gains.pop() {
            self.last_immediate_gain_serial = serial;
            self.control(gains);
        }
        let state = [
            self.pipes.expect.pop(),
            self.pipes.horizon.pop(),
            self.pipes.horizon_trim.pop(),
            self.pipes.horizon_boost.pop(),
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
        let mut dirty = self.pipes.worker_routes_dirty.swap(0, Acquire);
        while dirty != 0 {
            let track = dirty.trailing_zeros() as usize;
            self.sync_worker_route(track);
            dirty &= dirty - 1;
        }
        for _ in 0..128 {
            let Some(block) = self.pipes.blocks.pop() else {
                break;
            };
            self.accept(block);
        }
        if !old.is_multiple_of(B as u64) {
            self.routing_at(old);
        }
        let prior = self.report.starved;
        let frames = (out.len() / channels) as u64;
        let end = old
            + if rate == RATE {
                frames
            } else {
                (self.phase + frames * RATE) / rate
            };
        for frame in out.chunks_exact_mut(channels) {
            let stereo = if rate == RATE {
                self.next_until(end)
            } else {
                self.phase += RATE;
                while self.phase >= rate {
                    self.phase -= rate;
                    self.previous = self.current;
                    self.current = self.next_until(end);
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
            let due = self
                .last_raise
                .is_none_or(|last| r.frame.saturating_sub(last) >= 12 * B as u64);
            if self.lock.is_none() && due {
                r.horizon = (r.horizon + 10).min(150);
                self.last_raise = Some(r.frame);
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
                r.max_budget_share = 0.;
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

    #[test]
    fn interval_peak_uses_each_callbacks_own_duration_and_frame_budget() {
        let mut report = Report::default();
        report.observe_callback(Duration::from_micros(3000), 256, RATE);
        report.observe_callback(Duration::from_micros(2000), 128, RATE);
        assert_eq!(report.max_micros, 3000);
        assert_eq!(report.buffer, 128);
        assert!((report.max_budget_share - 0.75).abs() < 1e-10);
        assert_eq!(report.over_budget_callbacks, 0);
    }

    fn setup() -> Mixer {
        let mut m = Mixer::new(Pipes::new());
        m.control(Command::Gains {
            gains: [1.; RINGS * 2],
            master: 1.,
            direct: [1; RINGS],
            at: None,
            preserve_routing: false,
        });
        m.control(Command::ExpectTracks {
            mask: [1; RINGS],
            at: None,
        });
        m
    }
    fn block(at: u64) -> Block {
        Block {
            at,
            track: 0,
            samples: [0.5; 1024],
            epoch: 0,
            worker_token: None,
        }
    }

    #[test]
    fn closing_a_worker_route_clears_future_slots_and_rejects_delayed_pcm() {
        let mut m = setup();
        let p = m.pipes.clone();
        let worker = |at, token, value| Block {
            worker_token: Some(token),
            samples: [value; B * 2],
            ..block(at)
        };
        let mut out = [0f32; B * 2];
        p.command(Command::PcmOpen {
            track: 0,
            token: 11,
            t0: None,
        });
        assert!(p.blocks.push(worker(512, 11, 0.75)).is_ok());
        assert!(p.blocks.push(worker(1024, 11, 0.75)).is_ok());
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.0));
        p.command(Command::PcmClose {
            track: 0,
            token: 11,
            until: None,
        });
        assert!(p.blocks.push(worker(512, 11, 0.6)).is_ok());
        assert!(p.blocks.push(block(1024)).is_ok());
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.0));
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.5));
        p.command(Command::PcmOpen {
            track: 0,
            token: 12,
            t0: None,
        });
        p.command(Command::PcmClose {
            track: 0,
            token: 11,
            until: None,
        });
        assert!(p.blocks.push(worker(1536, 11, 0.8)).is_ok());
        assert!(p.blocks.push(worker(1536, 12, 0.25)).is_ok());
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.25));
    }

    #[test]
    fn ordinary_pcm_takes_priority_over_a_worker_copy_of_the_same_block() {
        let mut m = setup();
        let p = m.pipes.clone();
        let worker = |at| Block {
            worker_token: Some(11),
            samples: [0.75; B * 2],
            ..block(at)
        };
        p.command(Command::PcmOpen {
            track: 0,
            token: 11,
            t0: None,
        });
        assert!(p.blocks.push(worker(0)).is_ok());
        assert!(p.blocks.push(block(0)).is_ok());
        assert!(p.blocks.push(block(512)).is_ok());
        assert!(p.blocks.push(worker(512)).is_ok());
        let mut out = [0f32; B * 4];
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.5));
    }

    #[test]
    fn worker_cutovers_keep_queued_and_reordered_pcm_in_their_owned_frame_ranges() {
        let mut m = setup();
        let p = m.pipes.clone();
        let send = |json| p.command(serde_json::from_value(json).unwrap());
        let write = |at, token, value| {
            assert!(p
                .blocks
                .push(Block {
                    worker_token: Some(token),
                    samples: [value; B * 2],
                    ..block(at)
                })
                .is_ok());
        };
        send(serde_json::json!({"t":"pcmOpen","track":0,"token":11}));
        write(0, 11, 0.125);
        write(1024, 11, 0.125);
        let mut out = [0.; B * 2];
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.125));

        send(serde_json::json!({"t":"pcmClose","track":0,"token":11,"until":1024}));
        send(serde_json::json!({"t":"pcmOpen","track":0,"token":12,"t0":1024}));
        send(serde_json::json!({"t":"pcmClose","track":0,"token":12,"until":1536}));
        send(serde_json::json!({"t":"pcmOpen","track":0,"token":13,"t0":1536}));
        write(1536, 12, 0.75);
        write(1024, 11, 0.75);
        write(512, 13, 0.75);
        write(1024, 12, 0.375);
        write(1536, 13, 0.625);
        write(512, 11, 0.25);

        for value in [0.25, 0.375, 0.625] {
            m.render(&mut out, 2, RATE, 0);
            assert!(out.iter().all(|sample| *sample == value));
        }
        assert_eq!(m.report.starved[0], 0);
    }

    #[test]
    fn hard_close_revokes_a_worker_generation_already_draining() {
        let mut m = setup();
        let p = m.pipes.clone();
        let send = |json| p.command(serde_json::from_value(json).unwrap());
        send(serde_json::json!({"t":"pcmOpen","track":0,"token":11}));
        send(serde_json::json!({"t":"pcmClose","track":0,"token":11,"until":1024}));
        send(serde_json::json!({"t":"pcmOpen","track":0,"token":12,"t0":1024}));
        for at in [0, 512] {
            assert!(p
                .blocks
                .push(Block {
                    worker_token: Some(11),
                    ..block(at)
                })
                .is_ok());
        }
        let mut out = [0.; B * 2];
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.5));
        send(serde_json::json!({"t":"pcmClose","track":0,"token":11}));
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|sample| *sample == 0.0));
        assert_eq!(m.report.starved[0], 4);
    }

    #[test]
    fn small_callbacks_observe_late_pcm_and_fader_changes_within_one_quantum() {
        let mut m = setup();
        m.accept(block(B as u64));
        m.control(Command::Quiet {
            until: 18,
            reset: false,
        });
        let mut out = [0f32; 32];
        m.render(&mut out, 2, RATE, 0);
        assert_eq!(m.report.starved[0], 0);
        m.render(&mut out, 2, RATE, 0);
        m.render(&mut out, 2, RATE, 0);
        assert_eq!(m.report.starved[0], 1);
        assert_eq!(out, [0.; 32]);
        let mut pcm = block(0);
        pcm.samples[..96].fill(-0.75);
        pcm.samples[160..].fill(0.9);
        m.accept(pcm);
        m.render(&mut out, 2, RATE, 0);
        assert_eq!(m.report.late, 1);
        assert_eq!(out, [0.5; 32]);
        m.control(Command::Gains {
            gains: [0.25; RINGS * 2],
            master: 1.,
            direct: [1; RINGS],
            at: None,
            preserve_routing: false,
        });
        m.render(&mut out, 2, RATE, 0);
        assert_eq!(out, [0.125; 32]);
        assert_eq!(m.report.frame, 80);
        assert_eq!(m.report.peaks[0], 0.5);
        assert_eq!(m.report.starved[0], 1);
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
            at: None,
            preserve_routing: false,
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
        assert!(matches!(
            serde_json::from_str::<Command>(r#"{"t":"horizonBoost","ms":120}"#),
            Ok(Command::HorizonBoost { ms: 120 })
        ));
        assert!(serde_json::from_str::<Command>(r#"{"t":"horizonBoost","ms":151}"#).is_err());
        let listen = r#"{"t":"listen","id":9,"track":0,"frame":1024,"blocks":2,"tailFrames":128}"#;
        assert!(matches!(
            serde_json::from_str::<Command>(listen),
            Ok(Command::Listen {
                tail_frames: Some(128),
                ..
            })
        ));
    }

    #[test]
    fn native_deadlines_adapt_and_respect_a_lock() {
        let mut m = setup();
        m.accept(block(0));
        m.render(&mut [0f32; 3072], 2, RATE, 0);
        let shock = m.pipes.reports.pop().unwrap();
        assert_eq!(shock.horizon, 50);
        assert_eq!(shock.target, aligned(1536 + 50 * 48 + 512));
        assert_eq!(shock.restart, aligned(1536 + (50 * 48 + 512) / 2));
        m.control(Command::Horizon { ms: Some(20) });
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        let locked = m.pipes.reports.pop().unwrap();
        assert_eq!(locked.target, aligned(2048 + 20 * 48 + 512));
        m.control(Command::Horizon { ms: None });
        m.control(Command::ExpectTracks {
            mask: [0; RINGS],
            at: None,
        });
        for _ in 0..1000 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert_eq!(m.report.horizon, 40);
    }

    #[test]
    fn continuous_starvation_keeps_raising_the_horizon() {
        // A shell that falls behind misses every quantum: the horizon must keep growing to its cap, not stop at the
        // first step because the misses never leave a quiet gap.
        let mut m = setup();
        m.accept(block(0));
        for _ in 0..13 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert_eq!(m.report.horizon, 50);
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        assert_eq!(m.report.horizon, 60);
        for _ in 0..200 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert_eq!(m.report.horizon, 150);
    }

    #[test]
    fn shorter_lead_requires_fresh_evidence_and_never_overrides_locks_or_misses() {
        let mut m = setup();
        let now = RATE * 7;
        m.report.frame = now;
        let trim = |ms| Command::HorizonTrim { ms, at: now };
        m.control(Command::HorizonTrim { ms: 30, at: 0 });
        m.control(trim(20));
        assert_eq!(m.report.horizon, 40);
        m.control(trim(30));
        assert_eq!(m.report.horizon, 30);
        m.pipes.command(Command::Horizon { ms: Some(40) });
        m.pipes.command(trim(20));
        m.render(&mut [0f32; 256], 2, RATE, 0);
        assert_eq!(m.report.horizon, 30);
        m.control(Command::Horizon { ms: None });
        m.last_miss = now;
        m.control(trim(20));
        assert_eq!(m.report.horizon, 30);
        m.last_miss = 0;
        m.control(trim(20));
        m.accept(block(now / 512 * 512 + 1024));
        m.render(&mut [0f32; 256], 2, RATE, 0);
        assert_eq!(m.report.starved[0], 1);
        assert_eq!(m.report.horizon, 30);
    }

    #[test]
    fn horizon_boost_respects_manual_locks_and_decays_after_its_grace() {
        let mut m = setup();
        // The lock wins even when boost and lock are queued together, in either arrival order.
        m.pipes.command(Command::HorizonBoost { ms: 140 });
        m.pipes.command(Command::Horizon { ms: Some(25) });
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        assert_eq!(m.lock, Some(25));
        assert_eq!(m.report.horizon, 40);
        assert_eq!(m.report.target, aligned(512 + 25 * 48 + 512));

        let mut lock_first = setup();
        lock_first.pipes.command(Command::Horizon { ms: Some(25) });
        lock_first.pipes.command(Command::HorizonBoost { ms: 140 });
        lock_first.render(&mut [0f32; 1024], 2, RATE, 0);
        assert_eq!(lock_first.lock, Some(25));
        assert_eq!(lock_first.report.horizon, 40);

        // Once unlocked, a boost raises the adaptive value without lowering it and resets decay grace.
        m.pipes.command(Command::Horizon { ms: None });
        m.pipes.command(Command::HorizonBoost { ms: 140 });
        m.pipes.command(Command::HorizonBoost { ms: 50 });
        m.render(&mut [0f32; 1024], 2, RATE, 0);
        assert_eq!(m.report.horizon, 140);
        for _ in 0..400 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert_eq!(m.report.horizon, 140);
        for _ in 0..540 {
            m.render(&mut [0f32; 1024], 2, RATE, 0);
        }
        assert!(m.report.frame > RATE * 10);
        assert_eq!(m.report.horizon, 130);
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
            at: None,
            preserve_routing: false,
        });
        let input = |at, track, value| Block {
            track,
            at,
            epoch: 0,
            worker_token: None,
            samples: [value; B * 2],
        };
        m.accept(input(0, 0, 0.5));
        m.accept(input(0, 1, 0.25));
        m.control(Command::Listen {
            id: 1,
            track: None,
            frame: 0,
            blocks: 1,
            tail_frames: None,
        });
        let mut out = [0f32; B * 2];
        m.render(&mut out, 2, RATE, 0);
        let master = m.pipes.listen.pop().unwrap();
        assert_eq!((master.id, master.frame, master.raw), (1, 0, false));
        assert_eq!(master.missing_frames, 0);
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
            tail_frames: None,
        });
        m.render(&mut out, 2, RATE, 0);
        let stem = m.pipes.listen.pop().unwrap();
        assert_eq!((stem.id, stem.frame, stem.raw), (2, B as u64, false));
        assert_eq!(stem.missing_frames, 0);
        assert_eq!(stem.samples, [0.25; B * 2]);
        assert_eq!(out, master.samples);

        m.direct[0] = 0;
        m.accept(input(B as u64 * 2, 0, 0.5));
        m.control(Command::Listen {
            id: 3,
            track: Some(0),
            frame: B as u64 * 2,
            blocks: 2,
            tail_frames: None,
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
    fn listening_counts_missing_expected_frames_but_ignores_intentional_silence() {
        let mut missing = setup();
        missing.seen[0] = true;
        missing.control(Command::Listen {
            id: 8,
            track: Some(0),
            frame: 0,
            blocks: 2,
            tail_frames: Some(128),
        });
        let mut out = [0f32; B * 2];
        missing.render(&mut out, 2, RATE, 0);
        assert_eq!(missing.pipes.listen.pop().unwrap().missing_frames, B as u16);
        missing.render(&mut out, 2, RATE, 0);
        let stem = missing.pipes.listen.pop().unwrap();
        assert_eq!(stem.missing_frames, 128);
        assert_eq!(stem.samples, [0.; B * 2]);

        let mut master = setup();
        master.seen[0] = true;
        master.control(Command::Listen {
            id: 9,
            track: None,
            frame: 0,
            blocks: 1,
            tail_frames: None,
        });
        master.render(&mut out, 2, RATE, 0);
        assert_eq!(master.pipes.listen.pop().unwrap().missing_frames, B as u16);

        let mut quiet = setup();
        quiet.seen[0] = true;
        quiet.quiet = B as u64;
        quiet.control(Command::Listen {
            id: 10,
            track: Some(0),
            frame: 0,
            blocks: 1,
            tail_frames: None,
        });
        quiet.render(&mut out, 2, RATE, 0);
        assert_eq!(quiet.pipes.listen.pop().unwrap().missing_frames, 0);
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
                at: None,
                preserve_routing: false,
            });
            p.command(Command::ExpectTracks {
                mask: [(i % 2) as u8; RINGS],
                at: None,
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
    fn routing_edits_apply_at_their_sample_and_keep_newer_immediate_gains() {
        let mut m = setup();
        let p = m.pipes.clone();
        let change = |at, gain, suppressed| {
            let mut direct = [1; RINGS];
            direct[suppressed] = 0;
            p.command(Command::Gains {
                gains: [gain; RINGS * 2],
                master: 1.,
                direct,
                at: Some(at),
                preserve_routing: false,
            });
        };
        change(1024, 0.25, 1);
        for _ in 0..64 {
            change(512, 0.5, 1);
        }
        change(512, 0.5, 0);
        p.command(Command::Gains {
            gains: [0.75; RINGS * 2],
            master: 1.,
            direct: [0; RINGS],
            at: None,
            preserve_routing: true,
        });
        for at in [0, 512, 1024] {
            m.accept(block(at));
            m.accept(Block {
                track: 1,
                samples: [0.25; B * 2],
                ..block(at)
            });
        }
        let mut output = [0.0f32; B * 6];
        for callback in output.chunks_mut(700) {
            m.render(callback, 2, RATE, 0);
        }
        for (samples, expected) in output
            .as_chunks::<{ B * 2 }>()
            .0
            .iter()
            .zip([0.5625, 0.1875, 0.375])
        {
            assert!(samples.iter().all(|sample| *sample == expected));
        }
        assert_eq!(p.lost.load(Relaxed), 0);
    }

    #[test]
    fn flush_discards_old_routing_changes_without_discarding_new_ones() {
        let mut m = setup();
        let p = m.pipes.clone();
        let gain = |at, master| Command::Gains {
            at: Some(at),
            master,
            gains: [1.; RINGS * 2],
            direct: [1; RINGS],
            preserve_routing: false,
        };
        p.command(gain(512, 0.125));
        p.command(Command::ExpectTracks {
            mask: [0; RINGS],
            at: Some(512),
        });
        p.command(Command::Flush);
        p.command(gain(1024, 0.25));
        p.command(Command::ExpectTracks {
            mask: [0; RINGS],
            at: Some(1024),
        });
        let mut output = [0.0f32; B * 2];
        m.render(&mut output, 2, RATE, 0);
        m.render(&mut output, 2, RATE, 0);
        assert_eq!(m.master, 1.);
        assert_eq!(m.expected, [1; RINGS]);
        m.render(&mut output, 2, RATE, 0);
        assert_eq!(m.master, 0.25);
        assert_eq!(m.expected, [0; RINGS]);
    }

    #[test]
    fn an_immediate_fader_edit_keeps_an_unconsumed_immediate_mask() {
        let mut m = setup();
        let p = m.pipes.clone();
        p.command(Command::Gains {
            gains: [0.25; RINGS * 2],
            master: 1.,
            direct: [0; RINGS],
            at: None,
            preserve_routing: false,
        });
        p.command(Command::Gains {
            gains: [0.75; RINGS * 2],
            master: 1.,
            direct: [1; RINGS],
            at: None,
            preserve_routing: true,
        });
        m.accept(block(0));
        let mut output = [0.0f32; B * 2];
        m.render(&mut output, 2, RATE, 0);
        assert_eq!(m.gains[0], 0.75);
        assert_eq!(m.direct[0], 0);
        assert!(output.iter().all(|sample| *sample == 0.));
    }

    #[test]
    fn open_worker_lease_counts_a_gap_before_its_first_pcm_outside_quiet() {
        let mut m = setup();
        let p = m.pipes.clone();
        p.command(Command::PcmOpen {
            track: 0,
            token: 11,
            t0: Some(512),
        });
        p.command(Command::Quiet {
            until: 1024,
            reset: false,
        });
        p.command(Command::ExpectTracks {
            mask: [0; RINGS],
            at: None,
        });
        p.command(Command::ExpectTracks {
            mask: [0; RINGS],
            at: Some(512),
        });
        let mut expected = [0; RINGS];
        expected[0] = 1;
        p.command(Command::ExpectTracks {
            mask: expected,
            at: Some(512),
        });
        let mut output = [0.0f32; B * 2];
        m.render(&mut output, 2, RATE, 0);
        assert_eq!(m.expected[0], 0);
        m.render(&mut output, 2, RATE, 0);
        assert_eq!(m.expected[0], 1);
        assert_eq!(m.report.starved[0], 0);
        m.render(&mut output, 2, RATE, 0);
        assert_eq!(m.report.starved[0], 4);
        assert!(!m.seen[0]);
        assert!(p
            .blocks
            .push(Block {
                worker_token: Some(11),
                ..block(1536)
            })
            .is_ok());
        m.render(&mut output, 2, RATE, 0);
        assert!(output.iter().all(|sample| *sample == 0.5));
        assert_eq!(m.report.starved[0], 4);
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
