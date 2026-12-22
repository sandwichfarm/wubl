use crate::history::{Change, Entry};
use std::collections::VecDeque;
use std::rc::Rc;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Actor {
    Musician,
    Agent,
}

/// A call can own disjoint steps when another writer edits during an await.
/// Retaining its latest step lets a label follow that step across navigation.
pub struct Writer<P, L> {
    pub(crate) actor: Actor,
    pub(crate) owner: Option<Rc<()>>,
    start: Option<(Rc<()>, u64)>,
    pub(crate) latest: Option<Entry<P, L>>,
    pub(crate) detached: VecDeque<Entry<P, L>>,
    pub(crate) displaced: Option<Entry<P, L>>,
    pub(crate) navigation: Option<Change<P>>,
}

impl<P, L> Writer<P, L> {
    pub fn musician() -> Self {
        Self {
            actor: Actor::Musician,
            owner: None,
            start: None,
            latest: None,
            detached: VecDeque::new(),
            displaced: None,
            navigation: None,
        }
    }

    pub(crate) fn session(actor: Actor, origin: Rc<()>, position: u64) -> Self {
        Self {
            actor,
            owner: Some(Rc::new(())),
            start: Some((origin, position)),
            ..Self::musician()
        }
    }

    pub fn close(&mut self) {
        self.start = None;
        // A callback may retain its handle after returning. Only a pending
        // transaction needs the snapshots that could be restored on failure.
        self.detached.clear();
        self.displaced = None;
    }

    pub fn active(&self) -> bool {
        self.start.is_some()
    }

    pub(crate) fn valid_at(&self, origin: &Rc<()>, position: u64) -> bool {
        self.start
            .as_ref()
            .is_none_or(|(head, start)| Rc::ptr_eq(head, origin) && *start == position)
    }

    pub(crate) fn owns(&self, entry: &Entry<P, L>) -> bool {
        self.owner
            .as_ref()
            .zip(entry.borrow().owner.as_ref())
            .is_some_and(|(own, other)| Rc::ptr_eq(own, other))
    }

    pub(crate) fn continues(&self, entry: &Entry<P, L>) -> bool {
        self.active()
            && self
                .latest
                .as_ref()
                .is_some_and(|last| Rc::ptr_eq(last, entry))
    }

    pub fn latest_label(&self) -> Option<L>
    where
        L: Clone,
    {
        self.latest.as_ref().map(|last| last.borrow().label.clone())
    }

    pub fn relabel(&self, label: L) -> bool {
        if self.active()
            && let Some(last) = &self.latest
        {
            last.borrow_mut().label = label;
            return true;
        }
        false
    }
}
