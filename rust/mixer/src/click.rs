use crate::RATE;
use std::f64::consts::TAU;

pub const CLICK_FRAMES: usize = RATE / 40;

fn tone(accent: bool) -> (f64, f64) {
    if accent { (1760., 0.5) } else { (1320., 0.32) }
}

pub fn click_frames(sample_rate: f64) -> usize {
    (sample_rate * 0.025).round() as usize
}

/// Preserve the browser's evaluation order before the f32 write to its click buffer.
pub fn click_sample(i: f64, accent: bool, sample_rate: f64) -> f64 {
    click_sample_with(i, accent, sample_rate, f64::sin, f64::exp)
}

/// Let the legacy scalar API retain its host's mathematical functions.
pub fn click_sample_with(
    i: f64,
    accent: bool,
    sample_rate: f64,
    sin: impl FnOnce(f64) -> f64,
    exp: impl FnOnce(f64) -> f64,
) -> f64 {
    if i < 0.0 || i >= click_frames(sample_rate) as f64 {
        return 0.0;
    }
    let (hz, gain) = tone(accent);
    let env = exp(-i / (sample_rate * 0.0035));
    sin(TAU * hz * i / sample_rate) * env * gain
}

/// The CPAL path converts to seconds first, then precomputes the f32 wave.
pub fn native_clicks() -> [[f32; CLICK_FRAMES]; 2] {
    std::array::from_fn(|accent| {
        let (hz, gain) = tone(accent == 1);
        std::array::from_fn(|i| {
            let t = i as f64 / RATE as f64;
            ((TAU * hz * t).sin() * (-t / 0.0035).exp() * gain) as f32
        })
    })
}
