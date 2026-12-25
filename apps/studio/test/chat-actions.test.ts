import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../src/agent/connections.ts';
import type { Store } from '../src/state.svelte.ts';
import { actionRefOf, actionType, offer, offersOf, unknownView, type ChatActionRef } from '../src/chat-actions/index.ts';
import { SOUND_APPROVAL, soundApprovalRef } from '../src/chat-actions/sound-approval.ts';
import { Commissions, type Deps } from '../src/sound/jobs.ts';
import { DEFAULT_SETTINGS, type SoundSettings } from '../src/sound/policy.ts';
import { fullFeatures, type SoundCapabilities, type SoundProvider } from '../src/sound/provider.ts';
import { normaliseBrief } from '../src/sound/brief.ts';
import { readConversations, toFile } from '../src/agent/conversation-file.ts';
import { accessOf } from '../src/settings/types.ts';
import { SOUND } from '../src/settings/sections/sound.ts';

// ---- a paid provider and a commission manager around it -----------------------------------------------------

const caps: SoundCapabilities = {
  features: fullFeatures({ text_to_audio: 'native', duration: 'native', seed: 'native' }),
  min_duration_seconds: 0, max_duration_seconds: 30, max_candidates: 8, formats: ['wav'], execution: 'local', cost: 'metered',
  licence: { license: 'test', commercial_use: 'yes', attribution_required: 'no', basis: 'test' }, types: ['percussion'],
};
const paid = (): SoundProvider => ({
  id: 'paid', name: 'Paid',
  capabilities: async () => caps,
  estimate: async (req) => ({ cost: req.count * 5, unit: 'credits', seconds: 1, basis: '5 credits a sound' }),
  submit: vi.fn(async () => ({ id: 'j1' })),
  status: async () => ({ state: 'completed', completed: 1, requested: 1 }),
  results: async () => [{ index: 0, bytes: new Uint8Array([1]), format: 'wav', seed: 1 }],
  cancel: async () => {},
});

function studio(over: Partial<SoundSettings> = {}) {
  let settings: SoundSettings = { ...DEFAULT_SETTINGS, enabled: { paid: true }, ...over };
  const provider = paid();
  const now = vi.fn(() => 1_000_000);
  const d: Deps = {
    providers: () => [provider], settings: () => settings, mode: () => 'collaborate', project: () => 'p', now,
    decode: async () => new Float32Array(16), store: async () => ({ ok: true, id: 'sha256:1' }), measure: async () => null,
    drop: async () => true, adopt: async (_c, cand) => ({ ok: true, id: cand.sample! }), persist: () => {}, notify: () => {}, sleep: async () => {},
  };
  const jobs = new Commissions(d, []);
  const layout = vi.fn();
  const sound = {
    version: 0, jobs, focus: null as string | null,
    get settings() { return settings; },
    setSettings(p: Partial<SoundSettings>) { settings = { ...settings, ...p }; },
    reveal(id: string) { this.focus = id; },
  };
  const store = { sound, setLayout: layout } as unknown as Store;
  return { store, jobs, provider, sound, layout, now };
}
const brief = () => normaliseBrief({ type: 'percussion', description: 'a dry clap', name: 'dry clap', candidates: 1 });

describe('chat actions: the primitive', () => {
  it('offer() rides beside a result: never in its JSON, added to by a second offer, nulls ignored', () => {
    const a: ChatActionRef = { type: 't', ref: 'r1', title: 'T', summary: 's' };
    const r = offer({ ok: true }, [a, null]);
    expect(JSON.stringify(r)).toBe('{"ok":true}');
    expect(offersOf(r)).toEqual([a]);
    offer(r, [{ ...a, ref: 'r2' }]);
    expect(offersOf(r)!.map((x) => x.ref)).toEqual(['r1', 'r2']);
    expect(offersOf({ ok: true })).toBeUndefined();
    expect(offersOf(offer({}, [null]))).toBeUndefined();
  });

  it('saved refs are checked: a bad one is dropped, an unknown type shows its summary and offers nothing', () => {
    expect(actionRefOf({ type: 'x', ref: 'y', title: 'T', summary: 's', key: 'k' })).toEqual({ type: 'x', ref: 'y', title: 'T', summary: 's', key: 'k' });
    expect(actionRefOf({ type: 'x', ref: 7, title: 'T', summary: 's' })).toBeNull();
    expect(actionRefOf({ type: 'x', ref: 'y', title: 'T', summary: 'z'.repeat(401) })).toBeNull();
    const v = unknownView({ type: 'from.the.future', ref: 'y', title: 'LATER', summary: 'something' });
    expect(v).toMatchObject({ state: 'gone', kind: 'LATER', headline: 'something', buttons: [] });
    expect(actionType('from.the.future')).toBeUndefined();
  });

  it('a conversation file keeps action entries and drops malformed ones', () => {
    const entries = [
      { kind: 'user', text: 'make a clap' },
      { kind: 'action', type: SOUND_APPROVAL, ref: 'snd_0001', key: 'k1', title: 'SAMPLE COMMISSION', summary: 'dry clap' },
      { kind: 'action', type: SOUND_APPROVAL, title: 'no ref', summary: '' },
    ];
    const file = toFile({ title: 'x', created: 1_000, updated: 1_000, projectName: '' }, { entries: entries as never, history: [], requests: [] });
    const [back] = readConversations(JSON.stringify(file));
    expect(back!.entries).toEqual(entries.slice(0, 2));
  });
});

describe('chat actions: sound approval', () => {
  it('an agent\'s paid commission offers an open card; approving it in the chat queues the job', async () => {
    const { store, jobs, provider } = studio();
    const { commission: c } = await jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    expect(c.status).toBe('awaiting_approval');
    const ref = soundApprovalRef(c)!;
    expect(ref).toMatchObject({ type: SOUND_APPROVAL, ref: c.id, key: c.idempotency_key });
    const t = actionType(SOUND_APPROVAL)!;
    const v = t.view(store, ref);
    expect(v.state).toBe('open');
    expect(v.lines[0]).toMatch(/paid · 1 × .* ≈ 5 credits/);
    expect(v.detail?.text).toContain(c.sent.prompt);
    expect(v.buttons.map((b) => b.id)).toEqual(['approve', 'cancel']);
    expect(v.options).toEqual([expect.objectContaining({ id: 'auto', label: 'Auto approve sample commissions', on: false })]);
    await t.press(store, ref, 'approve');
    await jobs.idle();
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(c.approval?.approved).toMatchObject({ by: 'you' });
    const after = t.view(store, ref);
    expect(after.state).toBe('settled');
    expect(after.outcome).toMatch(/^APPROVED · READY · 1 candidate$/);
    // Pressing again (a stale card) does nothing and throws nothing.
    await t.press(store, ref, 'approve');
  });

  it('cancel sends nothing; a decision made in SAMPLES shows on the card too', async () => {
    const { store, jobs, provider } = studio();
    const t = actionType(SOUND_APPROVAL)!;
    const { commission: a } = await jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    await t.press(store, soundApprovalRef(a)!, 'cancel');
    expect(a.status).toBe('cancelled');
    expect(t.view(store, soundApprovalRef(a) ?? { type: SOUND_APPROVAL, ref: a.id, key: a.idempotency_key, title: '', summary: '' })).toMatchObject({ state: 'settled', outcome: 'CANCELLED', tone: 'warn' });
    const { commission: b } = await jobs.commission(normaliseBrief({ type: 'percussion', description: 'a wet clap', candidates: 1 }), { actor: 'agent', provider: 'paid' });
    const ref = soundApprovalRef(b)!;
    jobs.approve(b.id);
    expect(t.view(store, ref).state).toBe('settled');
    await jobs.idle();
    expect(provider.submit).toHaveBeenCalledTimes(1);
  });

  it('keeps the approved provider failure on its card and cannot charge a second time', async () => {
    const { store, jobs, provider } = studio();
    vi.spyOn(provider, 'status').mockResolvedValue({ state: 'failed', completed: 0, requested: 1, error: 'model unavailable' });
    const { commission } = await jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    const ref = soundApprovalRef(commission)!, type = actionType(ref.type)!;
    await type.press(store, ref, 'approve');
    await jobs.idle();
    expect(type.view(store, ref)).toMatchObject({
      state: 'settled', tone: 'bad', outcome: expect.stringMatching(/APPROVED.*FAILED.*model unavailable/), buttons: [],
    });
    await type.press(store, ref, 'approve');
    expect(provider.submit).toHaveBeenCalledOnce();
  });

  it('retires a ready card when the unused sample reaches its retention limit', async () => {
    const { store, jobs, now } = studio({ keep_days: 1 });
    const { commission } = await jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    const ref = soundApprovalRef(commission)!, type = actionType(ref.type)!;
    await type.press(store, ref, 'approve');
    await jobs.idle();
    expect(commission.status).toBe('ready');
    now.mockReturnValue(commission.created + 86_400_000);
    expect(await jobs.cleanup(() => 64)).toEqual({ dropped: 1, freed: 64 });
    expect(type.view(store, ref)).toMatchObject({ state: 'settled', outcome: 'EXPIRED', tone: 'warn', buttons: [] });
  });

  it('a card whose commission is gone, or is another with the same id, is inert', async () => {
    const { store, jobs } = studio();
    const { commission: c } = await jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    const t = actionType(SOUND_APPROVAL)!;
    const other = { ...soundApprovalRef(c)!, key: 'from-another-browser' };
    expect(t.view(store, other)).toMatchObject({ state: 'gone', buttons: [] });
    await t.press(store, other, 'approve');
    expect(c.status).toBe('awaiting_approval');
    expect(t.view(store, { ...other, ref: 'snd_9999' }).state).toBe('gone');
  });

  it('the checkbox sets auto approve: later agent commissions go ahead, and the card says so', async () => {
    const { store, jobs, provider, sound } = studio();
    const t = actionType(SOUND_APPROVAL)!;
    const { commission: first } = await jobs.commission(brief(), { actor: 'agent', provider: 'paid' });
    t.option!(store, soundApprovalRef(first)!, 'auto', true);
    expect(sound.settings.auto_approve).toBe(true);
    // Ticking it does not approve the request already waiting: that one still takes a click.
    expect(first.status).toBe('awaiting_approval');
    const { commission: next } = await jobs.commission(normaliseBrief({ type: 'percussion', description: 'a wet clap', candidates: 1 }), { actor: 'agent', provider: 'paid' });
    expect(next.status).not.toBe('awaiting_approval');
    expect(next.approval?.approved).toMatchObject({ by: 'you', auto: true });
    const ref = soundApprovalRef(next)!;
    expect(ref).not.toBeNull();
    await jobs.idle();
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(t.view(store, ref)).toMatchObject({ state: 'settled', outcome: 'AUTO-APPROVED · READY · 1 candidate' });
    t.reveal!(store, ref);
    expect(sound.focus).toBe(next.id);
  });

  it('auto approve still respects the cost limits, and a free or the musician\'s own commission offers no card', async () => {
    const { jobs } = studio({ auto_approve: true, max_cost_per_request: { credits: 3 } });
    await expect(jobs.commission(brief(), { actor: 'agent', provider: 'paid' })).rejects.toThrow(/per-request limit/);
    const mine = studio();
    const { commission: c } = await mine.jobs.commission(brief(), { actor: 'you', provider: 'paid', approved: true });
    expect(soundApprovalRef(c)).toBeNull();
  });

  it('no agent can change auto approve: the setting declares no agent access', () => {
    expect(accessOf(SOUND.settings.auto_approve)).toBe('hidden');
    expect(DEFAULT_SETTINGS.auto_approve).toBe(false);
  });
});

describe('chat actions: in the conversation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('an action a tool offers shows right after its call, and the model never sees it', async () => {
    const { Conversation } = await import('../src/agent/claude.ts');
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      bodies.push(String(init.body));
      const n = bodies.length;
      const msg = n === 1 ? { content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'get_session', arguments: '{}' } }] } : { content: 'asked for approval' };
      return new Response(JSON.stringify({ choices: [{ message: msg, finish_reason: n === 1 ? 'tool_calls' : 'stop' }] }));
    });
    const ref: ChatActionRef = { type: SOUND_APPROVAL, ref: 'snd_0001', key: 'k', title: 'SAMPLE COMMISSION', summary: 'dry clap' };
    const store = { agentMode: 'assist', sound: null, undoCount: 0, takeDecisionsNote: () => null } as unknown as Store;
    const { TOOLS } = await import('../src/agent/tools.ts');
    const t = Date.now();
    const conv = new Conversation(store, { id: 'c', title: '', connection: 'c1', project: null, projectName: '', created: t, updated: t, used: t, pinned: false, messages: 0, bytes: 0, search: '' }, null, () => {},
      { tools: TOOLS.filter((x) => x.name === 'get_session'), run: async () => ({ ok: true, result: { ok: true }, actions: [ref] }) });
    const conn: Connection = { id: 'c1', name: 'openrouter', provider: 'openrouter', model: 'x', baseURL: '', effort: 'medium', color: '#3D7BFF' };
    await conv.send('make a clap', conn, 'key');
    expect(conv.entries.map((e) => e.kind)).toEqual(['user', 'tool', 'action', 'text']);
    expect(conv.entries[2]).toEqual({ kind: 'action', ...ref });
    expect(bodies[1]).not.toContain('snd_0001');
  });
});
