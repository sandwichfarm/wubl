//! Stereo port of the Wubl Saturate effect. The two channels have independent
//! oversampling, DC-blocking, tone and dry alignment histories.
mod drive;
mod filter;

use drive::Drive;
use filter::{Kernel, LATENCY, Oversampler};
use flow_guest::{Value, export, map};
use wubl_flow_device::{Module, Param, page, strings};

const DELAY: usize = LATENCY + 1;

struct Channel {
    oversampler: Oversampler,
    dc: [f64; 2],
    tone: [f64; 2],
    dry: [f64; DELAY],
    write: usize,
    allpass: [f64; 2],
}

impl Channel {
    fn new() -> Self {
        Self {
            oversampler: Oversampler::new(),
            dc: [0.0; 2],
            tone: [0.0; 2],
            dry: [0.0; DELAY],
            write: 0,
            allpass: [0.0; 2],
        }
    }

    fn sample(&mut self, input: f64, drive: &Drive, kernel: &Kernel, thiran: f64) -> f64 {
        let saturated = self
            .oversampler
            .process(kernel, drive.input(input), |x| drive.shape(x));
        let blocked = saturated - self.dc[0] + drive.dc * self.dc[1];
        self.dc = [saturated, blocked];
        let wet = drive.shelf.process(blocked, &mut self.tone);

        self.dry[self.write] = input;
        self.write = (self.write + 1) % DELAY;
        let dry = self.dry[self.write];
        let early = self.dry[(self.write + 1) % DELAY];
        let aligned = thiran * early + self.allpass[0] - thiran * self.allpass[1];
        self.allpass = [early, aligned];
        drive.output(dry, aligned, wet)
    }
}

pub struct Saturate {
    drive: Drive,
    channels: [Channel; 2],
    kernel: Kernel,
    thiran: f64,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Control {
    Type,
    Gain,
    Tone,
    Out,
    Mix,
}

impl Module for Saturate {
    const EFFECT: bool = true;
    const OFFLINE_SPANS: bool = true;

    type Control = Control;

    fn params() -> Vec<(Control, Param)> {
        use Control::*;
        vec![
            (
                Type,
                Param::new("type", "TYPE", 0.0, 2.0, 0.0)
                    .with("step", 1)
                    .with("options", strings(&["TAPE", "CONSOLE", "TUBE"])),
            ),
            (
                Gain,
                Param::new("drive", "DRIVE", 0.0, 12.0, 6.0)
                    .with("unit", "dB")
                    .with("step", 0.1),
            ),
            (
                Tone,
                Param::new("tone", "TONE", -100.0, 100.0, 0.0).with("unit", "%"),
            ),
            (
                Out,
                Param::new("out", "OUT", -24.0, 12.0, 0.0)
                    .with("unit", "dB")
                    .with("step", 0.1),
            ),
            (
                Mix,
                Param::new("mix", "MIX", 0.0, 100.0, 100.0).with("unit", "%"),
            ),
        ]
    }

    fn description(params: Vec<Value>) -> Value {
        let pages = vec![
            page("SATURATE", &["type", "drive", "tone", "mix"]),
            page("OUT", &["out"]),
        ];
        map! {
            "type" => "hello", "transport" => "flow", "protocol" => "0.6.0",
            "params" => params, "pages" => pages, "encodings" => strings(&["f32"]),
            "color" => "#FFC21A", "latency" => LATENCY as u32, "offlineSpans" => true,
        }
    }

    fn new(rate: f64) -> Self {
        let kernel = Kernel::new();
        let fraction = kernel.group_delay() - (LATENCY - 1) as f64;
        Self {
            drive: Drive::new(rate),
            channels: [Channel::new(), Channel::new()],
            kernel,
            thiran: (1.0 - fraction) / (1.0 + fraction),
        }
    }

    fn param(&mut self, key: Control, value: f64) {
        self.drive.param(key, value);
    }

    fn panic(&mut self) {
        self.channels = [Channel::new(), Channel::new()];
    }

    fn sample(&mut self, input: [f64; 2]) -> [f64; 2] {
        self.drive.advance();
        std::array::from_fn(|i| {
            self.channels[i].sample(input[i], &self.drive, &self.kernel, self.thiran)
        })
    }
}

export!(
    wubl_flow_device::Audio<Saturate>,
    profile = "wubl.audio/1",
    name = "fx-saturate",
    role = "effect",
    max_bytes = 65536
);
