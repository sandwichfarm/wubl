#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// A link is -1 for no output, -2 for a dangling id, or the index of the
/// last track carrying that id. Mark the source by its own canonical index
/// as well, so duplicate imported ids cannot hide a cycle.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn invalid_outputs(targets: &[i32], canonical: &[u32], groups: &[u8]) -> Vec<u8> {
    let mut seen = vec![0; targets.len()];
    let mut invalid = vec![0; targets.len()];
    for (source, &target) in targets.iter().enumerate() {
        let stamp = source + 1;
        if let Some(mark) = canonical
            .get(source)
            .and_then(|&id| seen.get_mut(id as usize))
        {
            *mark = stamp;
        }
        let mut next = target;
        while next != -1 {
            let at = next as usize;
            if seen.get(at).is_none_or(|&mark| mark == stamp) || groups.get(at) != Some(&1) {
                invalid[source] = 1;
                break;
            }
            seen[at] = stamp;
            next = targets[at];
        }
    }
    invalid
}

const DEVICE: u8 = 1;
const TRACK: u8 = 2;
const RETURN: u8 = 4;

/// The host interns existing ids first, numbering from one. Later references
/// to unknown ids get no roles. Bound the table by the number of sources,
/// even if an input handle is malformed.
fn roles(devices: &[u32], tracks: &[u32], returns: &[u32]) -> Vec<u8> {
    let mut table = vec![0; devices.len() + tracks.len() + returns.len() + 1];
    for (ids, role) in [(devices, DEVICE), (tracks, TRACK), (returns, RETURN)] {
        for &id in ids {
            if let Some(bits) = table.get_mut(id as usize) {
                *bits |= role;
            }
        }
    }
    table[0] = 0;
    table
}

/// Each lane carries three handles: device, mixer strip, send destination.
/// Zero means no strip or a fader/pan parameter.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn automation_mask(devices: &[u32], tracks: &[u32], returns: &[u32], lanes: &[u32]) -> Vec<u8> {
    let table = roles(devices, tracks, returns);
    let role = |id: u32| table.get(id as usize).copied().unwrap_or_default();
    lanes
        .as_chunks::<3>()
        .0
        .iter()
        .map(|&[device, strip, send]| {
            let channel = role(strip);
            let strip_exists = channel & (TRACK | RETURN) != 0;
            let send_allowed = send == 0 || (channel & RETURN == 0 && role(send) & RETURN != 0);
            u8::from(role(device) & DEVICE != 0 || (strip_exists && send_allowed))
        })
        .collect()
}
