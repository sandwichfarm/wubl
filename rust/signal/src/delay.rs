/// Whole-frame stereo delay with independent history on each mix edge.
#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub struct DelayLine {
    history: Vec<f32>,
    position: usize,
    next: Option<f64>,
}

impl DelayLine {
    pub fn new(frames: usize) -> Self {
        Self {
            history: vec![0.0; frames * 2],
            position: 0,
            next: None,
        }
    }

    pub fn frames(&self) -> usize {
        self.history.len() / 2
    }

    pub fn next(&self) -> f64 {
        self.next.unwrap_or(f64::NAN)
    }

    /// Delay one block, clocking silence through a missing input. A seek or a
    /// dropped block clears the existing allocation before it can leak audio.
    pub fn process(&mut self, pcm: Option<&[f32]>, dst: &mut [f32], t0: f64) {
        match pcm {
            Some(input) => dst.copy_from_slice(&input[..dst.len()]),
            None => dst.fill(0.0),
        }
        self.process_in_place(dst, t0);
    }

    pub fn process_in_place(&mut self, pcm: &mut [f32], t0: f64) {
        if self.next.is_some_and(|expected| expected != t0) {
            self.history.fill(0.0);
            self.position = 0;
        }
        self.next = Some(t0 + (pcm.len() / 2) as f64);
        if self.history.is_empty() {
            return;
        }
        // For short delays save the tail once and shift the block in bulk.
        // The next block starts with the entire history already in order.
        let length = self.history.len();
        if length <= pcm.len() / 2 && self.position == 0 {
            let start = pcm.len() - length;
            self.history.swap_with_slice(&mut pcm[start..]);
            pcm.rotate_right(length);
            return;
        }
        // Longer delays advance through contiguous spans of the ring.
        let mut tail = pcm;
        while !tail.is_empty() {
            let count = tail.len().min(self.history.len() - self.position);
            let (span, rest) = tail.split_at_mut(count);
            span.swap_with_slice(&mut self.history[self.position..self.position + count]);
            self.position += count;
            if self.position == self.history.len() {
                self.position = 0;
            }
            tail = rest;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wraps_clocked_silence_and_discards_history_after_seek() {
        let mut delay = DelayLine::new(2);
        assert_eq!(delay.frames(), 2);
        assert!(delay.next().is_nan());
        let mut block = [0.0; 6];
        delay.process(Some(&[1., -1., 2., -2., 3., -3.]), &mut block, 8.);
        assert_eq!(block, [0., 0., 0., 0., 1., -1.]);
        assert_eq!(delay.next(), 11.);
        delay.process(None, &mut block, 11.);
        assert_eq!(block, [2., -2., 3., -3., 0., 0.]);
        delay.process_in_place(&mut block, 14.);
        delay.process(None, &mut block, 18.);
        assert_eq!(block, [0.; 6]);
    }

    #[test]
    fn zero_delay_passes_samples_through() {
        let mut pcm = [1., -1.];
        DelayLine::new(0).process_in_place(&mut pcm, 0.);
        assert_eq!(pcm, [1., -1.]);
    }

    #[test]
    fn short_delay_moves_block_tails_and_ignores_invalid_timestamps() {
        let mut line = DelayLine::new(1);
        let mut block = [1., -1., 2., -2., 3., -3.];
        line.process_in_place(&mut block, 0.);
        assert_eq!(block, [0., 0., 1., -1., 2., -2.]);
        line.process_in_place(&mut block, 3.);
        assert_eq!(block, [3., -3., 0., 0., 1., -1.]);
        line.process_in_place(&mut block, f64::NAN);
        line.process(None, &mut block, 9.);
        assert_eq!(block, [0.; 6]);
    }

    #[test]
    fn alternating_block_lengths_preserve_partial_ring_position() {
        let mut line = DelayLine::new(2);
        line.process_in_place(&mut [1., -1.], 0.);
        let mut block = [2., -2., 3., -3., 4., -4., 5., -5.];
        line.process_in_place(&mut block, 1.);
        assert_eq!(block, [0., 0., 1., -1., 2., -2., 3., -3.]);
    }
}
