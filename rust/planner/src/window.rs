//! Split the block at tempo and exact scene boundaries. Within each piece
//! tracks decide whether to read their timeline lane or a launched slot.

use crate::automation::Interval;
use crate::clock::Song;
use crate::notes::{Release, Voices};
use crate::timeline::{self, Output};
use crate::torus::{self, Timing, TorusWindow};
use crate::track::{Open, Pending, Playing, TrackState};
use crate::{Base, Block, Event, Payload, Planner, Take};
use std::ops::Range;
use wubl_time::{MAX_BPM, MIN_BPM, frame_at, next_tempo_step, tempo_at};

impl Planner {
    /// The returned plan is valid until the next mutation of this scheduler.
    pub fn plan(&mut self, beats: bool, hold: bool, get: crate::Lookup<'_>) -> &Block {
        self.plan_with(beats, hold, &crate::Parameters::Native(get))
    }

    pub(crate) fn plan_with(&mut self, beats: bool, hold: bool, base: Base<'_>) -> &Block {
        let start = self.frontier();
        let end = start + self.clock.frames;
        let jumped = !self.block.playing || start > self.block.t0 + self.block.frames;
        self.tracks.resize(self.score.tracks.len());
        self.block
            .begin(start, self.clock.frames, self.tracks.len());
        self.automation.begin(start, &mut self.block.params);
        if self.panic_pending {
            self.panic_pending = false;
            base.observe(self);
            self.release_all(Release::Panic(start), base);
        }
        if self.playing() {
            self.advance(end, beats, base, jumped);
        }
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            state.finish(&self.score.tracks[i], &self.clock, &mut self.block.notes[i]);
        }
        self.block.params.sort();
        self.clock.frontier = end;
        self.block.playing = self.playing();
        self.block.bpm = self.bpm();
        let consult = self.groove_only()
            && self.scenes.pending.is_empty()
            && self.scenes.next().is_infinite();
        self.block.check_hold = consult && hold;
        if consult && !hold {
            self.stop_if_idle(base);
        }
        let sounding = self.block.playing && !self.block.song.is_empty();
        self.block
            .timeline
            .extend(self.tracks.iter().map(|s| sounding && s.timeline));
        &self.block
    }

    /// Called only at a Groove boundary where no scene is pending. A host
    /// recorder can release its hold after inspecting the advanced frontier.
    pub(crate) fn stop_if_idle(&mut self, base: Base<'_>) {
        if self
            .tracks
            .iter()
            .all(|s| s.playing.is_none() && s.queued.and_then(|q| q.slot).is_none())
        {
            self.stop_with(base);
        }
    }

    fn release_all(&mut self, cause: Release, base: Base<'_>) {
        let time = Timing {
            segment: self.clock.segment,
            rate: self.clock.rate,
            swing: self.score.swing,
        };
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            let out = &mut self.block.notes[i];
            if let Release::Panic(frame) = cause {
                out.push(Event::new(frame, Payload::Panic));
            }
            let voices = Voices {
                track: &self.score.tracks[i],
                automation: &self.automation,
                time: &time,
                base,
                bpm: self.score.bpm,
            };
            voices.release(&mut state.held, cause, out);
        }
    }

    fn advance(&mut self, end: f64, beats: bool, base: Base<'_>, mut jumped: bool) {
        let target = self.clock.segment;
        if self.clock.subticks && target.frame0 > self.frontier() {
            let grid = self.clock.position(self.frontier());
            if grid < target.tick0 && !jumped {
                // A faster live edit can put the first projected whole
                // tick before its anchor. Tempo lanes still follow it.
                if !self.score.steps.is_empty() {
                    let desired = self.tempo_for(grid);
                    if desired != self.bpm() {
                        self.clock.switch(grid, desired);
                    }
                }
            } else if let Some(previous) = self.clock.preceding() {
                // A slower tempo would project not-yet-played fractions
                // into the past. Finish that partial tick on its old clock.
                self.clock.segment = previous;
                let mut from = self.clock.edge(self.frontier());
                let to = if end > target.frame0 {
                    target.tick0
                } else {
                    self.clock.edge(end)
                };
                while from < to {
                    self.scenes.apply_exact(&self.score, &mut self.tracks, from);
                    let until = self.scenes.next().min(to);
                    self.window(from..until, beats, base, jumped);
                    jumped = false;
                    from = until;
                }
                self.clock.segment = target;
                if end <= target.frame0 {
                    return;
                }
                self.schedule(target.tick0, end, beats, base, jumped);
                return;
            }
        }
        let mut from = self.clock.edge(self.frontier());
        if jumped {
            from = from.max(target.tick0);
        }
        self.schedule(from, end, beats, base, jumped);
    }

    fn schedule(&mut self, mut from: f64, end: f64, beats: bool, base: Base<'_>, mut jumped: bool) {
        let steps = !self.score.steps.is_empty();
        // A faster live tempo can move the song position back relative to
        // the first uncommitted tick. Preserve the continuous clock used by
        // the score without replaying notes already sent in the last block.
        let mut to = self.clock.edge(end);
        // A slow clock can put the next whole tick beyond this block.
        // A gap can still have left voices due before the frontier.
        if from >= to {
            if jumped {
                base.observe(self);
                let gap = Release::Resume {
                    before: from,
                    frame: self.frontier(),
                };
                self.release_all(gap, base);
            }
            return;
        }
        loop {
            self.scenes.apply_exact(&self.score, &mut self.tracks, from);
            if steps {
                self.clock.follow_loop(&self.score, from);
                let desired = self.tempo_for(from);
                if desired != self.bpm() {
                    self.clock.switch(from, desired);
                    to = self.clock.edge(end);
                }
            }
            let mut next = self.scenes.next();
            if steps {
                next = next.min(self.split_at(from, to));
            }
            self.window(from..to.min(next), beats, base, jumped);
            jumped = false;
            if next >= to {
                break;
            }
            from = next;
        }
    }

    fn tempo_for(&self, tick: f64) -> f64 {
        let bpm = self.score.bpm;
        let timeline = tick >= self.clock.song_from
            && self.tracks.iter().any(|s| {
                s.queued
                    .filter(|q| q.at <= tick)
                    .map_or(s.timeline, |q| q.timeline)
            });
        if !timeline {
            return bpm.clamp(MIN_BPM, MAX_BPM);
        }
        let steps = &self.score.steps;
        let tempo = if let Some(seek) = self.clock.seek.filter(|s| s.at <= tick) {
            tempo_at(steps, bpm, seek.song)
        } else if self.clock.subticks {
            let i = self.clock.map.position(tick).tempo_index(steps);
            steps[..i].last().map_or(bpm, |step| step.bpm)
        } else {
            tempo_at(steps, bpm, self.song_at(tick))
        };
        tempo.clamp(MIN_BPM, MAX_BPM)
    }

    fn split_at(&mut self, from: f64, to: f64) -> f64 {
        let mut next = f64::INFINITY;
        let mut consider = |tick| {
            if tick > from && tick < to && tick < next {
                next = tick;
            }
        };
        if let Some(seek) = self
            .clock
            .seek
            .filter(|s| s.at <= from && s.at.fract() != 0.)
        {
            // A sub-tick seek can precede the grid sample used by the
            // established integer transport. Split at its first step or wrap.
            let next = next_tempo_step(&self.score.steps, seek.song);
            consider(from + (next - seek.song));
            if let Some(brace) = self.clock.brace(&self.score) {
                consider(from + (brace.end - seek.song));
            }
        } else {
            for piece in self.clock.map.pieces(from, to) {
                consider(piece.from);
                let steps = &self.score.steps;
                let step = if self.clock.subticks {
                    steps
                        .get(piece.tempo_index(steps))
                        .map_or(f64::INFINITY, |s| s.tick)
                } else {
                    next_tempo_step(steps, piece.song)
                };
                let at = piece.transport(step);
                if at < piece.to {
                    consider(at);
                }
            }
        }
        if let Some(seek) = self.clock.seek {
            consider(seek.at);
        }
        for state in self.tracks.iter() {
            if let Some(q) = state.queued {
                consider(q.at);
            }
        }
        if let Some(due) = self.scenes.due(&self.score, &self.clock) {
            consider(due);
        }
        next
    }

    fn window(&mut self, range: Range<f64>, beats: bool, base: Base<'_>, jumped: bool) {
        let from = range.start;
        let to = range.end;
        self.clock.follow_loop(&self.score, from);
        let seek = self.clock.apply_seek(&self.score, from, to);
        self.scenes
            .follow(&self.score, &self.clock, &mut self.tracks, range.clone());
        self.scenes.land(
            from,
            to,
            &self.clock,
            self.recording.then_some(&mut self.marks),
        );
        let start = from.max(self.clock.song_from);
        if start < to {
            self.automation.prepare(&self.tracks, to);
        }
        base.observe(self);
        let time = Timing {
            segment: self.clock.segment,
            rate: self.clock.rate,
            swing: self.score.swing,
        };
        for i in 0..self.tracks.len() {
            let state = &mut self.tracks[i];
            let voices = Voices {
                track: &self.score.tracks[i],
                automation: &self.automation,
                time: &time,
                base,
                bpm: self.score.bpm,
            };
            let output = Output {
                events: &mut self.block.notes[i],
                hits: &mut self.hits,
            };
            let mut window = TrackWindow {
                i,
                state,
                voices,
                output,
                song: &mut self.clock.map,
                song_from: self.clock.song_from,
                recording: self.recording,
                takes: &mut self.takes,
            };
            if jumped && !window.state.held.sounding.is_empty() {
                window.resume(range.clone(), seek, self.clock.frontier);
            } else {
                window.render(range.clone(), seek);
            }
        }
        if start < to {
            let mut grid = start;
            if self.clock.subticks {
                grid = self
                    .clock
                    .position(self.frontier())
                    .min(seek.unwrap_or(to))
                    .max(start);
                if start < grid {
                    self.controls(start..grid, &time, false);
                }
            }
            if grid < to {
                self.controls(grid..to, &time, true);
            }
        }
        if beats {
            self.clock.pulses(&self.score, range, &mut self.block.beats);
        }
    }

    // Keep interpolation on its original grid. Only anchors and actual
    // curve events start a new value in the leading sub-tick interval.
    fn controls(&mut self, range: Range<f64>, time: &Timing, grid: bool) {
        let pieces = self.clock.map.pieces(range.start, range.end);
        for p in pieces {
            if grid || p.from == p.origin.0 {
                self.block
                    .song
                    .push((frame_at(time.segment, p.from, time.rate), p.song));
            }
        }
        let interval = Interval {
            pieces,
            grid,
            segment: time.segment,
            rate: time.rate,
        };
        self.automation.render(interval, &mut self.block.params);
    }
}

struct TrackWindow<'a> {
    i: usize,
    state: &'a mut TrackState,
    voices: Voices<'a>,
    output: Output<'a>,
    song: &'a mut Song,
    song_from: f64,
    recording: bool,
    takes: &'a mut Vec<Take>,
}

impl TrackWindow<'_> {
    // Retire skipped voices before attacks can retake their pitch or lock.
    // Only the first window after a clock gap needs this extra pass.
    fn resume(&mut self, range: Range<f64>, seek: Option<f64>, frame: f64) {
        let before = self.output.events.len();
        self.release(Release::Resume {
            before: range.start,
            frame,
        });
        let after = self.output.events.len();
        self.render(range, seek);
        // A new lock at the restart frame takes over without a transient
        // restore. Leave all other tied events in their original order.
        let notes = &mut self.output.events;
        let mut split = after;
        for i in (before..after).rev() {
            if let Payload::Param(id, _) = notes[i].payload
                && notes[split..].iter().any(|e| {
                    e.t == frame && matches!(e.payload, Payload::Param(key, _) if key == id)
                })
            {
                notes.remove(i);
                split -= 1;
            }
        }
    }

    fn render(&mut self, range: Range<f64>, seek: Option<f64>) {
        let mut cursor = range.start;
        if let Some(at) = seek
            && self.state.timeline
            && self.state.queued.is_none_or(|q| q.at > at)
        {
            self.until(cursor, at);
            cursor = at;
        }
        if let Some(q) = self.state.queued.filter(|q| q.at < range.end) {
            let at = cursor.max(q.at);
            self.until(cursor, at);
            self.launch(q, at);
            cursor = at;
        }
        if self.state.timeline {
            let generation = (self.i, self.voices.track.generation);
            if self.state.checked_lane != Some(generation) {
                self.state.checked_lane = Some(generation);
                self.release(Release::Orphan(cursor));
            }
        } else if self
            .state
            .playing
            .is_some_and(|p| self.voices.track.slot(p.slot).is_none())
        {
            self.release(Release::Cut(cursor));
            self.state.record(self.frame(cursor), None, cursor);
            self.state.playing = None;
            self.close_take(cursor);
        }
        self.source(cursor..range.end);
        self.release(Release::Before(range.end));
    }

    fn close_take(&mut self, at: f64) {
        self.state.close(self.i, at, self.takes);
        if !self.takes.is_empty() {
            self.voices.base.recorded();
        }
    }

    fn frame(&self, tick: f64) -> f64 {
        frame_at(self.voices.time.segment, tick, self.voices.time.rate)
    }

    fn release(&mut self, cause: Release) {
        self.voices
            .release(&mut self.state.held, cause, self.output.events);
    }

    fn until(&mut self, from: f64, at: f64) {
        self.source(from..at);
        self.release(Release::Cut(at));
        self.release(Release::Before(at));
        self.state.since = at;
        self.state.notes_from = at;
    }

    fn launch(&mut self, q: Pending, at: f64) {
        let slot = q.slot.filter(|&s| self.voices.track.slot(s).is_some());
        self.state.timeline = q.timeline;
        self.state.playing = slot.map(|slot| Playing { slot, start: at });
        self.state.queued = None;
        self.state.record(self.frame(at), slot, at);
        if self.recording {
            self.close_take(at);
            if let Some(slot) = slot
                && at >= self.song_from
            {
                self.state.take = Some(Open {
                    slot,
                    start: at,
                    song: self.song.at(at),
                });
            }
        }
    }

    fn source(&mut self, mut range: Range<f64>) {
        range.start = range.start.max(self.state.notes_from);
        if self.state.timeline {
            range.start = range.start.max(self.song_from);
        }
        if range.is_empty() {
            return;
        }
        let window = TorusWindow {
            track: self.voices.track,
            song: self.song,
            time: self.voices.time,
            range: range.clone(),
        };
        torus::render(self.state, window, self.output.events);
        if self.state.timeline {
            timeline::timeline(&self.voices, self.state, range, self.song, &mut self.output);
        } else if let Some(playing) = self.state.playing {
            timeline::groove(&self.voices, self.state, playing, range, self.output.events);
        }
    }
}
