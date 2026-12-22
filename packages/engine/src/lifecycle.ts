// Host and Studio share the routing kernel. Neither adapter transfers live
// sessions, promise callbacks or job maps across the Wasm boundary.
export {
  LoadAction, ModuleState, ReplyAction, RequestScope, Silence, StageNotice,
  live_cutoff as liveCutoff, module_state as moduleState, prune_due as pruneDue,
  recent_restart as recentRestart, render_load as renderLoad, reply_action as replyAction,
  reply_grace as replyGrace, reply_silence as replySilence, request_scope as requestScope,
  restart_delay as restartDelay, retry_current as retryCurrent,
  sink_expired as sinkExpired, sink_expiry as sinkExpiry, slow_share as slowShare,
  stage_notice as stageNotice, stale_job as staleJob, stop_stalled_stage as stopStalledStage,
  watchdog_limit as watchdogLimit,
} from './generated/routing.js';
