//! An audition follows the sample clock independently of the song. A live
//! key or a scheduled attack on a pitch takes ownership from the preview.

use crate::notes::Sounding;
use crate::score::Track;
use crate::{Event, Id, Payload};
use std::{cell::Cell, rc::Rc};
use wubl_sample::{RoundRobin, keymap_zone};
use wubl_time::{MAX_BPM, MIN_BPM, TICKS_PER_BAR, TempoSegment, frame_at};

#[derive(Clone, Copy, Default)]
struct Status {
    start: Option<f64>,
    cancelled: bool,
}

#[derive(Clone)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub struct Audition {
    frames: f64,
    status: Rc<Cell<Status>>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
impl Audition {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen(getter))]
    pub fn frames(&self) -> f64 {
        self.frames
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen(getter))]
    pub fn start(&self) -> Option<f64> {
        self.status.get().start
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen(getter))]
    pub fn cancelled(&self) -> bool {
        self.status.get().cancelled
    }

    pub fn stop(&self) {
        self.status.set(Status {
            cancelled: true,
            ..self.status.get()
        });
    }
}

#[derive(Clone, Copy)]
struct Edge {
    frame: f64,
    on: bool,
    index: usize,
    tick: f64,
    pitch: u8,
    vel: f64,
}

pub(crate) struct Preview {
    device: Id,
    pub handle: Audition,
    edges: Vec<Edge>,
    cursor: usize,
    held: Vec<Edge>,
    rr: RoundRobin,
}

pub(crate) struct Request<'a> {
    pub notes: &'a [f64],
    pub length: f64,
    pub bpm: f64,
    pub rate: f64,
    pub block: f64,
}

impl Request<'_> {
    fn edges(&self) -> Result<(Vec<Edge>, f64), &'static str> {
        if self.length.fract() != 0.
            || !(1.0..=256. * TICKS_PER_BAR).contains(&self.length)
            || !(MIN_BPM..=MAX_BPM).contains(&self.bpm)
            || self.notes.len() > 4096 * 4
        {
            return Err("Clip is out of range");
        }
        let segment = TempoSegment {
            tick0: 0.,
            frame0: 0.,
            bpm: self.bpm,
        };
        let frame = |tick| frame_at(segment, tick, self.rate);
        let mut edges = Vec::with_capacity(self.notes.len() / 2);
        for (index, note) in self.notes.as_chunks::<4>().0.iter().enumerate() {
            if !playable(note, self.length) {
                continue;
            }
            let attack = Edge {
                frame: frame(note[0]),
                on: true,
                index,
                tick: note[0],
                pitch: note[2] as u8,
                vel: note[3],
            };
            edges.push(attack);
            edges.push(Edge {
                frame: frame((note[0] + note[1]).min(self.length)),
                on: false,
                ..attack
            });
        }
        if edges.is_empty() {
            return Err("This clip has no playable notes");
        }
        edges.sort_by(|a, b| a.frame.total_cmp(&b.frame).then(a.on.cmp(&b.on)));
        if edges
            .windows(257)
            .any(|w| w[256].frame - w[0].frame < self.block)
        {
            return Err("Too many notes at once to preview");
        }
        Ok((edges, frame(self.length)))
    }
}

fn playable(note: &[f64], length: f64) -> bool {
    note[0].fract() == 0.
        && (0.0..length).contains(&note[0])
        && note[1].fract() == 0.
        && (1.0..=9_007_199_254_740_991.).contains(&note[1])
        && note[2].fract() == 0.
        && (0.0..=127.0).contains(&note[2])
        && note[3] > 0.
        && note[3] <= 1.
}

impl Preview {
    pub fn start(
        device: Id,
        request: Request<'_>,
        previous: &mut Option<Self>,
    ) -> Result<Audition, &'static str> {
        let (edges, frames) = request.edges()?;
        let mut held = Vec::new();
        if let Some(old) = previous.take() {
            old.handle.stop();
            if old.device == device {
                held = old.held;
            }
        }
        let handle = Audition {
            frames,
            status: Rc::default(),
        };
        *previous = Some(Self {
            device,
            handle: handle.clone(),
            edges,
            cursor: 0,
            held,
            rr: RoundRobin::default(),
        });
        Ok(handle)
    }

    fn release(&mut self, from: f64, out: &mut Vec<Event>) {
        for edge in self.held.drain(..) {
            out.push(Event::new(from, Payload::Off(edge.pitch as f64)));
        }
    }

    fn occupied(&mut self, window: &Window<'_>, out: &mut Vec<Event>) -> [bool; 128] {
        let mut busy = [false; 128];
        for voice in window.busy {
            if let Some(key) = busy.get_mut(voice.pitch as usize) {
                *key = true;
            }
        }
        for i in 0..out.len() {
            let event = out[i];
            let (pitch, on) = match event.payload {
                Payload::On(pitch, _) | Payload::LiveOn(pitch, _) => (pitch, true),
                Payload::Off(pitch) | Payload::LiveOff(pitch) => (pitch, false),
                _ => continue,
            };
            if (on || event.t > window.from)
                && let Some(key) = busy.get_mut(pitch as usize)
            {
                *key = true;
            }
            if let Some(j) = self.held.iter().position(|e| e.pitch as f64 == pitch) {
                self.held.remove(j);
                if on {
                    out.push(Event::new(event.t, Payload::Off(pitch)));
                }
            }
        }
        busy
    }

    pub fn render(&mut self, window: Window<'_>, out: &mut Vec<Event>) -> bool {
        if window.track.info.instrument != Some(self.device) {
            self.handle.stop();
            return false;
        }
        if self.handle.cancelled() || self.handle.start().is_none() {
            self.release(window.from, out);
            if self.handle.cancelled() {
                return false;
            }
            self.handle.status.set(Status {
                start: Some(window.from),
                cancelled: false,
            });
        }
        let start = self.handle.start().unwrap_or(window.from);
        if self.held.is_empty() && start + self.edges[self.cursor].frame >= window.to {
            return true;
        }
        let busy = self.occupied(&window, out);
        while let Some(&edge) = self.edges.get(self.cursor) {
            let t = start + edge.frame;
            if t >= window.to {
                break;
            }
            self.cursor += 1;
            let pitch = edge.pitch as f64;
            let prior = self.held.iter().position(|e| e.pitch == edge.pitch);
            if !edge.on {
                if let Some(i) = prior
                    && self.held[i].index == edge.index
                {
                    self.held.remove(i);
                    out.push(Event::new(t.max(window.from), Payload::Off(pitch)));
                }
                continue;
            }
            if t < window.from || busy[edge.pitch as usize] || window.pressed.contains(&pitch) {
                continue;
            }
            if let Some(i) = prior {
                if self.held[i].tick == edge.tick {
                    continue;
                }
                out.push(Event::new(t, Payload::Off(pitch)));
                self.held[i] = edge;
            } else {
                self.held.push(edge);
            }
            if let Some(keymap) = &window.track.info.keymap
                && let Some(zone) = keymap_zone(keymap, pitch, edge.vel, &mut self.rr, window.rate)
            {
                out.push(Event::new(t, Payload::Zone(pitch, zone)));
            }
            out.push(Event::new(t, Payload::On(pitch, edge.vel)));
        }
        self.cursor < self.edges.len()
    }
}

pub(crate) struct Window<'a> {
    pub from: f64,
    pub to: f64,
    pub rate: f64,
    pub track: &'a Track,
    pub busy: &'a [Sounding],
    pub pressed: &'a [f64],
}
