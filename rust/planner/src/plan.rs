//! A block borrows no JS data. Return a narrow, contiguous projection of the
//! completed plan. The JS adapter snapshots it before any dispatch or await.

use crate::automation::Channels;
use crate::{Event, Id, ParamEvent, Planner};

#[derive(Default)]
pub struct Block {
    pub t0: f64,
    pub frames: f64,
    pub bpm: f64,
    pub playing: bool,
    pub(crate) check_hold: bool,
    pub notes: Vec<Vec<Event>>,
    pub beats: Vec<(f64, bool)>,
    pub song: Vec<(f64, f64)>,
    pub timeline: Vec<bool>,
    pub(crate) params: Channels,
}

impl Block {
    pub fn params(&self) -> impl ExactSizeIterator<Item = (Id, &[ParamEvent])> {
        self.params.iter()
    }

    pub(crate) fn begin(&mut self, t0: f64, frames: f64, count: usize) {
        self.t0 = t0;
        self.frames = frames;
        self.notes.resize_with(count, Vec::new);
        for list in &mut self.notes {
            list.clear();
        }
        self.params.clear();
        self.beats.clear();
        self.song.clear();
        self.timeline.clear();
    }

    fn pack(&self, out: &mut Vec<f64>) {
        out.clear();
        out.extend([
            self.t0,
            self.frames,
            self.bpm,
            // 0 stopped, 1 playing, 2 playing with host recorder to check.
            if self.check_hold {
                2.
            } else {
                f64::from(self.playing)
            },
            self.notes.len() as f64,
            self.params().len() as f64,
            self.beats.len() as f64,
            self.song.len() as f64,
        ]);
        for (list, &timeline) in self.notes.iter().zip(&self.timeline) {
            out.extend([f64::from(timeline), list.len() as f64]);
            for event in list {
                event.pack(out);
            }
        }
        for (id, list) in self.params() {
            out.extend([id as f64, list.len() as f64]);
            for event in list {
                out.extend([event.t, event.param as f64, event.value]);
            }
        }
        for &(frame, accent) in &self.beats {
            out.extend([frame, f64::from(accent)]);
        }
        for &(frame, tick) in &self.song {
            out.extend([frame, tick]);
        }
    }
}

impl Planner {
    pub fn packed_block(&mut self) -> &[f64] {
        self.block.pack(&mut self.packed);
        &self.packed
    }
}
