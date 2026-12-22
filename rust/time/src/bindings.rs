//! Boundary for the browser. Pack edits once and keep compiled maps in Wasm.
//! Playback in the planner uses the Rust types directly.
use crate::{MeterMap, MeterPoint, TempoPoint, TempoSegment, TempoStep};

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn frame_at(tick0: f64, frame0: f64, bpm: f64, tick: f64, rate: f64) -> f64 {
    crate::frame_at(TempoSegment { tick0, frame0, bpm }, tick, rate)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn first_tick_at_or_after(tick0: f64, frame0: f64, bpm: f64, frame: f64, rate: f64) -> f64 {
    crate::first_tick_at_or_after(TempoSegment { tick0, frame0, bpm }, frame, rate)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn tick_at(tick0: f64, frame0: f64, bpm: f64, frame: f64, rate: f64) -> f64 {
    crate::tick_at(TempoSegment { tick0, frame0, bpm }, frame, rate)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct TempoTimeline(Vec<TempoStep>);

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl TempoTimeline {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(triples: &[f64], base: f64) -> Self {
        let points: Vec<_> = triples
            .as_chunks::<3>()
            .0
            .iter()
            .map(|&[tick, bpm, ramp]| TempoPoint {
                tick,
                bpm,
                ramp: Some(ramp),
            })
            .collect();
        Self(crate::compile_tempo(&points, base))
    }

    /// The public API also accepts caller-supplied steps, including duplicate ticks.
    pub fn from_steps(pairs: &[f64]) -> Self {
        Self(
            pairs
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&[tick, bpm]| TempoStep { tick, bpm })
                .collect(),
        )
    }

    pub fn steps(&self) -> Vec<f64> {
        self.0.iter().flat_map(|p| [p.tick, p.bpm]).collect()
    }

    pub fn after(&self, tick: f64) -> usize {
        crate::tempo::step_after(&self.0, tick)
    }

    pub fn frame(&self, base: f64, end: f64, rate: f64, frame0: f64) -> f64 {
        crate::song_frame(&self.0, base, end, rate, frame0)
    }
}

fn signature(beats: f64, unit: f64) -> MeterPoint {
    MeterPoint {
        bar: 1.0,
        beats,
        unit,
        groups: None,
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn meter_beat(unit: f64) -> f64 {
    crate::meter_beat(&signature(1.0, unit))
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn meter_bar(beats: f64, unit: f64) -> f64 {
    crate::meter_bar(&signature(beats, unit))
}

/// Each point contains bar, beats, unit, group count (-1 for absent), then groups.
/// Invalid fields retain an entry until validation so indices still refer to the input.
fn unpack_meter(mut data: &[f64]) -> Vec<MeterPoint> {
    let mut points = Vec::new();
    while let [bar, beats, unit, count, rest @ ..] = data {
        let (groups, next) = rest.split_at((*count as usize).min(rest.len()));
        points.push(MeterPoint {
            bar: *bar,
            beats: *beats,
            unit: *unit,
            groups: (*count >= 0.0).then(|| groups.to_vec()),
        });
        data = next;
    }
    points
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn valid_meter(bar: f64, beats: f64, unit: f64, groups: Option<Vec<f64>>) -> bool {
    crate::valid_meter(&MeterPoint {
        bar,
        beats,
        unit,
        groups,
    })
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_meter(data: &[f64]) -> Vec<u32> {
    crate::normalize_meter(&unpack_meter(data))
        .into_iter()
        .map(|i| i as u32)
        .collect()
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct MeterGrid(MeterMap);

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl MeterGrid {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(data: &[f64]) -> Self {
        Self(MeterMap::new(&unpack_meter(data)))
    }

    pub fn anchors(&self) -> Vec<f64> {
        self.0
            .anchors()
            .flat_map(|(source, tick)| [source.map_or(-1.0, |i| i as f64), tick])
            .collect()
    }

    pub fn index_at(&self, tick: f64) -> usize {
        self.0.index_at(tick)
    }

    pub fn tick(&self, bar: f64) -> f64 {
        self.0.tick(bar)
    }

    pub fn bar(&self, tick: f64) -> f64 {
        self.0.bar(tick)
    }

    pub fn position(&self, tick: f64) -> String {
        self.0.position(tick)
    }

    pub fn floor(&self, tick: f64) -> f64 {
        self.0.floor(tick)
    }

    pub fn snap(&self, tick: f64, beat: bool) -> f64 {
        self.0.snap(tick, beat)
    }

    /// Cap each read so JS consumers can stop after a few pulses of a long song.
    pub fn pulses(&self, from: f64, to: f64, limit: usize) -> Vec<f64> {
        self.0
            .pulses(from, to)
            .take(limit)
            .flat_map(|(tick, accent)| [tick, f64::from(accent)])
            .collect()
    }
}

#[cfg(test)]
mod tests;
