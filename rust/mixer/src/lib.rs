//! Shared sample-domain math for the CPAL callback, worklet and offline mix.
//! The live desktop path rounds each product to f32. Browser and export round
//! at the destination write, after adding the full-precision product.
use std::ops::{Add, Mul};

mod click;
pub use click::{CLICK_FRAMES, click_frames, click_sample, click_sample_with, native_clicks};

pub const RATE: usize = 48_000;
pub const BLOCK: usize = 512;
pub const QUANTUM: usize = 128;
pub const RING_TRACKS: usize = 64;
pub const RING_RETURNS: usize = 8;
pub const MASTER_RING: usize = RING_TRACKS + RING_RETURNS;
pub const RINGS: usize = MASTER_RING + 1;
pub type Stereo = [f32; 2];

trait Level: Copy + From<f32> + Mul<Output = Self> + Add<Output = Self> {
    fn sample(self) -> f32;
    fn peak(self, left: Self, right: Self) -> Self;
}

impl Level for f32 {
    #[inline]
    fn sample(self) -> f32 {
        self
    }

    #[inline]
    fn peak(self, left: Self, right: Self) -> Self {
        self.max(left.abs()).max(right.abs())
    }
}

impl Level for f64 {
    #[inline]
    fn sample(self) -> f32 {
        self as f32
    }

    #[inline]
    fn peak(self, left: Self, right: Self) -> Self {
        // The browser compares each channel against the finite running peak.
        // This also avoids two NaN-propagation fixups per sample on Wasm.
        let left = left.abs();
        let right = right.abs();
        let peak = if left > self { left } else { self };
        if right > peak { right } else { peak }
    }
}

#[inline]
fn accumulate<T: Level>(
    dst: &mut [Stereo],
    src: &[Stereo],
    mut peak: T,
    gain: impl Fn(usize) -> [T; 2],
    direct: bool,
) -> T {
    for (i, (out, frame)) in dst.iter_mut().zip(src).enumerate() {
        let [gl, gr] = gain(i);
        let left = T::from(frame[0]) * gl;
        let right = T::from(frame[1]) * gr;
        peak = peak.peak(left, right);
        if direct {
            out[0] = (T::from(out[0]) + left).sample();
            out[1] = (T::from(out[1]) + right).sample();
        }
    }
    peak
}

/// A native callback may end inside a quantum. Continue its peak measurement
/// across the remaining spans, including rings that were summed by a bus.
#[inline]
pub fn mix_native(
    dst: &mut [Stereo],
    src: &[Stereo],
    gains: Stereo,
    direct: bool,
    peak: f32,
) -> f32 {
    accumulate(dst, src, peak, |_| gains, direct)
}

// Bus sums discard the meter. Inline across crate boundaries so optimized
// builds can remove the peak reduction from that hot loop.
#[inline(always)]
pub fn mix_into(dst: &mut [Stereo], src: &[Stereo], gains: [f64; 2]) -> f64 {
    accumulate(dst, src, 0.0, |_| gains, true)
}

/// Supply rings in ascending layout order regardless of device response order.
/// A ring already summed by a bus must not be heard a second time.
pub fn mix_direct<'a>(
    dst: &mut [Stereo],
    rings: impl IntoIterator<Item = (usize, &'a [Stereo])>,
    direct: &[u8],
    gains: &[f32],
) {
    let pairs = gains.as_chunks::<2>().0;
    for (ring, pcm) in rings {
        if ring < RINGS
            && direct.get(ring).is_some_and(|&v| v != 0)
            && let Some(gain) = pairs.get(ring)
        {
            mix_into(dst, pcm, gain.map(f64::from));
        }
    }
}

#[inline]
pub fn peak_of(src: &[Stereo], gains: [f64; 2]) -> f64 {
    src.iter().fold(0.0, |peak, frame| {
        peak.peak(
            f64::from(frame[0]) * gains[0],
            f64::from(frame[1]) * gains[1],
        )
    })
}

#[inline]
fn output<T: Level>(sample: f32, gain: T, click: f32, peak: &mut T) -> f32 {
    let value = T::from(sample) * gain + T::from(click);
    *peak = peak.peak(value, T::from(0.0));
    value.sample().clamp(-1.0, 1.0)
}

/// Clicks bypass the master fader. Peaks are measured before clipping.
#[inline]
pub fn output_native(sample: f32, gain: f32, click: f32, peak: &mut f32) -> f32 {
    output(sample, gain, click, peak)
}

#[inline]
pub fn output_web(sample: f32, gain: f64, click: f32, peak: &mut f64) -> f32 {
    output(sample, gain, click, peak)
}

/// The end values belong to the first sample of the following block.
#[inline(always)]
pub fn mix_ramp(dst: &mut [Stereo], src: &[Stereo], from: [f64; 2], to: [f64; 2]) -> f64 {
    if from == to || src.is_empty() {
        return mix_into(dst, src, from);
    }
    let step = [
        (to[0] - from[0]) / src.len() as f64,
        (to[1] - from[1]) / src.len() as f64,
    ];
    accumulate(
        dst,
        src,
        0.0,
        |i| [from[0] + step[0] * i as f64, from[1] + step[1] * i as f64],
        true,
    )
}
