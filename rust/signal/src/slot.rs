use wubl_mixer::Stereo;

#[derive(Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub enum SlotMode {
    Stereo,
    Mid,
    Side,
}

fn mid([left, right]: Stereo) -> f64 {
    (f64::from(left) + f64::from(right)) * 0.5
}

fn side([left, right]: Stereo) -> f64 {
    (f64::from(left) - f64::from(right)) * 0.5
}

fn decode(mid: f64, side: f64) -> Stereo {
    [(mid + side) as f32, (mid - side) as f32]
}

#[inline]
fn blend(wet: &mut [f32], dry: &[f32], mix: f64) {
    if mix < 1.0 {
        for (sample, &original) in wet.iter_mut().zip(dry) {
            *sample = (f64::from(original) * (1.0 - mix) + f64::from(*sample) * mix) as f32;
        }
    }
}

pub fn apply_width(pcm: &mut [Stereo], width: f64) {
    if width == 1.0 {
        return;
    }
    for frame in pcm {
        *frame = decode(mid(*frame), side(*frame) * width);
    }
}

/// Feed the same selected component to both effect channels.
pub fn slot_input(pcm: &mut [Stereo], mode: SlotMode) {
    for frame in pcm {
        let value = match mode {
            SlotMode::Stereo => return,
            SlotMode::Mid => mid(*frame),
            SlotMode::Side => side(*frame),
        };
        *frame = [value as f32; 2];
    }
}

/// Decode the processed component, preserving its complement from the dry
/// path. The original effect chain rounds to f32 *before* blending.
pub fn slot_output(wet: &mut [Stereo], dry: &[Stereo], mode: SlotMode, mix: f64) {
    let mix = if mix.is_finite() {
        mix.clamp(0.0, 1.0)
    } else {
        1.0
    };
    if mix == 0.0 {
        wet.copy_from_slice(dry);
        return;
    }
    if mode == SlotMode::Stereo {
        blend(wet.as_flattened_mut(), dry.as_flattened(), mix);
        return;
    }
    for (out, &input) in wet.iter_mut().zip(dry) {
        *out = match mode {
            SlotMode::Mid => decode(mid(*out), side(input)),
            _ => decode(mid(input), mid(*out)),
        };
        blend(out, &input, mix);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn width_preserves_center_and_scales_difference() {
        let mut frame = [[1., -0.5]];
        apply_width(&mut frame, 1.);
        assert_eq!(frame, [[1., -0.5]]);
        apply_width(&mut frame, 2.);
        assert_eq!(frame, [[1.75, -1.25]]);
        apply_width(&mut frame, 0.);
        assert_eq!(frame, [[0.25, 0.25]]);
    }

    #[test]
    fn isolates_each_component_and_retains_the_other() {
        let dry = [[1., 0.5]];
        for (mode, encoded, result) in [
            (SlotMode::Stereo, dry, [[0.5, 0.25]]),
            (SlotMode::Mid, [[0.75; 2]], [[0.625, 0.125]]),
            (SlotMode::Side, [[0.25; 2]], [[0.875, 0.625]]),
        ] {
            let mut wet = dry;
            slot_input(&mut wet, mode);
            assert_eq!(wet, encoded);
            wet[0] = wet[0].map(|sample| sample * 0.5);
            slot_output(&mut wet, &dry, mode, f64::NAN);
            assert_eq!(wet, result);
        }
    }

    #[test]
    fn blend_clamps_and_short_circuits_zero() {
        let dry = [[1., 0.5]];
        let mut wet = [[-1., 0.]];
        slot_output(&mut wet, &dry, SlotMode::Stereo, 0.25);
        assert_eq!(wet, [[0.5, 0.375]]);
        wet[0] = [f32::NAN; 2];
        slot_output(&mut wet, &dry, SlotMode::Side, -0.1);
        assert_eq!(wet, dry);
    }
}
