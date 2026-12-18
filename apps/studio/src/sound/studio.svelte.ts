/**
 * Sound commissioning (issue #69) inside the studio: wires the commission manager (jobs.ts) to the sample store,
 * the sample measurements, the keymap, the renderer and the musician's settings. The `sound` agent tool and the
 * SAMPLES › GENERATE / COMMISSIONS panes both call this class, so they behave the same.
 *
 * What lives where:
 *   commissions      localStorage `wubl.commissions` (briefs, ids, measurements; never credentials or audio)
 *   candidate audio  the sample store, marked `candidate` (hidden from the library until adopted)
 *   provider setup   localStorage `wubl.sound.providers`; keys sealed by the studio's key vault (secrets.ts) when it is on
 *   settings         localStorage `wubl.sound` (policy.ts)
 *   the project      changes only through `map` (a keymap or a layer track): one undoable step, guarded like any edit
 */
import { contextOf, encodeWav, newId, type Keymap, type Project } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { decodeAudioFile, deleteSampleBytes, getSample, listSamples, putSample, updateSampleInfo, type Provenance, type SampleInfo } from '../samples.ts';
import { samplesUsed, SAMPLER } from '../audio-clips.ts';
import { dropTrack } from '../edit.ts';
import { library, openId } from '../library.ts';
import { compare as compareAudio, loudness, masking, onsets, spectrum, stereo, noteName } from '../analysis/audio.ts';
import { toMono } from '../analysis/dsp.ts';
import { render, type Range } from '../ears.ts';
import type { Secret } from '../agent/connections.ts';
import type { Vault } from '../agent/vault.ts';

/** The studio's key vault, loaded lazily (and opened by the system keystore first, where there is one). */
async function vaultOf(_s: Store): Promise<Vault> { const m = await import('../secrets.ts'); await m.startVault(); return m.vault; }
import { normaliseBrief, parseNote, BriefError, type SoundBrief } from './brief.ts';
import { decodeDelivered } from './codec.ts';
import { Commissions, SoundError, type Candidate, type Commission, type RefineMethod, type SoundEvent } from './jobs.ts';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Actor, type SoundSettings } from './policy.ts';
import { ProceduralProvider, PROCEDURAL_ID } from './procedural.ts';
import { ELEVENLABS_ID, ElevenLabsProvider, HttpSoundProvider } from './remote.ts';
import type { SoundCapabilities, SoundProvider } from './provider.ts';
import { LlmSoundProvider } from './llm.ts';
import type { SoundKind } from '../agent/capabilities.ts';
import { measureExtra, validate } from './validate.ts';

export { SoundError, BriefError };

/** A remote provider the musician set up. The key is sealed under the vault (or kept as typed when the vault is off). */
export interface ProviderConfig {
  readonly id: string;
  readonly kind: 'elevenlabs' | 'http';
  readonly name: string;
  /** http: the server's base URL; elevenlabs: optional regional base. */
  readonly base: string;
  readonly model: string;
  readonly secret?: Secret;
}

const COMMISSIONS = 'wubl.commissions';
const PROVIDERS = 'wubl.sound.providers';
const KEEP = 60;
const SR = 48000;

const ls = typeof localStorage === 'undefined' ? null : localStorage;
function read<T>(key: string, d: T): T { try { const raw = ls?.getItem(key); return raw ? (JSON.parse(raw) as T) : d; } catch { return d; } }

/** Commissions without what is heavy or recomputable (similarity vectors). */
function slim(list: readonly Commission[]): unknown {
  return list.slice(0, KEEP).map((c) => ({ ...c, candidates: c.candidates.map((x) => (x.traits ? { ...x, traits: { ...x.traits, vector: [] } } : x)) }));
}

export class SoundWork {
  /** Bumped on every change, for the panes. */
  version = $state(0);
  settings = $state<SoundSettings>(DEFAULT_SETTINGS);
  configs = $state<ProviderConfig[]>([]);
  /** A commission to bring into view in SAMPLES › COMMISSIONS (set by SHOW IN SAMPLES in the chat; the pane clears it). */
  focus = $state<string | null>(null);
  readonly jobs: Commissions;
  private readonly procedural = new ProceduralProvider();
  private remote: SoundProvider[] = [];
  /** Models on the agent's connections that make sound (set by the agent panel, which holds the connections). */
  private fromConnections: LlmSoundProvider[] = [];

  constructor(private readonly s: Store) {
    this.settings = loadSettings();
    this.configs = read<ProviderConfig[]>(PROVIDERS, []);
    // Keys kept as typed are sealed as soon as the vault is open (at once with the desktop's system keystore).
    void this.protect().catch(() => {});
    this.buildProviders();
    this.jobs = new Commissions({
      providers: () => [this.procedural, ...this.remote, ...this.fromConnections],
      settings: () => this.settings,
      mode: () => this.s.agentMode,
      project: () => openId() ?? 'unsaved',
      now: () => Date.now(),
      decode: (a) => decodeDelivered(a.bytes, a.format, (bytes, name) => decodeAudioFile(bytes, name)),
      store: async (pcm, name, c) => {
        const put = await putSample(pcm, name, { candidate: c });
        if (put.ok) await this.s.audioWork.refreshSamples();
        return put.ok ? { ok: true, id: put.id } : put;
      },
      measure: (id, brief) => this.measure(id, brief),
      drop: (id) => this.drop(id),
      adopt: (c, cand, name) => this.adoptSample(c, cand, name),
      persist: (list) => { try { ls?.setItem(COMMISSIONS, JSON.stringify(slim(list))); } catch { /* full: keep in memory */ } this.version++; },
      notify: (e) => this.notify(e),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      referenceWav: async (id) => this.wavOf(id),
    }, read<Commission[]>(COMMISSIONS, []));
    void this.jobs.recover();
    if (typeof window !== 'undefined') window.setTimeout(() => void this.cleanup(), 5000);
    // A reload right after the first save must not leave this page's commissions behind as 'unsaved'.
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => this.rehome());
  }

  // ------------------------------------------------------------ providers and settings

  private buildProviders(): void {
    const keyOf = (c: ProviderConfig) => async () => {
      if (!c.secret) return '';
      if ('plain' in c.secret) return c.secret.plain;
      return (await vaultOf(this.s)).open(`sound:${c.id}`, c.secret.sealed);
    };
    this.remote = this.configs.map((c) => c.kind === 'elevenlabs'
      ? new ElevenLabsProvider({ key: keyOf(c), ...(c.base ? { base: c.base } : {}), ...(c.model ? { model: c.model } : {}) })
      : new HttpSoundProvider(c.id, c.name, { base: c.base, key: keyOf(c) }));
    this.jobs?.forgetCaps();
  }

  /**
   * The connections whose model makes sound and that the musician uses as a sound provider. A newly offered one starts
   * enabled (choosing SOUND on the connection was the decision); remote and paid rules still apply to it.
   */
  setConnectionProviders(list: readonly LlmSoundProvider[]): void {
    const fresh = list.filter((p) => !this.fromConnections.some((x) => x.id === p.id) && this.settings.enabled[p.id] === undefined);
    this.fromConnections = [...list];
    this.jobs?.forgetCaps();
    if (fresh.length) this.setSettings({ enabled: { ...this.settings.enabled, ...Object.fromEntries(fresh.map((p) => [p.id, true])) } });
    else this.version++;
  }

  setSettings(patch: Partial<SoundSettings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    this.version++;
  }

  /** Add or change a remote provider; a new key is sealed when the vault is unlocked. */
  async saveProvider(c: Omit<ProviderConfig, 'secret'>, key?: string): Promise<void> {
    if (c.kind === 'http') { try { const u = new URL(c.base); if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(); } catch { throw new SoundError('the server address must be an http(s) URL'); } }
    const have = this.configs.find((x) => x.id === c.id);
    let secret = have?.secret;
    if (key !== undefined) {
      const v = await vaultOf(this.s);
      secret = !key ? undefined : v.state === 'unlocked' ? { sealed: await v.seal(`sound:${c.id}`, key) } : v.state === 'locked' ? (() => { throw new SoundError('unlock the keys (AGENT › KEYS) to store a key'); })() : { plain: key };
    }
    const next: ProviderConfig = { ...c, ...(secret ? { secret } : {}) };
    this.configs = [...this.configs.filter((x) => x.id !== c.id), next];
    ls?.setItem(PROVIDERS, JSON.stringify(this.configs));
    this.buildProviders();
    this.version++;
  }

  /** How many provider keys the vault holds. */
  get sealedCount(): number { return this.configs.filter((c) => c.secret && 'sealed' in c.secret).length; }

  /** Seal every provider key still kept as typed (the vault was just opened). Resolves to how many were sealed. */
  async protect(): Promise<number> {
    if (!this.configs.some((c) => c.secret && 'plain' in c.secret)) return 0;
    const v = await vaultOf(this.s);
    const plain = this.configs.filter((c) => c.secret && 'plain' in c.secret);
    if (!plain.length || v.state !== 'unlocked') return 0;
    this.configs = await Promise.all(this.configs.map(async (c) => (c.secret && 'plain' in c.secret ? { ...c, secret: { sealed: await v.seal(`sound:${c.id}`, c.secret.plain) } } : c)));
    ls?.setItem(PROVIDERS, JSON.stringify(this.configs));
    this.buildProviders();
    this.version++;
    return plain.length;
  }

  /** The vault was reset: sealed provider keys cannot be opened any more. The providers stay, without keys. */
  dropSealed(): void {
    if (!this.configs.some((c) => c.secret && 'sealed' in c.secret)) return;
    this.configs = this.configs.map((c) => (c.secret && 'sealed' in c.secret ? (({ secret: _, ...rest }) => rest)(c) : c));
    ls?.setItem(PROVIDERS, JSON.stringify(this.configs));
    this.buildProviders();
    this.version++;
  }

  removeProvider(id: string): void {
    this.configs = this.configs.filter((x) => x.id !== id);
    ls?.setItem(PROVIDERS, JSON.stringify(this.configs));
    const { [id]: _drop, ...enabled } = this.settings.enabled;
    this.setSettings({ enabled });
    this.buildProviders();
  }

  /** Every provider, its capabilities and whether it can be used now. Never includes keys. */
  async providers(): Promise<{ id: string; name: string; enabled: boolean; ready: boolean; why?: string; capabilities: SoundCapabilities | null; group: 'builtin' | 'service' | 'connection'; kind?: SoundKind; model?: string }[]> {
    const out = [];
    for (const p of [this.procedural, ...this.remote, ...this.fromConnections]) {
      const cfg = this.configs.find((c) => c.id === p.id || (c.kind === 'elevenlabs' && p.id === ELEVENLABS_ID));
      let caps: SoundCapabilities | null = null, why: string | undefined;
      try { caps = await this.jobs.providerCaps(p.id); } catch (e) { why = e instanceof Error ? e.message : String(e); }
      const enabled = !!this.settings.enabled[p.id];
      const needsKey = cfg?.kind === 'elevenlabs' && !cfg.secret;
      const locked = cfg?.secret && 'sealed' in cfg.secret && (await vaultOf(this.s)).state !== 'unlocked';
      if (!why && needsKey) why = 'no key';
      if (!why && locked) why = 'keys are locked (AGENT › KEYS)';
      if (!why && caps?.execution === 'remote' && (this.settings.local_only || !this.settings.allow_remote)) why = 'remote generation is not allowed';
      const group = p === this.procedural ? 'builtin' as const : p instanceof LlmSoundProvider ? 'connection' as const : 'service' as const;
      out.push({ id: p.id, name: p.name, enabled, ready: enabled && !why && !!caps, ...(why ? { why } : {}), capabilities: caps, group, ...(p instanceof LlmSoundProvider ? { kind: p.kind, model: p.model } : {}) });
    }
    return out;
  }

  // ------------------------------------------------------------ briefs and project context

  /**
   * A brief from the agent's or the pane's fields. Project context (§12) is added only as words, and only what the
   * brief asks for: tempo, key, the brief's mood and genre, the names of tracks to complement or leave room for.
   * No audio and no private notes are read here.
   */
  brief(input: Record<string, unknown>, extra: readonly string[] = []): { brief: SoundBrief; context: string[] } {
    const b = normaliseBrief(input, extra);
    const words: string[] = [];
    const cx = b.context;
    if (cx) {
      const p = this.s.project;
      const br = contextOf(p).brief;
      if (cx.include_tempo) words.push(`for a song at ${Math.round(p.bpm)} BPM`);
      if (cx.include_key && br?.key) words.push(`fits ${br.key}`);
      if (cx.include_brief && br) {
        const bits = [br.genre?.length ? br.genre.join(', ') : '', br.mood?.length ? `${br.mood.join(', ')} mood` : ''].filter(Boolean);
        if (bits.length) words.push(bits.join(', '));
      }
      if (cx.section) words.push(`for the ${cx.section} section`);
      const name = (n: number) => p.tracks[n - 1]?.name;
      const comp = (cx.complement_tracks ?? []).map(name).filter(Boolean);
      if (comp.length) words.push(`complements ${comp.join(' and ')}`);
      const avoid = (cx.avoid_masking_tracks ?? []).map(name).filter(Boolean);
      if (avoid.length) words.push(`leaves room for ${avoid.join(' and ')}, does not compete with them`);
    }
    return { brief: b, context: words };
  }

  // ------------------------------------------------------------ commissioning

  async commission(input: Record<string, unknown>, o: { actor: Actor; provider?: string; approved?: boolean; force?: boolean; draft?: boolean; extra?: readonly string[] }): Promise<{ commission: Commission; duplicate?: true; draft?: true }> {
    const { brief, context } = this.brief(input, o.extra ?? []);
    let conditioning: Uint8Array | undefined;
    if (brief.reference_sample) {
      const id = this.resolveSample(brief.reference_sample);
      conditioning = (await this.wavOf(id)) ?? undefined;
      if (!conditioning) throw new SoundError('the reference sample is not in this browser');
    }
    return this.jobs.commission({ ...brief, ...(brief.reference_sample ? { reference_sample: this.resolveSample(brief.reference_sample) } : {}) }, {
      actor: o.actor, ...(o.provider ? { provider: o.provider } : {}), ...(o.approved ? { approved: true } : {}), ...(o.force ? { force: true } : {}), ...(o.draft ? { draft: true } : {}),
      ...(conditioning ? { conditioning } : {}), promptExtra: context,
    });
  }

  private resolveSample(q: string): string {
    const all = this.s.samples;
    const hit = all.find((x) => x.id === q) ?? all.find((x) => x.id.slice(7).startsWith(q.replace(/^sha256:/, ''))) ?? all.find((x) => x.name.toLowerCase() === q.toLowerCase());
    if (!hit) throw new SoundError(`no sample "${q}" in the library`);
    return hit.id;
  }

  /** A stored sample as a mono 48 kHz 32-bit WAV (what is sent for audio conditioning, when allowed). */
  private async wavOf(id: string): Promise<Uint8Array | null> {
    const pcm = await getSample(id);
    if (!pcm) return null;
    const m = toMono(pcm).subarray(0, SR * 30);
    return encodeWav(interleave(m), SR, 'f32');
  }

  private async measure(id: string, brief: SoundBrief) {
    const traits = await this.s.audioWork.measure(id);
    const pcm = await getSample(id);
    if (!traits || !pcm) return null;
    const extra = measureExtra(pcm);
    return { traits, extra, validation: validate(brief, traits, extra) };
  }

  /** Everything that still refers to a sample: the open song, its undo history, its variants, saved projects. */
  async referenced(): Promise<Set<string>> {
    const out = new Set<string>();
    const add = (p: Project | null | undefined) => {
      if (!p) return;
      for (const id of samplesUsed(p)) out.add(id);
      for (const v of contextOf(p).variants ?? []) for (const id of samplesUsed(v.project as Project)) out.add(id);
    };
    add(this.s.project);
    for (const p of this.s.historyProjects()) add(p);
    try {
      for (const info of await library.list()) {
        add(await library.load(info.id));
        for (const v of info.versions) add(await library.loadVersion(info.id, v.n));
      }
    } catch { /* no library: the open song only */ }
    for (const x of await listSamples()) if (x.editOf && !x.candidate) out.add(x.editOf.from);
    return out;
  }

  /** Delete a candidate's audio unless something refers to it (or it was adopted meanwhile). */
  private async drop(id: string): Promise<boolean> {
    const info = this.s.audioWork.info(id);
    if (info && !info.candidate) return false;
    if ((await this.referenced()).has(id)) return false;
    // Another candidate (a duplicate delivery) may share the same bytes.
    const shared = this.jobs.list.some((c) => c.candidates.some((x) => x.sample === id && x.status !== 'rejected' && x.status !== 'expired' && x.status !== 'failed'));
    if (shared) return false;
    await deleteSampleBytes(id);
    this.s.studio.dropSample(id);
    await this.s.audioWork.refreshSamples();
    return true;
  }

  private async adoptSample(c: Commission, cand: Candidate, name: string): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
    const id = cand.sample!;
    const info = this.s.audioWork.info(id);
    if (!info) return { ok: false, reason: 'its audio is no longer in this browser' };
    const lic = c.licence;
    const generated: Provenance = info.generated ?? {
      origin: 'generated', provider: c.provider, model: cand.model ?? null, commission_id: c.id, candidate_id: cand.id, parent_candidate: cand.parent ?? null,
      seed: cand.seed ?? null, generated_at: new Date(c.updated).toISOString(), license: lic.license, commercial_use: lic.commercial_use,
      attribution_required: lic.attribution_required, license_basis: lic.basis, content_hash: id,
      ...(this.settings.keep_prompts ? { brief: c.brief, prompt: c.sent.prompt } : {}),
      processing_history: [],
    };
    // The licence goes into ABOUT only when the provider stated it; unknown stays absent (never guessed).
    const about = { ...(info.about ?? {}), source: `generated: ${c.provider} (${c.id})`, ...(lic.license !== 'unknown' ? { license: lic.license } : {}), tags: [...new Set([...(info.about?.tags ?? []), 'generated', ...c.brief.character.slice(0, 6)])] };
    const next = await updateSampleInfo(id, { candidate: null, generated, name, about });
    if (!next) return { ok: false, reason: 'its audio is no longer in this browser' };
    await this.s.audioWork.refreshSamples();
    return { ok: true, id };
  }

  /** Adopt candidates into the library (idempotent). */
  async adopt(ids: readonly string[], name?: string): Promise<Candidate[]> {
    const out: Candidate[] = [];
    for (const [i, id] of ids.entries()) out.push(await this.jobs.adopt(id, name && ids.length > 1 ? `${name} ${i + 1}` : name));
    return out;
  }

  /**
   * Correct a candidate nondestructively: an edited copy (retune, trim, fade, normalise) becomes a new candidate
   * beside it, linked to it; the original stays as delivered.
   */
  async correct(id: string, ops: Record<string, number | boolean>): Promise<Candidate> {
    const hit = this.jobs.candidate(id);
    if (!hit?.cand.sample) throw new SoundError(`no candidate "${id}" with audio`);
    const { c, cand } = hit;
    const cid = `${c.id}_${String(c.candidates.length + 1).padStart(2, '0')}`;
    const r = await this.s.audioWork.editSample(cand.sample!, ops, { name: `${this.s.audioWork.info(cand.sample!)?.name ?? c.brief.name} fixed`.slice(0, 64), candidate: { commission: c.id, candidate: cid } });
    if (!r.ok) throw new SoundError(r.reason);
    // The edit copy of a candidate carries the candidate's provenance once adopted (see adoptSample); note the op.
    const note = Object.entries(ops).map(([k, v]) => `${k} ${v}`).join(', ');
    return this.jobs.addDerived(c, cand, r.id, note, await this.measure(r.id, c.brief));
  }

  /**
   * Refine a candidate: a new commission whose brief is the parent's with the changes, linked to the candidate.
   * The method is the most faithful one allowed: audio-conditioned (the provider hears the candidate) when it can
   * and sharing is allowed; else regenerating from the candidate's seed with the changes (keeps the timbre only
   * where the provider is deterministic); else words alone (the timbre is not kept).
   */
  async refine(id: string, a: { instruction: string; preserve?: readonly string[]; changes?: Record<string, unknown>; candidates?: number; actor: Actor; approved?: boolean }): Promise<{ commission: Commission; method: RefineMethod; preserves_timbre: string }> {
    const hit = this.jobs.candidate(id);
    if (!hit) throw new SoundError(`no candidate "${id}"`);
    const { c, cand } = hit;
    if (!cand.sample) throw new SoundError(`${id} has no audio to refine`);
    const p = this.jobs.provider(c.provider);
    const caps = await this.jobs.providerCaps(c.provider);
    const remote = caps.execution === 'remote';
    const canHear = caps.features.audio_conditioning !== 'none' && (!remote || this.settings.allow_audio_sharing);
    const method: RefineMethod = canHear ? 'audio-conditioned' : caps.features.seed === 'native' && cand.seed !== undefined ? 'seeded-regeneration' : 'prompt-only';
    const changes = a.changes ?? {};
    const allowed = ['attack_ms', 'decay_ms', 'duration_seconds', 'root_note', 'character', 'dry', 'isolated', 'negative_prompt'];
    const bad = Object.keys(changes).filter((k) => !allowed.includes(k));
    if (bad.length) throw new SoundError(`changes can hold ${allowed.join(', ')} (not ${bad.join(', ')})`);
    const preserve = (a.preserve ?? []).slice(0, 8);
    const prev = c.brief;
    const input: Record<string, unknown> = {
      type: prev.type, name: prev.name, category: prev.category, character: [...new Set([...prev.character, ...((changes.character as string[] | undefined) ?? [])])],
      description: `${prev.description} Revision: ${a.instruction}${preserve.length ? ` Keep: ${preserve.join(', ')}.` : ''}`.slice(0, 2000),
      musical: { ...prev.musical, ...(changes.attack_ms !== undefined ? { attack_ms: changes.attack_ms } : {}), ...(changes.decay_ms !== undefined ? { decay_ms: changes.decay_ms } : {}), ...(changes.duration_seconds !== undefined ? { duration_seconds: changes.duration_seconds } : {}), ...(changes.root_note !== undefined ? { root_note: changes.root_note } : {}) },
      constraints: { ...prev.constraints, ...(changes.dry !== undefined ? { dry: changes.dry } : {}), ...(changes.isolated !== undefined ? { isolated: changes.isolated } : {}) },
      ...(changes.negative_prompt !== undefined ? { negative_prompt: changes.negative_prompt } : prev.negative_prompt ? { negative_prompt: prev.negative_prompt } : {}),
      output: prev.output, candidates: a.candidates ?? Math.min(3, prev.candidates),
      ...(prev.seed !== undefined ? { seed: prev.seed } : {}),
    };
    // The nested musical fields carry the parent's root as a number: hand normaliseBrief the name.
    const mus = input.musical as Record<string, unknown>;
    if (typeof mus.root === 'number' && mus.root_note === undefined) mus.root_note = noteName(mus.root);
    delete mus.root;
    if (typeof mus.root_note === 'string' && parseNote(mus.root_note) === null) throw new SoundError(`root_note "${mus.root_note}" is not a note`);
    if (prev.type === 'multisample' || prev.type === 'drum-kit') throw new SoundError('refine one sound at a time: regenerate a zone with commission instead');
    const brief = normaliseBrief(input);
    const conditioning = method === 'audio-conditioned' ? (await this.wavOf(cand.sample)) ?? undefined : undefined;
    void p;
    const r = await this.jobs.commission(brief, {
      actor: a.actor, provider: c.provider, ...(a.approved ? { approved: true } : {}), depth: c.depth + 1,
      parent: { candidate: cand.id, commission: c.id, method, instruction: a.instruction.slice(0, 500), preserve },
      refineSeed: method === 'seeded-regeneration' ? cand.seed ?? null : null, ...(conditioning ? { conditioning } : {}),
    });
    return {
      commission: r.commission, method,
      preserves_timbre: method === 'audio-conditioned' ? 'likely: the provider hears the candidate, but nothing guarantees it'
        : method === 'seeded-regeneration' ? (c.provider === PROCEDURAL_ID ? 'yes for this provider: same partials and material, changed only by the brief' : 'not guaranteed: same seed, changed prompt')
          : 'no: a new sound from words alone; it may differ entirely',
    };
  }

  // ------------------------------------------------------------ playing and mapping

  /** The keymap a set of candidates or samples makes: multisample zones by their known roots and layers; else by layout. */
  private zonesOf(ids: readonly string[]): Keymap | null {
    const cands = ids.map((id) => this.jobs.candidate(id)).filter((x): x is NonNullable<typeof x> => !!x && !!x.cand.zone);
    if (cands.length !== ids.length || !cands.length) return null;
    const roots = [...new Set(cands.map((x) => x.cand.zone!.root))].sort((a, b) => a - b);
    const layers = [...new Set(cands.map((x) => x.cand.zone!.velocity))].sort((a, b) => a - b);
    const keyRange = (r: number) => {
      const i = roots.indexOf(r);
      const lo = i === 0 ? Math.max(0, r - 12) : Math.floor((roots[i - 1]! + r) / 2) + 1;
      const hi = i === roots.length - 1 ? Math.min(127, r + 12) : Math.floor((r + roots[i + 1]!) / 2);
      return [lo, hi] as const;
    };
    const velRange = (v: number) => {
      const i = layers.indexOf(v);
      const lo = i === 0 ? 0 : Math.round(((layers[i - 1]! + v) / 2) * 1000) / 1000;
      const hi = i === layers.length - 1 ? 1 : Math.round(((v + layers[i + 1]!) / 2) * 1000) / 1000 - 0.001;
      return [lo, hi] as const;
    };
    return {
      zones: cands.map(({ cand }) => {
        const info = this.s.audioWork.info(cand.sample!);
        const [lo, hi] = keyRange(cand.zone!.root), [vlo, vhi] = velRange(cand.zone!.velocity);
        const cents = cand.traits?.fundamental_hz ? Math.round((69 + 12 * Math.log2(cand.traits.fundamental_hz / 440) - cand.zone!.root) * 100) : 0;
        return { sample: cand.sample!, frames: info?.frames ?? 1, root: cand.zone!.root, lo, hi, vlo, vhi, ...(Math.abs(cents) >= 3 && Math.abs(cents) <= 100 ? { tune: -cents } : {}) };
      }),
    };
  }

  /**
   * Map candidates (adopting them first) or library samples onto a track: a multisample by its zones, else pitched,
   * kit or single. With `layer_with`, a NEW track copies that track's clips and timeline regions and plays the
   * samples instead, so the original is untouched. One undoable step.
   */
  async map(ids: readonly string[], o: { track?: number; layout?: 'pitched' | 'kit' | 'single'; layerWith?: number; replace?: boolean; gainDb?: number; root?: number }): Promise<{ track: number; adopted: string[]; zones: number; layout: string; layer?: { from: number } }> {
    this.rehome();
    const adopted: string[] = [];
    const samples: string[] = [];
    let project: string | null = null;
    for (const id of ids) {
      const hit = this.jobs.candidate(id);
      if (hit) {
        project = hit.c.project;
        if (hit.cand.status !== 'adopted') { await this.jobs.adopt(id); adopted.push(id); }
        samples.push(hit.cand.sample!);
      } else samples.push(this.resolveSample(id));
    }
    const here = openId() ?? 'unsaved';
    if (project && project !== here) throw new SoundError(`these candidates belong to project ${project}, not the open one: they were adopted into the library, but open that project to map them (or map them by sample id here on purpose)`);
    const zoned = this.zonesOf(ids);
    let layout = zoned ? 'multisample' : o.layout ?? 'single';
    let track: number;
    if (o.layerWith !== undefined) {
      const ref = o.layerWith;
      const km = zoned ?? (await this.keymapFor(samples, layout as 'pitched' | 'kit' | 'single', o.root));
      const next = withLayer(this.s.project, ref, km, { name: `${this.s.project.tracks[ref]?.name ?? 'layer'} + ${this.s.audioWork.info(samples[0]!)?.name ?? 'sound'}`, gainDb: o.gainDb ?? 0 });
      if (typeof next === 'string') throw new SoundError(next);
      this.s.swapProject(() => next.project, { label: `layer ${next.name}` });
      track = next.track;
      layout = `${layout} layer`;
    } else {
      track = o.track ?? this.s.track;
      const r = zoned ? this.s.setKeymap(track, zoned, { replace: o.replace ?? false, label: `map ${ids.length} generated zones` })
        : await this.s.mapSamples(track, samples, layout as 'pitched' | 'kit' | 'single', { replace: o.replace ?? false, ...(o.root !== undefined ? { root: o.root } : {}) });
      if (!r.ok) throw new SoundError(r.reason);
    }
    const zones = this.s.project.tracks[track]?.instrument?.keymap?.zones.length ?? 0;
    return { track, adopted, zones, layout, ...(o.layerWith !== undefined ? { layer: { from: o.layerWith } } : {}) };
  }

  /** A keymap for samples by layout, without touching the project (for a layer or an audition). */
  private async keymapFor(samples: readonly string[], layout: 'pitched' | 'kit' | 'single', root?: number): Promise<Keymap> {
    const zones = [];
    for (const [i, id] of samples.entries()) {
      const info = this.s.audioWork.info(id);
      const t = await this.s.audioWork.traits(id);
      const r = root ?? (t && t.root !== null && t.pitch_confidence >= 0.6 ? t.root : 60);
      if (layout === 'kit') zones.push({ sample: id, frames: info?.frames ?? 1, root: 36 + i, lo: 36 + i, hi: 36 + i });
      else zones.push({ sample: id, frames: info?.frames ?? 1, root: r, lo: 0, hi: 127, ...(t?.cents && root === undefined ? { tune: -t.cents } : {}) });
      if (layout === 'single') break;
    }
    return { zones };
  }

  /** A candidate as the sampler would play it at a note and velocity (playback rate, velocity gain): offline. */
  async playedAt(id: string, note: number, velocity = 0.8): Promise<Float32Array | null> {
    const hit = this.jobs.candidate(id);
    const sample = hit?.cand.sample ?? id;
    const pcm = await getSample(sample);
    if (!pcm) return null;
    const root = hit?.cand.zone?.root ?? hit?.c.brief.musical.root ?? hit?.cand.traits?.root ?? 60;
    const rate = 2 ** ((note - root) / 12);
    const n = Math.floor((pcm.length >> 1) / rate);
    const out = new Float32Array(n * 2);
    const g = velocity * velocity;
    for (let i = 0; i < n; i++) {
      const t = i * rate, k = Math.floor(t), f = t - k;
      for (let c = 0; c < 2; c++) out[i * 2 + c] = g * ((pcm[k * 2 + c] ?? 0) * (1 - f) + (pcm[(k + 1) * 2 + c] ?? 0) * f);
    }
    return out;
  }

  /**
   * Hear candidates in the song: the range is rendered as it is, then once per candidate with it layered over (a
   * new track copying `reference`'s notes) or replacing `reference`'s instrument, and the project is put back
   * exactly as it was. Loudness-matched so a louder candidate never just wins.
   */
  async compareInContext(ids: readonly string[], cx: { range: Range; reference: number; mode: 'layer' | 'replace'; gainDb: number; loudnessMatch: boolean }) {
    const original = this.s.project;
    const ref = original.tracks[cx.reference];
    if (!ref) throw new SoundError(`there is no track ${cx.reference + 1}`);
    if (!ref.instrument) throw new SoundError(`track ${cx.reference + 1} has no instrument to layer with or replace`);
    const samples = ids.map((id) => { const h = this.jobs.candidate(id); if (!h?.cand.sample) throw new SoundError(`no candidate "${id}" with audio`); return { id, sample: h.cand.sample, root: h.cand.zone?.root ?? h.c.brief.musical.root ?? 60, lufs: h.cand.traits?.lufs ?? null }; });
    const target = samples.find((x) => x.lufs !== null)?.lufs ?? null;
    const out: Record<string, unknown>[] = [];
    let base;
    try {
      base = await render(this.s, cx.range, { label: 'as it is', stems: true });
      const refStem = base.stems.find((s) => s.chain === cx.reference);
      const refLufs = refStem ? loudness(refStem.pcm, base.sampleRate).integrated_lufs : null;
      for (const x of samples) {
        // Matching: every candidate plays at the first one's loudness, then gain_db on top.
        const match = cx.loudnessMatch && target !== null && x.lufs !== null ? target - x.lufs : 0;
        const km: Keymap = { zones: [{ sample: x.sample, frames: this.s.audioWork.info(x.sample)?.frames ?? 1, root: x.root, lo: 0, hi: 127, gain: Math.max(-70, Math.min(24, match)) }] };
        const temp = cx.mode === 'layer' ? withLayer(original, cx.reference, km, { name: `audition ${x.id}`, gainDb: cx.gainDb }) : withReplace(original, cx.reference, km, cx.gainDb);
        if (typeof temp === 'string') throw new SoundError(temp);
        this.s.swapProject(() => temp.project, { history: false });
        const r = await render(this.s, cx.range, { label: `with ${x.id}`, stems: true });
        const stem = r.stems.find((s) => s.chain === temp.track);
        const sr = r.sampleRate;
        const n = Math.min(base.master.length, r.master.length);
        const c = compareAudio(base.master.subarray(0, n), r.master.subarray(0, n), sr);
        const others = r.stems.filter((s) => s.chain !== temp.track).map((s) => ({ name: s.name, pcm: s.pcm }));
        const mk = stem ? masking([{ name: `candidate ${x.id}`, pcm: stem.pcm }, ...others], sr, r.bars).filter((m) => m.a === `candidate ${x.id}` || m.b === `candidate ${x.id}`).slice(0, 3) : [];
        const L = stem ? loudness(stem.pcm, sr).integrated_lufs : null;
        out.push({
          candidate: x.id, render: r.id,
          relative_level_db: L !== null && refLufs !== null ? Math.round((L - refLufs) * 10) / 10 : null,
          true_peak_delta_db: c.true_peak_delta_db, mix_lufs_delta: c.lufs_a !== null && c.lufs_b !== null ? Math.round((c.lufs_b - c.lufs_a) * 10) / 10 : null,
          balance_change_db: Object.fromEntries(Object.entries(c.bands_delta_db).filter(([, v]) => v !== null && Math.abs(v) >= 0.5)),
          width_delta: c.width_delta, crest_delta_db: c.crest_delta_db,
          masking: mk.map((m) => ({ with: m.a === `candidate ${x.id}` ? m.b : m.a, band: m.band, severity: m.severity })),
          ...(stem && refStem ? { rhythm: rhythm(stem.pcm, refStem.pcm, sr) } : {}),
          stereo_compatible: stereo(r.master).mono_loss_db !== null ? (stereo(r.master).mono_loss_db! > -3 ? 'yes' : 'check in mono') : null,
          ...(match ? { matched_gain_db: Math.round(match * 10) / 10 } : {}),
        });
        this.s.swapProject(() => original, { history: false });
      }
    } finally {
      if (this.s.project !== original) this.s.swapProject(() => original, { history: false });
    }
    return { range: base?.label ?? null, baseline: base?.id ?? null, mode: cx.mode, reference_track: cx.reference + 1, results: out, project_restored: this.s.project === original };
  }

  /** Isolated, loudness-matched comparison of candidates (no song). */
  async compareIsolated(ids: readonly string[], notes: readonly number[] = []) {
    const rows: Record<string, unknown>[] = [];
    let first: Float32Array | null = null;
    for (const id of ids) {
      const h = this.jobs.candidate(id);
      if (!h?.cand.sample) throw new SoundError(`no candidate "${id}" with audio`);
      const pcm = await getSample(h.cand.sample);
      if (!pcm) throw new SoundError(`${id}: audio missing`);
      const L = loudness(pcm, SR), sp = spectrum(pcm, SR);
      const row: Record<string, unknown> = { candidate: id, lufs: L.integrated_lufs, true_peak_dbtp: L.true_peak_dbtp, centroid_hz: sp.centroid_hz, onsets: onsets(pcm, SR).length };
      if (first) {
        const n = Math.min(first.length, pcm.length);
        const c = compareAudio(first.subarray(0, n), pcm.subarray(0, n), SR);
        row.versus_first = { gain_match_db: c.gain_match_db, bands_delta_db: Object.fromEntries(Object.entries(c.bands_delta_db).filter(([, v]) => v !== null && Math.abs(v) >= 1)), difference_db: c.difference_db };
      } else first = pcm;
      if (notes.length) {
        row.across_keys = [];
        for (const n of notes.slice(0, 6)) {
          const p = await this.playedAt(id, n, 0.8);
          if (p) (row.across_keys as unknown[]).push({ note: noteName(n), seconds: Math.round(((p.length >> 1) / SR) * 100) / 100, centroid_hz: spectrum(p, SR).centroid_hz });
        }
      }
      rows.push(row);
    }
    return { loudness_matched: true, results: rows };
  }

  // ------------------------------------------------------------ housekeeping

  private notify(e: SoundEvent): void {
    this.version++;
    if (e.status === 'ready' || e.status === 'partially_completed' || e.status === 'failed') this.s.flash(`sound ${e.job}: ${e.summary}`);
  }

  async cleanup(): Promise<{ dropped: number; freed: number }> {
    return this.jobs.cleanup((id) => this.s.audioWork.info(id)?.bytes ?? 0);
  }

  private readonly since = Date.now();
  /**
   * A song commissioned for before it was first saved becomes a project when it is saved: commissions made in this
   * page while it was unsaved move to that project (older unsaved ones may belong to another song, so they stay).
   */
  rehome(): void {
    const here = openId();
    if (!here) return;
    let moved = false;
    for (const c of this.jobs.list) if (c.project === 'unsaved' && c.created >= this.since) { (c as { project: string }).project = here; moved = true; }
    if (moved) { try { ls?.setItem(COMMISSIONS, JSON.stringify(slim(this.jobs.list))); } catch { /* full */ } }
  }

  /** The commissions of the open project (or all), newest first. */
  listFor(all = false): Commission[] {
    this.rehome();
    const here = openId() ?? 'unsaved';
    return this.jobs.list.filter((c) => all || c.project === here);
  }

  sampleInfo(id: string): SampleInfo | undefined { return this.s.audioWork.info(id); }

  /** Bring a commission into view in SAMPLES › COMMISSIONS. */
  reveal(id: string): void { this.focus = id; }
}

function interleave(m: Float32Array): Float32Array {
  const out = new Float32Array(m.length * 2);
  for (let i = 0; i < m.length; i++) out[i * 2] = out[i * 2 + 1] = m[i]!;
  return out;
}

/** How a candidate's hits line up with the reference track's: median offset of each candidate onset to the nearest reference onset. */
function rhythm(a: Float32Array, b: Float32Array, sr: number): { onsets: number; median_offset_ms: number | null } {
  const oa = onsets(a, sr), ob = onsets(b, sr);
  if (!oa.length || !ob.length) return { onsets: oa.length, median_offset_ms: null };
  const d = oa.map((o) => Math.min(...ob.map((p) => Math.abs(p.frame - o.frame)))).sort((x, y) => x - y);
  return { onsets: oa.length, median_offset_ms: Math.round((d[d.length >> 1]! / sr) * 1000 * 10) / 10 };
}

/**
 * The project with a new track right after `ref` that copies its clips and timeline regions and plays `keymap`
 * on the sampler, `gainDb` from the reference's volume, with no effects. The reference track is untouched.
 */
export function withLayer(p: Project, ref: number, keymap: Keymap, o: { name: string; gainDb: number }): { project: Project; track: number; name: string } | string {
  const src = p.tracks[ref];
  if (!src) return `there is no track ${ref + 1}`;
  const copied = dropTrack(p, ref, ref + 1, true);
  if (typeof copied === 'string') return copied;
  if (copied.tracks.length === p.tracks.length) return 'every track is in use: no room for a layer track';
  const at = ref + 1;
  const name = o.name.slice(0, 32);
  const tracks = copied.tracks.map((t, i) => (i !== at ? t : {
    ...t, name, effects: [], volume: Math.max(-70, Math.min(6, src.volume + o.gainDb)),
    instrument: { id: newId(SAMPLER), kind: SAMPLER, params: {}, keymap },
  }));
  return { project: { ...copied, tracks }, track: at, name };
}

/** The project with `ref`'s instrument swapped for the sampler playing `keymap` (auditions only). */
function withReplace(p: Project, ref: number, keymap: Keymap, gainDb: number): { project: Project; track: number } | string {
  const src = p.tracks[ref];
  if (!src?.instrument) return `track ${ref + 1} has no instrument`;
  const tracks = p.tracks.map((t, i) => (i !== ref ? t : { ...t, volume: Math.max(-70, Math.min(6, t.volume + gainDb)), instrument: { id: newId(SAMPLER), kind: SAMPLER, params: {}, keymap } }));
  return { project: { ...p, tracks }, track: ref };
}
