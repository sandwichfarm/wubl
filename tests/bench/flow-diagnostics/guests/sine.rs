use std::f64::consts::TAU;
use wubl_flow_device::{Module, Note, Page, Panel, Param, register};

#[derive(Default)]
struct Sine {
    rate: f64,
    phase: f64,
    step: f64,
    level: f64,
    velocity: f64,
    gain: f64,
    key: Option<u8>,
}

impl Module for Sine {
    type Control = ();

    fn params() -> Vec<((), Param)> {
        vec![((), Param::new("level", "LEVEL", 0.0, 1.0, 0.3))]
    }

    fn panel() -> Panel {
        Panel {
            pages: &[Page("MAIN", &["level"])],
            ..Panel::default()
        }
    }

    fn new(rate: f64) -> Self {
        Self {
            rate,
            level: 0.3,
            ..Self::default()
        }
    }

    fn param(&mut self, _: (), level: f64) {
        self.level = level;
    }

    fn panic(&mut self) {
        let level = self.level;
        *self = Self::new(self.rate);
        self.level = level;
    }

    fn note(&mut self, event: Note<'_>) {
        match event {
            Note::On(note, velocity) => {
                self.key = Some(note);
                self.velocity = velocity;
                self.step = 440.0 * 2.0_f64.powf((f64::from(note) - 69.0) / 12.0) / self.rate;
            }
            Note::Off(note) if self.key == Some(note) => self.velocity = 0.0,
            _ => {}
        }
    }

    fn sample(&mut self, _: [f64; 2]) -> [f64; 2] {
        self.gain += (self.level * self.velocity - self.gain) * 200.0 / self.rate;
        if self.velocity == 0.0 && self.gain < 1e-7 {
            self.gain = 0.0;
        }
        let sample = self.gain * (TAU * self.phase).sin();
        self.phase = (self.phase + self.step) % 1.0;
        [sample; 2]
    }
}

register!(instrument Sine, "SINE");
