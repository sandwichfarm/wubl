//! Render-ahead policy. Frames come from the audio clock. Milliseconds come
//! from the host's monotonic clock and must never be compared to frame counts.
use crate::js_round;
#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

const BASE_MS: f64 = 40.;
const MAX_MS: f64 = 150.;

/// Immediate underrun response on the browser mixer. The native mixer owns
/// its own clock and computes its restart and target inside the callback.
#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub struct RenderLead {
    block: f64,
    rate: f64,
    last_miss: f64,
    last_growth: Option<f64>,
    counters: Vec<f64>,
    changes: Vec<f64>,
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
impl RenderLead {
    #[cfg_attr(
        all(feature = "bindings", target_arch = "wasm32"),
        wasm_bindgen(constructor)
    )]
    pub fn new(block: f64, rate: f64) -> Self {
        Self {
            block,
            rate,
            last_miss: 0.,
            last_growth: None,
            counters: Vec::new(),
            changes: Vec::new(),
        }
    }

    pub fn frames(&self, horizon: f64) -> f64 {
        js_round(horizon * self.rate / 1000.) + self.block
    }

    pub fn latency_ms(&self, horizon: f64, output_seconds: f64) -> f64 {
        js_round(self.frames(horizon) * 1000. / self.rate + output_seconds * 1000.)
    }

    pub fn resume(
        &self,
        frontier: f64,
        frame: f64,
        horizon: f64,
        restart: Option<f64>,
    ) -> Option<f64> {
        (frontier < frame).then(|| {
            restart.unwrap_or_else(|| {
                ((frame + self.frames(horizon) / 2.) / self.block).ceil() * self.block
            })
        })
    }

    pub fn skipped(&self, frontier: f64, resumed: f64) -> f64 {
        js_round((resumed - frontier) / self.block).max(0.)
    }

    /// The planner advances exactly one block per plan. Bound even an
    /// unexpectedly distant target without a cross-runtime read per block.
    pub fn dispatches(&self, frontier: f64, target: f64) -> u32 {
        ((target - frontier) / self.block).ceil().clamp(0., 64.) as u32
    }

    /// Coalesced meters report cumulative counters. A new mixer can reset a
    /// ring or change the number of rings. Keep the report even during export.
    pub fn starvation(&mut self, counters: &[f64]) -> f64 {
        self.counters.resize(counters.len(), 0.);
        self.changes.resize(counters.len(), 0.);
        let mut delta = 0.;
        for ((last, change), &count) in self
            .counters
            .iter_mut()
            .zip(&mut self.changes)
            .zip(counters)
        {
            *change = (count - *last).max(0.);
            *last = count;
            delta += *change;
        }
        delta
    }

    /// Only a report with actual misses needs a snapshot for the UI.
    pub fn ring_changes(&self) -> Vec<f64> {
        self.changes.clone()
    }

    pub fn defer_decay(&mut self, now: f64) {
        self.last_miss = now;
    }

    pub fn boost(&mut self, now: f64, frame: f64) {
        self.defer_decay(now);
        self.last_growth = Some(frame);
    }

    pub fn observe(
        &mut self,
        now: f64,
        frame: f64,
        horizon: f64,
        missed: bool,
        adaptive: bool,
    ) -> f64 {
        if missed {
            self.defer_decay(now);
            // A late wave of meter reports may enqueue only one extra render.
            // A backwards frame means a fresh clock, so allow immediate growth.
            let elapsed = frame - self.last_growth.unwrap_or(f64::NEG_INFINITY);
            if adaptive && !(0.0..12.0 * self.block).contains(&elapsed) {
                self.last_growth = Some(frame);
                return (horizon + 10.).min(MAX_MS);
            }
        } else if adaptive && now - self.last_miss > 10000. && horizon > BASE_MS {
            self.last_miss = now - 8000.; // Further steps every two seconds.
            return (horizon - 10.).max(BASE_MS);
        }
        horizon
    }

    /// Recheck against the current mixer horizon at dispatch. Capture and
    /// playback run at equal rates, so growing would spend queued live input.
    pub fn allows(current: f64, target: f64, locked: bool, live: bool) -> bool {
        !locked && (!live || target < current)
    }
}

/// Slower voluntary adjustments from load samples, shared by both mixers.
#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub struct AdaptiveHorizon {
    last_change: f64,
    warned_since: Option<f64>,
    clear_since: Option<f64>,
    retry_after: f64,
    previous: f64,
    horizon: f64,
}

impl Default for AdaptiveHorizon {
    fn default() -> Self {
        Self {
            last_change: f64::NEG_INFINITY,
            warned_since: None,
            clear_since: None,
            retry_after: f64::NEG_INFINITY,
            previous: f64::NEG_INFINITY,
            horizon: 0.,
        }
    }
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
impl AdaptiveHorizon {
    #[cfg_attr(
        all(feature = "bindings", target_arch = "wasm32"),
        wasm_bindgen(constructor)
    )]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn retry_after(&self) -> f64 {
        self.retry_after
    }

    pub fn reset(&mut self) {
        self.clear_since = None;
        self.warned_since = None;
        self.previous = f64::NEG_INFINITY;
    }

    /// The host packs one observation per governor interval (250 ms).
    pub fn update(
        &mut self,
        metrics: &[f64],
        locked: bool,
        live: bool,
        playing: bool,
        missed: bool,
        near: bool,
    ) -> Option<f64> {
        let &[
            now,
            horizon,
            age,
            load,
            margin_p5,
            reply_p99,
            samples,
            block_ms,
        ] = metrics
        else {
            return None;
        };
        if now - self.previous > 750. || horizon != self.horizon {
            self.reset();
        }
        self.previous = now;
        self.horizon = horizon;
        if missed {
            self.retry_after = now + 30000.;
        }
        if locked || missed || age > 2. * horizon {
            self.reset();
            return None;
        }
        let pressure = load >= 0.72 || (samples >= 24. && margin_p5 < block_ms * 1.75);
        if near || (horizon < BASE_MS && pressure) {
            return self.grow(now, live, block_ms);
        }
        self.warned_since = None;
        // Only ease below 40 ms after sustained playback with room to spare.
        let safe = playing
            && (horizon == BASE_MS || horizon == 30.)
            && now >= self.retry_after
            && samples >= 100.
            && load < 0.5
            && age < block_ms
            && reply_p99 < (horizon - 10.) * 0.3
            && margin_p5 >= block_ms * 2.8;
        if !safe {
            self.clear_since = None;
            return None;
        }
        if now - *self.clear_since.get_or_insert(now) < 5000. {
            return None;
        }
        self.clear_since = None;
        self.last_change = now;
        Some(horizon - 10.)
    }

    fn grow(&mut self, now: f64, live: bool, block_ms: f64) -> Option<f64> {
        self.clear_since = None;
        // Do not spend the cooldown on an increase we cannot apply.
        if live {
            self.warned_since = None;
            return None;
        }
        let warned = *self.warned_since.get_or_insert(now);
        if self.horizon >= MAX_MS || now - warned < 250. || now - self.last_change < 1500. {
            return None;
        }
        self.retry_after = now + 30000.;
        self.last_change = now;
        self.warned_since = None;
        Some((self.horizon + block_ms.floor().min(20.)).min(MAX_MS))
    }
}
