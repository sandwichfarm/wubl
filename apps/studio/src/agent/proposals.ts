/**
 * Proposals: in COLLABORATE mode each change an agent's tool call makes lands so it can be heard, but stays a
 * proposal until the musician accepts or rejects it. Rejecting one takes out just that change, even when later
 * changes followed it, as long as no later change built on the same spot (then the later one is rejected first).
 *
 * Reverting is a three-way merge over the project JSON: where `current` still holds what the change wrote, put back
 * what was there before. Lists of objects with ids (tracks, clips, modules, lanes of automation) are matched by id,
 * so a change to one track survives a later change to another; any other value is replaced whole.
 */
import { mixDevice, type Project } from '@wubl/engine';

export type ProposalStatus = 'pending' | 'accepted' | 'rejected';

export interface Proposal {
  readonly id: number;
  /** The tool the agent called and what it was asked, for the list. */
  readonly tool: string;
  readonly input: unknown;
  /** The undo step's label: what the change is, in a few words. */
  readonly label: string;
  readonly before: Project;
  readonly after: Project;
  /** Track ids whose clips, modules, mix, timeline lane or automation the change touched. */
  readonly tracks: readonly string[];
  /** Top-level parts of the project it touched beyond tracks ("tempo", "arrangement", "returns"…). */
  readonly parts: readonly string[];
  status: ProposalStatus;
  /** Set when the agent has been told how the musician decided. */
  told?: boolean;
}

/** In COLLABORATE mode the agent stops and asks once this many changes wait for the musician. */
export const MAX_PENDING = 12;

export class Conflict extends Error {}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const idList = (v: unknown): v is { id: string }[] =>
  Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string') && new Set(v.map((x) => (x as { id: string }).id)).size === v.length;

/** `current` with the change `before` → `after` taken out. Throws Conflict when something later changed the same value. */
export function revert<T>(current: T, before: T, after: T, path = ''): T {
  if (same(before, after)) return current;
  if (same(current, after)) return before;
  if (isObj(current) && isObj(before) && isObj(after)) {
    const out: Record<string, unknown> = { ...current };
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const v = revert(current[k], before[k], after[k], `${path}.${k}`);
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out as T;
  }
  if (idList(current) && idList(before) && idList(after) && (current.length || after.length)) {
    const b = new Map(before.map((x) => [x.id, x])), a = new Map(after.map((x) => [x.id, x]));
    const out: unknown[] = [];
    for (const item of current) {
      const was = b.get(item.id), now = a.get(item.id);
      if (now && !was) {
        if (!same(item, now)) throw new Conflict(`${path}[${item.id}] was added by this change and changed after it`);
        continue; // added by the change: take it out
      }
      out.push(now && was ? revert(item, was, now, `${path}[${item.id}]`) : item);
    }
    // Put back what the change removed, where it was.
    before.forEach((x, i) => {
      if (!a.has(x.id) && !current.some((c) => c.id === x.id)) out.splice(Math.min(i, out.length), 0, x);
    });
    // The order the change made is undone when nothing else moved since.
    const order = (xs: readonly { id: string }[]) => xs.map((x) => x.id).filter((id) => b.has(id) && a.has(id));
    if (!same(order(before), order(after)) && same(order(current), order(after))) {
      const rank = new Map(before.map((x, i) => [x.id, i]));
      const fixed = out.filter((x) => rank.has((x as { id: string }).id)).sort((x, y) => rank.get((x as { id: string }).id)! - rank.get((y as { id: string }).id)!);
      let j = 0;
      return out.map((x) => (rank.has((x as { id: string }).id) ? fixed[j++] : x)) as T;
    }
    return out as T;
  }
  throw new Conflict(`${path || 'the project'} changed again after this change`);
}

/** Take `p` out of `current`, or say why it can't be taken out on its own. */
export function tryRevert(current: Project, p: Pick<Proposal, 'before' | 'after'>): { project: Project } | { conflict: string } {
  try {
    return { project: revert(current, p.before, p.after) };
  } catch (e) {
    if (e instanceof Conflict) return { conflict: e.message };
    throw e;
  }
}

/** Which tracks and which other parts of the project a change touched. */
export function touched(before: Project, after: Project): { tracks: string[]; parts: string[] } {
  const tracks = new Set<string>();
  const byId = (p: Project) => new Map(p.tracks.map((t, i) => [t.id, { t, i }]));
  const b = byId(before), a = byId(after);
  for (const id of new Set([...b.keys(), ...a.keys()])) {
    const x = b.get(id), y = a.get(id);
    if (!x || !y || !same(x.t, y.t) || !same(before.arrangement?.lanes[x.i], after.arrangement?.lanes[y.i])) { tracks.add(id); continue; }
    const devs = [x.t.instrument?.id, ...x.t.effects.map((e) => e.id), mixDevice(id)].filter(Boolean);
    const lanes = (p: Project) => (p.arrangement?.automation ?? []).filter((l) => devs.includes(l.device));
    if (!same(lanes(before), lanes(after))) tracks.add(id);
  }
  const parts: string[] = [];
  const rest = (p: Project) => {
    const { tracks: _t, arrangement, ...r } = p;
    return { ...r, arrangement: arrangement && { ...arrangement, lanes: undefined, automation: undefined } };
  };
  const rb = rest(before) as Record<string, unknown>, ra = rest(after) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(rb), ...Object.keys(ra)])) {
    if (k === 'arrangement' && isObj(rb[k]) && isObj(ra[k])) {
      for (const j of new Set([...Object.keys(rb[k] as object), ...Object.keys(ra[k] as object)])) {
        if (!same((rb[k] as Record<string, unknown>)[j], (ra[k] as Record<string, unknown>)[j])) parts.push(j);
      }
    } else if (!same(rb[k], ra[k])) parts.push(k === 'bpm' ? 'tempo' : k);
  }
  return { tracks: [...tracks], parts };
}

/** One line for the agent about how the musician decided on proposals it hasn't been told about yet. */
export function decisionsNote(list: readonly Proposal[]): string | null {
  const fresh = list.filter((p) => p.status !== 'pending' && !p.told);
  if (!fresh.length) return null;
  const say = (s: ProposalStatus) => fresh.filter((p) => p.status === s).map((p) => `#${p.id} ${p.label}`);
  const acc = say('accepted'), rej = say('rejected');
  const pending = list.filter((p) => p.status === 'pending').length;
  return `[The musician reviewed your proposals: ${[acc.length ? `accepted ${acc.join('; ')}` : '', rej.length ? `rejected (taken back out) ${rej.join('; ')}` : ''].filter(Boolean).join('. ')}${pending ? `. ${pending} still pending` : ''}. Don't redo rejected changes unless asked.]`;
}

/** The agent's view of the proposals (the `proposals` tool). */
export function proposalView(list: readonly Proposal[], names: ReadonlyMap<string, string>): unknown {
  return {
    pending: list.filter((p) => p.status === 'pending').length,
    max_pending: MAX_PENDING,
    proposals: list.slice(-40).map((p) => ({
      id: p.id, status: p.status, change: p.label, tool: p.tool,
      ...(p.tracks.length ? { tracks: p.tracks.map((t) => names.get(t) ?? t) } : {}),
      ...(p.parts.length ? { parts: p.parts } : {}),
    })),
  };
}
