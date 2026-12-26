//! Draw on the host's UI clock. Gestures return parameter requests to the
//! scheduler. Only subsequent timed events can change the voice or patch.
use crate::Control;
use wubl_flow_device::{Drawing, Gesture, Patch, SurfaceReply};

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

fn cutoff(normalized: f64) -> (&'static str, f64) {
    ("cutoff", 40.0 * 200.0_f64.powf(normalized.clamp(0.0, 1.0)))
}

fn resonance(normalized: f64) -> (&'static str, f64) {
    ("reso", normalized.clamp(0.0, 1.0))
}

fn keyboard(key: &str, shift: bool, patch: &Patch<Control>) -> Option<SurfaceReply> {
    let step = if shift { 0.001 } else { 0.01 };
    let param = match key {
        "ArrowLeft" => cutoff(log_cutoff(patch) - step),
        "ArrowRight" => cutoff(log_cutoff(patch) + step),
        "ArrowUp" => resonance(patch.value(Control::Reso) + step),
        "ArrowDown" => resonance(patch.value(Control::Reso) - step),
        _ => return None,
    };
    Some(SurfaceReply::edits([param]))
}

impl Surface {
    pub fn note(&mut self) {
        self.new_note = true;
    }

    pub fn input(&mut self, event: Gesture<'_>, patch: &Patch<Control>) -> Option<SurfaceReply> {
        match event {
            Gesture::Frame(now) => {
                if self.new_note {
                    self.last_note = Some(now);
                    self.new_note = false;
                }
                let flash = self
                    .last_note
                    .map_or(0.0, |time| (1.0 - (now - time) / 250.0).clamp(0.0, 1.0));
                Some(display(patch, flash, self.drag.is_some()))
            }
            Gesture::Down { id, x, y } => {
                self.drag.get_or_insert_with(|| Drag {
                    pointer: id,
                    x,
                    y,
                    cutoff: log_cutoff(patch),
                    resonance: patch.value(Control::Reso),
                });
                None
            }
            Gesture::Move { id, x, y } => {
                let drag = self.drag.as_ref().filter(|d| d.pointer == id)?;
                let x = drag.cutoff + (x - drag.x) / W;
                let y = drag.resonance - (y - drag.y) / H;
                Some(SurfaceReply::edits([cutoff(x), resonance(y)]))
            }
            Gesture::End(id) => {
                if self.drag.as_ref().is_some_and(|d| d.pointer == id) {
                    self.drag = None;
                }
                None
            }
            Gesture::Key { key, shift } => keyboard(key, shift, patch),
        }
    }
}

fn color(alpha: f64) -> String {
    format!("#C8F03C{:02X}", (alpha * 255.0).round() as u8)
}

fn display(patch: &Patch<Control>, flash: f64, dragging: bool) -> SurfaceReply {
    let mut draw = Drawing::with_capacity(11);
    draw.rect([0.0, 0.0, W, H], "#0B0D08");
    for i in 1..8 {
        draw.rect([f64::from(i * 40), 0.0, 1.0, H], "#1E2416");
    }
    let fc = patch.value(Control::Cutoff);
    let q = patch.value(Control::Reso);
    let poles = if patch.value(Control::Poles).round() == 1.0 {
        2.0
    } else {
        4.0
    };
    let points = (0..=320).step_by(2).map(|x| {
        let r = 20.0 * 1000.0_f64.powf(f64::from(x) / W) / fc;
        let bump = 1.0 + q * 3.0 * (-r.log2().powi(2) * 12.0).exp();
        let magnitude = bump / (1.0 + r * r).powf(poles / 4.0);
        let y = H * 0.35 - 20.0 * magnitude.max(1e-4).log10() * H / 70.0;
        [f64::from(x), y]
    });
    draw.path(points, 2.0 + flash * 1.5, color(0.7 + 0.3 * flash));
    draw.circle([310.0, 10.0], 4.0, color(0.25 + 0.75 * flash));
    if dragging {
        let label = format!("{} Hz  {}%", fc.round() as u32, (100.0 * q).round() as u32);
        draw.text([8.0, 108.0], label, 12, "#EDEDF0");
    }
    draw.finish()
}
