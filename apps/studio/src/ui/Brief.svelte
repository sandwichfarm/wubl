<script lang="ts">
  // BRIEF: the project's creative context, where musician and agent meet. The brief, sections, roles, locks (the
  // musician's to set), notes and decisions with their reasons, and saved variants to restore.
  import { contextOf, normalizeBrief, normalizeTargets, TICKS_PER_BAR, withoutContext, type TargetKey, type Targets } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import { projectDiff } from '../agent/tools-context.ts';
  import { loudness, spectrum, stereo } from '../analysis/audio.ts';
  import { PROFILES, profileById, profileForGenres, targetsFrom } from '../analysis/judge.ts';
  import { getSample } from '../samples.ts';

  let { store }: { store: Store } = $props();
  const c = $derived(contextOf(store.project));
  const b = $derived(c.brief);
  const bar = (t: number) => Math.round((t / TICKS_PER_BAR) * 100) / 100 + 1;
  let note = $state('');

  // Reference targets: the musician's own ranges, or ones measured on a reference recording. Blank = the profile's.
  const TARGET_ROWS: readonly [TargetKey, string, string][] = [
    ['lufs', 'LOUDNESS', 'LUFS'], ['true_peak', 'TRUE PEAK', 'dBTP'], ['lra', 'RANGE', 'LU'], ['crest', 'CREST', 'dB'], ['tilt', 'TILT', 'dB/oct'],
    ['width', 'WIDTH', '× mid'], ['low', 'LOW 20–250', 'dB'], ['low_mid', 'LOW MID', 'dB'], ['mid', 'MID', 'dB'], ['high', 'HIGH 2k+', 'dB'],
  ];
  const t = $derived(b?.targets);
  const prof = $derived((t?.profile && profileById(t.profile)) || profileForGenres(b?.genre ?? [])?.profile || PROFILES[0]!);
  let fromSample = $state('');
  let measuring = $state(false);
  function setTargets(fn: (t: Targets) => Record<string, unknown>, label = 'targets') {
    store.editContext((c) => ({ ...c, brief: normalizeBrief({ ...(c.brief ?? {}), targets: normalizeTargets(fn(c.brief?.targets ?? {})) }) }), label);
  }
  function setEnd(k: TargetKey, end: 'min' | 'max', raw: string) {
    const v = raw.trim() === '' ? undefined : Number(raw);
    if (v !== undefined && !Number.isFinite(v)) return;
    setTargets((x) => ({ ...x, [k]: { ...(x[k] ?? {}), [end]: v } }));
  }
  async function measure() {
    if (!fromSample) return;
    measuring = true;
    try {
      const pcm = await getSample(fromSample);
      if (pcm) {
        const name = store.samples.find((x) => x.id === fromSample)?.name ?? fromSample;
        const m = targetsFrom(name, { loudness: loudness(pcm, 48000), stereo: stereo(pcm), spectrum: spectrum(pcm, 48000) });
        setTargets((x) => ({ ...(x.profile ? { profile: x.profile } : {}), ...m }), `targets from ${name}`);
      }
    } finally { measuring = false; }
  }

  function lockName(id: string): string {
    const p = store.project;
    const t = p.tracks.find((x) => x.id === id);
    if (t) return `TRACK ${t.name}`;
    for (const tr of p.tracks) { const cl = tr.slots.find((x) => x?.id === id); if (cl) return `CLIP ${cl.name}`; }
    for (const tr of p.tracks) for (const d of [tr.instrument, ...tr.effects]) if (d && id.startsWith(d.id)) return `${tr.name} · ${d.kind}${id.includes(':') ? ` · ${id.split(':')[1]}` : ''}`;
    return id.toUpperCase();
  }
  function addNote() {
    if (!note.trim()) return;
    const text = note.trim();
    store.editContext((x) => ({ ...x, notes: [...(x.notes ?? []), { id: `note-${Date.now()}`, at: Date.now(), by: 'you', kind: 'note', text }] }), 'note');
    note = '';
  }
  function restore(id: string) {
    const v = (c.variants ?? []).find((x) => x.id === id);
    if (v) store.swapProject((cur) => ({ ...v.project, ...(cur.context ? { context: cur.context } : {}) }), { label: `restore variant ${v.name}` });
  }
</script>

<div class="brief" data-brief>
  <h4>BRIEF</h4>
  {#if b}
    <div class="title">{b.title ?? store.project.name}</div>
    <div class="chips">
      {#each [...(b.genre ?? []), ...(b.key ? [b.key] : []), ...(b.bpm ? [`${b.bpm} BPM`] : []), ...(b.mood ?? [])] as x (x)}<span>{x}</span>{/each}
    </div>
    {#if b.production}<dl>{#each Object.entries(b.production) as [k, v] (k)}<dt>{k.replace('_', ' ')}</dt><dd>{v}</dd>{/each}</dl>{/if}
    {#if b.constraints?.length}<ul class="con">{#each b.constraints as x (x)}<li>{x}</li>{/each}</ul>{/if}
  {:else}<p class="dim">No brief yet: ask the agent to write one with you, or describe the song below.</p>{/if}

  <h4>REFERENCE TARGETS</h4>
  <div class="tgt" data-brief-targets>
    <p class="dim">{t && Object.keys(t).some((k) => k !== 'profile') ? `Yours${t.from ? `, measured on ${t.from}` : ''}; blanks use ${prof.name}.` : `Mixes are read against ${prof.name} (rough ranges). Set your own, or measure a reference.`}</p>
    <div class="grid">
      {#each TARGET_ROWS as [k, label, unit] (k)}
        {@const own = t?.[k]}
        {@const p = prof.ranges[k]}
        <span class="k">{label}</span>
        <input class:own={own?.min !== undefined} placeholder={p?.min !== undefined ? String(p.min) : '—'} value={own?.min ?? ''} onchange={(e) => setEnd(k, 'min', (e.currentTarget as HTMLInputElement).value)} onkeydown={(e) => e.stopPropagation()} aria-label="{label} min" />
        <input class:own={own?.max !== undefined} placeholder={p?.max !== undefined ? String(p.max) : '—'} value={own?.max ?? ''} onchange={(e) => setEnd(k, 'max', (e.currentTarget as HTMLInputElement).value)} onkeydown={(e) => e.stopPropagation()} aria-label="{label} max" />
        <span class="u">{unit}</span>
      {/each}
    </div>
    <div class="row">
      <select bind:value={fromSample} aria-label="Reference recording">
        <option value="">measure a reference…</option>
        {#each store.samples as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
      </select>
      <button disabled={!fromSample || measuring} onclick={measure}>{measuring ? 'MEASURING…' : 'USE AS TARGETS'}</button>
      {#if t}<button onclick={() => setTargets(() => ({}), 'clear targets')}>CLEAR</button>{/if}
    </div>
  </div>

  {#if c.sections?.length}
    <h4>SECTIONS</h4>
    <div class="secs">
      {#each c.sections as s (s.id)}
        <div class="sec" style:flex-grow={s.lengthTicks} title="bar {bar(s.startTick)} · {s.lengthTicks / TICKS_PER_BAR} bars{s.description ? ` · ${s.description}` : ''}">
          <span class="e" style:height="{(s.energy ?? 0.5) * 100}%"></span><em>{s.name}</em>
        </div>
      {/each}
    </div>
  {/if}

  <h4>LOCKED FROM AGENTS</h4>
  <div class="locks">
    {#each c.locks ?? [] as id (id)}<button title="Unlock" onclick={() => store.setLock(id, false)}>🔒 {lockName(id)} ✕</button>{/each}
    {#each store.project.tracks as t (t.id)}{#if t.instrument && !(c.locks ?? []).includes(t.id)}<button class="add" title="Lock {t.name} from agents" onclick={() => store.setLock(t.id, true)}>+ {t.name}</button>{/if}{/each}
    {#each ['tempo', 'arrangement', 'brief'] as w (w)}{#if !(c.locks ?? []).includes(w)}<button class="add" onclick={() => store.setLock(w, true)}>+ {w.toUpperCase()}</button>{/if}{/each}
  </div>

  <h4>NOTES & DECISIONS</h4>
  <ul class="notes">
    {#each (c.notes ?? []).slice(-12) as n (n.id)}
      <li class={n.by}><b>{n.by === 'agent' ? 'AGENT' : 'YOU'}{n.kind !== 'note' ? ` · ${n.kind.toUpperCase()}` : ''}</b> {n.text}{#if n.why}{' '}<i>because {n.why}</i>{/if}</li>
    {/each}
  </ul>
  <input placeholder="Add a note for the agent…" bind:value={note} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') addNote(); }} />

  {#if c.variants?.length}
    <h4>VARIANTS</h4>
    <ul class="vars">
      {#each c.variants as v (v.id)}
        <li><b>{v.name}</b><span>{projectDiff(withoutContext(store.project), v.project).slice(0, 2).join(' · ') || 'same as now'}</span><button onclick={() => restore(v.id)}>RESTORE</button></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .brief { padding: 10px 12px; overflow: auto; height: 100%; box-sizing: border-box; font: 11px var(--mono); color: var(--text); }
  h4 { margin: 12px 0 6px; font-size: 9px; letter-spacing: 0.14em; color: var(--muted); font-weight: 600; }
  h4:first-child { margin-top: 0; }
  .title { font: 600 15px var(--sans); margin-bottom: 6px; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chips span { background: var(--card); border: 1px solid var(--line2); border-radius: 10px; padding: 1px 8px; font-size: 10px; }
  dl { display: grid; grid-template-columns: 70px 1fr; gap: 2px 8px; margin: 8px 0 0; }
  dt { color: var(--muted); text-transform: uppercase; font-size: 9px; padding-top: 1px; }
  dd { margin: 0; color: var(--soft); }
  .con { margin: 6px 0 0; padding-left: 14px; color: var(--soft); }
  .dim { color: var(--muted); }
  .secs { display: flex; gap: 2px; height: 46px; }
  .sec { position: relative; flex-basis: 0; background: var(--cell); border-radius: 3px; overflow: hidden; display: flex; align-items: flex-end; }
  .sec .e { position: absolute; left: 0; right: 0; bottom: 0; background: color-mix(in srgb, var(--orange) 55%, transparent); }
  .sec em { position: relative; font-style: normal; font-size: 8px; padding: 2px 3px; white-space: nowrap; }
  .locks { display: flex; flex-wrap: wrap; gap: 4px; }
  .locks button { font: 600 9px var(--mono); background: var(--yellow); color: #0A0A0C; border: 0; border-radius: 3px; padding: 3px 6px; cursor: pointer; }
  .locks button.add { background: var(--cell); color: var(--muted); border: 1px dashed var(--line2); }
  .notes { list-style: none; margin: 0 0 6px; padding: 0; }
  .notes li { padding: 4px 0; border-bottom: 1px solid var(--line); line-height: 1.45; color: var(--soft); }
  .notes b { font-size: 9px; color: var(--blue); }
  .notes li.you b { color: var(--green); }
  .notes i { color: var(--muted); }
  input { width: 100%; box-sizing: border-box; background: var(--cell); border: 1px solid var(--line2); color: var(--text); font: 11px var(--mono); padding: 5px 7px; border-radius: 3px; }
  .tgt .dim { margin: 0 0 6px; font-size: 10px; }
  .tgt .grid { display: grid; grid-template-columns: 78px 1fr 1fr 44px; gap: 3px 6px; align-items: center; }
  .tgt .k { color: var(--muted); font-size: 9px; }
  .tgt .u { color: var(--muted); font-size: 9px; }
  .tgt input { padding: 2px 5px; font-size: 10px; }
  .tgt input.own { border-color: var(--blue); }
  .tgt input::placeholder { color: var(--muted); opacity: 0.6; }
  .tgt .row { display: flex; gap: 6px; margin-top: 6px; }
  .tgt select { flex: 1; font: 10px var(--mono); background: var(--card); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 2px 4px; }
  .tgt button { font: 600 9px var(--mono); background: var(--cell); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 2px 6px; cursor: pointer; }
  .vars { list-style: none; margin: 0; padding: 0; }
  .vars li { display: grid; grid-template-columns: auto 1fr auto; gap: 8px; align-items: center; padding: 3px 0; }
  .vars span { color: var(--muted); font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vars button { font: 600 9px var(--mono); background: var(--cell); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 2px 6px; cursor: pointer; }
</style>
