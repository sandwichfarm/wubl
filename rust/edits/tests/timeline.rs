use wubl_edits::{Actor, Burst, Change, Commit, Edit, History, Writer};

type Timeline = History<i32, &'static str>;
type Call = Writer<i32, &'static str>;

fn edit(next: i32) -> Edit<i32, &'static str> {
    Edit {
        next,
        remember: true,
        burst: None,
        timestamp: || 1_700_000_000_000.0,
    }
}

type Outcome<T> = Result<T, &'static str>;

fn attempt(
    history: &mut Timeline,
    writer: &mut Call,
    proposal: Edit<i32, &'static str>,
    permission: Outcome<()>,
    label: Outcome<&'static str>,
) -> Outcome<Commit> {
    history.commit(writer, proposal, |_, _| permission, |_, _| label)
}

fn save(history: &mut Timeline, writer: &mut Call, edit: Edit<i32, &'static str>) -> Commit {
    attempt(history, writer, edit, Ok(()), Ok("saved")).unwrap()
}

fn step(history: &mut Timeline, writer: &mut Call, value: i32) {
    let expected = if history.past() == 200 {
        Commit::RolledOver
    } else {
        Commit::Saved
    };
    assert_eq!(save(history, writer, edit(value)), expected);
}

fn navigate(
    history: &mut Timeline,
    writer: &mut Call,
    target: f64,
    permission: Outcome<()>,
) -> Outcome<bool> {
    history.navigate(writer, target, |_, _| permission)
}

fn jump(history: &mut Timeline, target: f64) -> bool {
    navigate(
        history,
        &mut Call::musician(),
        target,
        Err("musician guard"),
    )
    .unwrap()
}

type Removal<'a> = dyn FnMut(&i32, &Change<i32>, bool) -> Result<i32, ()> + 'a;

fn rollback(history: &mut Timeline, writer: &mut Call, remove: &mut Removal<'_>) -> Result<(), ()> {
    history.rollback(writer, remove)
}

fn sequence(history: &Timeline) -> Vec<(i32, i32, Actor)> {
    let mut rows = vec![];
    history.visit(|s| rows.push((s.change.before, s.change.after, s.actor)));
    rows
}

fn subtract(current: &i32, delta: &Change<i32>, _: bool) -> Result<i32, ()> {
    Ok(current - (delta.after - delta.before))
}

fn burst(next: i32, key: &'static str, time: f64) -> Edit<i32, &'static str> {
    Edit {
        burst: Some(Burst {
            key,
            gesture: key.starts_with("gesture:"),
            time,
        }),
        ..edit(next)
    }
}

#[test]
fn burst_boundary_and_unbounded_gesture_reuse_first_timestamp_and_base() {
    let mut h = Timeline::new(0);
    let mut w = Call::musician();
    save(&mut h, &mut w, burst(1, "volume", 0.0));
    let merged = h.commit(
        &mut w,
        Edit {
            timestamp: || panic!("a merge must retain the original date"),
            ..burst(2, "volume", 799.9)
        },
        |_, _| Err("guard"),
        |before, after| {
            assert_eq!((*before, *after), (0, 2));
            Ok("volume 2")
        },
    );
    assert_eq!(merged, Ok(Commit::Saved));
    h.visit(|step| {
        assert_eq!(step.label, "volume 2");
        assert_eq!(step.at, (edit(1).timestamp)());
    });
    save(&mut h, &mut w, burst(3, "volume", 1599.9));
    save(&mut h, &mut w, burst(4, "gesture:pan", 1600.0));
    save(&mut h, &mut w, burst(5, "gesture:pan", 50_000.0));
    assert_eq!(h.past(), 3);
    assert!(jump(&mut h, 2.0));
    assert_eq!(*h.project(), 3);
    save(&mut h, &mut w, burst(6, "gesture:pan", 51_000.0));
    assert_eq!((h.past(), h.future()), (3, 0));
}

#[test]
fn writer_lifetime_owns_only_contiguous_runs_and_keeps_actor_after_close() {
    let mut h = Timeline::new(0);
    let mut writer = h.begin(Actor::Agent);
    let mut musician = Call::musician();
    assert!(writer.active());
    assert!(!writer.relabel("early"));
    assert_eq!(writer.latest_label(), None);
    step(&mut h, &mut writer, 1);
    save(&mut h, &mut writer, burst(2, "same", 0.));
    save(&mut h, &mut musician, burst(3, "same", 0.));
    step(&mut h, &mut writer, 4);
    assert!(writer.relabel("last"));
    assert_eq!(writer.latest_label(), Some("last"));
    let mut rows = vec![];
    h.visit(|s| rows.push(s.label));
    assert_eq!(rows, ["saved", "saved", "last"]);
    assert_eq!(h.before(&writer, subtract), Ok(1));
    writer.close();
    assert!(!writer.active());
    assert!(!writer.relabel("too late"));
    step(&mut h, &mut writer, 5);
    assert_eq!(
        sequence(&h),
        vec![
            (0, 2, Actor::Agent),
            (2, 3, Actor::Musician),
            (3, 4, Actor::Agent),
            (4, 5, Actor::Agent),
        ]
    );
    assert_eq!(writer.latest_label(), Some("last"));
    assert!(jump(&mut h, 0.0));
    assert!(h.can_write(&writer));
    assert_eq!(
        h.commit(&mut writer, edit(7), |_, _| Err("locked"), |_, _| Ok("")),
        Err("locked")
    );
}

#[test]
fn cursor_jumps_are_atomic_and_terminate_coalescing() {
    let mut h = Timeline::new(0);
    let mut w = Call::musician();
    h.mark_replacement();
    step(&mut h, &mut w, 1);
    step(&mut h, &mut w, 2);
    h.mark_replacement();
    step(&mut h, &mut w, 3);
    let mut agent = h.begin(Actor::Agent);
    assert!(!jump(&mut h, f64::INFINITY));
    assert_eq!(
        h.navigate(&mut agent, -3.0, |a, b| {
            assert_eq!((*a, *b), (3, 0));
            Err("blocked")
        }),
        Err("blocked")
    );
    assert_eq!(
        navigate(&mut h, &mut agent, 0.0, Err("blocked")),
        Err("blocked")
    );
    assert_eq!((h.past(), h.future(), *h.project()), (3, 0, 3));
    assert!(h.can_write(&agent));
    assert_eq!(navigate(&mut h, &mut agent, 0.5, Ok(())), Ok(true));
    assert!(h.crossed_replacement());
    assert_eq!(h.before(&agent, subtract), Ok(3));
    assert_eq!(
        sequence(&h),
        vec![
            (0, 1, Actor::Musician),
            (2, 3, Actor::Musician),
            (1, 2, Actor::Musician)
        ]
    );
    assert_eq!(save(&mut h, &mut agent, edit(1)), Commit::Stale);
    assert!(jump(&mut h, f64::NEG_INFINITY));
    assert!(!h.crossed_replacement());
    assert!(jump(&mut h, 8.0));
    assert!(h.crossed_replacement());
    let mut detached = h.begin(Actor::Musician);
    h.clear();
    assert_eq!((h.past(), h.future(), *h.project()), (0, 0, 3));
    assert_eq!(save(&mut h, &mut detached, edit(4)), Commit::Stale);
}

#[test]
fn transient_edits_and_rejected_changes_preserve_redo() {
    let mut h = Timeline::new(0);
    let mut w = Call::musician();
    step(&mut h, &mut w, 1);
    jump(&mut h, 0.0);
    let mut agent = h.begin(Actor::Agent);
    let fail = Err("rejected");
    assert_eq!(
        attempt(&mut h, &mut agent, edit(0), fail, Err("unlabelled")),
        Ok(Commit::Unchanged)
    );
    assert_eq!(
        attempt(&mut h, &mut agent, edit(2), fail, Ok("")),
        Err("rejected")
    );
    assert_eq!(
        attempt(&mut h, &mut w, edit(3), fail, Err("label failed")),
        Err("label failed")
    );
    assert_eq!(
        attempt(
            &mut h,
            &mut agent,
            Edit {
                remember: false,
                ..edit(4)
            },
            Ok(()),
            Err("label")
        ),
        Ok(Commit::Saved)
    );
    assert_eq!((h.past(), h.future(), *h.project()), (0, 1, 4));
    assert!(jump(&mut h, 1.0));
    assert_eq!(*h.project(), 1);
}

#[test]
fn failed_calls_restore_a_displaced_first_step_or_a_detached_redo_chain() {
    let mut h = Timeline::new(0);
    let mut w = Call::musician();
    for n in 1..=201 {
        step(&mut h, &mut w, n);
    }
    assert_eq!(h.past(), 200);
    let mut first = h.begin(Actor::Agent);
    step(&mut h, &mut first, 202);
    rollback(&mut h, &mut first, &mut subtract).unwrap();
    assert_eq!(h.past(), 200);
    jump(&mut h, 0.);
    assert_eq!(*h.project(), 1);
    let mut second = h.begin(Actor::Agent);
    step(&mut h, &mut second, 300);
    jump(&mut h, 0.);
    rollback(&mut h, &mut second, &mut subtract).unwrap();
    assert_eq!((h.past(), h.future()), (0, 200));
    jump(&mut h, 200.);
    assert_eq!(*h.project(), 201);
}

#[test]
fn rollback_undoes_disjoint_steps_and_rebases_every_survivor_including_redo() {
    let mut h = Timeline::new(0);
    let mut w = Call::musician();
    step(&mut h, &mut w, 99);
    jump(&mut h, 0.);
    let mut agent = h.begin(Actor::Agent);
    step(&mut h, &mut agent, 10);
    step(&mut h, &mut w, 11);
    step(&mut h, &mut agent, 21);
    step(&mut h, &mut w, 22);
    jump(&mut h, 3.);
    let original = sequence(&h);
    let rejected = rollback(&mut h, &mut agent, &mut |at, change, report| {
        if report {
            subtract(at, change, report)
        } else {
            Err(())
        }
    });
    assert_eq!(rejected, Err(()));
    assert_eq!(sequence(&h), original);
    assert_eq!(*h.project(), 21);
    let mut audible = Vec::new();
    rollback(&mut h, &mut agent, &mut |at, change, report| {
        if report {
            audible.push(change.after);
        }
        subtract(at, change, report)
    })
    .unwrap();
    assert_eq!(audible, [21, 10]);
    assert_eq!(*h.project(), 1);
    assert_eq!((h.past(), h.future()), (1, 1));
    assert_eq!(
        sequence(&h),
        [(0, 1, Actor::Musician), (1, 2, Actor::Musician)]
    );
    jump(&mut h, 2.);
    assert_eq!(*h.project(), 2);
}

#[test]
fn cleared_and_unwritten_calls_cannot_restore_history() {
    let mut h = Timeline::new(0);
    let mut agent = h.begin(Actor::Agent);
    let mut w = Call::musician();
    step(&mut h, &mut w, 1);
    rollback(&mut h, &mut agent, &mut subtract).unwrap();
    assert_eq!((h.past(), h.future()), (1, 0));
    step(&mut h, &mut agent, 2);
    h.clear();
    rollback(&mut h, &mut agent, &mut subtract).unwrap();
    assert_eq!((h.past(), h.future(), *h.project()), (0, 0, 2));
}

#[test]
fn failed_description_does_not_replace_a_merged_base() {
    let mut h = Timeline::new(0);
    let mut agent = h.begin(Actor::Agent);
    step(&mut h, &mut agent, 1);
    let mut label = Ok("new");
    for (next, expected) in [(3, Ok(Commit::Saved)), (4, Err("failed"))] {
        assert_eq!(
            attempt(&mut h, &mut agent, edit(next), Ok(()), label),
            expected
        );
        label = Err("failed");
    }
    assert_eq!(agent.latest_label(), Some("new"));
    assert_eq!(sequence(&h), [(0, 3, Actor::Agent)]);
}

#[test]
fn rebase_stages_changes_until_every_field_can_be_read() {
    let mut h = Timeline::new(0);
    let mut agent = h.begin(Actor::Agent);
    let mut musician = Call::musician();
    step(&mut h, &mut agent, 10);
    step(&mut h, &mut musician, 11);
    step(&mut h, &mut musician, 12);
    let original = sequence(&h);
    // Audible document, then both endpoints of each surviving entry.
    for rejected in 1..=6 {
        let mut read = 0;
        let result = rollback(&mut h, &mut agent, &mut |at, change, report| {
            read += 1;
            if read == rejected {
                Err(())
            } else {
                subtract(at, change, report)
            }
        });
        if rejected < 6 {
            assert!(result.is_err());
            assert_eq!(sequence(&h), original);
            assert_eq!(*h.project(), 12);
        } else {
            assert!(result.is_ok());
            assert_eq!(*h.project(), 2);
        }
    }
}

#[test]
fn failed_navigation_reconstruction_preserves_the_cursor_and_both_redo_steps() {
    let mut h = Timeline::new(0);
    step(&mut h, &mut Call::musician(), 1);
    let mut agent = h.begin(Actor::Agent);
    step(&mut h, &mut agent, 2);
    navigate(&mut h, &mut agent, 0.0, Ok(())).unwrap();
    let result = rollback(&mut h, &mut agent, &mut |current, change, report| {
        assert!(report);
        assert_eq!((*current, change.before, change.after), (0, 2, 0));
        Err(())
    });
    assert!(result.is_err());
    assert_eq!((h.past(), h.future(), *h.project()), (0, 2, 0));
}

#[test]
fn an_open_draft_cannot_commit_to_a_live_document_at_the_same_position() {
    let mut live = Timeline::new(0);
    let draft = Timeline::new(0);
    let mut agent = draft.begin(Actor::Agent);
    assert!(draft.can_write(&agent));
    assert_eq!(save(&mut live, &mut agent, edit(5)), Commit::Stale);
    assert_eq!((*live.project(), live.past()), (0, 0));
}

#[test]
fn refresh_keeps_the_cursor_and_reapplies_the_last_remembered_project() {
    let mut h = Timeline::new(0);
    let mut w = Call::musician();
    assert!(!jump(&mut h, f64::NAN));
    step(&mut h, &mut w, 1);
    step(&mut h, &mut w, 2);
    h.mark_replacement();
    jump(&mut h, 1.);
    save(
        &mut h,
        &mut w,
        Edit {
            remember: false,
            ..edit(3)
        },
    );
    let pending = h.begin(Actor::Agent);
    assert!(jump(&mut h, f64::NAN));
    assert_eq!((*h.project(), h.past(), h.future()), (1, 1, 1));
    assert!(!h.can_write(&pending));
    assert!(h.crossed_replacement());
}
