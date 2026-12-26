use wubl_mixer::{MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS};
use wubl_routing::{BusGraph, GroupTree, Layout};

const UNITY: [f32; RINGS * 2] = [1.; RINGS * 2];
const SENDS: usize = RING_TRACKS * RING_RETURNS;
const AUX: usize = RING_TRACKS;

#[test]
fn cloned_groups_keep_each_valid_consumer_once_in_dependency_order() {
    let mut groups = vec![2; 300];
    groups.extend([u8::MAX, AUX as u8, 1, MASTER_RING as u8]);
    let layout = Layout::new(&[2, -1, 1], &[0, 1, 0], &groups, &[], false);
    assert_eq!(layout.groups(), [2, 1]);
    let mut graph = BusGraph::new();
    let id = graph.begin(0., 1, &[0], &layout);
    assert!(graph.schedule(id, &UNITY, &[], &[], &[]).is_none());
    let input = graph.done(0, 0., Some(&[3., -2.])).unwrap();
    assert_eq!(graph.bus(), 2);
    assert_eq!(graph.done(2, 0., Some(&input)).unwrap(), [3., -2.]);
    assert_eq!(graph.bus(), 1);
    assert!(graph.done(1, 0., None).is_none());
    assert_eq!(graph.size(), 0);
}

#[test]
fn ordered_f32_accumulation_ignores_reply_order_duplicates_and_irrelevant_rings() {
    let plan = GroupTree::new(&[3, 3, 3, -1], &[0, 0, 0, 1]).plan(&[0; RINGS], &[], &[], false);
    let mut g = BusGraph::new();
    let t = 2_f64.powi(35);
    let generation = g.begin(t, 1, &[2, 1, 0], &plan);
    assert!(g.schedule(generation, &UNITY, &[], &[], &[]).is_none());
    assert!(g.wants(0, t));
    assert!(g.done(2, t, Some(&[1., -1.])).is_none());
    assert!(g.done(2, t, None).is_none());
    assert!(g.done(0, t + 1., None).is_none());
    assert!(g.done(1, t, Some(&[-1e11, 1e11])).is_none());
    let pcm = g.done(0, t, Some(&[1e11, -1e11])).unwrap();
    assert_eq!(g.bus(), 3);
    assert_eq!(g.generation(), generation);
    assert_eq!(pcm, [1., -1.]);
    assert!(g.done(3, t, Some(&pcm)).is_none());
    assert_eq!(g.size(), 0);
    assert!(g.next(generation, 0).is_none());
}

#[test]
fn empty_group_replies_can_reenter_before_a_return_tail_and_the_live_master() {
    let plan = GroupTree::new(&[1, -1], &[1, 1]).plan(&[0; RINGS], &[0, 0], &[1], true);
    let mut g = BusGraph::new();
    let id = g.begin(0., 2, &[], &plan);
    assert_eq!(
        g.schedule(id, &UNITY, &[0.; SENDS], &[], &[]).unwrap(),
        [0.; 4]
    );
    assert_eq!(g.bus(), 0);
    assert_eq!(g.done(0, 0., Some(&[1.; 4])).unwrap(), [1.; 4]);
    assert_eq!(g.bus(), 1);
    assert!(g.done(1, 0., Some(&[2.; 4])).is_none());
    assert!(g.next(id, 0).is_none());
    assert_eq!(g.next(id, RINGS).unwrap(), [0.; 4]);
    assert_eq!(g.bus(), AUX);
    assert_eq!(g.done(AUX, 0., Some(&[3.; 4])).unwrap(), [5.; 4]);
    assert_eq!(g.bus(), MASTER_RING);
    assert!(g.done(MASTER_RING, 0., None).is_none());
    assert_eq!(g.size(), 0);
}

#[test]
fn automation_opens_a_send_at_the_end_and_direct_strips_stay_out_of_master() {
    let tree = GroupTree::new(&[-1, -1], &[0; 2]);
    let mut auto = [0; RINGS];
    auto[1] = 1;
    auto[AUX] = 1;
    let plan = tree.plan(&auto, &[1, 0], &[0], false);
    let mut g = BusGraph::new();
    let id = g.begin(0., 2, &[0, 1], &plan);
    let mut to = UNITY;
    to[2] = 0.;
    let mut end = [0.; SENDS];
    end[0] = 1.;
    assert!(g.schedule(id, &UNITY, &[0.; SENDS], &to, &end).is_none());
    let bus = g.done(0, 0., Some(&[1., 2., 3., 4.])).unwrap();
    assert_eq!(g.bus(), AUX);
    assert_eq!(bus, [0., 0., 1.5, 2.]);
    assert!(g.done(AUX, 0., Some(&bus)).is_none());
    let master = g.done(1, 0., Some(&[1.; 4])).unwrap();
    assert_eq!(g.bus(), MASTER_RING);
    assert_eq!(master, [1., 1., 2., 3.]);
    assert!(g.done(MASTER_RING, 0., None).is_none());
}

#[test]
fn delayed_failed_inputs_ring_out_and_reorder_history_uses_both_stable_keys() {
    let first = GroupTree::new(&[1, -1], &[0, 1]).plan(&[0; RINGS], &[1, 0], &[0], false);
    let moved = GroupTree::new(&[-1, 0], &[1, 0]).plan(&[0; RINGS], &[0, 1], &[0], false);
    let mut g = BusGraph::new();
    let a = g.begin(0., 1, &[0], &first);
    let b = g.begin(1., 1, &[1], &moved);
    let mut delays = [0; RINGS];
    delays[..2].fill(1);
    for (id, keys, source) in [(a, [3., 7.], 0), (b, [7., 3.], 1)] {
        g.align(id, &keys, &delays, &[1; SENDS]);
        let mut sends = [0.; SENDS];
        sends[source * RING_RETURNS] = 0.5;
        assert!(g.schedule(id, &UNITY, &sends, &[], &[]).is_none());
    }
    assert_eq!(g.size(), 2);
    assert_eq!(
        g.failures(0, Some(3.)),
        [0., a.into(), 0., 1., b.into(), 1.]
    );
    assert_eq!(g.failures(0, None), [0., a.into(), 0.]);
    assert_eq!(g.done(0, 0., Some(&[1., -1.])).unwrap(), [0., 0.]);
    assert_eq!(g.next(a, 0).unwrap(), [0., 0.]);
    assert_eq!(g.fail(b, 1).unwrap(), [1., -1.]);
    assert_eq!(g.bus(), 0);
    assert_eq!(g.next(b, 1).unwrap(), [0.5, -0.5]);
    assert_eq!(g.bus(), AUX);
    g.drop_before(1.);
    assert_eq!(g.size(), 1);
    assert!(g.fail(a, 0).is_none());
    g.clear();
    assert_eq!(g.size(), 0);
}

#[test]
fn a_new_block_at_the_same_clock_replaces_the_pending_generation() {
    let layout = GroupTree::new(&[1, -1], &[0, 1]).plan(&[0; RINGS], &[], &[], false);
    let mut g = BusGraph::new();
    let old = g.begin(0., 1, &[0], &layout);
    let new = g.begin(0., 1, &[0], &layout);
    assert_eq!(g.size(), 1);
    assert_ne!(old, new);
    g.align(old, &[4.], &[1; RINGS], &[1; SENDS]);
    assert!(g.schedule(old, &UNITY, &[], &[], &[]).is_none());
    assert!(g.fail(old, 0).is_none());
    assert!(g.wants(0, 0.));
    assert!(!g.wants(4, 0.));
    assert!(!g.wants(0, 5.));
    g.align(new, &[], &[0; RINGS], &[0; SENDS]);
    assert!(g.schedule(new, &UNITY, &[], &[], &[]).is_none());
    assert_eq!(g.done(0, 0., Some(&[2., 3., 4.])).unwrap(), [2., 3.]);
    assert!(g.done(1, 0., None).is_none());
    let later = g.begin(1., 1, &[0], &layout);
    assert!(g.schedule(later, &UNITY, &[], &[], &[]).is_none());
    assert_eq!(g.done(0, 1., None).unwrap(), [0., 0.]);
}

#[test]
fn removing_compensation_forgets_history_before_a_seek_to_the_same_frame() {
    let layout = GroupTree::new(&[1, -1], &[0, 1]).plan(&[0; RINGS], &[], &[], false);
    let mut graph = BusGraph::new();
    for (time, delayed, value) in [(0., true, 0.), (1., false, 4.), (1., true, 0.)] {
        let id = graph.begin(time, 1, &[0], &layout);
        if delayed {
            graph.align(id, &[], &[1; RINGS], &[]);
        }
        assert!(graph.schedule(id, &UNITY, &[], &[], &[]).is_none());
        let bus = graph.done(0, time, Some(&[4., -2.])).unwrap();
        assert_eq!(bus, [value, -value / 2.]);
        assert!(graph.done(1, time, None).is_none());
        assert_eq!(graph.size(), 0);
    }
}

#[test]
fn direct_edges_restart_after_delay_change_removal_seek_and_clear() {
    let mut g = BusGraph::new();
    let mut step = |at, delay| g.delay_direct(17., at, vec![1., 2., 3., 4.], 2, delay);
    assert_eq!(step(0., 2), [0.; 4]);
    assert_eq!(step(2., 2), [1., 2., 3., 4.]);
    assert_eq!(step(4., 1), [0., 0., 1., 2.]);
    assert_eq!(step(8., 1), [0., 0., 1., 2.]);
    g.forget_direct(17.);
    assert_eq!(g.delay_direct(17., 10., vec![5., 6.], 1, 1), [0., 0.]);
    g.clear();
    assert_eq!(g.delay_direct(17., 11., vec![7., 8.], 1, 1), [0., 0.]);
}
