//! A wubl instrument is an INC peer. Only the payload of its channel messages
//! knows about the device protocol, sample times or audio data.

mod controls;
mod surface;
mod voice;

use base64::{engine::general_purpose::STANDARD, Engine};
use napplet_wasm::{f32_array, has, inc, record, theme, ui, Napplet, Value, ValueExt};

use controls::{hello, Patch};
use surface::Surface;
use voice::Voice;

struct Channel {
    id: String,
    peer: String,
}

#[derive(Default)]
struct Acid {
    channel: Option<Channel>,
    awaiting_theme: bool,
    patch: Patch,
    voice: Option<Voice>,
    i16: bool,
    scratch: Vec<f32>,
    surface: Surface,
}

napplet_wasm::export!(Acid);

impl Napplet for Acid {
    fn init(&mut self, boot: Value) {
        self.surface.resize(&boot);
        let _ = ui(&record! {
            "label" => "Filter response. Drag horizontally for cutoff and vertically for resonance.",
            "cursor" => "crosshair"
        });
        self.awaiting_theme = has("theme") && theme::get("palette").is_ok();
    }

    fn message(&mut self, message: Value) {
        let id = message.text("channelId");
        match message.text("type") {
            Some("inc.channel.opened") => {
                let (Some(id), Some(peer)) = (id, message.text("peer")) else {
                    return;
                };
                if let Some(active) = &self.channel {
                    if id != active.id {
                        let _ = inc::channel::close(id);
                    }
                    return;
                }
                self.channel = Some(Channel {
                    id: id.into(),
                    peer: peer.into(),
                });
                self.surface.invalidate();
                inc::channel::emit(id, hello()).expect("could not send hello");
            }
            Some("inc.channel.event") => {
                let (Some(active), Some(id)) = (&self.channel, id) else {
                    return;
                };
                if id != active.id || message.text("sender") != Some(&active.peer) {
                    return;
                }
                if let Some(payload) = message.get("payload") {
                    if let Some(reply) = self.handle(payload) {
                        // A missing block would silently stall this track. A binding
                        // failure ends this endpoint so the shell can retire it.
                        inc::channel::emit(id, reply).expect("could not send device reply");
                    }
                }
            }
            Some("inc.channel.closed") => {
                if self
                    .channel
                    .as_ref()
                    .is_some_and(|active| id == Some(&active.id))
                {
                    self.channel = None;
                    self.voice = None;
                    self.patch = Patch::default();
                    self.surface.disconnect();
                }
            }
            Some("theme.get.result")
                if self.awaiting_theme && message.text("id") == Some("palette") =>
            {
                self.awaiting_theme = false;
                if message.get("error").is_none() {
                    self.surface.theme(&message);
                }
            }
            Some("theme.changed") => {
                // A late query result must not repaint over a newer push.
                self.awaiting_theme = false;
                self.surface.theme(&message);
            }
            _ => {}
        }
    }

    fn input(&mut self, event: Value) {
        let id = self.channel.as_ref().map(|ch| ch.id.as_str());
        self.surface.input(&event, &self.patch, id);
    }
}

impl Acid {
    fn handle(&mut self, payload: &Value) -> Option<Value> {
        match payload.text("type")? {
            "configure" => {
                let sr = payload.number("sampleRate")?;
                if !(8000.0..=768000.0).contains(&sr) || payload.number("channels") != Some(2.0) {
                    return Some(
                        record! {"type" => "fault", "message" => "Expected stereo audio at a valid sample rate"},
                    );
                }
                self.i16 = match payload.text("encoding") {
                    Some("f32") => false,
                    Some("i16b64") => true,
                    _ => {
                        return Some(
                            record! {"type" => "fault", "message" => "Unsupported PCM encoding"},
                        )
                    }
                };
                let mut voice = Voice::new(sr);
                self.patch.apply(&mut voice);
                self.voice = Some(voice);
                Some(record! {"type" => "ready"})
            }
            "state.get" => Some(record! {
                "type" => "state", "id" => payload.text("id")?, "state" => self.patch.state()
            }),
            "state.set" => {
                self.patch.restore(payload.get("state")?);
                if let Some(voice) = &mut self.voice {
                    self.patch.apply(voice);
                }
                self.surface.invalidate();
                None
            }
            "render" => self.render(payload),
            _ => None,
        }
    }

    fn render(&mut self, payload: &Value) -> Option<Value> {
        let voice = self.voice.as_mut()?;
        let t0 = frame(payload, "t0")?;
        let frames = frame(payload, "frames").filter(|n| (1..=8192).contains(n))?;
        let samples = 2 * frames as usize;
        self.scratch.clear();
        self.scratch.resize(samples, 0.0);

        // Split the block at sample-accurate event times. Preserve order when
        // parameter locks, note FX and note-on share the same frame.
        let mut cursor = 0;
        if let Some(events) = payload.get("events").and_then(Value::as_array) {
            for event in events {
                let Some(t) = frame(event, "t") else { continue };
                let offset = 2 * (t - t0).clamp(0, frames) as usize;
                if offset > cursor {
                    voice.render(&mut self.scratch[cursor..offset]);
                    cursor = offset;
                }
                let note = frame(event, "note")
                    .filter(|n| (0..=127).contains(n))
                    .map(|n| n as u8);
                let value = event.number("value").filter(|v| v.is_finite());
                match event.text("kind") {
                    Some("panic") => voice.panic(),
                    Some("on") => {
                        if let (Some(note), Some(vel)) = (note, event.number("vel")) {
                            voice.note_on(note, vel);
                            self.surface.note();
                        }
                    }
                    Some("off") => {
                        if let Some(note) = note {
                            voice.note_off(note);
                        }
                    }
                    Some("fx") => {
                        if let (Some(note), Some(id @ ("slide" | "accent")), Some(value)) =
                            (note, event.text("id"), value)
                        {
                            voice.note_fx(note, id, value);
                        }
                    }
                    Some("param") => {
                        if let (Some(id), Some(value)) = (event.text("id"), value) {
                            self.patch.change(voice, id, value);
                            if matches!(id, "cutoff" | "reso" | "poles") {
                                self.surface.invalidate();
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        voice.render(&mut self.scratch[cursor..]);
        let pcm = if self.i16 {
            i16_base64(&self.scratch)
        } else {
            f32_array(&self.scratch)
        };
        Some(record! {"type" => "block", "t0" => t0, "frames" => frames, "pcm" => pcm})
    }
}

fn frame(value: &Value, key: &str) -> Option<i64> {
    let n = value.number(key)?;
    (n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0).then_some(n as i64)
}

fn i16_base64(pcm: &[f32]) -> Value {
    let bytes: Vec<u8> = pcm
        .iter()
        .flat_map(|&sample| {
            // Match JavaScript Math.round, including ties towards positive infinity.
            let s = if sample <= -1.0 {
                i16::MIN
            } else {
                (sample as f64 * 32767.0 + 0.5).floor() as i16
            };
            s.to_le_bytes()
        })
        .collect();
    Value::Text(STANDARD.encode(bytes))
}
