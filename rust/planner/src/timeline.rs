//! Intersect the song map with disjoint regions. A swung note which would
//! cross the region edge or a loop wrap sounds straight instead.

use crate::Event;
use crate::clock::{Piece, Song};
use crate::notes::{Trigger, Voices};
use crate::score::{Clip, Note, Region};
use crate::track::{Playing, TrackState};
use std::ops::Range;
use wubl_time::{TICKS_PER_STEP, swing_tick};

pub(crate) struct Hit {
    at: f64,
    off: f64,
    region: usize,
    note: usize,
    pitch: f64,
}

impl Clip {
    // At playback speed the lower bound usually stays put or moves by
    // one note. Check those two positions before seeking through a long clip.
    // Backward seeks, repeated notes and large jumps still use binary search.
    fn lower_bound(&self, left: f64) -> usize {
        let i = self.cursor.get();
        if self.notes[..i].last().is_none_or(|n| n.tick < left) {
            if self.notes[i..].first().is_none_or(|n| n.tick >= left) {
                return i;
            }
            if self.notes[i + 1..].first().is_none_or(|n| n.tick >= left) {
                self.cursor.set(i + 1);
                return i + 1;
            }
        }
        let found = self.notes.partition_point(|n| n.tick < left);
        self.cursor.set(found);
        found
    }

    // Ordered clips can be sought directly. Imported clips may be out of
    // order, so preserve the original event sequence in that case.
    fn candidates(&self, left: f64, right: f64) -> impl Iterator<Item = (usize, &Note)> {
        let seek = self.ordered && self.notes.len() >= 48;
        let first = if seek { self.lower_bound(left) } else { 0 };
        self.notes
            .iter()
            .enumerate()
            .skip(first)
            .take_while(move |(_, n)| !seek || n.tick < right)
    }
}

struct Span<'a> {
    piece: Piece,
    region: &'a Region,
    index: usize,
    clip: &'a Clip,
    swing: f64,
    range: Range<f64>,
}

impl Span<'_> {
    fn collect(&self, hits: &mut Vec<Hit>) {
        let r = self.region;
        let a = self.piece.song.max(r.start);
        let b = self.piece.end().min(r.end);
        if a >= b {
            return;
        }
        let length = self.clip.info.length;
        let base = r.start - r.offset;
        let cap = self.piece.cap.min(r.end);
        let first = ((a - base) / length).floor() as i64;
        let last = ((b - base) / length).ceil() as i64;
        for k in first..last {
            let origin = base + k as f64 * length;
            self.iteration(hits, origin, a..b, cap);
        }
    }

    fn iteration(&self, hits: &mut Vec<Hit>, origin: f64, bounds: Range<f64>, cap: f64) {
        let clip = self.clip;
        for (index, note) in clip.candidates(bounds.start - origin, bounds.end - origin) {
            let tick = origin + note.tick;
            if note.tick < 0.
                || note.tick >= clip.info.length
                || note.dur <= 0.
                || !bounds.contains(&tick)
            {
                continue;
            }
            let swung = swing_tick(tick, self.swing);
            let played = if swung >= cap { tick } else { swung };
            let at = self.piece.transport(played);
            if self.range.contains(&at) {
                hits.push(Hit {
                    at,
                    off: if note.dur >= cap - played {
                        self.piece.transport(cap)
                    } else {
                        at + note.dur
                    },
                    region: self.index,
                    note: index,
                    pitch: note.pitch,
                });
            }
        }
    }
}

pub(crate) fn timeline(
    voices: &Voices<'_>,
    state: &mut TrackState,
    range: Range<f64>,
    song: &mut Song,
    output: &mut Output<'_>,
) {
    let track = voices.track;
    if track.lane.is_empty() {
        return;
    }
    output.hits.clear();
    // Seek conservatively on the clip grid. In song coordinates a large
    // placement can round a fractional physical edge onto the note itself.
    // Only the played transport position decides final block ownership.
    let left = state.since.max(range.start.floor() - TICKS_PER_STEP);
    for &piece in song.pieces(left, range.end.ceil()) {
        for index in track.region_at(piece.song)..track.lane.len() {
            let region = &track.lane[index];
            if region.start >= piece.end() {
                break;
            }
            if let Some(clip) = track
                .clip(region)
                .filter(|c| c.info.length >= 1. && !c.notes.is_empty())
            {
                Span {
                    piece,
                    region,
                    index,
                    clip,
                    swing: voices.time.swing,
                    range: range.clone(),
                }
                .collect(output.hits);
            }
        }
    }
    output.hits.sort_by(|a, b| {
        a.at.total_cmp(&b.at)
            .then_with(|| a.pitch.total_cmp(&b.pitch))
    });
    for hit in output.hits.iter() {
        let region = &track.lane[hit.region];
        let clip = track
            .clip(region)
            .expect("a collected hit belongs to an immutable clip");
        voices.attack(
            state,
            Trigger {
                note: &clip.notes[hit.note],
                at: hit.at,
                off: hit.off,
                region: Some(region.id),
                clip,
            },
            output.events,
        );
    }
}

pub(crate) struct Output<'a> {
    pub hits: &'a mut Vec<Hit>,
    pub events: &'a mut Vec<Event>,
}

pub(crate) fn groove(
    voices: &Voices<'_>,
    state: &mut TrackState,
    playing: Playing,
    range: Range<f64>,
    out: &mut Vec<Event>,
) {
    let Some(clip) = voices
        .track
        .slot(playing.slot)
        .filter(|c| c.info.length >= 1. && !c.notes.is_empty())
    else {
        return;
    };
    let length = clip.info.length;
    let first = ((range.start - playing.start - TICKS_PER_STEP) / length)
        .floor()
        .max(0.) as i64;
    let last = ((range.end - playing.start) / length).ceil() as i64;
    for k in first..last {
        let base = playing.start + k as f64 * length;
        let left = range.start - base - TICKS_PER_STEP;
        for (_, note) in clip.candidates(left, range.end - base) {
            if note.tick < 0. || note.tick >= length || note.dur <= 0. {
                continue;
            }
            let at = swing_tick(base + note.tick, voices.time.swing);
            if range.contains(&at) {
                voices.attack(
                    state,
                    Trigger {
                        note,
                        at,
                        off: at + note.dur,
                        region: None,
                        clip,
                    },
                    out,
                );
            }
        }
    }
}
