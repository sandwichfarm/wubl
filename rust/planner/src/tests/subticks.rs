use super::*;
use Payload::{Off, On, Param};
use wubl_time::{TempoPoint, TempoSegment, frame_at};

#[test]
fn first_fractional_position_is_an_exact_lower_bound_on_the_forward_clock() {
    for rate in [44100., 48000., 96000.] {
        for bpm in [20., 60., 97.7, 120., 123.45, 147.07, 300.] {
            for (tick0, frame0) in [(0., 0.), (40.99, 1024.), (1234.125, 4294967399.)] {
                let seg = TempoSegment { tick0, frame0, bpm };
                for i in -4..128 {
                    let frame = frame0 + f64::from(i) * 256.;
                    let edge = Clock::subtick(seg, rate, frame);
                    assert!(edge >= 0. && frame_at(seg, edge, rate) >= frame);
                    assert!(edge == 0. || frame_at(seg, edge.next_down(), rate) < frame);
                }
            }
        }
    }
}

#[test]
fn short_gates_at_the_last_sample_keep_their_release_and_lock() {
    let mut p = Planner::new(48000., 512.);
    p.revise(revision(1));
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[
            0.2, 0.001, 60., 1., 0., 20.475, 0.001, 61., 1., 1., -50., 0.8,
        ],
    );
    p.launch(0, Some(0));
    assert_eq!(
        events(&mut p),
        [
            (5., On(60., 1.)),
            (6., Off(60.)),
            (511., Param(50, 0.8)),
            (511., On(61., 1.)),
        ]
    );
    p.set_clip(0, 0, Some(plain(960.)), &[]);
    assert_eq!(events(&mut p), [(512., Off(61.)), (512., Param(50, 0.25))]);
    assert!(events(&mut p).is_empty());
}

#[test]
fn a_quantized_cut_on_the_attack_sample_releases_once_on_the_next_frame() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.quantum = 35.25;
    p.revise(r);
    p.set_clip(0, 0, Some(plain(960.)), &[35.245, 1., 60., 1., 0.]);
    p.launch(0, Some(0));
    assert!(events(&mut p).is_empty());
    p.launch(0, None);
    assert_eq!(events(&mut p), [(881., On(60., 1.)), (882., Off(60.))]);
    assert!(events(&mut p).is_empty());
}

#[test]
fn replacing_a_pending_tempo_edit_does_not_consume_a_note() {
    let mut p = Planner::new(48000., 512.);
    p.revise(revision(1));
    p.set_clip(0, 0, Some(plain(960.)), &[20.8, 0.1, 60., 1., 0.]);
    p.launch(0, Some(0));
    assert!(events(&mut p).is_empty());
    p.set_bpm(20.);
    p.set_bpm(60.);
    assert_eq!(events(&mut p), [(520., On(60., 1.)), (522., Off(60.))]);
}

#[test]
fn a_live_slowdown_keeps_the_unsent_partial_tick_and_the_next_grid_attack() {
    let mut p = Planner::new(48000., 512.);
    p.revise(revision(1));
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[
            0., 20.8, 60., 1., 0., 20.8, 0.1, 61., 1., 0., 21., 1., 62., 1., 0.,
        ],
    );
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    p.set_bpm(20.);
    assert_eq!(
        events(&mut p),
        [
            (520., Off(60.)),
            (520., On(61., 1.)),
            (522., Off(61.)),
            (525., On(62., 1.)),
            (675., Off(62.)),
        ]
    );
    assert!(events(&mut p).is_empty());
}

#[test]
fn a_tempo_anchor_can_remain_pending_for_an_entire_short_block() {
    let mut p = Planner::new(96000., 256.);
    let mut r = revision(1);
    r.bpm = 20.;
    p.revise(r);
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[5.75, 0.25, 60., 1., 0., 6., 1., 61., 1., 0.],
    );
    p.launch(0, Some(0));
    for _ in 0..6 {
        assert!(events(&mut p).is_empty());
    }
    p.set_bpm(21.);
    assert_eq!(events(&mut p), [(1725., On(60., 1.))]);
    assert_eq!(events(&mut p), [(1800., Off(60.)), (1800., On(61., 1.))]);
    assert_eq!(events(&mut p), [(2085., Off(61.))]);
}

#[test]
fn reprojected_tempo_lane_uses_the_same_anchor_with_an_unplayed_fractional_slot() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.bpm = 60.;
    r.tempo = Some(vec![TempoPoint {
        tick: 0.,
        bpm: 60.,
        ramp: None,
    }]);
    p.revise(r);
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[10., 2., 60., 1., 0., 11., 1., 61., 1., 0.],
    );
    p.set_clip(0, 1, Some(plain(960.)), &[0.2, 1., 62., 1., 0.]);
    p.lane(0, &[80., 0., 0., 1000., 0.]);
    p.play(None);
    assert_eq!(events(&mut p), [(500., On(60., 1.))]);
    p.set_bpm(240.);
    assert_eq!(
        events(&mut p),
        [(662., On(61., 1.)), (712., Off(60.)), (712., Off(61.))]
    );
    assert_eq!(p.block.song, [(512., 8.)]);
}

#[test]
fn a_fractional_seek_does_not_drop_the_first_wrap_or_repeat_the_previous_cycle() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.quantum = 40.96;
    r.looping = Some(Loop {
        start: 0.,
        end: 240.,
    });
    p.revise(r);
    p.lane(0, &[80., 0., 0., 960., 0.]);
    p.set_clip(0, 0, Some(plain(960.)), &[0., 1., 60., 1., 0.]);
    p.play(None);
    next(&mut p);
    p.seek(0.);
    let mut seen = Vec::new();
    for _ in 0..28 {
        seen.extend(events(&mut p));
    }
    assert_eq!(
        seen,
        [
            (1024., On(60., 1.)),
            (1049., Off(60.)),
            (7023., On(60., 1.)),
            (7048., Off(60.)),
            (13024., On(60., 1.)),
            (13049., Off(60.)),
        ]
    );
    assert_eq!(p.song_at(280.96), 0.);
    assert_eq!(p.song_at(520.96), 0.);
}

#[test]
fn a_fractional_seek_splits_at_its_new_tempo_and_loop_boundary() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.quantum = 40.99;
    r.looping = Some(Loop {
        start: 50.,
        end: 112.,
    });
    r.tempo = Some(vec![TempoPoint {
        tick: 105.,
        bpm: 90.,
        ramp: None,
    }]);
    p.revise(r);
    p.lane(0, &[80., 0., 0., 500., 0.]);
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[50., 1., 60., 1., 0., 110., 1., 61., 1., 0.],
    );
    p.play(None);
    next(&mut p);
    p.seek(100.);
    assert!(events(&mut p).is_empty());
    assert_eq!(
        events(&mut p),
        [
            (1315., On(61., 1.)),
            (1349., Off(61.)),
            (1382., On(60., 1.)),
            (1407., Off(60.)),
        ]
    );
    assert_eq!(p.block.song, [(1024., 100.), (1149., 105.), (1382., 50.)]);
}

#[test]
fn a_queued_scene_cannot_close_a_take_in_the_previous_block() {
    let mut p = Planner::new(48000., 512.);
    p.revise(revision(1));
    p.set_recording(true);
    clip(&mut p, 0, 60.);
    clip(&mut p, 1, 61.);
    p.launch_scene(0);
    next(&mut p);
    p.drain_takes();
    p.queue_scene_at(Some(1), 40.99);
    assert!(events(&mut p).is_empty());
    assert!(!p.has_recorded_events());
    assert_eq!(events(&mut p), [(1024., Off(60.)), (1024., On(61., 0.75))]);
    let (takes, marks) = p.drain_takes();
    assert_eq!(takes.len(), 1);
    assert_eq!(takes[0].length, 40.99);
    assert_eq!(
        marks,
        [Mark {
            tick: 40.99,
            row: 1
        }]
    );
}

#[test]
fn a_repositioned_frontier_before_the_first_pull_preserves_the_original_landing() {
    let mut p = Planner::new(48000., 512.);
    p.revise(revision(1));
    p.set_clip(0, 0, Some(plain(960.)), &[0., 0.5, 60., 1., 0.]);
    p.set_frontier(512.);
    p.launch(0, Some(0));
    p.set_frontier(0.);
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(512., On(60., 1.)), (524., Off(60.))]);
    assert!(events(&mut p).is_empty());
}

#[test]
fn a_normal_slow_clock_keeps_its_pending_voice_across_an_empty_block() {
    let mut p = Planner::new(96000., 256.);
    let mut r = revision(1);
    r.bpm = 20.;
    p.revise(r);
    p.set_clip(0, 0, Some(plain(960.)), &[0., 6., 60., 1., 0.]);
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    for _ in 0..6 {
        assert!(events(&mut p).is_empty());
    }
    assert_eq!(events(&mut p), [(1800., Off(60.))]);
}

#[test]
fn a_matching_tempo_lane_and_an_absent_lane_keep_the_same_faster_edit() {
    for lane in [false, true] {
        let mut p = Planner::new(48000., 512.);
        let mut r = revision(1);
        r.bpm = 60.;
        p.revise(r);
        p.set_clip(0, 0, Some(plain(960.)), &[11., 0.5, 60., 1., 0.]);
        p.lane(0, &[1., 0., 0., 960., 0.]);
        p.play(None);
        assert!(events(&mut p).is_empty());
        if lane {
            let mut r = revision(1);
            r.bpm = 60.;
            r.tempo = Some(vec![TempoPoint {
                tick: 0.,
                bpm: 240.,
                ramp: None,
            }]);
            p.revise(r);
        }
        p.set_bpm(240.);
        assert_eq!(events(&mut p), [(550., On(60., 1.)), (556., Off(60.))]);
        assert_eq!(p.block.song, [(512., 8.)]);
        assert_eq!(p.bpm(), 240.);
    }
}

#[test]
fn a_fractional_seek_without_a_loop_uses_the_first_step_from_the_new_position() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.quantum = 41.25;
    r.tempo = Some(vec![TempoPoint {
        tick: 105.,
        bpm: 90.,
        ramp: None,
    }]);
    p.revise(r);
    p.lane(0, &[1., 0., 0., 960., 0.]);
    p.set_clip(0, 0, Some(plain(960.)), &[105., 5., 60., 1., 0.]);
    p.play(None);
    next(&mut p);
    p.seek(100.);
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(1156., On(60., 1.)), (1322., Off(60.))]);
}

#[test]
fn a_seek_with_a_large_song_origin_moves_pulses_automation_and_notes_together() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.quantum = 40.96;
    p.revise(r);
    p.lane(0, &[80., 0., 38400., 960., 0.]);
    p.set_clip(0, 0, Some(plain(960.)), &[0., 1., 60., 1., 0.]);
    p.automation(&[1., 50., 0., 3., 0., 0., 38400., 1., 39400., 0.]);
    p.play(None);
    next(&mut p);
    p.seek(38400.);
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(1024., On(60., 1.)), (1049., Off(60.))]);
    assert_eq!(p.block.beats, [(1024., true)]);
    assert_eq!(p.block.params().next().unwrap().1[0].t, 1024.);
    assert_eq!(p.block.song, [(1024., 38400.)]);
}
