//! Exchange only the complete row's selected Float32 blocks. Pending replies
//! and the final full-length song stay in their JS-owned backing stores.
use crate::{StemMixer, WavEncoder};
use js_sys::{Array, Float32Array, Uint8Array};
use wasm_bindgen::prelude::*;
use wubl_mixer::RINGS;

#[wasm_bindgen]
impl StemMixer {
    pub fn mix_block(
        &mut self,
        strip: &Array<Float32Array>,
        raw: &Array<Float32Array>,
        gains: &Array<Float32Array>,
        outputs: &Array<Float32Array>,
        offset: u32,
    ) {
        let mut start = [0.0; RINGS * 2];
        let mut end = [0.0; RINGS * 2];
        let ramp = self.needs_ramps.then(|| {
            gains.get(0).copy_to(&mut start);
            gains.get(1).copy_to(&mut end);
            (start.as_slice(), end.as_slice())
        });
        self.mix(
            ramp,
            |ring, pre, dst| {
                let source = if pre { raw } else { strip };
                source.get(ring as u32).copy_to(dst.as_flattened_mut());
            },
            |index, samples| {
                let src = samples.as_flattened();
                outputs
                    .get(index as u32)
                    .subarray(offset, offset + src.len() as u32)
                    .copy_from(src);
            },
        );
    }
}

#[wasm_bindgen]
impl WavEncoder {
    /// Write straight into the caller's final view. Returning a Vec through
    /// wasm-bindgen would allocate and copy a second JS array per chunk.
    pub fn write_chunk(&mut self, samples: &[f32], out: &Uint8Array) {
        out.copy_from(self.encode(samples));
    }
}
