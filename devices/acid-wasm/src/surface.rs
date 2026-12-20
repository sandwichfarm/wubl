//! Acid's log-frequency response and two-axis gesture. The shell sizes the
//! viewport and schedules changed parameters back on its sample clock.

use crate::controls::Patch;
use napplet_wasm::{inc, record, request_frame, Pixels, Value, ValueExt};

type Color = [u8; 4];

struct Palette {
    bg: Color,
    grid: Color,
    text: Color,
    trace: Color,
}

impl Default for Palette {
    fn default() -> Self {
        Self {
            bg: [11, 13, 8, 255],
            grid: [30, 36, 22, 255],
            text: [237, 237, 240, 255],
            trace: [200, 240, 60, 255],
        }
    }
}

fn hex(s: &str) -> Option<Color> {
    let code = s.strip_prefix('#')?;
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let rgb = u32::from_str_radix(code, 16).ok()?;
    Some([(rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8, 255])
}

fn mix(mut from: Color, to: Color, t: f64) -> Color {
    for i in 0..3 {
        from[i] = (from[i] as f64 + (to[i] as f64 - from[i] as f64) * t).round() as u8;
    }
    from
}

struct Drag {
    pointer: f64,
    x: f64,
    y: f64,
    cutoff: f64,
    resonance: f64,
}

#[derive(Default)]
pub struct Surface {
    palette: Palette,
    viewport: (f64, f64),
    pixels: Option<Pixels>,
    drag: Option<Drag>,
    pending: bool,
    new_note: bool,
    last_note: Option<f64>,
}

impl Surface {
    pub fn invalidate(&mut self) {
        if !self.pending {
            self.pending = request_frame().is_ok();
        }
    }

    pub fn resize(&mut self, dimensions: &Value) {
        let w = dimensions.number("width").unwrap_or(320.0).max(1.0);
        let h = dimensions.number("height").unwrap_or(120.0).max(1.0);
        self.viewport = (w, h);
        self.drag = None;
        // Limit transfers on large displays. Pointer coordinates always refer
        // to the full physical viewport, including when the raster is smaller.
        let scale = (w / 1280.0).max(h / 480.0).max(1.0);
        self.pixels = Some(Pixels::new(
            (w / scale).round().max(1.0) as u32,
            (h / scale).round().max(1.0) as u32,
        ));
        self.invalidate();
    }

    pub fn disconnect(&mut self) {
        self.drag = None;
        self.last_note = None;
        self.new_note = false;
        self.invalidate();
    }

    pub fn note(&mut self) {
        self.new_note = true;
        self.invalidate();
    }

    pub fn theme(&mut self, message: &Value) {
        let Some(colors) = message.get("theme").and_then(|t| t.get("colors")) else {
            return;
        };
        let color = |name| colors.text(name).and_then(hex);
        if let (Some(bg), Some(text), Some(trace)) =
            (color("background"), color("text"), color("primary"))
        {
            self.palette = Palette {
                bg,
                text,
                trace,
                grid: mix(bg, text, 0.1),
            };
            self.invalidate();
        }
    }

    pub fn input(&mut self, event: &Value, patch: &Patch, channel: Option<&str>) {
        let pointer = event.number("pointerId");
        match event.text("type") {
            Some("resize") => self.resize(event),
            Some("frame") => {
                self.pending = false;
                let now = event.number("time").unwrap_or(0.0);
                if self.new_note {
                    self.last_note = Some(now);
                    self.new_note = false;
                }
                let flash = self
                    .last_note
                    .map_or(0.0, |time| (1.0 - (now - time) / 250.0).clamp(0.0, 1.0));
                if let Some(pixels) = &mut self.pixels {
                    draw(
                        pixels,
                        patch,
                        &self.palette,
                        flash,
                        self.drag.is_some(),
                        channel.is_some(),
                    );
                    let _ = pixels.present();
                }
                if flash > 0.0 {
                    self.invalidate();
                }
            }
            Some("pointerdown") if channel.is_some() && self.drag.is_none() => {
                let (Some(pointer), Some(x), Some(y)) =
                    (pointer, event.number("x"), event.number("y"))
                else {
                    return;
                };
                self.drag = Some(Drag {
                    pointer,
                    x,
                    y,
                    cutoff: (patch.cutoff() / 40.0).ln() / 200.0_f64.ln(),
                    resonance: patch.resonance(),
                });
                self.invalidate();
            }
            Some("pointermove") => {
                let (Some(d), Some(id), Some(x), Some(y)) =
                    (&self.drag, channel, event.number("x"), event.number("y"))
                else {
                    return;
                };
                if pointer != Some(d.pointer) {
                    return;
                }
                let travel = (d.cutoff + (x - d.x) / self.viewport.0).clamp(0.0, 1.0);
                let cutoff = 40.0 * 200.0_f64.powf(travel);
                let reso = (d.resonance - (y - d.y) / self.viewport.1).clamp(0.0, 1.0);
                for (key, value) in [("cutoff", cutoff), ("reso", reso)] {
                    let _ = inc::channel::emit(
                        id,
                        record! {"type" => "param", "id" => key, "value" => value},
                    );
                }
            }
            Some(kind @ ("pointerup" | "pointercancel" | "blur"))
                if kind == "blur"
                    || self
                        .drag
                        .as_ref()
                        .is_some_and(|d| pointer == Some(d.pointer)) =>
            {
                self.drag = None;
                self.invalidate();
            }
            _ => {}
        }
    }
}

fn draw(
    pixels: &mut Pixels,
    patch: &Patch,
    palette: &Palette,
    flash: f64,
    dragging: bool,
    connected: bool,
) {
    let w = pixels.width as f64;
    let h = pixels.height as f64;
    let scale = (w / 320.0).min(h / 120.0).max(0.5);
    let Palette {
        bg,
        text,
        trace,
        grid,
    } = *palette;
    pixels.clear(bg);
    for i in 1..8 {
        pixels.rect(
            (w * i as f64 / 8.0) as i32,
            0,
            scale.round() as u32,
            pixels.height,
            grid,
        );
    }

    // Antialias both edges by measuring distance along the curve's local
    // normal. A vertical fade alone produces steps on steep filter slopes.
    let response = |x: f64| {
        let hz = 20.0 * 1000.0_f64.powf(x / w);
        let r = hz / patch.cutoff();
        let bump = 1.0 + patch.resonance() * 3.0 * (-r.log2().powi(2) * 12.0).exp();
        let magnitude = bump / (1.0 + r * r).powf(patch.poles() / 4.0);
        h * 0.35 - 20.0 * magnitude.max(1e-4).log10() * h / 70.0
    };
    let mut previous = response(-0.5);
    let mut y = response(0.5);
    let half = scale * (1.0 + 0.75 * flash);
    for x in 0..pixels.width as i32 {
        let next = response(x as f64 + 1.5);
        let slope = (next - previous) * 0.5;
        let normal = (1.0 + slope * slope).sqrt();
        let band = (half + 1.0) * normal;
        let bottom = (y + band).ceil().min(h) as i32;
        for row in (y - band).floor().max(0.0) as i32..bottom {
            let distance = (row as f64 + 0.5 - y).abs() / normal;
            let coverage = (0.5 + (half - distance) * 0.8).clamp(0.0, 1.0);
            if coverage > 0.0 {
                pixels.pixel(x, row, mix(bg, trace, coverage * (0.7 + 0.3 * flash)));
            }
        }
        previous = y;
        y = next;
    }

    let (cx, cy) = (w - 10.0 * scale, 10.0 * scale);
    let radius = 4.0 * scale;
    for row in (cy - radius - 1.0).floor() as i32..(cy + radius + 1.0).ceil() as i32 {
        for col in (cx - radius - 1.0).floor() as i32..(cx + radius + 1.0).ceil() as i32 {
            let dx = col as f64 + 0.5 - cx;
            let dy = row as f64 + 0.5 - cy;
            let coverage = (0.5 + (radius - (dx * dx + dy * dy).sqrt()) * 0.8).clamp(0.0, 1.0);
            pixels.pixel(col, row, mix(bg, trace, coverage * (0.25 + 0.75 * flash)));
        }
    }

    if dragging || !connected {
        let note = if connected {
            format!(
                "{} Hz  {}%",
                patch.cutoff().round() as u32,
                (patch.resonance() * 100.0).round() as u32
            )
        } else {
            "WAITING FOR WUBL".into()
        };
        let size = scale.round() as u32;
        if pixels.width >= (note.len() as u32 * 8 + 16) * size && pixels.height >= 24 * size {
            pixels.text(
                8 * size as i32,
                pixels.height as i32 - 16 * size as i32,
                &note,
                size,
                text,
            );
        }
    }
}
