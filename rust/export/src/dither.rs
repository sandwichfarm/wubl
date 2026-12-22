use std::sync::LazyLock;

const START: u32 = 22222;
const MASK: u32 = 0x7fff_ffff;

/// Both operations round separately to binary64 before the 31-bit mask.
/// An integer LCG differs as early as the second draw.
fn draw(seed: &mut u32) -> f64 {
    let next = f64::from(*seed) * 1103515245.0 + 12345.0;
    *seed = next as u64 as u32 & MASK;
    f64::from(*seed) / f64::from(MASK)
}

// The original generator revisits pair 3313 after 8546 samples. Cache one
// prefix and one period, preserving the exact subtraction and division.
const REPEAT_AT: usize = 3313;
const PAIRS: usize = 8546;
static NOISE: LazyLock<Vec<f64>> = LazyLock::new(|| {
    let mut seed = START;
    (0..PAIRS)
        .map(|_| (draw(&mut seed) - draw(&mut seed)) / 32768.0)
        .collect()
});

#[derive(Default)]
pub(crate) struct Dither {
    index: usize,
}

impl Dither {
    pub fn write(&mut self, pcm: &[f32], bytes: &mut [u8]) {
        let noise = &*NOISE;
        for (&sample, out) in pcm.iter().zip(bytes.as_chunks_mut::<2>().0) {
            let value = (f64::from(sample) + noise[self.index]).clamp(-1.0, 1.0);
            let code = super::round(value * 32767.0) as i16;
            out.copy_from_slice(&code.to_le_bytes());
            self.index += 1;
            if self.index == PAIRS {
                self.index = REPEAT_AT;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_full_generator_across_arbitrary_packet_boundaries() {
        let mut seed = START;
        draw(&mut seed);
        assert_eq!(seed, 200010223);
        draw(&mut seed);
        assert_eq!(seed, 311663872);
        let mut seed = START;
        let mut dither = Dither::default();
        for n in [3312, 1, 5232, 1, 8192, 65536] {
            let samples: Vec<_> = (0..n).map(|i| (i as f32 * 0.023).sin()).collect();
            let mut out = vec![0; n * 2];
            dither.write(&samples, &mut out);
            for (s, bytes) in samples.into_iter().zip(out.as_chunks::<2>().0) {
                let noise = (draw(&mut seed) - draw(&mut seed)) / 32768.0;
                let x = (f64::from(s) + noise).clamp(-1.0, 1.0);
                assert_eq!(*bytes, (crate::round(x * 32767.0) as i16).to_le_bytes());
            }
        }
    }
}
