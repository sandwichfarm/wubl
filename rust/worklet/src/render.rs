//! One call per output quantum, with no allocation, host callbacks or waiting.
//! Keep the 128-frame accounting clock separate from absolute block boundaries.
use crate::clicks::Clicks;
use crate::controls::{Controls, Faders, Mask};
use crate::listen::Listening;
use crate::pcm::Storage;
use std::ops::Range;
use wubl_mixer::{BLOCK, QUANTUM, RINGS, Stereo, mix_into, output_web, peak_of};

// Web Audio defaults to 128. Also handle variable sizes and several complete
// clock or listen blocks in one call. Clock and listen phases can differ.
pub const MAX_OUTPUT: usize = 4096;
const REPORTS: usize = 2 * MAX_OUTPUT.div_ceil(BLOCK);
const METER_FRAMES: usize = 2 * BLOCK;
const CLOCK: u8 = 1;
const METERS: u8 = 2;
const LISTEN: u8 = 4;
pub const FIELDS: usize = 9;

pub struct Output {
    pub left: [f32; MAX_OUTPUT],
    pub right: [f32; MAX_OUTPUT],
    pub events: [[f64; FIELDS]; REPORTS],
    pub peaks: [[f32; RINGS]; REPORTS],
    pub starved: [[u32; RINGS]; REPORTS],
    pub listen: Box<[[Stereo; BLOCK]]>,
}

impl Output {
    fn new() -> Self {
        Self {
            left: [0.; MAX_OUTPUT],
            right: [0.; MAX_OUTPUT],
            events: [[0.; FIELDS]; REPORTS],
            peaks: [[0.; RINGS]; REPORTS],
            starved: [[0; RINGS]; REPORTS],
            listen: vec![[[0.; 2]; BLOCK]; REPORTS].into_boxed_slice(),
        }
    }
}

struct Meters {
    phase: usize,
    peaks: [f32; RINGS],
    master: [f64; 2],
    starved: [u32; RINGS],
    counted: [bool; RINGS],
}

impl Meters {
    fn new() -> Self {
        Self {
            phase: 0,
            peaks: [0.; RINGS],
            master: [0.; 2],
            starved: [0; RINGS],
            counted: [false; RINGS],
        }
    }

    fn miss(&mut self, track: usize) {
        if !self.counted[track] {
            self.starved[track] = self.starved[track].wrapping_add(1);
            self.counted[track] = true;
        }
    }

    fn advance(&mut self, frames: usize) -> u8 {
        self.phase += frames;
        if !self.phase.is_multiple_of(QUANTUM) {
            return 0;
        }
        self.counted.fill(false);
        if self.phase == METER_FRAMES {
            self.phase = 0;
            return CLOCK | METERS;
        }
        // The intermediate master peak lives in Float32Array. The final peak
        // is posted directly before resetting and retains the f64 comparison.
        self.master = self.master.map(|p| f64::from(p as f32));
        if self.phase == BLOCK { CLOCK } else { 0 }
    }
}

pub struct Mixer {
    pub tracks: usize,
    pub quiet_until: u64,
    pub controls: Controls,
    pub pcm: Storage,
    pub clicks: Clicks,
    pub listening: Option<Listening>,
    pub output: Output,
    pub next: Faders,
    pub mask: Mask,
    pub request: [f64; 5],
    meters: Meters,
    mix: [Stereo; QUANTUM],
    click: [f32; QUANTUM],
}

impl Mixer {
    pub fn new(rate: f64) -> Self {
        Self {
            tracks: RINGS,
            quiet_until: 0,
            controls: Controls::new(),
            pcm: Storage::new(),
            clicks: Clicks::new(rate),
            listening: None,
            output: Output::new(),
            next: Faders::new(),
            mask: [0; RINGS],
            request: [0.; 5],
            meters: Meters::new(),
            mix: [[0.; 2]; QUANTUM],
            click: [0.; QUANTUM],
        }
    }

    pub fn flush(&mut self) {
        self.controls.clear();
        self.pcm.flush();
        self.clicks.clear();
        self.listening = None;
    }

    pub fn resize(&mut self, n: usize) {
        self.tracks = n;
        self.controls.clear();
        self.controls.faders.gains.fill([0.; 2]);
        self.controls.expected.fill(0);
        self.pcm.flush();
        self.meters.peaks.fill(0.);
        self.meters.starved.fill(0);
    }

    fn sum(&mut self, samples: &[f32], now: u64, len: usize) -> bool {
        let dst = &mut self.mix[..len];
        dst.fill([0.; 2]);
        let mut missing = false;
        let faders = &self.controls.faders;
        for t in 0..self.tracks {
            let mut span = self.pcm.read(samples, t, now, len);
            if now < self.quiet_until || self.controls.expected[t] == 0 {
                span.missing = 0;
            } else if span.missing > 0 {
                self.meters.miss(t);
                missing = true;
            }
            let direct = faders.direct[t] != 0;
            let gain = faders.gains[t];
            if let Some(window) = &mut self.listening
                && window.window.track == Some(t)
                && window.active(now)
            {
                window.track(now, &span, gain, direct);
            }
            if span.samples.is_empty() {
                continue;
            }
            let gain = gain.map(f64::from);
            let peak = if direct {
                mix_into(dst, span.samples, gain)
            } else {
                peak_of(span.samples, gain)
            };
            self.meters.peaks[t] = self.meters.peaks[t].max(peak as f32);
        }
        missing
    }

    fn finish(&mut self, now: u64, range: Range<usize>, missing: bool) {
        let left = &mut self.output.left[range.clone()];
        let right = &mut self.output.right[range];
        self.clicks.render(now, &mut self.click[..left.len()]);
        let master = self.controls.faders.master;
        for i in 0..left.len() {
            let [l, r] = self.mix[i];
            left[i] = output_web(l, master, self.click[i], &mut self.meters.master[0]);
            right[i] = output_web(r, master, self.click[i], &mut self.meters.master[1]);
        }
        if let Some(window) = &mut self.listening
            && window.window.track.is_none()
            && window.active(now)
        {
            window.master(now, left, right, missing);
        }
    }

    fn report(&mut self, end: u64, len: usize, index: usize) -> usize {
        let mut flags = self.meters.advance(len);
        if let Some(capture) = &mut self.listening
            && capture.window.frame + BLOCK as u64 == end
        {
            flags |= LISTEN;
            let row = &mut self.output.events[index];
            row[5] = capture.window.id as f64;
            row[6] = capture.window.frame as f64;
            row[7] = f64::from(capture.raw);
            row[8] = capture.missing as f64;
            self.output.listen[index] = capture.data;
            if !capture.advance() {
                self.listening = None;
            }
        }
        if flags == 0 {
            return index;
        }
        let row = &mut self.output.events[index];
        row[0] = f64::from(flags);
        row[1] = end as f64;
        if flags & METERS != 0 {
            row[2] = self.tracks as f64;
            row[3] = self.meters.master[0];
            row[4] = self.meters.master[1];
            self.output.peaks[index] = self.meters.peaks;
            self.output.starved[index] = self.meters.starved;
            self.meters.peaks.fill(0.);
            self.meters.master.fill(0.);
        }
        index + 1
    }

    pub fn process(&mut self, samples: &[f32], start: u64, frames: usize) -> usize {
        let mut offset = 0;
        let mut count = 0;
        while offset < frames {
            let now = start + offset as u64;
            let len = (frames - offset)
                .min(QUANTUM - now as usize % QUANTUM)
                .min(QUANTUM - self.meters.phase % QUANTUM);
            self.controls.advance(now);
            let missing = self.sum(samples, now, len);
            self.finish(now, offset..offset + len, missing);
            offset += len;
            count = self.report(now + len as u64, len, count);
        }
        count
    }
}
