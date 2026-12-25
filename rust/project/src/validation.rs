use crate::{EFFECTS, LEGACY_SCENES, RETURNS, SCENES, TRACKS};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Distinguish an omitted field from null and other hand-edited values.
/// Arrays are objects too, but only arrays can represent sends and slots.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Missing,
    Null,
    Boolean,
    Number,
    Text,
    Array,
    Object,
    Other,
}

impl Field {
    fn allows(self, expected: Self) -> bool {
        self == Self::Missing || self == expected
    }

    fn object(self) -> bool {
        matches!(self, Self::Object | Self::Array)
    }
}

/// Counts use zero for an absent list, -1 for a present non-array.
/// The original range comparisons admit numeric NaN in a live document.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn header_error(
    bpm: Option<f64>,
    tracks: i32,
    rows: i32,
    master_volume: Field,
) -> Option<String> {
    if !bpm.is_some_and(|v| v.is_nan() || (20.0..=300.0).contains(&v)) {
        return Some("bad bpm".into());
    }
    if !(1..=TRACKS as i32).contains(&tracks) {
        return Some("bad tracks".into());
    }
    if rows != LEGACY_SCENES as i32 && rows != SCENES as i32 {
        return Some("bad scenes".into());
    }
    if !master_volume.allows(Field::Number) {
        return Some("bad master volume".into());
    }
    None
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn bus_error(returns: i32, master_effects: i32) -> Option<String> {
    if !(0..=RETURNS as i32).contains(&returns) {
        return Some("bad returns".into());
    }
    if !(0..=EFFECTS as i32).contains(&master_effects) {
        return Some("bad master chain".into());
    }
    None
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_return(bus: Field, effects: i32) -> bool {
    (bus == Field::Null || bus.object()) && (0..=EFFECTS as i32).contains(&effects)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn device_error(
    bus: bool,
    id: Field,
    kind: Field,
    bypass: Field,
    sidechain: Field,
) -> Option<String> {
    if id != Field::Text || kind != Field::Text {
        return Some(if bus { "bad bus device" } else { "bad device" }.into());
    }
    if !bypass.allows(Field::Boolean) {
        return Some("bad bypass".into());
    }
    if !bus && !sidechain.allows(Field::Text) {
        return Some("bad sidechain".into());
    }
    None
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_editor(editor: &str) -> bool {
    matches!(editor, "roll" | "steps" | "tracker")
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn track_error(
    track: Field,
    slots: i32,
    rows: i32,
    editor: Option<String>,
    lock: Field,
) -> Option<String> {
    if !track.object() {
        return Some("bad track".into());
    }
    if slots != rows {
        return Some("bad slots".into());
    }
    if editor.is_some_and(|name| !valid_editor(&name)) {
        return Some("bad editor".into());
    }
    if !lock.allows(Field::Boolean) {
        return Some("bad editor lock".into());
    }
    None
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn routing_error(sends: Field, effects: i32, group: Field, output: Field) -> Option<String> {
    if !sends.allows(Field::Array) {
        return Some("bad sends".into());
    }
    // Old track records may omit effects or carry a non-array placeholder.
    if effects > EFFECTS as i32 {
        return Some("too many effects".into());
    }
    if !group.allows(Field::Boolean) {
        return Some("bad group".into());
    }
    if !output.allows(Field::Text) {
        return Some("bad output".into());
    }
    None
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_frozen(sample_length: u32, frames: f64) -> bool {
    sample_length > 0 && frames > 0.0 && frames.fract() == 0.0
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_follow(bars: f64, action: &str, chance: Option<f64>) -> bool {
    (1.0..=64.0).contains(&bars)
        && bars.fract() == 0.0
        && matches!(action, "next" | "prev" | "first" | "any" | "again" | "stop")
        && chance.is_none_or(|v| (0.0..=1.0).contains(&v))
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_clip(ticks: f64, notes: Field) -> bool {
    (1.0..=9_007_199_254_740_991.0).contains(&ticks)
        && ticks.fract() == 0.0
        && notes == Field::Array
}
