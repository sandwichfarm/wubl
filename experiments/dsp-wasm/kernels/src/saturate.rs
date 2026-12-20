//! The fx-saturate device, ported from devices/fx-saturate/src/device.ts and
//! the SDK Oversampler and Biquad in packages/device/src/dsp-more.ts.

use std::arch::wasm32::{f64x2, f64x2_add, f64x2_extract_lane, f64x2_mul, f64x2_splat, v128};
use std::f64::consts::{FRAC_1_SQRT_2, PI};

const FACTOR: usize = 4;
const TAPS: usize = 23;
const FIR_TAPS: usize = TAPS * FACTOR - (FACTOR - 1);
// Two symmetric FIRs have combined group delay FIR_TAPS-1 at the upsampled
// rate. The decimator reads at phase FACTOR-1, as in the SDK Oversampler.
const GROUP_DELAY: f64 = (FIR_TAPS - FACTOR) as f64 / FACTOR as f64;
const LATENCY: usize = GROUP_DELAY.round() as usize;
const DELAY: usize = LATENCY + 1;
const THIRAN: f64 = {
    let fraction = GROUP_DELAY - (LATENCY - 1) as f64;
    (1.0 - fraction) / (1.0 + fraction)
};
const BIAS: f64 = 0.4;

fn db_to_gain(db: f64) -> f64 {
    10.0_f64.powf(db / 20.0)
}

fn sigmoid(x: f64) -> f64 {
    if x == 0.0 {
        return 0.0;
    }
    let z = x.abs() * 0.886226925452758;
    let t = 1.0 / (1.0 + 0.3275911 * z);
    let y = 1.0
        - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t
            + 0.254829592)
            * t
            * (-z * z).exp();
    if x < 0.0 { -y } else { y }
}

#[derive(Clone)]
struct Curves {
    bias_value: f64,
    bias_gain: f64,
}

impl Curves {
    fn new() -> Self {
        Self {
            bias_value: sigmoid(BIAS),
            bias_gain: (PI * BIAS * BIAS / 4.0).exp(),
        }
    }

    fn eval(&self, curve: usize, x: f64) -> f64 {
        match curve {
            0 => sigmoid(x),
            1 => 0.6 * sigmoid(x) + sigmoid(0.4 * x),
            2 => (sigmoid(x + BIAS) - self.bias_value) * self.bias_gain,
            _ => unreachable!(),
        }
    }

    fn blend(&self, x: f64, weights: &[f64; 3]) -> f64 {
        let mut y = 0.0;
        for (index, &weight) in weights.iter().enumerate() {
            if weight > 0.0 {
                y += weight * self.eval(index, x);
            }
        }
        y
    }

    fn compensation(&self, gain: f64, weights: &[f64; 3]) -> f64 {
        let mut y = 0.0;
        for (index, &weight) in weights.iter().enumerate() {
            y += weight * self.eval(index, 0.5 * gain).abs();
        }
        if y > 1e-9 { 0.5 / y } else { 1.0 }
    }
}

fn guard(x: f64) -> f64 {
    let magnitude = x.abs();
    if magnitude <= 2.0 {
        return x;
    }
    let y = 2.0 + 2.0 * ((magnitude - 2.0) / 2.0).tanh();
    if x < 0.0 { -y } else { y }
}

#[derive(Clone)]
struct Ramp {
    value: f64,
    target: f64,
    increment: f64,
    remaining: u32,
    samples: u32,
}

impl Ramp {
    fn new(value: f64, ms: f64, sample_rate: f64) -> Self {
        let samples = ((ms / 1000.0) * sample_rate).round().max(1.0) as u32;
        Self {
            value,
            target: value,
            increment: 0.0,
            remaining: 0,
            samples,
        }
    }

    fn set(&mut self, target: f64, snap: bool) {
        self.target = target;
        if snap {
            self.value = target;
            self.remaining = 0;
        } else {
            self.remaining = self.samples;
            self.increment = (target - self.value) / f64::from(self.samples);
        }
    }

    fn next(&mut self) -> f64 {
        if self.remaining > 0 {
            self.remaining -= 1;
            self.value = if self.remaining == 0 {
                self.target
            } else {
                self.value + self.increment
            };
        }
        self.value
    }
}

#[derive(Clone)]
struct Fir {
    up: [[v128; TAPS]; FACTOR],
    down: [v128; FIR_TAPS],
}

impl Fir {
    fn new() -> Self {
        let mut down = [0.0; FIR_TAPS];
        let cutoff = 0.45 / FACTOR as f64;
        let center = ((FIR_TAPS - 1) / 2) as f64;
        let mut sum = 0.0;
        for (i, tap) in down.iter_mut().enumerate() {
            let x = i as f64 - center;
            let sinc = if x == 0.0 {
                2.0 * cutoff
            } else {
                (2.0 * PI * cutoff * x).sin() / (PI * x)
            };
            let window = 0.42 - 0.5 * (2.0 * PI * i as f64 / (FIR_TAPS - 1) as f64).cos()
                + 0.08 * (4.0 * PI * i as f64 / (FIR_TAPS - 1) as f64).cos();
            *tap = (sinc * window) as f32;
            sum += f64::from(*tap);
        }
        let mut up = [[0.0; TAPS]; FACTOR];
        for (i, tap) in down.iter_mut().enumerate() {
            *tap = (f64::from(*tap) / sum) as f32;
            up[i % FACTOR][i / FACTOR] = *tap;
        }
        let stereo = |tap: f32| f64x2_splat(f64::from(tap));
        Self {
            up: up.map(|phase| phase.map(stereo)),
            down: down.map(stereo),
        }
    }
}

/// Mirrored ring gives the FIR a contiguous, newest-to-oldest history without
/// an index branch per tap. Interpolating on the base-rate history skips taps
/// that multiply the SDK's inserted zero samples.
#[derive(Clone)]
struct History<const N: usize> {
    mirrored: [[v128; N]; 2],
    head: usize,
}

impl<const N: usize> History<N> {
    fn new() -> Self {
        Self {
            mirrored: [[f64x2_splat(0.0); N]; 2],
            head: 0,
        }
    }

    fn push(&mut self, pair: [f64; 2]) {
        // Match the reference Float32Array write, then widen once for both FIR dot products.
        let value = f64x2(f64::from(pair[0] as f32), f64::from(pair[1] as f32));
        self.head = if self.head == 0 { N - 1 } else { self.head - 1 };
        self.mirrored[0][self.head] = value;
        self.mirrored[1][self.head] = value;
    }

    // Each SIMD lane is one channel. Tap order and f64 rounding are identical to the scalar sum.
    #[inline(always)]
    fn filter(&self, taps: &[v128]) -> [f64; 2] {
        let history = &self.mirrored.as_flattened()[self.head..self.head + N];
        let mut output = f64x2_splat(0.0);
        for (&tap, &sample) in taps.iter().zip(history) {
            output = f64x2_add(output, f64x2_mul(tap, sample));
        }
        [
            f64x2_extract_lane::<0>(output),
            f64x2_extract_lane::<1>(output),
        ]
    }

    fn reset(&mut self) {
        self.mirrored = [[f64x2_splat(0.0); N]; 2];
    }
}

#[derive(Clone)]
struct HighShelf {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl HighShelf {
    fn new(sample_rate: f64) -> Self {
        let mut shelf = Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        };
        shelf.set(sample_rate, 0.0);
        shelf
    }

    fn set(&mut self, sample_rate: f64, gain_db: f64) {
        let w = 2.0 * PI * 2500.0_f64.min(sample_rate * 0.49) / sample_rate;
        let cw = w.cos();
        let alpha = w.sin() / (2.0 * FRAC_1_SQRT_2);
        let a = 10.0_f64.powf(gain_db / 40.0);
        let s = 2.0 * a.sqrt() * alpha;
        let b0 = a * (a + 1.0 + (a - 1.0) * cw + s);
        let b1 = -2.0 * a * (a - 1.0 + (a + 1.0) * cw);
        let b2 = a * (a + 1.0 + (a - 1.0) * cw - s);
        let a0 = a + 1.0 - (a - 1.0) * cw + s;
        let a1 = 2.0 * (a - 1.0 - (a + 1.0) * cw);
        let a2 = a + 1.0 - (a - 1.0) * cw - s;
        self.b0 = b0 / a0;
        self.b1 = b1 / a0;
        self.b2 = b2 / a0;
        self.a1 = a1 / a0;
        self.a2 = a2 / a0;
    }

    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

#[derive(Clone)]
struct Channel {
    tone: HighShelf,
    dry: [f32; DELAY],
    dry_position: usize,
    thiran_input: f64,
    thiran_output: f64,
    dc_input: f64,
    dc_output: f64,
}

impl Channel {
    fn new(sample_rate: f64) -> Self {
        Self {
            tone: HighShelf::new(sample_rate),
            dry: [0.0; DELAY],
            dry_position: 0,
            thiran_input: 0.0,
            thiran_output: 0.0,
            dc_input: 0.0,
            dc_output: 0.0,
        }
    }

    fn wet(&mut self, oversampled: f64, dc_coefficient: f64) -> f64 {
        let blocked = oversampled - self.dc_input + dc_coefficient * self.dc_output;
        self.dc_input = oversampled;
        self.dc_output = blocked;
        self.tone.process(blocked)
    }

    fn dry(&mut self, x: f32) -> (f64, f64) {
        self.dry[self.dry_position] = x;
        let delayed = (self.dry_position + 1) % DELAY;
        let before_delayed = (self.dry_position + 2) % DELAY;
        self.dry_position = delayed;
        let thiran_input = f64::from(self.dry[before_delayed]);
        let aligned = THIRAN * thiran_input + self.thiran_input - THIRAN * self.thiran_output;
        self.thiran_input = thiran_input;
        self.thiran_output = aligned;
        (f64::from(self.dry[delayed]), aligned)
    }

    fn reset(&mut self) {
        self.dry.fill(0.0);
        self.thiran_input = 0.0;
        self.thiran_output = 0.0;
        self.tone.reset();
        self.dc_input = 0.0;
        self.dc_output = 0.0;
    }
}

#[derive(Clone)]
pub struct Saturate {
    sample_rate: f64,
    channels: [Channel; 2],
    fir: Fir,
    up: History<TAPS>,
    down: History<FIR_TAPS>,
    curves: Curves,
    drive: Ramp,
    out: Ramp,
    mix: Ramp,
    tone: Ramp,
    weights: [Ramp; 3],
    weights_now: [f64; 3],
    dc_coefficient: f64,
    compensation: f64,
    started: bool,
    tone_shown: f64,
    tick: u32,
}

impl Saturate {
    pub const KIND: i32 = 2;
    pub const LATENCY: i32 = LATENCY as i32;
    pub const PARAM_COUNT: i32 = 5;

    pub fn new(sample_rate: f64) -> Self {
        let drive = db_to_gain(6.0);
        let curves = Curves::new();
        let weights_now = [1.0, 0.0, 0.0];
        let compensation = curves.compensation(drive, &weights_now);
        Self {
            sample_rate,
            channels: std::array::from_fn(|_| Channel::new(sample_rate)),
            fir: Fir::new(),
            up: History::new(),
            down: History::new(),
            curves,
            drive: Ramp::new(drive, 30.0, sample_rate),
            out: Ramp::new(1.0, 20.0, sample_rate),
            mix: Ramp::new(1.0, 20.0, sample_rate),
            tone: Ramp::new(0.0, 30.0, sample_rate),
            weights: weights_now.map(|w| Ramp::new(w, 30.0, sample_rate)),
            weights_now,
            dc_coefficient: (-2.0 * PI * 8.0 / sample_rate).exp(),
            compensation,
            started: false,
            tone_shown: 0.0,
            tick: 0,
        }
    }

    pub fn param(&mut self, index: i32, x: f64) {
        let snap = !self.started;
        match index {
            0 => {
                let selected = x.clamp(0.0, 2.0).round() as usize;
                for (curve, ramp) in self.weights.iter_mut().enumerate() {
                    ramp.set(if curve == selected { 1.0 } else { 0.0 }, snap);
                }
            }
            1 => self.drive.set(db_to_gain(x.clamp(0.0, 12.0)), snap),
            2 => self.tone.set(x.clamp(-100.0, 100.0) / 100.0, snap),
            3 => self.out.set(db_to_gain(x.clamp(-24.0, 12.0)), snap),
            4 => self.mix.set(x.clamp(0.0, 100.0) / 100.0, snap),
            _ => unreachable!(),
        }
    }

    pub fn note_on(&mut self, _note: f64, _velocity: f64) {}

    pub fn note_off(&mut self, _note: f64) {}

    pub fn expression(&mut self, _note: f64, _bend: f64, _slide: f64, _pressure: f64) {}

    pub fn panic(&mut self) {
        self.up.reset();
        self.down.reset();
        for channel in &mut self.channels {
            channel.reset();
        }
    }

    fn set_tone(&mut self, tone: f64) {
        self.tone_shown = tone;
        for channel in &mut self.channels {
            channel.tone.set(self.sample_rate, tone * 9.0);
        }
    }

    pub fn render(&mut self, input: &[f32], output: &mut [f32]) {
        if !self.started {
            self.started = true;
            for i in 0..3 {
                self.weights_now[i] = self.weights[i].value;
            }
            self.compensation = self
                .curves
                .compensation(self.drive.value, &self.weights_now);
            self.set_tone(self.tone.value);
        }
        for (input, output) in input.chunks_exact(2).zip(output.chunks_exact_mut(2)) {
            let drive = self.drive.next();
            let trim = self.out.next();
            let mix = self.mix.next();
            let tone = self.tone.next();
            for (now, ramp) in self.weights_now.iter_mut().zip(&mut self.weights) {
                *now = ramp.next();
            }
            self.tick += 1;
            if self.tick >= 16 {
                self.tick = 0;
                self.compensation = self.curves.compensation(drive, &self.weights_now);
                if tone != self.tone_shown {
                    self.set_tone(tone);
                }
            }
            self.up
                .push([input[0], input[1]].map(|x| f64::from(x) * drive * FACTOR as f64));
            for (phase, taps) in self.fir.up.iter().enumerate() {
                let count = if phase == 0 { TAPS } else { TAPS - 1 };
                let pair = self.up.filter(&taps[..count]);
                self.down
                    .push(pair.map(|x| self.curves.blend(x, &self.weights_now)));
            }
            let pair = self.down.filter(&self.fir.down);
            for (i, (channel, (&input, output))) in self
                .channels
                .iter_mut()
                .zip(input.iter().zip(output))
                .enumerate()
            {
                let shaped = channel.wet(pair[i], self.dc_coefficient);
                let wet = shaped * self.compensation * trim;
                let (delayed, aligned) = channel.dry(input);
                if mix == 0.0 && self.mix.target == 0.0 {
                    *output = delayed as f32;
                } else {
                    let k = if mix >= 0.05 { 1.0 } else { mix / 0.05 };
                    let dry = delayed + k * (aligned - delayed);
                    *output = guard(dry + mix * (wet - dry)) as f32;
                }
            }
        }
    }
}
