use flow_guest::{Value, export, map};
use wubl_flow_device::{Audio, Module, Param, page, strings};

struct Gain(f64);

impl Module for Gain {
    const EFFECT: bool = true;

    type Control = ();

    fn params() -> Vec<((), Param)> {
        vec![(
            (),
            Param::new("gain", "Gain", 0.0, 2.0, 1.0).with("step", 0.01),
        )]
    }

    fn description(params: Vec<Value>) -> Value {
        map! {
            "type" => "hello", "transport" => "flow", "protocol" => "0.6.0",
            "params" => params, "pages" => vec![page("Main", &["gain"])],
            "encodings" => strings(&["f32"]),
        }
    }

    fn new(_: f64) -> Self {
        Self(1.0)
    }

    fn param(&mut self, _: (), gain: f64) {
        self.0 = gain;
    }

    fn panic(&mut self) {}

    fn sample(&mut self, input: [f64; 2]) -> [f64; 2] {
        input.map(|v| (v * self.0).clamp(-4.0, 4.0))
    }
}

export!(
    Audio<Gain>,
    profile = "wubl.audio/1",
    name = "Gain",
    role = "effect",
    max_bytes = 65536
);
