use crate::integer;
use std::collections::HashMap;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_time::{MAX_BPM, MIN_BPM};

/// Stable sort, then keep the last valid value at any one tick.
/// Both signed zeroes denote the same tick.
fn unique<const N: usize>(mut rows: Vec<[f64; N]>) -> Vec<[f64; N]> {
    rows.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap());
    rows.dedup_by(|later, earlier| {
        if earlier[0] != later[0] {
            return false;
        }
        *earlier = *later;
        true
    });
    rows
}

/// [tick, bpm, ramp]. An absent or invalid ramp is encoded as zero.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_tempo(rows: &[f64]) -> Vec<f64> {
    let points = rows
        .as_chunks::<3>()
        .0
        .iter()
        .filter(|r| integer(r[0], 0.0) && r[1].is_finite())
        .map(|r| {
            [
                r[0],
                r[1].clamp(MIN_BPM, MAX_BPM),
                if integer(r[2], 1.0) { r[2] } else { 0.0 },
            ]
        })
        .collect();
    unique(points).into_flattened()
}

/// In each lane the input header is [device+param handle, point count],
/// followed by [tick, value] pairs. A later empty lane deletes an earlier
/// one. Return the winning source indices in last-occurrence order.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_automation(rows: &[f64]) -> Vec<f64> {
    let mut latest = HashMap::new();
    let mut lanes = Vec::new();
    let mut data = rows;
    while let [key, count, rest @ ..] = data {
        let size = (*count as usize).min(rest.len() / 2) * 2;
        latest.insert(*key as usize, lanes.len());
        lanes.push(&rest[..size]);
        data = &rest[size..];
    }
    let mut indices: Vec<_> = latest.into_values().collect();
    indices.sort_unstable();
    let mut out = Vec::with_capacity(rows.len());
    for i in indices {
        let points = unique(
            lanes[i]
                .as_chunks::<2>()
                .0
                .iter()
                .filter(|r| integer(r[0], 0.0) && r[1].is_finite())
                .map(|p| [p[0], p[1]])
                .collect(),
        );
        if !points.is_empty() {
            out.extend([i as f64, points.len() as f64]);
            out.extend(points.into_flattened());
        }
    }
    out
}
