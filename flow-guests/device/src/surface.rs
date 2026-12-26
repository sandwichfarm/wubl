//! Host-clocked drawing and requests for scheduled control changes.
//! The editor owns the frames and the parameter timeline.
use flow_guest::{Value, map};

pub enum Gesture<'a> {
    Frame(f64),
    Down { id: i64, x: f64, y: f64 },
    Move { id: i64, x: f64, y: f64 },
    End(i64),
    Key { key: &'a str, shift: bool },
}

impl<'a> Gesture<'a> {
    pub(crate) fn read(event: &'a Value) -> Option<Self> {
        let number = |name| event.get(name)?.as_f64();
        let pointer = || event.get("pointerId")?.as_i64();
        match event.get("type")?.as_str()? {
            "frame" => Some(Self::Frame(number("time")?)),
            "pointerdown" => Some(Self::Down {
                id: pointer()?,
                x: number("x")?,
                y: number("y")?,
            }),
            "pointermove" => Some(Self::Move {
                id: pointer()?,
                x: number("x")?,
                y: number("y")?,
            }),
            "pointerup" | "pointercancel" => Some(Self::End(pointer()?)),
            "keydown" => Some(Self::Key {
                key: event.get("key")?.as_str()?,
                shift: event.get("shift").and_then(Value::as_bool) == Some(true),
            }),
            _ => None,
        }
    }
}

pub struct SurfaceReply(pub(crate) Value);

impl SurfaceReply {
    pub fn edits<const N: usize>(changes: [(&str, f64); N]) -> Self {
        let params: Vec<_> = changes
            .into_iter()
            .map(|(id, value)| map! { "id" => id, "value" => value })
            .collect();
        Self(map! { "type" => "surface", "params" => params })
    }
}

/// A bounded surface update is emitted only in response to a UI event.
pub struct Drawing(Vec<Value>);

impl Drawing {
    pub fn with_capacity(size: usize) -> Self {
        Self(Vec::with_capacity(size))
    }

    pub fn rect(&mut self, [x, y, w, h]: [f64; 4], color: &str) {
        self.0.push(map! {
            "op" => "rect", "x" => x, "y" => y, "w" => w, "h" => h, "color" => color,
        });
    }

    pub fn path(&mut self, points: impl Iterator<Item = [f64; 2]>, width: f64, color: String) {
        let samples: Vec<_> = points.flat_map(|pair| pair.map(Value::from)).collect();
        self.0.push(map! {
            "op" => "path", "points" => samples, "width" => width, "color" => color,
        });
    }

    pub fn circle(&mut self, [x, y]: [f64; 2], radius: f64, color: String) {
        self.0.push(map! {
            "op" => "circle", "x" => x, "y" => y, "r" => radius, "color" => color,
        });
    }

    pub fn text(&mut self, [x, y]: [f64; 2], label: String, size: u32, color: &str) {
        self.0.push(map! {
            "op" => "text", "x" => x, "y" => y, "text" => label, "size" => size, "color" => color,
        });
    }

    pub fn finish(self) -> SurfaceReply {
        SurfaceReply(map! { "type" => "surface", "draw" => self.0 })
    }
}
