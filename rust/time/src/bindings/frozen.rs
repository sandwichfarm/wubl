use crate::{TempoSegment, TempoStep, frame_at, tempo::advance};

/// Index the exact frame at each tempo change once. A seek or loop can
/// land anywhere, even many thousands of ramp steps into the song.
pub(super) struct FrozenIndex {
    start: TempoSegment,
    changes: Vec<TempoSegment>,
    pub rate: f64,
}

impl FrozenIndex {
    pub fn new(steps: &[TempoStep], base: f64, rate: f64) -> Self {
        let start = TempoSegment {
            tick0: 0.0,
            frame0: 0.0,
            bpm: base,
        };
        let mut segment = start;
        let mut changes = Vec::with_capacity(steps.len());
        for step in steps {
            if advance(&mut segment, step, rate) {
                changes.push(segment);
            }
        }
        Self {
            start,
            changes,
            rate,
        }
    }

    pub fn base(&self) -> f64 {
        self.start.bpm
    }

    fn frame(&self, tick: f64) -> f64 {
        let end = self.changes.partition_point(|seg| seg.tick0 < tick);
        let segment = self.changes[..end].last().unwrap_or(&self.start);
        frame_at(*segment, tick, self.rate)
    }

    /// Input pairs are absolute frame and song tick, including the carried
    /// anchor. Return source, destination and length in stereo sample units.
    /// Only the receiving track knows its right edge, so it clips that end.
    pub fn spans(&self, t0: f64, frames: f64, anchors: &[[f64; 2]]) -> Vec<f64> {
        let mut spans = Vec::with_capacity(anchors.len() * 3);
        let end = t0 + frames;
        for (i, &[frame, tick]) in anchors.iter().enumerate() {
            let from = t0.max(frame);
            let to = anchors.get(i + 1).map_or(end, |next| end.min(next[0]));
            if to <= from {
                continue;
            }
            let src = self.frame(tick) + (from - frame);
            let skip = (-src).max(0.0);
            if from + skip < to {
                spans.extend([
                    (src + skip) * 2.0,
                    (from - t0 + skip) * 2.0,
                    (to - from - skip) * 2.0,
                ]);
            }
        }
        spans
    }
}
