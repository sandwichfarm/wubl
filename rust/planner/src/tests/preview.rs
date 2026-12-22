use super::*;
use Payload::*;

fn start(p: &mut Planner, notes: &[f64]) -> Audition {
    p.preview_notes(0, 100., 120., notes).unwrap()
}

fn press(p: &mut Planner, pitch: f64) -> Audition {
    start(p, &[0., 64., pitch, 1.])
}

#[test]
fn invalid_requests_leave_audition_playing() {
    let mut p = session(8., 1);
    let handle = press(&mut p, 60.);
    let invalid = [
        (-1., 120., vec![], "Clip is out of range"),
        (0.25, 120., vec![], "Clip is out of range"),
        (1., f64::NAN, vec![], "Clip is out of range"),
        (1., 120., vec![0.; 4097 * 4], "Clip is out of range"),
        (
            1.,
            120.,
            vec![0., 0., 80., 1.],
            "This clip has no playable notes",
        ),
        (
            4.,
            120.,
            [0., 2., 80., 1.].repeat(129),
            "Too many notes at once to preview",
        ),
    ];
    for (length, bpm, notes, reason) in invalid {
        assert_eq!(p.preview_notes(0, length, bpm, &notes).err(), Some(reason));
    }
    assert_eq!(
        p.preview_notes(1, 100., 120., &[]).err(),
        Some("Choose a track with an instrument")
    );
    assert!(!handle.cancelled());
    assert_eq!(handle.start(), None);
    assert_eq!(handle.frames(), 100.);
    assert_eq!(events(&mut p), [(0., On(60., 1.))]);
    assert_eq!(handle.start(), Some(0.));
}

#[test]
fn pending_cancellation_replacement_and_device_change() {
    let mut p = session(8., 1);
    let first = press(&mut p, 60.);
    next(&mut p);
    let second = press(&mut p, 62.);
    assert!(first.cancelled());
    assert_eq!(events(&mut p), [(8., Off(60.)), (8., On(62., 1.))]);
    second.stop();
    assert!(second.cancelled());
    assert_eq!(events(&mut p), [(16., Off(62.))]);
    let third = press(&mut p, 64.);
    next(&mut p);
    let mut r = revision(1);
    r.tracks[0].instrument = Some(2);
    p.revise(r);
    assert!(events(&mut p).is_empty());
    assert!(third.cancelled());
    let fourth = press(&mut p, 66.);
    p.panic();
    assert!(fourth.cancelled());
    assert_eq!(events(&mut p), [(40., Panic)]);
}

#[test]
fn overlapping_preview_notes_take_over_once_and_keep_original_off_owner() {
    let mut p = session(8., 1);
    start(
        &mut p,
        &[
            9., 8., 60., 1., 9., 5., 60., 0.1, 12., 6., 60., 0.5, -2., 1., 50., 1., 9., 2., 160.,
            1., 9., 3., 60., 0., 10., 4., 70., 1.1,
        ],
    );
    assert!(events(&mut p).is_empty());
    assert_eq!(
        events(&mut p),
        [(9., On(60., 1.)), (12., Off(60.)), (12., On(60., 0.5))]
    );
    assert_eq!(events(&mut p), [(18., Off(60.))]);
    assert!(p.tracks[0].preview.is_none());
}

#[test]
fn live_and_song_pitches_preempt_preview_and_its_later_stop() {
    let mut p = session(8., 1);
    let first = press(&mut p, 60.);
    next(&mut p);
    p.press(0, 60., 1., None);
    p.data(0, 2, false);
    assert_eq!(
        events(&mut p),
        [(8., Off(60.)), (8., LiveOn(60., 1.)), (8., Data(2, false))]
    );
    first.stop();
    assert!(events(&mut p).is_empty());
    press(&mut p, 60.);
    assert!(events(&mut p).is_empty());
    p.release(0, 60.);
    next(&mut p);
    press(&mut p, 60.);
    next(&mut p);
    clip(&mut p, 0, 60.);
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(48., Off(60.)), (48., On(60., 0.75))]);
    press(&mut p, 60.);
    assert!(events(&mut p).is_empty());
}

#[test]
fn past_attacks_are_discarded_and_late_offs_clamped() {
    let mut p = session(8., 1);
    let mut r = revision(1);
    r.tracks[0].keymap = Some(keymap());
    p.revise(r);
    start(
        &mut p,
        &[0., 30., 60., 1., 10., 5., 62., 1., 36., 2., 120., 1.],
    );
    assert_eq!(samples(&next(&mut p).notes[0]), [77]);
    p.set_frontier(35.);
    assert_eq!(
        events(&mut p),
        [(35., Off(60.)), (36., On(120., 1.)), (38., Off(120.))]
    );
}

#[test]
fn cancellation_cannot_release_another_instruments_keys() {
    let mut p = session(8., 1);
    let old = press(&mut p, 60.);
    next(&mut p);
    let mut r = revision(1);
    r.tracks[0].instrument = Some(3);
    p.revise(r);
    press(&mut p, 61.);
    assert!(old.cancelled());
    assert_eq!(events(&mut p), [(8., On(61., 1.))]);
}

#[test]
fn rejects_fractional_note_fields_instead_of_truncating_them() {
    let mut p = session(8., 1);
    let invalid = [0.1, 2., 60., 1., 0., 2.1, 60., 1., 0., 2., 60.5, 1.];
    assert_eq!(
        p.preview_notes(0, 20., 120., &invalid).err(),
        Some("This clip has no playable notes")
    );
}

#[test]
fn a_live_off_relinquishes_the_previews_held_key_once() {
    let mut p = session(8., 1);
    let h = press(&mut p, 60.);
    next(&mut p);
    p.release(0, 60.);
    assert_eq!(events(&mut p), [(8., LiveOff(60.))]);
    h.stop();
    assert!(events(&mut p).is_empty());
}

#[test]
fn busy_pitch_filter_handles_song_notes_outside_the_preview_range() {
    let mut p = session(8., 1);
    p.set_clip(
        0,
        0,
        Some(plain(50.)),
        &[0., 12., 200., 1., 0., 0., 2., 62., 1., 0.],
    );
    press(&mut p, 62.);
    p.launch(0, Some(0));
    assert_eq!(
        events(&mut p),
        [(0., On(200., 1.)), (0., On(62., 1.)), (2., Off(62.))]
    );
}

#[test]
fn a_repeat_press_at_the_same_pitch_stays_held_until_its_release() {
    let mut p = session(8., 1);
    p.press(0, 60., 0.5, None);
    p.press(0, 60., 1., None);
    next(&mut p);
    assert_eq!(p.tracks[0].pressed, [60.]);
    p.release(0, 60.);
    next(&mut p);
    assert!(p.tracks[0].pressed.is_empty());
}
