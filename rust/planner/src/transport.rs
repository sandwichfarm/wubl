//! Edits take effect at or beyond the next unsent frame. Position queries
//! walk the short history appropriate to the audible frame instead.

use crate::clock::Seek;
use crate::follow::queue_row;
use crate::notes::{Release, Voices};
use crate::preview::{Preview, Request};
use crate::torus::Timing;
use crate::track::Pending;
use crate::{Audition, Base, Event, Heard, Mark, Payload, Planner, Take};
use wubl_sample::{keymap_zone, zone_for};
use wubl_time::{MAX_BPM, MIN_BPM};

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
impl Planner {
    pub fn bpm(&self) -> f64 {
        self.clock.segment.bpm
    }
    pub fn frontier(&self) -> f64 {
        self.clock.frontier
    }
    pub fn set_frontier(&mut self, f: f64) {
        self.clock.frontier = f;
    }
    pub fn playing(&self) -> bool {
        self.clock.playing
    }
    pub fn set_playing(&mut self, playing: bool) {
        self.clock.playing = playing;
    }
    pub fn cue(&self) -> f64 {
        self.clock.cue
    }
    pub fn set_cue(&mut self, tick: f64) {
        self.clock.cue = tick;
    }
    pub fn ignore_loop(&self) -> bool {
        self.clock.ignore_loop
    }
    pub fn set_ignore_loop(&mut self, ignore: bool) {
        self.clock.ignore_loop = ignore;
    }
    pub fn recording(&self) -> bool {
        self.recording
    }
    pub fn arm(&mut self, recording: bool) {
        self.recording = recording;
    }
    pub fn groove_only(&self) -> bool {
        self.playing() && self.clock.song_from == f64::INFINITY
    }
    pub fn has_recorded_events(&self) -> bool {
        !self.takes.is_empty() || !self.marks.is_empty()
    }

    pub fn play(&mut self, from: Option<f64>) -> bool {
        if self.playing() {
            return false;
        }
        self.clock
            .start(&self.score, from.unwrap_or(self.clock.cue));
        self.scenes.active = None;
        self.automation.reset();
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            state.since = 0.;
            state.notes_from = 0.;
            state.rr.clear();
            state.record(self.clock.frontier, None, 0.);
        }
        true
    }

    pub fn join_song(&mut self) {
        if !self.groove_only() {
            return;
        }
        self.clock.song_from = self.clock.launch_tick(&self.score);
        self.clock.seek = Some(Seek {
            at: self.clock.song_from,
            song: self.cue().round().max(0.),
        });
    }

    pub fn panic(&mut self) {
        self.panic_pending = true;
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            state.pressed.clear();
            if let Some(preview) = state.preview.take() {
                preview.handle.stop();
            }
        }
    }

    pub fn reorder_tracks(&mut self, from: &[i32]) {
        self.tracks.reorder(from);
    }

    pub fn remap_rows(&mut self, to: &[i32]) {
        let row = |index: usize| {
            to.get(index)
                .map_or(Some(index), |&n| usize::try_from(n).ok())
        };
        for i in 0..self.tracks.len() {
            let track = &mut self.tracks[i];
            track.remap(row);
        }
        self.scenes.active = self.scenes.active.and_then(|m| {
            Some(Mark {
                row: row(m.row)?,
                ..m
            })
        });
    }

    pub fn set_bpm(&mut self, bpm: f64) {
        let bpm = bpm.clamp(MIN_BPM, MAX_BPM);
        if self.playing() {
            let tick = self.clock.first(self.frontier());
            let sent = if self.clock.subticks {
                // Multiple live edits may arrive before another block is
                // pulled. Only the last audible segment committed notes.
                let active = self.clock.segment;
                let rendered = if active.frame0 > self.frontier() {
                    self.clock.preceding().unwrap_or(active)
                } else {
                    active
                };
                crate::clock::Clock::subtick(rendered, self.clock.rate, self.frontier())
            } else {
                tick
            };
            for i in 0..self.tracks.len() {
                let state = &mut self.tracks[i];
                state.notes_from = state.notes_from.max(sent);
            }
            self.clock.switch(tick, bpm);
        } else {
            self.clock.segment.bpm = bpm;
        }
    }

    pub fn launch(&mut self, track: usize, slot: Option<usize>) -> bool {
        let started = self.begin_launch(track, slot);
        if started {
            self.complete_launch();
        }
        started
    }

    /// The host may observe a stopped-to-playing transition or arm recording
    /// in its play callback before choosing whether the song comes in.
    pub fn complete_launch(&mut self) {
        if !self.recording {
            self.clock.song_from = f64::INFINITY;
        }
    }

    pub fn begin_launch(&mut self, track: usize, slot: Option<usize>) -> bool {
        if track >= self.tracks.len() {
            return false;
        }
        if !self.playing() {
            if slot.is_none() {
                return false;
            }
            self.tracks[track].queued = Some(Pending {
                slot,
                at: 0.,
                timeline: false,
            });
            self.play(None);
            return true;
        }
        self.tracks[track].queued = Some(Pending {
            slot,
            at: self.clock.launch_tick(&self.score),
            timeline: false,
        });
        false
    }

    pub fn launch_scene(&mut self, row: usize) -> bool {
        let tick = if self.playing() {
            self.clock.launch_tick(&self.score)
        } else {
            0.
        };
        self.scenes.pending.push(Mark { tick, row });
        queue_row(&self.score, &mut self.tracks, Some(row), tick, true);
        self.play(None)
    }

    pub fn queue_scene_at(&mut self, row: Option<usize>, tick: f64) {
        self.clock.subticks |= tick.fract() != 0.;
        self.scenes.queue(row, tick);
    }

    pub fn back_to_timeline(&mut self, track: Option<usize>) {
        if self.playing() && track.is_none() {
            self.join_song();
            self.scenes.active = None;
        }
        let at = if self.playing() {
            self.clock.launch_tick(&self.score)
        } else {
            0.
        };
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            if track.is_some_and(|t| t != i) {
                continue;
            }
            if !self.clock.playing {
                state.timeline = true;
                state.queued = None;
                state.playing = None;
            } else if !state.timeline || state.queued.is_some_and(|q| !q.timeline) {
                state.queued = Some(Pending {
                    slot: None,
                    at,
                    timeline: true,
                });
            }
        }
    }

    pub fn seek(&mut self, song: f64) {
        let song = song.round().max(0.);
        if !self.playing() || self.groove_only() {
            self.set_cue(song);
        } else {
            self.clock.seek = Some(Seek {
                at: self.clock.launch_tick(&self.score),
                song,
            });
        }
    }

    pub fn set_recording(&mut self, on: bool) {
        if on == self.recording {
            return;
        }
        self.recording = on;
        if on {
            self.join_song();
        } else if self.playing() {
            let at = self.clock.first(self.frontier());
            for i in 0..self.tracks.len() {
                let state = &mut self.tracks[i];
                state.close(i, at, &mut self.takes);
            }
        }
    }

    pub fn press(&mut self, track: usize, pitch: f64, velocity: f64, slot: Option<usize>) {
        let Some(state) = self.tracks.get_mut(track) else {
            return;
        };
        let spec = self.score.tracks.get(track);
        let audio = slot
            .and_then(|s| spec?.slot(s))
            .and_then(|clip| clip.info.audio.as_ref());
        let zone = if let Some(audio) = audio {
            let Some(z) = zone_for(audio, pitch, self.score.bpm, self.clock.rate) else {
                return;
            };
            Some(z)
        } else {
            spec.and_then(|t| t.info.keymap.as_ref())
                .and_then(|keymap| {
                    keymap_zone(keymap, pitch, velocity, &mut state.rr, self.clock.rate)
                })
        };
        if let Some(z) = zone {
            state
                .live
                .push(Event::new(self.clock.frontier, Payload::Zone(pitch, z)));
        }
        state.live.push(Event::new(
            self.clock.frontier,
            Payload::LiveOn(pitch, velocity),
        ));
    }

    pub fn release(&mut self, track: usize, pitch: f64) {
        if let Some(state) = self.tracks.get_mut(track) {
            state
                .live
                .push(Event::new(self.clock.frontier, Payload::LiveOff(pitch)));
        }
    }

    pub fn data(&mut self, track: usize, token: u32, stop: bool) {
        if let Some(state) = self.tracks.get_mut(track) {
            state
                .live
                .push(Event::new(self.clock.frontier, Payload::Data(token, stop)));
        }
    }

    pub fn param(&mut self, device: u32, param: u32, value: f64) {
        self.automation.enqueue(device, param, value);
    }

    pub fn discard_params(&mut self, device: u32) {
        self.automation.discard(device);
    }

    pub fn song_at(&self, tick: f64) -> f64 {
        self.clock.map.at(tick)
    }

    pub fn tick_at_frame(&self, frame: f64) -> Option<f64> {
        if self.playing() {
            self.clock.heard(frame)
        } else {
            None
        }
    }

    pub fn song_tick_at_frame(&self, frame: f64) -> Option<f64> {
        self.tick_at_frame(frame)
            .filter(|&t| t >= self.clock.song_from)
            .map(|t| self.song_at(t))
    }
}

impl Planner {
    pub fn stop(&mut self, get: crate::Lookup<'_>) {
        self.stop_with(&crate::Parameters::Native(get));
    }

    pub(crate) fn stop_with(&mut self, base: Base<'_>) {
        if !self.playing() {
            return;
        }
        let at = self.clock.first(self.frontier());
        base.observe(self);
        let audition = self.groove_only();
        let time = Timing {
            segment: self.clock.segment,
            rate: self.clock.rate,
            swing: self.score.swing,
        };
        let silent = crate::score::Track::default();
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            if audition {
                state.timeline = true;
            }
            if state.torus.take().is_some() {
                state
                    .live
                    .push(Event::new(self.clock.frontier, Payload::LiveStop));
            }
            let voices = Voices {
                // A track reorder may precede the matching project revision.
                track: self.score.tracks.get(i).unwrap_or(&silent),
                automation: &self.automation,
                base,
                time: &time,
                bpm: self.score.bpm,
            };
            voices.release(
                &mut state.held,
                Release::Stop(self.clock.frontier),
                &mut state.live,
            );
            state.close(i, at, &mut self.takes);
            if !self.takes.is_empty() {
                base.recorded();
            }
            state.record(self.clock.frontier, None, at);
            state.playing = None;
            state.queued = None;
        }
        self.scenes.clear();
        self.clock.seek = None;
        self.automation.finish(base);
        self.clock.song_from = 0.;
        self.clock.playing = false;
    }

    pub fn preview_notes(
        &mut self,
        track: usize,
        length: f64,
        bpm: f64,
        notes: &[f64],
    ) -> Result<Audition, &'static str> {
        let (device, state) = self
            .score
            .tracks
            .get(track)
            .and_then(|t| t.info.instrument)
            .zip(self.tracks.get_mut(track))
            .ok_or("Choose a track with an instrument")?;
        let request = Request {
            notes,
            length,
            bpm,
            rate: self.clock.rate,
            block: self.clock.frames,
        };
        Preview::start(device, request, &mut state.preview)
    }

    pub fn track_at(&self, track: usize, frame: f64) -> Heard {
        self.tracks
            .get(track)
            .map(|t| t.heard(frame))
            .unwrap_or_default()
    }

    pub fn position_at(&self, frame: f64) -> Option<(f64, Option<f64>)> {
        if !self.clock.ran {
            return None;
        }
        let tick = self.clock.heard(frame)?;
        Some((
            tick,
            (tick >= self.clock.song_from).then(|| self.song_at(tick)),
        ))
    }

    pub fn open_takes(&self, now: f64) -> impl Iterator<Item = Take> + '_ {
        self.tracks
            .iter()
            .enumerate()
            .filter_map(move |(i, s)| s.take_at(i, now))
    }

    pub fn drain_takes(&mut self) -> (Vec<Take>, Vec<Mark>) {
        (
            std::mem::take(&mut self.takes),
            std::mem::take(&mut self.marks),
        )
    }
}
