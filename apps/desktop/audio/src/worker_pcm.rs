use std::sync::atomic::{AtomicU64, Ordering::SeqCst};

use crate::mixer::{B, MAX_SAFE_INT, SLOTS};

const RANGES: usize = SLOTS + 1;

#[derive(Clone, Copy, Default)]
struct Range {
    token: u64,
    from: u64,
    until: u64,
}

#[derive(Clone, Copy)]
pub(crate) struct WorkerRoutes([Range; RANGES]);

impl WorkerRoutes {
    pub(crate) fn empty() -> Self {
        Self([Range::default(); RANGES])
    }

    pub(crate) fn owns(&self, token: u64, frame: u64) -> bool {
        token != 0
            && self
                .0
                .iter()
                .any(|r| r.token == token && r.from <= frame && frame < r.until)
    }

    pub(crate) fn has_lease(&self) -> bool {
        self.0.iter().any(|r| r.token != 0)
    }

    pub(crate) fn covers(&self, frame: u64) -> bool {
        self.0
            .iter()
            .any(|r| r.token != 0 && r.from <= frame && frame < r.until)
    }

    pub(crate) fn open(&mut self, token: u64, from: Option<u64>, now: u64) {
        if self.0.iter().any(|r| r.token == token && r.until > now) {
            return;
        }
        let start = from.unwrap_or(0);
        for r in &mut self.0 {
            if r.until == u64::MAX || from.is_none() {
                *r = Range::default();
            } else {
                r.until = r.until.min(start);
            }
            if r.until <= r.from.max(now) {
                *r = Range::default();
            }
        }
        if let Some(slot) = self.0.iter_mut().find(|r| r.token == 0) {
            *slot = Range {
                token,
                from: start,
                until: u64::MAX,
            };
        }
    }

    pub(crate) fn close(&mut self, token: u64, until: Option<u64>, now: u64) {
        if let Some(route) = self.0.iter_mut().find(|r| r.token == token) {
            route.until = route.until.min(until.unwrap_or(now));
            if route.until <= route.from.max(now) {
                *route = Range::default();
            }
        }
    }
}

#[derive(Default)]
struct AtomicRange {
    token: AtomicU64,
    from: AtomicU64,
    until: AtomicU64,
}

/// Single-writer route state from stdin. The audio callback may try one read and
/// use its previous copy if the writer is preempted partway through publication.
pub(crate) struct SharedRoutes {
    revision: AtomicU64,
    ranges: [AtomicRange; RANGES],
}

impl SharedRoutes {
    pub(crate) fn empty() -> Self {
        Self {
            revision: AtomicU64::new(0),
            ranges: std::array::from_fn(|_| AtomicRange::default()),
        }
    }

    pub(crate) fn publish(&self, routes: WorkerRoutes) {
        self.revision.fetch_add(1, SeqCst);
        for (destination, source) in self.ranges.iter().zip(routes.0) {
            destination.token.store(source.token, SeqCst);
            destination.from.store(source.from, SeqCst);
            destination.until.store(source.until, SeqCst);
        }
        self.revision.fetch_add(1, SeqCst);
    }

    pub(crate) fn snapshot(&self) -> Option<WorkerRoutes> {
        let revision = self.revision.load(SeqCst);
        if !revision.is_multiple_of(2) {
            return None;
        }
        let routes = WorkerRoutes(std::array::from_fn(|i| Range {
            token: self.ranges[i].token.load(SeqCst),
            from: self.ranges[i].from.load(SeqCst),
            until: self.ranges[i].until.load(SeqCst),
        }));
        (self.revision.load(SeqCst) == revision).then_some(routes)
    }
}

pub(crate) fn valid_range_boundary(frame: u64) -> bool {
    frame <= MAX_SAFE_INT && frame.is_multiple_of(B as u64)
}

#[cfg(test)]
impl SharedRoutes {
    /// Pause a publication at its odd revision to exercise a reader without
    /// relying on a particular scheduling order between two real threads.
    pub(crate) fn while_publishing(&self, read: impl FnOnce()) {
        self.revision.fetch_add(1, SeqCst);
        read();
        self.revision.fetch_add(1, SeqCst);
    }
}

#[test]
fn worker_routes_never_accept_unleased_or_superseded_ranges() {
    let mut routes = WorkerRoutes::empty();
    assert!(!routes.owns(0, 0));
    assert!(!valid_range_boundary(MAX_SAFE_INT + 1));
    assert!(!valid_range_boundary(1));
    routes.open(1, Some(512), 0);
    routes.open(1, Some(0), 0);
    assert!(!routes.owns(1, 0));
    assert!(routes.owns(1, 512));
    routes.open(2, Some(1024), 0);
    assert!(!routes.owns(1, 512));
    assert!(routes.owns(2, 1024));
    let shared = SharedRoutes::empty();
    shared.publish(routes);
    shared.while_publishing(|| assert!(shared.snapshot().is_none()));
    assert!(shared.snapshot().unwrap().owns(2, 1024));
}

#[test]
fn draining_routes_fill_exactly_the_bounded_window_and_expire_in_order() {
    let mut routes = WorkerRoutes::empty();
    for i in 0..RANGES as u64 {
        routes.open(i + 1, Some(i * 512), 0);
        routes.close(i + 1, Some((i + 1) * 512), 0);
    }
    let next = RANGES as u64 * 512;
    routes.open(1000, Some(next), 0);
    assert!(!routes.owns(1000, next));
    assert!(routes.owns(1, 0));
    routes.open(1000, Some(next), 512);
    assert!(routes.owns(1000, next));
    assert!(!routes.owns(1, 0));
    assert!(routes.owns(2, 512));
}
