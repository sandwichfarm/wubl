#[cfg(target_arch = "wasm32")]
use crate::planes::Accumulator;
use crate::{
    Layout,
    block::Block,
    delay::DelayBank,
    planes::{Output, Planes},
};
use std::collections::VecDeque;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_mixer::RINGS;

/// A block can be in flight while another one starts, and starts may answer
/// synchronously. Each operation yields at most one bus input and releases its
/// borrow before the host calls a device. Resume that scan with next().
#[derive(Default)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct BusGraph {
    active: VecDeque<Box<Block>>,
    spare: VecDeque<Box<Block>>,
    delays: DelayBank,
    serial: u32,
    delivering: u32,
    bus: usize,
    #[cfg(target_arch = "wasm32")]
    kernel: Option<Accumulator>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl BusGraph {
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new() -> Self {
        Self::default()
    }

    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen(constructor)]
    pub fn new(kernel: Option<Accumulator>) -> Self {
        Self {
            kernel,
            ..Self::default()
        }
    }

    /// Keep a pool at the render horizon's high-water mark. No topology or
    /// gain object is held by reference after control returns to the host.
    pub fn begin(&mut self, t0: f64, frames: usize, sources: &[u8], plan: &Layout) -> u32 {
        self.serial = self.serial.wrapping_add(1);
        let block = if let Some(i) = self.position(t0) {
            &mut self.active[i]
        } else {
            let block = self
                .spare
                .pop_back()
                .unwrap_or_else(|| Box::new(Block::new()));
            self.active.push_back_mut(block)
        };
        block.generation = self.serial;
        block.reset(t0, frames, sources, plan);
        self.serial
    }

    pub fn align(&mut self, generation: u32, keys: &[f64], out: &[i32], sends: &[i32]) {
        if let Some(i) = self.find(generation) {
            self.active[i].align(keys, out, sends);
        }
    }

    pub fn schedule(
        &mut self,
        generation: u32,
        initial: &[f32],
        sends: &[f32],
        end: &[f32],
        end_sends: &[f32],
    ) -> Option<Output> {
        let i = self.find(generation)?;
        self.active[i].schedule(initial, sends, end, end_sends);
        #[cfg(target_arch = "wasm32")]
        self.active[i].select(self.kernel.as_ref());
        self.release(i, RINGS)
    }

    pub fn wants(&self, ring: usize, t0: f64) -> bool {
        self.position(t0)
            .is_some_and(|i| self.active[i].wants(ring))
    }

    pub fn next(&mut self, generation: u32, source: usize) -> Option<Output> {
        let i = self.find(generation)?;
        self.release(i, source)
    }

    pub fn bus(&self) -> usize {
        self.bus
    }

    pub fn generation(&self) -> u32 {
        self.delivering
    }

    pub fn size(&self) -> usize {
        self.active.len()
    }

    /// Snapshot stopped sources in block-open order. The generation protects
    /// against a callback replacing a block at the same sample time.
    pub fn failures(&self, track: usize, key: Option<f64>) -> Vec<f64> {
        let mut failures = Vec::new();
        for block in &self.active {
            let ring = block
                .sources
                .iter()
                .copied()
                .map(usize::from)
                .find(|&r| key.map_or(r == track, |k| block.key(r) == k));
            if let Some(source) = ring {
                failures.extend([block.t0, f64::from(block.generation), source as f64]);
            }
        }
        failures
    }

    pub fn fail(&mut self, generation: u32, source: usize) -> Option<Output> {
        let i = self.find(generation)?;
        self.complete(i, source, |_, _| {})
    }

    pub fn drop_before(&mut self, frame: f64) {
        while let Some(i) = self.active.iter().position(|b| b.t0 < frame) {
            self.retire(i);
        }
    }

    pub fn clear(&mut self) {
        self.active.clear();
        self.spare.clear();
        self.delays.clear();
    }

    pub fn delay_direct(
        &mut self,
        key: f64,
        t0: f64,
        mut pcm: Vec<f32>,
        frames: usize,
        delay: usize,
    ) -> Vec<f32> {
        pcm.resize(frames * 2, f32::NAN);
        self.delays.direct(key, t0, delay, &mut pcm);
        pcm
    }

    pub fn forget_direct(&mut self, key: f64) {
        self.delays.forget(key);
    }
}

impl BusGraph {
    fn find(&self, generation: u32) -> Option<usize> {
        self.active.iter().position(|b| b.generation == generation)
    }

    fn position(&self, t0: f64) -> Option<usize> {
        self.active.iter().position(|b| b.t0 == t0)
    }

    fn retire(&mut self, i: usize) {
        #[cfg(target_arch = "wasm32")]
        self.active[i].planes.views.reset();
        self.spare.push_back(self.active.remove(i).unwrap());
    }

    fn release(&mut self, i: usize, source: usize) -> Option<Output> {
        let block = &mut self.active[i];
        if let Some((ring, inputs)) = block.ready(source) {
            self.bus = ring;
            self.delivering = block.generation;
            return Some(block.sum(ring, inputs, &mut self.delays));
        }
        if block.pending == 0 {
            self.retire(i);
        } else {
            #[cfg(target_arch = "wasm32")]
            block.settle(source);
        }
        None
    }

    fn complete(
        &mut self,
        index: usize,
        source: usize,
        write: impl FnOnce(&mut Planes, usize),
    ) -> Option<Output> {
        if self.active[index].finish(source, write) {
            self.release(index, source)
        } else {
            None
        }
    }

    /// The native adapter borrows PCM from the owner for this call.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn done(&mut self, source: usize, t0: f64, pcm: Option<&[f32]>) -> Option<Vec<f32>> {
        let i = self.position(t0)?;
        self.complete(i, source, |planes, len| {
            if let Some(input) = pcm {
                planes.store(source, input, len);
            }
        })
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
impl BusGraph {
    /// An owner may detach the backing after exhausting synchronous replies
    /// with next(). Stable native and export inputs stay borrowed until read.
    pub fn done(
        &mut self,
        source: usize,
        t0: f64,
        pcm: Option<js_sys::Float32Array>,
        transfer: Option<bool>,
    ) -> Option<Output> {
        let index = self.position(t0)?;
        self.complete(index, source, |planes, len| {
            if let Some(input) = pcm {
                planes.store(source, input, len, transfer.unwrap_or(false));
            }
        })
    }
}
