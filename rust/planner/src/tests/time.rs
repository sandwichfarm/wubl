use super::*;
use wubl_time::{TICKS_PER_BAR, TempoPoint};

#[test]
fn segment_history_before_during_and_after_a_run() {
    let mut p = session(32., 1);
    let origin = 4_294_967_296.;
    p.set_frontier(origin);
    assert_eq!(p.frontier(), origin);
    assert_eq!(p.position_at(origin), None);
    assert_eq!(p.tick_at_frame(origin), None);
    p.set_bpm(900.);
    assert_eq!(p.bpm(), 300.);
    p.set_playing(true);
    assert_eq!(p.tick_at_frame(0.), Some(2.));
    p.set_playing(false);
    p.seek(10.6);
    assert_eq!(p.cue(), 11.);
    assert!(p.play(None));
    assert!(!p.play(Some(42.)));
    assert_eq!(p.position_at(origin - 1.), None);
    assert_eq!(p.song_tick_at_frame(origin), Some(11.));
    assert_eq!(next(&mut p).song, [(origin, 11.)]);
    p.set_bpm(60.);
    next(&mut p);
    assert_eq!(p.tick_at_frame(origin + 31.), Some(31.));
    assert_eq!(p.tick_at_frame(origin + 34.), Some(33.));
    p.stop(&base);
    p.stop(&base);
    assert_eq!(p.song_tick_at_frame(origin + 34.), None);
    assert_eq!(p.position_at(origin + 34.), Some((33., Some(44.))));
    p.play(Some(-1.));
    assert_eq!(p.song_at(0.), 0.);
    for _ in 0..66 {
        p.set_bpm(120.);
        next(&mut p);
    }
    assert_eq!(p.position_at(origin + 64.), None);
}

#[test]
fn wraps_and_edited_loop_keep_decided_positions() {
    let mut p = session(12., 1);
    let mut r = revision(1);
    r.looping = Some(Loop { start: 4., end: 9. });
    p.revise(r);
    p.play(Some(7.));
    let block = next(&mut p);
    assert_eq!(block.song, [(0., 7.), (2., 4.), (7., 4.)]);
    assert!(block.timeline[0]);
    assert_eq!(p.song_at(11.), 8.);
    p.set_ignore_loop(true);
    assert!(p.ignore_loop());
    assert_eq!(next(&mut p).song, [(12., 4.)]);
    assert_eq!(p.song_at(11.), 8.);
    assert_eq!(p.song_at(23.), 15.);
    p.set_ignore_loop(false);
    assert_eq!(next(&mut p).song, [(24., 16.)]);
    for i in 0..20 {
        p.seek(100. + i as f64);
        next(&mut p);
    }
    assert_eq!(p.song_at(p.frontier() - 12.), 119.);
}

#[test]
fn tempo_splits_steps_and_exact_scenes_and_reverts_during_session() {
    let mut p = session(48., 1);
    let mut r = revision(1);
    r.tempo = Some(vec![TempoPoint {
        tick: 8.,
        bpm: 60.,
        ramp: None,
    }]);
    p.revise(r);
    clip(&mut p, 0, 60.);
    p.lane(0, &[81., 0., 0., 1000., 0.]);
    p.queue_scene_at(Some(0), 16.);
    p.play(None);
    let b = next(&mut p);
    assert_eq!(b.song, [(0., 0.), (8., 8.), (24., 16.)]);
    assert_eq!(b.bpm, 120.);
    assert_eq!(p.tick_at_frame(23.), Some(15.));
    assert_eq!(p.tick_at_frame(24.), Some(16.));
    p.back_to_timeline(None);
    p.seek(100.);
    let b = next(&mut p);
    assert_eq!(b.bpm, 60.);
    assert_eq!(b.song, [(48., 100.)]);
    assert_eq!(p.song_tick_at_frame(50.), Some(101.));
}

#[test]
fn meter_quantizes_at_song_bars_and_wraps_under_a_brace() {
    let mut p = session(5., 1);
    let mut r = revision(1);
    r.quantum = TICKS_PER_BAR;
    r.meters = Some(vec![meter(3., 4.)]);
    r.looping = Some(Loop {
        start: 0.,
        end: 1200.,
    });
    p.revise(r);
    clip(&mut p, 0, 60.);
    p.play(Some(1190.));
    next(&mut p);
    p.launch(0, Some(0));
    assert_eq!(p.tracks[0].queued.unwrap().at, 10.);
    next(&mut p);
    assert_eq!(next(&mut p).beats, [(10., true)]);
    p.stop(&base);
    p.set_ignore_loop(true);
    p.play(Some(800.));
    p.seek(50.);
    assert_eq!(p.clock.seek.unwrap().at, 2080.);
    p.stop(&base);
    p.launch(0, Some(0));
    next(&mut p);
    p.seek(73.);
    assert_eq!(p.position_at(20.), Some((5., None)));
    p.join_song();
    assert_eq!(p.clock.song_from, 2880.);
    assert_eq!(p.clock.seek.unwrap().song, 73.);
}

#[test]
fn pulses_span_multiple_tempo_pieces_and_meter_changes() {
    let mut p = session(5000., 1);
    let mut r = revision(1);
    r.meters = Some(vec![
        meter(3., 4.),
        MeterPoint {
            bar: 2.,
            ..meter(5., 8.)
        },
    ]);
    r.tempo = Some(vec![TempoPoint {
        tick: 2880.,
        bpm: 60.,
        ramp: None,
    }]);
    p.revise(r);
    p.play(None);
    assert_eq!(
        next(&mut p).beats,
        [
            (0., true),
            (960., false),
            (1920., false),
            (2880., true),
            (3840., false),
            (4800., false)
        ]
    );
    assert!(p.plan(false, false, &base).beats.is_empty());
}

#[test]
fn subframe_boundaries_never_replay_a_zero_length_loop() {
    let mut p = session(5., 1);
    let mut r = revision(1);
    r.looping = Some(Loop {
        start: 0.,
        end: f64::EPSILON,
    });
    p.revise(r);
    p.play(None);
    // At this magnitude adding an epsilon cannot advance a floating point tick.
    p.set_frontier(512.);
    assert!(next(&mut p).song.is_empty());
}

#[test]
fn brace_with_no_complete_meter_boundary_uses_linear_distance() {
    let mut p = session(12., 1);
    let mut r = revision(1);
    r.quantum = TICKS_PER_BAR;
    r.meters = Some(vec![meter(3., 4.)]);
    r.looping = Some(Loop {
        start: 5.,
        end: 100.,
    });
    p.revise(r);
    p.play(Some(12.));
    p.seek(3.);
    assert_eq!(p.clock.seek.unwrap().at, 2868.);
}

#[test]
fn meter_revisions_respect_subbar_and_non_integral_bar_quanta() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.quantum = 240.;
    r.meters = Some(vec![meter(3., 4.)]);
    p.revise(r);
    p.play(Some(100.));
    next(&mut p);
    p.seek(10.);
    assert_eq!(p.clock.seek.unwrap().at, 240.);
    let edit = |quantum| Revision {
        count: 1,
        bpm: 120.,
        quantum,
        looping: Some(Loop {
            start: 5.,
            end: 3000.,
        }),
        ..Revision::default()
    };
    p.revise(edit(4000.));
    p.seek(10.);
    assert_eq!(p.clock.seek.unwrap().at, 4000.);
    p.revise(edit(TICKS_PER_BAR));
    p.seek(10.);
    assert_eq!(p.clock.seek.unwrap().at, 2780.);
    p.stop(&base);
    p.play(Some(3100.));
    p.seek(10.);
    assert_eq!(p.clock.seek.unwrap().at, 2660.);
}

#[test]
fn a_quantized_scene_and_the_next_tempo_step_share_one_split() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.quantum = 12.;
    r.tempo = Some(vec![TempoPoint {
        tick: 12.,
        bpm: 60.,
        ramp: None,
    }]);
    p.revise(r);
    p.play(None);
    next(&mut p);
    p.launch_scene(0);
    let b = next(&mut p);
    assert_eq!(b.song, [(8., 8.), (12., 12.)]);
    assert_eq!(b.bpm, 120.);
}
