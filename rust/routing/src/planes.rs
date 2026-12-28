//! A producer can feed more than one sum. Its JS view is stable until the
//! caller returns to the sink. Longer borrows are either immutable (native,
//! export or a separate delayed output) or snapshotted before detachment.
#[cfg(target_arch = "wasm32")]
use crate::rings::{Rings, bit};
#[cfg(target_arch = "wasm32")]
use js_sys::Float32Array;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_mixer::RINGS;

#[cfg(target_arch = "wasm32")]
pub(crate) type Output = Float32Array;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) type Output = Vec<f32>;

pub(crate) struct Planes {
    resident: [Vec<f32>; RINGS],
    #[cfg(target_arch = "wasm32")]
    pub views: Views,
}

impl Planes {
    pub fn new() -> Self {
        Self {
            resident: std::array::from_fn(|_| Vec::new()),
            #[cfg(target_arch = "wasm32")]
            views: Views::new(),
        }
    }

    pub fn clear(&mut self, source: usize) {
        self.resident[source].clear();
    }

    pub fn samples(&self, source: usize) -> &[f32] {
        &self.resident[source]
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn store(&mut self, source: usize, input: &[f32], len: usize) {
        let buffer = &mut self.resident[source];
        buffer.extend_from_slice(&input[..len.min(input.len())]);
        buffer.resize(len, f32::NAN);
    }

    #[cfg(target_arch = "wasm32")]
    pub fn store(&mut self, source: usize, input: Float32Array, len: usize, transfer: bool) {
        if self.views.kernel.is_some() && self.views.imports & bit(source) == 0 {
            self.views.hold(source, input, transfer);
            return;
        }
        let buffer = &mut self.resident[source];
        buffer.resize(len, 0.);
        let samples = input.length() as usize;
        if samples > len {
            input.subarray(0, len as u32).copy_to(buffer);
        } else {
            input.copy_to(&mut buffer[..samples]);
            buffer[samples..].fill(f32::NAN);
        }
    }

    /// A source can feed a compensated bus and an ordinary bus. In that case
    /// its existing resident span is the only snapshot. The host accumulator
    /// borrows it synchronously, with no callbacks or authority to retain it.
    #[cfg(target_arch = "wasm32")]
    pub fn contribute(
        &mut self,
        source: usize,
        dst: &Float32Array,
        [left, right]: [f64; 2],
        last: bool,
    ) {
        let views = &mut self.views;
        let kernel = views.kernel.as_ref().unwrap();
        if let Some(input) = &views.inputs[source] {
            kernel.add(dst, input, left, right);
            if last {
                views.inputs[source] = None;
                views.present &= !bit(source);
                views.moving &= !bit(source);
            }
        } else if !self.resident[source].is_empty() {
            kernel.add_resident(dst, &self.resident[source], left, right);
        }
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
extern "C" {
    /// Trusted, synchronous host arithmetic over two independent JS stores.
    /// Only scalar coefficients and references cross this call.
    #[wasm_bindgen(
        typescript_type = "{ add(dst: Float32Array, src: Float32Array, left: number, right: number): void }"
    )]
    #[derive(Clone)]
    pub type Accumulator;
    #[wasm_bindgen(method)]
    fn add(this: &Accumulator, dst: &Float32Array, src: &Float32Array, left: f64, right: f64);
    #[wasm_bindgen(method, js_name = add)]
    fn add_resident(this: &Accumulator, dst: &Float32Array, src: &[f32], left: f64, right: f64);
}

#[cfg(target_arch = "wasm32")]
pub(crate) struct Views {
    pub kernel: Option<Accumulator>,
    inputs: [Option<Float32Array>; RINGS],
    resident: u128,
    imports: u128,
    present: u128,
    moving: u128,
}

#[cfg(target_arch = "wasm32")]
impl Views {
    pub fn new() -> Self {
        Self {
            kernel: None,
            inputs: std::array::from_fn(|_| None),
            resident: 0,
            imports: 0,
            present: 0,
            moving: 0,
        }
    }

    pub fn reset(&mut self) {
        for source in Rings(self.present) {
            self.inputs[source] = None;
        }
        self.present = 0;
        self.moving = 0;
        self.resident = 0;
        self.imports = 0;
        self.kernel = None;
    }

    fn hold(&mut self, source: usize, input: Float32Array, transfer: bool) {
        self.inputs[source] = Some(input);
        self.present |= bit(source);
        if transfer {
            self.moving |= bit(source);
        }
    }

    pub fn reserve(&mut self, bus: usize, inputs: u128) {
        self.resident |= bit(bus);
        self.imports |= inputs;
    }

    pub fn direct(&self, bus: usize) -> bool {
        self.kernel.is_some() && self.resident & bit(bus) == 0
    }

    /// Called only after draining all synchronous starts, including reentry.
    /// A later consumer needs one private span regardless of fan-out.
    pub fn settle(&mut self, source: usize, length: usize) {
        if self.moving & bit(source) != 0 {
            let input = self.inputs[source].as_mut().unwrap();
            *input = input.slice(0, length as u32);
            self.moving &= !bit(source);
        }
    }
}
