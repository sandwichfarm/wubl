use wubl_project::Field::*;
use wubl_project::*;

#[test]
fn header_checks_bpm_then_capacity_then_master() {
    for bpm in [
        None,
        Some(-1.0),
        Some(19.99),
        Some(300.01),
        Some(f64::INFINITY),
    ] {
        assert_eq!(header_error(bpm, 0, 0, Text).as_deref(), Some("bad bpm"));
    }
    for count in [-1, 0, 65] {
        assert_eq!(
            header_error(Some(20.0), count, 3, Text).as_deref(),
            Some("bad tracks")
        );
    }
    for rows in [-1, 0, 7, 9, 15, 17] {
        assert_eq!(
            header_error(Some(300.0), 64, rows, Text).as_deref(),
            Some("bad scenes")
        );
    }
    assert_eq!(
        header_error(Some(70.0), 1, 8, Null).as_deref(),
        Some("bad master volume")
    );
    assert_eq!(header_error(Some(f64::NAN), 1, 16, Missing), None);
    assert_eq!(header_error(Some(300.0), 64, 8, Number), None);
}

#[test]
fn buses_accept_null_placeholders_and_limit_each_chain() {
    for count in [-1, 9] {
        assert_eq!(bus_error(count, -1).as_deref(), Some("bad returns"));
        assert_eq!(bus_error(8, count).as_deref(), Some("bad master chain"));
        assert!(!valid_return(Object, count));
    }
    assert_eq!(bus_error(0, 8), None);
    assert_eq!(bus_error(8, 0), None);
    assert!(valid_return(Null, 0));
    assert!(valid_return(Array, 0));
    assert!(valid_return(Object, 8));
    for kind in [Missing, Boolean, Number, Text, Other] {
        assert!(!valid_return(kind, 0));
    }
}

#[test]
fn track_and_bus_device_contracts_differ() {
    assert_eq!(
        device_error(true, Number, Text, Null, Other).as_deref(),
        Some("bad bus device")
    );
    assert_eq!(
        device_error(false, Text, Number, Null, Other).as_deref(),
        Some("bad device")
    );
    for bus in [true, false] {
        assert_eq!(
            device_error(bus, Text, Text, Null, Other).as_deref(),
            Some("bad bypass")
        );
        assert_eq!(device_error(bus, Text, Text, Missing, Missing), None);
        assert_eq!(device_error(bus, Text, Text, Boolean, Text), None);
    }
    assert_eq!(
        device_error(false, Text, Text, Boolean, Null).as_deref(),
        Some("bad sidechain")
    );
    assert_eq!(device_error(true, Text, Text, Boolean, Null), None);
}

#[test]
fn tracks_match_document_rows_before_editor_checks() {
    assert_eq!(
        track_error(Null, 0, 8, None, Text).as_deref(),
        Some("bad track")
    );
    assert_eq!(
        track_error(Object, 8, 16, None, Number).as_deref(),
        Some("bad slots")
    );
    assert_eq!(
        track_error(Object, 8, 8, Some("piano".into()), Other).as_deref(),
        Some("bad editor")
    );
    assert_eq!(
        track_error(Object, 16, 16, None, Null).as_deref(),
        Some("bad editor lock")
    );
    assert_eq!(track_error(Object, 8, 8, None, Missing), None);
    for editor in ["roll", "steps", "tracker"] {
        assert_eq!(
            track_error(Array, 16, 16, Some(editor.into()), Boolean),
            None
        );
    }
}

#[test]
fn compatible_routing_fields() {
    assert_eq!(
        routing_error(Null, 9, Text, Null).as_deref(),
        Some("bad sends")
    );
    assert_eq!(
        routing_error(Array, 9, Text, Null).as_deref(),
        Some("too many effects")
    );
    assert_eq!(
        routing_error(Array, 8, Text, Null).as_deref(),
        Some("bad group")
    );
    assert_eq!(
        routing_error(Missing, 0, Boolean, Null).as_deref(),
        Some("bad output")
    );
    assert_eq!(routing_error(Missing, -1, Missing, Missing), None);
    assert_eq!(routing_error(Array, 8, Boolean, Text), None);
}

#[test]
fn frozen_frames_are_positive_integers_and_clips_require_safe_ticks() {
    let safe = 9_007_199_254_740_991.0;
    for value in [-1.0, 0.0, 1.5, f64::NAN, f64::INFINITY] {
        assert!(!valid_frozen(1, value));
        assert!(!valid_clip(value, Array));
    }
    assert!(!valid_frozen(0, 1.0));
    assert!(valid_frozen(1, safe + 1.0));
    assert!(!valid_clip(safe + 1.0, Array));
    assert!(valid_clip(safe, Array));
    assert!(valid_clip(1.0, Array));
    assert!(!valid_clip(1.0, Object));
}

#[test]
fn scene_follow_enumerates_actions_and_closed_ranges() {
    for action in ["next", "prev", "first", "any", "again", "stop"] {
        assert!(valid_follow(1.0, action, None));
        assert!(valid_follow(64.0, action, Some(0.0)));
        assert!(valid_follow(20.0, action, Some(1.0)));
    }
    assert!(!valid_follow(1.0, "last", None));
    for bars in [0.0, 1.5, 65.0, f64::NAN] {
        assert!(!valid_follow(bars, "next", None));
    }
    for chance in [-0.01, 1.01, f64::NAN] {
        assert!(!valid_follow(1.0, "next", Some(chance)));
    }
}
