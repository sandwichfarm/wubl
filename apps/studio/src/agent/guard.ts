/**
 * What an agent may change. The musician picks a mode and locks things; every edit an agent's tool makes is
 * checked here before it lands (Store.edit), and a tool call that breaks a rule is undone as a whole.
 *
 *   suggest      read, listen and analyse; change nothing
 *   assist       change only the tracks the musician picked (their clips, modules, mix and timeline lanes)
 *   collaborate  change anything that is not locked, but every change is a PROPOSAL (agent/proposals.ts): it plays at
 *                once and the musician accepts or rejects each one; once MAX_PENDING wait, the agent must stop and ask
 *   autopilot    change anything that is not locked, directly (no proposals, plain undo), and keep going: a longer
 *                step budget, and a turn that changed the song without listening back is sent back once to
 *                render_preview and refine (agent/claude.ts)
 *
 * Locks hold in every mode.
 */
import { allChains, contextOf, mixDevice, type DeviceRef, type Project } from '@wubl/engine';

export type AgentMode = 'suggest' | 'assist' | 'collaborate' | 'autopilot';
export const AGENT_MODES: readonly AgentMode[] = ['suggest', 'assist', 'collaborate', 'autopilot'];

export interface GuardRules {
  readonly mode: AgentMode;
  /** Track ids the agent may change in assist mode. */
  readonly scope: readonly string[];
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function devices(p: Project): Map<string, { ref: DeviceRef; chain: number }> {
  const out = new Map<string, { ref: DeviceRef; chain: number }>();
  for (const c of allChains(p)) for (const d of [c.instrument, ...c.effects]) if (d) out.set(d.id, { ref: d, chain: c.chain });
  return out;
}

function clips(p: Project): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const t of p.tracks) for (const c of t.slots) if (c) out.set(c.id, c);
  return out;
}

const lanesOf = (p: Project, device: string) => (p.arrangement?.automation ?? []).filter((l) => l.device === device);

/** Why `next` may not follow `prev` for an agent under `rules`, or null when it may. */
export function guardViolation(prev: Project, next: Project, rules: GuardRules): string | null {
  if (prev === next) return null;
  if (rules.mode === 'suggest') return 'the musician has the agent in SUGGEST mode: analyse and recommend, but change nothing (they can switch the mode in the AGENT panel)';
  const locks = contextOf(prev).locks ?? [];
  if (!same(locks, contextOf(next).locks ?? [])) return 'locks are the musician\'s: an agent cannot add or remove them';
  if (locks.length) {
    const why = lockViolation(prev, next, locks);
    if (why) return why;
  }
  if (rules.mode === 'assist') return scopeViolation(prev, next, new Set(rules.scope));
  return null;
}

function lockViolation(prev: Project, next: Project, locks: readonly string[]): string | null {
  const dPrev = devices(prev), dNext = devices(next);
  const cPrev = clips(prev), cNext = clips(next);
  for (const lock of locks) {
    if (lock === 'tempo') {
      if (prev.bpm !== next.bpm || !same(prev.arrangement?.tempo, next.arrangement?.tempo) || prev.swing !== next.swing) return 'the tempo is locked';
      continue;
    }
    if (lock === 'arrangement') {
      const strip = (p: Project) => ({ lanes: p.arrangement?.lanes, markers: p.arrangement?.markers, meter: p.arrangement?.meter, sections: contextOf(p).sections });
      if (!same(strip(prev), strip(next))) return 'the arrangement is locked';
      continue;
    }
    if (lock === 'brief') {
      if (!same(contextOf(prev).brief, contextOf(next).brief)) return 'the brief is locked';
      continue;
    }
    if (lock === 'info') {
      if (prev.name !== next.name || !same(prev.meta, next.meta)) return 'the project info is locked';
      continue;
    }
    const track = prev.tracks.find((t) => t.id === lock);
    if (track) {
      const now = next.tracks.find((t) => t.id === lock);
      const i = prev.tracks.indexOf(track);
      const j = now ? next.tracks.indexOf(now) : -1;
      const ids = [track.instrument?.id, ...track.effects.map((e) => e.id), mixDevice(track.id)].filter((x): x is string => !!x);
      if (!now || !same(track, now) || !same(prev.arrangement?.lanes[i], next.arrangement?.lanes[j]) || ids.some((id) => !same(lanesOf(prev, id), lanesOf(next, id)))) {
        return `track "${track.name}" is locked`;
      }
      continue;
    }
    if (cPrev.has(lock)) {
      const c = cPrev.get(lock) as { name: string };
      if (!same(c, cNext.get(lock))) return `clip "${c.name}" is locked`;
      continue;
    }
    const [dev, param] = lock.split(':') as [string, string | undefined];
    const d = dPrev.get(dev);
    if (d) {
      const n = dNext.get(dev);
      if (param) {
        if (!n || d.ref.params[param] !== n.ref.params[param] || !same(lanesOf(prev, dev).filter((l) => l.param === param), lanesOf(next, dev).filter((l) => l.param === param))) {
          return `parameter ${param} of ${d.ref.kind} is locked`;
        }
      } else if (!n || !same(d.ref, n.ref) || d.chain !== n.chain || !same(lanesOf(prev, dev), lanesOf(next, dev))) {
        return `module ${d.ref.kind} is locked`;
      }
    }
  }
  return null;
}

/** Assist mode: everything outside the picked tracks stays as it was (notes in the context may be added). */
function scopeViolation(prev: Project, next: Project, scope: ReadonlySet<string>): string | null {
  if (!scope.size) return 'the agent is in ASSIST mode with no tracks picked: the musician picks the tracks it may change in the AGENT panel';
  const outside = (p: Project) => {
    const keep = p.tracks.map((t, i) => ({ t, i })).filter(({ t }) => scope.has(t.id));
    const ids = new Set(keep.flatMap(({ t }) => [t.instrument?.id, ...t.effects.map((e) => e.id), mixDevice(t.id)]).filter(Boolean));
    const { context, arrangement, tracks, ...rest } = p;
    return {
      ...rest,
      tracks: tracks.map((t) => (scope.has(t.id) ? t.id : t)),
      arrangement: arrangement && {
        ...arrangement,
        lanes: arrangement.lanes.map((l, i) => (keep.some((k) => k.i === i) ? null : l)),
        automation: arrangement.automation?.filter((l) => !ids.has(l.device)) ?? [], // no lanes and an empty list are the same
      },
      context: context && { ...context, notes: undefined },
    };
  };
  if (same(outside(prev), outside(next))) return null;
  const names = prev.tracks.filter((t) => scope.has(t.id)).map((t) => t.name).join(', ');
  return `the agent is in ASSIST mode and may change only ${names || 'the picked tracks'}: that edit reaches outside them`;
}
