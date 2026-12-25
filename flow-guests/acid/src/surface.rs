//! Draw on the host's UI clock. Gestures return parameter requests to the
//! scheduler. Only subsequent timed events can change the voice or patch.
use crate::Control;
use flow_guest::{Value, map};
use wubl_flow_device::Patch;

const W: f64 = 320.0;
const H: f64 = 120.0;

struct Drag {
    pointer: i64,
    x: f64,
    y: f64,
    cutoff: f64,
    resonance: f64,
}

#[derive(Default)]
pub struct Surface {
    drag: Option<Drag>,
    new_note: bool,
    last_note: Option<f64>,
}

fn log_cutoff(patch: &Patch<Control>) -> f64 {
    (patch.value(Control::Cutoff) / 40.0).ln() / 200.0_f64.ln()
}

fn cutoff(normalized: f64) -> Value {
    let value = 40.0 * 200.0_f64.powf(normalized.clamp(0.0, 1.0));
    map! { "id" => "cutoff", "value" => value }
}

fn resonance(normalized: f64) -> Value {
    map! { "id" => "reso", "value" => normalized.clamp(0.0, 1.0) }
}

fn key(event: &Value, patch: &Patch<Control>) -> Option<Value> {
    let fine = event.get("shift").and_then(Value::as_bool) == Some(true);
    let step = if fine { 0.001 } else { 0.01 };
    let param = match event.get("key")?.as_str()? {
        "ArrowLeft" => cutoff(log_cutoff(patch) - step),
        "ArrowRight" => cutoff(log_cutoff(patch) + step),
        "ArrowUp" => resonance(patch.value(Control::Reso) + step),
        "ArrowDown" => resonance(patch.value(Control::Reso) - step),
        _ => return None,
    };
    Some(map! { "type" => "surface", "params" => vec![param] })
}

impl Surface {
    pub fn note(&mut self) {
        self.new_note = true;
    }

    pub fn input(&mut self, event: &Value, patch: &Patch<Control>) -> Option<Value> {
        let number = |name| event.get(name).and_then(Value::as_f64);
        let pointer = event.get("pointerId").and_then(Value::as_i64);
        match event.get("type")?.as_str()? {
            "frame" => {
                let now = number("time")?;
                if self.new_note {
                    self.last_note = Some(now);
                    self.new_note = false;
                }
                let flash = self
                    .last_note
                    .map_or(0.0, |time| (1.0 - (now - time) / 250.0).clamp(0.0, 1.0));
                let draw = display(patch, flash, self.drag.is_some());
                Some(map! { "type" => "surface", "draw" => draw })
            }
            "pointerdown" if self.drag.is_none() => {
                self.drag = Some(Drag {
                    pointer: pointer?,
                    x: number("x")?,
                    y: number("y")?,
                    cutoff: log_cutoff(patch),
                    resonance: patch.value(Control::Reso),
                });
                None
            }
            "pointermove" => {
                let drag = self.drag.as_ref().filter(|d| Some(d.pointer) == pointer)?;
                let x = drag.cutoff + (number("x")? - drag.x) / W;
                let y = drag.resonance - (number("y")? - drag.y) / H;
                Some(map! { "type" => "surface", "params" => vec![cutoff(x), resonance(y)] })
            }
            "pointerup" | "pointercancel" => {
                if self
                    .drag
                    .as_ref()
                    .is_some_and(|d| Some(d.pointer) == pointer)
                {
                    self.drag = None;
                }
                None
            }
            "keydown" => key(event, patch),
            _ => None,
        }
    }
}

fn color(alpha: f64) -> String {
    format!("#C8F03C{:02X}", (alpha * 255.0).round() as u8)
}

fn display(patch: &Patch<Control>, flash: f64, dragging: bool) -> Vec<Value> {
    let mut draw = Vec::with_capacity(11);
    draw.push(
        map! { "op" => "rect", "x" => 0, "y" => 0, "w" => W, "h" => H, "color" => "#0B0D08" },
    );
    for i in 1..8 {
        draw.push(map! { "op" => "rect", "x" => i * 40, "y" => 0, "w" => 1, "h" => H, "color" => "#1E2416" });
    }
    let fc = patch.value(Control::Cutoff);
    let q = patch.value(Control::Reso);
    let poles = if patch.value(Control::Poles).round() == 1.0 {
        2.0
    } else {
        4.0
    };
    let mut points = Vec::<Value>::with_capacity(322);
    for x in (0..=320).step_by(2) {
        let r = 20.0 * 1000.0_f64.powf(f64::from(x) / W) / fc;
        let bump = 1.0 + q * 3.0 * (-r.log2().powi(2) * 12.0).exp();
        let magnitude = bump / (1.0 + r * r).powf(poles / 4.0);
        let y = H * 0.35 - 20.0 * magnitude.max(1e-4).log10() * H / 70.0;
        points.extend([Value::from(x), Value::from(y)]);
    }
    draw.push(map! {
        "op" => "path", "points" => points, "width" => 2.0 + flash * 1.5,
        "color" => color(0.7 + 0.3 * flash),
    });
    draw.push(map! {
        "op" => "circle", "x" => 310, "y" => 10, "r" => 4, "color" => color(0.25 + 0.75 * flash),
    });
    if dragging {
        let label = format!("{} Hz  {}%", fc.round() as u32, (100.0 * q).round() as u32);
        draw.push(map! {
            "op" => "text", "x" => 8, "y" => 108, "text" => label, "size" => 12, "color" => "#EDEDF0",
        });
    }
    draw
}
