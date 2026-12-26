//! Saturate uses two linear-phase FIRs around the nonlinear stage. Match the
//! device SDK's Float32 kernel and history writes, accumulating in Float64.
use std::f64::consts::{FRAC_1_SQRT_2, PI};

const FACTOR: usize = 4;
const TAPS: usize = 23;
const LENGTH: usize = (TAPS - 1) * FACTOR + 1;
const HALF: usize = (LENGTH - 1) / 2;
const HALF_PHASE: usize = (TAPS - 1) / 2;
const _: () = assert!(HALF == HALF_PHASE * FACTOR);
// Two 44-sample delays at 4×. The downsampler emits phase 3, giving
// (88 - 3) / 4 = 21.25 base frames before rounding for host compensation.
pub const LATENCY: usize = TAPS - 2;

// Round once at each original Float32 write. Storing that rounded value
// as f64 avoids converting it on every tap in the interpreter.
pub struct Kernel([f64; LENGTH]);

impl Kernel {
    pub fn new() -> Self {
        let n = (LENGTH - 1) as f64;
        let cutoff = 0.45 / FACTOR as f64;
        let mut h = [0.0_f32; LENGTH];
        let mut sum = 0.0;
        for (i, tap) in h.iter_mut().enumerate() {
            let i = i as f64;
            let x = i - n / 2.0;
            let sinc = if x == 0.0 {
                2.0 * cutoff
            } else {
                (2.0 * PI * cutoff * x).sin() / (PI * x)
            };
            let window = 0.42 - 0.5 * (2.0 * PI * i / n).cos() + 0.08 * (4.0 * PI * i / n).cos();
            *tap = (sinc * window) as f32;
            sum += f64::from(*tap);
        }
        Self(h.map(|tap| f64::from((f64::from(tap) / sum) as f32)))
    }

    // Use the first moment of the actual impulse response, including the
    // rounding of the interpolation history. This also fixes the dry-path tap.
    pub fn group_delay(&self) -> f64 {
        let mut filter = Oversampler::new();
        let mut sum = 0.0;
        let mut moment = 0.0;
        for n in 0..FACTOR * TAPS {
            let y = filter.process(self, if n == 0 { 1.0 } else { 0.0 }, |x| x);
            sum += y;
            moment += n as f64 * y;
        }
        moment / sum
    }
}

pub struct Oversampler {
    up: [f64; TAPS * 2],
    down: [f64; LENGTH * 2],
    up_at: usize,
    down_at: usize,
}

impl Oversampler {
    pub fn new() -> Self {
        Self {
            up: [0.0; TAPS * 2],
            down: [0.0; LENGTH * 2],
            up_at: 0,
            down_at: 0,
        }
    }

    pub fn process(&mut self, h: &Kernel, input: f64, shape: impl Fn(f64) -> f64) -> f64 {
        // Mirrored histories keep both convolutions contiguous at wraparound.
        self.up_at = (self.up_at + TAPS - 1) % TAPS;
        let x = f64::from((input * FACTOR as f64) as f32);
        self.up[self.up_at] = x;
        self.up[self.up_at + TAPS] = x;
        let history = &self.up[self.up_at..self.up_at + TAPS];
        let mut phases = [0.0; FACTOR];
        // Two fixed half-kernels let the compiler unroll the inner products.
        // Keep every sum in tap order and apply the final tap only to phase zero.
        let (groups, _) = h.0.as_chunks::<HALF>();
        for (coeff, sample) in groups.iter().zip(history.as_chunks::<HALF_PHASE>().0) {
            for k in 0..HALF_PHASE {
                for j in 0..FACTOR {
                    phases[j] += sample[k] * coeff[k * FACTOR + j];
                }
            }
        }
        phases[0] += history[TAPS - 1] * h.0[LENGTH - 1];
        for phase in phases {
            let y = f64::from(shape(phase) as f32);
            self.down_at = (self.down_at + LENGTH - 1) % LENGTH;
            self.down[self.down_at] = y;
            self.down[self.down_at + LENGTH] = y;
        }
        let history = &self.down[self.down_at..self.down_at + LENGTH];
        let mut y = 0.0;
        for (taps, samples) in groups.iter().zip(history.as_chunks::<HALF>().0) {
            for j in 0..HALF {
                y += taps[j] * samples[j];
            }
        }
        y + history[LENGTH - 1] * h.0[LENGTH - 1]
    }
}

/// High shelf at 2.5 kHz with the same transposed form II state as Biquad.
pub struct Shelf {
    b: [f64; 3],
    a: [f64; 2],
}

impl Shelf {
    pub fn new(rate: f64, tone: f64) -> Self {
        let omega = 2.0 * PI * 2500.0 / rate;
        let c = omega.cos();
        let alpha = omega.sin() / (2.0 * FRAC_1_SQRT_2);
        let a = 10.0_f64.powf(tone * 9.0 / 40.0);
        let s = 2.0 * a.sqrt() * alpha;
        let high = a + 1.0 + (a - 1.0) * c;
        let low = a + 1.0 - (a - 1.0) * c;
        let a0 = low + s;
        Self {
            b: [
                a * (high + s) / a0,
                -2.0 * a * (a - 1.0 + (a + 1.0) * c) / a0,
                a * (high - s) / a0,
            ],
            a: [2.0 * (a - 1.0 - (a + 1.0) * c) / a0, (low - s) / a0],
        }
    }

    pub fn process(&self, x: f64, state: &mut [f64; 2]) -> f64 {
        let y = self.b[0] * x + state[0];
        state[0] = self.b[1] * x - self.a[0] * y + state[1];
        state[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}
