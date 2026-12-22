use EditField::*;
use wubl_edits::{EditDecision, EditField, authorize};

type Probe<'a> = dyn FnMut(EditField, usize) -> Result<bool, EditField> + 'a;

fn check(
    mode: &str,
    changed: bool,
    locks: &[&str],
    scoped: bool,
    probe: &mut Probe<'_>,
) -> Result<EditDecision, EditField> {
    authorize(mode, changed, locks, scoped, probe)
}

fn decision(mode: &str, changed: bool, scoped: bool, facts: &[EditField]) -> EditDecision {
    check(mode, changed, &["object"], scoped, &mut |field, _| {
        Ok(facts.contains(&field))
    })
    .unwrap()
}

#[test]
fn no_op_suggestion_and_locks_take_precedence_over_scope() {
    use EditDecision as D;
    assert_eq!(decision("suggest", false, false, &[Locks]), D::Allow);
    assert_eq!(decision("suggest", true, false, &[Locks]), D::Suggest);
    assert_eq!(decision("assist", true, false, &[Locks]), D::Locks);
    assert_eq!(decision("assist", true, false, &[]), D::NoScope);
    assert_eq!(
        decision("assist", true, true, &[OutsideScope]),
        D::OutsideScope
    );
    assert_eq!(decision("assist", true, true, &[]), D::Allow);
    assert_eq!(
        decision("collaborate", true, false, &[OutsideScope]),
        D::Allow
    );
}

#[test]
fn global_lock_queries_stop_at_the_first_violation() {
    let keys = ["tempo", "arrangement", "brief", "info"];
    for (field, lock) in [
        (Bpm, 0),
        (TempoMap, 0),
        (Swing, 0),
        (Lanes, 1),
        (Markers, 1),
        (Meter, 1),
        (Sections, 1),
        (Brief, 2),
        (Name, 3),
        (Metadata, 3),
    ] {
        let mut last = None;
        let result = check("assist", true, &keys, false, &mut |query, index| {
            last = Some(index);
            Ok(query == field)
        });
        assert_eq!(result, Ok(EditDecision::Locked));
        assert_eq!(last, Some(lock));
    }
}

#[test]
fn object_identity_and_parameter_granularity() {
    let blocked =
        |facts: &[EditField]| decision("autopilot", true, false, facts) == EditDecision::Locked;
    for fact in [Value, Lane, Automation] {
        assert!(blocked(&[IsTrack, fact]));
    }
    assert!(!blocked(&[Value, Mount]));
    assert!(blocked(&[IsClip, Value]));
    assert!(!blocked(&[IsClip, Lane]));
    for fact in [Value, Mount, Automation] {
        assert!(blocked(&[IsDevice, fact]));
        assert!(!blocked(&[IsDevice, IsParameter, fact]));
    }
    assert!(blocked(&[IsDevice, IsParameter, Parameter]));
    assert!(blocked(&[IsDevice, IsParameter, ParameterAutomation]));
    assert!(!blocked(&[IsTrack, IsDevice, Mount]));
}

#[test]
fn unavailable_evidence_propagates_even_for_assist_scope_and_late_fields() {
    for failed in [
        Locks,
        Bpm,
        IsTrack,
        IsClip,
        IsDevice,
        IsParameter,
        Value,
        OutsideScope,
    ] {
        let result = check("assist", true, &["tempo", "dev"], true, &mut |field, _| {
            if field == failed {
                Err(failed)
            } else {
                Ok(field == IsDevice)
            }
        });
        assert_eq!(result, Err(failed));
    }
}
