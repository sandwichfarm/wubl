use wubl_sample::{resample, stretch, to_mono, transient_slices};

// Golden sample bits from the engine at 7023da4. The odd tail deliberately
// exercises partial frames. The Wasm tests verify the full SHA-256 addresses.
fn stereo() -> Vec<f32> {
    (0..16521)
        .map(|i| (((i * 73 + 19) % 1009) - 504) as f32 / 512.0)
        .collect()
}

fn fingerprint(samples: &[f32]) -> u64 {
    samples.iter().fold(0xcbf29ce484222325, |state, sample| {
        state.wrapping_mul(0x100000001b3) ^ u64::from(sample.to_bits())
    })
}

#[test]
fn stereo_to_mono_rounds_after_downmix() {
    assert_eq!(
        to_mono(&[f32::MAX, f32::MAX, 1.0, -0.5, 1.0]),
        [f32::MAX, 0.25]
    );
    assert!(to_mono(&[]).is_empty());
    assert_eq!(fingerprint(&to_mono(&stereo())), 0x09a5eed9aac948f5);
}

#[test]
fn linear_resampling_matches_the_source_at_both_ends() {
    let source = stereo();
    assert_eq!(resample(&source, 48000.0, 48000.0), source);
    assert_eq!(
        fingerprint(&resample(&source, 44100.0, 48000.0)),
        0x332d1b8954e93c03
    );
    assert_eq!(
        fingerprint(&resample(&source, 96000.0, 44100.0)),
        0xeaaa2d210066a574
    );
    assert_eq!(
        resample(&[0.0, 1.0, 1.0, 0.0], 24000.0, 48000.0),
        [0.0, 1.0, 0.5, 0.5, 1.0, 0.0, 1.0, 0.0]
    );
    let missing = resample(&[1.0], 44100.0, 48000.0);
    assert_eq!(missing.len(), 2);
    assert!(missing.iter().all(|v| v.is_nan()));
    assert!(resample(&source, 0.0, 48000.0).is_empty());
}

#[test]
fn strongest_transients_win_then_sort_by_time() {
    assert_eq!(transient_slices(&[0.0; 511], 1.0, 0.0, 48000.0), [0.0]);
    let mut mono = vec![0.0; 16 * 256];
    for (i, value) in [(1, 0.15), (3, 0.5), (5, 0.95), (12, 0.7)] {
        mono[i * 256..(i + 1) * 256].fill(value);
    }
    assert_eq!(transient_slices(&mono, 2.0, 0.0, 48000.0), [0.0, 1280.0]);
    assert_eq!(
        transient_slices(&mono, 12.0, 0.015, 48000.0),
        [0.0, 1280.0, 3072.0]
    );
    assert_eq!(
        transient_slices(&mono, 16.0, 0.0, 48000.0),
        [0.0, 256.0, 768.0, 1280.0, 3072.0]
    );
}

#[test]
fn a_rise_below_the_relative_threshold_does_not_split_a_sustain() {
    let mono = [[0.5; 256], [0.75; 256], [1.0; 256]].concat();
    assert_eq!(transient_slices(&mono, 8.0, 0.0, 48000.0), [0.0, 512.0]);
}

#[test]
fn equally_strong_onsets_prefer_the_first() {
    let mono = [[0.0; 256], [1.0; 256], [2.0; 256]].concat();
    assert_eq!(transient_slices(&mono, 2.0, 0.0, 48000.0), [0.0, 256.0]);
}

#[test]
fn aligned_grains_match_golden_bytes_including_partial_windows() {
    let input = stereo();
    for (ratio, rate, count, bits) in [
        (0.752, 44100.0, 12424, 0x152608fbaf819966),
        (1.861, 48000.0, 30744, 0xc6a46a32d3db4d03),
        (0.01, 1000.0, 4130, 0x777e8933bf6b440e),
        (9.0, 22050.0, 66080, 0xba184cbbbd44389b),
        (1.42, 100.0, 23458, 0xbd802596f5624bc5),
    ] {
        let output = stretch(&input, ratio, rate);
        assert_eq!(output.len(), count);
        assert_eq!(fingerprint(&output), bits, "ratio {ratio} at {rate} Hz");
    }
}

#[test]
fn stretch_preserves_silence_and_the_no_op_copy() {
    let input = stereo();
    assert_eq!(stretch(&input, 1.0000001, 48000.0), input);
    assert_eq!(stretch(&[], 2.0, 48000.0), [0.0, 0.0]);
    assert_eq!(stretch(&[0.0; 128], 2.0, 1000.0), [0.0; 256]);
}
