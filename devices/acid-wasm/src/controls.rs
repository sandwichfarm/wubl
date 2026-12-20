//! Wubl 0.6 control metadata, patch state and validation. The parity test
//! compares this declaration against the original Acid device definition.
use napplet_wasm::{record, Value, ValueExt};

use crate::voice::Voice;

// Id, label, lower bound, upper bound and default, in encoder order.
const PARAMS: [(&str, &str, f64, f64, f64); 11] = [
    ("cutoff", "CUTOFF", 40.0, 8000.0, 420.0),
    ("reso", "RESO", 0.0, 1.0, 0.7),
    ("envmod", "ENV MOD", 0.0, 1.0, 0.55),
    ("decay", "DECAY", 30.0, 2500.0, 320.0),
    ("wave", "WAVE", 0.0, 1.0, 0.0),
    ("slide", "SLIDE", 10.0, 600.0, 70.0),
    ("accent", "ACCENT", 0.0, 1.0, 0.6),
    ("tune", "TUNE", -12.0, 12.0, 0.0),
    ("drive", "DRIVE", 0.0, 1.0, 0.3),
    ("poles", "SLOPE", 0.0, 1.0, 0.0),
    ("level", "LEVEL", 0.0, 1.0, 0.7),
];

fn strings(items: &[&str]) -> Value {
    Value::Array(items.iter().copied().map(Value::from).collect())
}

pub fn hello() -> Value {
    let params = PARAMS.map(|(id, name, min, max, default)| {
        let mut p = record! { "id" => id, "name" => name, "min" => min, "max" => max, "default" => default };
        let fields = p.as_map_mut().unwrap();
        match id {
            "cutoff" | "decay" | "slide" => {
                let unit = if id == "cutoff" { "Hz" } else { "ms" };
                fields.push(("unit".into(), unit.into()));
                fields.push(("curve".into(), "exp".into()));
            }
            "wave" => fields.push(("options".into(), strings(&["SAW", "SQR"]))),
            "poles" => fields.push(("options".into(), strings(&["24DB", "12DB"]))),
            "tune" => {
                fields.push(("step".into(), 1.into()));
                fields.push(("unit".into(), "st".into()));
            }
            _ => {}
        }
        p
    });
    let pages = Value::Array(vec![
        record! {"name" => "FILTER", "params" => strings(&["cutoff", "reso", "envmod", "decay"])},
        record! {"name" => "VOICE", "params" => strings(&["wave", "slide", "accent", "tune"])},
        record! {"name" => "OUTPUT", "params" => strings(&["drive", "poles", "level"])},
    ]);
    let note_fx = Value::Array(vec![
        record! {"id" => "slide", "name" => "SLD", "min" => 0, "max" => 1,
        "default" => 0, "options" => strings(&["OFF", "ON"])},
        record! {"id" => "accent", "name" => "ACC", "min" => 0, "max" => 1, "default" => 0},
    ]);

    record! {
        "type" => "hello", "protocol" => "0.6.0", "name" => "acid wasm", "role" => "instrument",
        "params" => Value::Array(params.into()), "pages" => pages, "noteFx" => note_fx,
        "color" => "#C8F03C", "surface" => record! {"w" => 320, "h" => 120},
        "encodings" => strings(&["f32", "i16b64"])
    }
}

pub struct Patch([f64; PARAMS.len()]);

impl Default for Patch {
    fn default() -> Self {
        Self(PARAMS.map(|p| p.4))
    }
}

impl Patch {
    pub fn apply(&self, voice: &mut Voice) {
        for ((id, ..), value) in PARAMS.into_iter().zip(self.0) {
            voice.param(id, value);
        }
    }

    pub fn state(&self) -> Value {
        let params = Value::Map(
            PARAMS
                .iter()
                .zip(self.0)
                .map(|(&(id, ..), value)| (id.into(), value.into()))
                .collect(),
        );
        record! {"params" => params, "device" => Value::Null}
    }

    pub fn restore(&mut self, state: &Value) {
        if let Some(params) = state.get("params") {
            for ((id, _, min, max, _), value) in PARAMS.into_iter().zip(&mut self.0) {
                if let Some(v) = params.number(id).filter(|v| v.is_finite()) {
                    *value = v.clamp(min, max);
                }
            }
        }
    }

    pub fn change(&mut self, voice: &mut Voice, id: &str, value: f64) {
        if let Some(i) = PARAMS.iter().position(|p| p.0 == id) {
            let (_, _, min, max, _) = PARAMS[i];
            self.0[i] = value.clamp(min, max);
            voice.param(id, self.0[i]);
        }
    }

    pub fn cutoff(&self) -> f64 {
        self.0[0]
    }
    pub fn resonance(&self) -> f64 {
        self.0[1]
    }
    pub fn poles(&self) -> f64 {
        if self.0[9] == 1.0 {
            2.0
        } else {
            4.0
        }
    }
}
