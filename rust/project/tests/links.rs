use wubl_project::{automation_mask, invalid_outputs};

#[test]
fn outputs_to_groups_resolve_all_the_way_to_master() {
    let owners = [0, 1, 2, 3];
    let groups = [0, 1, 1, 1];
    assert_eq!(
        invalid_outputs(&[1, 2, 3, -1], &owners, &groups),
        [0, 0, 0, 0]
    );
    for broken in [-2, 0, 1, 3, 4] {
        let routes = [1, 2, 3, broken];
        assert_eq!(invalid_outputs(&routes, &owners, &groups), [1, 1, 1, 1]);
    }
    assert_eq!(
        invalid_outputs(&[1, 2, -1, 0], &owners, &groups),
        [0, 0, 0, 1]
    );
}

#[test]
fn same_id_as_the_source_is_a_loop_even_at_a_different_index() {
    assert_eq!(
        invalid_outputs(&[1, 2, -1], &[2, 1, 2], &[0, 1, 1]),
        [1, 0, 0]
    );
}

#[test]
fn automation_targets_require_live_chains_and_strips() {
    let lanes = [
        [1, 0, 0],   // instrument
        [8, 0, 0],   // absent module
        [7, 2, 0],   // track fader
        [7, 2, 4],   // track send
        [7, 2, 2],   // send to a track
        [7, 2, 8],   // send to an absent return
        [9, 4, 0],   // return pan
        [9, 4, 5],   // return send
        [10, 11, 0], // absent strip
        [12, 3, 4],  // track with the same id as a return
        [1, 4, 5],   // a real module id takes precedence
    ];
    let mask = automation_mask(&[1], &[2, 3], &[3, 4, 5], lanes.as_flattened());
    assert_eq!(mask, [1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1]);
}

#[test]
fn incomplete_link_tables_never_create_group_edges() {
    assert_eq!(invalid_outputs(&[1, 0], &[], &[1]), [1, 1]);
    assert_eq!(invalid_outputs(&[2, -1], &[2, 1], &[1, 1]), [1, 0]);
}

#[test]
fn unknown_handles_and_zero_do_not_grant_roles() {
    assert_eq!(
        automation_mask(&[0, u32::MAX], &[0], &[0], &[0, 0, 0, u32::MAX, 0, 0]),
        [0, 0]
    );
}
