use wubl_time::{AdaptiveHorizon, RenderLead, StartupWindow};

const B: f64 = 512.;
const RATE: f64 = 48000.;
const BLOCK_MS: f64 = 1000. * B / RATE;

#[test]
fn clock_uses_exact_frames_and_honors_the_native_restart() {
    let lead = RenderLead::new(B, RATE);
    assert_eq!(lead.frames(40.), 2432.);
    assert_eq!(lead.frames(20.), 1472.);
    assert_eq!(lead.latency_ms(20., 0.015), 46.);
    assert_eq!(RenderLead::new(B, 44100.).frames(25.), 1615.);
    let base = 2_f64.powi(36);
    let late = base + 4. * B;
    assert_eq!(lead.resume(base, late, 40., None), Some(base + 7. * B));
    assert_eq!(lead.resume(base, late, 20., None), Some(base + 6. * B));
    assert_eq!(lead.resume(base, late, 20., Some(late)), Some(late));
    assert_eq!(lead.resume(late, late, 40., Some(base)), None);
    assert_eq!(lead.skipped(base, late), 4.);
    assert_eq!(lead.skipped(late, base), 0.);
    assert_eq!(lead.skipped(base + B / 2., late), 4.);
    assert_eq!(lead.dispatches(base, base - B), 0);
    assert_eq!(lead.dispatches(base, base + B), 1);
    assert_eq!(lead.dispatches(base, base + B + 1.), 2);
    assert_eq!(lead.dispatches(base, base + 80. * B), 64);
}

#[test]
fn meter_deltas_survive_ring_resets_and_device_count_changes() {
    let mut lead = RenderLead::new(B, RATE);
    assert_eq!(lead.starvation(&[4., 3., 1.]), 8.);
    let first = lead.ring_changes();
    assert_eq!(lead.starvation(&[0., 5.]), 2.);
    assert_eq!(lead.ring_changes(), vec![0., 2.]);
    assert_eq!(lead.starvation(&[1., 5., 8.]), 9.);
    assert_eq!(lead.starvation(&[]), 0.);
    assert_eq!(first, vec![4., 3., 1.]);
}

#[test]
fn growth_tracks_audio_frames_but_recovery_tracks_wall_time() {
    let mut lead = RenderLead::new(B, RATE);
    assert_eq!(lead.observe(0., B, 40., true, true), 50.);
    assert_eq!(lead.observe(500., 13. * B - 1., 50., true, true), 50.);
    assert_eq!(lead.observe(501., 13. * B, 50., true, true), 60.);
    // A replacement mixer can report a smaller frame.
    assert_eq!(lead.observe(502., 0., 60., true, true), 70.);
    assert_eq!(lead.observe(10502., 1., 70., false, true), 70.);
    assert_eq!(lead.observe(10503., 1., 70., false, true), 60.);
    assert_eq!(lead.observe(12503., 1., 60., false, true), 60.);
    assert_eq!(lead.observe(12504., 1., 60., false, true), 50.);
    assert_eq!(lead.observe(15000., 1., 45., false, true), 40.);
    assert_eq!(lead.observe(30000., 1., 20., false, true), 20.);
    assert_eq!(lead.observe(31000., 20. * B, 145., true, true), 150.);
}

#[test]
fn native_locks_and_manual_boosts_do_not_trigger_extra_steps() {
    let mut lead = RenderLead::new(B, RATE);
    assert_eq!(lead.observe(10., B, 40., true, false), 40.);
    assert_eq!(lead.observe(20000., B, 70., false, false), 70.);
    lead.boost(21000., B);
    assert_eq!(lead.observe(21100., 2. * B, 80., true, true), 80.);
    lead.defer_decay(30000.);
    assert_eq!(lead.observe(40000., 2. * B, 80., false, true), 80.);
    assert_eq!(lead.observe(40001., 2. * B, 80., false, true), 70.);
    assert!(!RenderLead::allows(40., 30., true, false));
    assert!(!RenderLead::allows(40., 50., false, true));
    assert!(!RenderLead::allows(40., 40., false, true));
    assert!(RenderLead::allows(40., 30., false, true));
    assert!(RenderLead::allows(40., 50., false, false));
}

fn sample(now: f64, horizon: f64) -> [f64; 8] {
    [now, horizon, 2., 0.25, 35., 3., 128., BLOCK_MS]
}

#[test]
fn live_sidechain_suppresses_growth_without_spending_the_cooldown() {
    let mut policy = AdaptiveHorizon::new();
    assert_eq!(policy.update(&[], false, false, false, false, false), None);
    for now in [0., 250., 500.] {
        assert_eq!(
            policy.update(&sample(now, 40.), false, true, true, false, true),
            None
        );
    }
    assert_eq!(policy.retry_after(), f64::NEG_INFINITY);
    for (now, change) in [
        (750., None),
        (999., None),
        (1000., Some(50.)),
        (1250., None),
        (1750., None),
        (2499., None),
        (2500., Some(50.)),
    ] {
        assert_eq!(
            policy.update(&sample(now, 40.), false, false, true, false, true),
            change
        );
    }
    assert_eq!(policy.retry_after(), 32500.);
    let mut low_margin = sample(5000., 20.);
    low_margin[4] = 18.;
    assert_eq!(
        policy.update(&low_margin, false, false, true, false, false),
        None
    );
    low_margin[0] += 250.;
    assert_eq!(
        policy.update(&low_margin, false, false, true, false, false),
        Some(30.)
    );
}

#[test]
fn pressure_and_recovery_boundaries_require_reliable_measurements() {
    let mut policy = AdaptiveHorizon::new();
    for now in [0., 250.] {
        assert_eq!(
            policy.update(&sample(now, 150.), false, false, true, false, true),
            None
        );
    }
    let mut pressure = sample(500., 20.);
    pressure[3] = 0.72;
    assert_eq!(
        policy.update(&pressure, false, false, true, false, false),
        None
    );
    pressure[0] += 250.;
    assert_eq!(
        policy.update(&pressure, false, false, true, false, false),
        Some(30.)
    );

    for (field, value) in [
        (1, 20.),
        (2, 81.),
        (2, BLOCK_MS),
        (3, 0.5),
        (4, 25.),
        (5, 9.),
        (6, 23.),
    ] {
        let mut policy = AdaptiveHorizon::new();
        let mut invalid = sample(0., 40.);
        invalid[field] = value;
        for n in 0..=21 {
            invalid[0] = n as f64 * 250.;
            assert_eq!(
                policy.update(&invalid, false, false, true, false, false),
                None
            );
        }
    }
    let mut policy = AdaptiveHorizon::new();
    for n in 0..=21 {
        let levels = sample(n as f64 * 250., 30.);
        let next = policy.update(&levels, false, false, n > 0, false, false);
        assert_eq!(next, (n == 21).then_some(20.));
    }
}

#[test]
fn stale_observations_and_misses_interrupt_recovery() {
    let mut policy = AdaptiveHorizon::new();
    for now in (0..5000).step_by(250) {
        assert_eq!(
            policy.update(&sample(now as f64, 40.), false, false, true, false, false),
            None
        );
    }
    assert_eq!(
        policy.update(&sample(5600., 40.), false, false, true, false, false),
        None
    );
    assert_eq!(
        policy.update(&sample(5800., 40.), true, false, true, false, false),
        None
    );
    assert_eq!(
        policy.update(&sample(6000., 40.), false, false, true, true, false),
        None
    );
    policy.reset();
    assert_eq!(policy.retry_after(), 36000.);
    for now in (35750..=41000).step_by(250) {
        let change = policy.update(&sample(now as f64, 40.), false, false, true, false, false);
        assert_eq!(change, (now == 41000).then_some(30.));
    }
}

#[test]
fn startup_limits_apply_only_to_the_opening_wave() {
    let mut window = StartupWindow::new(B);
    assert!(!window.active());
    window.start(5. * B, true, 10.);
    assert_eq!(window.limit(5. * B, 0., 8. * B, 10., 0.), 6. * B);
    assert!(!window.has_room(6. * B, 1.));
    assert!(window.has_room(7. * B, 1.));
    assert_eq!(window.limit(6. * B, 0., 8. * B, 259.9, 1.), 6. * B);
    assert!(!window.expired(259.9));
    assert!(window.expired(260.));
    assert_eq!(window.limit(6. * B, 0., 8. * B, 260., 1.), 8. * B);
    assert!(!window.active());

    window.start(0., false, 300.);
    assert_eq!(window.limit(0., 0., 4. * B, 300., 2.), 2. * B);
    assert_eq!(window.limit(2. * B, B, 10. * B, 301., 2.), 7. * B);
    assert_eq!(window.limit(7. * B, 2. * B, 8. * B, 302., 0.), 8. * B);
    assert!(window.active());
    assert_eq!(window.limit(12. * B, 9. * B, 15. * B, 303., 2.), 15. * B);
    assert!(!window.active());
    for (first, clock) in [(B, 0.), (0., B)] {
        window.start(first, false, 350.);
        assert_eq!(window.limit(0., clock, 4. * B, 350., 2.), 4. * B);
        assert!(!window.active());
    }
}
