use wubl_mixer::{MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS};
use wubl_routing::{BusGraph, GroupTree, Layout};

const MASTER: i16 = MASTER_RING as i16;
const AUX: usize = RING_TRACKS;

#[test]
fn rejects_self_non_groups_and_paths_into_cycles_even_at_full_capacity() {
    let tree = GroupTree::new(&[1, 2, 1, 3, 5, -1, 7, 9], &[0, 1, 1, 1, 0, 0, 0, 1]);
    assert_eq!(
        &tree.outputs()[..8],
        [MASTER, MASTER, MASTER, MASTER, MASTER, MASTER, 7, MASTER]
    );
    assert_eq!(tree.output(90), MASTER);
    assert_eq!(tree.depth(90), 0);
    assert!(tree.choices(90).is_empty());

    let mut raw = std::array::from_fn::<_, RING_TRACKS, _>(|i| i as i16 - 1);
    let groups = [1; RING_TRACKS];
    let chain = GroupTree::new(&raw, &groups);
    assert_eq!(chain.depth(63), 63);
    assert_eq!(chain.output(63), 62);
    raw[0] = 63;
    let cycle = GroupTree::new(&raw, &groups);
    assert_eq!(cycle.outputs(), [MASTER; RING_TRACKS]);
}

#[test]
fn orders_groups_by_depth_and_allows_only_picker_routes_which_remain_acyclic() {
    // Tracks 0 and 4 feed group 3. Group 1 and group 3 both go to 2.
    let tree = GroupTree::new(&[3, 2, -1, 2, 3], &[0, 1, 1, 1, 0]);
    assert_eq!(tree.children(3), [0, 4]);
    assert_eq!(tree.children(2), [1, 3]);
    assert_eq!(tree.children(MASTER_RING), [2]);
    assert_eq!(tree.depth(0), 2);
    assert_eq!(tree.choices(2), []);
    assert_eq!(tree.choices(0), [1, 2, 3]);
    let plan = tree.plan(&[0; RINGS], &[0; 5], &[0, 0], false);
    assert_eq!(plan.groups(), [1, 3, 2]);
    assert_eq!(&plan.direct()[..5], [0, 0, 1, 0, 0]);
    assert_eq!(plan.direct()[MASTER_RING], 1);
    assert!(!plan.master_ring());
    assert!(plan.busy());
}

#[test]
fn distinguishes_automated_dry_rings_return_tails_and_unconnected_returns() {
    let tree = GroupTree::new(&[-1; 3], &[0; 3]);
    let mut automation = [0; RINGS];
    automation[AUX + 1] = 1;
    let idle = tree.plan(&automation, &[0; 3], &[0, 0], false);
    assert!(!idle.busy());
    assert_eq!(&idle.direct()[AUX..AUX + 2], [1, 0]);
    let send = tree.plan(&automation, &[2, 0, 0], &[1, 0, 0], false);
    assert!(send.master_ring());
    assert_eq!(send.returns(), [1, 1, 0]);
    automation[2] = 1;
    assert!(tree.plan(&automation, &[], &[], false).master_ring());
    let insert = tree.plan(&[0; RINGS], &[], &[0; 8], true);
    assert!(insert.master_ring());
    assert!(insert.direct()[..MASTER_RING].iter().all(|&d| d == 0));
}

#[test]
fn aligns_sends_and_groups_before_master_and_excludes_master_chain_latency() {
    let tree = GroupTree::new(&[3, 3, -1, 2, -1], &[0, 0, 1, 1, 0]);
    let mut chain = [0; RINGS];
    chain[..5].copy_from_slice(&[11, 40, 3, 5, 6]);
    chain[AUX] = 8;
    chain[MASTER_RING] = 100;
    let lat = tree.latency(&chain, &[0, 0, 0, 1, 1], 2);
    assert_eq!(&lat.arrival()[..5], [0, 0, 45, 40, 0]);
    assert_eq!(&lat.out()[..5], [29, 0, 5, 0, 47]);
    assert_eq!(lat.arrival()[AUX], 45);
    assert_eq!(lat.sends()[4 * RING_RETURNS], 39);
    assert_eq!(lat.total(), 53.);
    assert_eq!(lat.arrival()[MASTER_RING], 53);
    assert_eq!(lat.out()[AUX + 1], 53);
    assert!(lat.any());
    let zero = tree.latency(&[0; RINGS], &[0; 5], 2);
    assert_eq!(zero.total(), 0.);
    assert!(!zero.any());
}

#[test]
fn retains_full_master_time_when_int32_storage_wraps() {
    let tree = GroupTree::new(&[1, -1], &[0, 1]);
    let mut chain = [0; RINGS];
    chain[0] = i32::MAX;
    chain[1] = 1;
    let delays = tree.latency(&chain, &[], 0);
    assert_eq!(delays.total(), 2147483648.);
    assert_eq!(delays.arrival()[MASTER_RING], i32::MIN);
    assert_eq!(delays.out()[1], 0);
}

#[test]
fn cloned_layout_ignores_an_unknown_output_ring() {
    let plan = Layout::new(&[-1], &[0], &[], &[], true);
    let mut graph = BusGraph::new();
    let id = graph.begin(0., 1, &[0], &plan);
    assert_eq!(
        graph.schedule(id, &[1., 1.], &[], &[], &[]).unwrap(),
        [0., 0.]
    );
    assert_eq!(graph.bus(), MASTER_RING);
    assert!(graph.done(0, 0., Some(&[1., 2.])).is_none());
    assert!(graph.done(MASTER_RING, 0., None).is_none());
    assert_eq!(graph.size(), 0);
}
