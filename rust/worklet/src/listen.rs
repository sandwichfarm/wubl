//! A listening window starts at a complete block and publishes complete blocks.
//! Coverage for its final block counts only frames requested by the caller.
use crate::pcm::Span;
use wubl_mixer::{BLOCK, RATE, Stereo};

pub const MAX_BLOCKS: usize = (12 * RATE).div_ceil(BLOCK);

pub struct Window {
    pub id: u64,
    pub track: Option<usize>,
    pub frame: u64,
    pub blocks: usize,
    pub tail: usize,
}

pub struct Listening {
    pub window: Window,
    pub data: [Stereo; BLOCK],
    pub missing: usize,
    pub raw: bool,
}

impl Listening {
    pub fn new(window: Window) -> Self {
        Self {
            window,
            data: [[0.; 2]; BLOCK],
            missing: 0,
            raw: false,
        }
    }

    fn count(&mut self, offset: usize, missing: usize) {
        let limit = if self.window.blocks == 1 {
            self.window.tail
        } else {
            BLOCK
        };
        self.missing += missing.min(limit.saturating_sub(offset));
    }

    pub fn track(&mut self, now: u64, span: &Span<'_>, gains: Stereo, direct: bool) {
        let offset = (now - self.window.frame) as usize;
        self.count(offset, span.missing);
        self.raw = !direct;
        let [left, right] = if direct { gains } else { [1.; 2] };
        for (frame, sample) in self.data[offset..].iter_mut().zip(span.samples) {
            *frame = [sample[0] * left, sample[1] * right];
        }
    }

    pub fn master(&mut self, now: u64, left: &[f32], right: &[f32], missing: bool) {
        let offset = (now - self.window.frame) as usize;
        if missing {
            self.count(offset, left.len());
        }
        for (frame, (&l, &r)) in self.data[offset..].iter_mut().zip(left.iter().zip(right)) {
            *frame = [l, r];
        }
    }

    pub fn active(&self, now: u64) -> bool {
        (self.window.frame..self.window.frame + BLOCK as u64).contains(&now)
    }

    pub fn advance(&mut self) -> bool {
        self.window.blocks -= 1;
        if self.window.blocks == 0 {
            return false;
        }
        self.window.frame += BLOCK as u64;
        self.missing = 0;
        self.data.fill([0.; 2]);
        true
    }
}
