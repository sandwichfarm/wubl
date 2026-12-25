//! Browser adapter. Only setup or a block length change can grow the sample
//! arena. JavaScript copies whole spans in and takes independently owned
//! results for transfer to devices, workers and the mixer.
use crate::{
    Biquad, DelayLine, Overlap, RoutingGains, SlotMode, StripDsp, apply_width, mix, slot_input,
    slot_output,
};
use wasm_bindgen::prelude::*;
use wubl_mixer::{Stereo, peak_of};

#[wasm_bindgen]
pub fn signal_memory() -> js_sys::WebAssembly::Memory {
    wasm_bindgen::memory().unchecked_into()
}

#[derive(Default)]
#[wasm_bindgen]
pub struct SignalBlock {
    planes: Vec<Stereo>,
    overlap: Option<Overlap>,
}

impl SignalBlock {
    fn split(&mut self) -> (&mut [Stereo], &mut [Stereo]) {
        let frames = self.planes.len() / 2;
        self.planes.split_at_mut(frames)
    }
}

#[wasm_bindgen]
impl SignalBlock {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn prepare(&mut self, frames: usize) -> *mut f32 {
        self.planes.resize(frames * 2, [0.; 2]);
        self.planes.as_mut_ptr().cast()
    }

    pub fn overlap(&mut self, lag: usize, first: usize, end: usize) {
        self.overlap = Some(Overlap {
            lag,
            source: first..end,
        });
    }

    pub fn mix(&mut self, gl: f64, gr: f64, end_l: f64, end_r: f64) -> f64 {
        let overlap = self.overlap.take();
        let (out, src) = self.split();
        mix(out, src, [gl, gr], [end_l, end_r], overlap)
    }

    pub fn peak(&mut self, gl: f64, gr: f64) -> f64 {
        peak_of(self.split().0, [gl, gr])
    }

    pub fn width(&mut self, width: f64) {
        apply_width(self.split().0, width);
    }

    pub fn filter(&mut self, filter: &mut Biquad) {
        let overlap = self.overlap.take();
        let pcm = self.split().0;
        if let Some(overlap) = overlap {
            filter.process_with(pcm, |past, frame| overlap.read(past, frame));
        } else {
            filter.process(pcm);
        }
    }

    pub fn strip(&mut self, strip: &mut StripDsp, t0: f64) {
        strip.process(self.split().0, t0);
    }

    pub fn delay(&mut self, line: &mut DelayLine, t0: Option<f64>, silent: bool) {
        // A standalone line advances continuously without a transport clock.
        let t0 = t0.unwrap_or_else(|| line.next().max(0.));
        let pcm = self.split().0.as_flattened_mut();
        if silent {
            line.process(None, pcm, t0);
        } else {
            line.process_in_place(pcm, t0);
        }
    }

    pub fn encode(&mut self, mode: SlotMode) {
        slot_input(self.split().0, mode);
    }

    pub fn blend(&mut self, mode: SlotMode, mix: f64) {
        let (wet, dry) = self.split();
        slot_output(wet, dry, mode, mix);
    }
}

#[wasm_bindgen]
impl Biquad {
    #[wasm_bindgen(constructor)]
    pub fn create(high_pass: bool, hz: f64, sample_rate: f64) -> Self {
        Self::new(high_pass, hz, sample_rate)
    }

    #[wasm_bindgen(js_name = set)]
    pub fn set_cutoff(&mut self, hz: f64) {
        self.set(hz);
    }

    #[wasm_bindgen(js_name = reset)]
    pub fn clear(&mut self) {
        self.reset();
    }
}

#[wasm_bindgen]
impl StripDsp {
    #[wasm_bindgen(constructor)]
    pub fn create(sample_rate: f64) -> Self {
        Self::new(sample_rate)
    }

    pub fn set(&mut self, hp: f64, lp: f64, width: f64) -> bool {
        self.configure(hp, lp, width)
    }
}

#[wasm_bindgen]
impl DelayLine {
    #[wasm_bindgen(constructor)]
    pub fn create(frames: usize) -> Self {
        Self::new(frames)
    }

    #[wasm_bindgen(getter, js_name = frames)]
    pub fn length(&self) -> usize {
        self.frames()
    }
}

#[derive(Default)]
#[wasm_bindgen]
pub struct GainMatrix {
    inputs: Vec<f64>,
    strips: crate::StripGains,
    routing: RoutingGains,
}

#[wasm_bindgen]
impl GainMatrix {
    #[wasm_bindgen(constructor)]
    pub fn create() -> Self {
        Self::default()
    }

    pub fn prepare(&mut self, capacity: usize) -> *mut f64 {
        self.inputs.resize(capacity, 0.);
        self.inputs.as_mut_ptr()
    }

    pub fn direct(&mut self, used: usize) -> *const f32 {
        self.strips.update(&self.inputs[..used]).as_ptr()
    }

    pub fn compute(&mut self, used: usize, tracks: usize, returns: usize) {
        self.routing.update(&self.inputs[..used], tracks, returns);
    }

    pub fn rings_ptr(&self) -> *const f32 {
        self.routing.rings.as_ptr().cast()
    }

    pub fn sends_ptr(&self) -> *const f32 {
        self.routing.sends.as_ptr()
    }
}

#[wasm_bindgen]
pub fn click_frames(sample_rate: f64) -> f64 {
    if sample_rate.is_finite() && sample_rate > 0. && sample_rate <= u32::MAX as f64 {
        return wubl_mixer::click_frames(sample_rate) as f64;
    }
    js_sys::Math::round(sample_rate * 0.025)
}

#[wasm_bindgen]
pub fn click_sample(i: f64, accent: bool, sample_rate: f64) -> f64 {
    if sample_rate.is_nan() && i >= 0. {
        return f64::NAN;
    }
    wubl_mixer::click_sample_with(i, accent, sample_rate, js_sys::Math::sin, js_sys::Math::exp)
}
