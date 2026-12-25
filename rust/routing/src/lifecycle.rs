//! Renderer health and deadline decisions. The caller owns session identity,
//! clocks, mutable job maps, error strings, timers and device callbacks.
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

const WATCHDOG_MS: f64 = 1500.;
const SLOW_SHARE: f64 = 0.75;
const SLOW_MS: f64 = 5000.;
const STALL_MS: f64 = 250.;

/// Offline work runs on its own timeline. A zero limit suspends live checks.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn watchdog_limit(mounting: bool, exporting: bool) -> f64 {
    if exporting {
        0.
    } else if mounting {
        WATCHDOG_MS * 4.
    } else {
        WATCHDOG_MS
    }
}

/// A long task delayed every reply equally. Protect even offline sessions
/// before suspending the live checks. Zero is the unset clock sentinel.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn reply_grace(last_watch: f64, now: f64) -> Option<f64> {
    (last_watch != 0. && now - last_watch > STALL_MS).then_some(now - 100.)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn slow_share() -> f64 {
    SLOW_SHARE
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub enum RequestScope {
    Inactive,
    Sink,
    Local,
}

/// The worker monitors only the currently active stage of its chains.
/// Any independent local request is still subject to the live watchdog.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn request_scope(ready: bool, stopped: bool, outstanding: f64, sink: f64) -> RequestScope {
    if !ready || stopped || outstanding == 0. {
        RequestScope::Inactive
    } else if outstanding > sink {
        RequestScope::Local
    } else {
        RequestScope::Sink
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub enum Silence {
    WithinBudget,
    Starved,
    TimedOut,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn reply_silence(silent_ms: f64, limit: f64, horizon: f64) -> Silence {
    if silent_ms > limit {
        Silence::TimedOut
    } else if silent_ms > horizon {
        Silence::Starved
    } else {
        Silence::WithinBudget
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub enum LoadAction {
    Clear,
    Start,
    Waiting,
    Stop,
}

/// Continuous overload starts with the 33rd completed block at the earliest.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn render_load(average: f64, blocks: f64, block_ms: f64, elapsed: Option<f64>) -> LoadAction {
    if average > block_ms * SLOW_SHARE && blocks > 32. {
        match elapsed {
            None => LoadAction::Start,
            Some(ms) if ms > SLOW_MS => LoadAction::Stop,
            Some(_) => LoadAction::Waiting,
        }
    } else {
        LoadAction::Clear
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub enum ModuleState {
    Missing,
    Stopped,
    Loading,
    Running,
    NotAnswering,
    Idle,
}

/// The host supplies the displayed, rounded age of the last returned block,
/// and the exact clock age only when playback has outstanding requests.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn module_state(
    present: bool,
    stopped: bool,
    ready: bool,
    block_age: Option<f64>,
    clock_age: Option<f64>,
) -> ModuleState {
    if !present {
        ModuleState::Missing
    } else if stopped {
        ModuleState::Stopped
    } else if !ready {
        ModuleState::Loading
    } else if block_age.is_some_and(|age| age < 1000.) {
        ModuleState::Running
    } else if clock_age.is_some_and(|age| age < 1000.) {
        ModuleState::NotAnswering
    } else {
        ModuleState::Idle
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub enum ReplyAction {
    IgnoreTiming = 0,
    Measure = 1,
    Resume = 2,
    ResumeAndMeasure = 3,
}

/// One scalar bitmask per returned block. Recovery and live timing are
/// independent, so an offline reply can restore streaming without a sample.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn reply_action(starved: bool, exporting: bool, ms: f64) -> ReplyAction {
    match (starved, !exporting && ms.is_finite() && ms >= 0.) {
        (false, false) => ReplyAction::IgnoreTiming,
        (false, true) => ReplyAction::Measure,
        (true, false) => ReplyAction::Resume,
        (true, true) => ReplyAction::ResumeAndMeasure,
    }
}

/// An old worker may still report a stage after the processor moved or closed.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn stop_stalled_stage(exporting: bool, restarting: bool, current: bool, stopped: bool) -> bool {
    !exporting && !restarting && current && !stopped
}

/// Completed live blocks exactly one second behind the audible frame survive.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn live_cutoff(audible: f64, sample_rate: f64) -> f64 {
    audible - sample_rate
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn stale_job(start: f64, frames: f64, cutoff: f64) -> bool {
    start + frames < cutoff
}

/// Host expiry leaves a second beyond the worker's own 3 s minimum or
/// per-stage budget plus 1 s. The wall clock stays in the host.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn sink_expiry(now: f64, slow_after_ms: f64) -> f64 {
    now + 4000_f64.max(slow_after_ms + 2000.)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn prune_due(now: f64, last: f64) -> bool {
    now - last >= STALL_MS
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn sink_expired(now: f64, expiry: f64) -> bool {
    now >= expiry
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub enum StageNotice {
    Ignore,
    Confirm,
    Report,
}

/// The initial ping and a late confirmation both need a fresh worker check.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn stage_notice(index: f64, channels: f64, at: Option<f64>, now: f64) -> StageNotice {
    if index < 0. || index >= channels {
        StageNotice::Ignore
    } else if at.is_none_or(|stamp| !stamp.is_finite() || now - stamp > STALL_MS) {
        StageNotice::Confirm
    } else {
        StageNotice::Report
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn recent_restart(now: f64, at: f64) -> bool {
    now - at < 60_000.
}

/// None means a permanent configuration error. Zero marks an exhausted
/// retry budget so the host can report the attempt count.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn restart_delay(reason: &str, recent: u32) -> Option<f64> {
    let permanent = [
        "bad hello",
        "not allowed in this slot",
        "no common encoding",
        "unknown device",
    ];
    if permanent.iter().any(|message| reason.contains(message)) {
        None
    } else if recent >= 2 {
        Some(0.)
    } else {
        Some(400.)
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn retry_current(exporting: bool, current: bool, stopped: bool, installed: bool) -> bool {
    !exporting && current && stopped && installed
}
