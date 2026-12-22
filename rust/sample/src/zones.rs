use crate::{ROOT_NOTE, SAMPLE_RATE, SLICE_NOTE, at_least_one};
use serde::Deserialize;
use std::collections::HashMap;
use wubl_time::js_round;

#[derive(Clone, Debug, Deserialize)]
pub struct AudioClip {
    pub sample: u32,
    pub start: f64,
    pub frames: f64,
    /// Linear gain computed once when compiling the project.
    #[serde(default = "unity")]
    pub gain: f64,
    pub bpm: f64,
    #[serde(default)]
    pub reverse: bool,
    #[serde(default)]
    pub warp: bool,
    #[serde(default)]
    pub slices: Vec<f64>,
    pub stretched: Option<Stretched>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Stretched {
    pub sample: u32,
    pub bpm: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct KeyZone {
    pub sample: u32,
    #[serde(default)]
    pub start: f64,
    pub frames: f64,
    pub root: f64,
    #[serde(default)]
    pub tune: f64,
    pub lo: f64,
    pub hi: f64,
    #[serde(default)]
    pub vlo: f64,
    #[serde(default = "unity")]
    pub vhi: f64,
    /// Linear gain, as for AudioClip.
    #[serde(default = "unity")]
    pub gain: f64,
    #[serde(default)]
    pub reverse: bool,
}

fn unity() -> f64 {
    1.0
}

#[derive(Clone, Debug, Deserialize)]
pub struct Keymap {
    pub zones: Vec<KeyZone>,
    #[serde(default)]
    pub random: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Zone {
    pub sample: u32,
    pub start: f64,
    pub frames: f64,
    pub semis: f64,
    pub gain: f64,
    pub reverse: bool,
}

/// A missing or stale offline stretch never delays playback.
pub fn zone_for(clip: &AudioClip, pitch: f64, song_bpm: f64, sample_rate: f64) -> Option<Zone> {
    let (lo, hi, semis) = if clip.slices.len() > 1 {
        let slice = pitch - SLICE_NOTE;
        if slice < 0.0 || slice >= clip.slices.len() as f64 {
            return None;
        }
        let i = slice as usize;
        let lo = if slice == i as f64 {
            clip.slices[i]
        } else {
            f64::NAN
        };
        (
            lo,
            clip.slices.get(i + 1).copied().unwrap_or(clip.frames),
            0.0,
        )
    } else {
        (0.0, clip.frames, pitch - ROOT_NOTE)
    };

    let stretched = clip
        .stretched
        .as_ref()
        .filter(|s| clip.warp && (s.bpm - song_bpm).abs() < 1e-6);
    let speed = stretched.map_or(1.0, |s| clip.bpm / s.bpm) * (sample_rate / SAMPLE_RATE);
    Some(Zone {
        sample: stretched.map_or(clip.sample, |s| s.sample),
        start: js_round((clip.start + lo) * speed),
        frames: at_least_one((hi - lo) * speed),
        semis,
        gain: clip.gain,
        reverse: clip.reverse,
    })
}

impl KeyZone {
    pub(crate) fn covers(&self, pitch: f64, velocity: f64) -> bool {
        pitch >= self.lo && pitch <= self.hi && velocity >= self.vlo && velocity <= self.vhi
    }

    pub(crate) fn play(&self, pitch: f64, sample_rate: f64) -> Zone {
        let ratio = sample_rate / SAMPLE_RATE;
        Zone {
            sample: self.sample,
            start: js_round(self.start * ratio),
            frames: at_least_one(self.frames * ratio),
            semis: pitch - self.root - self.tune / 100.0,
            gain: self.gain,
            reverse: self.reverse,
        }
    }
}

/// Match the original double-precision multiply/add followed by ToInt32,
/// Math.imul and unsigned shifts. Keep the low bits for long running sessions.
fn mix(turn: f64, pitch: f64) -> u32 {
    let value = turn * 374_761_393.0 + pitch * 668_265_263.0;
    let bits = (value % 4_294_967_296.0) as i64 as u32;
    let h = (bits ^ (bits >> 13)).wrapping_mul(1_274_126_177);
    h ^ (h >> 16)
}

pub(crate) fn alternative(turn: f64, pitch: f64, random: bool, count: usize) -> usize {
    if random {
        mix(turn, pitch) as usize % count
    } else {
        (turn % count as f64) as usize
    }
}

/// Positions belong to sets of matching indices, even when different pitches
/// or velocities reach the same set. A set is allocated only on first use.
#[derive(Clone, Debug, Default)]
pub struct RoundRobin {
    turns: HashMap<Vec<usize>, f64>,
    candidates: Vec<usize>,
}

impl RoundRobin {
    pub fn clear(&mut self) {
        self.turns.clear();
        self.candidates.clear();
    }

    fn next(&mut self, pitch: f64, random: bool) -> usize {
        let turn = match self.turns.get_mut(self.candidates.as_slice()) {
            Some(n) => {
                let turn = *n;
                *n += 1.0;
                turn
            }
            None => {
                self.turns.insert(self.candidates.clone(), 1.0);
                0.0
            }
        };
        self.candidates[alternative(turn, pitch, random, self.candidates.len())]
    }
}

pub fn keymap_zone(
    map: &Keymap,
    pitch: f64,
    velocity: f64,
    rr: &mut RoundRobin,
    sample_rate: f64,
) -> Option<Zone> {
    let mut matched = map
        .zones
        .iter()
        .enumerate()
        .filter(|(_, z)| z.covers(pitch, velocity));
    let (first, zone) = matched.next()?;
    let Some((second, _)) = matched.next() else {
        return Some(zone.play(pitch, sample_rate));
    };
    rr.candidates.clear();
    rr.candidates.extend([first, second]);
    rr.candidates.extend(matched.map(|(i, _)| i));
    Some(map.zones[rr.next(pitch, map.random)].play(pitch, sample_rate))
}
