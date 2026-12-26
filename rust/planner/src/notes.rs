//! Sounding notes retain their own release tick, even after an edit.
//! Retaking a parameter lock never restores its base between retriggers.

use crate::automation::{Automation, Target};
use crate::score::{Clip, Note, Track};
use crate::torus::Timing;
use crate::track::TrackState;
use crate::{Base, Event, Id, Payload};
use wubl_sample::{keymap_zone, zone_for};
use wubl_time::frame_at;

/// Keep the scratch list for simultaneous lock releases beside the playing
/// voices. Releases are uncommon on most tracks, so both start empty.
#[derive(Default)]
pub(crate) struct Held {
    pub sounding: Vec<Sounding>,
    latest: Vec<(Id, f64)>,
}

pub(crate) struct Sounding {
    pub pitch: f64,
    pub off: f64,
    pub on: f64,
    pub locks: Vec<Id>,
    pub region: Option<Id>,
}

pub(crate) struct Voices<'a> {
    pub track: &'a Track,
    pub automation: &'a Automation,
    pub base: Base<'a>,
    pub time: &'a Timing,
    pub bpm: f64,
}

pub(crate) struct Trigger<'a> {
    pub note: &'a Note,
    pub at: f64,
    pub off: f64,
    pub region: Option<Id>,
    pub clip: &'a Clip,
}

#[derive(Clone, Copy)]
pub(crate) enum Release {
    Panic(f64),
    Stop(f64),
    Resume { before: f64, frame: f64 },
    Before(f64),
    Cut(f64),
    Orphan(f64),
}

impl Voices<'_> {
    fn frame(&self, tick: f64) -> f64 {
        frame_at(self.time.segment, tick, self.time.rate)
    }

    fn release_at(&self, s: &mut Sounding, cause: Release) -> Option<f64> {
        let frame = match cause {
            Release::Stop(frame) | Release::Panic(frame) => Some(frame),
            Release::Resume { before, frame } if s.off < before => Some(frame),
            Release::Before(tick) if s.off < tick => Some(self.frame(s.off)),
            Release::Cut(tick) if s.off > tick => Some(self.frame(tick)),
            Release::Orphan(tick) if s.off > tick => {
                let id = s.region?;
                (!self.track.lane.iter().any(|r| r.id == id)).then(|| self.frame(tick))
            }
            _ => None,
        }?;
        // Offs sort before attacks at the same sample. Preserve a positive
        // gate for one sample, including when a cut supersedes its natural
        // release. Keep ownership if that sample is outside this window.
        if frame == s.on && matches!(cause, Release::Before(_) | Release::Cut(_)) {
            s.off = crate::clock::Clock::subtick(self.time.segment, self.time.rate, frame + 1.);
            return matches!(cause, Release::Before(end) if s.off < end).then_some(frame + 1.);
        }
        Some(frame)
    }

    pub fn release(&self, held: &mut Held, cause: Release, out: &mut Vec<Event>) {
        let Held { sounding, latest } = held;
        if sounding.is_empty() {
            return;
        }
        sounding.retain_mut(|voice| {
            let Some(frame) = self.release_at(voice, cause) else {
                return true;
            };
            if !matches!(cause, Release::Panic(_)) {
                out.push(Event::new(frame, Payload::Off(voice.pitch)));
            }
            for &id in &voice.locks {
                if let Some(item) = latest.iter_mut().find(|p| p.0 == id) {
                    item.1 = item.1.max(frame);
                } else {
                    latest.push((id, frame));
                }
            }
            false
        });
        for (id, frame) in latest.drain(..) {
            self.restore(sounding, id, frame, out);
        }
    }

    fn restore(&self, sounding: &[Sounding], param: Id, frame: f64, out: &mut Vec<Event>) {
        let Some(device) = self.track.lock_device() else {
            return;
        };
        if sounding
            .iter()
            .any(|s| s.on <= frame && s.locks.contains(&param))
        {
            return;
        }
        let value = self
            .automation
            .value(Target { device, param })
            .or_else(|| self.base.value(device, param));
        if let Some(value) = value {
            out.push(Event::new(frame, Payload::Param(param, value)));
        }
    }

    fn effects(&self, note: &Note, t: f64, out: &mut Vec<Event>) -> Vec<Id> {
        let mut locks = Vec::new();
        if let Some(device) = self.track.lock_device() {
            for &(id, value) in &note.effects {
                if id >= 0 {
                    continue;
                }
                let param = id.unsigned_abs();
                if self.base.value(device, param).is_none() {
                    continue;
                }
                out.push(Event::new(t, Payload::Param(param, value)));
                if !locks.contains(&param) {
                    locks.push(param);
                }
            }
        }
        for &(id, value) in &note.effects {
            if id >= 0 {
                out.push(Event::new(t, Payload::Fx(note.pitch, id as Id, value)));
            }
        }
        locks
    }

    pub fn attack(&self, state: &mut TrackState, hit: Trigger<'_>, out: &mut Vec<Event>) {
        let t = self.frame(hit.at);
        let note = hit.note;
        let pitch = note.pitch;
        let sounding = &mut state.held.sounding;
        let previous = sounding.iter().position(|s| s.pitch == pitch).map(|i| {
            out.push(Event::new(t, Payload::Off(pitch)));
            sounding.remove(i)
        });
        let locks = self.effects(note, t, out);
        let zone = if let Some(audio) = &hit.clip.info.audio {
            zone_for(audio, pitch, self.bpm, self.time.rate)
        } else {
            self.track
                .info
                .keymap
                .as_ref()
                .and_then(|k| keymap_zone(k, pitch, note.vel, &mut state.rr, self.time.rate))
        };
        if let Some(z) = zone {
            out.push(Event::new(t, Payload::Zone(pitch, z)));
        }
        out.push(Event::new(t, Payload::On(pitch, note.vel)));
        sounding.push(Sounding {
            pitch,
            off: hit.off,
            on: t,
            locks,
            region: hit.region,
        });
        if let Some(previous) = previous {
            for id in previous.locks {
                self.restore(sounding, id, t, out);
            }
        }
    }
}
