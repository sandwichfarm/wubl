//! The playback projection excludes PCM, UI state, and opaque module data.
//! Replace only the rows and lanes that changed, without resetting transport.

use crate::{Id, Planner};
use serde::Deserialize;
use wubl_sample::{AudioClip, Keymap};
use wubl_time::{MeterMap, MeterPoint, TempoPoint, TempoStep, compile_tempo, meter_bar};

#[derive(Clone, Copy, PartialEq, Deserialize)]
pub struct Loop {
    pub start: f64,
    pub end: f64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Next,
    Prev,
    First,
    Any,
    Again,
    Stop,
}

#[derive(Clone, Copy, Deserialize)]
pub struct Follow {
    pub bars: f64,
    pub action: Action,
    pub chance: Option<f64>,
}

#[derive(Deserialize)]
pub struct Pattern {
    pub once: bool,
    pub ticks: Vec<f64>,
}

#[derive(Deserialize, Default)]
pub struct ClipInfo {
    pub length: f64,
    pub meter: Option<MeterPoint>,
    pub audio: Option<AudioClip>,
    pub pattern: Option<Pattern>,
}

#[derive(Deserialize, Default)]
pub struct TrackPatch {
    pub index: usize,
    pub id: Id,
    pub instrument: Option<Id>,
    #[serde(default)]
    pub unnamed: bool,
    pub effects: Vec<Id>,
    pub torus: bool,
    pub keymap: Option<Keymap>,
    pub slots: usize,
}

#[derive(Deserialize, Default)]
pub struct Revision {
    pub bpm: f64,
    pub swing: f64,
    pub quantum: f64,
    pub looping: Option<Loop>,
    pub count: usize,
    pub follows: Option<Vec<Option<Follow>>>,
    pub returns: Option<Vec<Id>>,
    pub meters: Option<Vec<MeterPoint>>,
    pub tempo: Option<Vec<TempoPoint>>,
    pub tracks: Vec<TrackPatch>,
}

pub(crate) struct Score {
    pub bpm: f64,
    pub swing: f64,
    pub quantum: f64,
    pub looping: Option<Loop>,
    pub follows: Vec<Option<Follow>>,
    pub returns: Vec<Id>,
    pub tracks: Vec<Track>,
    pub meter: MeterMap,
    pub has_meter: bool,
    pub steps: Vec<TempoStep>,
    tempo: Vec<TempoPoint>,
    lane_revision: u64,
}

#[derive(Default)]
pub(crate) struct Track {
    pub info: TrackPatch,
    pub slots: Vec<Option<Box<Clip>>>,
    pub lane: Vec<Region>,
    pub generation: u64,
}

/// Slot-backed regions stay small, even on a lane with thousands of entries.
#[derive(Default)]
pub(crate) struct Region {
    pub id: Id,
    pub slot: usize,
    pub start: f64,
    pub end: f64,
    pub offset: f64,
    pub clip: Option<Box<Clip>>,
}

pub(crate) struct Clip {
    pub info: ClipInfo,
    pub notes: Vec<Note>,
    pub ordered: bool,
    pub cursor: std::cell::Cell<usize>,
}

pub(crate) struct Note {
    pub tick: f64,
    pub dur: f64,
    pub pitch: f64,
    pub vel: f64,
    pub effects: Box<[(i32, f64)]>,
}

impl Clip {
    // Each note occupies five numbers followed by id/value pairs. Negative
    // IDs are parameter locks. Scan once to allow binary search on long clips.
    fn read(info: ClipInfo, mut data: &[f64]) -> Self {
        let mut notes = Vec::with_capacity(data.len() / 5);
        let mut ordered = true;
        let mut last = f64::NEG_INFINITY;
        while let Some((head, tail)) = data.split_at_checked(5) {
            let count = (head[4] as usize).saturating_mul(2).min(tail.len());
            let effects = tail[..count]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|p| (p[0] as i32, p[1]))
                .collect();
            // Older signed projects can carry fractional ticks. Apply the
            // editor's integer grid once to the playback score only. Preserve
            // invalid starts so negative notes stay silent after rounding.
            let tick = if head[0] >= 0. && head[0] < info.length {
                head[0].round().min(info.length - 1.)
            } else {
                head[0]
            };
            notes.push(Note {
                tick,
                dur: if head[1] > 0. {
                    head[1].round().max(1.)
                } else {
                    head[1]
                },
                pitch: head[2],
                vel: head[3],
                effects,
            });
            ordered &= last <= tick;
            last = tick;
            data = &tail[count..];
        }
        Self {
            info,
            notes,
            ordered,
            cursor: std::cell::Cell::new(0),
        }
    }
}

impl Default for Score {
    fn default() -> Self {
        Self {
            bpm: 0.0,
            swing: 0.0,
            quantum: 0.0,
            looping: None,
            follows: Vec::new(),
            returns: Vec::new(),
            tracks: Vec::new(),
            meter: MeterMap::new(&[]),
            has_meter: false,
            steps: Vec::new(),
            tempo: Vec::new(),
            lane_revision: 0,
        }
    }
}

impl Track {
    // Imported empty device IDs can play notes and previews but cannot own locks.
    pub fn lock_device(&self) -> Option<Id> {
        self.info.instrument.filter(|_| !self.info.unnamed)
    }

    pub fn slot(&self, row: usize) -> Option<&Clip> {
        self.slots.get(row)?.as_deref()
    }

    pub fn clip<'a>(&'a self, region: &'a Region) -> Option<&'a Clip> {
        region.clip.as_deref().or_else(|| self.slot(region.slot))
    }

    pub fn region_at(&self, tick: f64) -> usize {
        self.lane.partition_point(|r| r.end <= tick)
    }
}

impl Score {
    pub fn scene_length(&self, row: usize, song: f64) -> f64 {
        let meter = self
            .tracks
            .iter()
            .find_map(|t| t.slot(row)?.info.meter.as_ref());
        meter_bar(meter.unwrap_or_else(|| self.meter.meter(song)))
    }
}

impl Planner {
    pub fn revise(&mut self, update: Revision) {
        let score = &mut self.score;
        let rebind = score.tracks.len() != update.count
            || update.returns.is_some()
            || !update.tracks.is_empty();
        if let Some(meters) = update.meters {
            score.has_meter = !meters.is_empty();
            score.meter = MeterMap::new(&meters);
        }
        if score.bpm != update.bpm || update.tempo.is_some() {
            if let Some(points) = update.tempo {
                score.tempo = points;
            }
            score.steps = compile_tempo(&score.tempo, update.bpm);
        }
        if let Some(follows) = update.follows {
            score.follows = follows;
        }
        if let Some(returns) = update.returns {
            score.returns = returns;
        }
        if self.clock.segment.bpm == 0.0 {
            self.clock.segment.bpm = update.bpm;
            // Direct edits can be replaced again before the next dispatch.
            // Only construction and explicit track remaps move states eagerly.
            self.tracks.resize(update.count);
        }
        score.bpm = update.bpm;
        score.swing = update.swing;
        score.quantum = if update.quantum > 0. {
            update.quantum.round().max(1.)
        } else {
            update.quantum
        };
        score.looping = update.looping;
        score.tracks.resize_with(update.count, Track::default);
        for patch in update.tracks {
            let track = &mut score.tracks[patch.index];
            track.slots.resize_with(patch.slots, || None);
            track.info = patch;
        }
        if rebind {
            self.automation.bind(score);
        }
    }

    /// Nonnegative addresses select a Groove slot. A negative address is
    /// the bitwise complement of a timeline region index.
    pub fn set_clip(&mut self, track: usize, address: i32, info: Option<ClipInfo>, notes: &[f64]) {
        let track = &mut self.score.tracks[track];
        let value = info.map(|info| Box::new(Clip::read(info, notes)));
        if address < 0 {
            track.lane[(!address) as usize].clip = value;
        } else {
            track.slots[address as usize] = value;
        }
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
impl Planner {
    /// Rebuild the score's string tables only after the transport and live
    /// queue no longer need old names. Slot history, takes, clock and position
    /// have no string IDs. The last returned block was already snapshotted.
    pub fn recycle_score(&mut self) -> bool {
        if self.playing() || self.automation.has_values() || self.tracks.iter().any(|s| s.has_ids())
        {
            return false;
        }
        self.score = Score::default();
        self.automation = Default::default();
        self.block = Default::default();
        true
    }

    /// Keep a region's own material in place when only its geometry changes.
    /// The host explicitly clears a removed inline clip with set_clip.
    pub fn lane(&mut self, track: usize, rows: &[f64]) {
        let spec = &mut self.score.tracks[track];
        self.score.lane_revision += 1;
        spec.generation = self.score.lane_revision;
        let (rows, _) = rows.as_chunks::<5>();
        spec.lane.resize_with(rows.len(), Region::default);
        for (region, row) in spec.lane.iter_mut().zip(rows) {
            let id = row[0] as Id;
            if id != region.id {
                region.clip = None;
            }
            region.id = id;
            region.slot = row[1] as usize;
            region.start = row[2];
            region.end = row[2] + row[3];
            region.offset = row[4];
        }
    }

    pub fn automation(&mut self, data: &[f64]) {
        self.automation.load(data);
        self.automation.bind(&self.score);
    }
}
