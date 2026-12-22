use crate::at_least_one;
use wubl_time::js_round;

#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn to_mono(pcm: &[f32]) -> Vec<f32> {
    pcm.as_chunks::<2>()
        .0
        .iter()
        .map(|&[left, right]| ((f64::from(left) + f64::from(right)) * 0.5) as f32)
        .collect()
}

/// Linear interpolation on interleaved stereo frames. The source position is
/// anchored at frame zero to avoid drift and preserve the stored sample bytes.
#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn resample(pcm: &[f32], from: f64, to: f64) -> Vec<f32> {
    if from == to {
        return pcm.to_vec();
    }
    let input = pcm.as_chunks::<2>().0;
    let frames = at_least_one(input.len() as f64 * to / from) as usize;
    if input.is_empty() {
        return vec![f32::NAN; frames * 2];
    }
    let step = from / to;
    let last = input.len() - 1;
    let mut out = Vec::new();
    // Reject impossible lengths (e.g. a zero source rate) without trapping
    // or overflowing a Wasm allocation. The host surfaces the RangeError.
    if out.try_reserve_exact(frames.saturating_mul(2)).is_err() {
        return out;
    }
    for f in 0..frames {
        let x = f as f64 * step;
        let floor = x.floor();
        let frac = x - floor;
        let index = (floor as usize).min(last);
        let a = input[index];
        let b = input[(index + 1).min(last)];
        for channel in 0..2 {
            out.push((f64::from(a[channel]) * (1.0 - frac) + f64::from(b[channel]) * frac) as f32);
        }
    }
    out
}

const HOP: usize = 256;

/// Preserve the Float32 envelope quantization before comparing energy rises.
fn energy(window: &[f32; HOP]) -> f64 {
    let sum = window
        .iter()
        .fold(0.0, |acc, &v| acc + f64::from(v) * f64::from(v));
    f64::from((sum / HOP as f64).sqrt() as f32)
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn transient_slices(mono: &[f32], max: f64, min_gap: f64, sample_rate: f64) -> Vec<f64> {
    let mut envelope = mono.as_chunks::<HOP>().0.iter().map(energy);
    let mut prev = envelope.next().unwrap_or_default();
    let mut avg = prev;
    let mut candidates = Vec::new();
    for (i, current) in envelope.enumerate() {
        let rise = current - prev.max(avg);
        if rise > 0.02 && current > avg * 1.6 {
            candidates.push(((i + 1) * HOP, rise));
        }
        avg = avg * 0.9 + current * 0.1;
        prev = current;
    }
    candidates.sort_unstable_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let gap = js_round(min_gap * sample_rate);
    let mut picked = vec![0.0_f64];
    for (at, _) in candidates {
        if picked.len() as f64 >= max {
            break;
        }
        let at = at as f64;
        if picked.iter().all(|p| (p - at).abs() >= gap) {
            picked.push(at);
        }
    }
    picked.sort_unstable_by(f64::total_cmp);
    picked
}
