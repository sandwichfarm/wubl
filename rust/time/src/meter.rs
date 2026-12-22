use crate::{TICKS_PER_BAR, js_round, nonnegative, position};
use serde::Deserialize;

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct MeterPoint {
    pub bar: f64,
    pub beats: f64,
    pub unit: f64,
    pub groups: Option<Vec<f64>>,
}

const COMMON: MeterPoint = MeterPoint {
    bar: 1.0,
    beats: 4.0,
    unit: 4.0,
    groups: None,
};

pub fn valid_meter(point: &MeterPoint) -> bool {
    point.bar.fract() == 0.0
        && (1.0..=10_000.0).contains(&point.bar)
        && point.beats.fract() == 0.0
        && (1.0..=32.0).contains(&point.beats)
        && matches!(point.unit, 2.0 | 4.0 | 8.0 | 16.0 | 32.0)
        && point.groups.as_ref().is_none_or(|groups| {
            groups.len() <= point.beats as usize
                && groups.iter().all(|n| n.fract() == 0.0 && *n > 0.0)
                && groups.iter().sum::<f64>() == point.beats
        })
}

/// Keep original indices so callers can retain point identity and editor metadata.
/// Stable sort in reverse input order makes the last valid edit win for each bar.
pub fn normalize_meter(points: &[MeterPoint]) -> Vec<usize> {
    let mut order: Vec<_> = (0..points.len())
        .rev()
        .filter(|&i| valid_meter(&points[i]))
        .collect();
    order.sort_by_key(|&i| points[i].bar as u16);
    order.dedup_by_key(|i| points[*i].bar as u16);
    order
}

pub fn meter_beat(meter: &MeterPoint) -> f64 {
    TICKS_PER_BAR / meter.unit
}

pub fn meter_bar(meter: &MeterPoint) -> f64 {
    meter.beats * meter_beat(meter)
}

/// The default metronome pulse groups compound meters into dotted beats.
#[cfg_attr(
    all(feature = "bindings", target_arch = "wasm32"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn default_group(beats: f64, unit: f64) -> f64 {
    if unit >= 8.0 && beats >= 6.0 && beats % 3.0 == 0.0 {
        3.0
    } else {
        1.0
    }
}

pub fn meter_groups(meter: &MeterPoint) -> impl Iterator<Item = f64> + '_ {
    let groups = meter.groups.as_deref().filter(|g| !g.is_empty());
    let pulse = default_group(meter.beats, meter.unit);
    let count = groups.map_or_else(|| (meter.beats / pulse) as usize, <[f64]>::len);
    (0..count).map(move |i| groups.map_or(pulse, |g| g[i]))
}

#[derive(Clone, Debug)]
struct Segment {
    source: Option<usize>,
    point: MeterPoint,
    tick: f64,
    length: f64,
    offsets: Vec<f64>,
}

impl Segment {
    fn new(source: Option<usize>, point: MeterPoint, tick: f64) -> Self {
        let step = meter_beat(&point);
        let mut offset = 0.0;
        let offsets = meter_groups(&point)
            .map(|group| {
                let current = offset;
                offset += step * group;
                current
            })
            .collect();
        Self {
            source,
            length: meter_bar(&point),
            point,
            tick,
            offsets,
        }
    }

    fn start(&self, bar: f64) -> f64 {
        nonnegative(js_round(self.tick + (bar - self.point.bar) * self.length))
    }
}

/// A meter edit moves the bar grid without changing any recorded tick.
#[derive(Clone, Debug)]
pub struct MeterMap {
    segments: Vec<Segment>,
}

impl MeterMap {
    pub fn new(points: &[MeterPoint]) -> Self {
        let order = normalize_meter(points);
        let mut segments = Vec::with_capacity(order.len() + 1);
        if order.first().is_none_or(|&i| points[i].bar != 1.0) {
            segments.push(Segment::new(None, COMMON, 0.0));
        }
        for i in order {
            let tick = segments.last().map_or(0.0, |s| s.start(points[i].bar));
            segments.push(Segment::new(Some(i), points[i].clone(), tick));
        }
        Self { segments }
    }

    pub fn anchors(&self) -> impl Iterator<Item = (Option<usize>, f64)> + '_ {
        self.segments.iter().map(|s| (s.source, s.tick))
    }

    pub fn index_at(&self, tick: f64) -> usize {
        self.segments
            .partition_point(|s| s.tick <= tick)
            .saturating_sub(1)
    }

    pub fn tick(&self, bar: f64) -> f64 {
        let next = self.segments.partition_point(|s| s.point.bar <= bar);
        self.segments[next.saturating_sub(1)].start(bar)
    }

    pub fn bar(&self, tick: f64) -> f64 {
        let seg = &self.segments[self.index_at(tick)];
        seg.point.bar + (nonnegative(tick) - seg.tick) / seg.length
    }

    pub fn position(&self, tick: f64) -> String {
        let bar = self.bar(tick).floor();
        position(
            bar,
            nonnegative(tick - self.tick(bar)),
            meter_beat(self.meter(tick)),
        )
    }

    pub fn meter(&self, tick: f64) -> &MeterPoint {
        &self.segments[self.index_at(tick)].point
    }

    pub fn floor(&self, tick: f64) -> f64 {
        self.tick(self.bar(tick).floor())
    }

    pub fn snap(&self, tick: f64, beat: bool) -> f64 {
        if !beat {
            return self.tick(js_round(self.bar(tick)));
        }
        let from = self.floor(tick);
        let step = meter_beat(self.meter(tick));
        from + js_round((tick - from) / step) * step
    }

    /// Downbeat and pulse ticks in [from, to), with no allocation in playback.
    pub fn pulses(&self, from: f64, to: f64) -> impl Iterator<Item = (f64, bool)> + '_ {
        let mut bar = self.bar(from).floor();
        let mut index = self.index_at(from);
        let mut group = 0;
        std::iter::from_fn(move || {
            loop {
                let seg = &self.segments[index];
                let start = seg.start(bar);
                if start >= to || to.is_nan() || !start.is_finite() {
                    return None;
                }
                let tick = start + seg.offsets[group];
                group += 1;
                if group == seg.offsets.len() {
                    group = 0;
                    bar = if bar + 1.0 > bar {
                        bar + 1.0
                    } else {
                        f64::INFINITY
                    };
                    if self
                        .segments
                        .get(index + 1)
                        .is_some_and(|s| s.point.bar <= bar)
                    {
                        index += 1;
                    }
                }
                if tick >= from && tick < to {
                    return Some((tick, tick == start));
                }
            }
        })
    }
}
