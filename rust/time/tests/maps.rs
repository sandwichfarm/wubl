use wubl_time::{
    MeterMap, MeterPoint, TempoPoint, TempoSegment, TempoStep, compile_tempo, frame_at, meter_bar,
    meter_beat, meter_groups, next_tempo_step, normalize_meter, song_frame, tempo_at, valid_meter,
};

fn meter(bar: f64, beats: f64, unit: f64) -> MeterPoint {
    MeterPoint {
        bar,
        beats,
        unit,
        groups: None,
    }
}

#[test]
fn validation_filters_bad_signatures_before_resolving_edits() {
    for point in [
        meter(0.0, 4.0, 4.0),
        meter(10_001.0, 4.0, 4.0),
        meter(2.5, 4.0, 4.0),
        meter(2.0, 2.5, 4.0),
        meter(2.0, 0.0, 8.0),
        meter(2.0, 33.0, 8.0),
        meter(2.0, f64::NAN, 8.0),
        meter(2.0, 4.0, 1.0),
        meter(2.0, 4.0, 6.0),
    ] {
        assert!(!valid_meter(&point));
    }
    for unit in [2.0, 4.0, 8.0, 16.0, 32.0] {
        assert!(valid_meter(&meter(10_000.0, 32.0, unit)));
    }
    for groups in [
        vec![],
        vec![1.0; 5],
        vec![1.0, 2.0],
        vec![0.0, 4.0],
        vec![1.5, 2.5],
    ] {
        assert!(!valid_meter(&MeterPoint {
            groups: Some(groups),
            ..meter(1.0, 4.0, 4.0)
        }));
    }
    let edits = [
        meter(3.0, 4.0, 4.0),
        meter(2.0, 5.0, 16.0),
        meter(3.0, 7.0, 8.0),
        meter(3.0, 5.0, 3.0),
    ];
    assert_eq!(normalize_meter(&edits), [1, 2]);
    assert_eq!(
        MeterMap::new(&edits).anchors().collect::<Vec<_>>(),
        [(None, 0.0), (Some(1), 3840.0), (Some(2), 5040.0)]
    );
}

#[test]
fn compound_and_grouped_pulses_can_resume_mid_bar() {
    let compound = meter(1.0, 6.0, 8.0);
    let odd = MeterPoint {
        groups: Some(vec![2.0, 2.0, 3.0]),
        ..meter(3.0, 7.0, 8.0)
    };
    assert_eq!(meter_groups(&compound).collect::<Vec<_>>(), [3.0, 3.0]);
    assert_eq!(meter_groups(&odd).collect::<Vec<_>>(), [2.0, 2.0, 3.0]);
    assert_eq!(
        meter_groups(&meter(1.0, 6.0, 4.0)).collect::<Vec<_>>(),
        [1.0; 6]
    );
    assert_eq!(
        meter_groups(&meter(1.0, 7.0, 8.0)).collect::<Vec<_>>(),
        [1.0; 7]
    );
    let map = MeterMap::new(&[compound, odd]);
    assert_eq!(meter_bar(map.meter(5760.0)), 3360.0);
    assert_eq!(meter_beat(map.meter(0.0)), 480.0);
    assert_eq!(map.tick(3.5), 7440.0);
    assert_eq!(map.bar(7440.0), 3.5);
    assert_eq!(map.floor(7440.0), 5760.0);
    assert_eq!(map.snap(7440.0, false), 9120.0);
    assert_eq!(map.snap(7440.0, true), 7680.0);
    assert_eq!(map.snap(-720.0, true), -480.0);
    assert_eq!(map.position(6480.0), "003.2.2");
    assert_eq!(
        map.pulses(2881.0, 9120.0).collect::<Vec<_>>(),
        [
            (4320.0, false),
            (5760.0, true),
            (6720.0, false),
            (7680.0, false)
        ]
    );
    assert_eq!(
        map.pulses(9120.0, 9121.0).collect::<Vec<_>>(),
        [(9120.0, true)]
    );
    assert_eq!(map.pulses(-100.0, 0.0).next(), None);
    assert_eq!(map.pulses(f64::NAN, 1.0).next(), None);
    assert_eq!(map.pulses(0.0, f64::NAN).next(), None);
    assert_eq!(map.pulses(1e25, f64::INFINITY).count(), 3);
}

#[test]
fn arbitrary_signature_changes_round_trip_every_tick() {
    let points: Vec<_> = (1..=64)
        .map(|i| {
            meter(
                f64::from(i),
                f64::from(i * 11 % 32 + 1),
                [2.0, 4.0, 8.0, 16.0, 32.0][i as usize % 5],
            )
        })
        .collect();
    let map = MeterMap::new(&points);
    for tick in (0..map.tick(65.0) as u32).step_by(7) {
        let tick = f64::from(tick);
        assert_eq!(map.tick(map.bar(tick)), tick);
        assert!(map.floor(tick) <= tick);
    }
}

fn point(tick: f64, bpm: f64, ramp: Option<f64>) -> TempoPoint {
    TempoPoint { tick, bpm, ramp }
}

#[test]
fn a_truncated_ramp_and_duplicate_jumps_match_the_original_export() {
    let steps = compile_tempo(
        &[
            point(1200.0, 400.0, None),
            point(0.0, 123.4, None),
            point(240.0, 122.99, Some(1300.0)),
            point(1200.0, 15.0, Some(0.0)),
            point(1440.0, 300.0, Some(241.0)),
        ],
        120.0,
    );
    let expected = [
        (0.0, 123.4),
        (240.0, 123.33),
        (480.0, 123.26),
        (720.0, 123.2),
        (960.0, 123.13),
        (1200.0, 300.0),
        (1200.0, 20.0),
        (1440.0, 160.0),
        (1680.0, 300.0),
    ];
    assert_eq!(steps, expected.map(|(tick, bpm)| TempoStep { tick, bpm }));
    assert_eq!(tempo_at(&steps, 120.0, -1.0), 120.0);
    assert_eq!(tempo_at(&steps, 120.0, 1200.0), 20.0);
    assert_eq!(next_tempo_step(&steps, 1200.0), 1440.0);
    assert_eq!(next_tempo_step(&steps, 1680.0), f64::INFINITY);
    for (tick, frame) in [
        (0.0, 777.0),
        (240.0, 6137.0),
        (480.0, 11500.0),
        (1200.0, 27607.0),
        (1440.0, 60682.0),
        (1680.0, 64816.0),
        (1900.0, 66837.0),
        (1_623_488.0, 14_965_177.0),
    ] {
        assert_eq!(song_frame(&steps, 120.0, tick, 44_100.0, 777.0), frame);
    }
}

#[test]
fn unchanged_bpm_does_not_accumulate_rounding() {
    let steps: Vec<_> = (0..10_000)
        .map(|i| TempoStep {
            tick: f64::from(i),
            bpm: 123.45,
        })
        .collect();
    assert_eq!(
        song_frame(&steps, 123.45, 10_000.0, 44_100.0, 0.0),
        song_frame(&[], 123.45, 10_000.0, 44_100.0, 0.0)
    );
    let ramp = compile_tempo(&[point(0.0, 150.0, Some(480.0))], 90.0);
    assert_eq!(ramp[0].bpm, 120.0);
    assert_eq!(ramp[1].bpm, 150.0);
}

#[test]
fn overlapping_ramps_match_an_independently_advanced_sample_clock() {
    let source: Vec<_> = (0..64)
        .map(|i| {
            point(
                f64::from(i * 17 % 64) * 960.0,
                20.0 + f64::from(i * 29_237 % 28_000) / 100.0,
                Some(f64::from(i * 73 % 1493 + 1)),
            )
        })
        .collect();
    let steps = compile_tempo(&source, 121.5);
    let mut seg = TempoSegment {
        tick0: 0.0,
        frame0: 10_000_000_000.0,
        bpm: 121.5,
    };
    for (i, step) in steps.iter().enumerate() {
        let frame = frame_at(seg, step.tick, 44_100.0);
        assert_eq!(
            song_frame(&steps, 121.5, step.tick, 44_100.0, 10_000_000_000.0),
            frame
        );
        assert_eq!(tempo_at(&steps, 121.5, step.tick), step.bpm);
        assert_eq!(
            next_tempo_step(&steps, step.tick),
            steps.get(i + 1).map_or(f64::INFINITY, |s| s.tick)
        );
        if step.bpm != seg.bpm {
            seg = TempoSegment {
                tick0: step.tick,
                frame0: frame,
                bpm: step.bpm,
            };
        }
    }
}
