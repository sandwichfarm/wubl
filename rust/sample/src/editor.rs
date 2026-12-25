//! Adapter for independent editor queries. The resident planner calls
//! zone_for and keymap_zone directly with compiled metadata and linear gains.
//! Here the caller retains the original strings, gain values and Map identity.

use crate::keymap::Row;
use crate::zones::alternative;
use crate::{AudioClip, KeyZone, Stretched, Zone, zone_for};

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

fn fields(zone: Zone) -> Vec<f64> {
    vec![f64::from(zone.sample), zone.start, zone.frames, zone.semis]
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn audio_zone(
    values: &[f64],
    slices: Vec<f64>,
    pitch: f64,
    song_bpm: f64,
    sample_rate: f64,
) -> Vec<f64> {
    let &[start, frames, bpm, warp, tempo] = values else {
        return Vec::new();
    };
    let clip = AudioClip {
        sample: 0,
        start,
        frames,
        bpm,
        slices,
        warp: warp != 0.0,
        stretched: (!tempo.is_nan()).then_some(Stretched {
            sample: 1,
            bpm: tempo,
        }),
        gain: 1.0,
        reverse: false,
    };
    zone_for(&clip, pitch, song_bpm, sample_rate)
        .map(fields)
        .unwrap_or_default()
}

fn key(row: &Row) -> KeyZone {
    let &[sample, frames, root, lo, hi, start, tune, vlo, vhi, _, _] = row;
    KeyZone {
        sample: sample as u32,
        start,
        frames,
        root,
        tune,
        lo,
        hi,
        vlo,
        vhi,
        gain: 1.0,
        reverse: false,
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn key_indices(rows: &[f64], pitch: f64, velocity: f64) -> Vec<u32> {
    rows.as_chunks()
        .0
        .iter()
        .map(key)
        .filter(|z| z.covers(pitch, velocity))
        .map(|z| z.sample)
        .collect()
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn key_zone(
    rows: &[f64],
    candidates: &[u32],
    pitch: f64,
    turn: f64,
    random: bool,
    sample_rate: f64,
) -> Vec<f64> {
    if candidates.is_empty() {
        return Vec::new();
    }
    let index = candidates[alternative(turn, pitch, random, candidates.len())] as usize;
    rows.as_chunks()
        .0
        .get(index)
        .map(key)
        .map(|z| fields(z.play(pitch, sample_rate)))
        .unwrap_or_default()
}
