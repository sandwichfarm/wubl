use crate::{integer, platform::*, value::*};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_time::TICKS_PER_BAR;

/// Keep error priority stable when a hand-edited file contains several
/// problems. Opaque inline clips and meter groups use their normal readers.
pub fn check_arrangement(
    v: &Value,
    max_tracks: usize,
    mut valid_inline_clips: impl FnMut(&Value) -> bool,
    mut valid_meters: impl FnMut(&Value) -> bool,
) -> Option<&'static str> {
    if !object(v) {
        return Some("bad arrangement");
    }
    let lanes = field(v, "lanes");
    if array_len(&lanes).is_none_or(|n| n > max_tracks) {
        return Some("bad lanes");
    }
    for lane in items(&lanes) {
        if !is_array(&lane) {
            return Some("bad lane");
        }
        // Clip payloads belong to the host. A single lane check avoids
        // crossing the Wasm boundary once per region just to find them.
        if !valid_inline_clips(&lane) {
            return Some("bad timeline clip");
        }
    }
    if let Some(meter) = get(v, "meter")
        && (array_len(&meter).is_none_or(|n| n > 10_000) || !valid_meters(&meter))
    {
        return Some("bad meter");
    }
    if get(v, "tempo").is_some_and(|t| !is_array(&t)) {
        return Some("bad tempo");
    }
    if get(v, "automation").is_some_and(|a| !is_array(&a)) {
        return Some("bad automation");
    }
    None
}

fn loop_brace(v: &Value) -> Value {
    let ticks = finite(v, "startTick")
        .zip(finite(v, "endTick"))
        .filter(|&(a, b)| integer(a, 0.0) && integer(b, 1.0) && b > a);
    let (a, b) = ticks.unwrap_or((0.0, TICKS_PER_BAR * 4.0));
    let on = ticks.is_some() && field(v, "on").as_bool() == Some(true);
    record([
        ("startTick", Some(a.into())),
        ("endTick", Some(b.into())),
        ("on", Some(on.into())),
    ])
}

fn marker(v: &Value) -> Option<(f64, Value)> {
    let tick = finite(v, "tick").filter(|x| integer(*x, 0.0))?;
    let name = prefix(&word(v, "name")?, 16);
    Some((
        tick,
        record([("tick", Some(tick.into())), ("name", Some(name))]),
    ))
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_timeline(v: &Value) -> Value {
    let mut markers: Vec<_> = list(v, "markers").iter().filter_map(marker).collect();
    markers.sort_by(|(a, _), (b, _)| a.partial_cmp(b).unwrap());
    record([
        ("loop", Some(loop_brace(&field(v, "loop")))),
        (
            "markers",
            Some(array(markers.into_iter().map(|(_, m)| m).collect())),
        ),
    ])
}
