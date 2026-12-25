//! Acid's monophonic voice and filter display share one private session.
mod surface;
mod voice;

use flow_guest::{Value, export, map};
use surface::Surface;
use voice::Voice;
use wubl_flow_device::{Module, Note, Param, Patch, page, strings};

pub struct Acid {
    voice: Voice,
    surface: Surface,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Control {
    Cutoff,
    Reso,
    Envmod,
    Decay,
    Wave,
    Slide,
    Accent,
    Tune,
    Gain,
    Poles,
    Level,
}

impl Module for Acid {
    type Control = Control;

    fn params() -> Vec<(Control, Param)> {
        use Control::*;
        vec![
            (
                Cutoff,
                Param::new("cutoff", "CUTOFF", 40.0, 8000.0, 420.0)
                    .with("curve", "exp")
                    .with("unit", "Hz"),
            ),
            (Reso, Param::new("reso", "RESO", 0.0, 1.0, 0.7)),
            (Envmod, Param::new("envmod", "ENV MOD", 0.0, 1.0, 0.55)),
            (
                Decay,
                Param::new("decay", "DECAY", 30.0, 2500.0, 320.0)
                    .with("curve", "exp")
                    .with("unit", "ms"),
            ),
            (
                Wave,
                Param::new("wave", "WAVE", 0.0, 1.0, 0.0).with("options", strings(&["SAW", "SQR"])),
            ),
            (
                Slide,
                Param::new("slide", "SLIDE", 10.0, 600.0, 70.0)
                    .with("curve", "exp")
                    .with("unit", "ms"),
            ),
            (Accent, Param::new("accent", "ACCENT", 0.0, 1.0, 0.6)),
            (
                Tune,
                Param::new("tune", "TUNE", -12.0, 12.0, 0.0)
                    .with("step", 1)
                    .with("unit", "st"),
            ),
            (Gain, Param::new("drive", "DRIVE", 0.0, 1.0, 0.3)),
            (
                Poles,
                Param::new("poles", "SLOPE", 0.0, 1.0, 0.0)
                    .with("options", strings(&["24DB", "12DB"])),
            ),
            (Level, Param::new("level", "LEVEL", 0.0, 1.0, 0.7)),
        ]
    }

    fn description(params: Vec<Value>) -> Value {
        let pages = vec![
            page("FILTER", &["cutoff", "reso", "envmod", "decay"]),
            page("VOICE", &["wave", "slide", "accent", "tune"]),
            page("OUTPUT", &["drive", "poles", "level"]),
        ];
        let effects = vec![
            Param::new("slide", "SLD", 0.0, 1.0, 0.0)
                .with("options", strings(&["OFF", "ON"]))
                .take_description(),
            Param::new("accent", "ACC", 0.0, 1.0, 0.0).take_description(),
        ];
        map! {
            "type" => "hello", "transport" => "flow", "protocol" => "0.6.0",
            "params" => params, "pages" => pages, "noteFx" => effects, "encodings" => strings(&["f32"]),
            "color" => "#C8F03C", "surface" => map! { "w" => 320, "h" => 120 },
        }
    }

    fn new(rate: f64) -> Self {
        Self {
            voice: Voice::new(rate),
            surface: Surface::default(),
        }
    }

    fn param(&mut self, key: Control, value: f64) {
        self.voice.param(key, value);
    }

    fn panic(&mut self) {
        self.voice.panic();
    }

    fn note(&mut self, event: Note<'_>) {
        match event {
            Note::On(note, vel) => {
                self.voice.note_on(note, vel);
                self.surface.note();
            }
            Note::Off(note) => self.voice.note_off(note),
            Note::Effect(note, id, value) => self.voice.note_fx(note, id, value),
        }
    }

    fn sample(&mut self, _input: [f64; 2]) -> [f64; 2] {
        [self.voice.sample(); 2]
    }

    fn surface(&mut self, event: &Value, patch: &Patch<Control>) -> Option<Value> {
        self.surface.input(event, patch)
    }
}

export!(
    wubl_flow_device::Audio<Acid>,
    profile = "wubl.audio/1",
    name = "acid",
    role = "instrument",
    max_bytes = 65536
);
