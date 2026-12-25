//! An ordinary producer and the authorized sink worker can deliver out of order.
//! Every slot is identified by its absolute frame. Retiring a worker invalidates
//! only its own future slots, including the first one after a routing cutover.
use std::cell::RefCell;
use std::ops::Range;
use wubl_mixer::{BLOCK, RINGS, Stereo};

pub const SLOTS: usize = 128;
pub const CAPACITY: u64 = (SLOTS * BLOCK) as u64;
const SAMPLE_COUNT: usize = RINGS * SLOTS * BLOCK * 2;

thread_local! {
    // The Wasm data segment reserves zero-filled address space. A heap vec
    // would eagerly clear 36.5 MiB even for an empty project on startup.
    #[cfg(target_arch = "wasm32")]
    pub static SAMPLES: RefCell<[f32; SAMPLE_COUNT]> = const { RefCell::new([0.; SAMPLE_COUNT]) };
    #[cfg(not(target_arch = "wasm32"))]
    pub static SAMPLES: RefCell<Vec<f32>> = RefCell::new(vec![0.; SAMPLE_COUNT]);
}

const ORDINARY: u64 = 0;
const MISSING: u64 = u64::MAX;

#[derive(Clone, Copy)]
struct Tag {
    start: u64,
    owner: u64,
}

impl Tag {
    const EMPTY: Self = Self {
        start: u64::MAX,
        owner: MISSING,
    };
}

struct Lease {
    token: u64,
    from: u64,
    until: u64,
}

impl Lease {
    fn covers(&self, frame: u64) -> bool {
        self.from <= frame && frame < self.until
    }
}

struct Ring {
    leases: Vec<Lease>,
    tags: [Tag; SLOTS],
    frontier: Option<u64>,
}

fn index(start: u64) -> usize {
    (start as usize / BLOCK) % SLOTS
}

fn invalidate(tags: &mut [Tag], token: u64, cut: u64) {
    for tag in tags {
        if tag.owner == token && tag.start + BLOCK as u64 > cut {
            tag.owner = MISSING;
        }
    }
}

impl Ring {
    fn new() -> Self {
        Self {
            leases: Vec::with_capacity(SLOTS),
            tags: [Tag::EMPTY; SLOTS],
            frontier: None,
        }
    }

    fn owns(&self, token: u64, start: u64) -> bool {
        self.leases
            .iter()
            .any(|r| r.token == token && r.covers(start))
    }

    fn open(&mut self, now: u64, token: u64, from: u64) -> bool {
        let start = from;
        if self.leases.iter().any(|r| r.token == token) {
            return self.owns(token, start);
        }
        self.leases.retain_mut(|range| {
            if range.until <= now {
                return false;
            }
            let end = if range.until == u64::MAX { now } else { start };
            if range.until > end {
                range.until = end;
                invalidate(&mut self.tags, range.token, end.max(now));
            }
            range.until > range.from.max(now)
        });
        if self.leases.len() == SLOTS {
            return false;
        }
        self.leases.push(Lease {
            token,
            from: start,
            until: u64::MAX,
        });
        true
    }

    fn close(&mut self, now: u64, token: u64, until: u64) {
        self.leases.retain_mut(|range| {
            if range.token != token {
                return true;
            }
            range.until = range.until.min(until);
            invalidate(&mut self.tags, token, range.until.max(now));
            range.until > range.from.max(now)
        });
    }

    fn reserve(&mut self, start: u64, end: u64, token: Option<u64>) -> bool {
        let slot = index(start);
        let old = self.tags[slot];
        if let Some(worker) = token
            && (!self.owns(worker, start) || (old.start == start && old.owner == ORDINARY))
        {
            return false;
        }
        // A later block can arrive first. Mark each skipped slot explicitly,
        // so moving the frontier never disguises a hole as delivered silence.
        if let Some(frontier) = self.frontier {
            let from = frontier
                .next_multiple_of(BLOCK as u64)
                .max(start.saturating_sub(CAPACITY - BLOCK as u64));
            for at in (from..start).step_by(BLOCK) {
                self.tags[index(at)] = Tag {
                    start: at,
                    owner: MISSING,
                };
            }
        }
        self.tags[slot] = Tag {
            start,
            owner: token.unwrap_or(ORDINARY),
        };
        self.frontier = Some(self.frontier.unwrap_or(0).max(end));
        true
    }

    fn state(&self, start: u64, frame: u64) -> Slot {
        let tag = self.tags[index(start)];
        if tag.start == start {
            if tag.owner == MISSING {
                return Slot::Missing;
            }
            return Slot::Present(self.frontier.unwrap_or(0).saturating_sub(frame) as usize);
        }
        if self.frontier.is_some_and(|front| start >= front)
            || self.leases.iter().any(|range| range.covers(start))
        {
            return Slot::Missing;
        }
        Slot::Idle
    }
}

enum Slot {
    Idle,
    Missing,
    Present(usize),
}

pub struct Span<'a> {
    pub samples: &'a [Stereo],
    pub missing: usize,
}

pub struct Storage {
    rings: Box<[Ring]>,
}

impl Storage {
    pub fn new() -> Self {
        Self {
            rings: (0..RINGS).map(|_| Ring::new()).collect(),
        }
    }

    pub fn flush(&mut self) {
        // Full writes replace a slot and partial writes clear it. A reset is
        // enough to silence it without clearing 36.5 MiB on the audio thread.
        for ring in &mut self.rings {
            ring.frontier = None;
            ring.leases.clear();
            ring.tags.fill(Tag::EMPTY);
        }
    }

    pub fn open(&mut self, now: u64, track: usize, token: u64, from: u64) -> bool {
        self.rings[track].open(now, token, from)
    }

    pub fn close(&mut self, now: u64, track: usize, token: u64, until: u64) {
        self.rings[track].close(now, token, until);
    }

    /// The worklet copies directly here while handling the current port event.
    /// No render can interleave with that synchronous write.
    pub fn reserve(
        &mut self,
        now: u64,
        track: usize,
        frames: Range<u64>,
        token: Option<u64>,
    ) -> usize {
        let start = frames.start - frames.start % BLOCK as u64;
        if frames.end <= now || start >= now - now % BLOCK as u64 + CAPACITY {
            return 0;
        }
        let ring = &mut self.rings[track];
        let old = ring.tags[index(start)];
        if !ring.reserve(start, frames.end, token) {
            return 0;
        }
        let offset = (track * SLOTS + index(start)) * BLOCK * 2;
        SAMPLES.with_borrow_mut(|samples| {
            let block = &mut samples[offset..offset + BLOCK * 2];
            let lo = (frames.start - start) as usize * 2;
            let hi = (frames.end - start) as usize * 2;
            // A short ordinary write may reuse an old slot after wrap or flush.
            if hi - lo < BLOCK * 2 && (old.start != start || old.owner == MISSING) {
                block.fill(0.);
            }
            block[lo..hi].as_mut_ptr() as usize
        })
    }

    pub fn read<'a>(&self, samples: &'a [f32], track: usize, frame: u64, len: usize) -> Span<'a> {
        let start = frame - frame % BLOCK as u64;
        match self.rings[track].state(start, frame) {
            Slot::Idle => Span {
                samples: &[],
                missing: 0,
            },
            Slot::Missing => Span {
                samples: &[],
                missing: len,
            },
            Slot::Present(covered) => {
                let offset = track * SLOTS * BLOCK + frame as usize % (SLOTS * BLOCK);
                Span {
                    samples: &samples.as_chunks::<2>().0[offset..offset + len.min(covered)],
                    missing: len.saturating_sub(covered),
                }
            }
        }
    }
}
