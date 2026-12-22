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
            let retain = self.len.min(self.target.saturating_sub(frames));
            self.start = (self.start + self.len - retain) % cap;
            self.len = retain;
            skip = frames.saturating_sub(self.target);
            frames -= skip;
        }
        let offset = (self.start + self.len) % cap;
        self.len += frames;
        self.primed |= self.len >= self.target;
        let (before, after) = self.samples.split_at_mut(offset * 2);
        let first = after.len().min(frames * 2);
        (
            skip * 2,
            &mut after[..first],
            &mut before[..frames * 2 - first],
        )
    }

    /// Check readiness before touching the destination. Consuming a successful
    /// read does not release the two slices until their caller has copied them.
    fn consume(&mut self, frames: usize) -> Option<(&[f32], &[f32])> {
        if self.primed && self.len < frames {
            self.primed = false;
            self.underflows += 1.;
        }
        if !self.primed {
            return None;
        }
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
}
