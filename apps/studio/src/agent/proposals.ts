/**
 * Proposals: in COLLABORATE mode each change an agent's tool call makes lands so it can be heard, but stays a
 * proposal until the musician accepts or rejects it. Rejecting one takes out just that change, even when later
 * changes followed it, as long as no later change built on the same spot (then the later one is rejected first).
 *
 * Reverting is a three-way merge over the project JSON: where `current` still holds what the change wrote, put back
 * what was there before. Tracks, modules and timeline regions are matched by id, piano notes by tick and pitch,
 * and fixed rows (such as clip slots) by position. Failed calls keep later edits even at a conflicting path.
 */
import { emptyArrangement, mixDevice, PROJECT_FORMAT, regionEnd, type Note, type Project, type Region } from '@wubl/engine';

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
type Member = { id: string };
const idList = (v: readonly unknown[]): v is Member[] =>
  v.every((x): x is Member => isObj(x) && typeof x.id === 'string') && new Set(v.map((x) => x.id)).size === v.length;

interface Place { path: string; conflicts?: Set<string> }
const at = (p: Place, key: string): Place => ({ ...p, path: p.path + key });

/** A proposal must be safe to reject in full. A failed call can take back the other fields independently. */
function keep<T>(value: T, { path, conflicts }: Place): T {
  const name = path || 'the project';
  if (!conflicts) throw new Conflict(`${name} changed again after this change`);
  conflicts.add(name);
  return value;
}

function fields(current: Record<string, unknown>, before: Record<string, unknown>, after: Record<string, unknown>, p: Place) {
  // A replaced instrument or clip has its own identity. Do not copy fields from its predecessor into it.
  if (typeof after.id === 'string' && (before.id !== after.id || after.id !== current.id)) return keep(current, p);
  const out = { ...current };
  let changed = false;
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const v = merge(current[k], before[k], after[k], at(p, `.${k}`));
    if (v === current[k]) continue;
    changed = true;
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return changed ? out : current;
}

function members<T extends Member>(current: T[], before: T[], after: T[], p: Place): T[] {
  const b = new Map(before.map((x) => [x.id, x])), a = new Map(after.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const item of current) {
    const was = b.get(item.id), now = a.get(item.id);
    const child = at(p, `[${item.id}]`);
    if (now && !was) {
      // Removing an added track would also remove anything the musician wrote on it.
      if (!same(item, now)) out.push(keep(item, child));
    } else {
      out.push(now && was ? merge(item, was, now, child) : item);
    }
  }
  before.forEach((x, i) => {
    if (!a.has(x.id) && !current.some((c) => c.id === x.id)) out.splice(Math.min(i, out.length), 0, x);
  });
  // Only restore the order of the surviving items if nobody subsequently moved them.
  const order = (xs: Member[]) => xs.map((x) => x.id).filter((id) => b.has(id) && a.has(id));
  if (!same(order(before), order(after)) && same(order(current), order(after))) {
    const rank = new Map(before.map((x, i) => [x.id, i]));
    const fixed = out.filter((x) => rank.has(x.id)).sort((x, y) => rank.get(x.id)! - rank.get(y.id)!);
    let j = 0;
    return out.map((x) => (rank.has(x.id) ? fixed[j++]! : x));
  }
  return out.length === current.length && out.every((x, i) => x === current[i]) ? current : out;
}

const noteList = (xs: unknown[]): xs is Note[] =>
  xs.every(x => isObj(x) && typeof x.tick === 'number' && typeof x.pitch === 'number');

function notes(current: Note[], before: Note[], after: Note[], p: Place): Note[] {
  // Same key as the piano roll. Ambiguous duplicate notes stay together.
  const key = (xs: Note[]) => xs.map(note => ({ id: `${note.tick}:${note.pitch}`, note }));
  const c = key(current), b = key(before), a = key(after);
  if (!idList(c) || !idList(b) || !idList(a)) return keep(current, p);
  const out = members(c, b, a, p);
  if (out === c) return current;
  return out.map(x => x.note).sort((x, y) => x.tick - y.tick || x.pitch - y.pitch);
}

function laneOrder(current: Member[], out: Member[], p: Place) {
  if (out === current || !/\.(lane|lanes\[\d+\])$/.test(p.path)) return out;
  if (!out.every((x): x is Region => 'startTick' in x && 'lengthTicks' in x)) return out;
  // A later region can occupy the space the old one used. Never reinsert it on top of the musician's work.
  const sorted = out.toSorted((x, y) => x.startTick - y.startTick);
  const overlap = sorted.some((r, i) => i > 0 && regionEnd(sorted[i - 1]!) > r.startTick);
  return overlap ? keep(current, p) : sorted;
}

function lists(current: unknown[], before: unknown[], after: unknown[], p: Place) {
  if (/\.(slots|lanes|scenes|sends)$/.test(p.path) && before.length === after.length && current.length === after.length) {
    const out = current.map((x, i) => merge(x, before[i], after[i], at(p, `[${i}]`)));
    return out.every((x, i) => x === current[i]) ? current : out;
  }
  if (idList(current) && idList(before) && idList(after)) return laneOrder(current, members(current, before, after, p), p);
  if (p.path.endsWith('.notes') && noteList(current) && noteList(before) && noteList(after)) return notes(current, before, after, p);
  return keep(current, p);
}

const isProject = (v: unknown): v is Project => isObj(v) && v.format === PROJECT_FORMAT && Array.isArray(v.tracks);
const sameTracks = (a: Project, b: Project) => a.tracks.length === b.tracks.length && a.tracks.every((t, i) => t.id === b.tracks[i]?.id);

// Lanes are indexed by track position. When tracks came or went, move each lane with its track.
function rows({ tracks, arrangement, ...project }: Project) {
  return {
    ...project,
    tracks: tracks.map((track, i) => ({ id: track.id, track, lane: arrangement?.lanes[i] ?? [] })),
    ...(arrangement && { arrangement: { ...arrangement, lanes: [] } }),
  };
}

function mergeRows(current: Project, before: Project, after: Project, p: Place): Project {
  const c = rows(current);
  const out = fields(c, rows(before), rows(after), p) as ReturnType<typeof rows>;
  if (out === c) return current;
  const { tracks, arrangement, ...rest } = out;
  const project = { ...rest, tracks: tracks.map(r => r.track) };
  const lanes = tracks.map(r => r.lane);
  if (!arrangement && !lanes.some(l => l.length)) return project;
  return { ...project, arrangement: { ...(arrangement ?? emptyArrangement(0)), lanes } };
}

function records(current: Record<string, unknown>, before: unknown, after: Record<string, unknown>, p: Place) {
  if (isProject(current) && isProject(before) && isProject(after) && (!sameTracks(current, before) || !sameTracks(current, after))) {
    return mergeRows(current, before, after, p);
  }
  if (isObj(before)) return fields(current, before, after, p);
  // First edits create these containers. Other writers can still add their own fields.
  if (!before && p.path === '.arrangement' && Array.isArray(after.lanes)) {
    return fields(current, { ...emptyArrangement(after.lanes.length) }, after, p);
  }
  if (!before && ['.context', '.context.brief', '.meta'].includes(p.path)) return fields(current, {}, after, p);
  return keep(current, p);
}

function merge<T>(current: T, before: T, after: T, p: Place): T {
  if (before === after) return current;
  if (current === after) return before;
  if (same(before, after)) return current;
  if (same(current, after)) return before;
  if (isObj(current) && isObj(after)) return records(current, before, after, p) as T;
  const previous = before === undefined ? [] : before;
  if (Array.isArray(current) && Array.isArray(after) && Array.isArray(previous)) return lists(current, previous, after, p) as T;
  return keep(current, p);
}

/** `current` with the change `before` → `after` taken out. Throws Conflict when something later changed the same value. */
export function revert<T>(current: T, before: T, after: T, path = ''): T {
  return merge(current, before, after, { path });
}

/** Take out only the fields this call still owns. Unrelated later edits remain in place. */
export function removeChange(current: Project, change: Pick<Proposal, 'before' | 'after'>, conflicts = new Set<string>()): Project {
  return merge(current, change.before, change.after, { path: '', conflicts });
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
