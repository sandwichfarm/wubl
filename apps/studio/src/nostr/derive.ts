/**
 * Pure derivations for the publishing UI: what state each thing is in, how far a job got, the progress matrix and
 * the queue lanes. No Svelte, no rxjs, no nostr builders (type imports only), so components and tests import it freely.
 */
import type { Asset, AssetKind } from './assets.ts';
import { assetKey, lastSongKey, unlistedKey, outcomeOf, type LedgerState } from './ledger.ts';
import type { EntryRole, Job, JobStage, QueueState } from './queue.ts';
import { phaseOf, rollup, stateOf, type ItemState, type Rollup } from './states.ts';

const FINISHED: ReadonlySet<JobStage> = new Set(['published', 'partial', 'failed', 'cancelled']);
export const isFinished = (s: JobStage) => FINISHED.has(s);
const relayOk = (s: string) => s === 'accepted';
const serverOk = (s: string) => s === 'present' || s === 'uploaded';
const LOCAL = /^sha256:([0-9a-f]{64})$/;
const ADDRESS = /^(nostr:)?(naddr1|nevent1)[0-9a-z]+$/;

const EMPTY_QUEUE: QueueState = { jobs: [], paused: false };

/** One row of the Publish review: an asset of the open project and where it stands. */
export interface PlanItem {
  key: string;
  kind: AssetKind;
  title: string;
  state: ItemState;
  /** 0..1 while a job sends it. */
  progress?: number;
  files: { sha256: string; size: number; mime: string; path?: string }[];
  /** Total bytes of its files. */
  bytes: number;
  /** Events PUBLISH signs for it (a module is a manifest and a listing). 0 for built-in and from-others. */
  events: number;
  /** Whether PUBLISH would send it now (same rule as the queue's enqueue). */
  send: boolean;
}
export interface Plan {
  items: PlanItem[];
  /** The song row (also last in `items`). */
  song?: PlanItem;
  rollup: Rollup;
  /** Rows PUBLISH would send, events to sign, files and bytes to upload (before HEAD checks). */
  totals: { items: number; events: number; files: number; bytes: number };
}

/** Same filter as PublishQueue.enqueue: never built-in or from-others; skip only unchanged, fully published assets. */
export function wouldSend(asset: Pick<Asset, 'key' | 'contentHash' | 'builtIn' | 'fromOthers' | 'aliases'>, ledger: LedgerState): boolean {
  if (asset.builtIn || asset.fromOthers) return false;
  const r = recordOf(asset, ledger);
  return !r || r.contentHash !== asset.contentHash || outcomeOf(r).outcome !== 'published';
}

/** The newest unfinished job holding this asset. */
export function jobFor(queue: QueueState, key: string): Job | undefined {
  return queue.jobs.find(j => !isFinished(j.stage) && j.entries.some(e => e.assetKey === key));
}

/** An asset's ledger record: under its key, else under one of its older keys (`aliases`, e.g. a module version's own hash). */
export function recordOf(asset: Pick<Asset, 'key' | 'aliases'>, ledger: LedgerState) {
  return ledger[asset.key] ?? asset.aliases?.map(k => ledger[k]).find(Boolean);
}

/** An asset's state from its content, the ledger and the queue. */
export function assetState(asset: Pick<Asset, 'key' | 'contentHash' | 'builtIn' | 'fromOthers' | 'aliases'>, ledger: LedgerState, queue: QueueState = EMPTY_QUEUE): ItemState {
  return stateOf({ builtIn: asset.builtIn, fromOthers: asset.fromOthers, localHash: asset.contentHash, record: recordOf(asset, ledger), job: phaseOf(queue, asset.key) });
}

/** How far a job got with one asset: done cells (OK or given up) over all its cells (files × servers + events × relays). */
export function assetProgress(job: Job, key: string): number {
  let done = 0, all = 0;
  for (const f of job.files) {
    if (!f.assetKeys.includes(key)) continue;
    for (const s of job.servers) { all++; const st = f.servers[s]?.status ?? 'pending'; if (st !== 'pending' && st !== 'checking' && st !== 'uploading') done++; }
  }
  for (const e of job.entries) {
    if (e.assetKey !== key) continue;
    for (const r of job.relays) { all++; const st = e.relays[r]?.status ?? 'pending'; if (st !== 'pending' && st !== 'sending') done++; }
  }
  return all ? done / all : 0;
}

const eventsOf = (a: Asset) => a.builtIn || a.fromOthers ? 0 : a.kind === 'module' || a.kind === 'mix' ? 2 : 1;

/** The open project's Publish review: rows, roll-up (song's own state + its parts) and totals. */
export function planOf(assets: readonly Asset[], ledger: LedgerState, queue: QueueState = EMPTY_QUEUE): Plan {
  const items: PlanItem[] = assets.map(a => {
    const state = assetState(a, ledger, queue);
    const job = state === 'sending' || state === 'queued' ? jobFor(queue, a.key) : undefined;
    return {
      key: a.key, kind: a.kind, title: a.title, state, ...(job ? { progress: assetProgress(job, a.key) } : {}),
      files: a.files.map(f => ({ sha256: f.sha256, size: f.size, mime: f.mime, ...(f.path ? { path: f.path } : {}) })),
      bytes: a.files.reduce((n, f) => n + f.size, 0), events: eventsOf(a), send: wouldSend(a, ledger),
    };
  });
  const song = items.find(i => i.kind === 'song');
  const parts = items.filter(i => i !== song).map(i => ({ key: i.key, state: i.state }));
  const sending = items.filter(i => i.send);
  const shas = new Map<string, number>();
  for (const i of sending) for (const f of i.files) shas.set(f.sha256, f.size);
  return {
    items, song, rollup: rollup(song?.state ?? 'draft', parts),
    totals: { items: sending.length, events: sending.reduce((n, i) => n + i.events, 0), files: shas.size, bytes: [...shas.values()].reduce((n, s) => n + s, 0) },
  };
}

/**
 * The hex a module's lineage is filed under: its root ancestor (the oldest version in `parents`, else itself). A patched
 * module keeps its root, so its ledger key and its addressable coordinate stay put across versions.
 */
export function moduleRoot(kind: string, parents: readonly string[] = []): string | undefined {
  for (let i = parents.length - 1; i >= 0; i--) { const h = LOCAL.exec(parents[i]!)?.[1]; if (h) return h; }
  return LOCAL.exec(kind)?.[1];
}

/** Ledger record for a module lineage: under the root's key, else (ledgers written before lineage keys) under any version's own key. */
function moduleRecord(kind: string, parents: readonly string[], ledger: LedgerState) {
  const root = moduleRoot(kind, parents);
  if (root && ledger[assetKey.module(root)]) return { key: assetKey.module(root), record: ledger[assetKey.module(root)] };
  for (const k of [kind, ...parents]) { const h = LOCAL.exec(k)?.[1]; if (h && ledger[assetKey.module(h)]) return { key: assetKey.module(h), record: ledger[assetKey.module(h)] }; }
  return { key: root ? assetKey.module(root) : '', record: undefined };
}

/**
 * A module by kind: built-in ids are BUILT-IN, addresses FROM OTHERS, `sha256:` kinds by ledger and queue. `parents`
 * is the kind's lineage (modules.ts `lineage()` without itself, newest first): a published module that was patched
 * since shows MODIFIED, because the ledger keeps the lineage's record and its content hash differs.
 */
export function moduleState(kind: string, ledger: LedgerState, queue: QueueState = EMPTY_QUEUE, parents: readonly string[] = []): ItemState {
  const m = LOCAL.exec(kind);
  if (!m) return ADDRESS.test(kind) ? 'from-others' : 'built-in';
  const { key, record } = moduleRecord(kind, parents, ledger);
  return stateOf({ localHash: m[1], record, job: phaseOf(queue, key) ?? phaseOf(queue, assetKey.module(m[1]!)) });
}

/** A sample by id. */
export function sampleState(id: string, ledger: LedgerState, queue: QueueState = EMPTY_QUEUE): ItemState {
  const key = assetKey.sample(id);
  return stateOf({ record: ledger[key], job: phaseOf(queue, key) });
}

/** A user preset by (module kind, NAME). Pass `localHash` (the asset's contentHash) to tell MODIFIED apart. */
export function presetState(moduleKind: string, name: string, ledger: LedgerState, queue: QueueState = EMPTY_QUEUE, localHash?: string): ItemState {
  const key = assetKey.preset(moduleKind, name);
  return stateOf({ localHash, record: ledger[key], job: phaseOf(queue, key) });
}

/** A project in the PROJECTS list, from the ledger and queue alone (the song's own record; no content hash, so no MODIFIED). */
export function projectState(projectId: string, ledger: LedgerState, queue: QueueState = EMPTY_QUEUE): ItemState {
  const job = [unlistedKey(assetKey.song(projectId)), assetKey.song(projectId)].find(k => phaseOf(queue, k));
  const key = job ?? lastSongKey(projectId, ledger);
  return stateOf({ record: ledger[key], job: phaseOf(queue, key) });
}

export interface FileRow { path: string; size: number; parts: number; done: number; servers: number; state: 'out' | 'sending' | 'waiting' | 'failed' }
/** FILES in the Progress window: each song file with how many of its parts are on a server. */
export function fileRows(job: Job): { rows: FileRow[]; parts: number; done: number; bytes: number; sent: number } {
  const ok = (f: Job['files'][number]) => Object.values(f.servers).filter(s => s.status === 'present' || s.status === 'uploaded').length;
  const by = new Map<string, Job['files']>();
  for (const f of job.files) if (f.of) by.set(f.of, [...by.get(f.of) ?? [], f]);
  const rows = [...by].map(([path, files]): FileRow => {
    const chunks = files.filter(f => f.from), done = files.filter(f => ok(f) > 0).length, all = files.flatMap(f => Object.values(f.servers));
    return { path, size: (chunks.length ? chunks : files).reduce((n, f) => n + f.size, 0), parts: files.length, done, servers: Math.min(...files.map(ok)),
      state: done === files.length ? 'out' : files.some(f => !ok(f) && Object.values(f.servers).length > 0 && Object.values(f.servers).every(s => s.status === 'failed')) ? 'failed'
        : done || all.some(s => s.status === 'uploading' || s.status === 'checking') ? 'sending' : 'waiting' };
  });
  const order = { failed: 0, sending: 1, waiting: 2, out: 3 };
  const out = job.files.filter(f => ok(f) > 0), sum = (l: Job['files']) => l.reduce((n, f) => n + f.size, 0);
  return { rows: rows.sort((a, b) => order[a.state] - order[b.state]), parts: job.files.length, done: out.length, bytes: sum(job.files), sent: sum(out) };
}

/** A progress-matrix cell: what one target did with one item. */
export type CellTone = 'ok' | 'progress' | 'wait' | 'reason' | 'timeout' | 'none';
export interface Cell { text: string; tone: CellTone; detail?: string }
export interface MatrixRow { key: string; title: string; role: EntryRole; state: ItemState; cells: Cell[] }
export interface Matrix {
  /** Servers first, then relays (the Progress artboard's column order). */
  columns: { kind: 'server' | 'relay'; url: string; host: string }[];
  rows: MatrixRow[];
  counts: { out: number; partial: number; failed: number };
  /** Targets that failed (for RETRY n FAILED). */
  failed: number;
}

const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };
/** "blocked: pow of 20 required" → POW; "rate-limited: slow down" → WAIT; anything else: its first word. */
export function reasonWord(message = ''): string {
  const m = message.toLowerCase();
  if (/\bpow\b/.test(m)) return 'POW';
  if (m.startsWith('rate-limited')) return 'WAIT';
  const head = (m.split(':')[0] ?? '').trim().split(/\s+/)[0] ?? '';
  return (head || 'REFUSED').toUpperCase().slice(0, 8);
}

function serverCell(job: Job, key: string, url: string): Cell {
  const files = job.files.filter(f => f.assetKeys.includes(key));
  if (!files.length || !job.servers.includes(url)) return { text: '—', tone: 'none' };
  const st = files.map(f => f.servers[url] ?? { status: 'pending' as const });
  if (st.every(s => serverOk(s.status))) return { text: 'OK', tone: 'ok' };
  const bad = st.find(s => s.status === 'failed');
  if (bad && st.every(s => serverOk(s.status) || s.status === 'failed')) {
    const r = bad.reason ?? '';
    return /time ?out|timed out/i.test(r) ? { text: 'TIMEOUT', tone: 'timeout', detail: r } : { text: reasonWord(r), tone: 'reason', detail: r };
  }
  if (st.some(s => s.status === 'uploading' || s.status === 'checking' || serverOk(s.status))) {
    const done = st.filter(s => serverOk(s.status)).length;
    return { text: Math.round((done / st.length) * 100) + '%', tone: 'progress' };
  }
  return { text: 'WAIT', tone: 'wait' };
}

function relayCell(job: Job, key: string, url: string): Cell {
  const entries = job.entries.filter(e => e.assetKey === key && e.relays[url]);
  if (!entries.length) return { text: '—', tone: 'none' };
  const st = entries.map(e => e.relays[url]!);
  if (st.every(s => relayOk(s.status))) return { text: 'OK', tone: 'ok' };
  const to = st.find(s => s.status === 'timeout');
  if (to) return { text: 'TIMEOUT', tone: 'timeout', detail: to.message };
  const bad = st.find(s => s.status === 'rejected' || s.status === 'failed');
  if (bad) {
    const word = reasonWord(bad.message);
    return word === 'WAIT' ? { text: 'WAIT', tone: 'wait', detail: bad.message } : { text: word, tone: 'reason', detail: bad.message };
  }
  return { text: 'WAIT', tone: 'wait' };
}

/** Item × target matrix for one job (the Progress window). `ledger` gives each row its state once recorded. */
export function matrixOf(job: Job, ledger: LedgerState = {}): Matrix {
  const columns = [...job.servers.map(url => ({ kind: 'server' as const, url, host: host(url) })),
    ...job.relays.map(url => ({ kind: 'relay' as const, url, host: host(url) }))];
  const keys = [...new Set(job.entries.map(e => e.assetKey))];
  const fin = isFinished(job.stage);
  const rows: MatrixRow[] = keys.map(key => {
    const entries = job.entries.filter(e => e.assetKey === key);
    // A finished job never sends what is still pending (a song whose parts failed): those cells read "not sent".
    const cells = columns.map(c => c.kind === 'server' ? serverCell(job, key, c.url) : relayCell(job, key, c.url))
      .map(c => fin && (c.tone === 'wait' || c.tone === 'progress') ? { text: '—', tone: 'none' as const, detail: 'not sent' } : c);
    const done = cells.every(c => c.tone === 'ok' || c.tone === 'none' || c.tone === 'reason' || c.tone === 'timeout');
    const anyRelay = job.relays.some((_, i) => cells[job.servers.length + i]!.tone === 'ok');
    const filesOk = job.files.filter(f => f.assetKeys.includes(key)).every(f => Object.values(f.servers).some(s => serverOk(s.status)));
    const fromJob: ItemState = !done ? (job.stage === 'needs-signature' || job.stage === 'signing' ? 'needs-signature' : 'sending')
      : !anyRelay || !filesOk ? 'failed' : cells.some(c => c.tone === 'reason' || c.tone === 'timeout') ? 'partial' : 'published';
    const rec = ledger[key];
    const state = done && rec ? outcomeOf(rec).outcome : fromJob;
    return { key, title: entries[0]!.label.split(' · ')[0]!, role: entries[0]!.role, state, cells };
  });
  const failed = rows.reduce((n, r) => n + r.cells.filter(c => c.tone === 'reason' || c.tone === 'timeout').length, 0);
  return { columns, rows, failed, counts: {
    out: rows.filter(r => r.state === 'published' || r.state === 'partial').length,
    partial: rows.filter(r => r.state === 'partial').length, failed: rows.filter(r => r.state === 'failed').length,
  } };
}

export type LaneName = 'signing' | 'uploading' | 'sending';
export interface Lane { name: LaneName; label: 'SIGNING' | 'UPLOADING' | 'SENDING'; jobs: Job[]; count: number; summary: string }
export interface Lanes {
  lanes: Lane[];
  /** Waiting their turn (stage queued) and finished jobs, listed under the lanes. */
  queued: Job[];
  finished: Job[];
  /** Jobs that wait for the person (batch prompt or LATER). */
  waitingForYou: number;
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

/** Group jobs into the Queue drawer's lanes. Counts: unsigned events, files in flight, events not yet sent. */
export function lanesOf(queue: QueueState): Lanes {
  const signing = queue.jobs.filter(j => j.stage === 'needs-signature' || j.stage === 'signing');
  const uploading = queue.jobs.filter(j => j.stage === 'uploading');
  const sending = queue.jobs.filter(j => j.stage === 'sending');
  const unsigned = signing.reduce((n, j) => n + j.entries.filter(e => !e.signed).length, 0);
  const files = uploading.flatMap(j => j.files.filter(f => Object.values(f.servers).some(s => !serverOk(s.status) && s.status !== 'failed')));
  const total = uploading.reduce((n, j) => n + j.files.reduce((m, f) => m + f.size, 0), 0);
  const done = uploading.reduce((n, j) => n + j.files.filter(f => Object.values(f.servers).some(s => serverOk(s.status))).reduce((m, f) => m + f.size, 0), 0);
  const unsent = sending.reduce((n, j) => n + j.entries.filter(e => !Object.values(e.relays).some(r => relayOk(r.status))).length, 0);
  const relays = new Set(sending.flatMap(j => j.relays));
  const waiting = queue.jobs.filter(j => j.stage === 'needs-signature').length;
  return {
    lanes: [
      { name: 'signing', label: 'SIGNING', jobs: signing, count: unsigned, summary: waiting ? `${waiting} job${waiting === 1 ? '' : 's'} wait${waiting === 1 ? 's' : ''} for you` : signing.length ? 'signing' : 'idle' },
      { name: 'uploading', label: 'UPLOADING', jobs: uploading, count: files.length, summary: uploading.length ? `${mb(done)} of ${mb(total)} MB` : 'idle' },
      { name: 'sending', label: 'SENDING', jobs: sending, count: unsent, summary: sending.length ? `events to ${relays.size} relay${relays.size === 1 ? '' : 's'}` : 'idle' },
    ],
    queued: queue.jobs.filter(j => j.stage === 'queued'),
    finished: queue.jobs.filter(j => isFinished(j.stage)),
    waitingForYou: waiting,
  };
}

/** Status-bar chip: "✎ n · PUBLISH done/total". `total` counts events across unfinished jobs. */
export function chipOf(queue: QueueState): { signing: number; done: number; total: number; active: boolean } {
  const live = queue.jobs.filter(j => !isFinished(j.stage));
  const total = live.reduce((n, j) => n + j.entries.length, 0);
  const done = live.reduce((n, j) => n + j.entries.filter(e => Object.values(e.relays).some(r => relayOk(r.status))).length, 0);
  return { signing: live.filter(j => j.stage === 'needs-signature').length, done, total, active: live.length > 0 };
}

/**
 * Glyphs while signed out (or read-only, or before the session is ready): there is no account ledger to read.
 * Rule: BUILT-IN and FROM OTHERS never need an account, so they show as always. Your own items (modules written here,
 * samples, your presets) show DRAFT unless some account that signed in on this device has a ledger record for them
 * (`deviceKnown`, the device index of published asset keys); then no glyph, because which account published them, and
 * whether they still match, is only known once that account signs in. `keys` are the item's ledger keys (a module's
 * root key and its versions' own keys). Returns null for "no glyph".
 */
export function signedOutState(base: ItemState, keys: readonly string[], deviceKnown: ReadonlySet<string>): ItemState | null {
  if (base === 'built-in' || base === 'from-others') return base;
  return keys.some(k => deviceKnown.has(k)) ? null : 'draft';
}

/** Ledger keys of a module kind: the lineage root's key first, then each version's own key (older ledgers). */
export function moduleKeys(kind: string, parents: readonly string[] = []): string[] {
  const root = moduleRoot(kind, parents);
  const own = [kind, ...parents].flatMap(k => { const h = LOCAL.exec(k)?.[1]; return h ? [assetKey.module(h)] : []; });
  return [...new Set([...(root ? [assetKey.module(root)] : []), ...own])];
}

/**
 * The Progress window's note for a job that used the bootstrap relays / default Blossom servers: one sentence per list,
 * saying whether the account has no such list or it did not load in time (`true`: a job saved before the reason was kept).
 */
export function fallbackNote(f: { relays?: 'absent' | 'timeout' | true; servers?: 'absent' | 'timeout' | true } | undefined): string {
  const one = (reason: 'absent' | 'timeout' | true | undefined, list: string, used: string) => !reason ? ''
    : reason === 'absent' ? `You have no ${list}, so this goes to the ${used}.` : `Your ${list} did not load in time, so this goes to the ${used}.`;
  return [one(f?.relays, 'relay list (kind 10002)', 'bootstrap relays'), one(f?.servers, 'Blossom server list (kind 10063)', 'default Blossom servers')]
    .filter(Boolean).join(' ');
}
