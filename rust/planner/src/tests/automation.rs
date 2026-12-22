use super::*;
use Payload::*;

fn automated(p: &mut Planner) {
    p.automation(&[
        1., 50., 0., 3., 0., 0., 10., 1., 120., 12., 20., 51., 0., 1., 30., 0.1, 21., 52., 0., 0.,
        40., 53., 10., 1., 30., 0.5, 41., 54., 30., 1., 30., 0.8, 42., 55., 44., 1., 30., 0.3,
    ]);
}

#[test]
fn interpolation_grid_and_ordered_manual_overrides() {
    let curve = Curve::new(&[5., 1., 10., 4.]);
    assert_eq!(curve.at(4.), 1.);
    assert_eq!(curve.at(6.), 1.6);
    assert_eq!(curve.at(10.), 4.);
    assert_eq!(Curve::new(&[]).at(5.), 0.);
    let mut p = session(80., 1);
    automated(&mut p);
    p.param(1, 50, 9.);
    p.param(99, 50, 1.);
    p.discard_params(99);
    p.play(None);
    let params: Vec<_> = next(&mut p).params().collect();
    assert_eq!(
        params.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        [1, 20, 40, 41]
    );
    assert_eq!(
        params[0].1,
        [
            ParamEvent {
                t: 0.,
                param: 50,
                value: 9.
            },
            ParamEvent {
                t: 0.,
                param: 50,
                value: 0.
            },
            ParamEvent {
                t: 10.,
                param: 50,
                value: 1.
            },
            ParamEvent {
                t: 60.,
                param: 50,
                value: 6.
            },
        ]
    );
    assert_eq!(
        next(&mut p).params().next().unwrap().1,
        [
            ParamEvent {
                t: 80.,
                param: 50,
                value: 8.
            },
            ParamEvent {
                t: 120.,
                param: 50,
                value: 12.
            },
        ]
    );
    assert_eq!(next(&mut p).params().len(), 0);
    p.stop(&base);
    assert_eq!(
        next(&mut p).params().next().unwrap(),
        (
            1,
            &[ParamEvent {
                t: 240.,
                param: 50,
                value: 0.25
            }][..]
        )
    );
    assert_eq!(next(&mut p).params().len(), 0);
}

#[test]
fn lane_replacements_preserve_automation_ownership_and_last_value() {
    let mut p = session(8., 1);
    automated(&mut p);
    p.play(None);
    p.launch(0, None);
    assert_eq!(next(&mut p).params().map(|x| x.0).collect::<Vec<_>>(), [41]);
    p.back_to_timeline(Some(0));
    assert_eq!(
        next(&mut p).params().map(|x| x.0).collect::<Vec<_>>(),
        [1, 20, 40]
    );
    p.automation(&[1., 50., 0., 1., 0., 1., 9., 80., 0., 1., 0., 7.]);
    assert_eq!(next(&mut p).params().len(), 0);
    let mut revision = revision(1);
    revision.tracks[0].instrument = Some(9);
    p.revise(revision);
    assert_eq!(next(&mut p).params().next().unwrap().0, 9);
    p.automation(&[]);
    p.stop(&|_, _| Some(1.));
    assert!(next(&mut p).params().all(|(id, _)| id != 1));
}

#[test]
fn lock_release_restores_automation_before_device_defaults() {
    let mut p = session(8., 1);
    p.automation(&[1., 50., 0., 1., 0., 0.8]);
    p.set_clip(
        0,
        0,
        Some(plain(50.)),
        &[
            0., 13., 61., 0.8, 1., -50., 0.9, 0., 10., 62., 0.7, 1., -50., 0.6,
        ],
    );
    p.lane(0, &[80., 0., 0., 80., 0.]);
    p.play(None);
    assert_eq!(
        events(&mut p),
        [
            (0., Param(50, 0.9)),
            (0., Param(50, 0.6)),
            (0., On(61., 0.8)),
            (0., On(62., 0.7)),
        ]
    );
    assert_eq!(
        events(&mut p),
        [(10., Off(62.)), (13., Off(61.)), (13., Param(50, 0.8))]
    );
}

#[test]
fn locks_skip_unknown_targets_and_release_only_on_the_last_voice() {
    let mut p = session(8., 1);
    p.set_clip(
        0,
        0,
        Some(plain(40.)),
        &[
            0., 4., 60., 1., 4., 65., 3., -50., 1., -51., 0.1, -50., 0.3, 1., 8., 62., 1., 1.,
            -50., 0.2, 9., 1., 62., 0.5, 1., -50., 0.9,
        ],
    );
    p.launch(0, Some(0));
    assert_eq!(
        events(&mut p),
        [
            (0., Param(50, 1.)),
            (0., Param(50, 0.3)),
            (0., Fx(60., 65, 3.)),
            (0., On(60., 1.)),
            (1., Param(50, 0.2)),
            (1., On(62., 1.)),
            (4., Off(60.)),
        ]
    );
    assert_eq!(
        events(&mut p),
        [
            (9., Off(62.)),
            (9., Param(50, 0.9)),
            (9., On(62., 0.5)),
            (10., Off(62.)),
            (10., Param(50, 0.25)),
        ]
    );
}

#[test]
fn panic_and_stop_release_locks_even_after_removing_the_instrument() {
    let mut p = session(4., 1);
    p.set_clip(0, 0, Some(plain(4.)), &[0., 8., 60., 1., 1., -50., 0.3]);
    p.launch(0, Some(0));
    next(&mut p);
    p.panic();
    assert_eq!(
        events(&mut p),
        [
            (4., Panic),
            (4., Param(50, 0.25)),
            (4., Param(50, 0.3)),
            (4., On(60., 1.)),
        ]
    );
    let mut r = revision(1);
    r.tracks[0].instrument = None;
    p.revise(r);
    p.stop(&base);
    assert_eq!(events(&mut p), [(8., Off(60.))]);
}

#[test]
fn unsorted_points_do_not_loop_when_the_next_point_is_in_the_past() {
    let mut p = session(80., 1);
    p.automation(&[1., 50., 0., 3., 20., 1., 25., 2., 22., 3.]);
    p.play(None);
    assert_eq!(
        next(&mut p)
            .params()
            .next()
            .unwrap()
            .1
            .last()
            .unwrap()
            .value,
        2.
    );
}

#[test]
fn unchanged_curve_survives_retargeting_while_other_points_are_replaced() {
    let mut p = session(8., 1);
    p.automation(&[1., 50., 0., 2., 0., 0., 32., 1., 20., 51., 0., 1., 0., 5.]);
    p.play(None);
    next(&mut p);
    p.automation(&[1., 52., 0., -1., 20., 51., 0., 1., 0., 6.]);
    let b = next(&mut p);
    let params: Vec<_> = b.params().map(|(id, list)| (id, list[0])).collect();
    assert_eq!(
        params,
        [
            (
                1,
                ParamEvent {
                    t: 8.,
                    param: 52,
                    value: 0.25
                }
            ),
            (
                20,
                ParamEvent {
                    t: 8.,
                    param: 51,
                    value: 6.
                }
            ),
        ]
    );
}

#[test]
fn a_future_attack_does_not_suppress_an_earlier_release() {
    let mut p = session(8., 1);
    p.set_clip(
        0,
        0,
        Some(plain(50.)),
        &[
            0., 2., 60., 1., 1., -50., 1., 5., 8., 62., 1., 1., -50., 0.75,
        ],
    );
    p.launch(0, Some(0));
    assert!(events(&mut p).contains(&(2., Param(50, 0.25))));
    // The device stopped publishing that parameter before the final release.
    let notes = &p.plan(false, false, &|_, _| None).notes[0];
    assert_eq!(notes, &[Event::new(13., Off(62.))]);
}
