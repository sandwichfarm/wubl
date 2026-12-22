use wubl_project::*;

#[test]
fn older_files_must_fit_the_entire_legacy_layout() {
    assert_eq!(compact_rows(16, 32, 7.0, false, false), 8);
    assert_eq!(compact_rows(16, 8, -1.0, false, false), 8);
    assert_eq!(compact_rows(8, 8, 7.0, false, false), 0);
    assert_eq!(compact_rows(16, 33, 7.0, false, false), 0);
    assert_eq!(compact_rows(16, 32, 8.0, false, false), 0);
    assert_eq!(compact_rows(16, 32, 0.0, true, false), 0);
    assert_eq!(compact_rows(16, 32, 0.0, false, true), 0);
}

#[test]
fn project_defaults_preserve_valid_values() {
    let bar = 3840.0;
    assert_eq!(
        project_defaults(f64::NAN, f64::NAN, f64::NAN, None, bar),
        [0.0, bar, 0.0, 2.0]
    );
    assert_eq!(
        project_defaults(-0.2, 0.0, f64::INFINITY, Some(0), bar),
        [0.0, bar, 0.0, 1.0]
    );
    assert_eq!(
        project_defaults(1.2, 0.25, 30.0, Some(99), bar),
        [1.0, 0.25, 30.0, 8.0]
    );
    assert_eq!(
        project_defaults(0.7, 240.0, -0.5, Some(4), bar),
        [0.7, 240.0, -0.5, 4.0]
    );
    assert!(project_defaults(-0.0, 0.0, 0.0, None, bar)[0].is_sign_positive());
}

#[test]
fn bus_faders_clamp_track_faders_retain_infinity() {
    for bus in [true, false] {
        assert_eq!(channel_volume(None, bus), -70.0);
        assert_eq!(channel_volume(Some(-3.0), bus), -3.0);
    }
    assert_eq!(channel_volume(Some(f64::NAN), true), 0.0);
    assert_eq!(channel_volume(Some(f64::NAN), false), -6.0);
    assert_eq!(channel_volume(Some(f64::INFINITY), true), 6.0);
    assert_eq!(channel_volume(Some(f64::INFINITY), false), f64::INFINITY);
    assert_eq!(channel_volume(Some(f64::NEG_INFINITY), true), -70.0);
    assert_eq!(
        channel_volume(Some(f64::NEG_INFINITY), false),
        f64::NEG_INFINITY
    );
    assert_eq!(channel_pan(f64::INFINITY), 0.0);
    assert_eq!(channel_pan(-2.0), -1.0);
    assert_eq!(channel_pan(1.5), 1.0);
    assert_eq!(channel_pan(0.2), 0.2);
}

#[test]
fn sends_omit_empty_lists_and_pad_live_returns() {
    assert!(send_levels(&[], 2).is_empty());
    assert!(send_levels(&[f64::NAN, f64::INFINITY, -80.0, -70.0, 0.0], 4).is_empty());
    let partial = send_levels(&[-70.0, -69.9, f64::NAN, 10.0], 5);
    assert_eq!(partial.len(), 5);
    assert!(partial[0].is_nan() && partial[2].is_nan() && partial[4].is_nan());
    assert_eq!(partial[1], -69.9);
    assert_eq!(partial[3], 6.0);
    assert_eq!(send_levels(&[1.0; 9], 12), [1.0; 8]);
}

#[test]
fn device_blend_and_sidechain_omit_defaults() {
    for value in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN, 1.0, 2.0] {
        assert_eq!(slot_mix(value), None);
    }
    assert_eq!(slot_mix(0.5), Some(0.5));
    assert_eq!(slot_mix(-0.5), Some(0.0));
    assert!(!valid_sidechain(0));
    assert!(valid_sidechain(1));
    assert!(valid_sidechain(64));
    assert!(!valid_sidechain(65));
}

#[test]
fn recorded_takes_wrap_snap_and_clamp() {
    assert_eq!(
        recorded_note(960.0, -120.0, 120.0, -1.0, 240.0),
        [0.0, 240.0, 0.0]
    );
    assert_eq!(
        recorded_note(960.0, -240.0, 3000.0, 1.4, 240.0),
        [720.0, 960.0, 1.0]
    );
    assert_eq!(
        recorded_note(960.0, 1080.0, 1440.0, 0.1, 240.0),
        [240.0, 480.0, 0.1]
    );
    assert_eq!(recorded_note(960.0, 1.5, -4.0, 0.3, 0.0), [2.0, 1.0, 0.3]);
    assert_eq!(
        recorded_note(100.0, 3.0, 3.0, 0.5, 240.0),
        [0.0, 100.0, 0.5]
    );
    assert!(recorded_note(960.0, 0.0, f64::NAN, 0.5, 1.0)[1].is_nan());
    let invalid = recorded_note(f64::NAN, 1.0, 2.0, f64::NAN, 1.0);
    assert!(invalid.iter().all(|v| v.is_nan()));
}
