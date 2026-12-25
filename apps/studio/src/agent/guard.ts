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
import { allChains, authorizeEdit, contextOf, EditDecision, EditField, mixDevice, type Clip, type DeviceRef, type Project } from '@wubl/engine';
import { sameProjectData as same } from './project-equality.ts';

export type AgentMode = 'suggest' | 'assist' | 'collaborate' | 'autopilot';
export const AGENT_MODES: readonly AgentMode[] = ['suggest', 'assist', 'collaborate', 'autopilot'];

export interface GuardRules {
  readonly mode: AgentMode;
  /** Track ids the agent may change in assist mode. */
  readonly scope: readonly string[];
}

function devices(p: Project): Map<string, { ref: DeviceRef; chain: number }> {
  const out = new Map<string, { ref: DeviceRef; chain: number }>();
  for (const c of allChains(p)) for (const d of [c.instrument, ...c.effects]) if (d) out.set(d.id, { ref: d, chain: c.chain });
  return out;
}

function clips(p: Project): Map<string, Clip[]> {
  const out = new Map<string, Clip[]>();
  // A musician locks the clip ID. Several launcher slots can share it.
  for (const t of p.tracks) for (const clip of t.slots) {
    if (!clip) continue;
    const uses = out.get(clip.id);
    if (uses) uses.push(clip);
    else out.set(clip.id, [clip]);
  }
  return out;
}

const lanesOf = (p: Project, device: string) => (p.arrangement?.automation ?? []).filter((l) => l.device === device);

/** Assist mode: everything outside the picked tracks stays as it was (notes in the context may be added). */
function outsideScope(prev: Project, next: Project, scope: ReadonlySet<string>): boolean {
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
  return !same(outside(prev), outside(next));
}

/** These readers expose changes, leaving the choice and order of checks to the engine. */
function projectField(field: EditField, a: Project, b: Project, scope: readonly string[]): boolean | undefined {
  switch (field) {
    case EditField.Locks: return !same(contextOf(a).locks ?? [], contextOf(b).locks ?? []);
    case EditField.Bpm: return a.bpm !== b.bpm;
    case EditField.Swing: return a.swing !== b.swing;
    case EditField.TempoMap: return !same(a.arrangement?.tempo, b.arrangement?.tempo);
    case EditField.Lanes: return !same(a.arrangement?.lanes, b.arrangement?.lanes);
    case EditField.Markers: return !same(a.arrangement?.markers, b.arrangement?.markers);
    case EditField.Meter: return !same(a.arrangement?.meter, b.arrangement?.meter);
    case EditField.Sections: return !same(contextOf(a).sections, contextOf(b).sections);
    case EditField.Brief: return !same(contextOf(a).brief, contextOf(b).brief);
    case EditField.Name: return a.name !== b.name;
    case EditField.Metadata: return !same(a.meta, b.meta);
    case EditField.OutsideScope: return outsideScope(a, b, new Set(scope));
  }
}

interface Subject {
  title: string;
  type: 'track' | 'clip' | 'device';
  parameter?: string;
  changes: Partial<Record<EditField, () => boolean>>;
}

function trackSubject(prev: Project, next: Project, i: number): Subject {
  const track = prev.tracks[i]!;
  const j = next.tracks.findIndex(t => t.id === track.id);
  return {
    title: `track "${track.name}"`,
    type: 'track',
    changes: {
      [EditField.Value]: () => j < 0 || !same(track, next.tracks[j]),
      [EditField.Lane]: () => !same(prev.arrangement?.lanes[i], next.arrangement?.lanes[j]),
      [EditField.Automation]: () => {
        if (prev.arrangement?.automation === next.arrangement?.automation) return false;
        const ids = [track.instrument?.id, ...track.effects.map(e => e.id), mixDevice(track.id)];
        return ids.some(id => !!id && !same(lanesOf(prev, id), lanesOf(next, id)));
      },
    },
  };
}

function subjects(prev: Project, next: Project) {
  const dPrev = devices(prev), dNext = devices(next);
  const cPrev = clips(prev), cNext = clips(next);
  return (key: string): Subject | undefined => {
    const i = prev.tracks.findIndex(t => t.id === key);
    if (i !== -1) return trackSubject(prev, next, i);
    const uses = cPrev.get(key);
    if (uses) {
      return {
        title: `clip "${uses.at(-1)!.name}"`,
        type: 'clip',
        changes: { [EditField.Value]: () => !same(uses, cNext.get(key)) },
      };
    }
    const [dev, param] = key.split(':') as [string, string | undefined];
    const d = dPrev.get(dev);
    if (!d) return;
    const n = dNext.get(dev);
    const lanes = (p: Project) => lanesOf(p, dev).filter(l => l.param === param);
    return {
      title: param ? `parameter ${param} of ${d.ref.kind}` : `module ${d.ref.kind}`,
      type: 'device',
      parameter: param,
      changes: {
        [EditField.Value]: () => !n || !same(d.ref, n.ref),
        [EditField.Mount]: () => d.chain !== n?.chain,
        [EditField.Automation]: () => !same(lanesOf(prev, dev), lanesOf(next, dev)),
        [EditField.Parameter]: () => !n || d.ref.params[param!] !== n.ref.params[param!],
        [EditField.ParameterAutomation]: () => !same(lanes(prev), lanes(next)),
      },
    };
  };
}

function memberField(subject: Subject | undefined, field: EditField): boolean {
  switch (field) {
    case EditField.IsTrack: return subject?.type === 'track';
    case EditField.IsClip: return subject?.type === 'clip';
    case EditField.IsDevice: return subject?.type === 'device';
    case EditField.IsParameter: return !!subject?.parameter;
  }
  const compare = subject?.changes[field];
  if (!compare) throw new Error(`Missing comparison for edit field ${field}`);
  return compare();
}

/** Why `next` may not follow `prev` for an agent under `rules`, or null when it may. */
export function guardViolation(prev: Project, next: Project, rules: GuardRules): string | null {
  const locks = contextOf(prev).locks ?? [];
  let lookup: ReturnType<typeof subjects> | undefined;
  let item: Subject | undefined;
  let focused = -1, index = -1;
  const inspect = (field: EditField, at: number) => {
    index = at;
    const compared = projectField(field, prev, next, rules.scope);
    if (compared !== undefined) return compared;
    if (focused !== at) {
      lookup ??= subjects(prev, next);
      item = lookup(locks[at]!);
      focused = at;
    }
    return memberField(item, field);
  };
  const decision = authorizeEdit(rules.mode, prev !== next, locks, !!rules.scope.length, inspect);
  switch (decision) {
    case EditDecision.Allow: return null;
    case EditDecision.Suggest: return 'the musician has the agent in SUGGEST mode: analyse and recommend, but change nothing (they can switch the mode in the AGENT panel)';
    case EditDecision.Locks: return 'locks are the musician\'s: an agent cannot add or remove them';
    case EditDecision.Locked: {
      const field = locks[index] === 'info' ? 'project info' : locks[index];
      return `${focused === index ? item!.title : 'the ' + field} is locked`;
    }
    case EditDecision.NoScope: return 'the agent is in ASSIST mode with no tracks picked: the musician picks the tracks it may change in the AGENT panel';
    case EditDecision.OutsideScope: {
      const names = prev.tracks.filter(t => rules.scope.includes(t.id)).map(t => t.name).join(', ');
      return `the agent is in ASSIST mode and may change only ${names || 'the picked tracks'}: that edit reaches outside them`;
    }
  }
}
