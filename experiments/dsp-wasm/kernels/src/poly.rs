//! The poly device and its SDK primitives, ported from devices/poly/src/device.ts
//! and packages/device/src/dsp.ts. DSP state uses f64 just like JavaScript. The
//! mix is rounded to f32 after each voice, in the same order as the JS device.

use std::f64::consts::PI;

const VOICES: usize = 8;
const CONTROL_FRAMES: usize = 16;
const DEFAULTS: [f64; 24] = [
    0.0, 0.0, 9.0, 0.0, 80.0, 70.0, 25.0, 3.0, 2200.0, 22.0, 40.0, 50.0, 3.0, 420.0, 30.0, 500.0,
    6.0, 600.0, 75.0, 420.0, 1.0, 0.0, 40.0, 15.0,
];

fn round_ties_up(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

fn softclip(x: f64) -> f64 {
    if x <= -3.0 {
        -1.0
    } else if x >= 3.0 {
        1.0
    } else {
        x * (27.0 + x * x) / (27.0 + 9.0 * x * x)
    }
}

fn noise(seed: &mut u32) -> f64 {
    let mut value = *seed;
    value ^= value << 13;
    value ^= value >> 17;
    value ^= value << 5;
    *seed = value;
    f64::from(value) / 2147483648.0 - 1.0
}

#[derive(Clone, Copy, PartialEq, Eq, Default)]
enum Stage {
    #[default]
    Idle,
    Attack,
    Decay,
    Sustain,
    Release,
}

#[derive(Clone, Default)]
struct Envelope {
    stage: Stage,
    value: f64,
    attack_increment: f64,
    decay_coefficient: f64,
    sustain: f64,
    release_coefficient: f64,
}

impl Envelope {
    fn set(&mut self, parameter: i32, value: f64, sample_rate: f64) {
        let samples = ((value / 1000.0) * sample_rate).max(1.0);
        match parameter {
            0 => self.attack_increment = 1.0 / samples,
            1 => self.decay_coefficient = (-6.9 / samples).exp(),
            2 => self.sustain = value.clamp(0.0, 100.0) / 100.0,
            3 => self.release_coefficient = (-6.9 / samples).exp(),
            _ => unreachable!(),
        }
    }

    fn active(&self) -> bool {
        self.stage != Stage::Idle
    }

    fn kill(&mut self) {
        self.stage = Stage::Idle;
        self.value = 0.0;
    }

    fn next(&mut self) -> f64 {
        match self.stage {
            Stage::Idle => {}
            Stage::Attack => {
                self.value += self.attack_increment;
                if self.value >= 1.0 {
                    self.value = 1.0;
                    self.stage = Stage::Decay;
                }
            }
            Stage::Decay => {
                self.value = self.sustain + (self.value - self.sustain) * self.decay_coefficient;
                if self.value - self.sustain < 1e-4 {
                    self.value = self.sustain;
                    self.stage = Stage::Sustain;
                }
            }
            Stage::Sustain => self.value = self.sustain,
            Stage::Release => {
                self.value *= self.release_coefficient;
                if self.value < 1e-5 {
                    self.kill();
                }
            }
        }
        self.value
    }
}

#[derive(Clone, Copy, Default)]
struct LowpassCoefficients {
    a1: f64,
    a2: f64,
    a3: f64,
}

impl LowpassCoefficients {
    fn new(sample_rate: f64, cutoff: f64, resonance: f64) -> Self {
        let cutoff = if cutoff < 10.0 {
            10.0
        } else {
            cutoff.min(sample_rate * 0.45)
        };
        let g = ((PI * cutoff) / sample_rate).tan();
        let k = 2.0 - 2.0 * resonance.clamp(0.0, 0.98);
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let a3 = g * a2;
        Self { a1, a2, a3 }
    }
}

#[derive(Clone, Default)]
struct Lowpass {
    ic1: f64,
    ic2: f64,
}

impl Lowpass {
    fn process(&mut self, x: f64, c: &LowpassCoefficients) -> f64 {
        let v3 = x - self.ic2;
        let v1 = c.a1 * self.ic1 + c.a2 * v3;
        let v2 = self.ic2 + c.a2 * self.ic1 + c.a3 * v3;
        self.ic1 = 2.0 * v1 - self.ic1;
        self.ic2 = 2.0 * v2 - self.ic2;
        v2
    }

    fn reset(&mut self) {
        self.ic1 = 0.0;
        self.ic2 = 0.0;
    }
}

fn poly_blep(phase: f64, increment: f64) -> f64 {
    if phase < increment {
        let x = phase / increment;
        x + x - x * x - 1.0
    } else if phase > 1.0 - increment {
        let x = (phase - 1.0) / increment;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

#[derive(Clone)]
struct Oscillator(f64);

impl Oscillator {
    fn next(&mut self, increment: f64, shape: i32) -> f64 {
        let phase = self.0;
        self.0 += increment;
        if self.0 >= 1.0 {
            self.0 -= 1.0;
        }
        match shape {
            0 => 2.0 * phase - 1.0 - poly_blep(phase, increment),
            1 => {
                let square = if phase < 0.5 { 1.0 } else { -1.0 };
                square + poly_blep(phase, increment) - poly_blep((phase + 0.5) % 1.0, increment)
            }
            2 => {
                if phase < 0.5 {
                    4.0 * phase - 1.0
                } else {
                    3.0 - 4.0 * phase
                }
            }
            _ => (2.0 * PI * phase).sin(),
        }
    }
}

#[derive(Clone, Default)]
struct Patch {
    wave1: i32,
    wave2: i32,
    detune: f64,
    tune2: f64,
    osc1_ratio: f64,
    osc2_ratio: f64,
    unison_ratio: f64,
    osc1: f64,
    osc2: f64,
    sub: f64,
    noise: f64,
    cutoff: f64,
    resonance: f64,
    env_amount: f64,
    key_track: f64,
    glide: f64,
    unison: bool,
    spread: f64,
    drive: f64,
}

impl Patch {
    fn update_oscillator_ratios(&mut self) {
        let detune = self.detune / 1200.0;
        self.osc1_ratio = 2.0_f64.powf(-detune / 2.0);
        self.osc2_ratio = 2.0_f64.powf(self.tune2 / 12.0 + detune / 2.0);
        self.unison_ratio = 2.0_f64.powf((11.0 + self.detune) / 1200.0);
    }
}

#[derive(Clone, Copy, Default)]
struct Expression {
    bend: f64,
    slide: f64,
    pressure: f64,
}

#[derive(Clone)]
struct Voice {
    note: f64,
    age: u64,
    velocity: f64,
    pitch: f64,
    pan: f64,
    expression: Expression,
    target_expression: Expression,
    glide_step: f64,
    control: usize,
    frequency_exponent_bits: u64,
    frequency: f64,
    osc1_increment: f64,
    osc1b_increment: f64,
    osc2_increment: f64,
    osc2b_increment: f64,
    sub_increment: f64,
    o1: Oscillator,
    o1b: Oscillator,
    o2: Oscillator,
    o2b: Oscillator,
    sub: Oscillator,
    left: Lowpass,
    right: Lowpass,
    filter_coefficients: LowpassCoefficients,
    amp: Envelope,
    filter_env: Envelope,
}

impl Voice {
    fn new(index: usize) -> Self {
        let i = index as f64;
        let sign = if index % 2 == 0 { -1.0 } else { 1.0 };
        Self {
            note: -1.0,
            age: 0,
            velocity: 0.0,
            pitch: 60.0,
            pan: sign * (0.35 + 0.65 * ((index >> 1) as f64 / 3.0)),
            expression: Expression::default(),
            target_expression: Expression::default(),
            glide_step: 0.0,
            control: 0,
            frequency_exponent_bits: 0.0_f64.to_bits(),
            frequency: 440.0,
            osc1_increment: 0.0,
            osc1b_increment: 0.0,
            osc2_increment: 0.0,
            osc2b_increment: 0.0,
            sub_increment: 0.0,
            o1: Oscillator((0.11 + i * 0.173) % 1.0),
            o1b: Oscillator((0.61 + i * 0.29) % 1.0),
            o2: Oscillator((0.37 + i * 0.211) % 1.0),
            o2b: Oscillator((0.83 + i * 0.07) % 1.0),
            sub: Oscillator((0.19 + i * 0.131) % 1.0),
            left: Lowpass::default(),
            right: Lowpass::default(),
            filter_coefficients: LowpassCoefficients::default(),
            amp: Envelope::default(),
            filter_env: Envelope::default(),
        }
    }

    fn tick(&mut self, sample_rate: f64, patch: &Patch, slew: f64) {
        if self.pitch != self.note {
            self.pitch += self.glide_step;
            if (self.glide_step > 0.0 && self.pitch >= self.note)
                || (self.glide_step < 0.0 && self.pitch <= self.note)
                || self.glide_step == 0.0
            {
                self.pitch = self.note;
            }
        }
        let current = &mut self.expression;
        let target = self.target_expression;
        current.bend += (target.bend - current.bend) * slew;
        current.slide += (target.slide - current.slide) * slew;
        current.pressure += (target.pressure - current.pressure) * slew;
        let exponent = (self.pitch + current.bend - 69.0) / 12.0;
        let exponent_bits = exponent.to_bits();
        if exponent_bits != self.frequency_exponent_bits {
            self.frequency = 440.0 * 2.0_f64.powf(exponent);
            self.frequency_exponent_bits = exponent_bits;
        }
        let osc1_frequency = self.frequency * patch.osc1_ratio;
        let osc2_frequency = self.frequency * patch.osc2_ratio;
        self.osc1_increment = osc1_frequency / sample_rate;
        self.osc2_increment = osc2_frequency / sample_rate;
        if patch.unison {
            self.osc1b_increment = (osc1_frequency * patch.unison_ratio) / sample_rate;
            self.osc2b_increment = (osc2_frequency / patch.unison_ratio) / sample_rate;
        }
        self.sub_increment = (self.frequency * 0.5) / sample_rate;
        let envelope = self.filter_env.value * patch.env_amount * (0.5 + 0.5 * self.velocity) * 6.0;
        let key = patch.key_track * (self.pitch - 60.0) / 12.0;
        let cutoff = patch.cutoff * 2.0_f64.powf(envelope + key + 2.0 * current.slide);
        self.filter_coefficients = LowpassCoefficients::new(sample_rate, cutoff, patch.resonance);
    }

    fn reset_filter(&mut self) {
        self.filter_env.kill();
        self.left.reset();
        self.right.reset();
    }
}

#[derive(Clone)]
pub struct Poly {
    sample_rate: f64,
    expression_slew: f64,
    voices: [Voice; VOICES],
    noise_seed: u32,
    patch: Patch,
    last_note: f64,
    clock: u64,
}

impl Poly {
    pub const KIND: i32 = 1;
    pub const LATENCY: i32 = 0;
    pub const PARAM_COUNT: i32 = DEFAULTS.len() as i32;

    pub fn new(sample_rate: f64) -> Self {
        let mut device = Self {
            sample_rate,
            expression_slew: 1.0 - (-(CONTROL_FRAMES as f64) / (0.003 * sample_rate)).exp(),
            voices: std::array::from_fn(Voice::new),
            noise_seed: 0x0b1e55ed,
            patch: Patch::default(),
            last_note: -1.0,
            clock: 0,
        };
        for (index, value) in DEFAULTS.into_iter().enumerate() {
            device.param(index as i32, value);
        }
        device
    }

    pub fn param(&mut self, index: i32, x: f64) {
        let p = &mut self.patch;
        match index {
            0 => p.wave1 = round_ties_up(x).clamp(0.0, 3.0) as i32,
            1 => p.wave2 = round_ties_up(x).clamp(0.0, 3.0) as i32,
            2 => {
                p.detune = x.clamp(0.0, 50.0);
                p.update_oscillator_ratios();
            }
            3 => {
                p.tune2 = round_ties_up(x).clamp(-24.0, 24.0);
                p.update_oscillator_ratios();
            }
            4 => p.osc1 = x.clamp(0.0, 100.0) / 100.0,
            5 => p.osc2 = x.clamp(0.0, 100.0) / 100.0,
            6 => p.sub = x.clamp(0.0, 100.0) / 100.0,
            7 => p.noise = x.clamp(0.0, 100.0) / 100.0,
            8 => p.cutoff = x.clamp(20.0, 20_000.0),
            9 => p.resonance = (x.clamp(0.0, 100.0) / 100.0) * 0.97,
            10 => p.env_amount = x.clamp(-100.0, 100.0) / 100.0,
            11 => p.key_track = x.clamp(0.0, 100.0) / 100.0,
            12..=15 => {
                for voice in &mut self.voices {
                    voice.filter_env.set(index - 12, x, self.sample_rate);
                }
            }
            16..=19 => {
                for voice in &mut self.voices {
                    voice.amp.set(index - 16, x, self.sample_rate);
                }
            }
            20 => p.glide = if x <= 2.0 { 0.0 } else { x },
            21 => p.unison = x >= 0.5,
            22 => p.spread = x.clamp(0.0, 100.0) / 100.0,
            23 => p.drive = x.clamp(0.0, 100.0) / 100.0,
            _ => unreachable!(),
        }
    }

    pub fn note_on(&mut self, note: f64, velocity: f64) {
        if velocity <= 0.0 {
            return;
        }
        let index = self
            .voices
            .iter()
            .position(|v| v.note == note && v.amp.active())
            .or_else(|| self.voices.iter().position(|v| !v.amp.active()))
            .unwrap_or_else(|| {
                self.voices
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, v)| v.age)
                    .unwrap()
                    .0
            });
        let voice = &mut self.voices[index];
        self.clock += 1;
        voice.age = self.clock;
        voice.note = note;
        voice.expression = Expression::default();
        voice.target_expression = Expression::default();
        voice.velocity = velocity.clamp(0.0, 1.0);
        voice.pitch = if self.patch.glide > 0.0 && self.last_note >= 0.0 {
            self.last_note
        } else {
            note
        };
        voice.glide_step = (note - voice.pitch)
            / ((self.patch.glide / 1000.0) * self.sample_rate / CONTROL_FRAMES as f64).max(1.0);
        self.last_note = note;
        voice.amp.stage = Stage::Attack;
        voice.filter_env.stage = Stage::Attack;
        voice.control = 0;
    }

    pub fn note_off(&mut self, note: f64) {
        for voice in &mut self.voices {
            if voice.note == note && voice.amp.active() && voice.amp.stage != Stage::Release {
                voice.amp.stage = Stage::Release;
                if voice.filter_env.active() {
                    voice.filter_env.stage = Stage::Release;
                }
            }
        }
    }

    pub fn expression(&mut self, note: f64, bend: f64, slide: f64, pressure: f64) {
        let target = Expression {
            bend: bend.clamp(-48.0, 48.0),
            slide: slide.clamp(-1.0, 1.0),
            pressure: pressure.clamp(0.0, 1.0),
        };
        for voice in &mut self.voices {
            if voice.note == note && voice.amp.active() && voice.amp.stage != Stage::Release {
                voice.target_expression = target;
            }
        }
    }

    pub fn panic(&mut self) {
        for voice in &mut self.voices {
            voice.amp.kill();
            voice.reset_filter();
        }
    }

    pub fn render(&mut self, _input: &[f32], output: &mut [f32]) {
        output.fill(0.0);
        let p = &self.patch;
        let rate = self.sample_rate;
        let noise_gain = p.noise * 0.5;
        let a_left = 0.5 + 0.5 * p.spread;
        let a_right = 0.5 - 0.5 * p.spread;
        let unison_gain = if p.unison { 0.62 } else { 1.0 };
        let drive = 1.0 + p.drive * 5.0;
        let makeup = 0.32 / (1.0 + p.drive * 1.8);
        for v in &mut self.voices {
            if !v.amp.active() {
                continue;
            }
            let voice_gain = makeup * (0.35 + 0.65 * v.velocity);
            let pan = v.pan * p.spread * 0.5;
            let pan_left = 1.0 - pan.max(0.0);
            let pan_right = 1.0 + pan.min(0.0);
            // Deliberately voice-major: every voice shares one deterministic noise stream.
            for frame in output.chunks_exact_mut(2) {
                if v.control == 0 {
                    v.tick(rate, p, self.expression_slew);
                    v.control = CONTROL_FRAMES;
                }
                v.control -= 1;
                let a = v.o1.next(v.osc1_increment, p.wave1) * p.osc1 * unison_gain;
                let b = v.o2.next(v.osc2_increment, p.wave2) * p.osc2 * unison_gain;
                let common = v.sub.next(v.sub_increment, 1) * p.sub * 0.8
                    + noise(&mut self.noise_seed) * noise_gain;
                let (left, right) = if p.unison {
                    let a2 = v.o1b.next(v.osc1b_increment, p.wave1) * p.osc1 * unison_gain;
                    let b2 = v.o2b.next(v.osc2b_increment, p.wave2) * p.osc2 * unison_gain;
                    (
                        a * a_left + a2 * a_right + b * a_left + b2 * a_right + common,
                        a * a_right + a2 * a_left + b * a_right + b2 * a_left + common,
                    )
                } else {
                    (
                        a * a_left + b * a_right + common,
                        a * a_right + b * a_left + common,
                    )
                };
                let left = v.left.process(left, &v.filter_coefficients);
                let right = v.right.process(right, &v.filter_coefficients);
                v.filter_env.next();
                let amplitude = v.amp.next() * voice_gain * (1.0 + 0.5 * v.expression.pressure);
                frame[0] =
                    (f64::from(frame[0]) + softclip(left * drive) * amplitude * pan_left) as f32;
                frame[1] =
                    (f64::from(frame[1]) + softclip(right * drive) * amplitude * pan_right) as f32;
                if !v.amp.active() {
                    v.reset_filter();
                    break;
                }
            }
        }
        for sample in output {
            if *sample != 0.0 {
                *sample = softclip(f64::from(*sample)) as f32;
            }
        }
    }
}
