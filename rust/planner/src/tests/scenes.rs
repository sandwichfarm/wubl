use super::*;
use Payload::*;

fn followed(action: Action, chance: Option<f64>) -> Planner {
    let mut p = session(120., 1);
    let mut r = revision(1);
    r.follows.as_mut().unwrap()[0] = Some(Follow {
        bars: 1.,
        action,
        chance,
    });
    p.revise(r);
    p.set_clip(
        0,
        0,
        Some(ClipInfo {
            meter: Some(meter(1., 32.)),
            ..plain(960.)
        }),
        &[],
    );
    p
}

#[test]
fn follow_actions_skip_empty_slots_and_any_uses_a_stable_seed() {
    for (action, expected) in [
        (Action::Next, 2),
        (Action::Prev, 3),
        (Action::Again, 0),
        (Action::First, 0),
    ] {
        let mut p = followed(action, None);
        clip(&mut p, 2, 60.);
        clip(&mut p, 3, 62.);
        assert!(p.launch_scene(0));
        next(&mut p);
        next(&mut p);
        assert_eq!(p.track_at(0, 120.).slot, Some(expected));
    }
    let mut picks = vec![];
    for _ in 0..3 {
        let mut p = followed(Action::Any, Some(1.));
        clip(&mut p, 1, 60.);
        clip(&mut p, 3, 62.);
        p.launch_scene(0);
        next(&mut p);
        next(&mut p);
        picks.push(p.track_at(0, 120.).slot.unwrap());
    }
    assert!(matches!(picks[0], 1 | 3));
    assert!(picks.iter().all(|i| *i == picks[0]));
}

#[test]
fn single_row_repeat_no_clips_probability_and_manual_takeover() {
    for (action, chance, start) in [(Action::Any, None, 120.), (Action::Again, Some(0.), 0.)] {
        let mut p = followed(action, chance);
        p.launch_scene(0);
        next(&mut p);
        next(&mut p);
        assert_eq!(p.track_at(0, 120.).start, start);
    }
    let mut p = followed(Action::Next, None);
    p.launch_scene(0);
    next(&mut p);
    p.set_clip(0, 0, None, &[]);
    p.set_frontier(3840.);
    next(&mut p);
    assert_eq!(p.scenes.active.unwrap().tick, 3840.);
    let mut p = followed(Action::Stop, None);
    p.launch_scene(0);
    clip(&mut p, 2, 63.);
    next(&mut p);
    assert!(!p.launch_scene(2));
    assert_eq!(events(&mut p)[0], (120., On(63., 0.75)));
}

#[test]
fn explicit_boundaries_replace_previous_row_and_follow() {
    let mut p = followed(Action::Stop, None);
    clip(&mut p, 1, 65.);
    p.queue_scene_at(None, 135.);
    p.queue_scene_at(Some(0), 120.);
    p.queue_scene_at(Some(1), 120.);
    p.queue_scene_at(Some(0), 0.);
    p.play(None);
    next(&mut p);
    assert_eq!(events(&mut p), [(120., On(65., 0.75)), (135., Off(65.))]);
    assert!(p.playing());
    assert_eq!(p.track_at(0, 135.).slot, None);
    p.stop(&base);
    p.launch_scene(0);
    next(&mut p);
    next(&mut p);
    assert_eq!(p.track_at(0, p.frontier()).slot, None);
}

#[test]
fn edited_follow_interval_advances_to_the_next_due_boundary() {
    let mut p = followed(Action::Again, None);
    p.launch_scene(0);
    next(&mut p);
    p.set_frontier(430.);
    next(&mut p);
    assert_eq!(p.track_at(0, 480.).start, 480.);
}

#[test]
fn recording_closes_on_disarm_stop_and_playing_clip_deletion() {
    let mut p = session(32., 1);
    p.set_recording(true);
    p.set_recording(true);
    assert!(p.recording());
    clip(&mut p, 0, 60.);
    p.launch_scene(0);
    next(&mut p);
    assert!(p.has_recorded_events());
    let open = Take {
        track: 0,
        slot: 0,
        start: 0.,
        length: 32.,
        offset: 0.,
    };
    assert_eq!(p.open_takes(32.).collect::<Vec<_>>(), [open]);
    p.set_recording(false);
    assert_eq!(
        p.drain_takes(),
        (vec![open], vec![Mark { tick: 0., row: 0 }])
    );
    assert!(!p.has_recorded_events());
    p.set_recording(true);
    p.launch(0, Some(0));
    next(&mut p);
    p.set_clip(0, 0, None, &[]);
    assert_eq!(events(&mut p), [(64., Off(60.))]);
    assert_eq!(p.drain_takes().0[0].start, 32.);
    clip(&mut p, 0, 66.);
    p.launch(0, Some(0));
    next(&mut p);
    p.stop(&base);
    assert_eq!(p.drain_takes().0[0].start, 96.);
    p.set_recording(false);
    p.arm(true);
    assert!(p.launch(0, Some(0)));
    assert!(!p.groove_only());
}

#[test]
fn states_migrate_with_track_and_row_while_audio_is_queued() {
    let mut p = session(32., 2);
    clip(&mut p, 0, 61.);
    p.set_recording(true);
    p.launch_scene(0);
    next(&mut p);
    p.launch(0, Some(1));
    p.remap_rows(&[1, 2, 0]);
    assert_eq!(p.track_at(0, 5.).slot, Some(1));
    assert_eq!(p.track_at(0, 5.).queued, Some(Some(2)));
    assert_eq!(p.open_takes(5.).next().unwrap().slot, 1);
    assert_eq!(p.scenes.active.unwrap().row, 1);
    p.remap_rows(&[-1]);
    p.reorder_tracks(&[1, 0, -1]);
    let mut r = revision(3);
    r.tracks.swap(0, 1);
    for (i, t) in r.tracks.iter_mut().enumerate() {
        t.index = i;
    }
    p.revise(r);
    assert_eq!(p.track_at(1, 5.).slot, Some(1));
    assert_eq!(p.track_at(2, 5.), Heard::default());
    p.remap_rows(&[-1, -1, -1]);
    assert!(p.open_takes(10.).next().is_none());
    assert_eq!(p.track_at(1, 5.).queued, None);
    assert!(p.scenes.active.is_none());
}

#[test]
fn pending_launch_stop_and_back_are_distinct_at_the_audible_frame() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    assert!(!p.launch(2, Some(0)));
    assert!(!p.launch(0, None));
    assert_eq!(p.track_at(1, 0.), Heard::default());
    p.set_frontier(20.);
    p.launch(0, Some(0));
    assert_eq!(p.track_at(0, 19.).queued, Some(Some(0)));
    next(&mut p);
    assert!(p.track_at(0, 19.).timeline);
    assert!(!p.track_at(0, 20.).timeline);
    p.launch(0, None);
    assert_eq!(p.track_at(0, 20.).queued, Some(None));
    let end = p.plan(false, true, &base);
    assert!(end.playing);
    assert!(p.playing());
    assert_eq!(p.track_at(0, 20.).queued, Some(None));
    p.back_to_timeline(None);
    assert!(p.track_at(0, 30.).back);
    next(&mut p);
    assert!(p.track_at(0, 30.).back);
    assert!(p.track_at(0, 36.).timeline);
    p.stop(&base);
    p.back_to_timeline(Some(0));
    assert!(p.track_at(0, 44.).timeline);
}

#[test]
fn groove_stops_only_after_all_launched_tracks_release() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    p.launch(0, Some(0));
    next(&mut p);
    p.launch(0, None);
    assert!(next(&mut p).playing);
    assert!(!p.playing());
    assert!(!next(&mut p).playing);
    p.play(None);
    assert!(next(&mut p).timeline[0]);
}

#[test]
fn quantized_scene_waits_in_groove_and_individual_launch_overrides_follow() {
    let mut p = session(40., 2);
    let mut r = revision(2);
    r.quantum = 120.;
    r.follows.as_mut().unwrap()[0] = Some(Follow {
        bars: 1.,
        action: Action::Stop,
        chance: None,
    });
    r.tempo = Some(vec![wubl_time::TempoPoint {
        tick: 20.,
        bpm: 90.,
        ramp: None,
    }]);
    p.revise(r);
    p.set_clip(
        0,
        0,
        Some(ClipInfo {
            meter: Some(meter(1., 32.)),
            ..plain(960.)
        }),
        &[],
    );
    clip(&mut p, 1, 60.);
    p.launch(0, Some(0));
    next(&mut p);
    p.launch_scene(0);
    next(&mut p);
    assert_eq!(p.scenes.pending[0].tick, 120.);
    for _ in 0..4 {
        next(&mut p);
    }
    assert_eq!(p.scenes.active.unwrap().tick, 120.);
    p.launch(0, Some(1));
    assert_eq!(events(&mut p)[0], (240., On(60., 0.75)));
    assert!(p.scenes.active.is_none());
    p.back_to_timeline(Some(1));
    assert!(p.track_at(1, 270.).back);
    assert!(!p.track_at(0, 270.).back);
}

#[test]
fn history_is_bounded_even_across_many_start_stop_cycles() {
    let mut p = session(32., 1);
    for _ in 0..10 {
        p.play(None);
        next(&mut p);
        p.stop(&base);
    }
    assert_eq!(p.track_at(0, 0.), Heard::default());
    assert_eq!(p.track_at(0, 320.).start, 32.);
}

#[test]
fn seek_and_source_change_at_the_same_tick_cut_only_once() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    p.lane(0, &[81., 0., 0., 90., 0.]);
    p.play(None);
    next(&mut p);
    p.launch(0, Some(0));
    p.back_to_timeline(Some(0));
    p.seek(30.);
    assert_eq!(events(&mut p), [(8., Off(60.))]);
    assert!(p.track_at(0, 8.).timeline);
    assert_eq!(p.song_tick_at_frame(8.), Some(30.));
}

#[test]
fn exact_scene_before_recording_join_writes_neither_take_nor_marker() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.quantum = 120.;
    p.revise(r);
    clip(&mut p, 0, 60.);
    p.launch(0, Some(0));
    next(&mut p);
    p.set_recording(true);
    p.queue_scene_at(Some(0), 10.);
    next(&mut p);
    assert!(p.open_takes(16.).next().is_none());
    assert!(!p.has_recorded_events());
}

#[test]
fn a_queued_slot_keeps_the_groove_running_without_an_active_clip() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.quantum = 120.;
    p.revise(r);
    clip(&mut p, 0, 60.);
    p.launch(0, Some(3));
    p.plan(false, true, &base);
    assert_eq!(p.packed_block()[3], 2.);
    p.launch(0, Some(0));
    next(&mut p);
    assert!(p.playing());
    p.launch(0, None);
    p.remap_rows(&[1, 0]);
    assert_eq!(p.track_at(0, 0.).queued, Some(None));
    next(&mut p);
    assert!(!p.playing());
}

#[test]
fn callback_can_arm_recording_before_the_initial_song_decision() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    assert!(p.begin_launch(0, Some(0)));
    assert!(!p.groove_only());
    p.set_recording(true);
    p.complete_launch();
    assert_eq!(next(&mut p).song, [(0., 0.)]);
    p.stop(&base);
    assert!(p.has_recorded_events());
}

#[test]
fn a_remapped_track_accepts_live_input_before_its_instrument_is_installed() {
    let mut p = session(8., 1);
    p.play(None);
    p.back_to_timeline(None);
    p.data(0, 41, false);
    p.reorder_tracks(&[0, 0]);
    p.press(1, 63., 1., Some(0));
    p.stop(&base);
    p.revise(revision(2));
    let b = next(&mut p);
    assert_eq!(
        b.notes[0],
        [
            Event::new(0., Data(41, false)),
            Event::new(0., LiveOn(63., 1.))
        ]
    );
    assert!(b.notes[1].is_empty());
}

#[test]
fn missing_slot_defers_to_song_meter_for_the_follow_interval() {
    let mut p = session(120., 1);
    let mut r = revision(1);
    r.meters = Some(vec![meter(1., 32.)]);
    r.follows.as_mut().unwrap()[2] = Some(Follow {
        bars: 1.,
        action: Action::First,
        chance: None,
    });
    p.revise(r);
    clip(&mut p, 0, 60.);
    p.launch_scene(2);
    next(&mut p);
    assert_eq!(events(&mut p)[0], (120., On(60., 0.75)));
}

#[test]
fn a_short_legacy_track_treats_the_missing_scene_slot_as_a_stop() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.tracks[0].slots = 1;
    p.revise(r);
    clip(&mut p, 0, 60.);
    p.launch_scene(0);
    next(&mut p);
    p.launch_scene(2);
    assert_eq!(events(&mut p), [(8., Off(60.))]);
    assert_eq!(p.track_at(0, 8.).slot, None);
}

#[test]
fn duplicate_mappings_share_the_same_launch_queue_and_take_across_resizes() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    p.set_recording(true);
    p.launch(0, Some(0));
    next(&mut p);
    p.reorder_tracks(&[0, 0]);
    p.revise(revision(3));
    assert_eq!(p.track_at(1, 7.), p.track_at(0, 7.));
    assert_eq!(p.open_takes(8.).count(), 2);
    p.launch(1, None);
    assert_eq!(p.track_at(0, 7.).queued, Some(None));
    p.data(1, 88, false);
    p.revise(revision(1));
    assert_eq!(events(&mut p), [(8., Off(60.)), (8., Data(88, false))]);
    assert_eq!(p.drain_takes().0.len(), 1);
}
