use crate::rings::{Rings, bit};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_mixer::{MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS};

const MASTER: i16 = MASTER_RING as i16;

/// ID lookup happens once at the project boundary. Before normalization a
/// hand-edited route can point into a loop, even if it is outside that loop.
fn output(raw: &[i16], group: &[u8], track: usize) -> i16 {
    let candidate = raw[track];
    if group.get(candidate as usize).copied().unwrap_or(0) == 0 {
        return MASTER;
    }
    let mut seen = 1u64 << track;
    let mut current = candidate as usize;
    while let Some(&next) = raw.get(current) {
        let bit = 1u64 << current;
        if seen & bit != 0 {
            return MASTER;
        }
        seen |= bit;
        current = next as usize;
    }
    candidate
}

/// Shared group forest for the picker, gains, bus plan and compensation.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct GroupTree {
    pub(crate) out: [i16; RING_TRACKS],
    pub(crate) groups: Vec<u8>,
    pub(crate) tracks: usize,
    ancestors: [u64; RING_TRACKS],
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl GroupTree {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(raw: &[i16], group: &[u8]) -> Self {
        let tracks = raw.len().min(RING_TRACKS).min(group.len());
        let mut out = [MASTER; RING_TRACKS];
        let mut ancestors = [0; RING_TRACKS];
        let mut groups = Vec::new();
        for i in 0..tracks {
            out[i] = output(&raw[..tracks], &group[..tracks], i);
            if group[i] != 0 {
                groups.push(i as u8);
            }
        }
        for i in 0..tracks {
            let mut k = out[i] as usize;
            while k != MASTER_RING {
                ancestors[i] |= 1u64 << k;
                k = out[k] as usize;
            }
        }
        groups.sort_by_key(|&g| std::cmp::Reverse(ancestors[g as usize].count_ones()));
        Self {
            out,
            groups,
            tracks,
            ancestors,
        }
    }

    pub fn output(&self, track: usize) -> i16 {
        self.out.get(track).copied().unwrap_or(MASTER)
    }

    pub fn outputs(&self) -> Vec<i16> {
        self.out.to_vec()
    }

    pub fn depth(&self, track: usize) -> u32 {
        self.ancestors.get(track).copied().unwrap_or(0).count_ones()
    }

    pub fn children(&self, group: usize) -> Vec<u8> {
        (0..self.tracks)
            .filter(|&i| self.out[i] as usize == group)
            .map(|i| i as u8)
            .collect()
    }

    pub fn choices(&self, track: usize) -> Vec<u8> {
        if track >= self.tracks {
            return Vec::new();
        }
        let mut result: Vec<_> = self
            .groups
            .iter()
            .copied()
            .filter(|&g| {
                let index = g as usize;
                index != track && self.ancestors[index] & (1 << track) == 0
            })
            .collect();
        result.sort_unstable();
        result
    }

    /// Sends use one bit per return. A return with no current feed may still
    /// be running an effect tail or have a future send automation point.
    pub fn plan(&self, automation: &[u8], sends: &[u8], tails: &[u8], master_fx: bool) -> Layout {
        let mut direct = [0; RINGS];
        let mut master_ring = master_fx;
        for (i, flag) in direct.iter_mut().enumerate().take(self.tracks) {
            if self.out[i] == MASTER {
                *flag = u8::from(!master_fx && automation[i] == 0);
                master_ring |= *flag == 0;
            }
        }
        let sending = sends.iter().fold(0, |mask, &send| mask | send);
        let mut returns = Vec::with_capacity(tails.len());
        for (r, &tail) in tails.iter().take(RING_RETURNS).enumerate() {
            let ring = RING_TRACKS + r;
            let live = tail != 0 || sending & (1 << r) != 0;
            returns.push(u8::from(live));
            direct[ring] = u8::from(!master_fx && automation[ring] == 0);
            master_ring |= live && direct[ring] == 0;
        }
        direct[MASTER_RING] = 1;
        Layout::new(&self.out, &direct, &self.groups, &returns, master_ring)
    }
}

/// A plan is immutable. Pending blocks retain the routes that were current
/// when they opened, even when the host reorders tracks mid-render.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Layout {
    pub(crate) inputs: [u128; RINGS],
    pub(crate) readers: [u8; RINGS],
    direct: Vec<u8>,
    group_count: usize,
    returns: Vec<u8>,
    master: bool,
    pub(crate) consumers: Vec<u8>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Layout {
    /// Also used when the host supplies a cloned MixPlan across a worker.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(out: &[i16], direct: &[u8], groups: &[u8], returns: &[u8], master: bool) -> Self {
        // A cloned plan must still have at most one consumer per ring. Keep
        // the first occurrence in dependency order, never a return or master.
        let capacity = groups.len().min(RING_TRACKS) + returns.len().min(RING_RETURNS);
        let mut consumers = Vec::with_capacity(capacity + usize::from(master));
        let mut seen = [false; RING_TRACKS];
        for &ring in groups {
            if let Some(active) = seen.get_mut(ring as usize)
                && !*active
            {
                *active = true;
                consumers.push(ring);
            }
        }
        let group_count = consumers.len();
        for (r, &live) in returns.iter().take(RING_RETURNS).enumerate() {
            if live != 0 {
                consumers.push((RING_TRACKS + r) as u8);
            }
        }
        if master {
            consumers.push(MASTER_RING as u8);
        }
        let mut inputs = [0; RINGS];
        for (ring, &on) in direct.iter().take(MASTER_RING).enumerate() {
            let target = out.get(ring).copied().unwrap_or(MASTER) as usize;
            if target < RING_TRACKS || (target == MASTER_RING && on == 0) {
                inputs[target] |= bit(ring);
            }
        }
        // Group and master readers are fixed for the life of the plan.
        // A send can open or close on a gain ramp, so it joins at schedule.
        let mut readers = [0; RINGS];
        for &bus in &consumers {
            for source in Rings(inputs[bus as usize]) {
                readers[source] += 1;
            }
        }
        Self {
            inputs,
            readers,
            direct: direct.to_vec(),
            group_count,
            returns: returns.to_vec(),
            master,
            consumers,
        }
    }

    pub fn groups(&self) -> Vec<u8> {
        self.consumers[..self.group_count].to_vec()
    }

    pub fn returns(&self) -> Vec<u8> {
        self.returns.clone()
    }

    pub fn direct(&self) -> Vec<u8> {
        self.direct.clone()
    }

    pub fn master_ring(&self) -> bool {
        self.master
    }

    pub fn busy(&self) -> bool {
        !self.consumers.is_empty()
    }
}
