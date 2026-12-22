use crate::{TICKS_PER_STEP, TempoSegment, frame_at, js_round};
use serde::Deserialize;

pub const MIN_BPM: f64 = 20.0;
pub const MAX_BPM: f64 = 300.0;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct TempoPoint {
    pub tick: f64,
    pub bpm: f64,
    pub ramp: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct TempoStep {
    pub tick: f64,
    pub bpm: f64,
}

/// Ramps start from the previous tick's tempo and emit a step every sixteenth.
/// A following point truncates the ramp without changing its slope.
pub fn compile_tempo(points: &[TempoPoint], base: f64) -> Vec<TempoStep> {
    // Normalized projects already store points in timeline order.
    let mut ordered;
    let points = if points.is_sorted_by(|a, b| a.tick <= b.tick) {
        points
    } else {
        ordered = points.to_vec();
        ordered.sort_by(|a, b| {
            a.tick
                .partial_cmp(&b.tick)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        &ordered
    };
    let mut steps = Vec::with_capacity(points.len());
    for (i, point) in points.iter().enumerate() {
        let tick = point.tick;
        let bpm = point.bpm.clamp(MIN_BPM, MAX_BPM);
        let Some(ramp) = point.ramp.filter(|r| *r > 0.0 && r.is_finite()) else {
            steps.push(TempoStep { tick, bpm });
            continue;
        };
        let limit = points.get(i + 1).map_or(f64::INFINITY, |p| p.tick);
        let from = tempo_at(&steps, base, tick - 1.0);
        let count = (ramp / TICKS_PER_STEP).ceil();
        for k in 0..count as usize {
            let at = tick + k as f64 * TICKS_PER_STEP;
            if at >= limit {
                break;
            }
            let value = from + (bpm - from) * (k + 1) as f64 / count;
            let rounded = js_round(value * 100.0) / 100.0;
            steps.push(TempoStep {
                tick: at,
                bpm: rounded.clamp(MIN_BPM, MAX_BPM),
            });
        }
    }
    steps
}

pub(crate) fn step_after(steps: &[TempoStep], song_tick: f64) -> usize {
    steps.partition_point(|p| p.tick <= song_tick)
}

pub fn tempo_at(steps: &[TempoStep], base: f64, song_tick: f64) -> f64 {
    let i = step_after(steps, song_tick);
    if i == 0 { base } else { steps[i - 1].bpm }
}

pub fn next_tempo_step(steps: &[TempoStep], song_tick: f64) -> f64 {
    let i = step_after(steps, song_tick);
    steps.get(i).map_or(f64::INFINITY, |p| p.tick)
}

/// Only a tempo change starts a fresh rounding interval.
pub(crate) fn advance(segment: &mut TempoSegment, step: &TempoStep, rate: f64) -> bool {
    if step.bpm == segment.bpm {
        return false;
    }
    *segment = TempoSegment {
        tick0: step.tick,
        frame0: frame_at(*segment, step.tick, rate),
        bpm: step.bpm,
    };
    true
}

/// Preserve the scheduler's exact rounding at tempo boundaries for exports.
/// Equal-tempo steps must not introduce another rounding point.
pub fn song_frame(
    steps: &[TempoStep],
    base: f64,
    end_tick: f64,
    sample_rate: f64,
    frame0: f64,
) -> f64 {
    let mut segment = TempoSegment {
        tick0: 0.0,
        frame0,
        bpm: base,
    };
    for step in steps {
        if step.tick >= end_tick {
            break;
        }
        advance(&mut segment, step, sample_rate);
    }
    frame_at(segment, end_tick, sample_rate)
}
