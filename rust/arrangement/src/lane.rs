use crate::integer;
use std::cmp::Ordering;
use std::collections::HashSet;

/// An edit changes positions and identifiers only. The caller owns slot and clip data.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub source: usize,
    pub id: usize,
    pub start: f64,
    pub length: f64,
    pub offset: f64,
}

impl Region {
    fn end(&self) -> f64 {
        self.start + self.length
    }

    /// Keep the parts on either side of the edit, advancing the right
    /// fragment's playhead by exactly the duration removed at its front.
    fn trim(self, edit: Self, fresh: &mut impl FnMut() -> usize, out: &mut Vec<Self>) {
        if self.id == edit.id {
            return;
        }
        let end = edit.end();
        if self.end() <= edit.start || self.start >= end {
            out.push(self);
            return;
        }
        let left = self.start < edit.start;
        if left {
            out.push(Self {
                length: edit.start - self.start,
                ..self
            });
        }
        if self.end() > end {
            out.push(Self {
                id: if left { fresh() } else { self.id },
                start: end,
                length: self.end() - end,
                offset: self.offset + (end - self.start),
                ..self
            });
        }
    }
}

/// A direct edit also accepts unsorted lanes and repeated identifiers.
/// Generate any split ids in input order, before sorting the result.
pub fn place_region(lane: &[Region], edit: Region, fresh: impl FnMut() -> usize) -> Vec<Region> {
    place(lane.iter().copied(), edit, fresh)
}

fn place(
    lane: impl ExactSizeIterator<Item = Region>,
    edit: Region,
    mut fresh: impl FnMut() -> usize,
) -> Vec<Region> {
    let mut out = Vec::with_capacity(lane.len() + 2);
    for region in lane {
        region.trim(edit, &mut fresh, &mut out);
    }
    insert_edit(&mut out, edit);
    out
}

/// Most edits arrive in timeline order. Use one insertion there, falling
/// back to a stable sort for caller-supplied unsorted or nonfinite rows.
fn insert_edit(out: &mut Vec<Region>, edit: Region) {
    if edit.start.is_finite() && out.is_sorted_by(|a, b| a.start <= b.start) {
        let insertion = out.partition_point(|r| r.start <= edit.start);
        out.insert(insertion, edit);
    } else {
        out.push(edit);
        out.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(Ordering::Equal));
    }
}

/// By construction, regions imported so far are sorted and disjoint. Only
/// inspect the overlapping slice. A previously seen id may occur anywhere.
struct Lane {
    regions: Vec<Region>,
    seen_ids: HashSet<usize>,
    inexact_ticks: bool,
}

impl Lane {
    fn add(&mut self, edit: Region, fresh: &mut dyn FnMut() -> usize) {
        // Old files accepted every Number.isInteger tick. Beyond 2^53 a
        // positive length may round away and equal-start rows must remain
        // stable. Those lanes do not satisfy the binary search invariant.
        self.inexact_ticks |= edit.end() >= (1_u64 << 53) as f64;
        if self.inexact_ticks {
            self.regions = place_region(&self.regions, edit, fresh);
            return;
        }
        if !self.seen_ids.insert(edit.id) {
            self.regions.retain(|r| r.id != edit.id);
        }
        let rows = &mut self.regions;
        if rows.last().is_none_or(|r| r.end() <= edit.start) {
            rows.push(edit);
            return;
        }
        let from = rows.partition_point(|r| r.end() <= edit.start);
        let to = rows.partition_point(|r| r.start < edit.end()).max(from);
        let replacement = place_region(&rows[from..to], edit, fresh);
        // A generated split can share an id with an imported region.
        // Erasing one must not hide another from a later replacement.
        self.seen_ids.extend(replacement.iter().map(|r| r.id));
        rows.splice(from..to, replacement);
    }
}

/// Rows are [id handle, start tick, length, offset, slot, has inline clip].
/// A zero handle requests a fresh id. Validate positional fields before
/// invoking the clip validator, which can normalize a caller-owned clip.
pub fn normalize_lane(
    rows: &[f64],
    scenes: f64,
    mut fresh: impl FnMut() -> usize,
    mut check_clip: impl FnMut(usize) -> bool,
) -> Vec<Region> {
    let count = rows.len() / 6;
    let mut lane = Lane {
        regions: Vec::with_capacity(count),
        seen_ids: HashSet::with_capacity(count),
        inexact_ticks: false,
    };
    for (source, row) in rows.as_chunks::<6>().0.iter().enumerate() {
        let (start, length, offset, slot) = (row[1], row[2], row[3], row[4]);
        if !integer(slot, 0.0) || slot >= scenes || !integer(start, 0.0) || !integer(length, 1.0) {
            continue;
        }
        if row[5] != 0.0 && !check_clip(source) {
            continue;
        }
        let id = if row[0] == 0.0 {
            fresh()
        } else {
            row[0] as usize
        };
        lane.add(
            Region {
                source,
                id,
                start,
                length,
                offset: if integer(offset, 0.0) { offset } else { 0.0 },
            },
            &mut fresh,
        );
    }
    lane.regions
}

/// Transfer complete lanes in one call. Source indices preserve clip references.
pub fn encode_lane(lane: &[Region]) -> Vec<f64> {
    let mut out = Vec::with_capacity(lane.len() * 5);
    for r in lane {
        out.extend([r.source as f64, r.id as f64, r.start, r.length, r.offset]);
    }
    out
}

/// The last row is the edit. Existing rows need only a same-id bit.
/// Return one source index for an unchanged region, or a patch record
/// [kind, source, start, length, offset] for a trim (-1) or split (-2).
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn edit_lane(rows: &[f64]) -> Vec<f64> {
    let (rows, _) = rows.as_chunks::<4>();
    let mut lane = rows.iter().enumerate().map(|(source, r)| Region {
        source,
        id: r[0] as usize,
        start: r[1],
        length: r[2],
        offset: r[3],
    });
    let Some(edit) = lane.next_back() else {
        return vec![];
    };
    let mut plan = Vec::with_capacity(rows.len() + 10);
    for r in place(lane, edit, || 2) {
        let original = &rows[r.source];
        if r.source == edit.source
            || (r.start.to_bits() == original[1].to_bits()
                && r.length.to_bits() == original[2].to_bits())
        {
            plan.push(r.source as f64);
        } else {
            let kind = if r.id == 2 { -2. } else { -1. };
            plan.extend([kind, r.source as f64, r.start, r.length, r.offset]);
        }
    }
    plan
}
