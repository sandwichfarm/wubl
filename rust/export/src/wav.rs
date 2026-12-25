use crate::dither::Dither;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct WavEncoder {
    float: bool,
    list: Vec<u8>,
    dither: Dither,
    scratch: Vec<u8>,
}

fn rate_word(value: f64) -> [u8; 4] {
    // DataView.setUint32 truncates before reducing modulo 2^32.
    let reduced = value.trunc() % 4294967296.0;
    (reduced as i64 as u32).to_le_bytes()
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl WavEncoder {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(float: bool) -> Self {
        Self {
            float,
            list: Vec::new(),
            dither: Dither::default(),
            scratch: Vec::new(),
        }
    }

    /// Build LIST/INFO in insertion order. Each field includes its UTF-8
    /// terminator in the length. The extra alignment byte is outside it.
    pub fn add_info(&mut self, id: &str, value: &str) {
        if id.len() != 4
            || !id
                .bytes()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
            || value.is_empty()
        {
            return;
        }
        if self.list.is_empty() {
            self.list.extend_from_slice(b"LIST\0\0\0\0INFO");
        }
        self.list.extend_from_slice(id.as_bytes());
        self.list
            .extend_from_slice(&(value.len() as u32 + 1).to_le_bytes());
        self.list.extend_from_slice(value.as_bytes());
        self.list.push(0);
        if self.list.len() % 2 == 1 {
            self.list.push(0);
        }
        let length = self.list.len() as u32 - 8;
        self.list[4..8].copy_from_slice(&length.to_le_bytes());
    }

    pub fn sample_bytes(&self) -> u16 {
        if self.float { 4 } else { 2 }
    }

    /// RIFF uses the number of interleaved samples, including both channels.
    pub fn header(&self, samples: u32, rate: f64) -> Vec<u8> {
        let tag: u16 = if self.float { 3 } else { 1 };
        let width = self.sample_bytes();
        let block = width * 2;
        let data = samples.wrapping_mul(u32::from(width));
        let size = data.wrapping_add(36).wrapping_add(self.list.len() as u32);
        let mut out = Vec::with_capacity(44);
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(b"WAVEfmt \x10\0\0\0");
        out.extend_from_slice(&tag.to_le_bytes());
        out.extend_from_slice(&2_u16.to_le_bytes());
        out.extend_from_slice(&rate_word(rate));
        out.extend_from_slice(&rate_word(rate * f64::from(block)));
        out.extend_from_slice(&block.to_le_bytes());
        out.extend_from_slice(&(width * 8).to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data.to_le_bytes());
        out
    }

    pub fn trailer(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.list)
    }
}

impl WavEncoder {
    /// Retain scratch capacity and dither position between chunks. The
    /// caller consumes each block before passing the next one.
    pub fn encode(&mut self, pcm: &[f32]) -> &[u8] {
        let width = usize::from(self.sample_bytes());
        let bytes = &mut self.scratch;
        bytes.resize(pcm.len() * width, 0);
        if self.float {
            for (&sample, dst) in pcm.iter().zip(bytes.as_chunks_mut::<4>().0) {
                // A JS number read quiets a signalling NaN before setFloat32.
                let bits = sample.to_bits() | if sample.is_nan() { 1 << 22 } else { 0 };
                dst.copy_from_slice(&bits.to_le_bytes());
            }
        } else {
            self.dither.write(pcm, bytes);
        }
        bytes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_legacy_rate_coercion_and_stereo_headers() {
        let mut fixed = WavEncoder::new(false);
        assert!(fixed.trailer().is_empty());
        assert_eq!(fixed.header(0, 48000.0), b"RIFF\x24\0\0\0WAVEfmt \x10\0\0\0\x01\0\x02\0\x80\xbb\0\0\0\xee\x02\0\x04\0\x10\0data\0\0\0\0");
        let float = WavEncoder::new(true);
        let h = float.header(8, 44100.75);
        assert_eq!(&h[20..24], &[3, 0, 2, 0]);
        assert_eq!(&h[24..28], &44100_u32.to_le_bytes());
        assert_eq!(&h[28..32], &352806_u32.to_le_bytes());
        assert_eq!(&h[32..36], &[8, 0, 32, 0]);
        assert_eq!(&h[40..], &[32, 0, 0, 0]);
        assert_eq!(rate_word(-1.5), [255; 4]);
        assert_eq!(rate_word(f64::INFINITY), [0; 4]);
        assert_eq!(rate_word(4294967298.0), [2, 0, 0, 0]);
    }

    #[test]
    fn list_info_counts_terminators_and_alignment() {
        let mut encoder = WavEncoder::new(false);
        for id in ["bad!", "abcdefghijkl", "foo1", "ÉAB"] {
            encoder.add_info(id, "ignored");
        }
        encoder.add_info("ICOP", "");
        assert!(encoder.trailer().is_empty());
        encoder.add_info("ICOP", "α");
        encoder.add_info("I00Z", "x");
        assert_eq!(&encoder.header(0, 1.0)[4..8], &[70, 0, 0, 0]);
        assert_eq!(
            encoder.trailer(),
            b"LIST\x1a\0\0\0INFOICOP\x03\0\0\0\xce\xb1\0\0I00Z\x02\0\0\0x\0"
        );
    }

    #[test]
    fn hard_limits_and_signed_float_payloads() {
        let mut fixed = WavEncoder::new(false);
        let out = fixed.encode(&[
            0.,
            -0.,
            1.,
            -1.,
            2.,
            -2.,
            0.1,
            -0.1,
            0.5,
            -0.5,
            f32::NAN,
            f32::INFINITY,
            f32::NEG_INFINITY,
        ]);
        assert_eq!(
            out,
            [
                0, 0, 0, 0, 254, 127, 1, 128, 255, 127, 1, 128, 205, 12, 51, 243, 255, 63, 0, 192,
                0, 0, 255, 127, 1, 128
            ]
        );
        let mut float = WavEncoder::new(true);
        let out = float.encode(&[-0.0, 1.0, f32::from_bits(0xff810123)]);
        assert_eq!(out, [0, 0, 0, 128, 0, 0, 128, 63, 35, 1, 193, 255]);
    }
}
