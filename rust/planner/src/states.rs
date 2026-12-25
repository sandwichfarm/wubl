//! An imported track id can occur more than once. The edit reconciler maps
//! every occurrence to the first old track. Those logical tracks share one
//! queue, live input, playback history and take until the next remapping.
//! Visit mutable tracks sequentially, since two indices can name the same state.

use crate::track::TrackState;
use std::ops::{Index, IndexMut};

#[derive(Default)]
pub(crate) struct States {
    slots: Vec<TrackState>,
    // Empty for the usual one-to-one mapping. Otherwise the owner is the
    // earliest occurrence, so truncating a suffix cannot strand a reference.
    owners: Vec<usize>,
}

impl States {
    pub fn len(&self) -> usize {
        self.slots.len()
    }

    fn owner(&self, index: usize) -> usize {
        self.owners.get(index).copied().unwrap_or(index)
    }

    pub fn get(&self, index: usize) -> Option<&TrackState> {
        self.slots.get(self.owner(index))
    }

    pub fn get_mut(&mut self, index: usize) -> Option<&mut TrackState> {
        let owner = self.owner(index);
        self.slots.get_mut(owner)
    }

    pub fn iter(&self) -> impl ExactSizeIterator<Item = &TrackState> {
        (0..self.len()).map(|i| &self[i])
    }

    pub fn resize(&mut self, count: usize) {
        if self.len() == count {
            return;
        }
        self.slots.resize_with(count, TrackState::default);
        if !self.owners.is_empty() {
            self.owners.truncate(count);
            self.owners.extend(self.owners.len()..count);
        }
    }

    pub fn reorder(&mut self, from: &[i32]) {
        let mut slots = Vec::with_capacity(from.len());
        let mut owners = Vec::with_capacity(from.len());
        let mut first = vec![None; self.len()];
        for (i, &source) in from.iter().enumerate() {
            let old = self.owner(source as usize);
            let mut state = TrackState::default();
            let mut owner = i;
            if let Some(s) = self.slots.get_mut(old) {
                owner = *first[old].get_or_insert(i);
                if owner == i {
                    state = std::mem::take(s);
                    state.checked_lane = None;
                }
            }
            slots.push(state);
            owners.push(owner);
        }
        if owners.iter().copied().eq(0..slots.len()) {
            owners.clear();
        }
        *self = Self { slots, owners };
    }
}

impl Index<usize> for States {
    type Output = TrackState;

    fn index(&self, index: usize) -> &Self::Output {
        &self.slots[self.owner(index)]
    }
}

impl IndexMut<usize> for States {
    fn index_mut(&mut self, index: usize) -> &mut Self::Output {
        let owner = self.owner(index);
        &mut self.slots[owner]
    }
}
