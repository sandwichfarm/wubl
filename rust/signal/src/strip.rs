use crate::{apply_width, math};
use std::f64::consts::{FRAC_1_SQRT_2, TAU};
use wubl_mixer::Stereo;

const FILTER_MIN: f64 = 20.;
const FILTER_MAX: f64 = 20_000.;

#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn normal_hpf(hz: f64) -> Option<f64> {
    (hz.is_finite() && hz > 0.).then(|| hz.clamp(FILTER_MIN, FILTER_MAX))
}

#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn normal_lpf(hz: f64) -> Option<f64> {
    (hz > 0. && hz < FILTER_MAX).then(|| hz.max(FILTER_MIN))
}

#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn normal_width(width: f64) -> Option<f64> {
    (width.is_finite() && width != 1.).then(|| if width <= 0. { 0. } else { width.min(2.) })
}

#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn strip_active(hpf: f64, lpf: f64, width: f64) -> bool {
    normal_hpf(hpf).is_some() || normal_lpf(lpf).is_some() || normal_width(width).is_some()
}

/// Stereo RBJ Butterworth filter. The delay elements stay in f64 even when
/// the signal passes through multiple f32 stages.
#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub struct Biquad {
    high_pass: bool,
    sample_rate: f64,
    cutoff: f64,
    b0: f64,
    b1: f64,
    a1: f64,
    a2: f64,
    z1: [f64; 2],
    z2: [f64; 2],
}

impl Biquad {
    pub fn new(high_pass: bool, hz: f64, sample_rate: f64) -> Self {
        let mut filter = Self {
            high_pass,
            sample_rate,
            cutoff: f64::NAN,
            b0: 1.,
            b1: 0.,
            a1: 0.,
            a2: 0.,
            z1: [0.; 2],
            z2: [0.; 2],
        };
        filter.set(hz);
        filter
    }

    /// Retune without resetting filter memory.
    pub fn set(&mut self, hz: f64) {
        let cutoff = if hz.is_nan() {
            hz
        } else {
            hz.max(1.).min(self.sample_rate * 0.49)
        };
        if cutoff == self.cutoff {
            return;
        }
        self.cutoff = cutoff;
        let w0 = TAU * cutoff / self.sample_rate;
        let cos = math::cos(w0);
        let alpha = math::sin(w0) / (2. * FRAC_1_SQRT_2);
        let a0 = 1. + alpha;
        let numerator = if self.high_pass { 1. + cos } else { 1. - cos };
        self.b0 = numerator / 2. / a0;
        self.b1 = if self.high_pass {
            -numerator
        } else {
            numerator
        } / a0;
        self.a1 = (-2. * cos) / a0;
        self.a2 = (1. - alpha) / a0;
    }

    pub fn reset(&mut self) {
        self.z1 = [0.; 2];
        self.z2 = [0.; 2];
    }

    /// Transposed direct form II. The two outer numerator coefficients match.
    pub fn process(&mut self, pcm: &mut [Stereo]) {
        self.process_with(pcm, |_, frame| frame);
    }

    pub(crate) fn process_with(
        &mut self,
        pcm: &mut [Stereo],
        read: impl Fn(&[Stereo], Stereo) -> Stereo,
    ) {
        let mut z1 = self.z1;
        let mut z2 = self.z2;
        for i in 0..pcm.len() {
            let frame = read(&pcm[..i], pcm[i]);
            for c in 0..2 {
                let x = f64::from(frame[c]);
                let y = self.b0 * x + z1[c];
                z1[c] = self.b1 * x - self.a1 * y + z2[c];
                z2[c] = self.b0 * x - self.a2 * y;
                pcm[i][c] = y as f32;
            }
        }
        let flush = |v: f64| if v.abs() < 1e-30 { 0. } else { v };
        self.z1 = z1.map(flush);
        self.z2 = z2.map(flush);
    }
}

/// One stateful channel. Each stage rounds at the boundary originally formed
/// by a separate Float32Array write, even though all stages now run in place.
#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub struct StripDsp {
    sample_rate: f64,
    hp: Option<Biquad>,
    lp: Option<Biquad>,
    width: f64,
    next: f64,
}

fn configure_filter(filter: &mut Option<Biquad>, high_pass: bool, cutoff: Option<f64>, rate: f64) {
    match (filter.as_mut(), cutoff) {
        (_, None) => *filter = None,
        (Some(existing), Some(hz)) => existing.set(hz),
        (None, Some(hz)) => *filter = Some(Biquad::new(high_pass, hz, rate)),
    }
}

impl StripDsp {
    pub fn new(sample_rate: f64) -> Self {
        Self {
            sample_rate,
            hp: None,
            lp: None,
            width: 1.,
            next: f64::NAN,
        }
    }

    /// An inactive channel can bypass both the input copy and the output allocation.
    pub fn configure(&mut self, hpf: f64, lpf: f64, width: f64) -> bool {
        configure_filter(&mut self.hp, true, normal_hpf(hpf), self.sample_rate);
        configure_filter(&mut self.lp, false, normal_lpf(lpf), self.sample_rate);
        self.width = normal_width(width).unwrap_or(1.);
        self.hp.is_some() || self.lp.is_some() || self.width != 1.
    }

    pub fn process(&mut self, pcm: &mut [Stereo], t0: f64) {
        for filter in [&mut self.hp, &mut self.lp].into_iter().flatten() {
            if self.next != t0 {
                filter.reset();
            }
            filter.process(pcm);
        }
        self.next = t0 + pcm.len() as f64;
        apply_width(pcm, self.width);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_cutoffs_and_width_before_activation() {
        assert_eq!(normal_hpf(1.), Some(20.));
        assert_eq!(normal_hpf(50_000.), Some(20_000.));
        assert_eq!(normal_lpf(0.5), Some(20.));
        assert_eq!(normal_width(-1.), Some(0.));
        assert_eq!(normal_width(3.), Some(2.));
        assert!(!strip_active(f64::INFINITY, 20_000., 1.));
        assert!(!strip_active(0., 0., f64::NAN));
        assert!(strip_active(20., 0., 1.));
        assert!(strip_active(0., 40., 1.));
        assert!(strip_active(0., 0., 0.));
        let mut strip = StripDsp::new(48_000.);
        assert!(strip.configure(0., 1000., 1.));
        assert!(strip.configure(0., 0., 0.));
    }

    #[test]
    fn filters_keep_double_precision_history_and_flush_tails() {
        let mut filter = Biquad::new(false, 500., 48_000.);
        let mut pulse = [[1., -1.], [0., 0.]];
        filter.process(&mut pulse);
        assert_eq!(pulse[0][0], -pulse[0][1]);
        assert!(pulse[1][0] > pulse[0][0]);
        filter.process(&mut [[0.; 2]; 4096]);
        assert_eq!(filter.z1, [0.; 2]);
        assert_eq!(filter.z2, [0.; 2]);
        filter.set(f64::NAN);
        filter.process(&mut pulse);
        assert!(pulse[0][0].is_nan());
    }

    #[test]
    fn retunes_in_place_but_discards_state_on_bypass_and_skips() {
        let mut strip = StripDsp::new(48_000.);
        assert!(strip.configure(200., 2400., 0.5));
        let mut first = [[1., 0.]; 4];
        strip.process(&mut first, 0.);
        assert!(strip.configure(200., 5000., 0.5));
        let mut next = [[0.; 2]; 4];
        strip.process(&mut next, 4.);
        assert!(next[0][0] > 0.);
        assert_eq!(next[0][0], next[0][1] * 3.);
        strip.configure(200., 2400., 0.5);
        let mut jump = [[1., 0.]; 4];
        strip.process(&mut jump, 64.);
        assert_eq!(jump, first);
        assert!(!strip.configure(0., 0., 1.));
        assert!(strip.configure(200., 2400., 0.5));
        let mut restart = [[1., 0.]; 4];
        strip.process(&mut restart, 68.);
        assert_eq!(restart, first);
    }
}
