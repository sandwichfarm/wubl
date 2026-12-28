//! Run the same public commands as the host. A 1920 Hz test clock at
//! 120 BPM maps one transport tick to one frame unless specified otherwise.

mod automation;
mod automation_boundary;
mod notes;
mod preview;
mod projection;
mod resume;
mod scenes;
mod subticks;
mod time;
mod torus;

use crate::*;
use wubl_sample::{AudioClip, KeyZone, Keymap};
use wubl_time::MeterPoint;

fn revision(count: usize) -> Revision {
    let tracks = (0..count)
        .map(|index| TrackPatch {
            index,
            id: 10 + index as u32,
            instrument: Some(1 + index as u32),
            effects: vec![20 + index as u32],
            slots: 4,
            ..TrackPatch::default()
        })
        .collect();
    Revision {
        bpm: 120.,
        count,
        tracks,
        follows: Some(vec![None; 4]),
        returns: Some(vec![30]),
        ..Revision::default()
    }
}

fn session(frames: f64, tracks: usize) -> Planner {
    let mut p = Planner::new(1920., frames);
    p.revise(revision(tracks));
    p
}

fn plain(length: f64) -> ClipInfo {
    ClipInfo {
        length,
        ..ClipInfo::default()
    }
}

fn clip(p: &mut Planner, slot: i32, pitch: f64) {
    p.set_clip(0, slot, Some(plain(960.)), &[0., 64., pitch, 0.75, 0.]);
}

fn meter(beats: f64, unit: f64) -> MeterPoint {
    MeterPoint {
        bar: 1.,
        beats,
        unit,
        groups: None,
    }
}

fn keymap() -> Keymap {
    let zone = KeyZone {
        sample: 77,
        gain: 0.25,
        lo: 30.,
        hi: 90.,
        root: 60.,
        start: 200.,
        frames: 500.,
        tune: 25.,
        vlo: 0.,
        vhi: 1.,
        reverse: true,
    };
    Keymap {
        zones: vec![zone.clone(), KeyZone { sample: 78, ..zone }],
        random: false,
    }
}

fn audio() -> AudioClip {
    AudioClip {
        sample: 55,
        start: 100.,
        frames: 1000.,
        gain: 0.5,
        bpm: 120.,
        reverse: false,
        warp: false,
        slices: vec![0., 250.],
        stretched: None,
    }
}

fn base(device: Id, param: Id) -> Option<f64> {
    (device == 1 && param == 50).then_some(0.25)
}

fn next(p: &mut Planner) -> &Block {
    p.plan(true, false, &base)
}

fn events(p: &mut Planner) -> Vec<(f64, Payload)> {
    next(p).notes[0].iter().map(|e| (e.t, e.payload)).collect()
}

fn samples(events: &[Event]) -> Vec<u32> {
    events
        .iter()
        .filter_map(|e| {
            if let Payload::Zone(_, zone) = e.payload {
                Some(zone.sample)
            } else {
                None
            }
        })
        .collect()
}
