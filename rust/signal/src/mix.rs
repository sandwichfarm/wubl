use wubl_mixer::{Stereo, mix_into, mix_ramp};

/// A later slice of the source buffer is also the destination. Both source
/// channels must see previous frames' writes before either channel is updated.
pub struct Overlap {
    pub lag: usize,
    pub source: std::ops::Range<usize>,
}

impl Overlap {
    pub(crate) fn read(&self, rendered: &[Stereo], original: Stereo) -> Stereo {
        std::array::from_fn(|c| {
            let sample = rendered.len() * 2 + c;
            if !self.source.contains(&sample) {
                return original[c];
            }
            sample
                .checked_sub(self.lag)
                .and_then(|j| rendered.as_flattened().get(j))
                .copied()
                .unwrap_or(original[c])
        })
    }
}

/// A positive lag means the original destination aliases a later slice of
/// the same buffer as the source. Preserve the sequential read-after-write
/// behavior even though both spans arrived as distinct copies in wasm.
pub fn mix(
    dst: &mut [Stereo],
    src: &[Stereo],
    from: [f64; 2],
    to: [f64; 2],
    overlap: Option<Overlap>,
) -> f64 {
    let Some(overlap) = overlap else {
        return mix_ramp(dst, src, from, to);
    };
    let step = [
        (to[0] - from[0]) / src.len() as f64,
        (to[1] - from[1]) / src.len() as f64,
    ];
    let mut peak: f64 = 0.;
    for (i, &original) in src.iter().enumerate() {
        let (rendered, remaining) = dst.split_at_mut(i);
        let input = overlap.read(rendered, original);
        let gain = if from == to {
            from
        } else {
            [from[0] + step[0] * i as f64, from[1] + step[1] * i as f64]
        };
        peak = peak.max(mix_into(remaining, &[input], gain));
    }
    peak
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_later_source_frame_observes_an_earlier_write() {
        let mut dst = [[1.; 2]; 3];
        let src = dst;
        let overlap = |lag| {
            Some(Overlap {
                lag,
                source: lag..6,
            })
        };
        assert_eq!(mix(&mut dst, &src, [1.; 2], [1.; 2], overlap(2)), 3.);
        assert_eq!(dst, [[2.; 2], [3.; 2], [4.; 2]]);
        dst = src;
        assert_eq!(mix(&mut dst, &src, [0.; 2], [3.; 2], overlap(1)), 4.);
        assert_eq!(dst, [[1., 1.], [2., 2.], [5., 3.]]);
    }

    #[test]
    fn regular_mix_uses_full_precision_until_the_sample_write() {
        let mut dst = [[0.1, 0.1]];
        let gain = f64::from(0.1f32);
        let peak = mix(&mut dst, &[[0.3, -0.3]], [gain; 2], [gain; 2], None);
        assert_eq!(dst[0][0], 0.130_000_01);
        assert_eq!(peak, f64::from(0.3f32) * gain);
    }
}
