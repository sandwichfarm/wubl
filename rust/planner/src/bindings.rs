//! Only revisions and commands cross into the planner. A block comes back
//! as one borrowed view. The host must snapshot it before the next mutation.

use crate::{Audition, Id, Parameters, Planner};
use js_sys::{Function, WebAssembly::Memory};
use std::cell::{Cell, RefCell};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = plannerMemory)]
pub fn planner_memory() -> Memory {
    wasm_bindgen::memory().unchecked_into()
}

// A parameter callback runs while wasm-bindgen exclusively borrows Planner.
// Supply the properties as of this window without another JS call. Only this
// stack frame owns the snapshot. The host forgets the offset in a finally.
#[derive(Clone, Copy, PartialEq, Default)]
struct Transport {
    bpm: f64,
    frontier: f64,
    cue: f64,
    flags: u32,
}

type Lookup = ((Id, Id), Option<f64>);

pub(crate) struct Resolver<'a> {
    get: &'a Function,
    state: Cell<Transport>,
    cache: RefCell<Vec<Lookup>>,
    error: &'a RefCell<Option<JsValue>>,
}

impl Resolver<'_> {
    // A caller can use transport properties to compute a value. Deduplicate
    // repeated locks only until one of those properties changes.
    fn update(&self, state: Transport) {
        if self.state.replace(state) != state {
            self.cache.borrow_mut().clear();
        }
    }

    pub(crate) fn observe(&self, p: &Planner) {
        self.update(Transport {
            bpm: p.bpm(),
            frontier: p.frontier(),
            cue: p.cue(),
            flags: u32::from(p.playing())
                | u32::from(p.recording()) << 1
                | u32::from(p.ignore_loop()) << 2
                | u32::from(p.groove_only()) << 3
                | u32::from(p.has_recorded_events()) << 4,
        });
    }

    pub(crate) fn recorded(&self) {
        let mut state = self.state.get();
        state.flags |= 16;
        self.update(state);
    }

    pub(crate) fn value(&self, device: Id, param: Id) -> Option<f64> {
        let state = self.state.get();
        let target = (device, param);
        let mut cache = self.cache.borrow_mut();
        if let Some(&(_, value)) = cache.iter().find(|(key, _)| *key == target) {
            return value;
        }
        let status = [state.bpm, state.frontier, state.cue, f64::from(state.flags)];
        let offset = status.as_ptr() as usize / size_of::<f64>();
        let value = match self.get.call3(
            &JsValue::UNDEFINED,
            &device.into(),
            &param.into(),
            &offset.into(),
        ) {
            Ok(raw) => raw.as_f64(),
            Err(e) => {
                *self.error.borrow_mut() = Some(e);
                None
            }
        };
        cache.push((target, value));
        value
    }
}

fn with_values<T>(get: &Function, run: impl FnOnce(crate::Base<'_>) -> T) -> Result<T, JsValue> {
    let error = RefCell::default();
    let source = Resolver {
        get,
        state: Cell::default(),
        cache: RefCell::default(),
        error: &error,
    };
    let value = run(&Parameters::Browser(source));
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
        with_values(get, |base| self.stop_with(base))
    }

    pub fn release_hold(&mut self, get: &Function) -> Result<(), JsValue> {
        with_values(get, |base| self.stop_if_idle(base))
    }

    /// The offset in doubles into this module's linear memory.
    pub fn next(&mut self, beats: bool, hold: bool, get: &Function) -> Result<usize, JsValue> {
        with_values(get, |base| {
            self.plan_with(beats, hold, base);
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
