//! The host interns identical track IDs and scene references to the same
//! nonzero token within an edit. A zero scene token denotes an empty row.

#[derive(PartialEq, Eq)]
enum Mapping {
    NewTracks,
    OldScenes,
}

// Browser tokens are dense, so both lookups together are linear in row count.
// Sparse native IDs must never influence allocation size.
fn first(rows: &[u32], count: usize) -> impl Fn(u32) -> Option<usize> + '_ {
    let mut index = vec![None; count];
    for (i, &key) in rows.iter().enumerate().rev() {
        if let Some(position) = index.get_mut(key as usize) {
            *position = Some(i);
        }
    }
    move |key| {
        index
            .get(key as usize)
            .copied()
            .unwrap_or_else(|| rows.iter().position(|&id| id == key))
    }
}

fn positions(rows: &[u32], lookup: &[u32], mode: Mapping) -> Option<Vec<i32>> {
    let mut moved = mode == Mapping::NewTracks && rows.len() != lookup.len();
    let count = rows.len() + lookup.len() + 2;
    let destination = first(lookup, count);
    let source = (mode == Mapping::OldScenes).then(|| first(rows, count));
    let mut indices = Vec::with_capacity(rows.len());
    for (row, &key) in rows.iter().enumerate() {
        let index = destination(key).or_else(|| {
            // A fresh object in the same scene row (e.g. a rename) retains
            // the launch unless that object came from another original row.
            let original = source.as_ref()?;
            let replacement = *lookup.get(row)?;
            (replacement != 0 && original(replacement).is_none()).then_some(row)
        });
        moved |= index != Some(row);
        indices.push(index.map_or(-1, |i| i as i32));
    }
    moved.then_some(indices)
}

/// For every new track, take the first old occurrence of its ID.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn track_sources(before: &[u32], after: &[u32]) -> Option<Vec<i32>> {
    positions(after, before, Mapping::NewTracks)
}

/// For every old scene, locate its new row by immutable object identity.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn scene_destinations(before: &[u32], after: &[u32]) -> Option<Vec<i32>> {
    positions(before, after, Mapping::OldScenes)
}
