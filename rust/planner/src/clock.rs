//! Transport ticks advance continuously. Song ticks are a separate map which
//! can jump on a seek, wrap at the brace, or stay silent during Groove play.

use crate::score::{Loop, Score};
use wubl_time::{
    TICKS_PER_BAR, TempoSegment, first_tick_at_or_after, frame_at, quantize_up, tick_at,
};

#[derive(Clone, Copy, Default)]
struct Anchor {
    tick: f64,
    song: f64,
    looping: Option<Loop>,
}

impl Anchor {
    fn at(&self, tick: f64) -> f64 {
        let p = self.song + (tick - self.tick);
        if let Some(l) = self.looping
            && self.song < l.end
            && p >= l.end
        {
            return l.start + (p - l.end) % (l.end - l.start);
        }
        p
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Piece {
    pub from: f64,
    pub to: f64,
    pub song: f64,
    pub cap: f64,
}

impl Piece {
    pub fn end(self) -> f64 {
        self.song + (self.to - self.from)
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Seek {
    pub at: f64,
    pub song: f64,
}

pub(crate) struct Clock {
    pub rate: f64,
    pub frames: f64,
    pub frontier: f64,
    pub segment: TempoSegment,
    pub playing: bool,
    pub ran: bool,
    pub cue: f64,
    pub ignore_loop: bool,
    pub song_from: f64,
    pub seek: Option<Seek>,
    pub map: Song,
    previous: Vec<TempoSegment>,
}

impl Clock {
    pub fn new(rate: f64, frames: f64) -> Self {
        Self {
            rate,
            frames,
            frontier: 0.0,
            cue: 0.0,
            song_from: 0.0,
            segment: TempoSegment {
                tick0: 0.,
                frame0: 0.,
                bpm: 0.,
            },
            playing: false,
            ran: false,
            ignore_loop: false,
            seek: None,
            map: Song::default(),
            previous: Vec::with_capacity(64),
        }
    }

    pub fn start(&mut self, score: &Score, from: f64) {
        self.playing = true;
        self.ran = true;
        self.previous.clear();
        self.segment = TempoSegment {
            tick0: 0.,
            frame0: self.frontier,
            bpm: score.bpm,
        };
        self.map.anchors.clear();
        self.map.push(0., from.round().max(0.), self.brace(score));
        self.seek = None;
        self.song_from = 0.;
    }

    pub fn brace(&self, score: &Score) -> Option<Loop> {
        score
            .looping
            .filter(|l| !self.ignore_loop && l.end > l.start)
    }

    pub fn follow_loop(&mut self, score: &Score, tick: f64) {
        let brace = self.brace(score);
        if self.map.anchors.last().and_then(|a| a.looping) != brace {
            self.map.push(tick, self.map.at(tick), brace);
        }
    }

    pub fn launch_tick(&self, score: &Score) -> f64 {
        let tick = self.first(self.frontier);
        let quantum = score.quantum;
        if !score.has_meter || quantum < TICKS_PER_BAR || quantum % TICKS_PER_BAR != 0. {
            return quantize_up(tick, quantum);
        }
        let bars = quantum / TICKS_PER_BAR;
        let boundary = |song| {
            score
                .meter
                .tick(1. + ((score.meter.bar(song) - 1.) / bars).ceil() * bars)
        };
        if self.song_from == f64::INFINITY {
            return boundary(tick);
        }
        let song = self.map.at(tick);
        let next = boundary(song);
        if let Some(l) = self.brace(score)
            && song < l.end
            && next >= l.end
        {
            let wrapped = boundary(l.start);
            if wrapped < l.end {
                return tick + l.end - song + wrapped - l.start;
            }
        }
        tick + next - song
    }

    pub fn apply_seek(&mut self, score: &Score, from: f64, to: f64) -> Option<f64> {
        let seek = self.seek.filter(|s| s.at < to)?;
        let at = seek.at.max(from);
        self.map.push(at, seek.song, self.brace(score));
        self.seek = None;
        Some(at)
    }

    pub fn first(&self, frame: f64) -> f64 {
        // A live tempo edit starts on the first uncommitted tick, which can
        // lie partway through this block. Do not extrapolate it backwards.
        first_tick_at_or_after(self.segment, frame, self.rate).max(self.segment.tick0)
    }

    pub fn switch(&mut self, tick: f64, bpm: f64) {
        if self.previous.len() == 64 {
            self.previous.remove(0);
        }
        self.previous.push(self.segment);
        self.segment = TempoSegment {
            tick0: tick,
            frame0: frame_at(self.segment, tick, self.rate),
            bpm,
        };
    }

    pub fn heard(&self, frame: f64) -> Option<f64> {
        let mut segment = self.segment;
        for previous in self.previous.iter().rev() {
            if frame >= segment.frame0 {
                break;
            }
            segment = *previous;
        }
        (frame >= segment.frame0).then(|| tick_at(segment, frame, self.rate))
    }
}

pub(crate) struct Song {
    anchors: Vec<Anchor>,
    cached: Option<(f64, f64)>,
    pieces: Vec<Piece>,
}

impl Default for Song {
    fn default() -> Self {
        Self {
            anchors: vec![Anchor::default()],
            cached: None,
            pieces: Vec::new(),
        }
    }
}

impl Song {
    fn push(&mut self, tick: f64, song: f64, looping: Option<Loop>) {
        if self.anchors.len() == 16 {
            self.anchors.remove(0);
        }
        self.anchors.push(Anchor {
            tick,
            song,
            looping,
        });
        self.cached = None;
    }

    pub fn at(&self, tick: f64) -> f64 {
        let i = self.anchors.partition_point(|a| a.tick <= tick);
        self.anchors[i.saturating_sub(1)].at(tick)
    }

    /// Intersect a tick range with all seeks and exact loop boundaries in it.
    /// Most tracks ask for exactly the same range.
    pub fn pieces(&mut self, from: f64, to: f64) -> &[Piece] {
        if self.cached != Some((from, to)) {
            self.pieces.clear();
            self.cached = Some((from, to));
            for (i, anchor) in self.anchors.iter().enumerate() {
                let left = if i == 0 { from } else { from.max(anchor.tick) };
                let right = self.anchors.get(i + 1).map_or(to, |a| to.min(a.tick));
                if left < right {
                    append(&mut self.pieces, *anchor, left, right);
                }
            }
        }
        &self.pieces
    }
}

fn append(out: &mut Vec<Piece>, anchor: Anchor, mut left: f64, right: f64) {
    let cap = anchor
        .looping
        .filter(|l| anchor.song < l.end)
        .map_or(f64::INFINITY, |l| l.end);
    while left < right {
        let song = anchor.at(left);
        let to = right.min(left + (cap - song));
        if to <= left {
            break;
        }
        out.push(Piece {
            from: left,
            to,
            song,
            cap,
        });
        left = to;
    }
}
