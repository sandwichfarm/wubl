use super::*;
use wubl_time::TempoPoint;

fn seek(input: Revision, song: f64, before: usize) -> Planner {
    let mut p = Planner::new(48000., 512.);
    p.revise(input);
    p.automation(&[
        1., 50., 0., 5., 0., 0., 958., 0., 959., 0.25, 960., 1., 961., 0.,
    ]);
    p.play(None);
    next(&mut p);
    p.seek(song);
    for _ in 1..before / 512 {
        next(&mut p);
    }
    p
}

fn controls(block: &Block) -> Vec<(f64, f64)> {
    let mut channels = block.params();
    let (device, points) = channels.next().unwrap();
    assert_eq!(device, 1);
    assert_eq!(channels.len(), 0);
    assert!(points.iter().all(|point| point.param == 50));
    points.iter().map(|point| (point.t, point.value)).collect()
}

#[test]
fn a_tempo_split_owns_the_breakpoint_and_pulse_at_its_start() {
    // Both stable projections put tick 960 at the start of the new tempo,
    // including the change that lands on the final frame of a block.
    for (quantum, song, start, at) in [(21.07, 429., 13312, 13801.), (255.16, 867., 8192, 8703.)] {
        let mut input = revision(1);
        input.quantum = quantum;
        input.tempo = Some(vec![TempoPoint {
            tick: 960.,
            bpm: 90.,
            ramp: None,
        }]);
        let mut p = seek(input, song, start);
        let split = next(&mut p);
        assert_eq!(split.bpm, 90.);
        assert_eq!(split.beats, [(at, false)]);
        assert_eq!(controls(split), [(at - 25., 0.25), (at, 1.)]);
        let after = next(&mut p);
        assert!(after.beats.is_empty());
        assert_eq!(controls(after), [(at + 33., 0.)]);
    }
}

#[test]
fn rounding_the_song_end_down_to_a_breakpoint_keeps_its_last_frame() {
    let mut input = revision(1);
    input.quantum = 255.16;
    let mut p = seek(input, 867., 8192);
    let before = next(&mut p);
    assert_eq!(before.beats, [(8703., false)]);
    assert_eq!(controls(before), [(8678., 0.25), (8703., 1.)]);
    let after = next(&mut p);
    assert!(after.beats.is_empty());
    assert_eq!(controls(after), [(8725., 0.15999999999996817), (8728., 0.)]);
}

#[test]
fn an_inverse_just_below_the_tempo_step_still_owns_its_first_frame() {
    let mut input = revision(1);
    input.quantum = 65.08;
    input.tempo = Some(vec![TempoPoint {
        tick: 960.,
        bpm: 90.,
        ramp: None,
    }]);
    let mut p = seek(input, 1., 25088);
    assert_eq!(controls(next(&mut p)), [(25577., 0.25)]);
    let split = next(&mut p);
    assert_eq!(split.bpm, 90.);
    assert_eq!(split.song, [(25600., 959.92), (25602., 960.)]);
    assert_eq!(split.beats, [(25602., false)]);
    assert_eq!(
        controls(split),
        [(25600., 0.9399999999999693), (25602., 1.), (25635., 0.)]
    );
}

#[test]
fn a_breakpoint_precedes_the_next_grid_sample() {
    // In the last case the inverse at both adjoining edges rounds above
    // song tick 960 while projecting it forward gives exactly frame 27648.
    for (quantum, song, at, grid, value) in [
        (41.44, 940., 1536, 1550., 0.44000000000005457),
        (41.6, 940., 1540, 1550., 0.6000000000000227),
        (1023.92, 878., 27648, 27650., 0.9199999999999591),
    ] {
        let mut input = revision(1);
        input.quantum = quantum;
        let mut p = seek(input, song, at - at % 512 - 512);
        let at = at as f64;
        let before = next(&mut p);
        assert!(before.beats.is_empty());
        assert_eq!(controls(before), [(at - 25., 0.25)]);
        let after = next(&mut p);
        assert_eq!(after.beats, [(at, false)]);
        assert_eq!(controls(after), [(at, 1.), (grid, value), (at + 25., 0.)]);
    }
}

#[test]
fn a_loop_start_control_and_accent_share_the_first_unsent_frame() {
    let mut input = revision(1);
    input.quantum = 41.44;
    input.looping = Some(Loop {
        start: 0.,
        end: 960.,
    });
    let mut p = seek(input, 940., 1024);
    let before = next(&mut p);
    assert!(before.beats.is_empty());
    assert_eq!(controls(before), [(1511., 0.25)]);
    let after = next(&mut p);
    assert_eq!(after.song[0], (1536., 0.));
    assert_eq!(after.beats, [(1536., true)]);
    assert_eq!(controls(after), [(1536., 0.)]);
}

#[test]
fn timeline_ownership_changes_at_the_launch_and_not_at_the_block_start() {
    let mut input = revision(1);
    input.quantum = 20.72;
    let mut p = seek(input, 940., 1024);
    p.launch(0, None);
    next(&mut p);
    p.back_to_timeline(Some(0));
    assert_eq!(
        controls(next(&mut p)),
        [(1554., 0.2799999999999727), (1561., 0.)]
    );

    let mut input = revision(1);
    input.quantum = 20.72;
    let mut p = seek(input, 940., 1536);
    p.launch(0, None);
    assert_eq!(
        controls(next(&mut p)),
        [(1536., 1.), (1550., 0.44000000000005457)]
    );
}

#[test]
fn an_excluded_loop_endpoint_can_neither_sound_nor_shift_the_next_tempo_origin() {
    let mut p = Planner::new(44100., 512.);
    let mut input = revision(1);
    input.quantum = 41.16;
    input.looping = Some(Loop {
        start: 0.,
        end: 960.,
    });
    input.tempo = Some(vec![TempoPoint {
        tick: 960.,
        bpm: 90.,
        ramp: None,
    }]);
    p.revise(input);
    p.set_clip(
        0,
        0,
        Some(plain(1920.)),
        &[1., 1., 36., 1., 0., 960., 1., 60., 1., 0.],
    );
    p.lane(0, &[80., 0., 0., 1920., 0.]);
    p.play(None);
    next(&mut p);
    p.seek(940.);
    for _ in 1..88 {
        next(&mut p);
    }
    assert_eq!(
        events(&mut p),
        [(45527., Payload::On(36., 1.)), (45550., Payload::Off(36.))]
    );
    assert_eq!(p.block.beats, [(45504., true)]);
}
