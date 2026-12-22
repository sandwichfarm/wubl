use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};

use crate::mixer::SLOTS;

struct Update<const N: usize> {
    revision: AtomicU64,
    consumed: AtomicU64,
    at: AtomicU64,
    values: [AtomicU64; N],
}

impl<const N: usize> Update<N> {
    fn new() -> Self {
        Self {
            revision: AtomicU64::new(0),
            consumed: AtomicU64::new(0),
            at: AtomicU64::new(0),
            values: std::array::from_fn(|_| AtomicU64::new(0)),
        }
    }

    fn pending(&self) -> Option<(u64, u64)> {
        let revision = self.revision.load(SeqCst);
        if !revision.is_multiple_of(2) || self.consumed.load(SeqCst) >= revision {
            return None;
        }
        let at = self.at.load(SeqCst);
        (self.revision.load(SeqCst) == revision).then_some((at, revision))
    }
}

/// A bounded control timeline, published by stdin and consumed by the mixer.
/// Same-frame edits coalesce in place. The callback never waits for a writer.
pub(crate) struct RoutingTimeline<const N: usize> {
    slots: Box<[Update<N>]>,
    used: AtomicBool,
}

impl<const N: usize> RoutingTimeline<N> {
    pub(crate) fn new() -> Self {
        Self {
            slots: (0..SLOTS).map(|_| Update::new()).collect(),
            used: AtomicBool::new(false),
        }
    }

    pub(crate) fn publish(&self, at: u64, values: [u64; N]) -> bool {
        let existing = self
            .slots
            .iter()
            .find(|slot| slot.pending().is_some_and(|(frame, _)| frame == at));
        let slot = existing.or_else(|| self.slots.iter().find(|slot| slot.pending().is_none()));
        let Some(slot) = slot else {
            return false;
        };

        slot.revision.fetch_add(1, SeqCst);
        slot.at.store(at, SeqCst);
        for (destination, source) in slot.values.iter().zip(values) {
            destination.store(source, SeqCst);
        }
        slot.revision.fetch_add(1, SeqCst);
        self.used.store(true, SeqCst);
        true
    }

    pub(crate) fn consume(&self, now: u64, mut apply: impl FnMut(u64, [u64; N])) {
        if !self.used.load(SeqCst) {
            return;
        }
        let mut due = [(0, 0, 0); SLOTS];
        let mut count = 0;
        for (index, slot) in self.slots.iter().enumerate() {
            if let Some((at, revision)) = slot.pending().filter(|(at, _)| *at <= now) {
                due[count] = (at, index, revision);
                count += 1;
            }
        }
        due[..count].sort_unstable();
        for &(at, index, revision) in &due[..count] {
            let slot = &self.slots[index];
            let values = std::array::from_fn(|i| slot.values[i].load(SeqCst));
            if slot.revision.load(SeqCst) == revision && slot.consumed.load(SeqCst) < revision {
                apply(at, values);
                slot.consumed.fetch_max(revision, SeqCst);
            }
        }
    }

    pub(crate) fn clear(&self) {
        for slot in &self.slots {
            slot.consumed.fetch_max(slot.revision.load(SeqCst), SeqCst);
        }
        self.used.store(false, SeqCst);
    }
}

#[test]
fn timeline_is_bounded_coalesces_same_frames_and_reuses_consumed_slots() {
    let timeline = RoutingTimeline::<1>::new();
    for frame in (0..SLOTS as u64).rev() {
        assert!(timeline.publish(frame, [frame]));
    }
    assert!(timeline.publish(1, [99]));
    assert!(!timeline.publish(SLOTS as u64, [SLOTS as u64]));
    let mut consumed = Vec::new();
    timeline.consume(2, |at, values| consumed.push((at, values[0])));
    assert_eq!(consumed, [(0, 0), (1, 99), (2, 2)]);
    assert!(timeline.publish(SLOTS as u64, [SLOTS as u64]));
}

#[test]
fn an_interrupted_edit_is_never_observed_as_a_committed_revision() {
    let update = Update::<1>::new();
    update.revision.store(1, SeqCst);
    assert_eq!(update.pending(), None);
    update.at.store(512, SeqCst);
    update.revision.store(2, SeqCst);
    assert_eq!(update.pending(), Some((512, 2)));
}

#[test]
fn a_newer_revision_or_flush_during_consumption_invalidates_the_snapshot() {
    for clear in [false, true] {
        let timeline = RoutingTimeline::<1>::new();
        let consume = || {
            let mut applied = Vec::new();
            timeline.consume(512, |at, values| {
                applied.push((at, values[0]));
                if at == 0 {
                    if clear {
                        timeline.clear();
                    } else {
                        assert!(timeline.publish(512, [2]));
                    }
                }
            });
            applied
        };
        assert!(consume().is_empty());
        assert!(timeline.publish(0, [0]));
        assert!(timeline.publish(512, [1]));
        assert_eq!(consume(), [(0, 0)]);
        if clear {
            assert!(consume().is_empty());
        } else {
            assert_eq!(consume(), [(512, 2)]);
        }
        assert!(consume().is_empty());
    }
}
