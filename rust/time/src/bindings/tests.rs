use super::*;

#[test]
fn frozen_spans_cover_carry_seek_loop_and_silent_preroll() {
    let mut timeline = TempoTimeline::new(&[2.0, 120.0, 0.0, 4.0, 60.0, 0.0], 120.0);
    let start = 4_294_967_296.0;
    let anchors = [
        start - 10.0,
        0.0,
        start + 5.0,
        4.0,
        start + 5.0,
        6.0,
        start + 9.0,
        -1.0,
    ];
    assert_eq!(
        timeline.frozen_spans(120.0, 48_000.0, start, 40.0, &anchors),
        [20.0, 0.0, 10.0, 400.0, 10.0, 8.0, 0.0, 68.0, 12.0],
    );
    assert!(
        timeline
            .frozen_spans(120.0, 48_000.0, start, 17.0, &anchors[6..])
            .is_empty()
    );
    let anchor = [start, 1.0];
    for (base, rate, source) in [
        (120.0, 48_000.0, 50.0),
        (120.0, 96_000.0, 100.0),
        (60.0, 96_000.0, 200.0),
    ] {
        assert_eq!(
            timeline.frozen_spans(base, rate, start, 9.0, &anchor),
            [source, 0.0, 18.0]
        );
    }
}

#[test]
fn indexed_seek_matches_linear_integration_including_duplicate_and_equal_steps() {
    let mut timeline = TempoTimeline::new(
        &[
            0.0, 113.0, 0.0, 15.0, 113.0, 0.0, 45.0, 88.0, 0.0, 45.0, 120.0, 0.0, 240.0, 210.0,
            120_000.0,
        ],
        113.0,
    );
    for tick in (0..124_000).step_by(37).chain([15, 45, 240, 120_240]) {
        let frame = timeline.frame(113.0, tick as f64, 44_100.0, 0.0);
        assert_eq!(
            timeline.frozen_spans(113.0, 44_100.0, 0.0, 1.0, &[0.0, tick as f64]),
            [frame * 2.0, 0.0, 2.0]
        );
    }
}

#[test]
fn anchors_and_tempo_steps_use_full_precision() {
    let frame = frame_at(100.0, 4_294_967_296.0, 120.0, 101.0, 48_000.0);
    assert_eq!(frame, 4_294_967_321.0);
    assert_eq!(
        first_tick_at_or_after(100.0, 4_294_967_296.0, 120.0, frame, 48_000.0),
        101.0
    );
    assert_eq!(
        tick_at(100.0, 4_294_967_296.0, 120.0, frame + 1.0, 48_000.0),
        101.0
    );
    let timeline = TempoTimeline::new(&[240.0, 180.0, 480.0, 720.0, 90.0, 0.0], 120.0);
    let pairs = timeline.steps();
    assert_eq!(pairs, [240.0, 150.0, 480.0, 180.0, 720.0, 90.0]);
    let loaded = TempoTimeline::from_steps(&pairs);
    assert_eq!(loaded.after(479.0), 1);
    assert_eq!(loaded.after(480.0), 2);
    assert_eq!(loaded.frame(120.0, 720.0, 48_000.0, 0.0), 14800.0);
}

#[test]
fn grid_retains_source_indices_and_bounds_each_pulse_batch() {
    let data = [
        3.0, 7.0, 8.0, 3.0, 2.0, 2.0, 3.0, 1.0, 4.0, 4.0, 0.0, 4.0, 6.0, 8.0, -1.0,
    ];
    assert!(valid_meter(3.0, 7.0, 8.0, Some(vec![2.0, 2.0, 3.0])));
    assert!(!valid_meter(1.0, 4.0, 4.0, Some(vec![])));
    assert!(valid_meter(1.0, 4.0, 4.0, None));
    assert_eq!(normalize_meter(&data), [0, 2]);
    assert_eq!(meter_beat(8.0), 480.0);
    assert_eq!(meter_bar(7.0, 8.0), 3360.0);
    let grid = MeterGrid::new(&data);
    assert_eq!(grid.anchors(), [-1.0, 0.0, 0.0, 7680.0, 2.0, 11040.0]);
    assert_eq!(grid.tick(3.0), 7680.0);
    assert_eq!(grid.index_at(7680.0), 1);
    assert_eq!(grid.bar(9360.0), 3.5);
    assert_eq!(grid.floor(9360.0), 7680.0);
    assert_eq!(grid.snap(9360.0, true), 9600.0);
    assert_eq!(grid.position(8400.0), "003.2.2");
    assert_eq!(
        grid.pulses(7680.0, 20_000.0, 3),
        [7680.0, 1.0, 8640.0, 0.0, 9600.0, 0.0]
    );
}
