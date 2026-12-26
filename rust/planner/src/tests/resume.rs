use super::*;
use Payload::*;
use wubl_time::TempoPoint;

// The live driver can restart the audio frontier past an entire block.
// A release already owed to a device must survive that gap exactly once.
#[test]
fn clock_jump_moves_only_the_expired_release_into_the_first_new_frame() {
    let mut p = session(8., 1);
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[0., 11., 60., 1., 1., -50., 0.8, 0., 22., 63., 1., 0.],
    );
    p.launch(0, Some(0));
    next(&mut p);
    p.set_frontier(16.);
    assert_eq!(
        events(&mut p),
        [(16., Off(60.)), (16., Param(50, 0.25)), (22., Off(63.))]
    );
    assert!(events(&mut p).is_empty());
}

#[test]
fn resumed_voice_reuses_a_lock_without_an_intermediate_restore() {
    let mut p = session(8., 1);
    p.lane(0, &[80., 0., 0., 64., 0.]);
    p.set_clip(
        0,
        0,
        Some(plain(64.)),
        &[
            0., 10., 60., 1., 1., -50., 0.8, 16., 9., 64., 1., 1., -50., 0.9,
        ],
    );
    p.play(None);
    next(&mut p);
    p.set_frontier(16.);
    assert_eq!(
        events(&mut p),
        [(16., Off(60.)), (16., Param(50, 0.9)), (16., On(64., 1.))]
    );
    assert_eq!(events(&mut p), [(25., Off(64.)), (25., Param(50, 0.25))]);
}

#[test]
fn overdue_pitch_stops_at_resume_even_if_retriggered_later_in_the_block() {
    let mut p = session(8., 1);
    p.set_clip(
        0,
        0,
        Some(plain(64.)),
        &[
            0., 10., 60., 1., 1., -50., 0.8, 18., 9., 60., 1., 1., -50., 0.9,
        ],
    );
    p.launch(0, Some(0));
    next(&mut p);
    p.set_frontier(16.);
    assert_eq!(
        events(&mut p),
        [
            (16., Off(60.)),
            (16., Param(50, 0.25)),
            (18., Param(50, 0.9)),
            (18., On(60., 1.))
        ]
    );
    assert_eq!(events(&mut p), [(27., Off(60.)), (27., Param(50, 0.25))]);
}

fn restarted_slot(notes: &[f64]) -> Planner {
    let mut p = session(8., 1);
    p.set_clip(0, 0, Some(plain(64.)), notes);
    p.launch(0, Some(0));
    next(&mut p);
    p.set_frontier(16.);
    p
}

#[test]
fn overdue_lock_and_a_later_short_lock_have_distinct_release_frames() {
    let mut p = restarted_slot(&[
        0., 10., 60., 1., 1., -50., 0.8, 18., 2., 64., 1., 1., -50., 0.9,
    ]);
    assert_eq!(
        events(&mut p),
        [
            (16., Off(60.)),
            (16., Param(50, 0.25)),
            (18., Param(50, 0.9)),
            (18., On(64., 1.)),
            (20., Off(64.)),
            (20., Param(50, 0.25))
        ]
    );
}

#[test]
fn a_skipped_voice_does_not_override_a_lock_released_inside_the_new_block() {
    let mut p = restarted_slot(&[
        0., 10., 60., 1., 1., -50., 0.8, 16., 1., 64., 1., 1., -50., 0.9, 17., 9., 64., 1., 0.,
        18., 9., 60., 1., 1., -50., 0.7,
    ]);
    assert_eq!(
        events(&mut p),
        [
            (16., Off(60.)),
            (16., Param(50, 0.9)),
            (16., On(64., 1.)),
            (17., Off(64.)),
            (17., Param(50, 0.25)),
            (17., On(64., 1.)),
            (18., Param(50, 0.7)),
            (18., On(60., 1.))
        ]
    );
}

#[test]
fn a_tempo_step_on_resume_cannot_map_an_expired_note_back_into_the_future() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.bpm = 60.;
    r.tempo = Some(vec![TempoPoint {
        tick: 21.,
        bpm: 240.,
        ramp: None,
    }]);
    p.revise(r);
    p.lane(0, &[81., 0., 0., 1000., 0.]);
    p.set_clip(0, 0, Some(plain(960.)), &[0., 20., 60., 1., 0.]);
    p.play(None);
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    p.set_frontier(1024.);
    assert_eq!(events(&mut p), [(1024., Off(60.))]);
    assert_eq!(p.bpm(), 240.);
}

#[test]
fn a_release_on_the_first_frame_keeps_normal_retrigger_order() {
    let mut p = restarted_slot(&[
        0., 16., 60., 1., 1., -50., 0.8, 18., 9., 60., 1., 1., -50., 0.9,
    ]);
    assert_eq!(
        events(&mut p),
        [(18., Off(60.)), (18., Param(50, 0.9)), (18., On(60., 1.))]
    );
}

#[test]
fn a_paused_plan_also_leaves_a_hole_in_the_note_timeline() {
    let mut p = session(8., 1);
    p.set_clip(0, 0, Some(plain(64.)), &[0., 10., 60., 1., 0.]);
    p.launch(0, Some(0));
    next(&mut p);
    p.set_playing(false);
    assert!(events(&mut p).is_empty());
    p.set_playing(true);
    assert_eq!(events(&mut p), [(16., Off(60.))]);
}

#[test]
fn a_live_tempo_edit_after_a_gap_cannot_replay_an_attack_from_the_gap() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.bpm = 60.;
    p.revise(r);
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[0., 20., 60., 1., 0., 20., 10., 61., 1., 0.],
    );
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    p.set_frontier(1024.);
    p.set_bpm(240.);
    assert_eq!(events(&mut p), [(1024., Off(60.))]);
}

#[test]
fn fractional_imports_obey_the_same_integer_grid_as_regular_placed_clips() {
    let mut p = Planner::new(48000., 512.);
    p.revise(revision(1));
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[0., 20.8, 60., 1., 0., 20.8, 0.1, 61., 1., 0.],
    );
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    assert_eq!(
        events(&mut p),
        [(525., Off(60.)), (525., On(61., 1.)), (550., Off(61.))]
    );
}

#[test]
fn an_imported_fractional_launch_boundary_cannot_cut_a_note_in_the_previous_block() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.quantum = 40.99;
    p.revise(r);
    p.set_clip(0, 0, Some(plain(960.)), &[0., 80., 60., 1., 0.]);
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    p.launch(0, None);
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(1025., Off(60.))]);
}

#[test]
fn a_faster_segment_never_schedules_ticks_before_its_own_anchor() {
    let mut p = Planner::new(48000., 512.);
    let mut r = revision(1);
    r.bpm = 60.;
    p.revise(r);
    p.set_clip(0, 0, Some(plain(960.)), &[10., 4., 60., 1., 0.]);
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(500., On(60., 1.))]);
    p.set_bpm(240.);
    assert_eq!(events(&mut p), [(587., Off(60.))]);
}

#[test]
fn rounding_keeps_the_last_step_and_does_not_revive_invalid_notes() {
    let mut p = session(4., 1);
    p.set_clip(
        0,
        0,
        Some(plain(8.)),
        &[
            -0.1, 1., 60., 1., 0., 0., 0., 61., 1., 0., 7.8, 0.4, 62., 1., 0., 8., 1., 63., 1., 0.,
        ],
    );
    p.launch(0, Some(0));
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(7., On(62., 1.))]);
    assert_eq!(events(&mut p), [(8., Off(62.))]);
}
