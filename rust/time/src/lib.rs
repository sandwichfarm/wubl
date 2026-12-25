//! Musical time shared by the planner, offline rendering and the browser UI.
//! Keep the order of the floating point operations stable across targets.
//! Frames can exceed 32 bits and fractional tempi are part of the project format.

#[cfg(all(feature = "bindings", any(target_arch = "wasm32", test)))]
mod bindings;
mod horizon;
mod meter;
mod pacing;
mod tempo;

pub use horizon::{AdaptiveHorizon, RenderLead};
pub use meter::{
    MeterMap, MeterPoint, meter_bar, meter_beat, meter_groups, normalize_meter, valid_meter,
};
pub use pacing::StartupWindow;
pub use tempo::{
    MAX_BPM, MIN_BPM, TempoPoint, TempoStep, compile_tempo, next_tempo_step, song_frame, tempo_at,
};

use serde::Deserialize;

#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

pub const PPQ: f64 = 960.0;
pub const TICKS_PER_BAR: f64 = PPQ * 4.0;
pub const TICKS_PER_STEP: f64 = PPQ / 4.0;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct TempoSegment {
    pub tick0: f64,
    pub frame0: f64,
    pub bpm: f64,
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn frames_per_tick(bpm: f64, sample_rate: f64) -> f64 {
    sample_rate * 60.0 / (bpm * PPQ)
}

/// Always compute from the anchor. Summing rounded increments would drift.
#[inline]
pub fn frame_at(seg: TempoSegment, tick: f64, sample_rate: f64) -> f64 {
    seg.frame0 + ((tick - seg.tick0) * sample_rate * 60.0 / (seg.bpm * PPQ)).floor()
}

/// Correct the inverse at floating point boundaries by checking the forward map.
pub fn first_tick_at_or_after(seg: TempoSegment, frame: f64, sample_rate: f64) -> f64 {
    let ticks = (frame - seg.frame0) * seg.bpm * PPQ / (sample_rate * 60.0);
    let mut tick = seg.tick0 + ticks.ceil();
    if seg.bpm <= 0.0 || sample_rate <= 0.0 {
        return tick;
    }
    while frame_at(seg, tick, sample_rate) < frame && tick + 1.0 > tick {
        tick += 1.0;
    }
    while frame_at(seg, tick - 1.0, sample_rate) >= frame && tick - 1.0 < tick {
        tick -= 1.0;
    }
    tick
}

pub fn tick_at(seg: TempoSegment, frame: f64, sample_rate: f64) -> f64 {
    first_tick_at_or_after(seg, frame + 1.0, sample_rate) - 1.0
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn quantize_up(tick: f64, quantum: f64) -> f64 {
    if quantum <= 0.0 {
        tick
    } else {
        (tick / quantum).ceil() * quantum
    }
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn swing_tick(tick: f64, amount: f64) -> f64 {
    if amount <= 0.0 || tick % TICKS_PER_STEP != 0.0 || tick / TICKS_PER_STEP % 2.0 != 1.0 {
        return tick;
    }
    tick + js_round(amount * TICKS_PER_STEP * 0.5)
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn format_position(tick: f64) -> String {
    let tick = nonnegative(tick);
    let bar = (tick / TICKS_PER_BAR).floor() + 1.0;
    position(bar, tick % TICKS_PER_BAR, PPQ)
}

fn position(bar: f64, inside: f64, step: f64) -> String {
    let beat = (inside / step).floor() + 1.0;
    let sixteenth = (inside % step / TICKS_PER_STEP).floor() + 1.0;
    if bar.is_nan() {
        return "NaN.NaN.NaN".into();
    }
    if bar == f64::INFINITY {
        return "Infinity.NaN.NaN".into();
    }
    let beat = beat as u8;
    let sixteenth = sixteenth as u8;
    // Format ordinary positions as integers. ECMAScript uses exponential notation at 1e21.
    if bar < 1e16 {
        format!("{:03}.{beat}.{sixteenth}", bar as u64)
    } else if bar < 1e21 {
        format!("{bar}.{beat}.{sixteenth}")
    } else {
        let exponent = format!("{bar:e}").replace('e', "e+");
        format!("{exponent}.{beat}.{sixteenth}")
    }
}

/// Math.round breaks negative ties towards zero and preserves the sign of -0.
pub fn js_round(value: f64) -> f64 {
    let nearest = value.round();
    if value < 0.0 && value - nearest == 0.5 {
        (nearest + 1.0).copysign(value)
    } else {
        nearest
    }
}

/// Like Math.max(0, value), including NaN and signed zero.
fn nonnegative(value: f64) -> f64 {
    if value <= 0.0 { 0.0 } else { value }
}
