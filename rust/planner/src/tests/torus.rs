use super::*;
use Payload::*;

fn world(frames: f64, once: bool) -> Planner {
    let mut p = session(frames, 1);
    let mut r = revision(1);
    r.tracks[0].torus = true;
    p.revise(r);
    p.set_clip(0, 0, Some(pattern(once)), &[]);
    p
}

fn pattern(once: bool) -> ClipInfo {
    ClipInfo {
        pattern: Some(crate::Pattern {
            once,
            ticks: vec![2., 8.],
        }),
        ..plain(10.)
    }
}

#[test]
fn begin_and_stop_cover_empty_first_bar_and_live_transport_stop() {
    let mut p = world(2., false);
    p.launch(0, Some(0));
    assert_eq!(events(&mut p), [(0., Pattern(0, None))]);
    assert_eq!(events(&mut p), [(2., Pattern(0, Some(0)))]);
    p.launch(0, None);
    assert_eq!(events(&mut p), [(4., Stop)]);
    assert!(!p.playing());
    p.launch(0, Some(0));
    next(&mut p);
    p.stop(&base);
    assert_eq!(events(&mut p), [(8., LiveStop)]);
}

#[test]
fn an_owned_torus_region_prevents_reuse_until_stop_is_sent() {
    let mut p = world(2., false);
    p.lane(0, &[81., 0., 0., 20., 0.]);
    p.play(None);
    next(&mut p);
    p.set_playing(false);
    assert!(!p.recycle_score());
    p.set_playing(true);
    p.stop(&base);
    assert!(!p.recycle_score());
    assert_eq!(events(&mut p), [(2., LiveStop)]);
    assert!(p.recycle_score());
}

#[test]
fn once_preserves_ownership_across_groove_and_timeline_wraps() {
    let mut p = world(20., true);
    p.launch(0, Some(0));
    assert_eq!(
        events(&mut p),
        [
            (0., Pattern(0, None)),
            (2., Pattern(0, Some(0))),
            (8., Pattern(0, Some(1)))
        ]
    );
    assert!(events(&mut p).is_empty());
    p.stop(&base);
    next(&mut p);
    let mut r = revision(1);
    r.looping = Some(Loop {
        start: 0.,
        end: 10.,
    });
    r.tracks[0].torus = true;
    p.revise(r);
    p.lane(0, &[81., 0., 0., 20., 0.]);
    p.play(None);
    assert_eq!(
        events(&mut p),
        [
            (60., Pattern(-1, None)),
            (62., Pattern(-1, Some(0))),
            (68., Pattern(-1, Some(1)))
        ]
    );
    assert!(events(&mut p).is_empty());
    p.revise(revision(1));
    assert_eq!(events(&mut p), [(100., Stop)]);
}

#[test]
fn timeline_inline_source_restarts_and_gaps_are_closed() {
    let mut p = world(30., false);
    p.lane(
        0,
        &[
            81., 0., 0., 11., 0., 82., 0., 11., 4., 0., 83., 3., 15., 3., 0., 84., 0., 20., 4., 0.,
        ],
    );
    p.set_clip(0, -2, Some(pattern(false)), &[]);
    p.play(None);
    assert_eq!(
        events(&mut p),
        [
            (0., Pattern(-1, None)),
            (2., Pattern(-1, Some(0))),
            (8., Pattern(-1, Some(1))),
            (10., Pattern(-1, None)),
            (11., Stop),
            (11., Pattern(-2, None)),
            (13., Pattern(-2, Some(0))),
            (15., Stop),
            (20., Pattern(-4, None)),
            (22., Pattern(-4, Some(0))),
            (24., Stop),
        ]
    );
}

#[test]
fn overdub_waits_for_the_next_downbeat() {
    let mut p = world(4., false);
    p.set_clip(0, 0, Some(plain(10.)), &[]);
    p.launch(0, Some(0));
    assert!(events(&mut p).is_empty());
    p.set_clip(0, 0, Some(pattern(false)), &[]);
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(10., Pattern(0, None))]);
    p.set_clip(
        0,
        0,
        Some(ClipInfo {
            pattern: Some(crate::Pattern {
                once: false,
                ticks: vec![],
            }),
            ..plain(10.)
        }),
        &[],
    );
    assert_eq!(events(&mut p), [(12., Stop)]);
}

#[test]
fn invalid_subtick_length_cannot_hang_the_transport() {
    let mut p = world(5., false);
    p.set_frontier(512.);
    let mut clip = pattern(false);
    clip.length = f64::EPSILON;
    p.set_clip(0, 0, Some(clip), &[]);
    p.launch(0, Some(0));
    p.set_frontier(1024.);
    assert!(events(&mut p).is_empty());
}

#[test]
fn timeline_waits_until_a_future_pattern_region_begins() {
    let mut p = world(2., false);
    p.lane(0, &[81., 0., 2., 4., 0.]);
    p.play(None);
    assert!(events(&mut p).is_empty());
    assert_eq!(events(&mut p), [(2., Pattern(-1, None))]);
}

#[test]
fn malformed_empty_spans_and_zero_length_patterns_are_silent() {
    let mut p = world(8., false);
    let mut clip = pattern(false);
    clip.length = 0.;
    p.set_clip(0, 1, Some(clip), &[]);
    p.lane(0, &[81., 0., 1., 0., 0., 82., 1., 2., 3., 0.]);
    p.play(None);
    assert!(events(&mut p).is_empty());
}

#[test]
fn deletion_before_a_queued_stop_closes_the_world_at_the_frontier() {
    let mut p = world(4., false);
    p.revise(Revision {
        count: 1,
        bpm: 120.,
        quantum: 10.,
        ..Revision::default()
    });
    p.launch(0, Some(0));
    next(&mut p);
    assert!(events(&mut p).is_empty());
    p.launch(0, None);
    p.set_clip(0, 0, None, &[]);
    assert_eq!(events(&mut p), [(8., Stop)]);
}
