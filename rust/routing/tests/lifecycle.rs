use wubl_routing::lifecycle::*;

#[test]
fn own_stalls_and_export_are_independent() {
    assert_eq!(watchdog_limit(false, false), 1500.);
    assert_eq!(watchdog_limit(true, false), 6000.);
    assert_eq!(watchdog_limit(true, true), 0.);
    assert_eq!(watchdog_limit(false, true), 0.);
    assert_eq!(reply_grace(0., 10_000.), None);
    assert_eq!(reply_grace(1., 251.), None);
    assert_eq!(reply_grace(1., 251.5), Some(151.5));
    assert_eq!(reply_grace(1., 0.), None);
}

#[test]
fn independent_requests_and_sink_only_stages() {
    assert_eq!(request_scope(false, false, 1., 0.), RequestScope::Inactive);
    assert_eq!(request_scope(true, true, 1., 0.), RequestScope::Inactive);
    assert_eq!(request_scope(true, false, 0., 0.), RequestScope::Inactive);
    assert_eq!(request_scope(true, false, 2., 2.), RequestScope::Sink);
    assert_eq!(request_scope(true, false, 2., 1.), RequestScope::Local);
    assert_eq!(reply_silence(40., 1500., 40.), Silence::WithinBudget);
    assert_eq!(reply_silence(40.5, 1500., 40.), Silence::Starved);
    assert_eq!(reply_silence(1500., 1500., 40.), Silence::Starved);
    assert_eq!(reply_silence(1500.5, 1500., 40.), Silence::TimedOut);
    assert_eq!(reply_silence(6000., 6000., 40.), Silence::Starved);
    assert_eq!(reply_silence(6000.5, 6000., 40.), Silence::TimedOut);
}

#[test]
fn sustained_overload_requires_both_warmup_and_a_full_interval() {
    let block = 512. / 48000. * 1000.;
    let budget = block * slow_share();
    assert_eq!(budget, 8.);
    assert_eq!(render_load(9., 32., block, None), LoadAction::Clear);
    assert_eq!(
        render_load(budget, 33., block, Some(5001.)),
        LoadAction::Clear
    );
    assert_eq!(render_load(9., 33., block, None), LoadAction::Start);
    assert_eq!(
        render_load(9., 33., block, Some(5000.)),
        LoadAction::Waiting
    );
    assert_eq!(render_load(9., 33., block, Some(5000.25)), LoadAction::Stop);
    assert_eq!(
        render_load(f64::NAN, 33., block, Some(5001.)),
        LoadAction::Clear
    );
}

#[test]
fn module_health_prioritizes_identity_then_readiness_then_block_age() {
    assert_eq!(
        module_state(false, true, true, None, None),
        ModuleState::Missing
    );
    assert_eq!(
        module_state(true, true, true, Some(1.), None),
        ModuleState::Stopped
    );
    assert_eq!(
        module_state(true, false, false, Some(1.), None),
        ModuleState::Loading
    );
    assert_eq!(
        module_state(true, false, true, Some(999.), None),
        ModuleState::Running
    );
    assert_eq!(
        module_state(true, false, true, Some(1000.), Some(999.99)),
        ModuleState::NotAnswering
    );
    assert_eq!(
        module_state(true, false, true, None, Some(1000.)),
        ModuleState::Idle
    );
    assert_eq!(
        module_state(true, false, true, None, None),
        ModuleState::Idle
    );
}

#[test]
fn valid_replies_resume_streaming_even_without_live_timing() {
    assert_eq!(reply_action(true, false, 0.), ReplyAction::ResumeAndMeasure);
    assert_eq!(reply_action(true, true, 1.), ReplyAction::Resume);
    assert_eq!(reply_action(false, false, 1.), ReplyAction::Measure);
    for value in [f64::NAN, f64::INFINITY, -1.] {
        assert_eq!(reply_action(false, false, value), ReplyAction::IgnoreTiming);
    }
    assert!(stop_stalled_stage(false, false, true, false));
    assert!(!stop_stalled_stage(true, false, true, false));
    assert!(!stop_stalled_stage(false, true, true, false));
    assert!(!stop_stalled_stage(false, false, false, false));
    assert!(!stop_stalled_stage(false, false, true, true));
}

#[test]
fn live_jobs_use_end_frames_and_wide_positions() {
    let start = 9_000_000_000.;
    let limit = live_cutoff(start + 48_512., 48_000.);
    assert_eq!(limit, start + 512.);
    assert!(!stale_job(start, 512., limit));
    assert!(stale_job(start - 1., 512., limit));
    assert!(!stale_job(start, 512., live_cutoff(0., 48_000.)));
}

#[test]
fn host_confirmation_and_expiration_have_opposite_inclusive_edges() {
    assert_eq!(sink_expiry(100., 0.), 4100.);
    assert_eq!(sink_expiry(100., 1500.), 4100.);
    assert_eq!(sink_expiry(100., 6000.), 8100.);
    assert!(!prune_due(300., 51.));
    assert!(prune_due(300., 50.));
    assert!(!sink_expired(4099., 4100.));
    assert!(sink_expired(4100., 4100.));
    assert_eq!(stage_notice(-1., 1., None, 1000.), StageNotice::Ignore);
    assert_eq!(stage_notice(1., 1., None, 1000.), StageNotice::Ignore);
    for at in [None, Some(f64::NAN), Some(749.99)] {
        assert_eq!(stage_notice(0., 1., at, 1000.), StageNotice::Confirm);
    }
    assert_eq!(stage_notice(0., 1., Some(750.), 1000.), StageNotice::Report);
    assert_eq!(
        stage_notice(0., 1., Some(1001.), 1000.),
        StageNotice::Report
    );
}

#[test]
fn retries_have_a_rolling_minute_budget_and_require_the_same_stopped_device() {
    assert!(!recent_restart(60_000., 0.));
    assert!(recent_restart(60_000., 0.01));
    for why in [
        "bad hello",
        "not allowed in this slot",
        "no common encoding",
        "unknown device",
    ] {
        assert_eq!(restart_delay(&format!("module: {why}!"), 2), None);
    }
    assert_eq!(restart_delay("no audio", 0), Some(400.));
    assert_eq!(restart_delay("no audio", 1), Some(400.));
    assert_eq!(restart_delay("no audio", 2), Some(0.));
    assert!(retry_current(false, true, true, true));
    assert!(!retry_current(true, true, true, true));
    assert!(!retry_current(false, false, true, true));
    assert!(!retry_current(false, true, false, true));
    assert!(!retry_current(false, true, true, false));
}
