//! Boundary for the browser. Pack edits once and keep compiled maps in Wasm.
//! Playback in the planner uses the Rust types directly.
use crate::{MeterMap, MeterPoint, TempoPoint, TempoSegment, TempoStep};

mod frozen;
use frozen::FrozenIndex;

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
pub struct TempoTimeline {
    steps: Vec<TempoStep>,
    frozen: Option<FrozenIndex>,
}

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
        Self {
            steps: crate::compile_tempo(&points, base),
            frozen: None,
        }
    }

    /// The public API also accepts caller-supplied steps, including duplicate ticks.
    pub fn from_steps(pairs: &[f64]) -> Self {
        Self {
            steps: pairs
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&[tick, bpm]| TempoStep { tick, bpm })
                .collect(),
            frozen: None,
        }
    }

    pub fn steps(&self) -> Vec<f64> {
        self.steps.iter().flat_map(|p| [p.tick, p.bpm]).collect()
    }

    pub fn after(&self, tick: f64) -> usize {
        crate::tempo::step_after(&self.steps, tick)
    }

    pub fn frame(&self, base: f64, end: f64, rate: f64, frame0: f64) -> f64 {
        crate::song_frame(&self.steps, base, end, rate, frame0)
    }

    /// One block's interleaved sample offsets, shared across every frozen track.
    pub fn frozen_spans(
        &mut self,
        base: f64,
        rate: f64,
        t0: f64,
        frames: f64,
        pairs: &[f64],
    ) -> Vec<f64> {
        let index = match &mut self.frozen {
            Some(index) if index.base() == base && index.rate == rate => index,
            slot => slot.insert(FrozenIndex::new(&self.steps, base, rate)),
        };
        index.spans(t0, frames, pairs.as_chunks::<2>().0)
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
