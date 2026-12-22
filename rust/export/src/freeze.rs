#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Follow resolved sidechain indices in dependency order. A negative source
/// means a live input or an unconnected chain.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn freeze_chain(sources: &[i32], track: i32) -> Vec<i32> {
    let mut result = Vec::new();
    let mut next = Some(track);
    while let Some(index) = next {
        if result.contains(&index) {
            break;
        }
        result.push(index);
        next = sources.get(index as usize).copied().filter(|&v| v >= 0);
    }
    result
}

/// Search backwards a block at a time. Return the first frame after sound,
/// or zero when neither channel in the whole block crosses the floor.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn audible_frames(pcm: &[f32], floor: f64) -> usize {
    pcm.as_chunks::<2>()
        .0
        .iter()
        .rposition(|pair| pair.iter().any(|&v| f64::from(v.abs()) > floor))
        .map_or(0, |i| i + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_tracks_without_revisiting_a_cycle() {
        assert_eq!(freeze_chain(&[-1, 0, 1, -1], 2), [2, 1, 0]);
        assert_eq!(freeze_chain(&[-1, 0, 1, -1], 3), [3]);
        assert_eq!(freeze_chain(&[1, 2, 0], 0), [0, 1, 2]);
        assert_eq!(freeze_chain(&[], 3), [3]);
    }

    #[test]
    fn compares_both_channels_strictly_against_the_f64_floor() {
        assert_eq!(audible_frames(&[], 0.), 0);
        assert_eq!(audible_frames(&[1., -1., 2.], 1.), 0);
        assert_eq!(audible_frames(&[0., -1., 0., 0.], 0.), 1);
        assert_eq!(audible_frames(&[0., -1., 0.1, 0.], 0.1), 2);
        assert_eq!(audible_frames(&[0., f32::NAN], 0.), 0);
    }
}
