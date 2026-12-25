use super::*;
use Payload::*;

#[test]
fn live_tap_can_span_a_block_and_data_keeps_its_rank() {
    let mut p = session(1., 1);
    p.press(1, 99., 1., None);
    p.release(1, 99.);
    p.data(1, 8, false);
    p.press(0, 60., 0.8, None);
    p.data(0, 91, false);
    p.data(0, 92, true);
    p.release(0, 60.);
    p.press(0, 60., 0.5, None);
    assert_eq!(
        events(&mut p),
        [
            (0., Data(92, true)),
            (0., LiveOn(60., 0.8)),
            (0., Data(91, false))
        ]
    );
    assert_eq!(events(&mut p), [(1., LiveOff(60.)), (1., LiveOn(60., 0.5))]);
    assert!(!p.playing());
}

#[test]
fn held_notes_survive_edits_until_the_region_is_deleted() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    p.lane(0, &[80., 0., 0., 64., 0.]);
    p.play(None);
    assert_eq!(events(&mut p), [(0., On(60., 0.75))]);
    p.set_clip(0, 0, None, &[]);
    p.lane(0, &[80., 0., 0., 16., 0.]);
    assert!(events(&mut p).is_empty());
    p.lane(0, &[]);
    assert_eq!(events(&mut p), [(16., Off(60.))]);
}

#[test]
fn inline_region_and_unsorted_material_clip_at_loop_end() {
    let mut p = session(480., 1);
    let mut r = revision(1);
    r.swing = 1.;
    r.looping = Some(Loop {
        start: 200.,
        end: 320.,
    });
    p.revise(r);
    p.lane(0, &[80., 0., 0., 400., 0., 81., 0., 500., 200., 0.]);
    p.set_clip(
        0,
        -1,
        Some(plain(480.)),
        &[
            240., 200., 62., 1., 0., 0., 10., 60., 0.7, 0., 240., 200., 61., 1., 0., 480., 10.,
            10., 1., 0., 5., 0., 10., 1., 0., -1., 10., 10., 1., 0.,
        ],
    );
    p.play(None);
    let data = events(&mut p);
    assert_eq!(
        data,
        [
            (0., On(60., 0.7)),
            (10., Off(60.)),
            (240., On(61., 1.)),
            (240., On(62., 1.)),
            (360., Off(61.)),
            (360., Off(62.)),
            (360., On(61., 1.)),
            (360., On(62., 1.)),
            (440., Off(61.)),
            (440., Off(62.)),
        ]
    );
}

#[test]
fn sorted_long_clip_uses_correct_left_edge_and_groove_skips_invalid_notes() {
    let mut p = session(10., 1);
    let notes: Vec<_> = (0..100)
        .flat_map(|i| [i as f64 * 10., 2., i as f64, 1., 0.])
        .collect();
    p.lane(0, &[80., 0., 0., 1000., 0.]);
    p.set_clip(0, 0, Some(plain(1000.)), &notes);
    p.play(Some(950.));
    assert_eq!(events(&mut p), [(0., On(95., 1.)), (2., Off(95.))]);
    p.set_clip(
        0,
        0,
        Some(plain(20.)),
        &[
            -1., 20., 90., 1., 0., 21., 20., 91., 1., 0., 1., 0., 92., 1., 0., 5., 8., 93., 1., 0.,
        ],
    );
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(15., On(93., 1.))]);
    p.set_clip(0, 0, Some(plain(0.)), &[]);
    assert_eq!(events(&mut p), [(23., Off(93.))]);
}

#[test]
fn swung_notes_follow_the_window_containing_their_played_tick() {
    let mut p = session(50., 1);
    let mut r = revision(1);
    r.swing = 0.5;
    p.revise(r);
    p.lane(0, &[80., 0., 0., 1000., 0.]);
    p.set_clip(0, 0, Some(plain(960.)), &[240., 2., 50., 1., 0.]);
    p.play(Some(230.));
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(70., On(50., 1.)), (72., Off(50.))]);
}

#[test]
fn audio_slot_beats_keymap_and_invalid_live_slice_is_ignored() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.tracks[0].keymap = Some(keymap());
    p.revise(r);
    p.set_clip(
        0,
        0,
        Some(ClipInfo {
            audio: Some(audio()),
            ..plain(100.)
        }),
        &[0., 5., 37., 1., 0.],
    );
    p.press(0, 38., 1., Some(0));
    p.press(0, 36., 1., Some(0));
    p.press(0, 60., 1., None);
    p.press(0, 61., 1., None);
    assert_eq!(samples(&next(&mut p).notes[0]), [55, 77, 78]);
    p.launch(0, Some(0));
    assert_eq!(samples(&next(&mut p).notes[0]), [55]);
    clip(&mut p, 1, 62.);
    p.launch(0, Some(1));
    assert_eq!(samples(&next(&mut p).notes[0]), [77]);
}

#[test]
fn packed_plan_contains_one_contiguous_projection_and_preserves_binary64() {
    let mut p = session(8., 1);
    let at = 4_294_967_296.;
    p.set_frontier(at);
    clip(&mut p, 0, 60.);
    p.lane(0, &[81., 0., 0., 80., 0.]);
    p.param(1, 50, 0.125);
    p.play(None);
    next(&mut p);
    assert_eq!(
        p.packed_block(),
        &[
            at, 8., 120., 1., 1., 1., 1., 1., 1., 1., 5., at, 60., 0.75, 1., 1., at, 50., 0.125,
            at, 1., at, 0.,
        ]
    );
    p.stop(&base);
    next(&mut p);
    assert_eq!(
        p.packed_block(),
        &[
            at + 8.,
            8.,
            120.,
            0.,
            1.,
            0.,
            0.,
            0.,
            0.,
            1.,
            1.,
            at + 8.,
            60.,
        ]
    );
}

#[test]
fn compact_event_tags_have_stable_field_widths() {
    let zone = wubl_sample::Zone {
        sample: 7,
        start: 5.,
        frames: 16.,
        semis: -0.5,
        gain: 0.25,
        reverse: true,
    };
    let messages = [
        Panic,
        Off(60.),
        Param(50, 0.4),
        Fx(60., 9, 0.1),
        Zone(60., zone),
        On(60., 0.5),
        Data(85, false),
        Pattern(-2, None),
        Pattern(2, Some(12)),
        Stop,
        LiveOn(61., 1.),
        LiveOff(61.),
        LiveStop,
    ];
    let mut data = vec![];
    for (i, payload) in messages.into_iter().enumerate() {
        Event::new(i as f64, payload).pack(&mut data);
    }
    assert_eq!(
        data,
        [
            0., 0., 1., 1., 60., 2., 2., 50., 0.4, 3., 3., 60., 9., 0.1, 4., 4., 60., 7., 5., 16.,
            -0.5, 0.25, 1., 5., 5., 60., 0.5, 6., 6., 85., 7., 7., -2., -1., 7., 8., 2., 12., 8.,
            9., 9., 10., 61., 1., 10., 11., 61., 11., 12.,
        ]
    );
}

#[test]
fn live_taps_separate_by_one_sample_before_the_next_attack() {
    let mut p = session(4., 1);
    for _ in 0..2 {
        p.press(0, 60., 1., None);
        p.release(0, 60.);
    }
    assert_eq!(
        events(&mut p),
        [
            (0., LiveOn(60., 1.)),
            (1., LiveOff(60.)),
            (1., LiveOn(60., 1.)),
            (2., LiveOff(60.)),
        ]
    );
}

#[test]
fn missing_instrument_ignores_locks_and_zero_length_region_sounds_nothing() {
    let mut p = session(12., 1);
    let mut r = revision(1);
    r.tracks[0].instrument = None;
    p.revise(r);
    p.set_clip(0, 0, Some(plain(50.)), &[0., 4., 60., 1., 1., -50., 9.]);
    p.lane(0, &[81., 0., 1., 0., 0., 82., 0., 4., 4., 0.]);
    p.play(None);
    assert_eq!(events(&mut p), [(4., On(60., 1.)), (8., Off(60.))]);
}

#[test]
fn region_geometry_edits_keep_inline_material_until_explicitly_detached() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    p.lane(0, &[81., 0., 16., 12., 0.]);
    clip(&mut p, -1, 61.);
    p.lane(0, &[81., 0., 0., 8., 0.]);
    p.play(None);
    assert_eq!(events(&mut p), [(0., On(61., 0.75))]);
    p.set_clip(0, -1, None, &[]);
    p.lane(0, &[81., 0., 8., 8., 0.]);
    assert_eq!(events(&mut p), [(8., Off(61.)), (8., On(60., 0.75))]);
}

#[test]
fn timing_at_a_shared_note_end_and_quantized_cut_produces_one_off() {
    let mut p = session(8., 1);
    p.set_clip(0, 0, Some(plain(32.)), &[0., 8., 60., 1., 0.]);
    p.lane(0, &[81., 0., 0., 20., 0.]);
    p.play(None);
    next(&mut p);
    p.seek(10.);
    p.lane(0, &[]);
    assert_eq!(events(&mut p), [(8., Off(60.))]);
}

#[test]
fn groove_note_has_no_timeline_owner_after_a_paused_source_edit() {
    let mut p = session(8., 1);
    clip(&mut p, 0, 60.);
    p.play(None);
    p.launch(0, Some(0));
    next(&mut p);
    p.set_playing(false);
    p.back_to_timeline(Some(0));
    p.set_playing(true);
    p.lane(0, &[]);
    assert!(events(&mut p).is_empty());
    p.stop(&base);
    assert_eq!(events(&mut p), [(16., Off(60.))]);
}

#[test]
fn empty_and_zero_length_clips_are_silent_on_the_timeline() {
    let mut p = session(8., 1);
    p.set_clip(0, 0, Some(plain(0.)), &[0., 2., 60., 1., 0.]);
    p.set_clip(0, 1, Some(plain(2.)), &[]);
    p.lane(0, &[81., 0., 0., 3., 0., 82., 1., 3., 3., 0.]);
    p.play(None);
    assert!(events(&mut p).is_empty());
}

#[test]
fn long_groove_seek_includes_the_previous_swung_sixteenth() {
    let mut p = session(20., 1);
    let mut r = revision(1);
    r.swing = 0.5;
    p.revise(r);
    let notes: Vec<_> = (0..100)
        .flat_map(|i| [i as f64 * 240., 2., i as f64, 1., 0.])
        .collect();
    p.set_clip(0, 0, Some(plain(24_000.)), &notes);
    p.launch(0, Some(0));
    next(&mut p);
    p.set_frontier(97. * 240. + 55.);
    let at = p.frontier() + 5.;
    assert_eq!(events(&mut p), [(at, On(97., 1.)), (at + 2., Off(97.))]);
}

#[test]
fn long_clip_cursor_handles_steady_playback_then_seeks_in_either_direction() {
    let mut p = session(8., 1);
    let notes: Vec<_> = (0..64)
        .flat_map(|i| [i as f64 * 16., 2., i as f64, 1., 0.])
        .collect();
    p.lane(0, &[80., 0., 0., 1024., 0.]);
    p.set_clip(0, 0, Some(plain(1024.)), &notes);
    p.play(None);
    for pitch in 0..25 {
        let t = p.frontier();
        let n = pitch as f64;
        assert_eq!(events(&mut p), [(t, On(n, 1.)), (t + 2., Off(n))]);
        assert!(events(&mut p).is_empty());
    }
    for pitch in [58., 0., 63., 5.] {
        let t = p.frontier();
        p.seek(pitch * 16.);
        assert_eq!(events(&mut p), [(t, On(pitch, 1.)), (t + 2., Off(pitch))]);
    }
}
