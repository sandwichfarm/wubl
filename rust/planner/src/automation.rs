//! Automation shares transport windows with notes. Sample at every curve
//! breakpoint, at the window edge and on the 1/64 grid, suppressing repeats.

use crate::clock::Piece;
use crate::score::Score;
use crate::states::States;
use crate::{Base, Id};
use wubl_time::{PPQ, TempoSegment, frame_at};

const STEP: f64 = PPQ / 16.0;

#[derive(Clone, Copy)]
struct Point {
    tick: f64,
    value: f64,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Default)]
pub struct Curve(Vec<Point>);

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
impl Curve {
    #[cfg_attr(
        target_arch = "wasm32",
        wasm_bindgen::prelude::wasm_bindgen(constructor)
    )]
    pub fn new(data: &[f64]) -> Self {
        Self(
            data.as_chunks::<2>()
                .0
                .iter()
                .map(|p| Point {
                    tick: p[0],
                    value: p[1],
                })
                .collect(),
        )
    }

    pub fn at(&self, tick: f64) -> f64 {
        self.before(self.after(tick), tick)
    }
}

impl Curve {
    fn after(&self, tick: f64) -> usize {
        self.0.partition_point(|p| p.tick <= tick)
    }

    fn before(&self, index: usize, tick: f64) -> f64 {
        if index == 0 {
            return self.0.first().map_or(0., |p| p.value);
        }
        let a = self.0[index - 1];
        match self.0.get(index) {
            Some(b) => a.value + (b.value - a.value) * (tick - a.tick) / (b.tick - a.tick),
            None => a.value,
        }
    }

    fn sample(&self, piece: Piece, at_start: bool, mut emit: impl FnMut(f64, f64)) {
        // The short interval before the first transport grid sample can
        // contain a real breakpoint. Seek just before it, then use the
        // forward map to decide which side of the physical edge owns it.
        let mut tick = if at_start {
            piece.song
        } else {
            piece.song.floor() - 1.
        };
        let mut index = self.after(tick);
        if at_start {
            emit(piece.from, self.before(index, tick));
        }
        let mut grid = ((tick / STEP).floor() + 1.) * STEP;
        loop {
            let point = self.0.get(index).map_or(f64::INFINITY, |p| p.tick);
            let next = grid.min(point);
            let at = piece.transport(next);
            if next <= tick || at >= piece.to {
                break;
            }
            tick = next;
            if tick == grid {
                grid += STEP;
            }
            if tick == point {
                index += 1;
            }
            if at >= piece.from {
                emit(at, self.before(index, tick));
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) struct Target {
    pub device: Id,
    pub param: Id,
}

enum Owner {
    Track(usize),
    Return,
    Unbound,
}

#[derive(Clone, Copy)]
enum Playback {
    Silent,
    Full,
    Until(f64),
    From(f64),
}

impl Playback {
    fn restrict(self, piece: &mut Piece) -> bool {
        match self {
            Self::Until(at) => piece.to = piece.to.min(at),
            Self::From(at) if at >= piece.to => return false,
            Self::From(at) if at > piece.from => piece.start_at(at),
            _ => {}
        }
        piece.from < piece.to
    }
}

struct Lane {
    target: Target,
    strip: Id,
    owner: Owner,
    playback: Playback,
    curve: Curve,
    previous: Option<usize>,
}

impl Lane {
    fn bind(&mut self, score: &Score) {
        let device = self.target.device;
        let track = score.tracks.iter().position(|t| {
            if self.strip != 0 {
                t.info.id == self.strip
            } else {
                t.info.instrument == Some(device) || t.info.effects.contains(&device)
            }
        });
        self.owner = match track {
            Some(i) => Owner::Track(i),
            None if self.strip != 0 && score.returns.contains(&self.strip) => Owner::Return,
            _ => Owner::Unbound,
        };
    }

    fn playback(&self, tracks: &States, to: f64) -> Playback {
        let state = match self.owner {
            Owner::Track(i) => &tracks[i],
            Owner::Return => return Playback::Full,
            Owner::Unbound => return Playback::Silent,
        };
        let mut active = state.timeline;
        if let Some(q) = state.queued.filter(|q| q.at < to) {
            // The original whole-tick scheduler applies a queued change
            // to automation for the whole window. Preserve that sound.
            if active != q.timeline && q.fractional {
                return if active {
                    Playback::Until(q.at)
                } else {
                    Playback::From(q.at)
                };
            }
            active = q.timeline;
        }
        if active {
            Playback::Full
        } else {
            Playback::Silent
        }
    }
}

/// Device automation has no sample or note payload. A dense lane can emit
/// thousands of these per second, so keep its reusable buffers compact.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ParamEvent {
    pub t: f64,
    pub param: Id,
    pub value: f64,
}

/// Keep device insertion order and retain each channel's buffer between blocks.
/// The dense index is the adapter's small integer ID, never a project string.
#[derive(Default)]
pub(crate) struct Channels {
    order: Vec<Id>,
    lists: Vec<Vec<ParamEvent>>,
}

impl Channels {
    pub fn iter(&self) -> impl ExactSizeIterator<Item = (Id, &[ParamEvent])> {
        self.order
            .iter()
            .map(|&id| (id, self.lists[id as usize].as_slice()))
    }

    pub fn push(&mut self, target: Target, t: f64, value: f64) {
        let i = target.device as usize;
        if self.lists.len() <= i {
            self.lists.resize_with(i + 1, Vec::new);
        }
        let list = &mut self.lists[i];
        if list.is_empty() {
            self.order.push(target.device);
        }
        list.push(ParamEvent {
            t,
            param: target.param,
            value,
        });
    }

    pub fn sort(&mut self) {
        for &id in &self.order {
            // Manual input precedes automation on the same frame.
            self.lists[id as usize].sort_by(|a, b| a.t.total_cmp(&b.t));
        }
    }

    pub fn clear(&mut self) {
        for id in self.order.drain(..) {
            self.lists[id as usize].clear();
        }
    }
}

#[derive(Default)]
pub(crate) struct Automation {
    lanes: Vec<Lane>,
    last: Vec<(Target, f64)>,
    pending: Vec<(Target, f64)>,
}

pub(crate) struct Interval<'a> {
    pub pieces: &'a [Piece],
    pub grid: bool,
    pub segment: TempoSegment,
    pub rate: f64,
}

impl Automation {
    pub fn has_values(&self) -> bool {
        !self.pending.is_empty() || !self.last.is_empty()
    }

    pub fn load(&mut self, mut data: &[f64]) {
        let mut index = 0;
        while let Some((head, tail)) = data.split_at_checked(4) {
            let count = (head[3] as usize).saturating_mul(2).min(tail.len());
            let target = Target {
                device: head[0] as Id,
                param: head[1] as Id,
            };
            let strip = head[2] as Id;
            if let Some(lane) = self.lanes.get_mut(index) {
                // Negative point counts retain an immutable curve across edits.
                if head[3] >= 0. {
                    lane.curve = Curve::new(&tail[..count]);
                }
                lane.target = target;
                lane.strip = strip;
                lane.previous = None;
            } else {
                self.lanes.push(Lane {
                    target,
                    strip,
                    owner: Owner::Unbound,
                    playback: Playback::Silent,
                    curve: Curve::new(&tail[..count]),
                    previous: None,
                });
            }
            data = &tail[count..];
            index += 1;
        }
        self.lanes.truncate(index);
    }

    pub fn bind(&mut self, score: &Score) {
        for lane in &mut self.lanes {
            lane.bind(score);
        }
    }

    pub fn reset(&mut self) {
        self.last.clear();
        for lane in &mut self.lanes {
            lane.previous = None;
        }
    }

    pub fn finish(&mut self, base: Base<'_>) {
        for &(target, value) in &self.last {
            if let Some(initial) = base.value(target.device, target.param)
                && value != initial
            {
                self.pending.push((target, initial));
            }
        }
        self.reset();
    }

    pub fn value(&self, target: Target) -> Option<f64> {
        self.last.iter().find(|p| p.0 == target).map(|p| p.1)
    }

    pub fn enqueue(&mut self, device: Id, param: Id, value: f64) {
        self.pending.push((Target { device, param }, value));
    }

    pub fn discard(&mut self, device: Id) {
        self.pending.retain(|p| p.0.device != device);
    }

    pub fn begin(&mut self, t: f64, channels: &mut Channels) {
        for (target, value) in self.pending.drain(..) {
            channels.push(target, t, value);
        }
    }

    // Track rendering consumes queued launches. Take ownership bounds
    // first so an edit inside the block cannot rewrite its earlier samples.
    pub fn prepare(&mut self, tracks: &States, to: f64) {
        for lane in &mut self.lanes {
            lane.playback = lane.playback(tracks, to);
        }
    }

    pub fn render(&mut self, window: Interval<'_>, out: &mut Channels) {
        for lane in &mut self.lanes {
            if lane.curve.0.is_empty() || matches!(lane.playback, Playback::Silent) {
                continue;
            }
            for mut piece in window.pieces.iter().copied() {
                if !lane.playback.restrict(&mut piece) {
                    continue;
                }
                let target = lane.target;
                let mut previous = lane.previous;
                let at_start = window.grid
                    || piece.from == piece.origin.0
                    || matches!(lane.playback, Playback::From(at) if at == piece.from);
                lane.curve.sample(piece, at_start, |tick, value| {
                    let i = *previous.get_or_insert_with(|| slot(&mut self.last, target));
                    if self.last[i].1 != value {
                        self.last[i].1 = value;
                        out.push(target, frame_at(window.segment, tick, window.rate), value);
                    }
                });
                lane.previous = previous;
            }
        }
    }
}

fn slot(last: &mut Vec<(Target, f64)>, target: Target) -> usize {
    if let Some(i) = last.iter().position(|p| p.0 == target) {
        return i;
    }
    last.push((target, f64::NAN));
    last.len() - 1
}
