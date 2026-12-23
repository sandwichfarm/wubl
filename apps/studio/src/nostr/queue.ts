import { onServers } from './release-assets.ts';
import type { NostrEvent, PublishResult, Review, ReviewDecision, ReviewRequest, UnsignedEvent } from '@wubl/nostr';
import { getEventHash } from 'nostr-tools/pure';
import { lastValueFrom, toArray, type Observable } from 'rxjs';
import type { Asset } from './assets.ts';
import { orderAssets } from './assets.ts';
import type { BlossomClient } from './blossom.ts';
import { outcomeOf, type Ledger, type LedgerRecord, type RelayStatus, type ServerStatus } from './ledger.ts';
import { isRateLimited, Pacer } from './pacer.ts';
import { signingBudget } from './signing-budget.ts';
import { formatRate, realClock, store, type Clock, type KV, type Readable } from './store.ts';

/** The parts of `Signing` the queue uses. */
export interface SigningLike {
  /** The account this signer signs for. The queue never signs a job for another account. */
  readonly pubkey: string;
  sign(event: UnsignedEvent, options?: { signal?: AbortSignal }): Promise<NostrEvent>;
  uploadPermit(hashes: string[], options?: { expiration?: number; server?: string[]; signal?: AbortSignal }): Promise<NostrEvent>;
}

export interface BatchEntry { label: string; detail: string; kind: number; template: UnsignedEvent }
export interface BatchRequest {
  jobId: string;
  title: string;
  /** Item events in send order: parts, the song, then its mix and stems. */
  entries: BatchEntry[];
  /** File hashes the upload permit will cover, if any files are new. */
  permit?: { hashes: string[]; servers: string[]; seconds: number };
}
export type BatchDecision = 'sign' | 'later' | 'cancel';
/** ONE BY ONE starts the signing run with no batch approval. */
export type BatchResponse = BatchDecision | 'one-by-one';
type BatchApproval = { events: Set<string>; hashes: Set<string> };

export interface Targets {
  relays: string[];
  servers: string[];
  /** Which lists were not the account's own, so bootstrap relays / default servers were used. */
  fallback?: Fallback;
}
/**
 * Why a list fell back: `absent` the account has none (the lookup answered without one); `timeout` it did not load in
 * time (maybe it exists). `true` is a job persisted before the reason was kept, read as `timeout`.
 */
export type FallbackReason = 'absent' | 'timeout' | true;
export interface Fallback { relays?: FallbackReason; servers?: FallbackReason }

export interface QueueDeps {
  owner: string;
  signing: () => SigningLike | null | undefined;
  /** Send to these relays, one result each: one relay per call so pacing is per relay. */
  publish: (signed: NostrEvent, relays: string[]) => Observable<PublishResult> | Promise<PublishResult[]>;
  blossom: BlossomClient;
  ledger: Ledger;
  storage: KV;
  /**
   * Owner's write relays (kind 10002) else settings; Blossom servers (kind 10063) else defaults. Called when a job
   * starts sending (not when it is queued), once per job, so lists that load after PUBLISH still count.
   */
  targets: (signal?: AbortSignal) => Targets | Promise<Targets>;
  /** Choose batch approval or individual reviews, defer, or cancel the job. */
  prompt: (request: BatchRequest) => BatchResponse | Promise<BatchResponse>;
  /** True while audio is playing or being recorded. */
  busy?: () => boolean;
  /** Bytes for a file after a reload, when the original loader is gone. */
  loadFile?: (sha: string, from?: JobFile['from']) => Promise<Uint8Array | undefined>;
  clock?: Clock;
  pacer?: Pacer;
  /**
   * How often the published `rate` refreshes while files upload (ms, default 400). Progress events feed the meter as
   * they arrive; only this tick publishes, so the rate also decays when bytes stop flowing.
   */
  rateTickMs?: number;
  /** Timer for that tick (real setInterval by default; the injected Clock has no timers). Returns a stop function. */
  every?: (ms: number, fn: () => void) => () => void;
  /** Seconds. Defaults to the clock. */
  now?: () => number;
}

export type JobStage = 'queued' | 'needs-signature' | 'signing' | 'uploading' | 'sending' | 'published' | 'partial' | 'failed' | 'cancelled';
export type EntryRelayStatus = RelayStatus | 'sending';
export type FileServerStatus = ServerStatus | 'checking' | 'uploading';

export type EntryRole = 'part' | 'song' | 'release';
const ROLE_RANK: Record<EntryRole, number> = { part: 0, song: 1, release: 2 };
const roleOf = (kind: string): EntryRole => kind === 'song' ? 'song' : kind === 'stems' || kind === 'mix' ? 'release' : 'part';

export interface JobEntry {
  assetKey: string;
  /** Sent in this order: parts, then the song once every part is out, then what links to the song (its stems and mix). */
  role: EntryRole;
  label: string;
  contentHash: string;
  template: UnsignedEvent;
  signed?: NostrEvent;
  relays: Record<string, { status: EntryRelayStatus; message?: string; attempts: number }>;
}
export interface JobFile {
  sha: string;
  size: number;
  mime: string;
  assetKeys: string[];
  servers: Record<string, { status: FileServerStatus; reason?: string }>;
  /** See AssetFile: parts of a song's tree. */
  of?: string;
  from?: { x: string; offset: number };
  staged?: boolean;
}
export interface Job {
  id: string;
  title: string;
  projectKey: string;
  createdAt: number;
  stage: JobStage;
  paused: boolean;
  relays: string[];
  servers: string[];
  entries: JobEntry[];
  files: JobFile[];
  /** Blossom upload permits (kind 24242), at most 100 hashes each. */
  permits: NostrEvent[];
  /** The account that queued it: only that account may sign, resume or retry it. */
  owner: string;
  /** Targets are resolved when the job first runs; until then `relays` and `servers` are empty. */
  targetsResolved?: boolean;
  /** Set when the account's own relay / server lists were not there and the defaults were used. */
  fallback?: Fallback;
  /** Why the job is paused, when the person did not pause it. */
  pausedBy?: 'sign-out';
  /** An unlisted song's key, for its link. */
  unlisted?: { key: string };
  /** Bytes that were already sent when the job was picked up again after a reload. */
  resumed?: number;
  error?: string;
}
/** `rate`: smoothed upload rate in bytes per second while files upload, else 0. */
export interface QueueState { jobs: Job[]; paused: boolean; rate?: number }

export const finished = (s: JobStage) => s === 'published' || s === 'partial' || s === 'failed' || s === 'cancelled';
const relayOk = (s: EntryRelayStatus) => s === 'accepted';
const serverOk = (s: FileServerStatus) => s === 'present' || s === 'uploaded';
const templateHash = (e: UnsignedEvent) => getEventHash({ ...e, tags: e.tags.map(t => [...t]) });
/** An unsigned event pointed at a job's servers: a manifest or an unlisted song names them, a mix or stems moves its file URLs. */
const placed = (t: UnsignedEvent, servers: readonly string[], unlisted: boolean) => onServers(t.kind === 35129 || unlisted ? withServers(t, servers) : t, servers);

/** `template` with its `server` tags replaced by `servers` (in order, without duplicates). */
export function withServers(template: UnsignedEvent, servers: readonly string[]): UnsignedEvent {
  return { ...template, tags: [...template.tags.filter(t => t[0] !== 'server').map(t => [...t]), ...[...new Set(servers)].map(s => ['server', s])] };
}

/**
 * How long an upload permit lasts: long enough to send everything at 100 KB/s, so a long upload does not stop to ask
 * again. At least 10 minutes, at most 6 hours. It only ever allows the hashes it names.
 */
export const permitSeconds = (files: readonly { size: number }[]) =>
  Math.min(21_600, Math.max(600, Math.ceil(files.reduce((n, f) => n + f.size, 0) / 100_000)));

const KIND_LABEL: Record<number, string> = { 33570: 'module', 33571: 'preset', 33572: 'song', 33574: 'clip', 33575: 'sample', 35129: 'manifest' };

/**
 * Publish engine. Framework-free; the UI subscribes to `QueueState`.
 * Order per job: approval and signing → upload files → send parts → send the song → send its mix and stems → ledger.
 */
export class PublishQueue implements Readable<QueueState> {
  private readonly deps: QueueDeps;
  private readonly clock: Clock;
  private readonly pacer: Pacer;
  private readonly state = store<QueueState>({ jobs: [], paused: false });
  private readonly jobs = new Map<string, Job>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly aborts = new Map<string, AbortController>();
  private readonly loaders = new Map<string, () => Promise<Uint8Array>>();
  private readonly approvals = new WeakMap<AbortSignal, BatchApproval>();
  private readonly wakers = new Set<() => void>();
  private readonly renewing = new Map<string, Promise<boolean>>();
  private paused = false;
  /** The signed-in account; null after sign-out (`suspend`). */
  private account: string | null;
  private readonly meter: RateMeter;
  private uploading = 0;
  /** The signature request each job is waiting on, for RESEND. */
  private readonly attempts = new Map<string, AbortController>();
  private stopTick: (() => void) | null = null;
  private publishedRate = '';
  private seq = 0;
  private saving: Promise<void> = Promise.resolve();

  constructor(deps: QueueDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? realClock;
    this.pacer = deps.pacer ?? new Pacer({ clock: this.clock });
    this.account = deps.owner;
    this.meter = new RateMeter(this.clock);
  }

  /** Smoothed upload rate in bytes per second (0 when nothing uploads). */
  get rate() { return this.uploading ? this.meter.value : 0; }

  get storageKey() { return 'nostr-queue:' + this.deps.owner; }
  getState() { return this.state.getState(); }
  subscribe(fn: (value: QueueState) => void) { return this.state.subscribe(fn); }
  job(id: string) { return this.jobs.get(id); }
  /** Resolves when the job's current run ends (for tests and the progress view). */
  settled(id: string) { return this.running.get(id) ?? Promise.resolve(); }
  private nowSeconds() { return this.deps.now?.() ?? Math.floor(this.clock.now() / 1000); }

  private emit() {
    if (this.emitTimer) { clearTimeout(this.emitTimer); this.emitTimer = null; }
    this.publishedRate = formatRate(this.rate);
    this.state.set({ jobs: [...this.jobs.values()].map(j => structuredClone(j)), paused: this.paused, rate: this.rate });
  }

  /**
   * Save the jobs. Changes made while a save is waiting share it: the snapshot is taken when the save runs, so
   * it holds the latest state. (Saving on every change copied every job each time: a job of a few hundred
   * files spent most of its time copying itself.)
   */
  private persistQueued = false;
  private persist() {
    if (this.persistQueued) return this.saving;
    this.persistQueued = true;
    this.saving = this.saving.then(() => {
      this.persistQueued = false;
      const jobs = [...this.jobs.values()].filter(j => !finished(j.stage) || j.stage === 'partial' || j.stage === 'failed');
      return this.deps.storage.set(this.storageKey, JSON.parse(JSON.stringify(jobs)));
    }).catch(() => {});
    return this.saving;
  }

  /**
   * Changes reach subscribers at most once per task (each state is a copy of every job): a job signing and
   * sending hundreds of events changes on every await. The end of a run, and any direct `emit()`, sends at once.
   */
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private emitSoon() {
    this.emitTimer ??= setTimeout(() => { this.emitTimer = null; this.emit(); }, 0);
  }

  private change(job: Job, fn?: (job: Job) => void) {
    fn?.(job);
    this.emitSoon();
    void this.persist();
  }

  flush() { return this.saving; }

  /**
   * Only a SIGN ALL attempt may spend that batch's approval. Two jobs can contain the same event or
   * file, so match the attempt's signal as well as the template or permit hashes.
   */
  review(fallback: Review): Review {
    return (request: ReviewRequest, signal?: AbortSignal): ReviewDecision | Promise<ReviewDecision> => {
      const e = request.event;
      const approval = signal && this.approvals.get(signal);
      if (approval && e && request.pubkey === this.deps.owner) {
        this.approvals.delete(signal);
        if (e.kind === 24242) {
          const hashes = e.tags.filter(t => t[0] === 'x').map(t => t[1]!);
          if (hashes.length && hashes.every(h => approval.hashes.has(h))) return { approved: true };
        } else if (approval.events.has(templateHash(e))) return { approved: true };
      }
      return fallback(request, signal);
    };
  }

  /** Plan a job for these assets. Built-in, from-others and unchanged published assets are skipped. */
  async enqueue(input: { title: string; projectKey: string; assets: readonly Asset[]; start?: boolean }): Promise<Job> {
    const { owner, ledger } = this.deps;
    const createdAt = this.nowSeconds();
    const entries: JobEntry[] = [];
    const files = new Map<string, JobFile>();
    const ordered = orderAssets(input.assets).filter(a => !a.builtIn && !a.fromOthers)
      .filter(a => { const r = ledger.get(a.key); return !r || r.contentHash !== a.contentHash || outcomeOf(r).outcome !== 'published'; });
    for (const asset of ordered) {
      const events = asset.build(owner, createdAt);
      events.forEach(template => entries.push({
        assetKey: asset.key, role: roleOf(asset.kind), contentHash: asset.contentHash,
        label: asset.title + (events.length > 1 ? ' · ' + (KIND_LABEL[template.kind] ?? template.kind) : ''),
        template, relays: {},
      }));
      for (const f of asset.files) {
        this.loaders.set(f.sha256, f.load);
        const existing = files.get(f.sha256);
        if (existing) { if (!existing.assetKeys.includes(asset.key)) existing.assetKeys.push(asset.key); continue; }
        files.set(f.sha256, { sha: f.sha256, size: f.size, mime: f.mime, assetKeys: [asset.key], servers: {},
          ...(f.of ?? f.path ? { of: f.of ?? f.path } : {}), ...(f.from ? { from: f.from } : {}), ...(f.staged ? { staged: true } : {}) });
      }
    }
    entries.sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role]);
    const job: Job = { id: 'job-' + createdAt + '-' + ++this.seq, title: input.title, projectKey: input.projectKey, createdAt,
      stage: 'queued', paused: false, relays: [], servers: [], entries, files: [...files.values()], permits: [], owner,
      ...(ordered[0]?.unlisted ? { unlisted: ordered[0].unlisted } : {}) };
    this.jobs.set(job.id, job);
    this.change(job);
    if (input.start !== false) this.start(job.id);
    return job;
  }

  /** Begin or continue a job: asks for the batch approval if anything is unsigned. */
  start(id: string, options: { prompt?: boolean } = {}) {
    const job = this.jobs.get(id);
    if (!job || this.running.has(id)) return this.settled(id);
    if (job.stage === 'cancelled' || job.owner !== this.account) return Promise.resolve();
    const controller = new AbortController();
    this.aborts.set(id, controller);
    const run = this.run(job, controller.signal, options.prompt !== false)
      .catch(error => {
        if (controller.signal.aborted) return;
        this.change(job, j => { j.stage = 'failed'; j.error = error instanceof Error ? error.message : String(error); });
      })
      .finally(() => { this.running.delete(id); this.aborts.delete(id); this.emit(); });
    this.running.set(id, run);
    return run;
  }

  private batch(job: Job): BatchRequest {
    const unsigned = job.entries.filter(e => !e.signed);
    const hashes = this.pendingUploads(job).map(f => f.sha);
    return {
      jobId: job.id, title: job.title,
      entries: unsigned.map(e => ({ label: e.label, detail: KIND_LABEL[e.template.kind] ?? String(e.template.kind),
        kind: e.template.kind, template: structuredClone(e.template) })),
      permit: hashes.some(h => !this.permitFor(job, h)) ? { hashes: hashes.filter(h => !this.permitFor(job, h)), servers: job.servers.map(hostOf),
        seconds: permitSeconds(this.pendingUploads(job)) } : undefined,
    };
  }

  private pendingUploads(job: Job) {
    return job.files.filter(f => job.servers.some(s => !serverOk(f.servers[s]?.status ?? 'pending')));
  }

  private permitFor(job: Job, sha: string) {
    return job.permits.find(p => Number(p.tags.find(t => t[0] === 'expiration')?.[1] ?? 0) > this.nowSeconds() + 30
      && p.tags.some(t => t[0] === 'x' && t[1] === sha));
  }

  /** One renewal at a time per job, through the batch prompt (permit only). */
  private renew(job: Job, signal: AbortSignal) {
    let pending = this.renewing.get(job.id);
    if (!pending) {
      pending = this.signAll(job, signal, true)
        .then(ok => { if (ok) this.change(job, j => { j.stage = 'uploading'; }); return ok; })
        .finally(() => this.renewing.delete(job.id));
      this.renewing.set(job.id, pending);
    }
    return pending;
  }

  private async waitWhilePaused(job: Job, signal: AbortSignal) {
    while ((this.paused || job.paused) && !signal.aborted) await new Promise<void>(resolve => this.wakers.add(resolve));
    signal.throwIfAborted();
  }

  private wake() { for (const w of [...this.wakers]) { this.wakers.delete(w); w(); } }

  /** RESEND replaces only the current attempt, carrying the same approval. STOP aborts the whole job. */
  private async requestSignature(id: string, signal: AbortSignal, approval: BatchApproval | null,
    request: (signal: AbortSignal) => Promise<NostrEvent>): Promise<NostrEvent> {
    for (;;) {
      signal.throwIfAborted();
      const attempt = new AbortController();
      const pending = AbortSignal.any([signal, attempt.signal]);
      this.attempts.set(id, attempt);
      if (approval) this.approvals.set(pending, approval);
      try { return await request(pending); }
      catch (error) {
        if (!attempt.signal.aborted || signal.aborted) throw error;
      } finally {
        this.approvals.delete(pending);
        if (this.attempts.get(id) === attempt) this.attempts.delete(id);
      }
    }
  }

  private async signAll(job: Job, signal: AbortSignal, prompt: boolean): Promise<boolean> {
    const request = this.batch(job);
    if (!request.entries.length && !request.permit) return true;
    if (!prompt) { this.change(job, j => { j.stage = 'needs-signature'; }); return false; }
    this.change(job, j => { j.stage = 'needs-signature'; });
    const decision = await this.deps.prompt(request);
    signal.throwIfAborted();
    if (decision === 'later') return false;
    if (decision === 'cancel') { this.cancel(job.id); return false; }
    const signing = this.deps.signing();
    if (!signing) throw new Error('Sign in first');
    // Never sign for another account: the signer, every template and every signature must be the job's owner's.
    if (signing.pubkey !== job.owner || request.entries.some(e => e.template.pubkey !== job.owner)) {
      this.change(job, j => { j.stage = 'needs-signature'; j.error = 'Signer belongs to another account'; });
      return false;
    }
    this.change(job, j => { j.stage = 'signing'; j.error = undefined; });
    const yieldToAudio = signingBudget(this.deps.busy);
    const approval = decision === 'sign' ? {
      events: new Set(request.entries.map(e => templateHash(e.template))), hashes: new Set(request.permit?.hashes),
    } : null;
    try {
      const hashes = request.permit?.hashes ?? [];
      for (let i = 0; i < hashes.length; i += 100) {
        await yieldToAudio();
        const permit = await this.requestSignature(job.id, signal, approval, s => signing.uploadPermit(hashes.slice(i, i + 100),
          { server: request.permit!.servers, expiration: this.nowSeconds() + permitSeconds(this.pendingUploads(job)), signal: s }));
        signal.throwIfAborted();
        if (permit.pubkey !== job.owner) throw new Error('Signer belongs to another account');
        // Expired permits are dropped; permitFor() only ever picks a live one.
        this.change(job, j => { j.permits = [...j.permits.filter(p => Number(p.tags.find(t => t[0] === 'expiration')?.[1] ?? 0) > this.nowSeconds()), permit]; });
      }
      for (const entry of job.entries) {
        if (entry.signed) continue;
        await yieldToAudio();
        const signed = await this.requestSignature(job.id, signal, approval, s => signing.sign(entry.template, { signal: s }));
        // A signer may answer after STOP: drop that signature.
        signal.throwIfAborted();
        if (signed.pubkey !== job.owner) throw new Error('Signer belongs to another account');
        this.change(job, () => { entry.signed = signed; });
      }
    } catch (error) {
      // STOP (cancel) or sign-out: the job's state was already set by cancel() / suspend().
      if (signal.aborted) throw error;
      this.change(job, j => { j.stage = 'needs-signature'; j.error = error instanceof Error ? error.message : String(error); });
      return false;
    }
    return true;
  }

  private async run(job: Job, signal: AbortSignal, prompt: boolean) {
    await this.waitWhilePaused(job, signal);
    await this.resolveTargets(job, signal);
    if (!(await this.signAll(job, signal, prompt))) return;
    await this.waitWhilePaused(job, signal);

    this.change(job, j => { j.stage = 'uploading'; });
    await Promise.all(job.files.flatMap(f => job.servers
      .filter(s => !serverOk(f.servers[s]?.status ?? 'pending'))
      .map(s => this.uploadOne(job, f, s, signal))));

    this.change(job, j => { j.stage = 'sending'; });
    const parts = job.entries.filter(e => e.role === 'part');
    await Promise.all(parts.flatMap(e => this.sendEntry(job, e, signal)));
    const blocked = job.entries.some(e => e.role === 'part' && !Object.values(e.relays).some(r => relayOk(r.status)))
      || job.files.some(f => !Object.values(f.servers).some(s => serverOk(s.status)));
    if (!blocked) for (const role of ['song', 'release'] as const) await Promise.all(job.entries.filter(e => e.role === role).flatMap(e => this.sendEntry(job, e, signal)));
    signal.throwIfAborted();
    await this.record(job);
    this.change(job, j => {
      j.stage = jobOutcome(j);
      if (blocked) j.error = 'The song waits until every part and file reached at least one target';
    });
  }

  /**
   * Relays and Blossom servers are chosen when the job first runs, not when it was queued, and kept for retries. A job
   * that fell back asks again on every run (retry, reload): once the account's own list is there, the fallback targets
   * that have not taken anything are dropped for the account's own (what they did take stays on record).
   */
  private async resolveTargets(job: Job, signal: AbortSignal) {
    if (job.targetsResolved && !job.fallback?.relays && !job.fallback?.servers) return;
    const targets = await this.deps.targets(signal);
    signal.throwIfAborted();
    const first = !job.targetsResolved;
    const relink = { relays: first || (!!job.fallback?.relays && !targets.fallback?.relays), servers: first || (!!job.fallback?.servers && !targets.fallback?.servers) };
    if (!relink.relays && !relink.servers) return;
    this.change(job, j => {
      if (relink.relays) {
        j.relays = [...targets.relays];
        for (const e of j.entries) e.relays = Object.fromEntries([
          ...Object.entries(e.relays).filter(([r, v]) => relayOk(v.status) && !j.relays.includes(r)),
          ...j.relays.map(r => [r, e.relays[r] ?? { status: 'pending' as const, attempts: 0 }] as const)]);
      }
      if (relink.servers) {
        j.servers = [...targets.servers];
        // A NIP-5D manifest names the Blossom servers its blobs are fetched from: this job's servers. Only unsigned
        // templates change, and an entry's contentHash is the asset's, so this never shows as MODIFIED.
        for (const e of j.entries) if (!e.signed) e.template = placed(e.template, j.servers, !!job.unlisted);
        for (const f of j.files) f.servers = Object.fromEntries([
          ...Object.entries(f.servers).filter(([s, v]) => serverOk(v.status) && !j.servers.includes(s)),
          ...j.servers.map(s => [s, f.servers[s] ?? { status: 'pending' as const }] as const)]);
      }
      const fallback: Fallback = {
        ...(relink.relays ? targets.fallback?.relays ? { relays: targets.fallback.relays } : {} : j.fallback?.relays ? { relays: j.fallback.relays } : {}),
        ...(relink.servers ? targets.fallback?.servers ? { servers: targets.fallback.servers } : {} : j.fallback?.servers ? { servers: j.fallback.servers } : {}),
      };
      j.fallback = fallback.relays || fallback.servers ? fallback : undefined;
      j.targetsResolved = true;
    });
  }

  private async uploadOne(job: Job, f: JobFile, server: string, signal: AbortSignal) {
    const { blossom } = this.deps;
    const set = (status: FileServerStatus, reason?: string) => this.change(job, () => { f.servers[server] = { status, reason }; });
    await this.pacer.run(server, 'server', async () => {
      await this.waitWhilePaused(job, signal);
      set('checking');
      if (await blossom.has(server, f.sha, signal)) { set('present'); return true; }
      const load = this.loaders.get(f.sha) ?? (async () => (await this.deps.loadFile?.(f.sha, f.from)));
      const bytes = await load();
      if (!bytes) { set('failed', 'file is no longer available here'); return true; }
      if (!this.permitFor(job, f.sha)) await this.renew(job, signal);
      const permit = this.permitFor(job, f.sha);
      if (!permit) { set('failed', 'upload not approved'); return true; }
      this.uploadBegan();
      set('uploading');
      let result: Awaited<ReturnType<BlossomClient['upload']>>;
      let sent = 0;
      const progress = (total: number) => {
        const n = Math.min(Math.max(total, 0), bytes.byteLength);
        if (n > sent) { this.meter.add(n - sent); sent = n; }
      };
      try {
        result = await blossom.upload(server, bytes, f.sha, f.mime, permit, signal, progress);
        // A client without progress events (or one that stopped short): the rest counts when the server accepted it.
        if (result.ok) progress(bytes.byteLength);
      } finally { this.uploadEnded(); }
      if (result.ok) { set('uploaded'); return true; }
      set('failed', result.reason);
      return !isRateLimited(result.reason);
    }, done => !done, signal);
  }

  private uploadBegan() {
    if (this.uploading++ > 0) return;
    this.meter.restart();
    const ms = this.deps.rateTickMs ?? 400;
    const every = this.deps.every ?? ((ms, fn) => { const t = setInterval(fn, ms); return () => clearInterval(t); });
    this.stopTick = every(ms, () => this.tickRate());
  }

  private uploadEnded() {
    if (--this.uploading > 0) return;
    this.stopTick?.(); this.stopTick = null;
    // STOP / sign-out emit before the aborted upload unwinds: publish the idle rate so the chip does not stick.
    if (this.publishedRate) { this.publishedRate = ''; this.state.set({ ...this.state.getState(), rate: 0 }); }
  }

  /** Decay the meter and publish the rate when its shown text changes: no job clone churn, no persist. */
  private tickRate() {
    if (!this.uploading) return;
    this.meter.add(0);
    const text = formatRate(this.rate);
    if (text === this.publishedRate) return;
    this.publishedRate = text;
    this.state.set({ ...this.state.getState(), rate: this.rate });
  }

  private sendEntry(job: Job, entry: JobEntry, signal: AbortSignal): Promise<void>[] {
    return job.relays.filter(r => !relayOk(entry.relays[r]?.status ?? 'pending')).map(async relay => {
      await this.pacer.run(relay, 'relay', async () => {
        await this.waitWhilePaused(job, signal);
        const slot = entry.relays[relay] ?? { status: 'pending', attempts: 0 };
        this.change(job, () => { entry.relays[relay] = { status: 'sending', attempts: slot.attempts + 1 }; });
        let result: PublishResult | undefined;
        try {
          const sent = this.deps.publish(entry.signed!, [relay]);
          const results = sent instanceof Promise ? await sent : await lastValueFrom(sent.pipe(toArray()));
          result = results.find(r => r.relay === relay) ?? results[0];
        } catch (error) {
          result = { relay, id: entry.signed!.id, status: 'failed', message: error instanceof Error ? error.message : String(error) };
        }
        const r = result ?? { relay, id: entry.signed!.id, status: 'failed' as const, message: 'no answer' };
        this.change(job, () => { entry.relays[relay] = { status: r.status, message: r.message, attempts: slot.attempts + 1 }; });
        return r;
      }, r => r.status === 'rejected' && isRateLimited(r.message), signal);
    });
  }

  private async record(job: Job) {
    const { ledger } = this.deps;
    const byAsset = new Map<string, JobEntry[]>();
    for (const e of job.entries) byAsset.set(e.assetKey, [...byAsset.get(e.assetKey) ?? [], e]);
    for (const [key, entries] of byAsset) {
      const last = entries[entries.length - 1]!;
      if (!last.signed) continue;
      const relays: LedgerRecord['relays'] = {};
      for (const url of job.relays) {
        // An asset made of several events is only on a relay if every one of its events is.
        const statuses = entries.map(e => e.relays[url]?.status ?? 'pending');
        const bad = statuses.find(s => s !== 'accepted');
        relays[url] = { status: (bad === 'sending' ? 'pending' : bad ?? 'accepted') as RelayStatus,
          message: entries.map(e => e.relays[url]?.message).find(Boolean) };
      }
      const servers: LedgerRecord['servers'] = {};
      for (const f of job.files.filter(f => f.assetKeys.includes(key))) {
        for (const s of job.servers) {
          const st = f.servers[s]?.status ?? 'pending';
          (servers[s] ??= {})[f.sha] = st === 'checking' || st === 'uploading' ? 'pending' : st;
        }
      }
      const t = last.template;
      const d = t.tags.find(x => x[0] === 'd')?.[1];
      const previous = ledger.get(key);
      await ledger.put(key, { coordinate: d !== undefined ? t.kind + ':' + t.pubkey + ':' + d : last.signed.id,
        eventId: last.signed.id, contentHash: last.contentHash, ...(job.unlisted ? { link: { key: job.unlisted.key, relays: job.relays.filter(r => relays[r]?.status === 'accepted').slice(0, 2) } } : {}), publishedAt: this.nowSeconds(), relays, servers,
        ignored: previous?.eventId === last.signed.id ? previous.ignored : [] });
    }
  }

  pause(id: string) { const job = this.jobs.get(id); if (job) this.change(job, j => { j.paused = true; }); }
  /** Resume a paused job. Refused (false) when the signed-in account is not the job's owner. */
  resume(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.owner !== this.account) return false;
    this.change(job, j => { j.paused = false; j.pausedBy = undefined; });
    this.wake();
    // A job stopped by sign-out has no run left: start it again (signed events go without a prompt).
    if (!finished(job.stage) && !this.running.has(id)) void this.start(id, { prompt: false });
    return true;
  }
  pauseAll() { this.paused = true; this.emit(); }
  /** Resume everything, including jobs paused by a sign-out of this same account. */
  resumeAll() {
    this.paused = false;
    for (const job of this.jobs.values()) if (job.pausedBy === 'sign-out' && job.owner === this.account) this.resume(job.id);
    this.emit(); this.wake();
  }

  /**
   * Sign-out: stop every run (no more signing, uploading or sending) and mark unfinished jobs paused. Nothing is
   * cancelled and signed events are kept (they are the owner's, already approved); only the owner can resume them.
   */
  suspend() {
    this.account = null;
    for (const job of this.jobs.values()) {
      if (finished(job.stage)) continue;
      this.aborts.get(job.id)?.abort(new DOMException('Signed out', 'AbortError'));
      this.change(job, j => {
        j.paused = true; j.pausedBy = 'sign-out';
        if (j.stage === 'signing') j.stage = 'needs-signature';
      });
    }
    this.wake();
  }

  /** The account signed in again (or another one did). Jobs stay paused; `resume` checks the owner. */
  setAccount(pubkey: string | null) { this.account = pubkey; }

  /**
   * RESEND: ask the signer again for the event it is waiting on. A remote signer (NIP-46) may have missed the request;
   * this sends a new one for the same unsigned event, so whichever answer comes first signs the same id. False when
   * the job is not waiting on a signature.
   */
  resend(jobId: string): boolean {
    const a = this.attempts.get(jobId);
    if (!a) return false;
    a.abort();
    return true;
  }

  /**
   * STOP / CANCEL. The job ends as `cancelled`: nothing more is signed, uploaded or sent, and any events signed so
   * far are discarded with it (a cancelled job is never persisted or restarted, so they could never be sent).
   */
  cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.aborts.get(id)?.abort(new DOMException('Cancelled', 'AbortError'));
    this.change(job, j => {
      j.stage = 'cancelled'; j.permits = [];
      for (const e of j.entries) delete e.signed;
    });
    this.wake();
  }

  /** Retry failed targets with the same signatures. */
  async retry(id: string) {
    const job = this.jobs.get(id);
    if (!job || this.running.has(id)) return this.settled(id);
    if (job.owner !== this.account) return;
    this.change(job, j => {
      j.error = undefined;
      for (const e of j.entries) for (const r of Object.values(e.relays)) if (!relayOk(r.status)) r.status = 'pending';
      for (const f of j.files) for (const s of Object.values(f.servers)) if (!serverOk(s.status)) { s.status = 'pending'; s.reason = undefined; }
      j.stage = 'queued';
    });
    return this.start(id);
  }

  /** Accept the current failures: PARTIAL assets become PUBLISHED with the refused targets noted. */
  async ignore(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    for (const key of new Set(job.entries.map(e => e.assetKey))) await this.deps.ledger.ignore(key);
    this.change(job, j => { if (j.stage === 'partial') j.stage = 'published'; });
  }

  /** Forget a finished job. */
  remove(id: string) {
    const job = this.jobs.get(id);
    if (!job || this.running.has(id)) return;
    this.jobs.delete(id);
    this.emit();
    void this.persist();
  }

  /** After a reload: fully signed jobs resume without asking; unsigned ones wait for approval. */
  async restore(): Promise<void> {
    const raw = await this.deps.storage.get(this.storageKey);
    if (!Array.isArray(raw)) return;
    for (const job of raw as Job[]) {
      if (this.jobs.has(job.id)) continue;
      job.permits ??= [];
      job.owner ??= this.deps.owner;
      job.targetsResolved ??= job.relays.length > 0 || job.servers.length > 0;
      for (const e of job.entries) for (const r of Object.values(e.relays)) if (r.status === 'sending') r.status = 'pending';
      for (const f of job.files) for (const s of Object.values(f.servers)) if (s.status === 'checking' || s.status === 'uploading') s.status = 'pending';
      job.resumed = finished(job.stage) ? 0 : job.files.reduce((n, f) => n + (Object.values(f.servers).some(s => serverOk(s.status)) ? f.size : 0), 0);
      this.jobs.set(job.id, job);
      if (finished(job.stage)) continue;
      if (job.entries.every(e => e.signed)) void this.start(job.id, { prompt: false });
      else job.stage = 'needs-signature';
    }
    this.emit();
  }
}

export function jobOutcome(job: Job): JobStage {
  const entryOk = (e: JobEntry) => Object.values(e.relays).some(r => relayOk(r.status));
  const fileOk = (f: JobFile) => Object.values(f.servers).some(s => serverOk(s.status));
  if (!job.entries.every(entryOk) || !job.files.every(fileOk)) return 'failed';
  const all = job.entries.every(e => Object.values(e.relays).every(r => relayOk(r.status)))
    && job.files.every(f => Object.values(f.servers).every(s => serverOk(s.status)));
  return all ? 'published' : 'partial';
}

function hostOf(url: string) {
  try { return new URL(url).host; } catch { return url; }
}

/**
 * Upload rate, smoothed: an exponential moving average of bytes per second with time constant `tauMs`, correct for
 * uneven sample spacing. `restart()` when uploads begin after a pause so idle time does not count.
 */
export class RateMeter {
  private v = 0;
  private pending = 0;
  private last: number;
  constructor(private readonly clock: Pick<Clock, 'now'>, private readonly tauMs = 2000) { this.last = clock.now(); }
  /** Bytes per second. */
  get value() { return this.v; }
  restart() { this.last = this.clock.now(); this.pending = 0; }
  add(bytes: number) {
    this.pending += bytes;
    const now = this.clock.now(), dt = now - this.last;
    if (dt <= 0) return this.v;
    const alpha = 1 - Math.exp(-dt / this.tauMs);
    this.v += alpha * (this.pending * 1000 / dt - this.v);
    this.pending = 0; this.last = now;
    return this.v;
  }
}

export { formatRate } from './store.ts';

export interface TargetLists {
  relays: readonly string[];
  servers: readonly string[];
  /** The account lookup (kinds 0/10002/10063 on the bootstrap and the account's write relays) finished. */
  settled?: boolean;
  /** Relays that answered that lookup to the end (EOSE), so a list missing there is missing, not late. */
  answered?: readonly string[];
}

export type ListState = 'found' | 'absent' | 'pending' | 'unknown';
const relayKey = (u: string) => u.trim().toLowerCase().replace(/\/+$/, '');

/**
 * Whether the account's relay list (10002) and Blossom list (10063) are there, known to be missing, still loading, or
 * unknowable (the lookup ended but no relay answered). Missing needs the whole lookup to have ended: a 10002 may come
 * from any relay asked, and a 10063 is only called missing if one of the account's own write relays answered (it may be
 * kept only there); with no 10002, if any relay answered.
 */
export function listStates(l: TargetLists): { relays: ListState; servers: ListState } {
  const answered = new Set((l.answered ?? []).map(relayKey));
  const relays: ListState = l.relays.length ? 'found' : !l.settled ? 'pending' : answered.size ? 'absent' : 'unknown';
  const servers: ListState = l.servers.length ? 'found' : !l.settled ? 'pending'
    : relays === 'found' ? l.relays.some(r => answered.has(relayKey(r))) ? 'absent' : 'unknown'
    : relays;
  return { relays, servers };
}

/**
 * Targets at send time: wait (until `timeoutMs` after the resolver was made, i.e. from sign-in) until the account's
 * relay list (10002) and Blossom list (10063) are each either found or known to be missing, then use them. A missing
 * list falls back (bootstrap relays, default servers) as `absent`; one still unknown at the deadline falls back as
 * `timeout`. Both are flagged so the Progress window can say which.
 */
export function targetResolver(o: {
  lists(): TargetLists;
  /** Turn the lists (maybe empty) into targets, filling empty ones from settings / defaults. */
  resolve(lists: TargetLists): { relays: string[]; servers: string[] };
  clock?: Clock;
  timeoutMs?: number;
  pollMs?: number;
}): (signal?: AbortSignal) => Promise<Targets> {
  const clock = o.clock ?? realClock;
  // The wait counts from the session start (the lists load from sign-in on), not from the first PUBLISH.
  const end = clock.now() + (o.timeoutMs ?? 15_000);
  return async signal => {
    const open = () => { const s = listStates(o.lists()); return s.relays === 'pending' || s.servers === 'pending'; };
    while (open() && clock.now() < end) await clock.sleep(o.pollMs ?? 100, signal);
    const lists = o.lists();
    const states = listStates(lists);
    const t = o.resolve(lists);
    const why = (s: ListState): FallbackReason | undefined => s === 'found' ? undefined : s === 'absent' ? 'absent' : 'timeout';
    const fallback: Fallback = { ...(why(states.relays) ? { relays: why(states.relays) } : {}), ...(why(states.servers) ? { servers: why(states.servers) } : {}) };
    return { relays: t.relays, servers: t.servers, ...(fallback.relays || fallback.servers ? { fallback } : {}) };
  };
}
