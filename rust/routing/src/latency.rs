use crate::{
    GroupTree,
    rings::{Rings, bit, is_return, send_index},
};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_mixer::{MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS};

/// Arrival is the latest input to each sum. Chain latency starts at that
/// arrival. Lagging edges are compensated independently, including sends.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Latency {
    arrival: [i32; RINGS],
    out: [i32; RINGS],
    sends: [i32; RING_TRACKS * RING_RETURNS],
    total: i64,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl GroupTree {
    pub fn latency(&self, chain: &[i32], sends: &[u8], returns: usize) -> Latency {
        let mut delays = Latency {
            arrival: [0; RINGS],
            out: [0; RINGS],
            sends: [0; RING_TRACKS * RING_RETURNS],
            total: 0,
        };
        let mut inputs = [0; RINGS];
        for track in 0..self.tracks {
            inputs[self.out[track] as usize] |= bit(track);
            let mask = sends.get(track).copied().unwrap_or(0);
            for r in Rings(mask.into()) {
                inputs[RING_TRACKS + r] |= bit(track);
            }
        }
        for &g in &self.groups {
            delays.align(chain, g as usize, Rings(inputs[g as usize]));
        }
        for ring in RING_TRACKS..RING_TRACKS + returns.min(RING_RETURNS) {
            delays.align(chain, ring, Rings(inputs[ring]));
            inputs[MASTER_RING] |= bit(ring);
        }
        delays.total = delays.align(chain, MASTER_RING, Rings(inputs[MASTER_RING]));
        delays
    }
}

impl Latency {
    fn align(&mut self, chain: &[i32], bus: usize, inputs: Rings) -> i64 {
        // The studio stores counts as Int32, but adds them as JS numbers.
        let done = |i: usize, arrival: &[i32]| i64::from(arrival[i]) + i64::from(chain[i]);
        let latest = inputs.map(|i| done(i, &self.arrival)).fold(0, i64::max);
        self.arrival[bus] = latest as i32;
        let time = if bus == MASTER_RING {
            latest
        } else {
            i64::from(self.arrival[bus])
        };
        for source in inputs {
            let delay = (time - done(source, &self.arrival)) as i32;
            if is_return(bus) {
                self.sends[send_index(source, bus)] = delay;
            } else {
                self.out[source] = delay;
            }
        }
        latest
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Latency {
    pub fn arrival(&self) -> Vec<i32> {
        self.arrival.to_vec()
    }

    pub fn out(&self) -> Vec<i32> {
        self.out.to_vec()
    }

    pub fn sends(&self) -> Vec<i32> {
        self.sends.to_vec()
    }

    pub fn total(&self) -> f64 {
        self.total as f64
    }

    pub fn any(&self) -> bool {
        self.out.iter().chain(&self.sends).any(|&v| v > 0)
    }
}
