/**
 * What sets AUTOPILOT apart from COLLABORATE in the agent's loop (agent/guard.ts has the full list of modes).
 * COLLABORATE: every change is a proposal the musician accepts or rejects (agent/proposals.ts, Store.recordProposal),
 * and the agent stops and asks once MAX_PENDING wait. AUTOPILOT: changes apply directly, the turn may run longer, and
 * a turn that changed the song without listening back is sent back once to listen and refine.
 */
import type { AgentMode } from './guard.ts';

const MAX_STEPS = 40;
/** AUTOPILOT works through compose → listen → refine without stopping, so it gets a longer leash. */
const AUTOPILOT_STEPS = 100;
export const stepBudget = (mode: AgentMode): number => (mode === 'autopilot' ? AUTOPILOT_STEPS : MAX_STEPS);

/** Tools that change the project without being heard back. */
const LISTEN = new Set(['listen_live', 'render_preview', 'compare_audio', 'objective']);

/**
 * In AUTOPILOT, when the agent ends a turn having changed the project after its last listen (render_preview,
 * compare_audio, objective), what to send it so it listens and refines once before stopping; otherwise null.
 */
export function autopilotNudge(mode: AgentMode, history: readonly { role: string; calls?: readonly { name: string }[]; results?: readonly { error?: boolean }[] }[], reads: ReadonlySet<string>): string | null {
  if (mode !== 'autopilot') return null;
  let changed = false;
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i]!;
    if (h.role === 'user') break;
    if (h.role !== 'assistant' || !h.calls) continue;
    const next = history[i + 1];
    for (let j = h.calls.length - 1; j >= 0; j--) {
      const name = h.calls[j]!.name;
      if (LISTEN.has(name) && !next?.results?.[j]?.error) return changed ? NUDGE : null;
      if (!reads.has(name) && !next?.results?.[j]?.error) changed = true;
    }
  }
  return changed ? NUDGE : null;
}
const NUDGE = '[AUTOPILOT: you changed the song since you last listened. Listen live with an audio-capable connection or call render_preview on what you changed. Refine what you heard or measured, then finish with a short summary. Don\'t ask; the musician will step in if needed.]';
