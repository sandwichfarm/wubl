use serde_json::json;
use wubl_arrangement::{
    Region, Value, check_arrangement, edit_lane, encode_lane, normalize_automation, normalize_lane,
    normalize_tempo, normalize_timeline, place_region,
};

fn region(source: usize, id: usize, start: f64, length: f64, offset: f64) -> Region {
    Region {
        source,
        id,
        start,
        length,
        offset,
    }
}

#[test]
fn edit_keeps_sorted_references_and_assigns_new_ids_to_splits_in_lane_order() {
    let source = [
        region(0, 3, 35., 7., 1.),  // touching on right
        region(1, 2, 0., 40., 5.),  // split
        region(2, 4, 20., 15., 3.), // fully covered
        region(3, 5, 25., 20., 7.), // start trimmed
        region(4, 7, 0., 2., 4.),   // replaced by id outside the edit
        region(5, 8, 10., 10., 9.), // touching on left
        region(6, 9, 8., 50., 2.),  // second split
    ];
    let edit = region(7, 7, 20., 15., 0.);
    let mut ids = 40..;
    let lane = place_region(&source, edit, || ids.next().unwrap());
    assert_eq!(
        lane,
        [
            region(1, 2, 0., 20., 5.),
            region(6, 9, 8., 12., 2.),
            source[5],
            edit,
            source[0],
            region(1, 40, 35., 5., 40.),
            region(3, 5, 35., 10., 17.),
            region(6, 41, 35., 23., 29.),
        ]
    );
    assert_eq!(ids.next(), Some(42));
}

#[test]
fn packed_edits_keep_ticks_above_u32_and_ignore_incomplete_rows() {
    let start = 6_000_000_000.;
    let packed = [0., start, 32., 9., 1., 1., 1., 0., 1., start + 1., 5., 0.];
    assert_eq!(
        edit_lane(&packed),
        [-1., 0., start, 1., 9., 2., -2., 0., start + 6., 26., 15.,]
    );
    assert_eq!(
        encode_lane(&[region(0, 3, start, 32., 9.)]),
        [0., 3., start, 32., 9.]
    );
    assert!(edit_lane(&packed[..3]).is_empty());
    assert_eq!(
        edit_lane(&[0., 9., 8., 0., 0., 0., 1., 0., 1., 4., 1., 0.]),
        [1., 2., 0.]
    );
    assert_eq!(edit_lane(&[1., f64::NAN, 1., 0.]), [0.]);
}

#[test]
fn lane_import_checks_geometry_before_clips_and_repairs_missing_ids_and_offsets() {
    let rows = [
        [0., 0., 90., -2., 0., 1.],
        [0., 0., 0., 0., 1., 1.],
        [1., -1., 1., 0., 0., 1.],
        [2., 0.5, 1., 0., 0., 1.],
        [3., 1., 50., 0., 16., 1.],
        [4., 1., 30., 0., f64::NAN, 1.],
        [5., 1., 45., 0., 0., 1.],
        [6., 4., 1., 12., 15., 0.],
        [7., f64::INFINITY, 1., 0., 1., 0.],
    ];
    let mut checked = Vec::new();
    let mut ids = 100..;
    let lane = normalize_lane(
        rows.as_flattened(),
        16.,
        || ids.next().unwrap(),
        |i| {
            checked.push(i);
            i == 0
        },
    );
    assert_eq!(checked, [0, 6]);
    assert_eq!(
        lane,
        [
            region(0, 100, 0., 4., 0.),
            region(7, 6, 4., 1., 12.),
            region(0, 101, 5., 85., 5.),
        ]
    );
}

/// The import fast path must be indistinguishable from applying every
/// interactive edit, including the number of ids consumed by erased splits.
#[test]
fn import_equals_repeated_edits_for_unsorted_overlapping_and_replaced_regions() {
    let mut seed = 127u32;
    let mut next = |limit| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 8) % limit
    };
    for _ in 0..256 {
        let mut rows = Vec::new();
        let mut expected = Vec::new();
        let mut ids = 100..;
        for i in 0..64 {
            let r = region(
                i,
                next(48) as usize + 1,
                next(512) as f64,
                next(48) as f64 + 1.,
                next(7) as f64,
            );
            rows.extend([r.id as f64, r.start, r.length, r.offset, 1., 0.]);
            expected = place_region(&expected, r, || ids.next().unwrap());
        }
        let mut fresh = 100..;
        let actual = normalize_lane(&rows, 16., || fresh.next().unwrap(), |_| false);
        assert_eq!(actual, expected);
        assert_eq!(fresh.next(), ids.next());
    }
}

#[test]
fn tempo_keeps_the_last_valid_record_per_tick_and_clamps_bpm() {
    let rows = [
        [9., -1., 1.],
        [3., 100., 1.],
        [3., 180., 0.5],
        [3., f64::NAN, 9.],
        [0., 111., 4.],
        [-0., 400., 2.],
        [6., f64::INFINITY, 3.],
        [7.2, 70., 0.],
    ];
    let actual = normalize_tempo(rows.as_flattened());
    assert_eq!(actual, [-0., 300., 2., 3., 180., 0., 9., 20., 1.]);
    assert!(actual[0].is_sign_negative());
}

#[test]
fn empty_or_invalid_replacement_erases_automation_and_survivors_follow_last_use() {
    let rows = [
        1.,
        1.,
        0.,
        40.,
        2.,
        1.,
        1.,
        35.,
        3.,
        1.,
        9.,
        17.,
        4.,
        1.,
        9.,
        4.,
        1.,
        0.,
        2.,
        4.,
        7.,
        20.,
        7.,
        35.,
        6.,
        -0.5,
        -4.,
        11.,
        3.,
        1.,
        0.,
        f64::NAN,
    ];
    assert_eq!(
        normalize_automation(&rows),
        [3., 1., 9., 4., 5., 2., 6., -0.5, 7., 35.]
    );
    assert!(normalize_automation(&[]).is_empty());
}

#[test]
fn validation_returns_the_first_project_file_error() {
    let valid_clips = |lane: &Value| {
        lane.as_array()
            .unwrap()
            .iter()
            .filter_map(|region| region.get("clip"))
            .all(|clip| clip.get("audio").is_none() && clip["ok"] == true)
    };
    let check = |v: Value| check_arrangement(&v, 2, valid_clips, |m| m[0]["bar"] == 1);
    let cases = [
        (json!(null), "bad arrangement"),
        (json!({}), "bad lanes"),
        (json!({"lanes":[[],[],[]]}), "bad lanes"),
        (json!({"lanes":[null]}), "bad lane"),
        (
            json!({"lanes":[[{"clip":null}]],"meter":1}),
            "bad timeline clip",
        ),
        (
            json!({"lanes":[[{"clip":{"ok":true,"audio":null}}]]}),
            "bad timeline clip",
        ),
        (json!({"lanes":[],"meter":0,"tempo":true}), "bad meter"),
        (json!({"lanes":[],"meter":[{"bar":-1}]}), "bad meter"),
        (
            json!({"lanes":[],"meter":vec![json!({"bar":1});10_001]}),
            "bad meter",
        ),
        (json!({"lanes":[],"tempo":null,"automation":1}), "bad tempo"),
        (
            json!({"lanes":[],"tempo":[],"automation":false}),
            "bad automation",
        ),
    ];
    for (input, message) in cases {
        assert_eq!(check(input), Some(message));
    }
    assert_eq!(
        check(
            json!({"lanes":[[null,{},{"clip":{"ok":true}}]],"meter":[{"bar":1}],"tempo":[],"automation":[]})
        ),
        None
    );
}

#[test]
fn markers_keep_stable_order_and_utf16_width_and_invalid_loops_reset() {
    let timeline = normalize_timeline(&json!({
        "markers":[null,{"tick":1,"name":"x"},{"tick":0,"name":"🎹123456789012345"},{"tick":1,"name":"y"},{"tick":-1,"name":"z"},{"tick":2}],
        "loop":{"startTick":9,"endTick":12,"on":true}
    }));
    assert_eq!(
        timeline,
        json!({
            "loop":{"startTick":9.0,"endTick":12.0,"on":true},
            "markers":[{"tick":0.0,"name":"🎹12345678901234"},{"tick":1.0,"name":"x"},{"tick":1.0,"name":"y"}]
        })
    );
    for (start, end) in [(9., 9.), (-1., 1.), (0., 2.5)] {
        let bad = normalize_timeline(&json!({"loop":{"startTick":start,"endTick":end,"on":true}}));
        assert_eq!(
            bad,
            json!({"loop":{"startTick":0.0,"endTick":15360.0,"on":false},"markers":[]})
        );
    }
}

#[test]
fn positive_lengths_that_round_away_keep_stable_equal_start_order() {
    let start = (1_u64 << 62) as f64;
    let rows = [
        1., start, 2048., 0., 1., 0., 2., start, 1., 0., 1., 0., 3., 0., 12., 0., 1., 0.,
    ];
    let actual = normalize_lane(&rows, 16., || 4, |_| false);
    assert_eq!(actual.iter().map(|r| r.id).collect::<Vec<_>>(), [3, 1, 2]);
}

#[test]
fn replacing_a_colliding_split_id_still_removes_all_surviving_occurrences() {
    let rows = [
        [1., 0., 10., 0., 0., 0.],
        [2., 100., 100., 0., 0., 0.],
        [3., 130., 10., 0., 0., 0.],
        [4., 0., 10., 0., 0., 0.],
        [1., 300., 20., 0., 0., 0.],
    ];
    let actual = normalize_lane(rows.as_flattened(), 16., || 1, |_| false);
    assert_eq!(
        actual.iter().map(|r| r.id).collect::<Vec<_>>(),
        [4, 2, 3, 1]
    );
}
