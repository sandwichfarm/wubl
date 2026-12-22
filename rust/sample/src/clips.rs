use crate::{MAX_SAMPLE_FRAMES, MAX_SLICES, ROOT_NOTE, SAMPLE_RATE, SLICE_NOTE, at_least_one};
use wubl_time::{PPQ, TICKS_PER_BAR, js_round};

#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

/// The host checks object shape and content addresses. Invalid numeric fields
/// arrive as NaN so errors retain the file format's validation order.
#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn check_region(start: f64, frames: f64, bpm: f64, gain: f64) -> Option<String> {
    if !start.is_finite() || start < 0.0 || !(frames > 0.0 && frames <= MAX_SAMPLE_FRAMES) {
        Some("bad audio region".into())
    } else if !(20.0..=999.0).contains(&bpm) {
        Some("bad audio bpm".into())
    } else if !gain.is_finite() {
        Some("bad audio gain".into())
    } else {
        None
    }
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn normalize_region(start: f64, frames: f64, gain: f64, slices: &[f64]) -> Vec<f64> {
    let count = at_least_one(frames);
    let gain = if gain.is_finite() {
        gain.clamp(-70.0, 24.0)
    } else {
        0.0
    };
    let start = if start <= 0.0 { 0.0 } else { js_round(start) };
    let mut region = vec![start, count, gain];
    if !slices.is_empty() {
        region.extend(normalize_slices(slices, count));
    }
    region
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn normalize_slices(slices: &[f64], frames: f64) -> Vec<f64> {
    let mut points = Vec::with_capacity(slices.len() + 1);
    points.push(0.0);
    points.extend(
        slices
            .iter()
            .copied()
            .map(js_round)
            .filter(|&x| x > 0.0 && x < frames),
    );
    points.sort_unstable_by(f64::total_cmp);
    points.dedup();
    points.truncate(MAX_SLICES);
    points
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn warp_ratio(warp: bool, bpm: f64, song_bpm: f64) -> f64 {
    if warp { bpm / song_bpm } else { 1.0 }
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn ticks_per_frame(bpm: f64, sample_rate: f64) -> f64 {
    bpm / 60.0 * PPQ / sample_rate
}

/// Triples of (tick, duration, pitch). A sliced warped region lands on the
/// source beat grid at any song tempo.
#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn audio_notes(
    frames: f64,
    slices: &[f64],
    length_ticks: f64,
    warp: bool,
    bpm: f64,
    song_bpm: f64,
) -> Vec<f64> {
    if slices.len() < 2 {
        return vec![0.0, length_ticks, ROOT_NOTE];
    }
    let ticks = ticks_per_frame(if warp { bpm } else { song_bpm }, SAMPLE_RATE);
    let mut notes = Vec::with_capacity(3 * slices.len());
    for (i, start) in slices.iter().enumerate() {
        let tick = js_round(start * ticks);
        if tick >= length_ticks {
            break;
        }
        let end = js_round(slices.get(i + 1).copied().unwrap_or(frames) * ticks);
        notes.extend([
            tick,
            (end.min(length_ticks) - tick).max(1.0),
            SLICE_NOTE + i as f64,
        ]);
    }
    notes
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn audio_bars(frames: f64, bpm: f64) -> f64 {
    at_least_one(frames * ticks_per_frame(bpm, SAMPLE_RATE) / TICKS_PER_BAR)
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn guess_bpm(frames: f64) -> f64 {
    let seconds = frames / SAMPLE_RATE;
    let mut best = 120.0;
    let mut distance = f64::INFINITY;
    for bars in [1.0, 2.0, 4.0, 8.0, 16.0] {
        let bpm = bars * 4.0 * 60.0 / seconds;
        let delta = (bpm - 120.0).abs();
        if (80.0..180.0).contains(&bpm) && delta < distance {
            best = bpm;
            distance = delta;
        }
    }
    js_round(best * 100.0) / 100.0
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn grid_slices(frames: f64, n: f64) -> Vec<f64> {
    let count = js_round(n).clamp(1.0, MAX_SLICES as f64);
    (0..count as usize)
        .map(|i| js_round(i as f64 * frames / count))
        .collect()
}
