//! Clicks are summed in enqueue order. Narrow after each addition to reproduce
//! the worklet's Float32Array even when several waves overlap.
use wubl_mixer::{click_frames, click_sample};

const LIMIT: usize = 64;

pub struct Clicks {
    waves: [Box<[f64]>; 2],
    pending: Vec<(u64, bool)>,
}

impl Clicks {
    pub fn new(rate: f64) -> Self {
        let waves = std::array::from_fn(|accent| {
            (0..click_frames(rate))
                .map(|i| click_sample(i as f64, accent == 1, rate))
                .collect()
        });
        Self {
            waves,
            pending: Vec::with_capacity(LIMIT),
        }
    }

    pub fn clear(&mut self) {
        self.pending.clear();
    }

    pub fn queue(&mut self, now: u64, at: u64, accent: bool) {
        if at + self.waves[0].len() as u64 <= now
            || self.pending.len() == LIMIT
            || self.pending.iter().any(|&(frame, _)| frame == at)
        {
            return;
        }
        self.pending.push((at, accent));
    }

    pub fn render(&mut self, now: u64, output: &mut [f32]) {
        output.fill(0.);
        self.pending.retain(|&(at, accent)| {
            let wave = &self.waves[usize::from(accent)];
            let end = at + wave.len() as u64;
            let start = at.max(now);
            let stop = end.min(now + output.len() as u64);
            for frame in start..stop {
                let sample = &mut output[(frame - now) as usize];
                *sample = (f64::from(*sample) + wave[(frame - at) as usize]) as f32;
            }
            end > now + output.len() as u64
        });
    }
}
