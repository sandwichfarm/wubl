//! Host-owned transport boundaries for Torus. The guest owns the scene and
//! event payloads, referenced here only by position in the current revision.

use crate::clock::{Piece, Song};
use crate::score::{Clip, Track};
use crate::track::TrackState;
use crate::{Event, Id, Payload};
use wubl_time::{TempoSegment, frame_at, swing_tick};

#[derive(Clone, Copy, PartialEq)]
enum Source {
    Session(f64),
    Region(Id),
}

#[derive(Clone, Copy)]
pub(crate) struct World {
    source: Source,
    base: f64,
}

pub(crate) struct Timing {
    pub segment: TempoSegment,
    pub rate: f64,
    pub swing: f64,
}

struct Run<'a> {
    world: &'a mut Option<World>,
    time: &'a Timing,
    output: &'a mut Vec<Event>,
    cursor: f64,
}

struct Span<'a> {
    clip: &'a Clip,
    address: i32,
    source: Source,
    start: f64,
    end: f64,
    origin: f64,
    map: Option<Piece>,
}

impl Span<'_> {
    // Keep positions on the source clock until the final projection.
    // Adding a clip length or event tick to an already projected base
    // can round to the wrong side of an excluded loop endpoint.
    fn project(&self, tick: f64) -> f64 {
        self.map.map_or(tick, |piece| piece.transport(tick))
    }

    fn first_cycle(&self, length: f64) -> f64 {
        let Some(piece) = self.map else {
            return ((self.start - self.origin) / length).floor();
        };
        let cycle = ((self.start - piece.transport(self.origin)) / length).floor();
        let edge = |n: f64| piece.transport(self.origin + n * length);
        cycle - f64::from(edge(cycle) > self.start) + f64::from(edge(cycle + 1.) <= self.start)
    }
}

impl Run<'_> {
    fn emit(&mut self, at: f64, payload: Payload) {
        self.output.push(Event::new(
            frame_at(self.time.segment, at, self.time.rate),
            payload,
        ));
    }

    fn stop(&mut self) {
        if self.world.take().is_some() {
            self.emit(self.cursor, Payload::Stop);
        }
    }

    fn span(&mut self, span: Span<'_>) {
        let Some(pattern) = &span.clip.info.pattern else {
            return;
        };
        let length = span.clip.info.length;
        if pattern.ticks.is_empty() || length <= 0. || span.start >= span.end {
            return;
        }
        if self.cursor < span.start || self.world.is_none_or(|w| w.source != span.source) {
            self.stop();
        }
        self.cursor = span.start;
        let mut cycle = span.first_cycle(length);
        while self.cursor < span.end {
            let source = span.origin + cycle * length;
            let base = span.project(source);
            let repeated = match span.source {
                Source::Session(_) => cycle >= 1.,
                Source::Region(_) => self.world.is_some_and(|w| w.base != base),
            };
            // Once leaves the world running across wraps until its source changes.
            if pattern.once && repeated {
                self.cursor = span.end;
                return;
            }
            cycle += 1.;
            let limit = span.end.min(span.project(span.origin + cycle * length));
            if limit <= self.cursor {
                break;
            }
            // An overdub into an empty playing slot is already sounding live.
            let overdub = self.world.is_none()
                && self.cursor != base
                && matches!(span.source, Source::Session(_));
            if !overdub {
                if self.world.is_none_or(|w| w.base != base) {
                    self.emit(self.cursor, Payload::Pattern(span.address, None));
                    *self.world = Some(World {
                        source: span.source,
                        base,
                    });
                }
                for (i, &tick) in pattern.ticks.iter().enumerate() {
                    let at = span.project(source + swing_tick(tick, self.time.swing));
                    if at >= self.cursor && at < limit {
                        self.emit(at, Payload::Pattern(span.address, Some(i)));
                    }
                }
            }
            self.cursor = limit;
        }
    }

    fn timeline(&mut self, track: &Track, song: &mut Song, end: f64) {
        for &piece in song.pieces(self.cursor, end) {
            for index in track.region_at(piece.song)..track.lane.len() {
                let r = &track.lane[index];
                let start = piece.transport(r.start);
                if start >= piece.to {
                    break;
                }
                let Some(clip) = track.clip(r) else { continue };
                self.span(Span {
                    clip,
                    address: !(index as i32),
                    source: Source::Region(r.id),
                    start: piece.from.max(start),
                    end: piece.to.min(piece.transport(r.end)),
                    origin: r.start - r.offset,
                    map: Some(piece),
                });
            }
        }
    }
}

pub(crate) struct TorusWindow<'a> {
    pub track: &'a Track,
    pub song: &'a mut Song,
    pub time: &'a Timing,
    pub range: std::ops::Range<f64>,
}

pub(crate) fn render(state: &mut TrackState, window: TorusWindow<'_>, output: &mut Vec<Event>) {
    let TorusWindow {
        track,
        song,
        time,
        range,
    } = window;
    if !track.info.torus && state.torus.is_none() {
        return;
    }
    let mut run = Run {
        world: &mut state.torus,
        time,
        output,
        cursor: range.start,
    };
    if track.info.torus && state.timeline {
        run.timeline(track, song, range.end);
    } else if track.info.torus
        && let Some(p) = state.playing
        && let Some(clip) = track.slot(p.slot)
    {
        run.span(Span {
            clip,
            address: p.slot as i32,
            source: Source::Session(p.start),
            start: range.start,
            end: range.end,
            origin: p.start,
            map: None,
        });
    }
    if run.cursor < range.end {
        run.stop();
    }
}
