/**
 * The `sound` tool (issue #69): commission sounds from a generator (wubl's own procedural one, a hosted model or a
 * local sound server), measure them, hear them alone and in the song, refine, adopt into the library and map them
 * onto a sampler. Generation runs in the background: `commission` answers at once with a job id, and the result
 * arrives as `sound_events` on a later tool result (no polling needed; `status` can also wait).
 *
 * Responses are compact: ids and measurements, never audio bytes (unless `preview` is asked to attach audio).
 * Agents cannot approve paid requests, change permissions or see keys: those belong to the musician.
 */
import { encodeWav } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { getSample } from '../samples.ts';
import { noteName } from '../analysis/audio.ts';
import { toMono } from '../analysis/dsp.ts';
import { toBase64 } from '../analysis/png.ts';
import { BriefError, SOUND_TYPES, parseNote } from '../sound/brief.ts';
import { SoundError, type Candidate, type Commission } from '../sound/jobs.ts';
import { headline } from '../sound/validate.ts';
import { rangeOf } from './tools-ears.ts';
import { offer, soundApprovalRef } from '../chat-actions/index.ts';
import { attach, bool, intIn, numIn, obj, oneOf, opt, str, ToolError, track0, type AgentTool } from './args.ts';

const ACTIONS = ['providers', 'estimate', 'commission', 'status', 'list', 'preview', 'analyse', 'validate', 'compare', 'refine', 'adopt', 'map', 'correct', 'cancel', 'reject'] as const;
/** Actions that change nothing (fine in SUGGEST mode, run outside the undo transaction). */
export const SOUND_READ = ['providers', 'estimate', 'status', 'list', 'preview', 'analyse', 'validate', 'compare'] as const;
const BRIEF_KEYS = ['type', 'name', 'description', 'category', 'character', 'musical', 'constraints', 'negative_prompt', 'output', 'candidates', 'seed', 'root_note', 'root_notes', 'tuning_hz', 'duration_seconds', 'attack_ms', 'decay_ms', 'bpm', 'bars', 'key', 'velocity_layers', 'round_robins', 'consistent_timbre', 'context', 'reference_sample', 'isolated', 'dry', 'natural_decay', 'no_background_music', 'no_unwanted_vocals', 'no_background_noise'];
const TOOL_KEYS = ['action', 'provider', 'force', 'job', 'candidate', 'candidates_ids', 'detail', 'wait_seconds', 'all_projects', 'instruction', 'preserve', 'changes', 'fixes', 'track', 'layout', 'layer_with', 'replace', 'gain_db', 'root', 'notes', 'velocity', 'attach', 'play', 'loudness_match', 'range', 'name', 'ids', 'mode'];

const r2 = (x: number) => Math.round(x * 100) / 100;

function candOut(b: Commission['brief'], x: Candidate, detail = false) {
  const base = {
    id: x.id, status: x.status, ...(x.parent ? { parent: x.parent, method: x.method } : {}), ...(x.note ? { change: x.note } : {}),
    ...(x.zone ? { zone: { root: noteName(x.zone.root), velocity: x.zone.velocity, rr: x.zone.rr + 1 } } : {}),
    ...(x.error ? { error: `${x.error.kind}: ${x.error.message}` } : {}),
  };
  if (!x.traits || !x.extra) return base;
  const h = headline(b, x.traits, x.extra);
  return {
    ...base, ...h, issues: x.validation?.issues ?? [],
    ...(detail ? { validation: x.validation?.checks, suggested_fixes: x.validation?.suggested.map((s) => ({ fix: s.fix, why: s.why, ops: s.ops })), artistic_character: 'requires_judgement' } : {}),
  };
}

function jobOut(c: Commission, detail = false) {
  return {
    job: c.id, status: c.status, provider: c.provider, name: c.brief.name, type: c.brief.type, by: c.by,
    requested_candidates: c.sent.count, completed_candidates: c.candidates.filter((x) => x.status !== 'failed').length,
    ...(c.progress && c.status === 'generating' ? { progress: `${c.progress.completed}/${c.progress.requested}` } : {}),
    ...(c.estimate ? { estimate: { cost: c.estimate.cost, unit: c.estimate.unit, ...(c.estimate.seconds !== null ? { seconds: Math.round(c.estimate.seconds) } : {}) } } : {}),
    ...(c.status === 'awaiting_approval' ? { waiting_for: `the musician to approve: ${c.approval?.reason} (they see APPROVE in this chat and in SAMPLES › COMMISSIONS)` } : {}),
    ...(c.error ? { error: `${c.error.kind}: ${c.error.message}` } : {}),
    ...(c.parent ? { refines: c.parent.candidate, method: c.parent.method } : {}),
    licence: c.licence.commercial_use === 'unknown' ? 'unknown' : `${c.licence.license} (commercial use: ${c.licence.commercial_use})`,
    ...(c.candidates.length ? { candidates: c.candidates.map((x) => candOut(c.brief, x, detail)) } : {}),
    ...(detail ? { sent: c.sent, feasibility: c.feasibility.items } : {}),
  };
}

const commissionOf = (store: Store, v: unknown): Commission => {
  const id = str(v, 'job', 40).trim();
  const c = store.sound.jobs.get(id);
  if (!c) throw new ToolError(`no job "${id}": sound list shows them`);
  return c;
};
const candidateOf = (store: Store, v: unknown) => {
  const id = str(v, 'candidate', 40).trim();
  const hit = store.sound.jobs.candidate(id);
  if (!hit) throw new ToolError(`no candidate "${id}": sound status or list shows them`);
  return hit;
};
const ids = (v: unknown, what: string): string[] => {
  if (typeof v === 'string') return [v];
  if (!Array.isArray(v) || !v.length || v.length > 64) throw new ToolError(`${what} is a candidate id or a list of 1–64`);
  return v.map((x, i) => str(x, `${what}[${i}]`, 40).trim());
};
const briefOf = (a: Record<string, unknown>) => Object.fromEntries(Object.entries(a).filter(([k]) => BRIEF_KEYS.includes(k)));

async function wrap<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) { if (e instanceof SoundError || e instanceof BriefError) throw new ToolError(e.message); throw e; }
}

export const SOUND_TOOLS: readonly AgentTool[] = [
  {
    name: 'sound',
    description: 'Commission sounds you cannot make yourself from a sound generator, then judge, refine and use them. Generated sounds are candidates until adopted; they never change the song until you map them. '
      + 'providers: what can generate here (capabilities say native / prompt-only / none per feature; execution local or remote; cost; licence as stated). '
      + `estimate (brief fields, provider?): feasibility (what is guaranteed, corrected after, or only asked for in words), cost and time; nothing is sent. commission (brief, provider "auto" or an id, force?): starts a background job and answers at once with its id; you get sound_events on a later tool result when it finishes (or call status with wait_seconds). A paid or uncertain-cost request waits for the musician's approval (they see an APPROVE card in this chat, unless they turned on auto approve); you cannot approve it. Brief: type (${SOUND_TYPES.join(', ')}), name, description (material, how it is played, character), character [words], root_note ("D#4"), duration_seconds, attack_ms [min,max], decay_ms [min,max], bpm/bars (loops), dry, isolated, natural_decay, no_background_noise, negative_prompt, candidates (1–8), seed, output { channels 1|2 }, context { include_brief, include_tempo, include_key, section, complement_tracks [n], avoid_masking_tracks [n] } (sent as words only), reference_sample (audio conditioning; remote only with the musician's permission). Multisample: type multisample, root_notes [...], velocity_layers [0..1], round_robins (the cost covers every zone). `
      + 'status (job, wait_seconds 0–60, detail?): progress and candidates with measurements (duration, detected note, tuning error, peak, attack, decay, true peak, noise floor, issues). list (all_projects?): commissions of this project, with lineage. preview (candidate, notes? [MIDI or names], velocity?, attach ["audio"]?, play?): the sound as the sampler plays it, optionally as audio for models that hear, or aloud for the musician. analyse (candidate): every measurement. validate (candidate): each check pass / fail / uncertain / not_applicable (hard or preference), suggested fixes; artistic character always requires your judgement. '
      + 'compare (candidates_ids [..], loudness_match default true; notes? for isolated across keys; or range (as render_preview) + track (reference) + mode layer|replace + gain_db): renders the song with each candidate layered on or replacing that track\'s instrument and puts the project back, then reports relative level, masking, balance change, true peak, width, rhythm alignment. Numbers do not pick a winner. '
      + 'refine (candidate, instruction, preserve [..], changes { attack_ms, decay_ms, duration_seconds, root_note, character, dry, isolated, negative_prompt }, candidates?): a new job linked to the candidate; the reply says the method (audio-conditioned, seeded-regeneration or prompt-only) and whether the timbre can be kept. correct (candidate, fixes {pitch_semis, trim_silence, fade_out_ms, length_seconds, normalize_db}): a corrected copy beside it, the original kept. '
      + 'adopt (candidates_ids, name?): into the sample library with provenance (provider, model, seed, brief, licence as stated: unknown stays unknown). map (candidates_ids or library sample ids; track (default selected), layout single|pitched|kit (a multisample uses its zones), replace (swap a non-sampler instrument), or layer_with: a track number: a NEW track copies that track\'s notes and plays the sound, the original untouched; gain_db): adopts first; one undoable change. cancel (job). reject (candidates_ids): discards them (audio deleted unless used).',
    inputSchema: obj({
      action: { type: 'string', enum: ACTIONS }, provider: { type: 'string' }, force: { type: 'boolean' }, job: { type: 'string' }, candidate: { type: 'string' },
      candidates_ids: { type: 'array', items: { type: 'string' } }, detail: { type: 'boolean' }, wait_seconds: { type: 'number', minimum: 0, maximum: 60 }, all_projects: { type: 'boolean' },
      instruction: { type: 'string' }, preserve: { type: 'array', items: { type: 'string' } }, changes: { type: 'object' }, fixes: { type: 'object' },
      track: { type: 'integer', minimum: 1 }, layout: { type: 'string', enum: ['single', 'pitched', 'kit'] }, layer_with: { type: 'integer', minimum: 1 }, replace: { type: 'boolean' }, gain_db: { type: 'number' }, root: { type: 'integer', minimum: 0, maximum: 127 },
      notes: { type: 'array', items: { type: ['integer', 'string'] } }, velocity: { type: 'number', minimum: 0, maximum: 1 }, attach: { type: 'array', items: { type: 'string', enum: ['audio'] } }, play: { type: 'boolean' },
      loudness_match: { type: 'boolean' }, range: { type: 'object' }, name: { type: 'string' }, mode: { type: 'string', enum: ['layer', 'replace'] },
      type: { type: 'string', enum: SOUND_TYPES }, description: { type: 'string' }, category: { type: 'string' }, character: { type: 'array', items: { type: 'string' } }, musical: { type: 'object' }, constraints: { type: 'object' },
      negative_prompt: { type: 'string' }, output: { type: 'object' }, candidates: { type: 'integer', minimum: 1, maximum: 8 }, seed: { type: 'integer' }, root_note: { type: ['string', 'integer'] }, root_notes: { type: 'array' },
      tuning_hz: { type: 'number' }, duration_seconds: { type: 'number' }, attack_ms: { type: ['array', 'number'] }, decay_ms: { type: ['array', 'number'] }, bpm: { type: 'number' }, bars: { type: 'integer' }, key: { type: 'string' },
      velocity_layers: { type: 'array', items: { type: 'number' } }, round_robins: { type: 'integer' }, consistent_timbre: { type: 'boolean' }, context: { type: 'object' }, reference_sample: { type: 'string' },
      isolated: { type: 'boolean' }, dry: { type: 'boolean' }, natural_decay: { type: 'boolean' }, no_background_music: { type: 'boolean' }, no_unwanted_vocals: { type: 'boolean' }, no_background_noise: { type: 'boolean' },
    }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, ACTIONS, 'action');
      const sw = store.sound;
      sw.rehome();
      return wrap(async () => {
        switch (act) {
          case 'providers': {
            const list = await sw.providers();
            return { providers: list.map((p) => ({ id: p.id, name: p.name, enabled: p.enabled, ready: p.ready, ...(p.why ? { why: p.why } : {}), ...(p.capabilities ? { execution: p.capabilities.execution, cost: p.capabilities.cost, max_duration_seconds: p.capabilities.max_duration_seconds, max_candidates: p.capabilities.max_candidates, features: p.capabilities.features, types: p.capabilities.types, licence: p.capabilities.licence } : {}) })), permissions: { remote_allowed: sw.settings.allow_remote && !sw.settings.local_only, audio_sharing: sw.settings.allow_audio_sharing, max_candidates: sw.settings.max_candidates, max_duration_seconds: sw.settings.max_duration_seconds } };
          }
          case 'estimate': {
            const r = await sw.commission(briefOf(a), { actor: 'agent', draft: true, ...(a.provider ? { provider: str(a.provider, 'provider', 60) } : {}), extra: TOOL_KEYS });
            const c = r.commission;
            return { provider: c.provider, feasibility: c.feasibility.items, estimate: c.estimate, would_send: c.sent, licence: c.licence, sounds: c.sent.count, note: c.estimate?.cost ? 'a paid request waits for the musician to approve it' : 'free: commissioning starts at once' };
          }
          case 'commission': {
            const r = await sw.commission(briefOf(a), { actor: 'agent', ...(a.provider ? { provider: str(a.provider, 'provider', 60) } : {}), ...(a.force === true ? { force: true } : {}), extra: TOOL_KEYS });
            const c = r.commission;
            const out = { ok: true, ...jobOut(c), ...(r.duplicate ? { duplicate: true, note: 'the same request is running or just finished: this is that job (force: true to make a new one)' } : {}), estimated_remaining_seconds: c.estimate?.seconds != null ? Math.round(c.estimate.seconds) : null, feasibility: c.feasibility.items.filter((x) => x.outcome !== 'guaranteed') };
            // The approval (or the note that it was auto-approved) shows in the chat; a duplicate's is there already.
            return r.duplicate ? out : offer(out, [soundApprovalRef(c)]);
          }
          case 'status': {
            const c = commissionOf(store, a.job);
            const wait = opt(a.wait_seconds, (v) => numIn(v, 0, 60, 'wait_seconds')) ?? 0;
            if (wait > 0) await sw.jobs.settle(c.id, wait * 1000);
            return jobOut(c, a.detail === true);
          }
          case 'list': {
            const list = sw.listFor(a.all_projects === true);
            return { commissions: list.slice(0, 20).map((c) => ({ job: c.id, status: c.status, name: c.brief.name, provider: c.provider, candidates: c.candidates.length, adopted: c.candidates.filter((x) => x.status === 'adopted').map((x) => x.id), ...(c.parent ? { refines: c.parent.candidate } : {}), ...(a.all_projects ? { project: c.project } : {}) })), lineage: list.filter((c) => !c.parent).slice(0, 5).map((c) => ({ job: c.id, tree: sw.jobs.lineage(c.id) })) };
          }
          case 'analyse': case 'validate': {
            const { c, cand } = candidateOf(store, a.candidate);
            if (!cand.traits) throw new ToolError(`${cand.id} has no measurements (${cand.status})`);
            if (act === 'validate') return { candidate: cand.id, brief: { root_note: c.brief.musical.root_note ?? null, duration_seconds: c.brief.musical.duration_seconds ?? null, attack_ms: c.brief.musical.attack_ms ?? null, decay_ms: c.brief.musical.decay_ms ?? null }, validation: cand.validation?.checks, issues: cand.validation?.issues, suggested_fixes: cand.validation?.suggested, artistic_character: 'requires_judgement' };
            const { vector: _v, version: _n, ...traits } = cand.traits;
            return { candidate: cand.id, measurements: { ...traits, ...cand.extra }, headline: headline(c.brief, cand.traits, cand.extra!) };
          }
          case 'preview': {
            const { c, cand } = candidateOf(store, a.candidate);
            if (!cand.sample) throw new ToolError(`${cand.id} has no audio`);
            const notes = Array.isArray(a.notes) ? a.notes.slice(0, 4).map((n, i) => (typeof n === 'string' ? parseNote(n) ?? (() => { throw new ToolError(`notes[${i}] is not a note`); })() : intIn(n, 0, 127, `notes[${i}]`))) : [];
            const vel = opt(a.velocity, (v) => numIn(v, 0, 1, 'velocity')) ?? 0.8;
            const pcm = notes.length ? await sw.playedAt(cand.id, notes[0]!, vel) : await getSample(cand.sample);
            if (!pcm) throw new ToolError('its audio is not in this browser');
            if (a.play === true) { const { previewPcm } = await import('../ui/audio-ui.ts'); void previewPcm(pcm); }
            const out = { candidate: cand.id, played: notes.length ? `${noteName(notes[0]!)} at velocity ${vel}` : 'as delivered', seconds: r2((pcm.length >> 1) / 48000), ...(cand.traits ? headline(c.brief, cand.traits, cand.extra!) : {}) };
            if (!Array.isArray(a.attach) || !a.attach.includes('audio')) return out;
            const mono = toMono(pcm);
            const small = new Float32Array(Math.floor(mono.length / 2) * 2);
            for (let i = 0, j = 0; j < small.length; i += 2, j += 2) small[j] = small[j + 1] = (mono[i]! + (mono[i + 1] ?? 0)) / 2;
            return attach(out, [{ type: 'audio', mime: 'audio/wav', data: toBase64(encodeWav(small, 24000, 's16')), caption: `candidate ${cand.id} (${out.played}, 24 kHz mono)` }]);
          }
          case 'compare': {
            const list = ids(a.candidates_ids, 'candidates_ids');
            const match = a.loudness_match !== false;
            if (a.range === undefined && a.track === undefined) {
              const notes = Array.isArray(a.notes) ? a.notes.map((n, i) => (typeof n === 'string' ? parseNote(n) ?? 60 : intIn(n, 0, 127, `notes[${i}]`))) : [];
              return sw.compareIsolated(list, notes);
            }
            const mode = oneOf(a.mode ?? 'layer', ['layer', 'replace'] as const, 'mode');
            return sw.compareInContext(list, { range: rangeOf(store, a.range), reference: track0(a.track), mode, gainDb: opt(a.gain_db, (v) => numIn(v, -40, 12, 'gain_db')) ?? 0, loudnessMatch: match });
          }
          case 'refine': {
            const { cand } = candidateOf(store, a.candidate);
            const preserve = Array.isArray(a.preserve) ? a.preserve.map((x, i) => str(x, `preserve[${i}]`, 80)) : [];
            const r = await sw.refine(cand.id, { instruction: str(a.instruction, 'instruction', 500), preserve, changes: (a.changes ?? {}) as Record<string, unknown>, ...(a.candidates !== undefined ? { candidates: intIn(a.candidates, 1, 8, 'candidates') } : {}), actor: 'agent' });
            return offer({ ok: true, ...jobOut(r.commission), method: r.method, preserves_timbre: r.preserves_timbre }, [soundApprovalRef(r.commission)]);
          }
          case 'correct': {
            const { cand } = candidateOf(store, a.candidate);
            const f = (a.fixes ?? {}) as Record<string, unknown>;
            if (typeof f !== 'object' || Array.isArray(f)) throw new ToolError('fixes is an object');
            const ops: Record<string, number | boolean> = {};
            if (f.pitch_semis !== undefined) ops.pitch_semis = numIn(f.pitch_semis, -12, 12, 'fixes.pitch_semis');
            if (f.trim_silence !== undefined) ops.trim_silence = bool(f.trim_silence, 'fixes.trim_silence');
            if (f.fade_out_ms !== undefined) ops.fade_out_ms = numIn(f.fade_out_ms, 0, 10000, 'fixes.fade_out_ms');
            if (f.length_seconds !== undefined) ops.length_seconds = numIn(f.length_seconds, 0.01, 60, 'fixes.length_seconds');
            if (f.normalize_db !== undefined) ops.normalize_db = numIn(f.normalize_db, -60, 0, 'fixes.normalize_db');
            if (!Object.keys(ops).length) throw new ToolError('fixes is empty: pitch_semis, trim_silence, fade_out_ms, length_seconds, normalize_db (validate suggests them)');
            const made = await sw.correct(cand.id, ops);
            const hit = sw.jobs.candidate(made.id)!;
            return { ok: true, corrected: candOut(hit.c.brief, made), from: cand.id, note: 'a new candidate; the original is unchanged' };
          }
          case 'adopt': {
            const done = await sw.adopt(ids(a.candidates_ids ?? a.candidate, 'candidates_ids'), opt(a.name, (v) => str(v, 'name', 64)));
            return { ok: true, adopted: done.map((x) => ({ candidate: x.id, sample: x.adopted_as ?? x.sample, name: sw.sampleInfo(x.sample!)?.name ?? null })), note: 'in the sample library now (sample info shows its provenance)' };
          }
          case 'map': {
            const list = ids(a.candidates_ids ?? a.candidate, 'candidates_ids');
            const r = await sw.map(list, {
              ...(a.track !== undefined ? { track: track0(a.track) } : {}), ...(a.layout !== undefined ? { layout: oneOf(a.layout, ['single', 'pitched', 'kit'] as const, 'layout') } : {}),
              ...(a.layer_with !== undefined ? { layerWith: track0(a.layer_with) } : {}), ...(a.replace !== undefined ? { replace: bool(a.replace, 'replace') } : {}),
              ...(a.gain_db !== undefined ? { gainDb: numIn(a.gain_db, -40, 12, 'gain_db') } : {}), ...(a.root !== undefined ? { root: intIn(a.root, 0, 127, 'root') } : {}),
            });
            return { ok: true, track: r.track + 1, layout: r.layout, zones: r.zones, ...(r.adopted.length ? { adopted: r.adopted } : {}), ...(r.layer ? { layered_with: r.layer.from + 1, note: `track ${r.track + 1} is new: it plays track ${r.layer.from + 1}'s notes with the sound; track ${r.layer.from + 1} is unchanged. Undo removes it.` } : {}) };
          }
          case 'cancel': {
            const c = await sw.jobs.cancel(commissionOf(store, a.job).id);
            return { ok: true, job: c.id, status: c.status, note: c.committed ? 'a paid provider may still charge for work already started' : undefined };
          }
          case 'reject': {
            const r = await sw.jobs.reject(ids(a.candidates_ids ?? a.candidate, 'candidates_ids'));
            return { ok: true, rejected: r.rejected, ...(r.kept.length ? { kept_audio: r.kept, note: 'still used somewhere, so the audio stays' } : {}) };
          }
        }
      });
    },
  },
];
