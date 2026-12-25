use crate::{LEGACY_SCENES, RETURNS, SCENES};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

const LEGACY_TRACKS: u32 = 32;
const SILENCE: f64 = -70.0;

/// The saved project and each of its snapshots must support the same reader.
/// A non-default scene name, extra scene property or populated slot claims a row.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn compact_rows(scenes: u32, tracks: u32, last_claimed: f64, meter: bool, inline: bool) -> u32 {
    if scenes == SCENES
        && tracks <= LEGACY_TRACKS
        && last_claimed < LEGACY_SCENES as f64
        && !meter
        && !inline
    {
        LEGACY_SCENES
    } else {
        0
    }
}

// Math.max(0, -0) in an imported song yields positive zero.
fn unit(value: f64) -> f64 {
    if value <= 0.0 { 0.0 } else { value.min(1.0) }
}

/// Result order: swing, launch quantum, master fader, return count.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn project_defaults(
    swing: f64,
    quantum: f64,
    master: f64,
    returns: Option<u32>,
    bar_ticks: f64,
) -> Vec<f64> {
    vec![
        if swing.is_finite() { unit(swing) } else { 0.0 },
        if quantum.is_finite() && quantum > 0.0 {
            quantum
        } else {
            bar_ticks
        },
        if master.is_finite() { master } else { 0.0 },
        returns.unwrap_or(2).clamp(1, RETURNS) as f64,
    ]
}

/// A missing numeric value is NaN. A JSON null in the volume field represents
/// the legacy -Infinity silence value and is passed as None.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn channel_volume(volume: Option<f64>, bus: bool) -> f64 {
    let v = volume.unwrap_or(SILENCE);
    match (bus, v.is_nan()) {
        (true, true) => 0.0,
        (true, false) => v.clamp(SILENCE, 6.0),
        (false, true) => -6.0,
        (false, false) => v,
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn channel_pan(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(-1.0, 1.0)
    } else {
        0.0
    }
}

/// An empty vector omits the sends field. Otherwise the result has one entry
/// per return, with NaN for disabled sends so the host can restore null slots.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn send_levels(levels: &[f64], returns: u32) -> Vec<f64> {
    let mut sends = Vec::new();
    let count = returns.min(RETURNS) as usize;
    for (i, &v) in levels.iter().take(count).enumerate() {
        if v.is_finite() && v > SILENCE {
            if sends.is_empty() {
                sends.resize(count, f64::NAN);
            }
            sends[i] = v.min(6.0);
        }
    }
    sends
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn slot_mix(mix: f64) -> Option<f64> {
    (mix.is_finite() && mix < 1.0).then(|| unit(mix))
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_sidechain(utf16_length: u32) -> bool {
    (1..=64).contains(&utf16_length)
}

/// Wrap first, then snap. A start rounded up to the loop end lands on zero.
/// Differences between negative half ties in JS and Rust disappear under
/// the one-step minimum for duration. Preserve NaN from malformed live takes.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn recorded_note(length: f64, start: f64, end: f64, velocity: f64, grid: f64) -> Vec<f64> {
    let step = if grid > 0.0 { grid } else { 1.0 };
    let local = (start % length + length) % length;
    let tick = (local / step).round() * step;
    let duration = ((end - start) / step).round() * step;
    vec![
        if tick >= length { 0.0 } else { tick },
        if duration.is_nan() || length.is_nan() {
            f64::NAN
        } else {
            duration.max(step).min(length)
        },
        if velocity.is_nan() {
            velocity
        } else {
            unit(velocity)
        },
    ]
}
