/**
 * Sound from a model on one of the musician's agent connections (OpenRouter today, the only provider that says which
 * models make sound). Three kinds, from what the provider reports (agent/capabilities.ts `soundKindOf`):
 *
 *   voice   `audio` output with tools, e.g. openai/gpt-audio(-mini): chat completions with
 *           `modalities: ["text","audio"]`, `audio: { voice, format: "pcm16" }` and `stream: true` (required, per
 *           OpenRouter's audio docs). The sound arrives as base64 PCM16 chunks in `choices[0].delta.audio.data`.
 *           It is a voice: words, singing, breaths, vocal chops. Not drums or instruments.
 *   music   `audio` output, a music model (Google's Lyria): the same request. OpenRouter documents no audio
 *           parameters for Lyria, so the answer is read in every shape the docs use for audio (streamed
 *           `delta.audio.data`, a whole `message.audio.data`, or an audio content part / data URL) and sniffed.
 *           Clips are 30 s (lyria-3-clip) or a full song; wubl trims to the brief afterwards.
 *   speech  `speech` output (text-to-speech): `POST /audio/speech` → audio bytes.
 *
 * Checked live on 2026-12-16 with these exact requests: openai/gpt-audio-mini streamed PCM16 in `delta.audio.data`
 * (1.6 s for a spoken "hey" at 24 kHz, OpenAI's output rate; OpenRouter states none) and cost $0.00012;
 * google/lyria-3-clip-preview streamed one `delta.audio.data` chunk holding a 30.8 s MP3 (ID3) and cost $0.04,
 * as listed. Every answer is still decoded and measured like any candidate.
 * Keys are those of the connection, opened just before each request and never kept here.
 */
import type { ModelInfo, SoundKind } from '../agent/capabilities.ts';
import { scrub, type Fetch } from './remote.ts';
import { fullFeatures, type GeneratedAudio, type ProviderJob, type ProviderJobStatus, type SoundCapabilities, type SoundEstimate, type SoundProvider, type SoundRequest } from './provider.ts';

export const LLM_PREFIX = 'conn:';
/** The PCM16 rate assumed for streamed audio (OpenAI's documented output rate). */
export const PCM_RATE = 24000;

/** What each kind is meant for: the brief types it is offered for. */
export const KIND_TYPES: Record<SoundKind, readonly string[]> = {
  music: ['loop', 'texture', 'transition', 'sustained'],
  voice: ['one-shot', 'pitched-one-shot', 'sustained', 'texture', 'transition'],
  speech: ['one-shot', 'sustained'],
};
export const KIND_LABEL: Record<SoundKind, string> = { music: 'music clips', voice: 'a voice: vocal one-shots and chops', speech: 'spoken words' };

interface Job { readonly req: SoundRequest; done: GeneratedAudio[]; failed: number; state: ProviderJobStatus['state']; error?: string; readonly ac: AbortController }

export interface LlmSoundOptions {
  readonly connection: string;
  readonly name: string;
  readonly kind: SoundKind;
  readonly info: ModelInfo;
  readonly baseURL: string;
  readonly key: () => Promise<string>;
  readonly fetch?: Fetch;
  readonly voice?: string;
  readonly parallel?: number;
}

export class LlmSoundProvider implements SoundProvider {
  readonly id: string;
  readonly name: string;
  private jobs = new Map<string, Job>();
  private n = 0;

  constructor(private readonly o: LlmSoundOptions) {
    this.id = `${LLM_PREFIX}${o.connection}`;
    this.name = o.name;
  }

  private get f(): Fetch { return this.o.fetch ?? ((u, i) => fetch(u, i)); }
  private get base(): string { return this.o.baseURL.replace(/\/+$/, ''); }
  get kind(): SoundKind { return this.o.kind; }
  get model(): string { return this.o.info.id; }

  async capabilities(): Promise<SoundCapabilities> {
    const k = this.o.kind;
    const clip = /clip/i.test(this.o.info.id);
    return {
      features: fullFeatures({ text_to_audio: 'native', pitch: 'prompt', duration: k === 'speech' ? 'none' : 'prompt', negative_prompt: 'prompt', variations: 'native', cancellation: 'native', ...(k === 'music' ? { loop: 'prompt' } : {}) }),
      // A music clip is as long as the model makes it: wubl trims afterwards (feasibility says so).
      min_duration_seconds: k === 'music' ? (clip ? 30 : 45) : 0,
      max_duration_seconds: k === 'music' ? (clip ? 30 : 300) : 30,
      max_candidates: 4,
      formats: k === 'speech' ? ['mp3'] : ['pcm16', 'wav', 'mp3'],
      execution: 'remote',
      cost: this.o.info.price ? 'metered' : 'unknown',
      licence: { license: 'unknown', commercial_use: 'unknown', attribution_required: 'unknown', basis: `the API states no licence for generated audio; check the model maker's terms (${this.o.info.id})` },
      types: KIND_TYPES[k],
    };
  }

  async estimate(req: SoundRequest): Promise<SoundEstimate> {
    const p = this.o.info.price;
    const per = p?.request ?? (p?.audio_output ? p.audio_output * 50 * Math.max(1, req.duration_seconds) + (p.prompt ?? 0) * 300 : null);
    const cost = per === null || per === undefined ? null : Math.round(per * req.count * 10000) / 10000;
    const basis = p?.request ? `${p.request} USD per request × ${req.count} (OpenRouter's listed price)` : p?.audio_output ? `about 50 audio tokens a second at ${p.audio_output} USD each (OpenRouter's listed price), × ${req.count}; a guess, the bill may differ` : 'the provider lists no price';
    return { cost, unit: 'USD', seconds: (this.o.kind === 'music' ? 25 : 6) * Math.ceil(req.count / (this.o.parallel ?? 2)), basis };
  }

  /** The words the model reads. */
  promptOf(req: SoundRequest): string {
    const secs = `${req.duration_seconds.toFixed(1)} seconds`;
    const avoid = req.negative ? ` Avoid: ${req.negative}.` : '';
    if (this.o.kind === 'speech') return req.prompt.slice(0, 2000);
    if (this.o.kind === 'music') return `${req.prompt} Length: about ${secs}. Instrumental unless the description asks for vocals.${avoid}`.slice(0, 2000);
    return `Make this sound with your voice, as an isolated dry recording of about ${secs}: ${req.prompt}.${avoid} Reply with the audio only; do not talk about it.`.slice(0, 2000);
  }

  /** The request body (exported for tests and the preview). */
  bodyOf(req: SoundRequest): Record<string, unknown> {
    if (this.o.kind === 'speech') return { model: this.o.info.id, input: this.promptOf(req), ...(this.o.voice ?? this.speech?.voice ? { voice: this.o.voice ?? this.speech!.voice } : {}), response_format: this.speech?.format ?? 'mp3' };
    return {
      model: this.o.info.id, stream: true, modalities: ['text', 'audio'],
      audio: { voice: this.o.voice ?? 'alloy', format: 'pcm16' },
      messages: [{ role: 'user', content: this.promptOf(req) }],
      ...(req.seed ? { seed: req.seed } : {}),
    };
  }

  async submit(req: SoundRequest, signal?: AbortSignal): Promise<ProviderJob> {
    const id = `llm-${++this.n}`;
    const ac = new AbortController();
    signal?.addEventListener('abort', () => ac.abort());
    const job: Job = { req, done: [], failed: 0, state: 'generating', ac };
    this.jobs.set(id, job);
    void this.run(job);
    return { id, estimated_seconds: (await this.estimate(req)).seconds ?? undefined };
  }

  /**
   * Text-to-speech models differ in voices and formats (Gemini: pcm/wav and named voices; Voxtral and ElevenLabs:
   * mp3/pcm and their own voices). OpenRouter lists both per model at `GET /audio/speech/models/{model}` (`supported_parameters.voice.values`): the first
   * voice is used, and wav, then mp3, then pcm (24 kHz assumed: the rate isn't documented).
   */
  private speech: { voice: string | null; format: string } | null = null;
  private async speechSetup(key: string, signal: AbortSignal): Promise<void> {
    if (this.speech) return;
    let voices: unknown[] = [], formats: unknown[] = [];
    try {
      const res = await this.f(`${this.base}/audio/speech/models/${this.o.info.id}`, { signal, headers: key ? { authorization: `Bearer ${key}` } : {} });
      if (res.ok) {
        const find = (o: unknown, k: string): unknown[] => { if (!o || typeof o !== 'object') return []; const v = (o as Record<string, unknown>)[k]; if (v && typeof v === 'object') { const e = (v as { enum?: unknown; values?: unknown }).values ?? (v as { enum?: unknown }).enum; if (Array.isArray(e)) return e; } if (Array.isArray(v)) return v; for (const x of Object.values(o)) { const f = find(x, k); if (f.length) return f; } return []; };
        const j = (await res.json()) as unknown;
        voices = find(j, 'voice'); formats = find(j, 'response_format');
      }
    } catch { /* unknown: defaults */ }
    const fs = formats.filter((x): x is string => typeof x === 'string');
    this.speech = { voice: typeof voices[0] === 'string' ? voices[0] : (typeof voices[0] === 'object' && voices[0] && typeof (voices[0] as { id?: unknown }).id === 'string' ? (voices[0] as { id: string }).id : null), format: ['wav', 'mp3', 'pcm'].find((x) => fs.includes(x)) ?? 'mp3' };
  }

  private async one(key: string, req: SoundRequest, signal: AbortSignal): Promise<{ bytes: Uint8Array; format: string }> {
    const speech = this.o.kind === 'speech';
    if (speech) await this.speechSetup(key, signal);
    const res = await this.f(`${this.base}/${speech ? 'audio/speech' : 'chat/completions'}`, {
      method: 'POST', signal, body: JSON.stringify(this.bodyOf(req)),
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), 'x-title': 'wubl' },
    });
    if (!res.ok) {
      let body = '';
      try { body = (await res.text()).replace(/\s+/g, ' ').slice(0, 240); } catch { /* none */ }
      throw new Error(scrub(`${this.o.name}: HTTP ${res.status}${res.status === 402 ? ' (out of credits?)' : res.status === 401 || res.status === 403 ? ' (check the key)' : ''}${body ? ` ${body}` : ''}`, key));
    }
    if (speech) { const bytes = new Uint8Array(await res.arrayBuffer()); return { bytes, format: sniff(bytes) ?? (this.speech?.format === 'pcm' ? `pcm_s16_${PCM_RATE}_1` : 'mp3') }; }
    return readAudio(res);
  }

  private async run(job: Job): Promise<void> {
    let key = '';
    try { key = await this.o.key(); } catch (e) { job.state = 'failed'; job.error = e instanceof Error ? e.message : String(e); return; }
    let next = 0;
    const worker = async () => {
      while (next < job.req.count && !job.ac.signal.aborted) {
        const index = next++;
        try {
          const a = await this.one(key, job.req, job.ac.signal);
          job.done.push({ index, bytes: a.bytes, format: a.format, model: this.o.info.id });
        } catch (e) {
          if (job.ac.signal.aborted) return;
          job.failed++;
          const msg = scrub(e instanceof Error ? e.message : String(e), key);
          job.done.push({ index, bytes: new Uint8Array(0), format: 'none', error: msg });
          if (/HTTP (401|402|403)/.test(msg)) { job.error = msg; break; }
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

/** The container a byte string is in, by its first bytes. */
export function sniff(b: Uint8Array): string | null {
  const s = String.fromCharCode(...b.subarray(0, 4));
  if (s === 'RIFF') return 'wav';
  if (s === 'fLaC') return 'flac';
  if (s === 'OggS') return 'ogg';
  if (s.startsWith('ID3') || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return 'mp3';
  return null;
}

function unb64(s: string): Uint8Array {
  const clean = s.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error('audio data is not base64');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Audio in a whole (non-streamed) chat answer, in any of the shapes the docs use. */
export function audioInMessage(m: unknown): Uint8Array | null {
  const msg = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const a = msg.audio as { data?: unknown } | undefined;
  if (typeof a?.data === 'string' && a.data) return unb64(a.data);
  if (Array.isArray(msg.content)) {
    for (const part of msg.content as Record<string, unknown>[]) {
      const inner = (part?.audio ?? part?.output_audio ?? part?.input_audio) as { data?: unknown } | undefined;
      if (typeof inner?.data === 'string') return unb64(inner.data);
      const url = (part?.audio_url as { url?: unknown } | undefined)?.url ?? part?.url;
      if (typeof url === 'string' && url.startsWith('data:audio')) return unb64(url);
    }
  }
  if (typeof msg.content === 'string') {
    const d = /data:audio\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/.exec(msg.content);
    if (d) return unb64(d[0]);
  }
  return null;
}

/** A chat-completions answer (streamed or not) → audio bytes and their format. */
export async function readAudio(res: Response): Promise<{ bytes: Uint8Array; format: string }> {
  const type = res.headers.get('content-type') ?? '';
  const text = await res.text();
  if (/event-stream/.test(type) || /^\s*data:/.test(text)) {
    const chunks: Uint8Array[] = [];
    let whole: Uint8Array | null = null;
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!data || data === '[DONE]') continue;
      let ev: { choices?: { delta?: { audio?: { data?: unknown } }; message?: unknown }[]; error?: { message?: string } };
      try { ev = JSON.parse(data); } catch { continue; }
      if (ev.error?.message) throw new Error(ev.error.message.slice(0, 240));
      const c = ev.choices?.[0];
      const d = c?.delta?.audio?.data;
      if (typeof d === 'string' && d) chunks.push(unb64(d));
      if (c?.message) whole = audioInMessage(c.message) ?? whole;
    }
    const bytes = chunks.length ? concat(chunks) : whole;
    if (!bytes?.length) throw new Error('the answer carried no audio');
    return { bytes, format: sniff(bytes) ?? `pcm_s16_${PCM_RATE}_1` };
  }
  let j: { choices?: { message?: unknown }[]; error?: { message?: string } };
  try { j = JSON.parse(text); } catch { throw new Error('the answer was neither audio nor JSON'); }
  if (j.error?.message) throw new Error(j.error.message.slice(0, 240));
  const bytes = audioInMessage(j.choices?.[0]?.message);
  if (!bytes?.length) throw new Error('the answer carried no audio');
  return { bytes, format: sniff(bytes) ?? `pcm_s16_${PCM_RATE}_1` };
}
