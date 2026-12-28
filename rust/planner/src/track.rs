use crate::notes::Held;
use crate::preview::{Preview, Window};
use crate::score::Track;
use crate::torus::World;
use crate::{Event, Payload};
use wubl_sample::RoundRobin;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Take {
    pub track: usize,
    pub slot: usize,
    pub start: f64,
    pub length: f64,
    pub offset: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mark {
    pub tick: f64,
    pub row: usize,
}

#[derive(Clone, Copy)]
pub(crate) struct Playing {
    pub slot: usize,
    pub start: f64,
}

#[derive(Clone, Copy)]
pub(crate) struct Pending {
    pub slot: Option<usize>,
    pub at: f64,
    pub timeline: bool,
    pub fractional: bool,
}

impl Pending {
    // Editing the grid after a launch is queued must not change its
    // automation ownership, even if it happens to land on a whole tick.
    pub fn new(slot: Option<usize>, at: f64, timeline: bool, quantum: f64) -> Self {
        Self {
            slot,
            at,
            timeline,
            fractional: quantum.fract() != 0. || at.fract() != 0.,
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Open {
    pub slot: usize,
    pub start: f64,
    pub song: f64,
}

struct Change {
    frame: f64,
    slot: Option<usize>,
    start: f64,
    timeline: bool,
}

#[derive(Debug, PartialEq)]
pub struct Heard {
    pub slot: Option<usize>,
    pub start: f64,
    pub queued: Option<Option<usize>>,
    pub timeline: bool,
    pub back: bool,
}

impl Default for Heard {
    fn default() -> Self {
        Self {
            slot: None,
            start: 0.,
            queued: None,
            timeline: true,
            back: false,
        }
    }
}

pub(crate) struct TrackState {
    pub playing: Option<Playing>,
    pub queued: Option<Pending>,
    pub timeline: bool,
    pub torus: Option<World>,
    pub since: f64,
    /// Only the current source has already played these attacks. When
    /// the song clock moves back, keep cuts and transitions on the clock.
    pub notes_from: f64,
    pub held: Held,
    pub checked_lane: Option<(usize, u64)>,
    pub rr: RoundRobin,
    pub live: Vec<Event>,
    pub preview: Option<Preview>,
    pub pressed: Vec<f64>,
    pub take: Option<Open>,
    history: Vec<Change>,
    attacks: Vec<f64>,
}

impl Default for TrackState {
    fn default() -> Self {
        Self {
            playing: None,
            queued: None,
            timeline: true,
            torus: None,
            since: 0.,
            notes_from: 0.,
            held: Held::default(),
            checked_lane: None,
            rr: RoundRobin::default(),
            live: Vec::new(),
            preview: None,
            pressed: Vec::new(),
            take: None,
            history: Vec::new(),
            attacks: Vec::new(),
        }
    }
}

impl TrackState {
    pub fn has_ids(&self) -> bool {
        !self.live.is_empty()
            || !self.held.sounding.is_empty()
            || self.torus.is_some()
            || self.preview.is_some()
    }

    pub fn record(&mut self, frame: f64, slot: Option<usize>, start: f64) {
        if self.history.len() >= 16 {
            self.history.remove(0);
        }
        self.history.push(Change {
            frame,
            slot,
            start,
            timeline: self.timeline,
        });
    }

    pub fn heard(&self, frame: f64) -> Heard {
        let active = self.history.iter().rev().find(|h| h.frame <= frame);
        let pending = self.history.iter().find(|h| h.frame > frame);
        let timeline = active.map_or(pending.is_some() || self.timeline, |h| h.timeline);
        let (queued, back) = match (self.queued, pending) {
            (Some(q), _) => ((!q.timeline).then_some(q.slot), q.timeline),
            (None, Some(p)) => ((!p.timeline).then_some(p.slot), p.timeline && !timeline),
            _ => (None, false),
        };
        Heard {
            slot: active.and_then(|h| h.slot),
            start: active.map_or(0., |h| h.start),
            queued,
            timeline,
            back,
        }
    }

    pub fn remap(&mut self, row: impl Fn(usize) -> Option<usize>) {
        self.playing = self.playing.and_then(|p| {
            Some(Playing {
                slot: row(p.slot)?,
                ..p
            })
        });
        if let Some(q) = self.queued
            && let Some(slot) = q.slot
        {
            self.queued = row(slot).map(|s| Pending { slot: Some(s), ..q });
        }
        self.take = self.take.and_then(|t| {
            Some(Open {
                slot: row(t.slot)?,
                ..t
            })
        });
        for h in &mut self.history {
            if let Some(slot) = h.slot
                && let Some(index) = row(slot)
            {
                h.slot = Some(index);
            }
        }
    }

    pub fn take_at(&self, track: usize, now: f64) -> Option<Take> {
        let t = self.take.filter(|t| now > t.start)?;
        Some(Take {
            track,
            slot: t.slot,
            start: t.song,
            length: now - t.start,
            offset: 0.,
        })
    }

    pub fn close(&mut self, track: usize, now: f64, takes: &mut Vec<Take>) {
        if let Some(take) = self.take_at(track, now) {
            takes.push(take);
        }
        self.take = None;
    }

    /// Keep a full tap audible for at least one sample, deferring its
    /// release to the next block if necessary.
    fn flush_live(&mut self, from: f64, to: f64, out: &mut Vec<Event>) {
        let mut t = from;
        let mut consumed = 0;
        let attacks = &mut self.attacks;
        attacks.clear();
        for event in &self.live {
            match event.payload {
                Payload::On(pitch, _) | Payload::LiveOn(pitch, _) => {
                    attacks.push(pitch);
                    if !self.pressed.contains(&pitch) {
                        self.pressed.push(pitch);
                    }
                }
                Payload::Off(pitch) | Payload::LiveOff(pitch) => {
                    if attacks.contains(&pitch) {
                        t += 1.;
                        if t >= to {
                            break;
                        }
                        attacks.clear();
                    }
                    self.pressed.retain(|p| *p != pitch);
                }
                _ => {}
            }
            out.push(Event::new(t, event.payload));
            consumed += 1;
        }
        self.live.drain(..consumed);
    }

    pub fn finish(&mut self, track: &Track, clock: &crate::clock::Clock, out: &mut Vec<Event>) {
        let from = clock.frontier;
        let to = from + clock.frames;
        if !self.live.is_empty() {
            self.flush_live(from, to, out);
        }
        if let Some(preview) = &mut self.preview {
            let window = Window {
                from,
                to,
                rate: clock.rate,
                track,
                pressed: &self.pressed,
                busy: &self.held.sounding,
            };
            if !preview.render(window, out) {
                self.preview = None;
            }
        }
        Event::sort(out);
    }
}
