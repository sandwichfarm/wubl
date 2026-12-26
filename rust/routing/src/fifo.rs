#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Stereo capture ring. Underflow requires a full pre-roll again. Overflow
/// cuts back to the newest pre-roll so a burst cannot grow monitoring delay.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Capture {
    samples: Vec<f32>,
    start: usize,
    len: usize,
    target: usize,
    max: usize,
    primed: bool,
    // From the last successful read. Missed intervals advance the requested
    // input position. Hard overflow may already have advanced the ring head.
    offset: Option<f64>,
    recovering: bool,
    pub discarded_frames: f64,
    pub underflows: f64,
    pub overflows: f64,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Capture {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(target: usize, max: usize) -> Self {
        Self {
            samples: vec![0.; target.max(max).max(1) * 2],
            start: 0,
            len: 0,
            target,
            max,
            primed: false,
            offset: None,
            recovering: false,
            discarded_frames: 0.,
            underflows: 0.,
            overflows: 0.,
        }
    }

    pub fn frames(&self) -> usize {
        self.len
    }

    pub fn clear(&mut self) {
        self.start = 0;
        self.len = 0;
        self.primed = false;
        self.offset = None;
        self.recovering = false;
    }

    /// A newly connected reader inherits the ordinary live queue, never
    /// the skipped frames or hard-overflow credit of a previous timeline.
    pub fn rebase(&mut self) {
        self.offset = None;
        self.recovering = false;
        self.primed |= self.len >= self.target;
    }

    /// The output clock skipped an interval. Keep the existing capture epoch
    /// only after the first real read and never apply an overflow cut twice.
    pub fn resume(&mut self, frames: f64) -> bool {
        let Some(offset) = &mut self.offset else {
            return false;
        };
        *offset += frames;
        self.recovering |= *offset > 0.;
        *offset > 0.
    }
}

impl Capture {
    /// Reserve exactly the accepted stereo frames. The returned leading skip
    /// and both spans are in interleaved samples. A wrapped write needs at
    /// most two contiguous copies, even when the chunk exceeds capacity.
    fn reserve(&mut self, mut frames: usize) -> (usize, &mut [f32], &mut [f32]) {
        let cap = self.samples.len() / 2;
        let mut skip = 0;
        if self.len + frames > self.max {
            self.overflows += 1.;
            if let Some(offset) = &mut self.offset {
                *offset -= (self.len + frames).saturating_sub(self.target) as f64;
            }
            let retain = self.len.min(self.target.saturating_sub(frames));
            self.start = (self.start + self.len - retain) % cap;
            self.len = retain;
            skip = frames.saturating_sub(self.target);
            frames -= skip;
        }
        let offset = (self.start + self.len) % cap;
        self.len += frames;
        self.primed |= !self.recovering && self.len >= self.target;
        let (before, after) = self.samples.split_at_mut(offset * 2);
        let first = after.len().min(frames * 2);
        (
            skip * 2,
            &mut after[..first],
            &mut before[..frames * 2 - first],
        )
    }

    fn miss(&mut self, frames: usize) {
        if self.primed {
            self.primed = false;
            self.underflows += 1.;
        }
        if let Some(offset) = &mut self.offset {
            *offset += frames as f64;
        }
    }

    /// A coalesced clock can precede its capture burst. Wait for both the
    /// usual pre-roll and a complete current block. Preserve alignment across
    /// short reads until the burst ends and a full pre-roll is seen again.
    fn align(&mut self, frames: usize) -> bool {
        let skip = self.offset.unwrap_or_default() as usize;
        let required = skip.saturating_add(frames);
        if required > self.max {
            // The interval can no longer be identified inside this ring.
            // Report the loss and require a fresh pre-roll instead of waiting forever.
            self.miss(frames);
            self.discarded_frames += self.len as f64;
            self.clear();
            return false;
        }
        if self.len < required || (!self.primed && self.len < self.target) {
            self.miss(frames);
            return false;
        }
        self.primed = true;
        self.recovering = skip != 0 || self.len < self.target;
        if skip != 0 {
            self.start = (self.start + skip) % (self.samples.len() / 2);
            self.len -= skip;
            self.discarded_frames += skip as f64;
        }
        true
    }

    /// Check readiness before touching the destination. Consuming a successful
    /// read does not release the two slices until their caller has copied them.
    fn consume(&mut self, frames: usize) -> Option<(&[f32], &[f32])> {
        if self.recovering && !self.align(frames) {
            return None;
        }
        if !self.primed || self.len < frames {
            self.miss(frames);
            return None;
        }
        self.offset = Some(0.);
        let (before, after) = self.samples.split_at(self.start * 2);
        let first = after.len().min(frames * 2);
        self.start = (self.start + frames) % (self.samples.len() / 2);
        self.len -= frames;
        Some((&after[..first], &before[..frames * 2 - first]))
    }
}

// Native callers transfer stereo spans through borrowed slices.
#[cfg(not(target_arch = "wasm32"))]
impl Capture {
    pub fn push(&mut self, data: &[f32]) {
        let (skip, head, tail) = self.reserve(data.len() / 2);
        let (first, rest) = data[skip..].split_at(head.len());
        head.copy_from_slice(first);
        tail.copy_from_slice(&rest[..tail.len()]);
    }

    pub fn read(&mut self, dst: &mut [f32]) -> bool {
        let Some((head, tail)) = self.consume(dst.len() / 2) else {
            return false;
        };
        let (first, rest) = dst.split_at_mut(head.len());
        first.copy_from_slice(head);
        rest[..tail.len()].copy_from_slice(tail);
        true
    }

    pub fn take(&mut self, frames: usize) -> Option<Vec<f32>> {
        let (head, tail) = self.consume(frames)?;
        Some([head, tail].concat())
    }
}

// Borrow the host's typed arrays as handles. wasm-bindgen slice parameters
// would allocate a staging buffer and import the previous output on every
// read. js-sys copies directly to or from the current linear memory instead.
#[cfg(target_arch = "wasm32")]
use js_sys::Float32Array;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
impl Capture {
    pub fn push(&mut self, input: &Float32Array) {
        let samples = input.length() as usize;
        let (skip, head, tail) = self.reserve(samples / 2);
        if head.len() == samples {
            input.copy_to(head);
        } else {
            let at = (skip + head.len()) as u32;
            input.subarray(skip as u32, at).copy_to(head);
            if !tail.is_empty() {
                input.subarray(at, at + tail.len() as u32).copy_to(tail);
            }
        }
    }

    pub fn read(&mut self, destination: &Float32Array) -> bool {
        let Some((head, tail)) = self.consume(destination.length() as usize / 2) else {
            return false;
        };
        deliver(destination, head, tail);
        true
    }

    pub fn take(&mut self, frames: usize) -> Option<Float32Array> {
        let (head, tail) = self.consume(frames)?;
        let destination = Float32Array::new_with_length((frames * 2) as u32);
        deliver(&destination, head, tail);
        Some(destination)
    }
}

#[cfg(target_arch = "wasm32")]
fn deliver(dst: &Float32Array, head: &[f32], tail: &[f32]) {
    let at = head.len() as u32;
    if at == dst.length() {
        dst.copy_from(head);
    } else {
        dst.subarray(0, at).copy_from(head);
        dst.subarray(at, at + tail.len() as u32).copy_from(tail);
    }
}

#[cfg(test)]
mod tests {
    use super::Capture;

    #[test]
    fn primes_after_start_or_starvation_and_preserves_a_failed_destination() {
        let mut fifo = Capture::new(2, 4);
        fifo.push(&[1., -1., 42.]);
        assert_eq!(fifo.take(1), None);
        fifo.push(&[2., -2.]);
        assert_eq!(fifo.take(2).unwrap(), [1., -1., 2., -2.]);
        assert_eq!(fifo.take(1), None);
        fifo.push(&[3., -3.]);
        let mut pair = [7., 8.];
        assert!(!fifo.read(&mut pair));
        assert_eq!(pair, [7., 8.]);
        assert_eq!(fifo.underflows, 1.);
        fifo.push(&[4., -4.]);
        assert!(fifo.read(&mut pair));
        assert_eq!(pair, [3., -3.]);
        fifo.clear();
        assert_eq!(fifo.frames(), 0);
        assert_eq!(fifo.underflows, 1.);
        assert_eq!(fifo.take(1), None);
    }

    #[test]
    fn wraps_both_ways_and_counts_each_backlog_cut_once() {
        let mut fifo = Capture::new(3, 5);
        let initial = [1., -1., 2., -2., 3., -3., 4., -4.];
        fifo.push(&initial);
        assert_eq!(fifo.take(3).unwrap(), initial[..6]);
        fifo.push(&initial);
        assert_eq!(fifo.frames(), 5);
        assert_eq!(fifo.take(3).unwrap(), [4., -4., 1., -1., 2., -2.]);
        fifo.push(&initial[..6]);
        fifo.push(&[9., -9.]);
        assert_eq!(fifo.frames(), 3);
        assert_eq!(fifo.take(3).unwrap(), [2., -2., 3., -3., 9., -9.]);
        fifo.push(&[0.; 14]);
        assert_eq!(fifo.take(3).unwrap(), [0.; 6]);
        assert_eq!(fifo.overflows, 2.);
    }

    #[test]
    fn waits_for_current_capture_and_advances_through_late_silence() {
        let mut fifo = Capture::new(4, 16);
        assert!(!fifo.resume(10.));
        fifo.push(&[0., 0., 1., -1., 2., -2., 3., -3.]);
        assert_eq!(fifo.take(1).unwrap()[0], 0.);
        assert!(fifo.resume(4.));
        let mut dst = [99., -99.];
        assert!(!fifo.read(&mut dst));
        fifo.push(&[4., -4., 5., -5.]);
        assert!(!fifo.read(&mut dst));
        assert_eq!(dst, [99., -99.]);
        fifo.push(&[6., -6., 7., -7., 8., -8., 9., -9., 10., -10.]);
        assert!(fifo.read(&mut dst));
        assert_eq!(dst, [7., -7.]);
        assert_eq!(fifo.frames(), 3);
        assert_eq!(fifo.discarded_frames, 6.);
        assert_eq!((fifo.underflows, fifo.overflows), (1., 0.));
        fifo.push(&[11., -11.]);
        assert_eq!(fifo.take(1).unwrap(), [8., -8.]);
        fifo.clear();
        assert!(!fifo.resume(6.));
        assert_eq!(fifo.discarded_frames, 6.);
    }

    #[test]
    fn debits_prior_overflow_only_once_and_restarts_safely_beyond_the_ring() {
        let mut fifo = Capture::new(3, 5);
        fifo.push(&[0., 0., 1., -1., 2., -2.]);
        assert!(fifo.take(1).is_some());
        fifo.push(&[3., -3., 4., -4., 5., -5., 6., -6.]);
        assert_eq!(fifo.overflows, 1.);
        assert!(fifo.resume(4.));
        assert_eq!(fifo.take(1).unwrap(), [5., -5.]);
        assert_eq!(fifo.discarded_frames, 1.);
        assert!(fifo.resume(4_294_967_296.));
        assert!(fifo.take(1).is_none());
        assert_eq!(fifo.frames(), 0);
        assert_eq!(fifo.discarded_frames, 2.);
        fifo.push(&[7., -7., 8., -8.]);
        assert!(fifo.take(1).is_none());
        fifo.push(&[9., -9.]);
        assert_eq!(fifo.take(1).unwrap(), [7., -7.]);
        assert_eq!((fifo.underflows, fifo.overflows), (1., 1.));
    }

    #[test]
    fn pre_roll_overflow_does_not_create_a_read_timeline() {
        let mut fifo = Capture::new(2, 3);
        fifo.push(&[0., 0., 1., -1., 2., -2., 3., -3.]);
        assert!(!fifo.resume(2.));
        assert_eq!(fifo.take(2).unwrap(), [2., -2., 3., -3.]);
        assert_eq!(fifo.overflows, 1.);
        assert_eq!(fifo.discarded_frames, 0.);
    }

    #[test]
    fn rebase_keeps_queued_audio_without_old_skip_or_overflow_credit() {
        let mut fifo = Capture::new(4, 8);
        fifo.push(&[0., 0., 1., -1., 2., -2., 3., -3.]);
        assert_eq!(fifo.take(1).unwrap(), [0., 0.]);
        assert!(fifo.resume(4.));
        assert!(fifo.take(1).is_none());
        fifo.push(&[4., -4.]);
        fifo.rebase();
        assert!(!fifo.resume(1.));
        assert_eq!(fifo.take(1).unwrap(), [1., -1.]);

        fifo.push(&[5., -5., 6., -6., 7., -7., 8., -8., 9., -9., 10., -10.]);
        fifo.rebase();
        assert!(!fifo.resume(8.));
        assert_eq!(fifo.take(1).unwrap(), [7., -7.]);
        assert!(fifo.resume(1.));
        assert_eq!(fifo.take(1).unwrap(), [9., -9.]);
        assert_eq!((fifo.underflows, fifo.overflows), (1., 1.));
        assert_eq!(fifo.discarded_frames, 1.);
    }
}
