use serde_json::json;
use wubl_sample::*;

#[test]
fn region_validation_is_ordered_and_bounds_are_inclusive() {
    for (start, frames) in [
        (f64::NAN, 1.0),
        (-1.0, 1.0),
        (0.0, 0.0),
        (0.0, f64::NAN),
        (1.0, MAX_SAMPLE_FRAMES + 1.0),
    ] {
        assert_eq!(
            check_region(start, frames, -1.0, f64::NAN).as_deref(),
            Some("bad audio region")
        );
    }
    for bpm in [19.9, 1000.0, f64::NAN] {
        assert_eq!(
            check_region(0.0, 1.0, bpm, f64::NAN).as_deref(),
            Some("bad audio bpm")
        );
    }
    assert_eq!(
        check_region(0.0, 1.0, 120.0, f64::INFINITY).as_deref(),
        Some("bad audio gain")
    );
    for bpm in [20.0, 999.0] {
        assert_eq!(check_region(0.0, MAX_SAMPLE_FRAMES, bpm, 0.0), None);
    }
}

#[test]
fn normalized_regions_sort_then_truncate_and_keep_a_single_origin() {
    let slices = [32.0, 30.5, 0.0, 12.0, -0.5, -12.0, 12.4, f64::NAN];
    assert_eq!(
        normalize_region(0.5, 31.5, 40.0, &slices),
        [1.0, 32.0, 24.0, 0.0, 12.0, 31.0]
    );
    assert_eq!(normalize_region(-9.0, 0.01, f64::NAN, &[]), [0.0, 1.0, 0.0]);
    assert_eq!(normalize_region(-0.5, 1.0, -72.0, &[])[0].to_bits(), 0);
    assert_eq!(normalize_slices(&[], 0.0), [0.0]);
    let reverse: Vec<_> = (1..=92).rev().map(f64::from).collect();
    let points = normalize_slices(&reverse, 93.0);
    assert_eq!(points.len(), MAX_SLICES);
    assert_eq!((points[0], points[63]), (0.0, 63.0));
}

#[test]
fn timing_and_guessing_use_absolute_frames() {
    assert_eq!(ticks_per_frame(120.0, 48000.0), 0.04);
    assert_eq!(warp_ratio(false, 174.0, 87.0), 1.0);
    assert_eq!(warp_ratio(true, 174.0, 87.0), 2.0);
    assert_eq!(audio_bars(0.0, 120.0), 1.0);
    assert_eq!(audio_bars(144000.0, 120.0), 2.0);
    assert_eq!(guess_bpm(0.0), 120.0);
    assert_eq!(guess_bpm(355200.0), 129.73);
    assert_eq!(guess_bpm(144000.0), 80.0);
    assert_eq!(grid_slices(10.0, 4.0), [0.0, 3.0, 5.0, 8.0]);
    assert_eq!(grid_slices(10.0, -1.0), [0.0]);
    assert_eq!(grid_slices(128.0, 100.0).len(), MAX_SLICES);
}

#[test]
fn notes_use_the_source_tempo_when_warped_and_clip_at_the_end() {
    let slices = [0.0, 1.0, 24000.0, 48000.0];
    assert_eq!(
        audio_notes(96000.0, &[], 10.0, false, 120.0, 60.0),
        [0.0, 10.0, 60.0]
    );
    assert_eq!(
        audio_notes(96000.0, &slices, 1000.0, true, 120.0, 60.0),
        [0.0, 1.0, 36.0, 0.0, 960.0, 37.0, 960.0, 40.0, 38.0]
    );
    assert_eq!(
        audio_notes(96000.0, &slices[2..], 2000.0, false, 120.0, 60.0),
        [480.0, 480.0, 36.0, 960.0, 960.0, 37.0]
    );
}

#[test]
fn source_or_stretch_is_selected_before_scaling_to_the_device_rate() {
    let mut clip: AudioClip = serde_json::from_value(json!({
        "sample": 4, "start": 480, "frames": 9600, "bpm": 174,
    }))
    .unwrap();
    let plain = zone_for(&clip, 63.0, 87.0, 44100.0).unwrap();
    assert_eq!(
        plain,
        Zone {
            sample: 4,
            start: 441.0,
            frames: 8820.0,
            semis: 3.0,
            gain: 1.0,
            reverse: false,
        }
    );
    clip.warp = true;
    clip.reverse = true;
    clip.gain = 0.5;
    clip.slices = vec![0.0, 4800.0];
    clip.stretched = Some(Stretched {
        sample: 8,
        bpm: 87.0,
    });
    for pitch in [35.0, 38.0] {
        assert!(zone_for(&clip, pitch, 87.0, SAMPLE_RATE).is_none());
    }
    let fractional = zone_for(&clip, 36.5, 87.0, SAMPLE_RATE).unwrap();
    assert!(fractional.start.is_nan() && fractional.frames.is_nan());
    let last = zone_for(&clip, 37.0, 87.0000001, 44100.0).unwrap();
    assert_eq!(
        last,
        Zone {
            sample: 8,
            start: 9702.0,
            frames: 8820.0,
            semis: 0.0,
            gain: 0.5,
            reverse: true,
        }
    );
    assert_eq!(zone_for(&clip, 36.0, 87.01, SAMPLE_RATE).unwrap().sample, 4);
    clip.warp = false;
    assert_eq!(
        zone_for(&clip, 36.0, 87.0, SAMPLE_RATE).unwrap().frames,
        4800.0
    );
}

#[cfg(feature = "bindings")]
#[test]
fn editor_zone_resolves_the_selected_sample_index() {
    use wubl_sample::editor::audio_zone;
    let metadata = [10.0, 90.0, 120.0, 1.0, 60.0];
    assert_eq!(
        audio_zone(&metadata, vec![0.0, 30.0], 36.0, 60.0, 48000.0),
        [1.0, 20.0, 60.0, 0.0]
    );
    assert_eq!(
        audio_zone(&metadata, vec![], 62.0, 120.0, 48000.0),
        [0.0, 10.0, 90.0, 2.0]
    );
    assert!(audio_zone(&metadata, vec![0.0, 30.0], 50.0, 60.0, 48000.0).is_empty());
    assert!(audio_zone(&[], vec![], 36.0, 60.0, 48000.0).is_empty());
}
