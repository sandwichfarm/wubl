use serde_json::json;
use wubl_sample::*;

const ROW: [f64; 11] = [0.0, 100.0, 60.0, 0.0, 127.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0];

#[test]
fn the_first_invalid_zone_and_field_win() {
    assert_eq!(check_zones(&ROW), None);
    assert_eq!(check_zones(&[]), None);
    assert_eq!(check_zones(&ROW[..10]).as_deref(), Some("bad keymap zones"));
    assert_eq!(check_zones(&ROW.repeat(MAX_ZONES)), None);
    assert_eq!(
        check_zones(&ROW.repeat(MAX_ZONES + 1)).as_deref(),
        Some("bad keymap zones")
    );
    for (column, bad, error) in [
        (0, -2.0, "bad keymap zone"),
        (0, -1.0, "bad keymap sample"),
        (1, 0.999, "bad keymap zone range"),
        (2, f64::INFINITY, "bad keymap zone range"),
        (3, f64::NAN, "bad keymap zone range"),
        (4, f64::NAN, "bad keymap zone range"),
        (5, f64::NAN, "bad keymap zone start"),
        (6, f64::NAN, "bad keymap zone tune"),
        (7, f64::NAN, "bad keymap zone vlo"),
        (8, f64::NAN, "bad keymap zone vhi"),
        (9, f64::NAN, "bad keymap zone gain"),
    ] {
        let mut row = ROW;
        row[column] = bad;
        let mut rows = [ROW, row, ROW].concat();
        rows[22] = -1.0;
        assert_eq!(check_zones(&rows).as_deref(), Some(error));
    }
}

#[test]
fn normalized_fields_remain_distinct_from_omissions_even_after_rounding() {
    let inverted = [
        1.0, 0.4, 170.0, 50.5, -12.0, 0.4, -0.5, 0.9999, 0.0001, -82.0, 1.0,
    ];
    let fields = normalize_zones(&[ROW, inverted].concat());
    assert_eq!(fields[..5], ROW[..5]);
    assert!(fields[5..10].iter().all(|n| n.is_nan()));
    assert_eq!(
        fields[11..],
        [1.0, 1.0, 127.0, 0.0, 51.0, 0.0, -0.0, 0.0, 1.0, -70.0, 1.0]
    );
    assert!(fields[17].is_sign_negative());
}

#[test]
fn layers_are_anchored_at_the_quietest_hit_and_ties_use_host_order() {
    let rows = [
        [1.0, 36.0, 4.0, -20.0, 3.0],
        [1.0, 36.0, 0.0, -17.0, 1.0],
        [1.0, 36.0, 0.0, -16.0, 2.0],
        [1.0, 36.0, 0.0, -20.0, 0.0],
        [1.0, 72.0, 0.0, f64::NAN, 1.0],
        [1.0, 72.0, 0.0, 10.0, 0.0],
        [1.0, 72.0, 0.0, -1000.0, 1.0],
        [1.0, f64::NAN, 70.0, f64::NAN, 0.0],
        [1.0, f64::NAN, 0.0, -10.0, 0.0],
    ]
    .concat();
    let result = auto_keymap(&rows, 3.0, 12.0, 127.0, true);
    let zones = result.as_chunks::<11>().0;
    assert_eq!(
        zones.iter().map(|z| z[0]).collect::<Vec<_>>(),
        [3.0, 0.0, 1.0, 2.0, 6.0, 4.0, 5.0, 7.0, 8.0]
    );
    assert_eq!(zones[0][2..5], [36.0, 24.0, 54.0]);
    assert_eq!(zones[1][6], 4.0);
    assert_eq!(zones[2][8], 0.499);
    assert_eq!(zones[3][7], 0.5);
    assert_eq!(zones[4][2..5], [72.0, 55.0, 84.0]);
    assert!(zones[7][6].is_nan());
    assert_eq!(zones[8][2..5], [127.0; 3]);
    let flat = auto_keymap(&rows, 0.0, 12.0, 36.0, false);
    assert!(
        flat.as_chunks::<11>()
            .0
            .iter()
            .all(|z| z[7].is_nan() && z[8].is_nan())
    );
    let missing = auto_keymap(&rows[20..30], 2.0, 4.0, 36.0, true);
    assert!(missing[8].is_nan());
    assert!(auto_keymap(&[], 3.0, 12.0, 36.0, true).is_empty());
}

#[test]
fn disabling_layers_groups_silent_recordings() {
    let rows = [1.0, 60.0, 0.0, f64::NEG_INFINITY, 0.0].repeat(2);
    let zones = auto_keymap(&rows, 3.0, 12.0, 36.0, false);
    assert!(zones[8].is_nan() && zones[18].is_nan());
}

fn instrument() -> Keymap {
    let zones: Vec<_> = (0..4)
        .map(|sample| {
            json!({
                "sample": sample, "frames": 25, "root": 60, "lo": 10, "hi": 120,
            })
        })
        .collect();
    serde_json::from_value(json!({"zones": zones})).unwrap()
}

#[test]
fn candidates_share_turns_across_notes_and_reset_for_each_playback() {
    let mut map = instrument();
    map.zones[1].vlo = 0.5;
    map.zones[2].hi = 60.0;
    map.zones[3].lo = 61.0;
    let mut rr = RoundRobin::default();
    assert!(keymap_zone(&map, 121.0, 1.0, &mut rr, SAMPLE_RATE).is_none());
    for (pitch, vel, sample) in [
        (60.0, 1.0, 0),
        (59.0, 0.5, 1),
        (60.0, 0.2, 0),
        (61.0, 1.0, 0),
        (60.0, 0.5, 2),
        (60.0, 0.0, 2),
        (61.0, 1.0, 1),
    ] {
        assert_eq!(
            keymap_zone(&map, pitch, vel, &mut rr, SAMPLE_RATE)
                .unwrap()
                .sample,
            sample
        );
    }
    let mut resumed = rr.clone();
    rr.clear();
    assert_eq!(
        keymap_zone(&map, 61.0, 1.0, &mut rr, SAMPLE_RATE)
            .unwrap()
            .sample,
        0
    );
    assert_eq!(
        keymap_zone(&map, 61.0, 1.0, &mut resumed, SAMPLE_RATE)
            .unwrap()
            .sample,
        3
    );
    map.zones.truncate(1);
    let z = &mut map.zones[0];
    z.start = 7.0;
    z.gain = 0.125;
    z.tune = -20.0;
    z.reverse = true;
    assert_eq!(
        keymap_zone(&map, 62.0, 1.0, &mut rr, 24000.0).unwrap(),
        Zone {
            sample: 0,
            start: 4.0,
            frames: 13.0,
            semis: 2.2,
            gain: 0.125,
            reverse: true,
        }
    );
}

#[test]
fn seeded_turns_match_the_recorded_sequence() {
    let mut map = instrument();
    map.random = true;
    let mut rr = RoundRobin::default();
    for sample in [
        1, 3, 2, 2, 3, 2, 3, 2, 1, 0, 1, 2, 3, 0, 1, 0, 2, 3, 2, 3, 3, 0, 0, 0, 3, 0, 3, 2, 0, 0,
        0, 0,
    ] {
        assert_eq!(
            keymap_zone(&map, 60.0, 1.0, &mut rr, SAMPLE_RATE)
                .unwrap()
                .sample,
            sample
        );
    }
}

#[cfg(feature = "bindings")]
#[test]
fn editor_resolves_the_same_candidates_and_seed_for_long_sessions() {
    use wubl_sample::editor::{key_indices, key_zone};
    let mut rows = [ROW; 4];
    for (i, row) in rows.iter_mut().enumerate() {
        row[0] = i as f64;
    }
    let rows = rows.concat();
    assert!(key_indices(&rows, 72.0, 1.1).is_empty());
    assert!(key_zone(&rows, &[], 72.0, 0.0, false, SAMPLE_RATE).is_empty());
    let candidates = key_indices(&rows, 72.0, 1.0);
    assert_eq!(candidates, [0, 1, 2, 3]);
    for (i, index) in [3.0, 2.0, 1.0, 1.0, 3.0, 0.0, 2.0, 3.0]
        .into_iter()
        .enumerate()
    {
        let zone = key_zone(
            &rows,
            &candidates,
            72.0,
            9_123_456_789.0 + i as f64,
            true,
            SAMPLE_RATE,
        );
        assert_eq!(zone, [index, 0.0, 100.0, 12.0]);
    }
}
