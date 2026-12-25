//! Packed editor rows contain a host sample index, frame count, root, key
//! range, offset, tune, velocity range, gain in dB and a reverse flag.
//! Missing optional fields in normalized rows are NaN, distinct from a
//! present value that happens to round to zero.

use crate::{MAX_ZONES, at_least_one};
use wubl_time::js_round;

#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

pub(crate) const WIDTH: usize = 11;
pub(crate) type Row = [f64; WIDTH];

fn check_zone(row: &Row) -> Option<&'static str> {
    let &[sample, frames, root, lo, hi, start, tune, vlo, vhi, gain, _] = row;
    if sample == -2.0 {
        return Some("bad keymap zone");
    }
    if sample == -1.0 {
        return Some("bad keymap sample");
    }
    if ![frames, root, lo, hi].iter().all(|v| v.is_finite()) || frames < 1.0 {
        return Some("bad keymap zone range");
    }
    [
        (start, "bad keymap zone start"),
        (tune, "bad keymap zone tune"),
        (vlo, "bad keymap zone vlo"),
        (vhi, "bad keymap zone vhi"),
        (gain, "bad keymap zone gain"),
    ]
    .into_iter()
    .find_map(|(value, error)| (!value.is_finite()).then_some(error))
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn check_zones(rows: &[f64]) -> Option<String> {
    let (zones, tail) = rows.as_chunks();
    if zones.len() > MAX_ZONES || !tail.is_empty() {
        return Some("bad keymap zones".into());
    }
    zones.iter().find_map(check_zone).map(str::to_owned)
}

fn midi(value: f64) -> f64 {
    js_round(value).clamp(0.0, 127.0) + 0.0
}

fn velocity(value: f64) -> f64 {
    js_round(value * 1000.0) / 1000.0 + 0.0
}

fn normalize(row: &Row) -> Row {
    let &[
        sample,
        frames,
        root,
        a,
        b,
        start,
        tune,
        v1,
        v2,
        gain,
        reverse,
    ] = row;
    let vlo = v1.min(v2).clamp(0.0, 1.0);
    let vhi = v1.max(v2).clamp(0.0, 1.0);
    [
        sample,
        at_least_one(frames),
        midi(root),
        midi(a.min(b)),
        midi(a.max(b)),
        if start > 0.0 {
            js_round(start)
        } else {
            f64::NAN
        },
        if tune != 0.0 {
            js_round(tune).clamp(-100.0, 100.0)
        } else {
            f64::NAN
        },
        if vlo > 0.0 { velocity(vlo) } else { f64::NAN },
        if vhi < 1.0 { velocity(vhi) } else { f64::NAN },
        if gain != 0.0 {
            gain.clamp(-70.0, 24.0)
        } else {
            f64::NAN
        },
        reverse,
    ]
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn normalize_zones(rows: &[f64]) -> Vec<f64> {
    rows.as_chunks().0.iter().flat_map(normalize).collect()
}

#[derive(Clone, Copy)]
struct Sample {
    index: usize,
    frames: f64,
    root: f64,
    tune: f64,
    level: f64,
    /// Host locale comparison breaks ties between equally loud samples.
    rank: f64,
}

impl Sample {
    fn level(&self) -> f64 {
        if self.level.is_nan() {
            -999.0
        } else {
            self.level
        }
    }

    fn row(self, lo: f64, hi: f64, vlo: f64, vhi: f64) -> Row {
        normalize(&[
            self.index as f64,
            self.frames,
            self.root,
            lo,
            hi,
            0.0,
            self.tune,
            vlo,
            vhi,
            0.0,
            0.0,
        ])
    }

    fn layer_with(&self, anchor: &Self, layer_db: f64) -> bool {
        self.level.is_nan() || anchor.level.is_nan() || self.level - anchor.level <= layer_db
    }
}

/// A layer's loudness threshold is relative to the first sample in that
/// layer. Comparing adjacent pairs would merge a staircase of distinct hits.
fn assign_layers(group: &[Sample], lo: f64, hi: f64, layer_db: Option<f64>, zones: &mut Vec<f64>) {
    let mut starts = vec![0];
    let mut anchor = &group[0];
    for (i, sample) in group.iter().enumerate().skip(1) {
        if layer_db.is_some_and(|db| !sample.layer_with(anchor, db)) {
            starts.push(i);
            anchor = sample;
        }
    }
    let count = starts.len();
    starts.push(group.len());
    for (i, range) in starts.windows(2).enumerate() {
        let vlo = velocity(i as f64 / count as f64);
        let vhi = if i + 1 == count {
            1.0
        } else {
            velocity((i + 1) as f64 / count as f64) - 0.001
        };
        for s in &group[range[0]..range[1]] {
            zones.extend(s.row(lo, hi, vlo, vhi));
        }
    }
}

fn pitched_zones(samples: &mut [Sample], layer_db: Option<f64>, spread: f64, zones: &mut Vec<f64>) {
    samples.sort_by(|a, b| {
        a.root
            .total_cmp(&b.root)
            .then_with(|| a.level().total_cmp(&b.level()))
            .then_with(|| a.rank.total_cmp(&b.rank))
    });
    let mut groups = samples.chunk_by(|a, b| a.root == b.root).peekable();
    let mut lo = None;
    while let Some(group) = groups.next() {
        let root = group[0].root;
        let start = lo.unwrap_or_else(|| (root - spread).max(0.0));
        let next = groups.peek().map(|g| &g[0]);
        let end = next.map_or_else(
            || (root + spread).min(127.0),
            |s| ((root + s.root) / 2.0).floor(),
        );
        assign_layers(group, start, end, layer_db, zones);
        lo = Some(end + 1.0);
    }
}

/// Input rows are [frames, root, tune, loudness, locale rank]. NaN marks
/// samples with no detected pitch or no measured loudness.
#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn auto_keymap(rows: &[f64], layer_db: f64, spread: f64, base: f64, layers: bool) -> Vec<f64> {
    let mut pitched = Vec::new();
    let mut kit = Vec::new();
    for (index, &[frames, root, tune, level, rank]) in rows.as_chunks().0.iter().enumerate() {
        let sample = Sample {
            index,
            frames,
            root: root + 0.0,
            tune,
            level: level + 0.0,
            rank,
        };
        if root.is_nan() {
            kit.push(sample);
        } else {
            pitched.push(sample);
        }
    }
    let mut zones = Vec::with_capacity((pitched.len() + kit.len()) * WIDTH);
    pitched_zones(&mut pitched, layers.then_some(layer_db), spread, &mut zones);
    for (i, mut sample) in kit.into_iter().enumerate() {
        let key = (base + i as f64).min(127.0);
        sample.root = key;
        sample.tune = 0.0;
        zones.extend(sample.row(key, key, 0.0, 1.0));
    }
    zones
}
