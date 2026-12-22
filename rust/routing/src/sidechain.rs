#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

const NONE: i16 = -1;
const LIVE: i16 = -2;

/// The first track in a loop keeps its choice. Each accepted track points
/// into a graph that is already acyclic. A live input ends the walk.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn sidechain_sources(raw: &[i16]) -> Vec<i16> {
    let mut edges = vec![NONE; raw.len()];
    for (track, &source) in raw.iter().enumerate() {
        if source == LIVE
            || ((source as usize) < edges.len() && !reaches(&edges, source as usize, track))
        {
            edges[track] = source;
        }
    }
    edges
}

fn reaches(edges: &[i16], mut from: usize, to: usize) -> bool {
    while from < edges.len() {
        if from == to {
            return true;
        }
        from = edges[from] as usize;
    }
    false
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn sidechain_choices(mut raw: Vec<i16>, track: usize) -> Vec<u8> {
    if let Some(edge) = raw.get_mut(track) {
        *edge = NONE;
    }
    let edges = sidechain_sources(&raw);
    (0..edges.len())
        .map(|from| u8::from(!reaches(&edges, from, track)))
        .collect()
}

struct Group {
    track: f64,
    t0: f64,
    token: u32,
    count: usize,
}

/// One token per distinct source block. Callbacks stay with the host and all
/// receive the same pre-fader Float32Array, even if a callback starts a chain.
#[derive(Default)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Subscriptions {
    groups: Vec<Group>,
    serial: u32,
    count: usize,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Subscriptions {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn wait(&mut self, track: f64, t0: f64) -> u32 {
        self.count += 1;
        if let Some(i) = self.position(track, t0) {
            self.groups[i].count += 1;
            return self.groups[i].token;
        }
        self.serial = self.serial.wrapping_add(1).max(1);
        self.groups.push(Group {
            track,
            t0,
            token: self.serial,
            count: 1,
        });
        self.serial
    }

    pub fn wants(&self, track: f64, t0: f64) -> bool {
        self.position(track, t0).is_some()
    }

    /// Remove first, then let the host enter arbitrary callbacks.
    pub fn settle(&mut self, track: f64, t0: f64) -> u32 {
        let Some(i) = self.position(track, t0) else {
            return 0;
        };
        let group = self.groups.remove(i);
        self.count -= group.count;
        group.token
    }

    pub fn pending(&self) -> usize {
        self.count
    }

    /// Snapshot keys in subscription order. Re-entrant callbacks may deliver
    /// another key or create a fresh subscription for the same block.
    pub fn matching(&self, track: Option<f64>, before: Option<f64>) -> Vec<f64> {
        self.groups
            .iter()
            .filter(|g| track.is_none_or(|t| g.track == t) && before.is_none_or(|f| g.t0 < f))
            .flat_map(|g| [g.track, g.t0])
            .collect()
    }
}

impl Subscriptions {
    fn position(&self, track: f64, t0: f64) -> Option<usize> {
        self.groups
            .iter()
            .position(|g| g.track == track && g.t0 == t0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cycles_live_fanout_missing_and_reselecting() {
        let raw = [1, 2, 0, LIVE, 0, 5, NONE, 8];
        assert_eq!(
            sidechain_sources(&raw),
            [1, 2, NONE, LIVE, 0, NONE, NONE, NONE]
        );
        assert_eq!(sidechain_choices(raw.to_vec(), 0), [0, 0, 0, 1, 0, 1, 1, 1]);
        assert_eq!(sidechain_choices(vec![1, NONE], 0), [0, 1]);
        assert_eq!(sidechain_choices(vec![1, NONE], 5), [1, 1]);
    }

    #[test]
    fn exactly_once_in_insertion_order_with_long_clocks_and_reentry() {
        let mut s = Subscriptions::new();
        let t = 2_f64.powi(35);
        let first = s.wait(1., t);
        s.wait(2., 0.);
        assert_eq!(first, s.wait(1., t));
        s.wait(1., t + 512.);
        assert_eq!(s.pending(), 4);
        assert!(s.wants(1., t));
        assert!(!s.wants(2., t));
        assert_eq!(s.matching(Some(1.), None), [1., t, 1., t + 512.]);
        assert_eq!(s.matching(None, Some(t)), [2., 0.]);
        assert_eq!(s.settle(1., t), first);
        assert_eq!(s.settle(1., t), 0);
        assert_ne!(s.wait(1., t), first);
        assert_eq!(s.pending(), 3);
        assert_eq!(s.matching(None, None), [2., 0., 1., t + 512., 1., t]);
    }
}
