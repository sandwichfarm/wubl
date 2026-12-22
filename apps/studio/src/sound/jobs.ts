/**
 * Sound commissioning (issue #69): commissions and their candidates.
 *
 * A commission is one brief sent to one provider. It moves through
 *
 *   awaiting_approval → queued → generating → downloading → analysing → ready | partially_completed
 *
 * or ends failed, cancelled or expired. Each delivered sound becomes a candidate: stored in the sample store
 * (content addressed, deduplicated, measured like any sample) but marked as a candidate, so the library does not
 * list it until it is adopted. Rejected and expired candidates are deleted unless something still refers to them.
 *
 * Commissions belong to the project that started them (`project`) and are kept in this browser profile (never in
 * the project file, never with credentials). Nothing here changes a project: adopting puts a sample in the
 * library; mapping it onto a track is a separate, undoable project edit (sound/studio.ts).
 *
 * Generation runs off the agent's turn: `commission` returns at once with the job id, a bounded queue runs jobs in
 * the background, and finished jobs raise events the agent receives with its next tool result (no polling).
 */
import { durationOf, promptOf, soundsIn, type SoundBrief } from './brief.ts';
import { DecodeError } from './codec.ts';
import { estimateRequest, sendRequest } from './dispatch.ts';
import { decide, type Actor, type Mode, type SoundSettings } from './policy.ts';
import { feasibility, type Feasibility, type GeneratedAudio, type LicenceInfo, type SoundCapabilities, type SoundEstimate, type SoundProvider, type SoundRequest } from './provider.ts';
import type { Extra, Validation } from './validate.ts';
import type { Traits } from '../analysis/sample.ts';

export type CommissionStatus = 'draft' | 'awaiting_approval' | 'queued' | 'generating' | 'downloading' | 'analysing' | 'ready' | 'partially_completed' | 'failed' | 'cancelled' | 'expired';
export const ACTIVE: ReadonlySet<CommissionStatus> = new Set(['awaiting_approval', 'queued', 'generating', 'downloading', 'analysing']);
export const SETTLED: ReadonlySet<CommissionStatus> = new Set(['ready', 'partially_completed', 'failed', 'cancelled', 'expired']);

export type CandidateStatus = 'ready' | 'shortlisted' | 'adopted' | 'rejected' | 'failed' | 'expired';
export type FailureKind = 'provider' | 'download' | 'decode' | 'validation' | 'timeout' | 'permission' | 'interrupted' | 'storage';

/** How a refinement was made: never claims more than the provider can do. */
export type RefineMethod = 'audio-conditioned' | 'seeded-regeneration' | 'prompt-only' | 'correction';

export interface Candidate {
  readonly id: string;
  readonly commission: string;
  status: CandidateStatus;
  /** The stored sample (sha256:…), absent when it failed. */
  sample?: string;
  readonly index: number;
  readonly seed?: number;
  readonly model?: string;
  readonly zone?: { readonly root: number; readonly velocity: number; readonly rr: number };
  /** The candidate this one was refined or corrected from. */
  readonly parent?: string;
  readonly method?: RefineMethod;
  /** What changed, in words (a refinement's instruction or a correction's ops). */
  readonly note?: string;
  error?: { readonly kind: FailureKind; readonly message: string };
  traits?: Traits;
  extra?: Extra;
  validation?: Validation;
  /** The library sample it became when adopted (the same id, kept for clarity). */
  adopted_as?: string;
}

export interface Commission {
  readonly id: string;
  /** The project that started it ('unsaved' until the song is kept as a project). */
  readonly project: string;
  readonly by: Actor;
  readonly provider: string;
  readonly brief: SoundBrief;
  /** Exactly what was (or will be) sent: the musician can inspect it before approving. */
  readonly sent: { readonly prompt: string; readonly negative: string | null; readonly count: number; readonly duration_seconds: number; readonly seed: number; readonly audio: boolean };
  readonly idempotency_key: string;
  readonly fingerprint: string;
  status: CommissionStatus;
  readonly created: number;
  updated: number;
  estimate: SoundEstimate | null;
  readonly feasibility: Feasibility;
  readonly licence: LicenceInfo;
  approval?: { readonly reason: string; readonly unknownCost: boolean; approved?: { readonly by: Actor; readonly at: number; readonly auto?: true } };
  provider_job?: string;
  progress?: { completed: number; requested: number };
  /** For a refinement: the candidate refined, how, and why. */
  readonly parent?: { readonly candidate: string; readonly commission: string; readonly method: RefineMethod; readonly instruction: string; readonly preserve: readonly string[] };
  readonly depth: number;
  candidates: Candidate[];
  error?: { readonly kind: FailureKind; readonly message: string };
  attempts: number;
  /** Cost actually committed (the estimate once submitted; providers do not report the final charge). */
  committed?: { readonly cost: number; readonly unit: string };
}

/** Everything the manager needs from the studio, injected so tests run with stand-ins. */
export interface Deps {
  readonly providers: () => readonly SoundProvider[];
  readonly settings: () => SoundSettings;
  readonly mode: () => Mode;
  readonly project: () => string;
  readonly now: () => number;
  /** Decode a delivered file to studio PCM (throws DecodeError). */
  readonly decode: (a: GeneratedAudio) => Promise<Float32Array>;
  /** Store PCM as a candidate sample; returns its id or why not. */
  readonly store: (pcm: Float32Array, name: string, c: { commission: string; candidate: string }) => Promise<{ ok: true; id: string } | { ok: false; reason: string }>;
  /** Measure a stored candidate. */
  readonly measure: (sample: string, brief: SoundBrief) => Promise<{ traits: Traits; extra: Extra; validation: Validation } | null>;
  /** Delete a candidate's sample if nothing refers to it; returns whether it went. */
  readonly drop: (sample: string) => Promise<boolean>;
  /** Turn a candidate into a library sample with provenance. */
  readonly adopt: (c: Commission, cand: Candidate, name: string) => Promise<{ ok: true; id: string } | { ok: false; reason: string }>;
  readonly persist: (list: readonly Commission[]) => void;
  readonly notify: (e: SoundEvent) => void;
  /** Wait (for polling and backoff); tests make it instant. */
  readonly sleep: (ms: number) => Promise<void>;
  /** Reference audio (WAV) for conditioning, when a brief asks for it. */
  readonly referenceWav?: (sample: string) => Promise<Uint8Array | null>;
}

export interface SoundEvent { readonly job: string; readonly project: string; readonly by: Actor; readonly status: CommissionStatus; readonly summary: string; readonly at: number }

export class SoundError extends Error {}

const pad = (n: number) => String(n).padStart(2, '0');
const hash = (s: string): string => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
/** The same request to the same provider within this long is a duplicate (unless forced). */
const DUPLICATE_MS = 15 * 60 * 1000;
const POLL_MS = [250, 500, 1000, 2000, 4000];

export interface CommissionOptions {
  readonly provider?: string;
  readonly actor: Actor;
  /** The musician approved the estimate shown (the GENERATE button), or approves now. */
  readonly approved?: boolean;
  /** Commission again even if the same request is running or just finished. */
  readonly force?: boolean;
  /** Check feasibility and estimate if permitted. No job is submitted or stored. */
  readonly draft?: boolean;
  readonly parent?: Commission['parent'];
  readonly depth?: number;
  readonly refineSeed?: number | null;
  readonly conditioning?: Uint8Array;
}

export class Commissions {
  list: Commission[] = [];
  private running = new Map<string, AbortController>();
  private queue: string[] = [];
  private events: SoundEvent[] = [];
  private seq = 0;
  private capsCache = new Map<string, SoundCapabilities>();

  constructor(private readonly d: Deps, initial: readonly Commission[] = []) {
    this.list = initial.map((c) => ({ ...c, candidates: c.candidates.map((x) => ({ ...x })) }));
    for (const c of this.list) { const n = Number(c.id.slice(4)); if (Number.isFinite(n)) this.seq = Math.max(this.seq, n); }
  }

  get(id: string): Commission | undefined { return this.list.find((c) => c.id === id); }
  candidate(id: string): { c: Commission; cand: Candidate } | null {
    for (const c of this.list) { const cand = c.candidates.find((x) => x.id === id); if (cand) return { c, cand }; }
    return null;
  }

  async providerCaps(id: string): Promise<SoundCapabilities> {
    const p = this.provider(id);
    const hit = this.capsCache.get(id);
    if (hit) return hit;
    const caps = await p.capabilities();
    this.capsCache.set(id, caps);
    return caps;
  }
  forgetCaps(): void { this.capsCache.clear(); }

  provider(id: string): SoundProvider {
    const p = this.d.providers().find((x) => x.id === id);
    if (!p) throw new SoundError(`no provider "${id}": ${this.d.providers().map((x) => x.id).join(', ') || 'none configured'}`);
    return p;
  }

  /** The best enabled provider for a brief: free and local first, then whatever can do it. */
  async pick(brief: SoundBrief): Promise<{ provider: string; caps: SoundCapabilities; feas: Feasibility } | { provider: null; why: string[] }> {
    const s = this.d.settings();
    const why: string[] = [];
    const ok: { provider: string; caps: SoundCapabilities; feas: Feasibility; score: number }[] = [];
    for (const p of this.d.providers()) {
      if (!s.enabled[p.id]) { why.push(`${p.id}: not enabled`); continue; }
      let caps: SoundCapabilities;
      try { caps = await this.providerCaps(p.id); } catch (e) { why.push(`${p.id}: ${e instanceof Error ? e.message : String(e)}`); continue; }
      if (caps.execution === 'remote' && (s.local_only || !s.allow_remote)) { why.push(`${p.id}: remote generation is not allowed`); continue; }
      const feas = feasibility(brief, caps);
      if (!feas.ok) { why.push(`${p.id}: ${feas.blockers.join('; ')}`); continue; }
      const guaranteed = feas.items.filter((x) => x.outcome === 'guaranteed').length;
      ok.push({ provider: p.id, caps, feas, score: guaranteed * 2 + (caps.cost === 'free' ? 1 : 0) + (caps.features.text_to_audio === 'native' ? 3 : 0) });
    }
    ok.sort((a, b) => b.score - a.score);
    return ok[0] ? { provider: ok[0].provider, caps: ok[0].caps, feas: ok[0].feas } : { provider: null, why };
  }

  private spent(project: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const c of this.list) if (c.project === project && c.committed) out[c.committed.unit] = (out[c.committed.unit] ?? 0) + c.committed.cost;
    return out;
  }

  /** Make the request a provider will receive. */
  requestOf(brief: SoundBrief, key: string, extra: { seed?: number; refine?: SoundRequest['refine']; conditioning?: Uint8Array; promptExtra?: readonly string[] } = {}): SoundRequest {
    const { prompt, negative } = promptOf(brief, extra.promptExtra ?? []);
    return {
      brief, prompt, negative, count: soundsIn(brief), duration_seconds: durationOf(brief),
      seed: extra.seed ?? brief.seed ?? (parseInt(hash(key), 36) & 0x7fffffff), idempotency_key: key,
      ...(extra.conditioning ? { conditioning: { wav: extra.conditioning, strength: 0.5 } } : {}),
      ...(extra.refine ? { refine: extra.refine } : {}),
    };
  }

  /**
   * Check, estimate, apply the rules and (unless a draft) queue a commission. Returns the commission, possibly
   * awaiting approval, or a duplicate's existing record.
   */
  async commission(brief: SoundBrief, o: CommissionOptions & { promptExtra?: readonly string[] }): Promise<{ commission: Commission; duplicate?: true; draft?: true }> {
    let providerId = o.provider && o.provider !== 'auto' ? o.provider : null;
    let caps: SoundCapabilities, feas: Feasibility;
    if (!providerId) {
      const p = await this.pick(brief);
      if (p.provider === null) throw new SoundError(`no provider can make this: ${p.why.join('; ') || 'none configured'}`);
      providerId = p.provider; caps = p.caps; feas = p.feas;
    } else {
      caps = await this.providerCaps(providerId);
      feas = feasibility(brief, caps);
      if (!feas.ok) throw new SoundError(`${providerId} cannot make this: ${feas.blockers.join('; ')}`);
    }
    const project = this.d.project();
    const fingerprint = hash(JSON.stringify([providerId, brief, o.parent?.candidate ?? null, o.parent?.instruction ?? null]));
    if (!o.force && !o.draft) {
      const dup = this.list.find((c) => c.fingerprint === fingerprint && c.project === project && (ACTIVE.has(c.status) || ((c.status === 'ready' || c.status === 'partially_completed') && this.d.now() - c.created < DUPLICATE_MS)));
      if (dup) return { commission: dup, duplicate: true };
    }
    // A draft (an estimate) never takes a job number.
    const id = o.draft ? 'snd_draft' : `snd_${pad(++this.seq).padStart(4, '0')}`;
    const key = `${id}-${fingerprint}-${this.d.now().toString(36)}`;
    const req = this.requestOf(brief, key, { ...(o.refineSeed !== undefined && o.parent ? { refine: { seed: o.refineSeed, instruction: o.parent.instruction, preserve: o.parent.preserve } } : {}), ...(o.conditioning ? { conditioning: o.conditioning } : {}), ...(o.promptExtra ? { promptExtra: o.promptExtra } : {}) });
    const estimate = await estimateRequest({ provider: this.provider(providerId), request: req, caps, settings: this.d.settings() });
    const s = this.d.settings();
    const decision = decide(s, {
      actor: o.actor, mode: o.draft ? 'assist' : this.d.mode(), provider: providerId, caps, estimate, count: req.count, seconds: req.duration_seconds,
      sendsAudio: !!req.conditioning, spent: this.spent(project), refinementDepth: o.depth ?? 0,
    });
    const now = this.d.now();
    const c: Commission = {
      id, project, by: o.actor, provider: providerId, brief,
      sent: { prompt: req.prompt, negative: req.negative, count: req.count, duration_seconds: req.duration_seconds, seed: req.seed, audio: !!req.conditioning },
      idempotency_key: key, fingerprint, status: o.draft ? 'draft' : 'queued', created: now, updated: now, estimate, feasibility: feas, licence: caps.licence,
      depth: o.depth ?? 0, candidates: [], attempts: 0, ...(o.parent ? { parent: o.parent } : {}),
    };
    if (o.draft) return { commission: c, draft: true };
    if (!decision.allow) throw new SoundError(decision.reason);
    if (decision.approval) {
      c.approval = { ...decision.approval };
      // The musician pressing GENERATE after seeing the estimate is the approval; an agent cannot approve for them.
      if (o.approved && o.actor === 'you') c.approval.approved = { by: 'you', at: now };
      // The musician's standing approval (their setting; no tool can change it).
      else if (s.auto_approve) c.approval.approved = { by: 'you', at: now, auto: true };
      else c.status = 'awaiting_approval';
    }
    this.pending.set(c.id, req);
    this.list.unshift(c);
    this.save();
    if (c.status === 'queued') this.enqueue(c.id);
    return { commission: c };
  }

  /** Requests waiting to be sent (kept in memory: they may hold reference audio). */
  private pending = new Map<string, SoundRequest>();

  /** The musician approves a commission waiting for it. Agents cannot (the tool refuses). */
  approve(id: string): Commission {
    const c = this.must(id);
    if (c.status !== 'awaiting_approval') throw new SoundError(`${id} is ${c.status}, not awaiting approval`);
    c.approval = { ...c.approval!, approved: { by: 'you', at: this.d.now() } };
    c.status = 'queued';
    this.touch(c);
    this.enqueue(c.id);
    return c;
  }

  private must(id: string): Commission {
    const c = this.get(id);
    if (!c) throw new SoundError(`no commission "${id}"`);
    return c;
  }

  private enqueue(id: string): void {
    if (!this.queue.includes(id)) this.queue.push(id);
    this.pump();
  }

  private pump(): void {
    const max = Math.max(1, this.d.settings().max_concurrent);
    while (this.running.size < max && this.queue.length) {
      const id = this.queue.shift()!;
      const c = this.get(id);
      if (!c || c.status !== 'queued') continue;
      const ac = new AbortController();
      this.running.set(id, ac);
      void this.run(c, ac).finally(() => { this.running.delete(id); this.pump(); });
    }
  }

  /** Resolves when nothing is queued or running (tests and the e2e demo wait on it). */
  async idle(): Promise<void> {
    while (this.running.size || this.queue.length) await new Promise((r) => setTimeout(r, 10));
  }

  /** Wait for one commission to settle (or `ms` to pass). */
  async settle(id: string, ms: number): Promise<Commission> {
    const end = this.d.now() + ms;
    const c = this.must(id);
    while (!SETTLED.has(c.status) && c.status !== 'awaiting_approval' && this.d.now() < end) await new Promise((r) => setTimeout(r, 25));
    return c;
  }

  private touch(c: Commission): void { c.updated = this.d.now(); this.save(); }
  private save(): void { this.d.persist(this.list); }

  private fail(c: Commission, kind: FailureKind, message: string): void {
    c.status = 'failed';
    c.error = { kind, message };
    this.touch(c);
    this.emit(c, `failed (${kind}): ${message}`);
  }

  private emit(c: Commission, summary: string): void {
    const e: SoundEvent = { job: c.id, project: c.project, by: c.by, status: c.status, summary, at: this.d.now() };
    if (c.by === 'agent') this.events.push(e);
    this.d.notify(e);
  }

  /** Events for the agent since it last asked (completion, failure). */
  drainEvents(): SoundEvent[] { const e = this.events; this.events = []; return e; }

  private async run(c: Commission, ac: AbortController): Promise<void> {
    const p = this.provider(c.provider);
    const s = this.d.settings();
    const deadline = this.d.now() + s.timeout_seconds * 1000;
    let req = this.pending.get(c.id);
    if (!req) {
      // Recovered after a reload: rebuild what was sent (reference audio is not kept, so it is re-read when allowed).
      const cond = c.sent.audio && c.brief.reference_sample && this.d.referenceWav ? await this.d.referenceWav(c.brief.reference_sample) : null;
      req = { ...this.requestOf(c.brief, c.idempotency_key, { seed: c.sent.seed, ...(cond ? { conditioning: cond } : {}) }), prompt: c.sent.prompt, negative: c.sent.negative };
    }
    // Submit once. A retry here could charge twice, so only a provider that never charged (free, or said so) is retried.
    if (!c.provider_job) {
      c.status = 'generating';
      c.attempts++;
      this.touch(c);
      const caps = await this.providerCaps(c.provider).catch(() => null);
      const retries = caps?.cost === 'free' ? 2 : 0;
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await sendRequest({ provider: p, request: req, settings: this.d.settings(), caps }, ac.signal, c.parent?.candidate);
          if (!result.job) {
            this.pending.delete(c.id);
            this.fail(c, 'permission', result.denied);
            return;
          }
          c.provider_job = result.job.id;
          if (c.estimate?.cost != null) c.committed = { cost: c.estimate.cost, unit: c.estimate.unit };
          this.touch(c);
          break;
        } catch (e) {
          if (ac.signal.aborted) { this.cancelled(c); return; }
          if (attempt >= retries) { this.fail(c, 'provider', errText(e)); return; }
          await this.d.sleep(500 * 2 ** attempt);
        }
      }
    }
    this.pending.delete(c.id);
    // Wait for the provider with backoff; transient status errors are retried, a stuck job times out.
    let i = 0, errors = 0;
    for (;;) {
      if (ac.signal.aborted) { await p.cancel?.(c.provider_job!).catch(() => {}); this.cancelled(c); return; }
      if (this.d.now() > deadline) { await p.cancel?.(c.provider_job!).catch(() => {}); this.fail(c, 'timeout', `no result after ${s.timeout_seconds} s`); return; }
      let st;
      try { st = await p.status(c.provider_job!); errors = 0; } catch (e) {
        if (++errors > 4) { this.fail(c, 'provider', `status failed ${errors} times: ${errText(e)}`); return; }
        await this.d.sleep(POLL_MS[Math.min(errors, POLL_MS.length - 1)]!);
        continue;
      }
      c.progress = { completed: st.completed, requested: st.requested };
      if (st.state === 'failed' && !st.completed) { this.fail(c, 'provider', st.error ?? 'the provider reported a failure'); return; }
      if (st.state === 'cancelled') { this.cancelled(c); return; }
      if (st.state === 'completed' || st.state === 'partial' || st.state === 'failed') break;
      await this.d.sleep(POLL_MS[Math.min(i++, POLL_MS.length - 1)]!);
    }
    c.status = 'downloading';
    this.touch(c);
    let got: GeneratedAudio[];
    try { got = await p.results(c.provider_job!); } catch (e) { this.fail(c, 'download', errText(e)); return; }
    if (ac.signal.aborted) { this.cancelled(c); return; }
    c.status = 'analysing';
    this.touch(c);
    const requested = c.sent.count;
    for (const g of got.slice(0, requested)) {
      const cid = `${c.id}_${pad(c.candidates.length + 1)}`;
      const base = { id: cid, commission: c.id, index: g.index, ...(g.seed !== undefined ? { seed: g.seed } : {}), ...(g.model ? { model: g.model } : {}), ...(g.zone ? { zone: g.zone } : {}),
        ...(c.parent ? { parent: c.parent.candidate, method: c.parent.method, note: c.parent.instruction } : {}) };
      if (g.error) { c.candidates.push({ ...base, status: 'failed', error: { kind: 'provider', message: g.error } }); continue; }
      let pcm: Float32Array;
      try { pcm = await this.d.decode(g); } catch (e) {
        c.candidates.push({ ...base, status: 'failed', error: { kind: e instanceof DecodeError ? 'decode' : 'download', message: errText(e) } });
        continue;
      }
      const name = `${c.brief.name}${g.zone ? ` ${zoneLabel(g.zone)}` : ''} ${String.fromCharCode(65 + (c.candidates.length % 26))}`;
      const put = await this.d.store(pcm, name.slice(0, 64), { commission: c.id, candidate: cid });
      if (!put.ok) { c.candidates.push({ ...base, status: 'failed', error: { kind: 'storage', message: put.reason } }); continue; }
      const cand: Candidate = { ...base, status: 'ready', sample: put.id };
      try {
        const m = await this.d.measure(put.id, c.brief);
        if (m) { cand.traits = m.traits; cand.extra = m.extra; cand.validation = m.validation; }
      } catch (e) { cand.error = { kind: 'validation', message: `could not measure: ${errText(e)}` }; }
      c.candidates.push(cand);
      this.touch(c);
    }
    const ok = c.candidates.filter((x) => x.status === 'ready').length;
    if (!ok) { this.fail(c, got.length ? 'decode' : 'provider', got.length ? `none of the ${got.length} delivered sounds could be used: ${c.candidates.map((x) => x.error?.message).filter(Boolean).slice(0, 2).join('; ')}` : 'the provider delivered nothing'); return; }
    c.status = ok < requested ? 'partially_completed' : 'ready';
    this.touch(c);
    const issues = c.candidates.filter((x) => x.validation?.issues.length).length;
    this.emit(c, `${ok} of ${requested} ready${issues ? `, ${issues} with issues` : ''}${ok < requested ? ` (${requested - ok} failed)` : ''}`);
  }

  private cancelled(c: Commission): void {
    c.status = 'cancelled';
    this.pending.delete(c.id);
    this.touch(c);
    this.emit(c, 'cancelled');
  }

  /** Cancel a queued, waiting or running commission. */
  async cancel(id: string): Promise<Commission> {
    const c = this.must(id);
    if (!ACTIVE.has(c.status)) throw new SoundError(`${id} is ${c.status}: nothing to cancel`);
    this.queue = this.queue.filter((x) => x !== id);
    const ac = this.running.get(id);
    if (ac) { ac.abort(); if (c.provider_job) await this.provider(c.provider).cancel?.(c.provider_job).catch(() => {}); }
    else this.cancelled(c);
    for (let i = 0; i < 100 && this.running.has(id); i++) await new Promise((r) => setTimeout(r, 10));
    return c;
  }

  /**
   * After a reload: queued and approved work is queued again; a job the provider can be asked about resumes;
   * one that ran only in this page (a request in flight) is marked interrupted, not silently re-sent, since a
   * paid provider may already have charged for it.
   */
  async recover(): Promise<void> {
    for (const c of this.list) {
      if (c.status === 'queued') this.enqueue(c.id);
      else if (c.status === 'generating' || c.status === 'downloading' || c.status === 'analysing') {
        const p = this.d.providers().find((x) => x.id === c.provider);
        const caps = p ? await this.providerCaps(p.id).catch(() => null) : null;
        if (p && c.provider_job && p.resumable) { c.status = 'queued'; this.enqueue(c.id); }
        else if (p && caps?.cost === 'free') {
          // Free and repeatable: run it again from the start; what was stored before the reload goes (unless used).
          for (const x of c.candidates) if (x.sample && x.status !== 'adopted') await this.d.drop(x.sample).catch(() => false);
          c.status = 'queued'; delete c.provider_job; c.candidates = c.candidates.filter((x) => x.status === 'adopted'); this.enqueue(c.id);
        }
        else { c.status = 'failed'; c.error = { kind: 'interrupted', message: 'the page was closed while it ran; the provider may have charged for it. Commission again to retry' }; this.touch(c); }
      }
    }
  }

  setCandidate(id: string, status: CandidateStatus): Candidate {
    const hit = this.candidate(id);
    if (!hit) throw new SoundError(`no candidate "${id}"`);
    hit.cand.status = status;
    this.touch(hit.c);
    return hit.cand;
  }

  /** Reject candidates: their samples go unless something refers to them. */
  async reject(ids: readonly string[]): Promise<{ rejected: string[]; kept: string[] }> {
    const rejected: string[] = [], kept: string[] = [];
    for (const id of ids) {
      const hit = this.candidate(id);
      if (!hit) throw new SoundError(`no candidate "${id}"`);
      if (hit.cand.status === 'adopted') throw new SoundError(`${id} is adopted: it is a library sample now (delete it with sample delete)`);
      hit.cand.status = 'rejected';
      if (hit.cand.sample && !(await this.d.drop(hit.cand.sample))) kept.push(id); else rejected.push(id);
      this.touch(hit.c);
    }
    return { rejected, kept };
  }

  async adopt(id: string, name?: string): Promise<Candidate> {
    const hit = this.candidate(id);
    if (!hit) throw new SoundError(`no candidate "${id}"`);
    const { c, cand } = hit;
    if (cand.status === 'adopted') return cand;
    if (!cand.sample || cand.status === 'failed' || cand.status === 'rejected' || cand.status === 'expired') throw new SoundError(`${id} is ${cand.status}: nothing to adopt`);
    const r = await this.d.adopt(c, cand, name ?? `${c.brief.name}${cand.zone ? ` ${zoneLabel(cand.zone)}` : ''} ${cand.id.slice(-2)}`);
    if (!r.ok) throw new SoundError(r.reason);
    cand.status = 'adopted';
    cand.adopted_as = r.id;
    this.touch(c);
    return cand;
  }

  /** Add a derived candidate (a correction) beside its source in the same commission. */
  addDerived(c: Commission, from: Candidate, sample: string, note: string, m: { traits: Traits; extra: Extra; validation: Validation } | null): Candidate {
    const cand: Candidate = { id: `${c.id}_${pad(c.candidates.length + 1)}`, commission: c.id, index: c.candidates.length, status: 'ready', sample, parent: from.id, method: 'correction', note, ...(from.seed !== undefined ? { seed: from.seed } : {}), ...(from.model ? { model: from.model } : {}), ...(from.zone ? { zone: from.zone } : {}), ...(m ? { traits: m.traits, extra: m.extra, validation: m.validation } : {}) };
    c.candidates.push(cand);
    this.touch(c);
    return cand;
  }

  /**
   * Cleanup: expire unadopted candidates older than `keep_days`, then, while candidates take more than the
   * storage limit, drop rejected and expired ones first, then the oldest unadopted ones. `drop` refuses any sample
   * something still refers to, so referenced audio always stays.
   */
  async cleanup(sizeOf: (sample: string) => number): Promise<{ dropped: number; freed: number }> {
    const s = this.d.settings();
    const now = this.d.now();
    let dropped = 0, freed = 0;
    const gone = async (cand: Candidate) => { if (cand.sample && (await this.d.drop(cand.sample))) { dropped++; freed += sizeOf(cand.sample); delete cand.sample; } };
    for (const c of this.list) {
      if (now - c.created < s.keep_days * 86400000) continue;
      for (const cand of c.candidates) {
        if (cand.status !== 'ready' && cand.status !== 'shortlisted') continue;
        const before = dropped;
        await gone(cand);
        // Audio something still uses stays adoptable; only what was deleted expires.
        if (dropped > before) cand.status = 'expired';
      }
      if (c.candidates.every((x) => x.status !== 'adopted') && SETTLED.has(c.status) && c.status !== 'failed' && c.status !== 'cancelled') c.status = 'expired';
    }
    const limit = s.candidate_storage_mb * 1024 * 1024;
    const live = () => this.list.flatMap((c) => c.candidates.filter((x) => x.sample && x.status !== 'adopted').map((x) => ({ c, x })));
    let total = live().reduce((a, { x }) => a + sizeOf(x.sample!), 0);
    const order = live().sort((a, b) => rank(a.x) - rank(b.x) || a.c.created - b.c.created);
    for (const { x } of order) {
      if (total <= limit) break;
      if (x.status === 'shortlisted') continue;
      const size = sizeOf(x.sample!);
      const was = x.status;
      if (was === 'ready') x.status = 'expired';
      const before = dropped;
      await gone(x);
      if (dropped > before) total -= size;
      else if (was === 'ready') x.status = was;
    }
    // Forget settled commissions with nothing left in them after twice the keep time.
    this.list = this.list.filter((c) => !(SETTLED.has(c.status) && now - c.created > 2 * s.keep_days * 86400000 && c.candidates.every((x) => !x.sample || x.status !== 'adopted')));
    this.save();
    return { dropped, freed };
  }

  /** Lineage of a commission's candidates: refinements nest under the candidate they came from. */
  lineage(root: string): LineageNode[] {
    const c = this.must(root);
    const kids = (candId: string): LineageNode[] => this.list
      .filter((x) => x.parent?.candidate === candId).flatMap((x) => x.candidates.map((k) => node(x, k)))
      .concat(this.list.flatMap((x) => x.candidates.filter((k) => k.parent === candId && k.method === 'correction').map((k) => node(x, k))));
    const node = (cm: Commission, k: Candidate): LineageNode => ({ candidate: k.id, status: k.status, ...(k.note ? { note: k.note } : {}), ...(k.method ? { method: k.method } : {}), children: kids(k.id) });
    return c.candidates.filter((k) => k.method !== 'correction').map((k) => node(c, k));
  }
}

export interface LineageNode { readonly candidate: string; readonly status: CandidateStatus; readonly note?: string; readonly method?: RefineMethod; readonly children: readonly LineageNode[] }

const rank = (x: Candidate) => (x.status === 'rejected' ? 0 : x.status === 'expired' ? 1 : x.status === 'failed' ? 2 : 3);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
export const zoneLabel = (z: { root: number; velocity: number; rr: number }) => {
  const n = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][z.root % 12]! + (Math.floor(z.root / 12) - 1);
  return `${n} v${Math.round(z.velocity * 127)} rr${z.rr + 1}`;
};
