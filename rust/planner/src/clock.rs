//! Transport ticks advance continuously. Song ticks are a separate map which
//! can jump on a seek, wrap at the brace, or stay silent during Groove play.

use crate::score::{Loop, Score};
use wubl_time::{
    PPQ, TICKS_PER_BAR, TempoSegment, first_tick_at_or_after, frame_at, quantize_up, tick_at,
};

#[derive(Clone, Copy, Default)]
struct Anchor {
    tick: f64,
    song: f64,
    looping: Option<Loop>,
}

impl Anchor {
    fn piece(&self, from: f64, to: f64) -> Piece {
        let mut origin = (self.tick, self.song);
        let mut cap = f64::INFINITY;
        let mut boundary = f64::INFINITY;
        if let Some(l) = self.looping.filter(|l| self.song < l.end) {
            cap = l.end;
            let first = self.tick + (cap - self.song);
            if from < first {
                boundary = first;
            } else {
                // Always compare in transport coordinates. Subtracting a
                // fractional seek from an exact wrap can lose one ULP.
                let width = cap - l.start;
                let wrap = |n: f64| first + n * width;
                let n = ((from - first) / width).floor();
                let cycle = n - f64::from(wrap(n) > from) + f64::from(wrap(n + 1.) <= from);
                origin = (wrap(cycle), l.start);
                boundary = wrap(cycle + 1.);
            }
        }
        Piece {
            from,
            to: to.min(boundary),
            boundary,
            origin,
            song: Piece::song_at(origin, from),
            cap,
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Piece {
    pub from: f64,
    pub to: f64,
    pub song: f64,
    pub cap: f64,
    boundary: f64,
    pub origin: (f64, f64),
}

impl Piece {
    fn song_at(origin: (f64, f64), from: f64) -> f64 {
        let song = origin.1 + (from - origin.0);
        // A projected integer breakpoint can invert to its immediate
        // neighbor. Restore it only on an exact forward match.
        if song.fract() != 0. && origin.0 + (song.round() - origin.1) == from {
            return song.round();
        }
        song
    }

    pub fn start_at(&mut self, from: f64) {
        self.from = from;
        self.song = Self::song_at(self.origin, from);
    }

    pub fn end(self) -> f64 {
        (self.song + (self.to - self.from)).min(self.cap)
    }

    /// Project relative to a stable seek or wrap. Reconstructing the
    /// origin at a moving block edge can shift an attack by a sample.
    pub fn transport(self, tick: f64) -> f64 {
        // A repeated loop end is excluded in song coordinates. Adding
        // its width to the previous wrap can round below the next wrap
        // and leave a spurious one-sample event or tempo segment. A
        // clipped release must also use the exact same boundary.
        if tick >= self.cap {
            return self.boundary;
        }
        self.origin.0 + (tick - self.origin.1)
    }

    pub fn tempo_index(self, steps: &[wubl_time::TempoStep]) -> usize {
        steps.partition_point(|step| self.transport(step.tick) <= self.from)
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
    // Keep this until the score is recycled. Edits can leave a fractional
    // release, seek or source origin alive after its original clip is gone.
    pub subticks: bool,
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
            subticks: false,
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

    pub fn position(&self, frame: f64) -> f64 {
        first_tick_at_or_after(self.segment, frame, self.rate).max(0.)
    }

    pub fn first(&self, frame: f64) -> f64 {
        self.position(frame).max(self.segment.tick0)
    }

    pub fn preceding(&self) -> Option<TempoSegment> {
        self.previous
            .iter()
            .rev()
            .copied()
            .find(|s| s.frame0 <= self.frontier)
    }

    /// First source position whose forward projection belongs at or after
    /// this frame. The musical grid still controls quantization and display.
    pub fn edge(&self, frame: f64) -> f64 {
        if !self.subticks {
            return self.position(frame);
        }
        Self::subtick(self.segment, self.rate, frame)
    }

    pub fn subtick(seg: TempoSegment, rate: f64, frame: f64) -> f64 {
        let before = |t| frame_at(seg, t, rate) < frame;
        if !before(0.) {
            return 0.;
        }
        let ticks = (frame - seg.frame0) * seg.bpm * PPQ / (rate * 60.);
        let estimate = seg.tick0 + ticks;
        let guess = if before(estimate) {
            estimate.next_up()
        } else {
            estimate
        };
        if guess > 0. && !before(guess) && before(guess.next_down()) {
            return guess;
        }
        // Cancellation near an anchor can cost more than one ULP. Positive
        // doubles sort by their bit patterns, so the search is bounded.
        let mut hi = first_tick_at_or_after(seg, frame, rate).to_bits();
        let mut lo = 0;
        while hi > lo + 1 {
            let mid = lo + (hi - lo) / 2;
            if before(f64::from_bits(mid)) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        f64::from_bits(hi)
    }

    pub fn pulses(
        &mut self,
        score: &Score,
        range: std::ops::Range<f64>,
        beats: &mut Vec<(f64, bool)>,
    ) {
        let from = range.start;
        let to = range.end;
        let groove = [Piece {
            from,
            to,
            song: from,
            cap: f64::INFINITY,
            boundary: f64::INFINITY,
            origin: (0., 0.),
        }];
        let windows = if self.song_from.is_infinite() {
            &groove[..]
        } else {
            self.map.pieces(from, to)
        };
        for p in windows {
            let candidates = if self.subticks {
                p.song.floor()..(p.end().ceil() + 1.).min(p.cap)
            } else {
                p.song..p.end()
            };
            for (tick, accent) in score.meter.pulses(candidates.start, candidates.end) {
                let at = p.transport(tick);
                if at >= p.from && at < p.to {
                    let frame = frame_at(self.segment, at, self.rate);
                    beats.push((frame, accent));
                }
            }
        }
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
        self.position(tick).song
    }

    pub fn position(&self, tick: f64) -> Piece {
        let i = self.anchors.partition_point(|a| a.tick <= tick);
        self.anchors[i.saturating_sub(1)].piece(tick, tick)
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
    while left < right {
        let piece = anchor.piece(left, right);
        if piece.to <= left {
            break;
        }
        left = piece.to;
        out.push(piece);
    }
}
