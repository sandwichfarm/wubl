/**
 * Sound commissioning (issue #69): providers that generate elsewhere.
 *
 * ElevenLabsProvider: ElevenLabs' text-to-sound-effects API (POST /v1/sound-generation). One HTTP request makes
 *   one sound, synchronously; a commission's candidates are separate requests. Documented (2026-12): text,
 *   duration_seconds 0.5–30, prompt_influence 0–1, loop, model_id; output_format wav_48000; 40 credits per second
 *   when a duration is given. Pitch, seed and negative prompts are not parameters: pitch is asked for in words
 *   (`prompt`), there is no seed, and the negative prompt is folded into the text. The API states no licence, so
 *   licence stays unknown. Not verified against the live service from this repository (no key).
 *
 * HttpSoundProvider: any server that speaks the small "wubl sound server" protocol below, e.g. a local inference
 *   server wrapping an open text-to-audio model, or a specialist agent. Its answers are untrusted: capabilities
 *   are parsed defensively, results must be audio bytes (inline base64 or a URL on the same origin) and nothing
 *   it returns can do anything but become a candidate.
 *
 *   GET    {base}/capabilities            → SoundCapabilities (see provider.ts)
 *   POST   {base}/estimate   {request}    → { cost, unit, seconds, basis }
 *   POST   {base}/jobs       {request}    → { id, estimated_seconds? }        (Idempotency-Key header)
 *   GET    {base}/jobs/{id}               → { state, completed, requested, progress?, error? }
 *   GET    {base}/jobs/{id}/results       → { results: [{ index, format, data | url, model?, seed?, zone?, error? }] }
 *   DELETE {base}/jobs/{id}               → cancel
 *
 * Keys are fetched through `key()` just before each request and never kept on the provider, never put in an error
 * message, a commission, a project or anything an agent reads.
 */
import { parseCapabilities, fullFeatures, type GeneratedAudio, type ProviderJob, type ProviderJobStatus, type SoundCapabilities, type SoundEstimate, type SoundProvider, type SoundRequest } from './provider.ts';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Strip anything that looks like the key from text that may reach a person or an agent. */
export function scrub(text: string, key: string): string {
  let t = text.slice(0, 400);
  if (key && key.length >= 6) t = t.split(key).join('••••');
  return t.replace(/(xi-api-key|authorization|api[_-]?key)["':=\s]+[^\s"',}]+/gi, '$1: ••••');
}

const httpError = async (res: Response, key: string, what: string): Promise<Error> => {
  let body = '';
  try { body = await res.text(); } catch { /* none */ }
  const hint = res.status === 401 || res.status === 403 ? ' (check the key)' : res.status === 402 ? ' (out of credits?)' : res.status === 429 ? ' (rate limited)' : '';
  return new Error(scrub(`${what}: HTTP ${res.status}${hint}${body ? ` ${body.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`, key));
};

interface ElevenJob { readonly req: SoundRequest; done: GeneratedAudio[]; failed: number; state: ProviderJobStatus['state']; error?: string; readonly ac: AbortController }

export const ELEVENLABS_ID = 'elevenlabs';
export const ELEVENLABS_BASE = 'https://api.elevenlabs.io';
const CREDITS_PER_SECOND = 40;

export class ElevenLabsProvider implements SoundProvider {
  readonly id = ELEVENLABS_ID;
  readonly name = 'ElevenLabs sound effects';
  private jobs = new Map<string, ElevenJob>();
  private n = 0;

  constructor(private readonly o: { key: () => Promise<string>; fetch?: Fetch; base?: string; model?: string; promptInfluence?: number; parallel?: number }) {}

  private get f(): Fetch { return this.o.fetch ?? ((u, i) => fetch(u, i)); }

  async capabilities(): Promise<SoundCapabilities> {
    return {
      features: fullFeatures({ text_to_audio: 'native', pitch: 'prompt', duration: 'native', negative_prompt: 'prompt', variations: 'native', cancellation: 'native', loop: 'native' }),
      min_duration_seconds: 0.5, max_duration_seconds: 30, max_candidates: 8, formats: ['wav_48000', 'mp3_44100_128'], execution: 'remote', cost: 'metered',
      licence: { license: 'unknown', commercial_use: 'unknown', attribution_required: 'unknown', basis: 'the API response carries no licence; check ElevenLabs\' terms for your plan' },
      types: ['one-shot', 'pitched-one-shot', 'percussion', 'sustained', 'texture', 'foley', 'transition', 'loop', 'drum-kit'],
    };
  }

  async estimate(req: SoundRequest): Promise<SoundEstimate> {
    const secs = Math.min(30, Math.max(0.5, req.duration_seconds));
    return { cost: Math.ceil(CREDITS_PER_SECOND * secs * req.count), unit: 'credits', seconds: 4 + 3 * Math.ceil(req.count / (this.o.parallel ?? 2)), basis: `${CREDITS_PER_SECOND} credits per second × ${secs.toFixed(1)} s × ${req.count} (ElevenLabs' published rate with a set duration)` };
  }

  /** The body ElevenLabs receives for one sound (exported so the musician-facing preview and tests show it). */
  bodyOf(req: SoundRequest): Record<string, unknown> {
    const text = `${req.prompt}${req.negative ? ` Avoid: ${req.negative}.` : ''}`.slice(0, 1000);
    return {
      text, duration_seconds: Math.min(30, Math.max(0.5, Math.round(req.duration_seconds * 10) / 10)),
      prompt_influence: this.o.promptInfluence ?? 0.5,
      ...(req.brief.type === 'loop' ? { loop: true } : {}),
      ...(this.o.model ? { model_id: this.o.model } : {}),
    };
  }

  async submit(req: SoundRequest, signal?: AbortSignal): Promise<ProviderJob> {
    const id = `el-${++this.n}`;
    const ac = new AbortController();
    signal?.addEventListener('abort', () => ac.abort());
    const job: ElevenJob = { req, done: [], failed: 0, state: 'generating', ac };
    this.jobs.set(id, job);
    void this.run(job);
    return { id, estimated_seconds: (await this.estimate(req)).seconds ?? undefined };
  }

  private async run(job: ElevenJob): Promise<void> {
    const key = await this.o.key();
    if (!key) { job.state = 'failed'; job.error = 'no ElevenLabs key: add one in SAMPLES › GENERATE › PROVIDERS'; return; }
    const wav = job.req.brief.type !== 'loop';
    const url = `${(this.o.base ?? ELEVENLABS_BASE).replace(/\/$/, '')}/v1/sound-generation?output_format=${wav ? 'wav_48000' : 'mp3_44100_128'}`;
    const body = JSON.stringify(this.bodyOf(job.req));
    let next = 0;
    const worker = async () => {
      while (next < job.req.count && !job.ac.signal.aborted) {
        const index = next++;
        try {
          const res = await this.f(url, { method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/*' }, body, signal: job.ac.signal });
          if (!res.ok) throw await httpError(res, key, 'ElevenLabs');
          const bytes = new Uint8Array(await res.arrayBuffer());
          job.done.push({ index, bytes, format: wav ? 'wav' : 'mp3', model: this.o.model ?? 'API default (eleven_text_to_sound_v2 per the docs)' });
        } catch (e) {
          if (job.ac.signal.aborted) return;
          job.failed++;
          job.done.push({ index, bytes: new Uint8Array(0), format: 'none', error: scrub(e instanceof Error ? e.message : String(e), key) });
          // A refused key or empty balance fails every request the same way: stop rather than repeat it.
          if (/HTTP (401|402|403)/.test(String(e))) { job.error = scrub(String(e instanceof Error ? e.message : e), key); break; }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(job.req.count, this.o.parallel ?? 2) }, worker));
    if (job.ac.signal.aborted) { job.state = 'cancelled'; return; }
    const good = job.done.filter((d) => !d.error).length;
    job.state = good === job.req.count ? 'completed' : good ? 'partial' : 'failed';
    if (!good && !job.error) job.error = job.done.find((d) => d.error)?.error ?? 'nothing generated';
  }

  async status(id: string): Promise<ProviderJobStatus> {
    const j = this.jobs.get(id);
    if (!j) return { state: 'failed', completed: 0, requested: 0, error: 'unknown job (the page was reloaded?)' };
    const completed = j.done.filter((d) => !d.error).length;
    return { state: j.state, completed, requested: j.req.count, progress: (completed + j.failed) / j.req.count, ...(j.error ? { error: j.error } : {}) };
  }

  async results(id: string): Promise<GeneratedAudio[]> {
    const j = this.jobs.get(id);
    if (!j) throw new Error('unknown job');
    this.jobs.delete(id);
    return [...j.done].sort((a, b) => a.index - b.index);
  }

  async cancel(id: string): Promise<void> { this.jobs.get(id)?.ac.abort(); }
}

/** A provider reached over the wubl sound server protocol. */
export class HttpSoundProvider implements SoundProvider {
  readonly resumable = true;
  constructor(readonly id: string, readonly name: string, private readonly o: { base: string; key: () => Promise<string>; fetch?: Fetch }) {}

  private get f(): Fetch { return this.o.fetch ?? ((u, i) => fetch(u, i)); }
  private get base(): string { return this.o.base.replace(/\/$/, ''); }

  private get loopback(): boolean {
    const host = new URL(this.base).hostname;
    return host === 'localhost' || host === 'localhost.' || host === '[::1]' || /^127(?:\.\d+){3}$/.test(host);
  }

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    const key = await this.o.key();
    let res: Response;
    try {
      // A local server cannot forward an authorised local request to another origin by redirecting it.
      const redirect = this.loopback ? 'error' : 'follow';
      res = await this.f(`${this.base}${path}`, { ...init, redirect, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...(init.headers ?? {}) } });
    } catch (e) {
      throw new Error(scrub(`${this.name}: could not reach ${this.base} (${e instanceof Error ? e.message : String(e)}; the server must allow this page by CORS)`, key));
    }
    if (!res.ok) throw await httpError(res, key, this.name);
    const text = await res.text();
    if (text.length > 80 * 1024 * 1024) throw new Error(`${this.name}: answer too large`);
    try { return text ? JSON.parse(text) : null; } catch { throw new Error(`${this.name}: the answer was not JSON`); }
  }

  async capabilities(): Promise<SoundCapabilities> {
    const caps = parseCapabilities(await this.call('/capabilities'));
    // Only the host knows whether sending the request crosses the machine boundary.
    return this.loopback ? caps : { ...caps, execution: 'remote' };
  }

  /** What is sent: the request without anything the server does not need. Reference audio only when present (authorised). */
  private wire(req: SoundRequest) {
    const { conditioning, ...rest } = req;
    return { ...rest, ...(conditioning ? { conditioning: { wav_base64: b64(conditioning.wav), strength: conditioning.strength } } : {}) };
  }

  async estimate(req: SoundRequest): Promise<SoundEstimate> {
    const o = (await this.call('/estimate', { method: 'POST', body: JSON.stringify({ request: this.wire(req) }) })) as Record<string, unknown> | null;
    const cost = typeof o?.cost === 'number' && Number.isFinite(o.cost) && o.cost >= 0 ? o.cost : null;
    return { cost, unit: typeof o?.unit === 'string' ? o.unit.slice(0, 20) : 'unknown', seconds: typeof o?.seconds === 'number' ? o.seconds : null, basis: typeof o?.basis === 'string' ? `server: ${o.basis.slice(0, 120)}` : 'stated by the server' };
  }

  async submit(req: SoundRequest, signal?: AbortSignal): Promise<ProviderJob> {
    const o = (await this.call('/jobs', { method: 'POST', body: JSON.stringify({ request: this.wire(req) }), headers: { 'idempotency-key': req.idempotency_key }, ...(signal ? { signal } : {}) })) as Record<string, unknown> | null;
    if (typeof o?.id !== 'string' || !/^[\w.:-]{1,120}$/.test(o.id)) throw new Error(`${this.name}: no usable job id in the answer`);
    return { id: o.id, ...(typeof o.estimated_seconds === 'number' ? { estimated_seconds: o.estimated_seconds } : {}) };
  }

  async status(id: string): Promise<ProviderJobStatus> {
    const o = (await this.call(`/jobs/${encodeURIComponent(id)}`)) as Record<string, unknown> | null;
    const key = await this.o.key();
    const states = ['queued', 'generating', 'completed', 'partial', 'failed', 'cancelled'] as const;
    const state = states.find((s) => s === o?.state) ?? 'failed';
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.round(x)) : 0);
    return { state, completed: n(o?.completed), requested: n(o?.requested), ...(typeof o?.progress === 'number' ? { progress: o.progress } : {}), ...(typeof o?.error === 'string' ? { error: scrub(o.error, key).slice(0, 300) } : {}) };
  }

  async results(id: string): Promise<GeneratedAudio[]> {
    const o = (await this.call(`/jobs/${encodeURIComponent(id)}/results`)) as { results?: unknown } | null;
    if (!Array.isArray(o?.results)) throw new Error(`${this.name}: results is not a list`);
    const origin = new URL(this.base).origin;
    const secret = await this.o.key();
    const out: GeneratedAudio[] = [];
    for (const [i, r] of o.results.slice(0, 128).entries()) {
      const x = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      const index = typeof x.index === 'number' ? x.index : i;
      const format = typeof x.format === 'string' ? x.format.slice(0, 20) : 'wav';
      const meta = { index, format, ...(typeof x.model === 'string' ? { model: x.model.slice(0, 80) } : {}), ...(typeof x.seed === 'number' ? { seed: x.seed } : {}), ...(zoneOf(x.zone) ? { zone: zoneOf(x.zone)! } : {}) };
      if (typeof x.error === 'string') { out.push({ ...meta, bytes: new Uint8Array(0), error: scrub(x.error, secret).slice(0, 300) }); continue; }
      try {
        if (typeof x.data === 'string') out.push({ ...meta, bytes: unb64(x.data) });
        else if (typeof x.url === 'string') {
          const u = new URL(x.url, this.base);
          // Only the server's own origin: a result must not make the studio fetch arbitrary places.
          if (u.origin !== origin) throw new Error(`result ${index} points outside ${origin}`);
          const key = await this.o.key();
          const res = await this.f(u.href, { headers: key ? { authorization: `Bearer ${key}` } : {} });
          if (!res.ok) throw await httpError(res, key, `${this.name} download`);
          out.push({ ...meta, bytes: new Uint8Array(await res.arrayBuffer()) });
        } else throw new Error(`result ${index} has neither data nor url`);
      } catch (e) { out.push({ ...meta, bytes: new Uint8Array(0), error: scrub(e instanceof Error ? e.message : String(e), secret) }); }
    }
    return out;
  }

  async cancel(id: string): Promise<void> { await this.call(`/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
}

function zoneOf(v: unknown): { root: number; velocity: number; rr: number } | null {
  if (!v || typeof v !== 'object') return null;
  const z = v as Record<string, unknown>;
  return typeof z.root === 'number' && typeof z.velocity === 'number' ? { root: Math.max(0, Math.min(127, Math.round(z.root))), velocity: Math.max(0, Math.min(1, z.velocity)), rr: typeof z.rr === 'number' ? Math.max(0, Math.round(z.rr)) : 0 } : null;
}

const b64 = (b: Uint8Array): string => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
function unb64(s: string): Uint8Array {
  const clean = s.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error('data is not base64');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
