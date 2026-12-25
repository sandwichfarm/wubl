//! Greedy NIP-65 relay selection. Work with integer ordinals so neither
//! public keys nor URLs need to cross the Wasm boundary when replanning.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

/// Filter values are JS numbers. Check exact kinds before a Wasm integer
/// conversion could turn a malformed value into a public list lookup.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn lookup_kind(kind: f64) -> bool {
    kind == 0. || kind == 3. || kind == 10_002.
}

/// Keep bootstrap coverage when it won't crowd out the authors' outboxes.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn keep_bootstrap(combined: bool, own: bool, limit: u32, base: u32) -> bool {
    combined || own || limit > base.saturating_mul(2)
}

/// Reserve a quarter of the available slots for rotating through unread people.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn held_slots(slots: u32, unread: bool) -> u32 {
    if unread && slots > 1 {
        slots - (slots / 4).max(1)
    } else {
        slots
    }
}

struct Person<'a> {
    author: usize,
    choices: &'a [u32],
    hits: usize,
    active: bool,
}

struct Edge {
    person: usize,
    position: usize,
}

#[derive(Default)]
struct Relay {
    open: bool,
    members: Vec<Edge>,
    first: usize,
    coverage: usize,
}

struct Pool<'a> {
    people: Vec<Person<'a>>,
    relays: Vec<Relay>,
    hits: Vec<usize>,
}

// Each author has at most 10,000 peers in the validated settings. The v7
// open-relay bonus of 1e-6 only breaks equal coverage fractions at that scale.
type Priority = (usize, bool, Reverse<usize>, usize);

impl<'a> Pool<'a> {
    fn read(mut rows: &'a [u32]) -> Option<Self> {
        let mut pool = Self {
            people: Vec::new(),
            relays: Vec::new(),
            hits: Vec::new(),
        };
        let mut position = 0;
        while !rows.is_empty() {
            let (&[author, count], rest) = rows.split_first_chunk()?;
            let (choices, next) = rest.split_at_checked(count as usize)?;
            rows = next;
            let author = author as usize;
            if author == pool.hits.len() {
                pool.hits.push(0);
            } else if author > pool.hits.len() {
                return None;
            }
            let person = pool.people.len();
            pool.people.push(Person {
                author,
                choices,
                hits: 0,
                active: true,
            });
            for &choice in choices {
                let id = (choice >> 1) as usize;
                if id == pool.relays.len() {
                    pool.relays.push(Relay {
                        open: choice & 1 == 1,
                        ..Relay::default()
                    });
                }
                let relay = pool.relays.get_mut(id)?;
                relay.coverage += 1;
                relay.members.push(Edge { person, position });
                position += 1;
            }
        }
        Some(pool)
    }

    fn priority(&mut self, id: usize) -> Option<Priority> {
        let relay = &mut self.relays[id];
        if relay.coverage == 0 {
            return None;
        }
        while !self.people[relay.members[relay.first].person].active {
            relay.first += 1;
        }
        let order = relay.members[relay.first].position;
        Some((relay.coverage, relay.open, Reverse(order), id))
    }

    fn select(&mut self, relay: usize, cap: usize, pairs: &mut Vec<u32>) {
        let mut previous = None;
        for Edge { person, .. } in std::mem::take(&mut self.relays[relay].members) {
            // Duplicate URLs affect the upstream score but count once per row.
            if previous == Some(person) {
                continue;
            }
            previous = Some(person);
            let row = &mut self.people[person];
            if cap == 0 || row.hits < cap {
                row.hits += 1;
                pairs.extend([person as u32, relay as u32]);
            }
            if cap == 0 || !row.active {
                continue;
            }
            self.hits[row.author] += 1;
            if self.hits[row.author] >= cap {
                row.active = false;
                for &choice in row.choices {
                    self.relays[(choice >> 1) as usize].coverage -= 1;
                }
            }
        }
    }
}

/// Rows contain [author ordinal, choice count, choices...]. Each choice is
/// relay ordinal * 2 + open. Ordinals are dense in first-observed order.
/// Return [row, relay] pairs in selection order, preserving per-person caps.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn select_relays(rows: &[u32], connections: usize, per_user: usize) -> Vec<u32> {
    let Some(mut pool) = Pool::read(rows) else {
        return Vec::new();
    };
    let mut heap: BinaryHeap<_> = (0..pool.relays.len())
        .filter_map(|id| pool.priority(id))
        .collect();
    let mut pairs = Vec::new();
    let mut selected = 0;
    while selected < connections {
        let Some(old) = heap.pop() else { break };
        let id = old.3;
        // Coverage and earliest position only get worse. Refresh stale upper
        // bounds lazily instead of rescoring every relay after each choice.
        if let Some(current) = pool.priority(id) {
            if current == old {
                pool.select(id, per_user, &mut pairs);
                selected += 1;
            } else {
                heap.push(current);
            }
        }
    }
    pairs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_lookup_public_lists_and_leave_slots_for_unread_people() {
        assert!([0., 3., 10_002.].into_iter().all(lookup_kind));
        for kind in [30_078., 3.5, 4_294_967_299., f64::NAN, f64::INFINITY] {
            assert!(!lookup_kind(kind));
        }
        assert!(keep_bootstrap(true, false, 1, 1));
        assert!(keep_bootstrap(false, true, 1, 1));
        assert!(keep_bootstrap(false, false, 3, 1));
        assert!(!keep_bootstrap(false, false, 2, 1));
        assert_eq!(held_slots(20, false), 20);
        assert_eq!(held_slots(20, true), 15);
        assert_eq!(held_slots(3, true), 2);
        assert_eq!(held_slots(1, true), 1);
    }

    #[test]
    fn ties_prefer_open_relays_then_first_remaining_position() {
        let mut rows = [0, 2, 0, 2, 1, 2, 2, 4, 2, 2, 4, 6];
        assert_eq!(select_relays(&rows, 3, 1), [0, 1, 1, 1, 2, 2]);
        rows[7] |= 1;
        rows[10] |= 1;
        assert_eq!(select_relays(&rows, 3, 1), [1, 2, 2, 2, 0, 0]);
        assert_eq!(select_relays(&rows, 1, 1), [1, 2, 2, 2]);
        assert_eq!(
            select_relays(&rows, 9, 0),
            [1, 2, 2, 2, 0, 1, 1, 1, 0, 0, 2, 3]
        );
        assert!(select_relays(&rows, 0, 1).is_empty());
    }

    #[test]
    fn duplicate_authors_share_the_quota_and_duplicate_edges_count_once() {
        let rows = [0, 3, 0, 0, 2, 0, 2, 0, 4, 1, 0];
        assert_eq!(select_relays(&rows, 4, 2), [0, 0, 1, 0, 0, 1]);
        assert_eq!(select_relays(&rows, 4, 1), [0, 0, 1, 0]);
    }

    #[test]
    fn malformed_graphs_return_no_routes() {
        for rows in [&[][..], &[0], &[0, 1], &[1, 0], &[0, 1, 2], &[0, 0]] {
            assert!(select_relays(rows, 1, 1).is_empty());
        }
    }
}
