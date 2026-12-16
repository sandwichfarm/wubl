import { describe, expect, it, vi } from 'vitest';
import { decide, DEFAULT_SETTINGS, type Ask, type SoundSettings } from '../src/sound/policy.ts';
import { headline, measureExtra, validate, type Extra } from '../src/sound/validate.ts';
import { ElevenLabsProvider, HttpSoundProvider, scrub, type Fetch } from '../src/sound/remote.ts';
import { fullFeatures, type SoundCapabilities, type SoundRequest } from '../src/sound/provider.ts';
import { normaliseBrief, type SoundBrief } from '../src/sound/brief.ts';
import type { Traits } from '../src/analysis/sample.ts';

const SR = 48000;

// ── policy ────────────────────────────────────────────────────────────────────────────────────────────────

const caps = (over: Partial<SoundCapabilities> = {}): SoundCapabilities => ({
  features: fullFeatures({ text_to_audio: 'native' }),
  min_duration_seconds: 0.1, max_duration_seconds: 30, max_candidates: 8, formats: ['wav'],
  execution: 'local', cost: 'free',
  licence: { license: 'x', commercial_use: 'yes', attribution_required: 'no', basis: 'test' },
  types: ['one-shot'],
  ...over,
});
const remoteMetered = caps({ execution: 'remote', cost: 'metered' });

const settings = (over: Partial<SoundSettings> = {}): SoundSettings => ({
  ...DEFAULT_SETTINGS,
  enabled: { 'wubl-procedural': true, remote: true },
  allow_remote: true,
  ...over,
});
const ask = (over: Partial<Ask> = {}): Ask => ({
  actor: 'agent', mode: 'collaborate', provider: 'wubl-procedural', caps: caps(), estimate: { cost: 0, unit: 'credits', seconds: 1, basis: 'free' },
  count: 4, seconds: 1, sendsAudio: false, spent: {}, refinementDepth: 0, ...over,
});
const paidAsk = (over: Partial<Ask> = {}): Ask => ask({ provider: 'remote', caps: remoteMetered, estimate: { cost: 120, unit: 'credits', seconds: 5, basis: 'rate' }, ...over });

describe('sound policy: decide()', () => {
  it('SUGGEST mode refuses an agent commission, but a free local one passes in other modes', () => {
    const d = decide(settings(), ask({ mode: 'suggest' }));
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.reason).toMatch(/SUGGEST/);
    expect(decide(settings(), ask())).toEqual({ allow: true, approval: null });
    // The musician's own commission is not bound by the agent mode.
    expect(decide(settings(), ask({ actor: 'you', mode: 'suggest' })).allow).toBe(true);
  });

  it('a provider that is not enabled is refused', () => {
    const d = decide(settings({ enabled: {} }), ask());
    expect(d.allow).toBe(false);
  });

  it('paid needs approval even in AUTOPILOT', () => {
    for (const mode of ['assist', 'collaborate', 'autopilot'] as const) {
      const d = decide(settings(), paidAsk({ mode }));
      expect(d.allow).toBe(true);
      if (d.allow) {
        expect(d.approval).not.toBeNull();
        expect(d.approval!.unknownCost).toBe(false);
        expect(d.approval!.reason).toMatch(/120 credits/);
      }
    }
  });

  it('a cost within the pre-approved budget passes without asking; over it asks', () => {
    const s = settings({ preapproved_per_project: { credits: 500 } });
    expect(decide(s, paidAsk({ mode: 'autopilot', spent: { credits: 300 } }))).toEqual({ allow: true, approval: null });
    const over = decide(s, paidAsk({ mode: 'autopilot', spent: { credits: 400 } }));
    expect(over.allow).toBe(true);
    if (over.allow) expect(over.approval).not.toBeNull();
    // A budget in another unit does not count.
    const other = decide(settings({ preapproved_per_project: { USD: 500 } }), paidAsk());
    if (other.allow) expect(other.approval).not.toBeNull(); else throw new Error('refused');
  });

  it('unknown cost always needs approval with unknownCost true, even with a budget', () => {
    const s = settings({ preapproved_per_project: { credits: 1e9 } });
    for (const estimate of [null, { cost: null, unit: 'credits', seconds: null, basis: 'server did not say' }]) {
      const d = decide(s, paidAsk({ mode: 'autopilot', estimate }));
      expect(d.allow).toBe(true);
      if (d.allow) {
        expect(d.approval).not.toBeNull();
        expect(d.approval!.unknownCost).toBe(true);
      }
    }
    // A provider that does not say whether it costs money is treated as paid.
    const d = decide(s, paidAsk({ caps: caps({ execution: 'remote', cost: 'unknown' }), estimate: null }));
    if (d.allow) expect(d.approval?.unknownCost).toBe(true); else throw new Error('refused');
  });

  it('per-request and per-project cost limits refuse', () => {
    expect(decide(settings({ max_cost_per_request: { credits: 100 } }), paidAsk()).allow).toBe(false);
    expect(decide(settings({ max_cost_per_project: { credits: 200 } }), paidAsk({ spent: { credits: 100 } })).allow).toBe(false);
    expect(decide(settings({ max_cost_per_project: { credits: 220 } }), paidAsk({ spent: { credits: 100 } })).allow).toBe(true);
  });

  it('remote is refused when allow_remote is off or local_only is on', () => {
    const a = decide(settings({ allow_remote: false }), paidAsk());
    expect(a.allow).toBe(false);
    if (!a.allow) expect(a.reason).toMatch(/remote generation is off/);
    const b = decide(settings({ local_only: true }), paidAsk());
    expect(b.allow).toBe(false);
    if (!b.allow) expect(b.reason).toMatch(/local generation only/);
    // Local providers are unaffected by either.
    expect(decide(settings({ allow_remote: false, local_only: true }), ask()).allow).toBe(true);
  });

  it('audio to a remote provider needs allow_audio_sharing; local does not', () => {
    const d = decide(settings(), paidAsk({ sendsAudio: true }));
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.reason).toMatch(/sending audio/);
    expect(decide(settings({ allow_audio_sharing: true }), paidAsk({ sendsAudio: true })).allow).toBe(true);
    expect(decide(settings(), ask({ sendsAudio: true })).allow).toBe(true);
  });

  it('candidate count, duration and refinement depth limits hold for everyone', () => {
    const s = settings({ max_candidates: 4, max_duration_seconds: 10, max_refinements: 2 });
    for (const actor of ['agent', 'you'] as const) {
      expect(decide(s, ask({ actor, count: 4 })).allow).toBe(true);
      expect(decide(s, ask({ actor, count: 5 })).allow).toBe(false);
      expect(decide(s, ask({ actor, seconds: 10 })).allow).toBe(true);
      expect(decide(s, ask({ actor, seconds: 10.5 })).allow).toBe(false);
      expect(decide(s, ask({ actor, refinementDepth: 2 })).allow).toBe(true);
      expect(decide(s, ask({ actor, refinementDepth: 3 })).allow).toBe(false);
    }
  });

  it('require_known_licence refuses an unknown licence', () => {
    const c = caps({ licence: { license: '?', commercial_use: 'unknown', attribution_required: 'unknown', basis: '' } });
    expect(decide(settings({ require_known_licence: true }), ask({ caps: c })).allow).toBe(false);
    expect(decide(settings(), ask({ caps: c })).allow).toBe(true);
  });
});

// ── validation ────────────────────────────────────────────────────────────────────────────────────────────

const traits = (over: Partial<Traits> = {}): Traits => ({
  version: 1, seconds: 1.5, sound_ms: 1400, lead_silence_ms: 0, tail_silence_ms: 100, peak_dbfs: -3, lufs: -18,
  attack_ms: 5, decay_ms: 800, transient: 0.5, centroid_hz: 800, brightness: 0.5, noisiness: 0.1, noise_floor: 0.05,
  bands: {}, width: 0, fundamental_hz: 440, root: 69, root_note: 'A4', cents: 0, pitch_confidence: 0.95, pitch_source: 'yin',
  key: null, key_confidence: null, bpm: null, onsets: 1, tonal: 0.9, kind: 'one-shot' as Traits['kind'], category: 'other' as Traits['category'],
  category_confidence: 0.5, character: [], vector: [], ...over,
});
const extra = (over: Partial<Extra> = {}): Extra => ({
  true_peak_dbtp: -3, rms_dbfs: -18, dc_offset_db: -90, clipped_samples: 0, noise_floor_db: -80, pitch_stability_cents: 2,
  transient_count: 1, correlation: 1, truncated_tail: false, loop_points: [], ...over,
});
const pitched = (more: Record<string, unknown> = {}): SoundBrief => normaliseBrief({ type: 'pitched-one-shot', description: 'a bell', root_note: 'A4', duration_seconds: 1.5, ...more });
const hzAt = (cents: number) => 440 * 2 ** (cents / 1200);

describe('sound validation', () => {
  it('pitch passes within tolerance and fails outside it, reporting cents', () => {
    const ok = validate(pitched(), traits({ fundamental_hz: hzAt(10) }), extra());
    expect(ok.checks.pitch).toMatchObject({ verdict: 'pass', hard: true, why: '+10 cents' });
    expect(ok.suggested.some((s) => s.fix === 'retune -10 cents')).toBe(true);
    const bad = validate(pitched(), traits({ fundamental_hz: hzAt(-60) }), extra());
    expect(bad.checks.pitch!.verdict).toBe('fail');
    expect(bad.checks.pitch!.why).toMatch(/-60 cents from A4/);
    expect(bad.issues).toContain('pitch_outside_tolerance');
    const octave = validate(pitched(), traits({ fundamental_hz: 880 }), extra());
    expect(octave.issues).toContain('pitch_octave');
  });

  it('an unpitched type is not_applicable for pitch', () => {
    const b = normaliseBrief({ type: 'percussion', description: 'a snare' });
    const v = validate(b, traits({ fundamental_hz: 200, tonal: 0.1 }), extra());
    expect(v.checks.pitch!.verdict).toBe('not_applicable');
    expect(v.issues.some((i) => i.startsWith('pitch'))).toBe(false);
  });

  it('low pitch confidence or an atonal reading is uncertain, never fail', () => {
    for (const t of [traits({ pitch_confidence: 0.5, fundamental_hz: hzAt(400) }), traits({ fundamental_hz: null }), traits({ tonal: 0.2, fundamental_hz: hzAt(-300) })]) {
      const v = validate(pitched(), t, extra());
      expect(v.checks.pitch!.verdict).toBe('uncertain');
      expect(v.issues).not.toContain('pitch_outside_tolerance');
      expect(v.issues).toContain('pitch_unclear');
    }
  });

  it('clipping fails and suggests normalising', () => {
    const v = validate(pitched(), traits(), extra({ clipped_samples: 40 }));
    expect(v.checks.clipping).toMatchObject({ verdict: 'fail', hard: true });
    expect(v.issues).toContain('clipping');
    expect(v.suggested.some((s) => s.ops.normalize_db === -1)).toBe(true);
    expect(validate(pitched(), traits(), extra({ clipped_samples: 2 })).checks.clipping!.verdict).toBe('pass');
  });

  it('a truncated tail fails (hard only when natural_decay was asked) and suggests a fade', () => {
    const v = validate(pitched(), traits(), extra({ truncated_tail: true }));
    expect(v.checks.tail).toMatchObject({ verdict: 'fail', hard: false });
    expect(v.issues).toContain('truncated_tail');
    expect(v.suggested.some((s) => s.ops.fade_out_ms === 30)).toBe(true);
    expect(validate(pitched({ natural_decay: true }), traits(), extra({ truncated_tail: true })).checks.tail!.hard).toBe(true);
  });

  it('noise fails only when no_background_noise is set', () => {
    const noisy = extra({ noise_floor_db: -30 });
    const t = traits({ noise_floor: 0.5 });
    const plain = validate(pitched(), t, noisy);
    expect(plain.checks.noise!.verdict).toBe('not_applicable');
    expect(plain.issues).not.toContain('noise');
    const strict = validate(pitched({ no_background_noise: true }), t, noisy);
    expect(strict.checks.noise!.verdict).toBe('fail');
    expect(strict.issues).toContain('noise');
    expect(validate(pitched({ no_background_noise: true }), traits(), extra()).checks.noise!.verdict).toBe('pass');
  });

  it('artistic character always requires judgement', () => {
    for (const x of [extra(), extra({ clipped_samples: 99, truncated_tail: true })]) {
      expect(validate(pitched(), traits(), x).artistic_character).toBe('requires_judgement');
    }
  });

  it('duration too short / too long', () => {
    expect(validate(pitched(), traits({ seconds: 0.5 }), extra()).issues).toContain('too_short');
    const long = validate(pitched(), traits({ seconds: 3, sound_ms: 1200, tail_silence_ms: 1800 }), extra());
    expect(long.issues).toContain('too_long');
    expect(long.suggested.some((s) => s.ops.trim_silence === true)).toBe(true);
  });

  it('headline() carries the key numbers', () => {
    const h = headline(pitched(), traits({ fundamental_hz: hzAt(12), seconds: 1.2345 }), extra({ noise_floor_db: -70 }));
    expect(h).toMatchObject({ duration_seconds: 1.23, detected_note: 'A4', tuning_error_cents: 12, noise_floor_db: -70, true_peak_dbtp: -3 });
    const unp = headline(normaliseBrief({ type: 'percussion', description: 'a snare' }), traits(), extra());
    expect('tuning_error_cents' in unp).toBe(false);
  });

  it('measureExtra sees clipping, a cut-off tail and a clean decay in real PCM', () => {
    const n = SR; // 1 s stereo
    const cut = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { const v = 1.2 * Math.sin((2 * Math.PI * 220 * i) / SR); const c = Math.max(-1, Math.min(1, v)); cut[2 * i] = c; cut[2 * i + 1] = c; }
    const xc = measureExtra(cut);
    expect(xc.clipped_samples).toBeGreaterThan(100);
    expect(xc.truncated_tail).toBe(true);
    const decay = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { const v = 0.5 * Math.exp(-i / (SR * 0.08)) * Math.sin((2 * Math.PI * 220 * i) / SR); decay[2 * i] = v; decay[2 * i + 1] = v; }
    const xd = measureExtra(decay);
    expect(xd.clipped_samples).toBe(0);
    expect(xd.truncated_tail).toBe(false);
    expect(xd.correlation).toBeCloseTo(1, 1);
  });
});

// ── remote providers ──────────────────────────────────────────────────────────────────────────────────────

const KEY = 'sk_live_SECRET_abcdef123456';
const req = (count = 2, brief: SoundBrief = normaliseBrief({ type: 'one-shot', description: 'a whoosh', duration_seconds: 1.23 })): SoundRequest => ({
  brief, prompt: 'a whoosh', negative: 'vocals', count, duration_seconds: 1.23, seed: 7, idempotency_key: 'idem-1',
});
const audio = () => new Response(new Uint8Array([82, 73, 70, 70]), { status: 200 });
const settle = async (p: ElevenLabsProvider, id: string) => { for (let i = 0; i < 50; i++) { const s = await p.status(id); if (s.state !== 'generating') return s; await new Promise((r) => setTimeout(r, 0)); } throw new Error('never settled'); };

describe('scrub()', () => {
  it('removes the key and key-looking headers', () => {
    const s = scrub(`failed with ${KEY} and again ${KEY}; {"xi-api-key": "other-token-xyz"} Authorization: Bearer zzz`, KEY);
    expect(s).not.toContain(KEY);
    expect(s).not.toContain('other-token-xyz');
    expect(s).toContain('••••');
    expect(scrub('x'.repeat(1000), KEY).length).toBeLessThanOrEqual(400);
  });
});

describe('ElevenLabsProvider', () => {
  it('sends the documented body and header shape', async () => {
    const f = vi.fn<Fetch>(async () => audio());
    const p = new ElevenLabsProvider({ key: async () => KEY, fetch: f, model: 'm1', promptInfluence: 0.3 });
    const job = await p.submit(req(2));
    const st = await settle(p, job.id);
    expect(st).toMatchObject({ state: 'completed', completed: 2, requested: 2 });
    expect(f).toHaveBeenCalledTimes(2);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.elevenlabs.io/v1/sound-generation?output_format=wav_48000');
    expect(init!.method).toBe('POST');
    expect(init!.headers).toMatchObject({ 'xi-api-key': KEY, 'content-type': 'application/json' });
    expect(JSON.parse(init!.body as string)).toEqual({ text: 'a whoosh Avoid: vocals.', duration_seconds: 1.2, prompt_influence: 0.3, model_id: 'm1' });
    const res = await p.results(job.id);
    expect(res.map((r) => [r.index, r.format, r.bytes.length])).toEqual([[0, 'wav', 4], [1, 'wav', 4]]);
  });

  it('a 401 stops further requests and the key never leaks into errors or status', async () => {
    const f = vi.fn<Fetch>(async () => new Response(`{"detail":"invalid api key ${KEY}","xi-api-key":"${KEY}"}`, { status: 401 }));
    const p = new ElevenLabsProvider({ key: async () => KEY, fetch: f, parallel: 1 });
    const job = await p.submit(req(5));
    const st = await settle(p, job.id);
    expect(st.state).toBe('failed');
    expect(f).toHaveBeenCalledTimes(1);
    expect(st.error).toMatch(/HTTP 401 \(check the key\)/);
    expect(JSON.stringify(st)).not.toContain(KEY);
    const res = await p.results(job.id);
    expect(JSON.stringify(res)).not.toContain(KEY);
    expect(res[0]!.error).toBeDefined();
  });

  it('a network error that echoes the key is scrubbed too', async () => {
    const f = vi.fn<Fetch>(async () => { throw new Error(`socket closed for ${KEY}`); });
    const p = new ElevenLabsProvider({ key: async () => KEY, fetch: f, parallel: 1 });
    const job = await p.submit(req(1));
    const st = await settle(p, job.id);
    expect(st.state).toBe('failed');
    expect(JSON.stringify(st)).not.toContain(KEY);
  });

  it('no key fails without any request', async () => {
    const f = vi.fn<Fetch>(async () => audio());
    const p = new ElevenLabsProvider({ key: async () => '', fetch: f });
    const job = await p.submit(req(1));
    const st = await settle(p, job.id);
    expect(st.state).toBe('failed');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('HttpSoundProvider', () => {
  const BASE = 'https://gen.example.org/api';
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });

  it('rejects a malformed job id', async () => {
    for (const id of ['../../etc', 'a b', '', 42, 'x'.repeat(121)]) {
      const p = new HttpSoundProvider('h', 'Gen', { base: BASE, key: async () => KEY, fetch: async () => json({ id }) });
      await expect(p.submit(req(1))).rejects.toThrow(/no usable job id/);
    }
    const ok = new HttpSoundProvider('h', 'Gen', { base: BASE, key: async () => KEY, fetch: async () => json({ id: 'job-1.a:b' }) });
    await expect(ok.submit(req(1))).resolves.toEqual({ id: 'job-1.a:b' });
  });

  it('sends the key as a bearer token and the idempotency key', async () => {
    const f = vi.fn<Fetch>(async () => json({ id: 'j1' }));
    await new HttpSoundProvider('h', 'Gen', { base: `${BASE}/`, key: async () => KEY, fetch: f }).submit(req(1));
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`${BASE}/jobs`);
    expect(init!.headers).toMatchObject({ authorization: `Bearer ${KEY}`, 'idempotency-key': 'idem-1' });
  });

  it('refuses result URLs on another origin and fetches only same-origin ones', async () => {
    const f = vi.fn<Fetch>(async (u: string) => (u.endsWith('/results') ? json({ results: [
      { index: 0, format: 'wav', url: 'https://evil.example.com/steal' },
      { index: 1, format: 'wav', url: '//evil.example.com/x' },
      { index: 2, format: 'wav', url: '/api/files/2.wav' },
    ] }) : audio()));
    const res = await new HttpSoundProvider('h', 'Gen', { base: BASE, key: async () => KEY, fetch: f }).results('j1');
    expect(res[0]!.error).toMatch(/outside https:\/\/gen\.example\.org/);
    expect(res[1]!.error).toMatch(/outside/);
    expect(res[2]!.error).toBeUndefined();
    expect(res[2]!.bytes.length).toBe(4);
    const urls = f.mock.calls.map((c) => c[0]);
    expect(urls.some((u) => u.includes('evil'))).toBe(false);
    expect(urls).toContain('https://gen.example.org/api/files/2.wav');
  });

  it('results carry only GeneratedAudio fields; server extras are dropped', async () => {
    const f = vi.fn<Fetch>(async () => json({ results: [
      { index: 0, format: 'wav', data: btoa('RIFF'), model: 'm', seed: 3, zone: { root: 300, velocity: 2, rr: 1, evil: 1 }, __proto__: { x: 1 }, onload: 'alert(1)', html: '<script>', licence: 'mine' },
      { index: 1, format: 'wav', data: 'not base64 !!', extra: true },
      { index: 2, error: 'x'.repeat(1000), run: 'rm' },
    ] }));
    const res = await new HttpSoundProvider('h', 'Gen', { base: BASE, key: async () => KEY, fetch: f }).results('j1');
    const allowed = new Set(['index', 'bytes', 'format', 'model', 'seed', 'zone', 'error']);
    for (const r of res) for (const k of Object.keys(r)) expect(allowed.has(k)).toBe(true);
    expect(res[0]!.zone).toEqual({ root: 127, velocity: 1, rr: 1 });
    expect(new TextDecoder().decode(res[0]!.bytes)).toBe('RIFF');
    expect(res[1]!.error).toMatch(/not base64/);
    expect(res[2]!.error!.length).toBe(300);
  });

  it('HTTP errors and status never carry the key', async () => {
    const p = new HttpSoundProvider('h', 'Gen', { base: BASE, key: async () => KEY, fetch: async () => new Response(`bad key ${KEY}`, { status: 403 }) });
    const e = await p.capabilities().catch((x: Error) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/HTTP 403/);
    expect((e as Error).message).not.toContain(KEY);
    const st = await new HttpSoundProvider('h', 'Gen', { base: BASE, key: async () => KEY, fetch: async () => json({ state: 'hacked', completed: -3, requested: 'x', extra: 1 }) }).status('j1');
    expect(st).toEqual({ state: 'failed', completed: 0, requested: 0 });
  });
});
