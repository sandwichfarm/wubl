use super::*;
use std::mem::size_of;
use wubl_mixer::{QUANTUM, click_sample};

const B: f64 = BLOCK as f64;

fn prepared() {
    assert_eq!(init(RATE as f64), VERSION);
    MIXER.with_borrow_mut(|m| {
        *m = Mixer::new(RATE as f64);
        m.next.gains.fill([1.; 2]);
        m.mask[0] = 1;
    });
    gains(0., 0., 1., false);
    expect(0., 0.);
}

fn put(ptr: usize, frames: usize, value: f32) {
    assert_ne!(ptr, 0);
    pcm::SAMPLES.with_borrow_mut(|samples| {
        let start = (ptr - samples.as_ptr() as usize) / size_of::<f32>();
        samples[start..start + frames * 2].fill(value);
    });
}

fn capture(now: f64, args: [f64; 5]) {
    MIXER.with_borrow_mut(|m| m.request = args);
    listen(now);
}

#[test]
fn cached_areas_are_distinct_and_stable() {
    prepared();
    let addresses: Vec<_> = (0..10).map(|n| area(n)).collect();
    for (i, &ptr) in addresses.iter().enumerate() {
        assert_ne!(ptr, 0);
        assert!(!addresses[..i].contains(&ptr));
    }
    assert_eq!(area(10), 73);
    assert_eq!(area(11), 512);
    assert_eq!(area(12), MAX_OUTPUT);
    assert_eq!(area(13), 9);
    assert_eq!(area(14), 0);
    for t in 0..RINGS {
        for i in 0..pcm::SLOTS {
            assert_ne!(ordinary(0., t as f64, B * i as f64, BLOCK), 0);
        }
    }
    assert_eq!(process(0., MAX_OUTPUT), MAX_OUTPUT / BLOCK);
    flush();
    tracks(1.);
    assert_eq!((0..10).map(|n| area(n)).collect::<Vec<_>>(), addresses);
}

#[test]
fn malformed_commands_do_not_get_access_to_storage() {
    prepared();
    assert_eq!(init(f64::NAN), 0);
    assert_eq!(process(-1., 1), 0);
    assert_eq!(process(0., MAX_OUTPUT + 1), 0);
    assert_eq!(ordinary(0., 0., 0., 0), 0);
    assert_eq!(ordinary(0., 0., 1., BLOCK), 0);
    assert_eq!(ordinary(B, 0., 0., BLOCK), 0);
    assert_eq!(ordinary(0., 0., pcm::CAPACITY as f64, BLOCK), 0);
    assert_eq!(ordinary(0., 0., 0.5, 1), 0);
    assert_eq!(ordinary(0., RINGS as f64, 0., 1), 0);
    assert_eq!(ordinary(f64::NAN, 1., 0., 1), 0);
    tracks(74.);
    assert!(!open(0., RINGS as f64, 1., 0.));
    assert!(!open(0., 0., 0., 0.));
    assert!(!open(0., 0., 1., 1.));
    assert_eq!(worker(0., 0., 0., 0.), 0);
    assert_eq!(worker(0., 0., 1., 1.), 0);
    assert_eq!(worker(0., 0., 0., 1.), 0);
    assert_eq!(worker(0., 0., 0., MAX_FRAME + 1.), 0);
    assert_eq!(process(0., 2 * BLOCK), 2);
    MIXER.with_borrow(|m| assert_eq!(m.output.starved[1], [0; RINGS]));
}

#[test]
fn routing_cutovers_are_ordered_merged_and_preserve_newer_faders() {
    prepared();
    gains(0., 2. * B, 0.8, false);
    MIXER.with_borrow_mut(|m| m.next.direct[0] = 0);
    gains(0., B, 0.7, false);
    gains(0., 3. * B, 0.9, true);
    MIXER.with_borrow_mut(|m| m.mask[0] = 0);
    expect(0., B);
    gains(0., 0., 0.5, true);
    for i in 0..4 {
        put(ordinary(0., 0., B * i as f64, BLOCK), BLOCK, 0.375);
    }
    capture(0., [19., 0., B, 1., 512.]);
    assert_eq!(process(0., 4 * BLOCK), 4);
    MIXER.with_borrow(|m| {
        let out = &m.output;
        assert_eq!(out.left[0], 0.1875);
        assert_eq!(out.left[BLOCK], 0.);
        assert_eq!(out.peaks[1][0], 0.375);
        assert_eq!(out.left[2 * BLOCK], 0.1875);
        assert_eq!(out.left[3 * BLOCK], 0.1875);
        assert_eq!(&out.events[1][5..], &[19., B, 1., 0.]);
        assert_eq!(out.listen[1][0], [0.375; 2]);
    });
}

#[test]
fn the_control_queue_is_bounded_even_when_messages_arrive_before_the_next_render() {
    prepared();
    let last = pcm::CAPACITY as f64;
    gains(0., last, 0., false);
    for i in 1..=pcm::SLOTS {
        gains(1., B * i as f64, 0.5, false);
    }
    gains(B + 1., last + B, 0., false);
    put(ordinary(last, 0., last + B, BLOCK), BLOCK, 0.5);
    process(last + B, QUANTUM);
    MIXER.with_borrow(|m| assert_eq!(m.output.left[0], 0.25));
}

#[test]
fn exclusive_leases_allow_reordering_and_protect_ordinary_replacements() {
    prepared();
    assert!(open(0., 0., 1., 0.));
    assert!(open(0., 0., 1., 0.));
    put(worker(0., 0., 0., 1.), BLOCK, 0.125);
    put(worker(0., 0., 2. * B, 1.), BLOCK, 0.5);
    close(0., 0., 1., 3. * B);
    assert!(open(0., 0., 2., 2. * B));
    assert_eq!(worker(0., 0., B, 2.), 0);
    assert_eq!(worker(0., 0., 2. * B, 1.), 0);
    put(worker(0., 0., B, 1.), BLOCK, 0.25);
    put(ordinary(0., 0., 2. * B, BLOCK), BLOCK, 0.375);
    assert_eq!(worker(0., 0., 2. * B, 2.), 0);
    close(0., 0., 2., 4. * B);
    assert!(open(0., 0., 3., 4. * B));
    process(0., 4 * BLOCK);
    MIXER.with_borrow(|m| {
        let out = &m.output;
        assert_eq!(out.left[0], 0.125);
        assert_eq!(out.left[BLOCK], 0.25);
        assert_eq!(out.left[2 * BLOCK], 0.375);
        assert_eq!(out.left[3 * BLOCK], 0.);
        assert_eq!(out.starved[3][0], 4);
    });
    assert!(open(4. * B, 0., 4., 4. * B));
    assert_eq!(worker(4. * B, 0., 4. * B, 3.), 0);
    assert_ne!(worker(4. * B, 0., 4. * B, 4.), 0);
}

#[test]
fn draining_generations_have_fixed_capacity_and_are_reclaimed() {
    prepared();
    for i in 1..=pcm::SLOTS {
        let token = i as f64;
        assert!(open(0., 0., token, (token - 1.) * B));
        close(0., 0., token, token * B);
    }
    let end = pcm::CAPACITY as f64;
    assert!(!open(0., 0., 150., end));
    assert!(open(B, 0., 150., end));
    flush();
    assert_eq!(worker(end, 0., end, 150.), 0);
}

#[test]
fn missing_coverage_ignores_quiet_and_counts_a_partial_listen_tail() {
    prepared();
    assert!(open(0., 0., 1., 0.));
    quiet(MAX_FRAME, false);
    quiet(0., false);
    capture(0., [1., -1., 0., 2., 17.]);
    assert_eq!(process(0., BLOCK), 1);
    quiet(B, true);
    assert_eq!(process(B, BLOCK), 1);
    MIXER.with_borrow(|m| {
        assert_eq!(
            m.output.events[0],
            [7., 2. * B, 73., 0., 0., 1., B, 0., 17.]
        );
        assert_eq!(m.output.starved[0][0], 4);
    });
    capture(2. * B, [2., 0., 0., 1., 32.]);
    process(2. * B, BLOCK);
    MIXER.with_borrow(|m| assert_eq!(m.output.events[0][8], 32.));
    for args in [
        [3., 0., 0., 0., 1.],
        [4., 0., 0., 1., 0.],
        [5., 0., 0., 1126., 1.],
        [6., 80., 0., 1., 1.],
        [7., 0., 0., 1., B + 1.],
    ] {
        capture(3. * B, args);
        MIXER.with_borrow(|m| assert!(m.listening.is_none()));
    }
}

#[test]
fn short_writes_at_large_offsets_do_not_resurrect_stale_samples() {
    prepared();
    let at = (1_u64 << 40) as f64;
    put(ordinary(0., 0., 0., BLOCK), BLOCK, 0.5);
    flush();
    put(ordinary(at, 0., at + 16., 16), 16, -0.5);
    put(ordinary(at, 0., at + 32., 16), 16, 0.25);
    process(at, 2 * BLOCK);
    MIXER.with_borrow(|m| {
        assert_eq!(m.output.left[0], 0.);
        assert_eq!(m.output.left[16], -0.5);
        assert_eq!(m.output.left[32], 0.25);
        assert_eq!(m.output.left[48], 0.);
        assert_eq!(m.output.starved[1][0], 8);
        assert_eq!(m.output.events[1][1], at + 2. * B);
    });
}

#[test]
fn clicks_follow_master_gain_and_deduplicate_across_variable_quanta() {
    prepared();
    let rate = 44_100.;
    assert_eq!(init(rate), VERSION);
    gains(0., 0., 0., false);
    click(4096., 0., true);
    click(0., 5., false);
    click(0., 5., true);
    click(0., 7., true);
    assert_eq!(process(0., 7), 0);
    assert_eq!(process(7., 1024), 2);
    let first = click_sample(5., false, rate) as f32;
    let second = click_sample(3., true, rate);
    MIXER.with_borrow(|m| {
        assert_eq!(m.output.left[3], (f64::from(first) + second) as f32);
        assert_eq!(m.output.left[3], m.output.right[3]);
        assert_eq!(m.output.events[1][1], 1024.);
    });
    flush();
    for i in 0..64 {
        click(0., 2048. + i as f64, false);
    }
    click(0., 0., true);
    process(0., 512);
    MIXER.with_borrow(|m| assert_eq!(m.output.left[1], 0.));
}

#[test]
fn disjoint_clock_and_capture_phases_publish_all_records_in_order() {
    prepared();
    capture(1., [42., -1., 0., 15., 4.]);
    assert_eq!(process(1., 4096), 15);
    assert_eq!(process(4097., 4096), 16);
    MIXER.with_borrow(|m| {
        assert_eq!(&m.output.events[0][..2], &[4., 4608.]);
        assert_eq!(&m.output.events[15][..2], &[3., 8193.]);
    });
}

#[test]
fn invalid_optional_controls_leave_the_active_route_and_clock_alone() {
    prepared();
    click(0., -1., true);
    quiet(f64::NAN, false);
    gains(0., 1., 0., false);
    expect(0., -1.);
    assert!(open(0., 0., 9., 0.));
    close(0., 0., 9., 1.);
    put(worker(0., 0., 0., 9.), BLOCK, 0.25);
    for (now, args) in [
        (0., [-1., 0., 0., 1., 1.]),
        (-1., [1., 0., 0., 1., 1.]),
        (0., [1., 0., -1., 1., 1.]),
    ] {
        capture(now, args);
        MIXER.with_borrow(|m| assert!(m.listening.is_none()));
    }
    process(0., 2 * BLOCK);
    MIXER.with_borrow(|m| {
        assert_eq!(m.output.starved[1][0], 4);
        assert!(m.output.left[..BLOCK].iter().all(|&x| x == 0.25));
    });
}

#[test]
fn standalone_expectation_cutovers_never_hide_a_gap_or_count_its_partial_quanta_twice() {
    prepared();
    put(ordinary(0., 0., 0., BLOCK), BLOCK, 0.5);
    put(ordinary(0., 0., 2. * B, BLOCK), BLOCK, 0.5);
    MIXER.with_borrow_mut(|m| m.mask[0] = 0);
    expect(0., pcm::CAPACITY as f64);
    expect(0., 2. * B);
    gains(0., 0., 0.75, true);
    capture(0., [42., 0., 0., 2., 32.]);
    process(0., BLOCK + QUANTUM / 2);
    process(B + 64., BLOCK - QUANTUM / 2);
    MIXER.with_borrow(|m| {
        assert_eq!(m.output.events[0][8], 32.);
        assert_eq!(m.output.starved[0][0], 4);
    });
    process(2. * B, 2 * BLOCK);
    MIXER.with_borrow(|m| {
        assert_eq!(m.output.starved[1][0], 4);
        assert_eq!(m.output.left[0], 0.375);
    });
}

#[test]
fn a_short_repair_clears_the_rest_of_a_revoked_workers_slot() {
    prepared();
    assert!(open(0., 0., 1., 0.));
    put(worker(0., 0., 0., 1.), BLOCK, 0.75);
    close(0., 0., 1., 0.);
    put(ordinary(0., 0., 0., 32), 32, -0.5);
    process(0., BLOCK);
    MIXER.with_borrow(|m| {
        assert_eq!(m.output.left[31], -0.5);
        assert!(m.output.left[32..BLOCK].iter().all(|&x| x == 0.));
    });
}
