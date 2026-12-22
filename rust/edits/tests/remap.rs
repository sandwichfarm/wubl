use wubl_edits::{scene_destinations, track_sources};

#[test]
fn track_identity_insertions_deletions_and_duplicate_imports() {
    assert_eq!(track_sources(&[7, 9], &[7, 9]), None);
    assert_eq!(
        track_sources(&[u32::MAX], &[u32::MAX, 1]),
        Some(vec![0, -1])
    );
    assert_eq!(track_sources(&[7, 9], &[7]), Some(vec![0]));
    assert_eq!(track_sources(&[7, 9], &[]), Some(vec![]));
    assert_eq!(track_sources(&[7, 7, 9], &[7, 7, 9]), Some(vec![0, 0, 2]));
    assert_eq!(track_sources(&[7, 7, 9], &[9, 8, 7]), Some(vec![2, -1, 0]));
}

#[test]
fn old_scene_rows_follow_moves_through_duplicate_copies_and_in_place_renames() {
    assert_eq!(scene_destinations(&[1, 2], &[1, 9, 3]), None);
    assert_eq!(scene_destinations(&[1, 2], &[1, 0]), Some(vec![0, -1]));
    assert_eq!(
        scene_destinations(&[1, 2, 3], &[3, 1]),
        Some(vec![1, -1, 0])
    );
    assert_eq!(
        scene_destinations(&[1, 2, 3], &[3, 2]),
        Some(vec![-1, 1, 0])
    );
    assert_eq!(
        scene_destinations(&[1, 1, 2], &[2, 2, 1]),
        Some(vec![2, 2, 0])
    );
    assert_eq!(scene_destinations(&[], &[1, 2]), None);
    assert_eq!(scene_destinations(&[1, 2], &[1]), Some(vec![0, -1]));
}
