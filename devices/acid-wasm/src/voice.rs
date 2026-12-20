//! Acid's processor, ported from devices/acid/src/device.ts and the oscillator,
//! smoother and state-variable filter in packages/device/src/dsp.ts.
//! Keep intermediate math in f64. The interleaved stereo block is the first
//! time the TypeScript processor rounds its output to f32.

use std::f64::consts::PI;

struct Smoother {
    value: f64,
    target: f64,
    rate: f64,
}

impl Smoother {
    fn new(value: f64, ms: f64, sr: f64) -> Self {
        Self {
            value,
            target: value,
            rate: 1.0 - (-1.0 / ((ms / 1000.0) * sr)).exp(),
        }
    }

    fn next(&mut self) -> f64 {
        self.value += (self.target - self.value) * self.rate;
        self.value
    }
}

fn coef(seconds: f64, sr: f64) -> f64 {
    (-6.9 / (seconds * sr).max(1.0)).exp()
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

fn poly_blep(t: f64, dt: f64) -> f64 {
    if t < dt {
        let x = t / dt;
        x + x - x * x - 1.0
    } else if t > 1.0 - dt {
        let x = (t - 1.0) / dt;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

#[derive(Default)]
struct Filters {
    ladder: [f64; 4],
    svf: [f64; 2],
}

impl Filters {
    // Zero-delay feedback ladder. Preserve the order of the four state terms.
    fn four_pole(&mut self, x: f64, g: f64, reso: f64) -> f64 {
        let [a, b, c, d] = self.ladder;
        let gain = g / (1.0 + g);
        let inv = 1.0 / (1.0 + g);
        let sum = gain * gain * gain * a * inv + gain * gain * b * inv + gain * c * inv + d * inv;
        let g4 = gain * gain * gain * gain;
        let input = x * (1.0 + 0.6 * reso);
        let k = reso * 3.9;
        let feedback = (g4 * input + sum) / (1.0 + k * g4);
        let mut y = softclip(input - k * feedback);
        for state in &mut self.ladder {
            let v = (y - *state) * gain;
            y = v + *state;
            *state = y + v;
        }
        y
    }

    fn two_pole(&mut self, x: f64, g: f64, reso: f64) -> f64 {
        let [ic1, ic2] = self.svf;
        let k = 2.0 - 2.0 * (reso * 0.95).clamp(0.0, 0.98);
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let a3 = g * a2;
        let v3 = x * 0.8 - ic2;
        let v1 = a1 * ic1 + a2 * v3;
        let v2 = ic2 + a2 * ic1 + a3 * v3;
        self.svf = [2.0 * v1 - ic1, 2.0 * v2 - ic2];
        v2
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Idle,
    Attack,
    Held,
    Release,
}

#[derive(Default)]
struct NoteFx {
    note: Option<u8>,
    slide: bool,
    accent: f64,
}

const STACK: usize = 16;

pub struct Voice {
    sr: f64,
    cutoff: Smoother,
    level: Smoother,
    reso: f64,
    envmod: f64,
    decay: f64,
    square: bool,
    glide: f64,
    accent: f64,
    tune: f64,
    drive: f64,
    two_pole: bool,

    notes: Vec<u8>,
    played: bool,
    fx: NoteFx,
    pitch: f64,
    target: f64,
    phase: f64,
    stage: Stage,
    attack: f64,
    release: f64,
    amp: f64,
    envelope: f64,
    env_decay: f64,
    acc: Smoother,
    filters: Filters,
}

impl Voice {
    pub fn new(sr: f64) -> Self {
        let mut voice = Self {
            sr,
            cutoff: Smoother::new(420.0, 15.0, sr),
            level: Smoother::new(0.7, 10.0, sr),
            reso: 0.7,
            envmod: 0.55,
            decay: 0.32,
            square: false,
            glide: 0.0,
            accent: 0.6,
            tune: 0.0,
            drive: 0.3,
            two_pole: false,
            notes: Vec::with_capacity(STACK),
            played: false,
            fx: NoteFx::default(),
            pitch: 60.0,
            target: 60.0,
            phase: 0.0,
            stage: Stage::Idle,
            attack: 1.0 / (0.002 * sr),
            release: coef(0.012, sr),
            amp: 0.0,
            envelope: 0.0,
            env_decay: 0.0,
            acc: Smoother::new(0.0, 4.0, sr),
            filters: Filters::default(),
        };
        voice.param("slide", 70.0);
        voice
    }

    pub fn param(&mut self, id: &str, value: f64) {
        match id {
            "cutoff" => self.cutoff.target = value,
            "reso" => self.reso = value,
            "envmod" => self.envmod = value,
            "decay" => self.decay = value / 1000.0,
            "wave" => self.square = value.round() == 1.0,
            "slide" => {
                self.glide = 1.0 - (-1.0 / ((value / 1000.0 / 3.0) * self.sr).max(1.0)).exp()
            }
            "accent" => self.accent = value,
            "tune" => self.tune = value,
            "drive" => self.drive = value,
            "poles" => self.two_pole = value.round() != 0.0,
            "level" => self.level.target = value,
            _ => {}
        }
    }

    pub fn note_fx(&mut self, note: u8, id: &str, value: f64) {
        if self.fx.note != Some(note) {
            self.fx = NoteFx {
                note: Some(note),
                ..NoteFx::default()
            };
        }
        match id {
            "slide" => self.fx.slide = value.round() >= 1.0,
            "accent" => self.fx.accent = value.clamp(0.0, 1.0),
            _ => {}
        }
    }

    pub fn note_on(&mut self, note: u8, vel: f64) {
        let fx = std::mem::take(&mut self.fx);
        let mine = fx.note == Some(note);
        let slide = mine && fx.slide && self.played;
        let accent = if mine && fx.accent > 0.0 {
            fx.accent
        } else {
            self.accent * ((vel - 0.6) / 0.4).clamp(0.0, 1.0)
        };
        let legato = !self.notes.is_empty() && matches!(self.stage, Stage::Attack | Stage::Held);
        self.notes.retain(|n| *n != note);
        if self.notes.len() == STACK {
            self.notes.remove(0);
        }
        self.notes.push(note);
        self.target = note as f64;
        self.played = true;
        self.acc.target = accent;

        // A held note glides without retriggering. SLD can also re-open the
        // gate on a releasing voice, or start a fresh voice at the old pitch.
        if legato {
            return;
        }
        if !slide {
            self.pitch = self.target;
        }
        if !slide || self.stage == Stage::Idle {
            self.envelope = 1.0;
            self.env_decay = coef(self.decay * (1.0 - 0.6 * accent), self.sr);
            if self.stage == Stage::Idle {
                self.phase = 0.25;
                self.amp = 0.0;
                self.acc.value = accent;
            }
        }
        self.stage = Stage::Attack;
    }

    pub fn note_off(&mut self, note: u8) {
        let top = self.notes.last() == Some(&note);
        self.notes.retain(|n| *n != note);
        if !top {
            return;
        }
        if let Some(previous) = self.notes.last() {
            self.target = *previous as f64;
        } else if self.stage != Stage::Idle {
            self.stage = Stage::Release;
        }
    }

    pub fn panic(&mut self) {
        self.notes.clear();
        self.amp = 0.0;
        self.stage = Stage::Idle;
        self.envelope = 0.0;
        self.acc.value = 0.0;
        self.acc.target = 0.0;
        self.fx = NoteFx::default();
        self.played = false;
        self.filters = Filters::default();
    }

    fn oscillator(&mut self) -> f64 {
        self.pitch += (self.target - self.pitch) * self.glide;
        let dt = 440.0 * 2.0_f64.powf((self.pitch + self.tune - 69.0) / 12.0) / self.sr;
        let t = self.phase;
        self.phase += dt;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
        }
        if self.square {
            let sign = if t < 0.5 { 1.0 } else { -1.0 };
            sign + poly_blep(t, dt) - poly_blep((t + 0.5) % 1.0, dt)
        } else {
            2.0 * t - 1.0 - poly_blep(t, dt)
        }
    }

    pub fn render(&mut self, stereo: &mut [f32]) {
        for frame in stereo.as_chunks_mut::<2>().0 {
            let cutoff = self.cutoff.next();
            let level = self.level.next();
            let accent = self.acc.next();
            match self.stage {
                Stage::Idle => continue,
                Stage::Attack => {
                    self.amp += self.attack;
                    if self.amp >= 1.0 {
                        self.amp = 1.0;
                        self.stage = Stage::Held;
                    }
                }
                Stage::Release => {
                    self.amp *= self.release;
                    if self.amp < 1e-5 {
                        self.amp = 0.0;
                        self.stage = Stage::Idle;
                        continue;
                    }
                }
                Stage::Held => {}
            }
            let envelope = self.envelope;
            self.envelope *= self.env_decay;
            let x = self.oscillator();
            let sweep = (self.envmod * 5.0 + accent * 2.5) * envelope;
            let fc = (cutoff * 2.0_f64.powf(sweep)).clamp(20.0, self.sr * 0.45);
            let g = (PI * fc / self.sr).tan();
            let y = if self.two_pole {
                self.filters.two_pole(x, g, self.reso)
            } else {
                self.filters.four_pole(x, g, self.reso)
            };
            let driven =
                softclip(y * (1.0 + 7.0 * self.drive)) * (1.0 / (1.0 + 1.5 * self.drive)) * 1.2;
            let sample = (driven * self.amp * level * (0.7 + 0.45 * accent)).clamp(-1.0, 1.0);
            frame.fill(sample as f32);
        }
    }
}
