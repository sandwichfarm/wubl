use wubl_flow_device::{Module, Page, Panel, Param, register};

struct Gain(f64);

impl Module for Gain {
    const EFFECT: bool = true;

    type Control = ();

    fn params() -> Vec<((), Param)> {
        vec![((), Param::new("gain", "Gain", 0.0, 2.0, 1.0).step(0.01))]
    }

    fn panel() -> Panel {
        Panel {
            pages: &[Page("Main", &["gain"])],
            ..Panel::default()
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

register!(effect Gain, "Gain");
