//! Only revisions and commands cross into the planner. A block comes back
//! as one borrowed view. The host must snapshot it before the next mutation.

use crate::{Audition, Planner};
use js_sys::{Function, WebAssembly::Memory};
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = plannerMemory)]
pub fn planner_memory() -> Memory {
    wasm_bindgen::memory().unchecked_into()
}

/// Only a parameter lock or a restoration needs to ask the host for a
/// device default. Look up each *distinct* target at most once per call.
fn with_values<T>(get: &Function, run: impl FnOnce(crate::Base<'_>) -> T) -> Result<T, JsValue> {
    let cache = RefCell::new(Vec::new());
    let error = RefCell::new(None);
    let value = run(&|device, param| {
        let key = (device, param);
        let mut entries = cache.borrow_mut();
        if let Some(&(_, value)) = entries.iter().find(|(k, _)| *k == key) {
            return value;
        }
        let value = match get.call2(&JsValue::UNDEFINED, &device.into(), &param.into()) {
            Ok(raw) => raw.as_f64(),
            Err(e) => {
                *error.borrow_mut() = Some(e);
                None
            }
        };
        entries.push((key, value));
        value
    });
    error.into_inner().map_or(Ok(value), Err)
}

#[wasm_bindgen]
impl Planner {
    pub fn project(&mut self, change: JsValue) -> Result<(), JsError> {
        self.revise(serde_wasm_bindgen::from_value(change)?);
        Ok(())
    }

    pub fn clip(
        &mut self,
        track: usize,
        address: i32,
        meta: JsValue,
        notes: &[f64],
    ) -> Result<(), JsError> {
        self.set_clip(track, address, serde_wasm_bindgen::from_value(meta)?, notes);
        Ok(())
    }

    pub fn preview(
        &mut self,
        track: usize,
        length: f64,
        bpm: f64,
        notes: &[f64],
    ) -> Result<Audition, JsError> {
        self.preview_notes(track, length, bpm, notes)
            .map_err(JsError::new)
    }

    pub fn halt(&mut self, get: &Function) -> Result<(), JsValue> {
        with_values(get, |base| self.stop(base))
    }

    pub fn release_hold(&mut self, get: &Function) -> Result<(), JsValue> {
        with_values(get, |base| self.stop_if_idle(base))
    }

    /// The offset in doubles into this module's linear memory.
    pub fn next(&mut self, beats: bool, hold: bool, get: &Function) -> Result<usize, JsValue> {
        with_values(get, |base| {
            self.plan(beats, hold, base);
            self.packed_block().as_ptr() as usize / size_of::<f64>()
        })
    }

    // A monitor polls each track every animation frame. Keep one five-word result
    // per scheduler, which the reader snapshots before the next poll.
    pub fn heard(&mut self, track: usize, frame: f64) -> usize {
        self.status = self.track_at(track, frame).pack();
        self.status.as_ptr() as usize / size_of::<f64>()
    }

    pub fn position(&self, frame: f64) -> Vec<f64> {
        self.position_at(frame)
            .map_or_else(Vec::new, |(t, s)| std::iter::once(t).chain(s).collect())
    }

    pub fn open(&self, now: f64) -> Vec<f64> {
        self.open_takes(now).flat_map(crate::Take::pack).collect()
    }

    pub fn drain(&mut self) -> Vec<f64> {
        let (takes, marks) = self.drain_takes();
        let mut data = Vec::with_capacity(1 + takes.len() * 5 + marks.len() * 2);
        data.push(takes.len() as f64);
        data.extend(takes.into_iter().flat_map(crate::Take::pack));
        data.extend(marks.into_iter().flat_map(|m| [m.tick, m.row as f64]));
        data
    }
}

impl crate::Heard {
    fn pack(self) -> [f64; 5] {
        let index = |slot: Option<usize>| slot.map_or(-1., |i| i as f64);
        [
            index(self.slot),
            self.start,
            self.queued.map_or(-2., index),
            f64::from(self.timeline),
            f64::from(self.back),
        ]
    }
}

impl crate::Take {
    fn pack(self) -> [f64; 5] {
        [
            self.track as f64,
            self.slot as f64,
            self.start,
            self.length,
            self.offset,
        ]
    }
}
