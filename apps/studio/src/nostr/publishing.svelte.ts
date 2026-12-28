/**
 * The publishing session: one per signed-in account. It starts by itself when an account is present (restored at
 * startup or signed in), owns the PublishQueue (restored from IndexedDB), the Ledger, Blossom and the signing review,
 * and mirrors everything the UI shows as Svelte state. Heavy code (queue, rxjs, nostr builders, project hashing)
 * is imported on first start only; this module's static imports are light (account state, pure derivations).
 *
 * The app calls `initPublishing({ project, busy })` once (App.svelte). Components read `publishing.*` and call its
 * actions. Nothing here signs without a prompt the person answered: batch requests wait in `publishing.batch`,
 * per-event reviews (one by one, permits outside a batch) in `publishing.review`.
 */
import { untrack } from 'svelte';
import type { Project } from '@wubl/engine';
import type { NostrEvent, ReviewDecision, ReviewRequest, Signing, UnsignedEvent } from '@wubl/nostr';
import { account, nostrSocial, nostrSettings, nostrSigning, setReview } from './account.svelte.ts';
import type { Asset } from './assets.ts';
import { chipOf, lanesOf, matrixOf, moduleState, planOf, presetState, projectState, sampleState, wouldSend, type Lanes, type Matrix, type Plan } from './derive.ts';
import { assetKey, lastSongKey, unlistedKey, type Ledger, type LedgerState } from './ledger.ts';
import type { LibraryLists, ProjectSources } from './project-assets.ts';
import type { BatchDecision, BatchRequest, BatchResponse, Job, PublishQueue, QueueState, SigningLike } from './queue.ts';
import type { ItemState } from './states.ts';
import { formatRate } from './store.ts';
import type { SelectableItem } from './selection.ts';
import { openId } from '../library.ts';
import type { BlobStore, Visibility } from './trees.ts';
import { releaseAudio } from './release-audio.svelte.ts';
import { settings } from '../settings/instance.ts';

export interface PublishingContext {
  /** The open project (reactive read: the session re-plans when it changes). */
  project(): Project;
  /** True while the transport plays or records: prompts become a toast and never take focus. */
  busy(): boolean;
  /** Where the project's modules, samples and presets live; default: the studio's own stores. */
  sources?: () => Promise<ProjectSources>;
  /** Everything this browser keeps (EVERYTHING OF MINE); default: the studio's own stores. */
  library?: () => Promise<LibraryLists>;
  /** Delay before re-planning after an edit (ms). */
  debounceMs?: number;
}

/** A batch approval waiting for the person (SignerPrompt A). Resolve it through `decide`. */
export interface PendingBatch { request: BatchRequest; resolve(decision: BatchResponse): void }
/** One signing review waiting for the person: one-by-one entries, or a permit outside a batch. Resolve through `answer`. */
export interface PendingReview { request: ReviewRequest; upload: boolean; resolve(decision: ReviewDecision): void }
/** DRY RUN: what PUBLISH would sign and send, unsigned. */
export interface DryRun { plan: Plan; events: { key: string; title: string; template: UnsignedEvent }[]; targets: { relays: string[]; servers: string[] } }

export type SessionStatus = 'off' | 'starting' | 'ready' | 'error';
const EMPTY: QueueState = { jobs: [], paused: false };

type Heavy = {
  queue: PublishQueue; ledger: Ledger;
  projectInput: typeof import('./project-assets.ts').projectInput;
  libraryInput: typeof import('./project-assets.ts').libraryInput;
  projectAssets: typeof import('./assets.ts').projectAssets;
  orderAssets: typeof import('./assets.ts').orderAssets;
  trees: typeof import('./trees.ts');
  release: typeof import('./release-plan.ts');
  /** Encrypted parts and manifests waiting to be uploaded. */
  staged: BlobStore;
  targets(): { relays: string[]; servers: string[] };
};

class Publishing {
  /** off: signed out or read-only; starting: loading the queue; ready; error (see `error`). */
  status = $state<SessionStatus>('off');
  error = $state<string | null>(null);
  owner = $state<string | null>(null);
  /** Mirror of the queue's state (jobs with per-target status). */
  queue = $state.raw<QueueState>(EMPTY);
  /** Mirror of the account's ledger: published records by asset key. */
  ledger = $state.raw<LedgerState>({});
  /** Batch prompts, oldest first; the SignerPrompt shows `batch` (the head). */
  prompts = $state.raw<PendingBatch[]>([]);
  /** The per-event review being asked now, if any. */
  review = $state.raw<PendingReview | null>(null);
  /** Session-only: approve upload permits without asking (the SignerPrompt checkbox). Never persisted. */
  skipUploadReview = $state(false);
  /** SIGN was pressed but the key is locked (passphrase) or the account is read-only: show the unlock step. */
  needsUnlock = $state(false);
  /** The open project's Publish review (null until planned). */
  plan = $state.raw<Plan | null>(null);
  planning = $state(false);
  /** Modules or samples the project uses that this browser no longer has. */
  missing = $state.raw<string[]>([]);
  /** The Publish window's scope: THIS SONG, or EVERYTHING OF MINE (every own draft / modified item in this browser). */
  scope = $state<'song' | 'mine'>('song');
  /** EVERYTHING OF MINE: the plan of every own item that would send (null until loaded). */
  minePlan = $state.raw<Plan | null>(null);
  loadingMine = $state(false);
  /** Who can open the song PUBLISH sends. An attribute of the song, not a publish state. */
  visibility = $state<Visibility>('public');
  /** Splitting and encrypting a song before it is queued. */
  preparing = $state(false);
  /** Last DRY RUN result, for the Publish window. */
  dry = $state.raw<DryRun | null>(null);
  /** UI flags. */
  publishOpen = $state(false);
  queueOpen = $state(false);
  progressJobId = $state<string | null>(null);

  private heavy: Heavy | null = null;
  /** The open project's assets as they are; `assets` is what PUBLISH offers of them at this visibility. */
  private all: Asset[] = [];
  private assets: Asset[] = [];
  private chosen = new Map<string, Visibility>();
  private live = '';
  /** The project `all`, `assets` and `plan` are about. */
  private plannedFor: string | null = null;
  private mineAssets: Asset[] = [];
  private ctx: PublishingContext | null = null;
  private stops: (() => void)[] = [];
  private signing: Signing | null = null;
  /** The account `signing` was made for (nostrSigning is per account). */
  private signingFor: string | null = null;
  private reviews: PendingReview[] = [];
  private gen = 0;
  private planRequest = 0;
  private timer?: ReturnType<typeof setTimeout>;

  /** The batch prompt to show now. */
  get batch(): PendingBatch | null { return this.prompts[0] ?? null; }
  /** Same as `batch` (the brief's name for the SignerPrompt's pending batch). */
  get pending(): PendingBatch | null { return this.batch; }
  /** Transport playing or recording: show prompts as a toast, never steal focus. */
  get busy(): boolean { return this.ctx?.busy() ?? false; }
  get lanes(): Lanes { return lanesOf(this.queue); }
  get chip() { return chipOf(this.queue); }
  /** Smoothed upload rate, bytes per second (0 when nothing uploads): the Queue lanes and the status chip. */
  get rate(): number { return this.queue.rate ?? 0; }
  /** "2.1 MB/s", or empty when idle. */
  get rateText(): string { return formatRate(this.queue.rate); }
  /** The plan's rows with what each depends on, for the Publish window's ticks (selection.ts). */
  get selectable(): SelectableItem[] {
    const mine = this.scope === 'mine';
    const deps = new Map((mine ? this.mineAssets : this.assets).map(a => [a.key, a.dependsOn]));
    return ((mine ? this.minePlan : this.plan)?.items ?? []).map(i => ({ key: i.key, kind: i.kind, title: i.title, send: i.send, dependsOn: deps.get(i.key) ?? [], files: i.files, events: i.events }));
  }
  /** The job the Progress window follows. */
  get progressJob(): Job | null { return this.queue.jobs.find(j => j.id === this.progressJobId) ?? null; }
  matrix(jobId: string): Matrix | null { const j = this.queue.jobs.find(x => x.id === jobId); return j ? matrixOf(j, this.ledger) : null; }
  moduleState(kind: string, parents: readonly string[] = []): ItemState { return moduleState(kind, this.ledger, this.queue, parents); }
  sampleState(id: string): ItemState { return sampleState(id, this.ledger, this.queue); }
  presetState(moduleKind: string, name: string): ItemState {
    const local = this.assets.find(a => a.key === assetKey.preset(moduleKind, name));
    return presetState(moduleKind, name, this.ledger, this.queue, local?.contentHash);
  }
  /** PROJECTS list: the open project uses its plan (so MODIFIED shows); others come from the ledger. */
  projectState(projectId: string): ItemState {
    if (this.plan && projectId === openId()) return this.plan.rollup.state;
    return projectState(projectId, this.ledger, this.queue);
  }
  /** A song file by the name the musician gave it: samples are stored under their hash. */
  fileName(path: string): string {
    void this.plan; // `all` is not reactive; it changes with the plan (after a reload the names arrive with it)
    const id = /^samples\/([0-9a-f]{64})\.wav$/.exec(path)?.[1];
    const name = id && this.all.find(a => a.key === assetKey.sample('sha256:' + id))?.title;
    return name ? name + '.wav' : path.split('/').at(-1)!;
  }
  /** Whether what a project has out (or last published) is unlisted. */
  isUnlisted(projectId: string): boolean { return lastSongKey(projectId, this.ledger).startsWith('unlisted:'); }
  /** The link of a project's unlisted song, once a relay has it. Holds the key: show it, never send or log it. */
  linkOf(projectId: string): string | null {
    const r = this.ledger[unlistedKey(assetKey.song(projectId))];
    if (!this.heavy || !r?.link?.relays.length) return null;
    const app = !account.desktop && /^https?:$/.test(location.protocol) ? location.origin + location.pathname : 'https://wubl.one/app/';
    return this.heavy.trees.unlistedLink(app, r.coordinate, r.link.relays, r.link.key);
  }

  /** Called once by the app. Starts and stops the session with the account, re-plans on edits. */
  init(ctx: PublishingContext): () => void {
    this.ctx = ctx;
    return $effect.root(() => {
      $effect(() => {
        const pk = account.pubkey, ro = account.readOnly;
        untrack(() => { if (pk && !ro) void this.start(pk); else if (this.status !== 'off') this.stop(); });
      });
      $effect(() => {
        ctx.project();
        // Sign-in already plans immediately. Only edits need the delayed refresh.
        untrack(() => { if (this.status === 'ready') this.schedule(); });
      });
    });
  }

  private async start(pubkey: string) {
    if (this.owner === pubkey && this.status !== 'off' && this.status !== 'error') return;
    this.stop();
    const gen = ++this.gen;
    this.owner = pubkey; this.status = 'starting'; this.error = null;
    try {
      const [{ PublishQueue }, { Ledger }, { sessionBlossom }, pa, assets, trees, client, settings, release] = await Promise.all([
        import('./queue.ts'), import('./ledger.ts'), import('./social-client.ts'), import('./project-assets.ts'), import('./assets.ts'), import('./trees.ts'),
        nostrSocial(), nostrSettings(), import('./release-plan.ts')]);
      if (gen !== this.gen) return;
      if (!client) throw new Error('No nostr client');
      const storage = pa.idbNostrKV();
      const ledger = await new Ledger(pubkey, storage).load();
      if (gen !== this.gen) return;
      const { targetResolver } = await import('./queue.ts');
      const targets = () => pa.resolveTargets(account, settings?.current);
      // At send time: wait until this account's 10002 / 10063 are found or known to be missing (at most 15 s from
      // sign-in), then use them; bootstrap relays / default servers only for a list that is missing or never loaded.
      const sendTargets = targetResolver({
        lists: () => account.pubkey === pubkey
          ? { relays: account.writeRelays, servers: account.servers, settled: account.listsSettled, answered: account.listsAnswered }
          : { relays: [], servers: [] },
        resolve: lists => pa.resolveTargets({ writeRelays: lists.relays, servers: lists.servers }, settings?.current),
      });
      const signer = (): SigningLike | null => {
        const s = this.signing, who = this.signingFor;
        return s && who ? { pubkey: who, sign: (e, o) => s.sign(e, o), uploadPermit: (h, o) => s.uploadPermit(h, o) } : null;
      };
      const queue = new PublishQueue({
        owner: pubkey, signing: signer, ledger, storage, targets: sendTargets, blossom: sessionBlossom(client),
        publish: (signed: NostrEvent, relays: string[]) => client.publish(signed, relays),
        prompt: request => this.ask(request),
        busy: () => this.busy,
        loadFile: (sha, from) => this.loadFile(sha, from),
      });
      const staged = trees.idbBlobs();
      this.heavy = { trees, release, staged, queue, ledger, targets, projectInput: pa.projectInput, libraryInput: pa.libraryInput, projectAssets: assets.projectAssets, orderAssets: assets.orderAssets };
      releaseAudio.onChange = () => this.arrange();
      this.stops.push(queue.subscribe(s => { this.queue = s; this.replan(); void this.sweep(); }), ledger.subscribe(s => { this.ledger = s; this.replan(); }));
      setReview(queue.review(this.uiReview));
      this.setSigning(await nostrSigning());
      if (gen !== this.gen) return;
      await queue.restore();
      if (gen !== this.gen) return;
      this.status = 'ready';
      void this.sweep();
      void this.refresh();
    } catch (e) {
      if (gen !== this.gen) return;
      this.status = 'error'; this.error = e instanceof Error ? e.message : String(e);
    }
  }

  /** Sign out or account switch: answer what is waiting (LATER / declined), drop mirrors. Persisted jobs stay. */
  private stop() {
    this.gen++;
    // Sign-out / switch: running jobs pause (nothing more is signed or sent); only this account can resume them.
    this.heavy?.queue.suspend();
    for (const p of this.prompts) p.resolve('later');
    for (const r of this.reviews) r.resolve({ approved: false });
    this.prompts = []; this.reviews = []; this.review = null;
    for (const s of this.stops.splice(0)) s();
    if (this.heavy) setReview(() => ({ approved: false }));
    clearTimeout(this.timer);
    this.planning = false;
    this.heavy = null; this.signing = null; this.signingFor = null; this.all = []; this.assets = []; this.chosen.clear(); this.plannedFor = null; this.visibility = 'public'; this.live = ''; this.mineAssets = []; this.minePlan = null; this.scope = 'song';
    this.status = 'off'; this.owner = null; this.queue = EMPTY; this.ledger = {}; this.plan = null; this.dry = null; this.missing = [];
    this.needsUnlock = false; this.skipUploadReview = false;
  }

  private setSigning(signing: Signing | null) { this.signing = signing; this.signingFor = signing ? account.pubkey : null; }

  private async ask(request: BatchRequest): Promise<BatchResponse> {
    // A permit renewal (no events) under the session's "skip upload-permit review" goes through without a prompt.
    if (!request.entries.length && request.permit && this.skipUploadReview) {
      const signing = await nostrSigning();
      if (signing) { this.setSigning(signing); return 'sign'; }
    }
    return new Promise(resolve => { this.prompts = [...this.prompts, { request, resolve }]; });
  }

  private readonly uiReview = (request: ReviewRequest, signal?: AbortSignal): ReviewDecision | Promise<ReviewDecision> => {
    const upload = request.event?.kind === 24242;
    if (upload && this.skipUploadReview) return { approved: true };
    return new Promise(resolve => {
      const entry: PendingReview = { request, upload, resolve: d => { this.reviews = this.reviews.filter(r => r !== entry); this.review = this.reviews[0] ?? null; resolve(d); } };
      signal?.addEventListener('abort', () => entry.resolve({ approved: false }), { once: true });
      this.reviews = [...this.reviews, entry];
      this.review ??= entry;
    });
  };

  /** The last file read for its chunks: a long recording is decoded once, not once per chunk. */
  private whole: { x: string; bytes: Promise<Uint8Array | undefined> } | null = null;
  private async loadFile(sha: string, from?: { x: string; offset: number }): Promise<Uint8Array | undefined> {
    const h = this.heavy;
    if (from && h) {
      if (this.whole?.x !== from.x) this.whole = { x: from.x, bytes: this.loadFile(from.x) };
      return (await this.whole.bytes)?.slice(from.offset, from.offset + h.trees.CHUNK);
    }
    const kept = await h?.staged.get(sha);
    if (kept) return kept;
    const find = () => this.all.flatMap(a => a.files).find(x => x.sha256 === sha);
    if (!find()) await this.refresh();
    return find()?.load();
  }

  /** Delete prepared parts no unfinished job needs any more. Runs when the set of such jobs changes. */
  private async sweep() {
    const h = this.heavy;
    if (!h || this.status !== 'ready' || this.preparing) return;
    const jobs = this.queue.jobs.filter(j => j.stage !== 'published' && j.stage !== 'cancelled'), live = 'jobs:' + jobs.map(j => j.id).join();
    if (live === this.live) return;
    this.live = live;
    const need = new Set(jobs.flatMap(j => j.files.filter(f => f.staged).map(f => f.sha)));
    const gone = (await h.staged.keys()).filter(k => !need.has(k));
    if (!this.preparing && this.live === live) await h.staged.delete(gone);
  }

  /** PUBLIC or UNLISTED for the open song. Remembered for the session; a song last published unlisted starts unlisted. */
  setVisibility(v: Visibility) {
    const id = openId();
    if (id) this.chosen.set(id, v);
    this.arrange();
  }
  private arrange() {
    const h = this.heavy, id = openId();
    if (!h || !id) return;
    const key = assetKey.song(id), open = this.ledger[key], secret = this.ledger[h.trees.unlistedKey(key)];
    this.visibility = this.chosen.get(id) ?? (secret && (!open || secret.publishedAt > open.publishedAt) ? 'unlisted' : 'public');
    releaseAudio.open(id);
    this.assets = h.release.planAudio(releaseAudio, h.trees.arrange(this.all, this.visibility), this.who(h));
    this.dry = null;
    this.plan = planOf(this.assets, this.ledger, this.queue);
  }

  private who(h: Heavy) { return { artist: account.profile.name || (account.npub ? account.npub.slice(0, 12) + '…' : 'wubl'), servers: () => h.targets().servers, defaultLicense: String(settings.get('sharing.default_license')) }; }
  private replan() {
    if (this.assets.length) this.plan = planOf(this.assets, this.ledger, this.queue);
    if (this.mineAssets.length) this.minePlan = planOf(this.mineAssets, this.ledger, this.queue);
  }

  /**
   * EVERYTHING OF MINE: the open song's items plus every local module (latest version per lineage), sample and user
   * preset kept here, keeping only those that would send (draft, modified, partial, failed). Never built-in or
   * someone else's.
   */
  async loadMine(): Promise<Plan | null> {
    const h = this.heavy, ctx = this.ctx;
    if (!h || !ctx) return null;
    const gen = this.gen;
    this.loadingMine = true;
    try {
      await this.refresh();
      const [sources, lists] = await Promise.all([(ctx.sources ?? defaultSources)(), (ctx.library ?? defaultLibrary)()]);
      const lib = (await h.projectAssets(await h.libraryInput(sources, lists))).filter(a => a.kind !== 'song');
      if (gen !== this.gen) return null;
      const byKey = new Map<string, Asset>();
      // The song's own version wins. An unlisted song is published from THIS SONG only, and its clips would name it.
      for (const a of [...lib, ...(this.visibility === 'unlisted' ? [] : this.assets)]) byKey.set(a.key, a);
      this.mineAssets = [...byKey.values()].filter(a => wouldSend(a, this.ledger));
      this.minePlan = planOf(this.mineAssets, this.ledger, this.queue);
      return this.minePlan;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      return null;
    } finally { this.loadingMine = false; }
  }

  setScope(scope: 'song' | 'mine') { this.scope = scope; if (scope === 'mine') void this.loadMine(); }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.refresh(); }, this.ctx?.debounceMs ?? 1500);
  }

  /** Re-enumerate the open project's assets (hashes new files in chunks; sample hashes are cached). */
  async refresh(): Promise<Plan | null> {
    const h = this.heavy, ctx = this.ctx, id = openId();
    if (!h || !ctx || !id) return null;
    // This plan includes pending edits. An older lookup must not dismiss its preview.
    clearTimeout(this.timer);
    const request = ++this.planRequest;
    const current = () => h === this.heavy && request === this.planRequest && openId() === id;
    // Another project's rows must not stay up while this one is planned: PUBLISH would ask for items that are gone.
    if (this.plannedFor !== id) { this.plannedFor = id; this.all = []; this.assets = []; this.plan = null; this.dry = null; this.error = null; }
    this.planning = true;
    try {
      const sources = await (ctx.sources ?? defaultSources)();
      const input = await h.projectInput(ctx.project(), id, sources);
      const assets = await h.projectAssets(input);
      if (!current()) return null;
      this.all = assets; this.missing = input.missing;
      this.arrange();
      return this.plan;
    } catch (e) {
      if (current()) this.error = e instanceof Error ? e.message : String(e);
      return null;
    } finally { if (request === this.planRequest) this.planning = false; }
  }

  /** Open the Publish review (⌘⇧P, FILE › Publish…, the header chip). Plans the project now. */
  openPublish() { this.publishOpen = true; this.dry = null; void (this.scope === 'mine' ? this.loadMine() : this.refresh()); }
  closePublish() { this.publishOpen = false; }
  openQueue() { this.queueOpen = true; }
  closeQueue() { this.queueOpen = false; }
  toggleQueue() { this.queueOpen = !this.queueOpen; }
  openProgress(jobId: string) { this.progressJobId = jobId; }
  /** HIDE · KEEPS GOING. */
  closeProgress() { this.progressJobId = null; }

  /** DRY RUN: the plan and the exact unsigned events PUBLISH would ask to sign, in send order. Signs nothing. */
  async dryRun(keys?: ReadonlySet<string>): Promise<DryRun | null> {
    const h = this.heavy, owner = this.owner;
    const plan = await this.refresh();
    if (!h || !owner || !plan) return null;
    const createdAt = Math.floor(Date.now() / 1000);
    const pool = this.scope === 'mine' ? this.mineAssets : this.assets;
    // Trees are built for real, but nothing is kept: an unlisted song gets another key when it is published.
    const ready = await h.trees.withTrees(h.orderAssets(pool).filter(a => wouldSend(a, this.ledger) && (!keys || keys.has(a.key))), { ...h.trees.memoryBlobs(), put: async () => {} });
    const targets = h.targets();
    const { checkModuleTarget, placePublication } = await import('./publication-target.ts');
    const events = ready.flatMap(a => a.build(owner, createdAt).map(event => {
      const template = placePublication(event, targets.servers, !!a.unlisted);
      checkModuleTarget(a.key, template);
      return { key: a.key, title: a.title, template };
    }));
    this.dry = { plan, events, targets };
    return this.dry;
  }

  /**
   * PUBLISH: queue the open project's changed assets (only `keys` when given: the Publish window's ticked rows, locked
   * parts included); the batch prompt follows. Opens the Progress window on it.
   */
  async publish(keys?: ReadonlySet<string>): Promise<Job | null> {
    const h = this.heavy, id = openId();
    if (!h || !id) return null;
    if (!(await this.refresh())) return null;
    const pool = this.scope === 'mine' ? this.mineAssets : this.assets;
    const assets = keys ? pool.filter(a => keys.has(a.key)) : pool;
    if (!assets.length) return null;
    const songKey = assetKey.song(id), hasSong = assets.some(a => a.kind === 'song');
    const name = this.ctx?.project().name || 'untitled';
    const title = this.scope === 'mine' ? `everything of mine · ${assets.length} item${assets.length === 1 ? '' : 's'}`
      : !keys || hasSong ? name : `${name} · ${assets.length} part${assets.length === 1 ? '' : 's'}`;
    this.preparing = true; this.error = null;
    try {
      const ready = await h.release.prepareAudio(releaseAudio, { pool, chosen: assets.filter(a => wouldSend(a, this.ledger)), ledger: this.ledger, store: h.staged, who: this.who(h) });
      const job = await h.queue.enqueue({ title, projectKey: songKey, assets: await h.trees.withTrees(ready, h.staged) });
      this.progressJobId = job.id;
      return job;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      return null;
    } finally { this.preparing = false; this.live = ''; }
  }

  /**
   * Answer the batch prompt (head of `prompts`). SIGN needs a usable signer: when the key is locked or read-only,
   * the prompt stays and `needsUnlock` turns on (returns false). `oneByOne` sends each event to `review` instead.
   */
  async decide(decision: BatchDecision, opts: { oneByOne?: boolean; skipUploads?: boolean } = {}): Promise<boolean> {
    const head = this.prompts[0];
    if (!head) return false;
    if (decision === 'sign') {
      const signing = await nostrSigning();
      if (this.prompts[0] !== head) return false; // Cancel or sign-out while asking for the key.
      if (!signing) { this.needsUnlock = true; return false; }
      this.setSigning(signing); this.needsUnlock = false;
      if (opts.skipUploads !== undefined) this.skipUploadReview = opts.skipUploads;
    }
    this.prompts = this.prompts.filter(p => p !== head);
    // The queue may ask the signer before its next UI snapshot shows the signing stage.
    head.resolve(decision === 'sign' && opts.oneByOne ? 'one-by-one' : decision);
    return true;
  }

  /** Answer the per-event review shown now. `skipUploads` sets the session flag for later permits. */
  answer(approved: boolean, opts: { skipUploads?: boolean } = {}) {
    if (opts.skipUploads !== undefined) this.skipUploadReview = opts.skipUploads;
    this.review?.resolve({ approved });
  }

  /** Ask again for a job left in NEEDS SIGNATURE (LATER, or unsigned after a reload). */
  sign(jobId: string) { return this.heavy?.queue.start(jobId); }
  retry(jobId: string) { return this.heavy?.queue.retry(jobId); }
  /** IGNORE AND FINISH: PARTIAL becomes PUBLISHED with the refused targets noted. */
  ignore(jobId: string) { return this.heavy?.queue.ignore(jobId); }
  pause(jobId: string) { this.heavy?.queue.pause(jobId); }
  resume(jobId: string) { this.heavy?.queue.resume(jobId); }
  cancel(jobId: string) {
    for (const p of this.prompts.filter(x => x.request.jobId === jobId)) p.resolve('later');
    this.prompts = this.prompts.filter(x => x.request.jobId !== jobId);
    this.heavy?.queue.cancel(jobId);
  }
  /** RESEND: ask the signer again for the event a job is waiting on (see Queue.resend). */
  resend(jobId: string): boolean { return this.heavy?.queue.resend(jobId) ?? false; }
  remove(jobId: string) { this.heavy?.queue.remove(jobId); if (this.progressJobId === jobId) this.progressJobId = null; }
  pauseAll() { this.heavy?.queue.pauseAll(); }
  resumeAll() { this.heavy?.queue.resumeAll(); }
}

async function defaultLibrary(): Promise<LibraryLists> {
  const [modules, samples, presets] = await Promise.all([import('../modules.ts'), import('../samples.ts'), import('../presets.ts')]);
  return { modules: await modules.listLocalModules(), samples: (await samples.listSamples()).map(s => s.id), presetKinds: presets.presetKinds() };
}

async function defaultSources(): Promise<ProjectSources> {
  const [modules, samples, presets, roles, devices, wavs, prefs] = await Promise.all([import('../modules.ts'), import('../samples.ts'), import('../presets.ts'), import('./roles.ts'), import('../generated/devices.ts'), import('./wav-files.ts'), import('../settings/instance.ts')]);
  const builtIn = new Map(devices.BUNDLED_DEVICES.map(d => [d.id, d.role]));
  return { loadModule: modules.loadLocalModule, addressCopy: (address, pin) => modules.loadAddressCopy(address, pin?.eventId),
    getSample: samples.getSample, sampleInfo: samples.sampleInfo, measureWav: wavs.measureWav, wavBytes: wavs.wavBytes, userPresets: presets.userPresets,
    defaultLicense: String(prefs.settings.get('sharing.default_license')),
    role: kind => builtIn.get(kind) ?? roles.rememberedRole(kind) };
}

export type { Publishing };
/** The one publishing session. */
export const publishing = new Publishing();
/** Wire the session to the studio (App.svelte, once): `initPublishing({ project: () => store.project, busy: () => store.playing || store.openTakes.length > 0 })` (`rec` is the record mode switch, `openTakes` the takes being recorded). */
export const initPublishing = (ctx: PublishingContext) => publishing.init(ctx);
