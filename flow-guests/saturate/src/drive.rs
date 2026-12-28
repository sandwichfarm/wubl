//! Curve weights and trim ramp in linear gain. Control updates preserve
//! their 16-sample phase across automation and block boundaries.
use crate::filter::Shelf;
use std::f64::consts::PI;

// Abramowitz and Stegun 7.1.26 applied to erf(x * sqrt(pi) / 2).
fn sigmoid(x: f64) -> f64 {
    if x == 0.0 {
        return 0.0;
    }
    let z = x.abs() * 0.886226925452758;
    let t = 1.0 / (1.0 + 0.3275911 * z);
    let p =
        (((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592;
    (1.0 - p * t * (-z * z).exp()).copysign(x)
}

fn gain(db: f64) -> f64 {
    10.0_f64.powf(db / 20.0)
}

#[derive(Clone, Copy)]
struct Ramp {
    value: f64,
    target: f64,
    increment: f64,
    left: u32,
    duration: u32,
}

impl Ramp {
    fn new(ms: f64, rate: f64) -> Self {
        Self {
            value: 0.0,
            target: 0.0,
            increment: 0.0,
            left: 0,
            duration: (ms / 1000.0 * rate).round() as u32,
        }
    }

    fn set(&mut self, target: f64, started: bool) {
        self.target = target;
        if started {
            self.left = self.duration;
            self.increment = (target - self.value) / f64::from(self.duration);
        } else {
            self.value = target;
        }
    }

    fn next(&mut self) -> f64 {
        if self.left > 0 {
            self.left -= 1;
            self.value = if self.left == 0 {
                self.target
            } else {
                self.value + self.increment
            };
        }
        self.value
    }
}

pub struct Drive {
    rate: f64,
    started: bool,
    tick: u32,
    weights: [Ramp; 3],
    drive: Ramp,
    out: Ramp,
    tone: Ramp,
    mix: Ramp,
    tone_shown: f64,
    tube_zero: f64,
    tube_gain: f64,
    compensation: f64,
    pub dc: f64,
    pub shelf: Shelf,
}

impl Drive {
    // All defaults and any restored values arrive through param before the first sample.
    pub fn new(rate: f64) -> Self {
        Self {
            rate,
            started: false,
            tick: 0,
            weights: [Ramp::new(30.0, rate); 3],
            drive: Ramp::new(30.0, rate),
            out: Ramp::new(20.0, rate),
            tone: Ramp::new(30.0, rate),
            mix: Ramp::new(20.0, rate),
            tone_shown: 0.0,
            tube_zero: sigmoid(0.4),
            tube_gain: (PI * 0.4 * 0.4 / 4.0).exp(),
            compensation: 1.0,
            dc: (-2.0 * PI * 8.0 / rate).exp(),
            shelf: Shelf::new(rate, 0.0),
        }
    }

    pub fn param(&mut self, key: crate::Control, value: f64) {
        use crate::Control::*;
        match key {
            Type => {
                let mode = value.round() as usize;
                for (i, weight) in self.weights.iter_mut().enumerate() {
                    weight.set(if mode == i { 1.0 } else { 0.0 }, self.started);
                }
            }
            Gain => self.drive.set(gain(value), self.started),
            Tone => self.tone.set(value / 100.0, self.started),
            Out => self.out.set(gain(value), self.started),
            Mix => self.mix.set(value / 100.0, self.started),
        }
    }

    pub fn advance(&mut self) {
        let drive = self.drive.next();
        self.out.next();
        self.mix.next();
        let tone = self.tone.next();
        for weight in &mut self.weights {
            weight.next();
        }
        self.tick = (self.tick + 1) % 16;
        if !self.started || self.tick == 0 {
            self.started = true;
            // Each active curve is positive at the calibration amplitude.
            self.compensation = 0.5 / self.shape(0.5 * drive);
            if tone != self.tone_shown {
                self.shelf = Shelf::new(self.rate, tone);
                self.tone_shown = tone;
            }
        }
    }

    pub fn input(&self, x: f64) -> f64 {
        x * self.drive.value
    }

    pub fn shape(&self, x: f64) -> f64 {
        let [tape, console, tube] = &self.weights;
        let mut y = 0.0;
        // Tape and Console share one sigmoid while their gains crossfade.
        if tape.value > 0.0 || console.value > 0.0 {
            let base = sigmoid(x);
            if tape.value > 0.0 {
                y += tape.value * base;
            }
            if console.value > 0.0 {
                y += console.value * (0.6 * base + sigmoid(0.4 * x));
            }
        }
        if tube.value > 0.0 {
            y += tube.value * ((sigmoid(x + 0.4) - self.tube_zero) * self.tube_gain);
        }
        y
    }

    pub fn output(&self, integer_dry: f64, fractional_dry: f64, wet: f64) -> f64 {
        let mix = self.mix.value;
        if mix == 0.0 && self.mix.target == 0.0 {
            return integer_dry;
        }
        let k = (mix / 0.05).min(1.0);
        let dry = integer_dry + k * (fractional_dry - integer_dry);
        let wet = wet * self.compensation * self.out.value;
        let y = dry + mix * (wet - dry);
        if y.abs() <= 2.0 {
            return y;
        }
        (2.0 + 2.0 * ((y.abs() - 2.0) / 2.0).tanh()).copysign(y)
    }
}
