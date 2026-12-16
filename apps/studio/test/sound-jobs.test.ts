import { describe, expect, it, vi } from 'vitest';
import { Commissions, type Commission, type Deps, type SoundEvent } from '../src/sound/jobs.ts';
import { DEFAULT_SETTINGS, type Mode, type SoundSettings } from '../src/sound/policy.ts';
import { fullFeatures, type GeneratedAudio, type ProviderJobStatus, type SoundCapabilities, type SoundProvider, type SoundRequest } from '../src/sound/provider.ts';
import { normaliseBrief, type SoundBrief } from '../src/sound/brief.ts';

// ---- fakes -------------------------------------------------------------------------------------------------

function caps(cost: SoundCapabilities['cost'], execution: SoundCapabilities['execution'] = 'local'): SoundCapabilities {
  return {
    features: fullFeatures({ text_to_audio: 'native', duration: 'native', seed: 'native' }),
    min_duration_seconds: 0, max_duration_seconds: 30, max_candidates: 8, formats: ['wav'], execution, cost,
    licence: { license: 'test', commercial_use: 'yes', attribution_required: 'no', basis: 'test' },
    types: ['one-shot', 'percussion', 'texture'],
  };
}

interface FakeOpts {
  id?: string;
  cost?: SoundCapabilities['cost'];
  resumable?: boolean;
  /** Per submit call: throw this error (undefined = succeed). */
  submitErrors?: (Error | undefined)[];
  /** Status sequence per job; the last one repeats. */
  states?: ProviderJobStatus[];
  /** Override the delivered audio. */
  results?: (req: SoundRequest) => GeneratedAudio[];
  /** submit waits until aborted (for cancellation). */
  hang?: boolean;
}

function fakeProvider(o: FakeOpts = {}) {
  const jobs = new Map<string, { req: SoundRequest; polls: number }>();
  let n = 0, submits = 0;
  const states = o.states ?? [{ state: 'generating', completed: 0, requested: 1 }, { state: 'completed', completed: 1, requested: 1 }];
  const p = {
    id: o.id ?? 'fake',
    name: 'Fake',
    resumable: o.resumable,
    jobs,
    capabilities: vi.fn(async () => caps(o.cost ?? 'free')),
    estimate: vi.fn(async (req: SoundRequest) => ({ cost: o.cost === 'metered' ? req.count * 5 : 0, unit: 'credits', seconds: 1, basis: '5 credits a sound' })),
    submit: vi.fn(async (req: SoundRequest, signal?: AbortSignal) => {
      const err = o.submitErrors?.[submits++];
      if (o.hang) {
        await new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      if (err) throw err;
      const id = `job${++n}`;
      jobs.set(id, { req, polls: 0 });
      return { id };
    }),
    status: vi.fn(async (id: string): Promise<ProviderJobStatus> => {
      const j = jobs.get(id);
      if (!j) throw new Error(`no job ${id}`);
      return states[Math.min(j.polls++, states.length - 1)]!;
    }),
    results: vi.fn(async (id: string): Promise<GeneratedAudio[]> => {
      const j = jobs.get(id)!;
      if (o.results) return o.results(j.req);
      return Array.from({ length: j.req.count }, (_, i) => ({ index: i, bytes: new Uint8Array([1, 2, 3, i]), format: 'wav', seed: j.req.seed + i }));
    }),
    cancel: vi.fn(async (_id: string) => {}),
  };
  return p satisfies SoundProvider;
}
type Fake = ReturnType<typeof fakeProvider>;

function harness(providers: Fake[], over: Partial<SoundSettings> = {}, initial: readonly Commission[] = []) {
  let t = 1_000_000;
  let project = 'proj-a';
  let mode: Mode = 'collaborate';
  const settings: SoundSettings = {
    ...DEFAULT_SETTINGS,
    enabled: Object.fromEntries(providers.map((p) => [p.id, true])),
    ...over,
  };
  const snapshots: Commission[][] = [];
  let storeN = 0;
  const d = {
    providers: () => providers,
    settings: () => settings,
    mode: () => mode,
    project: () => project,
    now: () => t,
    decode: vi.fn(async (_a: GeneratedAudio) => new Float32Array(16)),
    store: vi.fn(async (_pcm: Float32Array, _name: string, _c: { commission: string; candidate: string }) => ({ ok: true as const, id: `sha256:${++storeN}` })),
    measure: vi.fn(async () => null),
    drop: vi.fn(async (_s: string) => true),
    adopt: vi.fn(async (_c: Commission, cand: { sample?: string }) => ({ ok: true as const, id: cand.sample! })),
    persist: vi.fn((list: readonly Commission[]) => { snapshots.push(JSON.parse(JSON.stringify(list)) as Commission[]); }),
    notify: vi.fn((_e: SoundEvent) => {}),
    sleep: vi.fn(async (ms: number) => { t += ms; }),
  } satisfies Deps;
  const jobs = new Commissions(d, initial);
  return {
    jobs, d, snapshots,
    advance: (ms: number) => { t += ms; },
    setProject: (p: string) => { project = p; },
    setMode: (m: Mode) => { mode = m; },
  };
}

const brief = (extra: Record<string, unknown> = {}): SoundBrief => normaliseBrief({ type: 'percussion', description: 'a dry clap', candidates: 2, ...extra });

// ---- tests -------------------------------------------------------------------------------------------------

describe('Commissions', () => {
  it('a successful commission ends ready with one stored candidate per sound', async () => {
    const p = fakeProvider();
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    expect(c.status).toBe('ready');
    expect(c.candidates).toHaveLength(2);
    expect(c.candidates.every((x) => x.status === 'ready' && x.sample?.startsWith('sha256:'))).toBe(true);
    expect(p.submit).toHaveBeenCalledTimes(1);
    expect(h.d.store).toHaveBeenCalledTimes(2);
    expect(h.d.measure).toHaveBeenCalledTimes(2);
    expect(c.provider_job).toBe('job1');
    expect(h.d.notify).toHaveBeenLastCalledWith(expect.objectContaining({ job: c.id, status: 'ready' }));
  });

  it('some sounds failing gives partially_completed with failed candidates kept', async () => {
    const p = fakeProvider({ results: (req) => [
      { index: 0, bytes: new Uint8Array([1]), format: 'wav', seed: req.seed },
      { index: 1, bytes: new Uint8Array(), format: 'wav', error: 'model refused' },
    ] });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    expect(c.status).toBe('partially_completed');
    expect(c.candidates.map((x) => x.status)).toEqual(['ready', 'failed']);
    expect(c.candidates[1]!.error).toEqual({ kind: 'provider', message: 'model refused' });
    expect(h.d.store).toHaveBeenCalledTimes(1);
  });

  it('a submit failure ends failed with kind provider', async () => {
    const p = fakeProvider({ cost: 'metered', submitErrors: [new Error('500 upstream')] });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake', approved: true });
    await h.jobs.idle();
    expect(c.status).toBe('failed');
    expect(c.error).toEqual({ kind: 'provider', message: '500 upstream' });
    expect(c.committed).toBeUndefined();
  });

  it('a provider-reported failure with nothing completed ends failed', async () => {
    const p = fakeProvider({ states: [{ state: 'failed', completed: 0, requested: 2, error: 'gpu on fire' }] });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    expect(c.status).toBe('failed');
    expect(c.error).toEqual({ kind: 'provider', message: 'gpu on fire' });
    expect(p.results).not.toHaveBeenCalled();
  });

  it('a job that never finishes times out after timeout_seconds and is cancelled at the provider', async () => {
    const p = fakeProvider({ states: [{ state: 'generating', completed: 0, requested: 2 }] });
    const h = harness([p], { timeout_seconds: 30 });
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    expect(c.status).toBe('failed');
    expect(c.error?.kind).toBe('timeout');
    expect(c.error?.message).toContain('30 s');
    expect(p.cancel).toHaveBeenCalledWith('job1');
    // Polled with backoff until the (simulated) 30 s ran out, not forever and not once.
    expect(p.status.mock.calls.length).toBeGreaterThan(3);
    expect(p.status.mock.calls.length).toBeLessThan(30);
  });

  it('cancels a running commission and one waiting for approval', async () => {
    const p = fakeProvider({ hang: true });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await vi.waitFor(() => expect(p.submit).toHaveBeenCalled());
    expect(c.status).toBe('generating');
    await h.jobs.cancel(c.id);
    expect(c.status).toBe('cancelled');
    await h.jobs.idle();
    expect(c.status).toBe('cancelled');
    expect(c.candidates).toHaveLength(0);

    const m = fakeProvider({ id: 'paid', cost: 'metered' });
    const h2 = harness([m]);
    const { commission: w } = await h2.jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    expect(w.status).toBe('awaiting_approval');
    await h2.jobs.cancel(w.id);
    expect(w.status).toBe('cancelled');
    expect(m.submit).not.toHaveBeenCalled();
    await expect(h2.jobs.cancel(w.id)).rejects.toThrow(/nothing to cancel/);
  });

  it('retries a free provider\'s submit on a transient failure', async () => {
    const p = fakeProvider({ submitErrors: [new Error('503'), new Error('503')] });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    expect(p.submit).toHaveBeenCalledTimes(3);
    expect(c.status).toBe('ready');
  });

  it('never retries a metered provider\'s submit (no duplicate charge)', async () => {
    const p = fakeProvider({ cost: 'metered', submitErrors: [new Error('timeout reading response')] });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake', approved: true });
    expect(c.approval?.approved?.by).toBe('you');
    await h.jobs.idle();
    expect(p.submit).toHaveBeenCalledTimes(1);
    expect(c.status).toBe('failed');
    expect(c.error?.kind).toBe('provider');
  });

  it('the same request returns the existing commission as a duplicate unless forced', async () => {
    const p = fakeProvider();
    const h = harness([p]);
    const a = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    const b = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    expect(b.duplicate).toBe(true);
    expect(b.commission).toBe(a.commission);
    expect(h.jobs.list).toHaveLength(1);
    const c = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake', force: true });
    expect(c.duplicate).toBeUndefined();
    expect(c.commission.id).not.toBe(a.commission.id);
    // A different brief is not a duplicate.
    const d = await h.jobs.commission(brief({ description: 'a wet clap' }), { actor: 'you', provider: 'fake' });
    expect(d.duplicate).toBeUndefined();
    await h.jobs.idle();
    // A finished one stops counting as a duplicate after a while.
    h.advance(16 * 60 * 1000);
    const e = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    expect(e.duplicate).toBeUndefined();
    await h.jobs.idle();
    expect(p.submit).toHaveBeenCalledTimes(4);
  });

  describe('recover after a reload', () => {
    it('re-runs a queued commission', async () => {
      const p = fakeProvider();
      const h = harness([p]);
      const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
      await h.jobs.idle();
      const queued = h.snapshots.find((l) => l[0]?.status === 'queued')!;
      expect(queued).toBeDefined();

      const p2 = fakeProvider();
      const h2 = harness([p2], {}, queued);
      await h2.jobs.recover();
      await h2.jobs.idle();
      const r = h2.jobs.get(c.id)!;
      expect(r.status).toBe('ready');
      expect(p2.submit).toHaveBeenCalledTimes(1);
      // The rebuilt request is the one that was going to be sent.
      expect(p2.submit.mock.calls[0]![0].idempotency_key).toBe(c.idempotency_key);
      expect(p2.submit.mock.calls[0]![0].seed).toBe(c.sent.seed);
      expect(r.candidates).toHaveLength(2);
      // New ids continue after the recovered ones.
      const { commission: next } = await h2.jobs.commission(brief({ description: 'other' }), { actor: 'you', provider: 'fake' });
      expect(next.id).not.toBe(c.id);
      await h2.jobs.idle();
    });

    it('marks a metered in-flight job interrupted instead of re-sending it', async () => {
      const p = fakeProvider({ cost: 'metered' });
      const h = harness([p]);
      const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake', approved: true });
      await h.jobs.idle();
      const inflight = h.snapshots.find((l) => l[0]?.status === 'generating' && l[0].provider_job)!;
      expect(inflight).toBeDefined();

      const p2 = fakeProvider({ cost: 'metered' });
      const h2 = harness([p2], {}, inflight);
      await h2.jobs.recover();
      await h2.jobs.idle();
      const r = h2.jobs.get(c.id)!;
      expect(r.status).toBe('failed');
      expect(r.error?.kind).toBe('interrupted');
      expect(p2.submit).not.toHaveBeenCalled();
      expect(p2.status).not.toHaveBeenCalled();
    });

    it('resumes polling a resumable provider\'s job without submitting again', async () => {
      const p = fakeProvider({ cost: 'metered', resumable: true });
      const h = harness([p]);
      const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake', approved: true });
      await h.jobs.idle();
      const inflight = h.snapshots.find((l) => l[0]?.status === 'generating' && l[0].provider_job)!;

      // The provider still knows the job (it lives on its side).
      const p2 = fakeProvider({ cost: 'metered', resumable: true });
      p2.jobs.set(c.provider_job!, { req: p.jobs.get(c.provider_job!)!.req, polls: 0 });
      const h2 = harness([p2], {}, inflight);
      await h2.jobs.recover();
      await h2.jobs.idle();
      const r = h2.jobs.get(c.id)!;
      expect(p2.submit).not.toHaveBeenCalled();
      expect(p2.status).toHaveBeenCalledWith(c.provider_job);
      expect(r.status).toBe('ready');
      expect(r.candidates).toHaveLength(2);
    });

    it('re-sends a free provider\'s in-flight job (nothing was charged)', async () => {
      const p = fakeProvider();
      const h = harness([p]);
      const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
      await h.jobs.idle();
      const inflight = h.snapshots.find((l) => l[0]?.status === 'generating' && l[0].provider_job)!;
      const p2 = fakeProvider();
      const h2 = harness([p2], {}, inflight);
      await h2.jobs.recover();
      await h2.jobs.idle();
      expect(p2.submit).toHaveBeenCalledTimes(1);
      expect(h2.jobs.get(c.id)!.status).toBe('ready');
    });
  });

  it('a commission keeps the project it started in when the project changes mid-run', async () => {
    const p = fakeProvider({ hang: false, states: [{ state: 'generating', completed: 0, requested: 2 }, { state: 'generating', completed: 1, requested: 2 }, { state: 'completed', completed: 2, requested: 2 }] });
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'agent', provider: 'fake' });
    h.setProject('proj-b');
    await h.jobs.idle();
    expect(c.status).toBe('ready');
    expect(c.project).toBe('proj-a');
    const events = h.jobs.drainEvents();
    expect(events.map((e) => e.project)).toEqual(['proj-a']);
    // Duplicates are per project: the same brief in another project is a new commission.
    const again = await h.jobs.commission(brief(), { actor: 'agent', provider: 'fake' });
    expect(again.duplicate).toBeUndefined();
    expect(again.commission.project).toBe('proj-b');
    await h.jobs.idle();
  });

  it('adopt and reject; reject reports a sample drop() keeps', async () => {
    const p = fakeProvider();
    const h = harness([p]);
    const { commission: c } = await h.jobs.commission(brief({ candidates: 3 }), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    const [a, b, k] = c.candidates;
    const adopted = await h.jobs.adopt(a!.id, 'Clap');
    expect(adopted.status).toBe('adopted');
    expect(adopted.adopted_as).toBe(a!.sample);
    expect(h.d.adopt).toHaveBeenCalledWith(c, a, 'Clap');
    await expect(h.jobs.reject([a!.id])).rejects.toThrow(/adopted/);

    h.d.drop.mockImplementation(async (s: string) => s !== k!.sample);
    const r = await h.jobs.reject([b!.id, k!.id]);
    expect(r).toEqual({ rejected: [b!.id], kept: [k!.id] });
    expect(b!.status).toBe('rejected');
    expect(k!.status).toBe('rejected');
    await expect(h.jobs.adopt(b!.id)).rejects.toThrow(/nothing to adopt/);

    await expect(h.jobs.reject(['nope'])).rejects.toThrow(/no candidate/);
  });

  it('cleanup never drops a sample drop() refuses, expired or over the storage limit', async () => {
    const p = fakeProvider();
    const h = harness([p], { candidate_storage_mb: 0 });
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    const [a, b] = c.candidates;
    const keep = a!.sample!;
    h.d.drop.mockImplementation(async (s: string) => s !== keep);
    const r1 = await h.jobs.cleanup(() => 1024);
    expect(r1).toEqual({ dropped: 1, freed: 1024 });
    expect(a!.sample).toBe(keep);
    expect(a!.status).toBe('ready');
    expect(b!.sample).toBeUndefined();
    expect(b!.status).toBe('expired');

    // Past keep_days: a sample drop() refuses stays, and so does its candidate (still adoptable).
    h.advance(8 * 86400000);
    const r2 = await h.jobs.cleanup(() => 1024);
    expect(r2.dropped).toBe(0);
    expect(a!.status).toBe('ready');
    expect(a!.sample).toBe(keep);
    expect(h.d.drop).toHaveBeenCalledWith(keep);
  });

  it('lineage nests refinements under the candidate they came from', async () => {
    const p = fakeProvider();
    const h = harness([p]);
    const { commission: root } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    await h.jobs.idle();
    const first = root.candidates[0]!;
    const { commission: ref1 } = await h.jobs.commission(brief({ candidates: 1 }), {
      actor: 'you', provider: 'fake', depth: 1, refineSeed: first.seed ?? null,
      parent: { candidate: first.id, commission: root.id, method: 'seeded-regeneration', instruction: 'darker', preserve: ['pitch'] },
    });
    await h.jobs.idle();
    expect(ref1.status).toBe('ready');
    expect(ref1.candidates[0]!.parent).toBe(first.id);
    const mid = ref1.candidates[0]!;
    const { commission: ref2 } = await h.jobs.commission(brief({ candidates: 1 }), {
      actor: 'you', provider: 'fake', depth: 2,
      parent: { candidate: mid.id, commission: ref1.id, method: 'prompt-only', instruction: 'shorter', preserve: [] },
    });
    await h.jobs.idle();
    expect(ref2.status).toBe('ready');

    const tree = h.jobs.lineage(root.id);
    expect(tree.map((n) => n.candidate)).toEqual(root.candidates.map((x) => x.id));
    const n0 = tree[0]!;
    expect(n0.children).toHaveLength(1);
    expect(n0.children[0]).toMatchObject({ candidate: mid.id, method: 'seeded-regeneration', note: 'darker' });
    expect(n0.children[0]!.children).toHaveLength(1);
    expect(n0.children[0]!.children[0]).toMatchObject({ candidate: ref2.candidates[0]!.id, method: 'prompt-only', note: 'shorter', children: [] });
    expect(tree[1]!.children).toEqual([]);

    // A correction beside its source nests under it too.
    const fix = h.jobs.addDerived(root, root.candidates[1]!, 'sha256:fixed', 'retuned +12 cents', null);
    const tree2 = h.jobs.lineage(root.id);
    expect(tree2).toHaveLength(2);
    expect(tree2[1]!.children).toEqual([expect.objectContaining({ candidate: fix.id, method: 'correction' })]);
  });

  it('drainEvents returns only the agent\'s jobs, once', async () => {
    const p = fakeProvider();
    const h = harness([p]);
    const { commission: mine } = await h.jobs.commission(brief(), { actor: 'you', provider: 'fake' });
    const { commission: theirs } = await h.jobs.commission(brief({ description: 'a snare' }), { actor: 'agent', provider: 'fake' });
    await h.jobs.idle();
    expect(mine.status).toBe('ready');
    expect(theirs.status).toBe('ready');
    const ev = h.jobs.drainEvents();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ job: theirs.id, by: 'agent', status: 'ready' });
    expect(h.jobs.drainEvents()).toEqual([]);
    // The musician still hears about both.
    expect(h.d.notify.mock.calls.map(([e]) => e.job).sort()).toEqual([mine.id, theirs.id].sort());
  });

  it('an agent cannot approve a paid commission for the musician, even in autopilot', async () => {
    const p = fakeProvider({ cost: 'metered' });
    const h = harness([p]);
    h.setMode('autopilot');
    const { commission: c } = await h.jobs.commission(brief(), { actor: 'agent', provider: 'fake', approved: true });
    expect(c.status).toBe('awaiting_approval');
    expect(c.approval?.approved).toBeUndefined();
    await h.jobs.idle();
    expect(p.submit).not.toHaveBeenCalled();
    // The musician approving it sends it.
    h.jobs.approve(c.id);
    expect(c.approval?.approved?.by).toBe('you');
    await h.jobs.idle();
    expect(c.status).toBe('ready');
    expect(p.submit).toHaveBeenCalledTimes(1);
    expect(c.committed).toEqual({ cost: 10, unit: 'credits' });
  });
});
