//! Staged, simulated desktop helper only. No instrumentation is linked to shipped builds.
//! The audio callback uses bounded free lists. The existing telemetry thread owns all I/O.
use super::{Block, Pipes, Report, Stereo, RINGS};
use crossbeam_queue::ArrayQueue;
use std::fs::File;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, Instant, SystemTime};

const MAX_LOG: u64 = 512 << 20;
const BUFFER: usize = 9216;
const QUANTA: usize = 128;
const MASK: usize = 12;
const LANES: usize = RINGS * 2;
pub const ACCEPTED: u8 = 0;
pub const REPLACED: u8 = 1;
pub const INVALID: u8 = 2;
pub const STALE: u8 = 3;
pub const EXPIRED: u8 = 4;
pub const DUPLICATE: u8 = 5;
const OVERFLOW: u8 = 6;

fn integer(bytes: &mut Vec<u8>, n: u64) {
    bytes.extend_from_slice(&n.to_le_bytes());
}

fn sample(bytes: &mut Vec<u8>, x: f32) {
    bytes.extend_from_slice(&x.to_le_bytes());
}

fn mask(bytes: &mut Vec<u8>, bits: u128) {
    bytes.extend_from_slice(&bits.to_le_bytes()[..MASK]);
}

fn lanes(values: &[u8; RINGS]) -> u128 {
    let mut bits = 0;
    for (t, value) in values.iter().enumerate() {
        if *value != 0 {
            bits |= 1_u128 << t;
        }
    }
    bits
}

fn receipt(bytes: &mut Vec<u8>, block: &Block, cursor: u64, status: u8) {
    bytes.push(status);
    bytes.push(block.track as u8);
    integer(bytes, cursor);
    integer(bytes, block.epoch + 1);
    integer(bytes, block.at);
    integer(bytes, block.worker_token.unwrap_or(0));
}

pub struct Journal {
    started: Instant,
    free: ArrayQueue<Vec<u8>>,
    ready: ArrayQueue<Vec<u8>>,
    lost: AtomicU64,
}

pub struct Writer {
    file: File,
    total: u64,
}

impl Journal {
    pub fn new() -> Self {
        let free = ArrayQueue::new(QUANTA);
        for _ in 0..QUANTA {
            free.push(Vec::with_capacity(BUFFER)).unwrap();
        }
        Self {
            started: Instant::now(),
            free,
            ready: ArrayQueue::new(QUANTA),
            lost: AtomicU64::new(0),
        }
    }

    pub fn writer(&self) -> Option<Writer> {
        let mut path = std::env::var_os("FLOW_NATIVE_OBSERVER")?;
        path.push(format!(".{}.bin", std::process::id()));
        let mut file = File::create_new(path).expect("native observation path");
        file.write_all(b"WVOBS003").unwrap();
        file.write_all(env!("WUBL_OBS_SOURCE").as_bytes()).unwrap();
        Some(Writer { file, total: 72 })
    }

    fn timestamp(&self, time: Instant) -> u64 {
        time.duration_since(self.started).as_nanos() as u64
    }

    fn acquire(&self, kind: u8, read: Instant) -> Option<Vec<u8>> {
        let Some(mut bytes) = self.free.pop() else {
            self.lost.fetch_add(1, Relaxed);
            return None;
        };
        bytes.clear();
        bytes.extend_from_slice(&[0, 0, 0, 0, kind]);
        integer(&mut bytes, self.timestamp(read));
        integer(&mut bytes, self.timestamp(Instant::now()));
        let unix = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap();
        integer(&mut bytes, unix.as_nanos() as u64);
        integer(&mut bytes, self.timestamp(Instant::now()));
        integer(&mut bytes, self.lost.load(Relaxed));
        Some(bytes)
    }

    fn release(&self, mut bytes: Vec<u8>) {
        let size = bytes.len() as u32;
        bytes[..4].copy_from_slice(&size.to_le_bytes());
        // Every packet came from the same bounded free list.
        self.ready.push(bytes).unwrap();
    }

    pub fn overflow(&self, block: &Block, cursor: u64) {
        if let Some(mut bytes) = self.acquire(2, Instant::now()) {
            receipt(&mut bytes, block, cursor, OVERFLOW);
            integer(&mut bytes, 0);
            self.release(bytes);
        }
    }

    pub fn drain(&self, writer: &mut Option<Writer>) {
        while let Some(bytes) = self.ready.pop() {
            if let Some(out) = writer {
                out.total += bytes.len() as u64;
                if out.total > MAX_LOG {
                    out.file.write_all(b"FULL").unwrap();
                    *writer = None;
                } else {
                    out.file.write_all(&bytes).unwrap();
                }
            }
            self.free.push(bytes).unwrap();
        }
    }
}

pub struct State<'a> {
    pub expected: &'a [u8; RINGS],
    pub direct: &'a [u8; RINGS],
    pub gains: &'a [f32; LANES],
    pub quiet: u64,
    pub master: f32,
    pub lock: Option<u32>,
    pub elapsed: Duration,
}

pub struct Probe {
    began: Instant,
    packet: Option<Vec<u8>>,
    gains: [u32; LANES],
    previous: Option<u64>,
    generation: u64,
    present: u128,
    signal: u128,
    active: [u128; RINGS],
    clipped: [u128; 2],
    clips: u16,
    peak: f32,
    output: [Stereo; 128],
}

impl Probe {
    pub fn new() -> Self {
        Self {
            began: Instant::now(),
            packet: None,
            gains: [0; LANES],
            previous: None,
            generation: 0,
            present: 0,
            signal: 0,
            active: [0; RINGS],
            clipped: [0; 2],
            clips: 0,
            peak: 0.,
            output: [[0.; 2]; 128],
        }
    }

    pub fn begin(&mut self, pipes: &Pipes, read: Instant, frame: u64, epoch: u64) {
        self.began = read;
        self.present = 0;
        self.signal = 0;
        self.active.fill(0);
        self.clipped.fill(0);
        self.clips = 0;
        self.peak = 0.;
        self.generation = epoch + 1;
        self.packet = pipes.journal.acquire(1, read);
        if let Some(bytes) = &mut self.packet {
            integer(bytes, frame);
            integer(bytes, self.generation);
            integer(bytes, pipes.blocks.len() as u64);
        }
    }

    pub fn admit(&mut self, block: &Block, cursor: u64, status: u8) {
        if let Some(bytes) = &mut self.packet {
            let elapsed = self.began.elapsed();
            receipt(bytes, block, cursor, status);
            integer(bytes, elapsed.as_nanos() as u64);
        }
    }

    pub fn lane(&mut self, lane: usize, pcm: &[f32], left: f32, right: f32) {
        let bit = 1_u128 << lane;
        self.present |= bit;
        let mut active = 0_u128;
        for (frame, sample) in pcm.chunks_exact(2).enumerate() {
            let nonzero = sample[0] * left != 0. || sample[1] * right != 0.;
            active |= (nonzero as u128) << frame;
        }
        if active != 0 {
            self.signal |= bit;
            self.active[lane] = active;
        }
    }

    pub fn level(&mut self, frame: u64, channel: usize, value: f32) {
        self.peak = self.peak.max(value.abs());
        if value.abs() > 1. {
            self.clipped[channel] |= 1_u128 << (frame % 128);
            self.clips += 1;
        }
    }

    fn details(&self, bytes: &mut Vec<u8>) {
        for (lane, bits) in self.active.iter().enumerate() {
            if *bits != 0 && *bits != u128::MAX {
                bytes.push(lane as u8);
                bytes.extend_from_slice(&bits.to_le_bytes());
            }
        }
        bytes.push(255);
        bytes.extend_from_slice(&self.clips.to_le_bytes());
        if self.clips != 0 {
            for bits in self.clipped {
                bytes.extend_from_slice(&bits.to_le_bytes());
            }
        }
        sample(bytes, self.peak);
    }

    pub fn frame(&mut self, now: u64, output: Stereo) {
        self.output[now as usize % 128] = output;
    }

    fn routing(&mut self, bytes: &mut Vec<u8>, state: &State) {
        mask(bytes, self.present);
        mask(bytes, self.signal);
        mask(bytes, lanes(state.expected));
        mask(bytes, lanes(state.direct));
        sample(bytes, state.master);
        let gains = state.gains.map(f32::to_bits);
        if self.previous != Some(self.generation) || self.gains != gains {
            self.previous = Some(self.generation);
            self.gains = gains;
            bytes.push(1);
            for &value in state.gains {
                sample(bytes, value);
            }
        } else {
            bytes.push(0);
        }
    }

    pub fn publish(&mut self, pipes: &Pipes, report: &Report, state: State) {
        let Some(mut bytes) = self.packet.take() else {
            return;
        };
        bytes.push(255);
        integer(&mut bytes, report.frame);
        integer(&mut bytes, state.quiet);
        integer(&mut bytes, report.target);
        integer(&mut bytes, report.restart);
        integer(&mut bytes, report.delay);
        integer(&mut bytes, u64::from(report.horizon));
        integer(&mut bytes, u64::from(state.lock.unwrap_or(0)));
        integer(&mut bytes, pipes.blocks.len() as u64);
        integer(&mut bytes, pipes.dropped.load(Relaxed));
        integer(&mut bytes, pipes.lost.load(Relaxed));
        integer(&mut bytes, report.over_budget_callbacks);
        integer(&mut bytes, state.elapsed.as_nanos() as u64);
        self.routing(&mut bytes, &state);
        self.details(&mut bytes);
        for frame in &self.output {
            sample(&mut bytes, frame[0]);
            sample(&mut bytes, frame[1]);
        }
        integer(&mut bytes, self.began.elapsed().as_nanos() as u64);
        pipes.journal.release(bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Block, Command, Mixer, Pipes, RATE};

    fn block(at: u64) -> Block {
        Block {
            at,
            track: 0,
            epoch: 0,
            worker_token: None,
            samples: [0.25; 1024],
        }
    }

    #[test]
    fn known_silent_and_partial_intervals() {
        let p = Pipes::starting(0);
        let mut writer = p.journal.writer();
        let mut m = Mixer::new(p.clone());
        m.gains.fill(1.);
        m.expected[0] = 1;
        m.quiet = 4096;
        let mut out = [0_f32; 256];

        // First 128 frames are absent, even though no public XRUN is raised.
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|s| *s == 0.));
        assert_eq!(m.report.starved[0], 0);
        assert!(p.blocks.push(block(0)).is_ok());
        p.command(Command::PcmOpen {
            track: 0,
            token: 11,
            t0: None,
        });
        let leased = Block {
            worker_token: Some(11),
            samples: [0.5; 1024],
            ..block(512)
        };
        assert!(p.blocks.push(leased).is_ok());
        assert!(p.blocks.push(block(512)).is_ok());
        assert!(p.blocks.push(block(32768)).is_ok());
        for _ in 0..4 {
            m.render(&mut out, 2, RATE, 0);
            assert!(out.iter().all(|s| *s == 0.25));
        }
        assert_eq!(m.report.late, 1);
        p.command(Command::Flush);
        assert!(p.blocks.push(block(1024)).is_ok());
        m.render(&mut out, 2, RATE, 0);
        assert!(out.iter().all(|s| *s == 0.));

        // Saturate the same bounded input queue without a paced CPU benchmark.
        for _ in 0..256 {
            assert!(p.blocks.push(block(1536)).is_ok());
        }
        let rejected = p.blocks.push(block(2048)).err().unwrap();
        p.journal.overflow(&rejected, m.report.frame);
        p.journal.drain(&mut writer);
    }

    #[test]
    fn bounded_telemetry_drop_is_reported() {
        let p = Pipes::starting(0);
        let mut m = Mixer::new(p.clone());
        for _ in 0..=super::QUANTA {
            m.render(&mut [0_f32; 256], 2, RATE, 0);
        }
        assert_eq!(p.journal.lost.load(super::Relaxed), 1);
        p.journal.drain(&mut None);
        assert_eq!(p.journal.free.len(), super::QUANTA);
    }
}
