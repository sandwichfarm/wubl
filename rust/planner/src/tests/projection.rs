use super::*;
use Payload::{Off, On};
use wubl_time::TempoPoint;

fn slow_score(rate: f64, frames: f64, tracks: usize, swing: f64) -> Planner {
    let mut score = revision(tracks);
    score.bpm = 20.;
    score.swing = swing;
    score.quantum = 1.;
    score.tempo = Some(vec![TempoPoint {
        tick: 0.,
        bpm: score.bpm,
        ramp: None,
    }]);
    let mut p = Planner::new(rate, frames);
    p.revise(score);
    for i in 0..tracks {
        p.lane(i, &[81. + i as f64, 0., 0., 1000., 0.]);
    }
    p
}

// Keep the full sequence across blocks. A valid absolute frame in the wrong
// packet would still be refused by the receiving processor.
fn observe(p: &mut Planner, blocks: usize) -> Vec<(usize, f64, Payload)> {
    let mut result = Vec::new();
    for _ in 0..blocks {
        let block = next(p);
        let interval = block.t0..block.t0 + block.frames;
        for (track, events) in block.notes.iter().enumerate() {
            for event in events {
                assert!(
                    interval.contains(&event.t),
                    "{event:?} outside {interval:?}"
                );
                result.push((track, event.t, event.payload));
            }
        }
    }
    result
}

fn sustained_chord() -> Planner {
    let mut p = slow_score(96000., 256., 1, 0.);
    p.set_clip(
        0,
        0,
        Some(plain(960.)),
        &[
            0., 20., 60., 1., 0., 0., 2., 61., 1., 0., 100., 1., 65., 1., 0.,
        ],
    );
    p.play(None);
    assert_eq!(
        observe(&mut p, 1),
        [(0, 0., On(60., 1.)), (0, 0., On(61., 1.))]
    );
    p
}

fn jump_between_ticks(p: &mut Planner) {
    // At 300 frames per tick, [1536, 1792) contains no musical tick.
    // Key 61 was due at 600. The next cut can only land at tick 6 (1800).
    p.set_frontier(1536.);
    assert_eq!(observe(p, 1), [(0, 1536., Off(61.))]);
}

#[test]
fn an_empty_window_releases_overdue_notes_but_defers_the_queued_stop() {
    let mut p = sustained_chord();
    p.launch(0, None);
    jump_between_ticks(&mut p);
    assert_eq!(observe(&mut p, 2), [(0, 1800., Off(60.))]);
}

#[test]
fn an_empty_window_preserves_the_seek_and_its_first_attack() {
    let mut p = sustained_chord();
    p.seek(100.);
    jump_between_ticks(&mut p);
    assert_eq!(
        observe(&mut p, 2),
        [
            (0, 1800., Off(60.)),
            (0, 1800., On(65., 1.)),
            (0, 2100., Off(65.))
        ]
    );
    assert_eq!(p.song_tick_at_frame(1800.), Some(100.));
}

#[test]
fn an_empty_window_defers_a_cut_for_a_removed_region() {
    let mut p = sustained_chord();
    p.lane(0, &[]);
    jump_between_ticks(&mut p);
    assert_eq!(observe(&mut p, 2), [(0, 1800., Off(60.))]);
}

#[test]
fn an_empty_window_keeps_a_scene_change_with_its_cut() {
    let mut p = sustained_chord();
    p.set_clip(0, 1, Some(plain(96.)), &[0., 1., 72., 1., 0.]);
    p.launch_scene(1);
    jump_between_ticks(&mut p);
    assert_eq!(
        observe(&mut p, 2),
        [
            (0, 1800., Off(60.)),
            (0, 1800., On(72., 1.)),
            (0, 2100., Off(72.))
        ]
    );
    assert_eq!(p.track_at(0, 1799.).slot, None);
    assert_eq!(p.track_at(0, 1800.).slot, Some(1));
}

#[test]
fn changing_one_slot_during_catchup_preserves_its_siblings_committed_notes() {
    let mut p = slow_score(48000., 512., 2, 0.);
    p.set_clip(0, 0, Some(plain(960.)), &[5., 20., 60., 1., 0.]);
    p.set_clip(
        0,
        1,
        Some(plain(96.)),
        &[0., 1., 72., 1., 0., 4., 1., 73., 1., 0.],
    );
    p.set_clip(
        1,
        0,
        Some(plain(960.)),
        &[
            5., 7., 66., 1., 0., 8., 1., 67., 1., 0., 11., 2., 68., 1., 0.,
        ],
    );
    p.play(None);
    assert_eq!(
        observe(&mut p, 3),
        [
            (0, 750., On(60., 1.)),
            (1, 750., On(66., 1.)),
            (1, 1200., On(67., 1.)),
            (1, 1350., Off(67.))
        ]
    );
    p.set_bpm(300.);
    assert!(observe(&mut p, 1).is_empty());
    p.launch(0, Some(1));
    // The projected score reaches tick 4 again at 2140. The new source
    // starts there. Its sibling has already sent ticks 5 and 8 and still
    // owes the release at 12, after the next attack at 11.
    assert_eq!(
        observe(&mut p, 4),
        [
            (0, 2140., Off(60.)),
            (0, 2140., On(72., 1.)),
            (0, 2290., Off(72.)),
            (0, 2740., On(73., 1.)),
            (0, 2890., Off(73.)),
            (1, 3190., On(68., 1.)),
            (1, 3340., Off(66.)),
            (1, 3490., Off(68.))
        ]
    );
}

fn swung_note() -> Planner {
    let mut p = slow_score(48000., 512., 1, 0.5);
    p.set_clip(0, 0, Some(plain(960.)), &[240., 1., 60., 1., 0.]);
    p.play(None);
    p
}

#[test]
fn swing_keeps_an_unsent_attack_even_if_its_grid_tick_has_passed() {
    let mut p = swung_note();
    assert!(observe(&mut p, 86).is_empty());
    // At 44032, tick 294 anchors the edit. The score resumes at tick 288
    // at 44040. Swing delays tick 240 to 300, twelve ticks later.
    p.set_bpm(300.);
    assert_eq!(
        observe(&mut p, 5),
        [(0, 45840., On(60., 1.)), (0, 45990., Off(60.))]
    );
}

#[test]
fn swing_does_not_repeat_a_committed_attack_when_the_clock_moves_back() {
    let mut p = swung_note();
    assert_eq!(observe(&mut p, 88), [(0, 45000., On(60., 1.))]);
    // At 45056, the new projection starts at tick 292 at 45060.
    // Tick 300 has already sounded. Only the release at 301 is due.
    p.set_bpm(300.);
    assert_eq!(observe(&mut p, 5), [(0, 46410., Off(60.))]);
}
