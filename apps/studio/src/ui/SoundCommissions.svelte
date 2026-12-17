<script lang="ts">
  // SAMPLES › COMMISSIONS: every commission of this project, the musician's and the agent's, newest first. The
  // musician can approve, cancel, audition, shortlist, fix, refine, adopt, map, layer and reject from here.
  import type { Store } from '../state.svelte.ts';
  import { getSample } from '../samples.ts';
  import { previewSample } from './audio-ui.ts';
  import { ACTIVE, type Candidate, type Commission } from '../sound/jobs.ts';
  import { headline } from '../sound/validate.ts';
  import { rangeOf } from '../agent/tools-ears.ts';

  let { store }: { store: Store } = $props();
  const sw = $derived(store.sound);
  const list = $derived.by(() => { void sw.version; return sw.listFor().slice(); });
  const top = $derived(list.filter((c) => !c.parent));
  const childrenOf = (cand: string) => list.filter((c) => c.parent?.candidate === cand);
  const track = $derived(store.selectedTrack);
  let err = $state('');
  let refining = $state<string | null>(null), instruction = $state('');
  let compared = $state<{ candidate: string; text: string }[] | null>(null), comparing = $state(false);

  async function act(f: () => unknown) { err = ''; try { await f(); } catch (e) { err = e instanceof Error ? e.message : String(e); } }

  // Waveforms, drawn once per sample.
  let peaks = $state<Record<string, string>>({});
  const asked = new Set<string>();
  $effect(() => {
    for (const c of list) for (const x of c.candidates) {
      const id = x.sample;
      if (!id || asked.has(id)) continue;
      asked.add(id);
      void getSample(id).then((pcm) => {
        if (!pcm) return;
        const n = 48, frames = pcm.length >> 1, step = Math.max(1, Math.floor(frames / n));
        let d = '';
        for (let i = 0; i < n; i++) {
          let m = 0;
          for (let k = i * step; k < Math.min(frames, (i + 1) * step); k += 4) m = Math.max(m, Math.abs(pcm[k * 2]!));
          const h = Math.max(0.5, Math.min(1, m) * 9);
          d += `M${i + 0.5} ${10 - h}V${10 + h}`;
        }
        peaks[id] = d;
      });
    }
  });

  const shortlisted = $derived(list.flatMap((c) => c.candidates.filter((x) => x.status === 'shortlisted').map((x) => x.id)));
  async function compareInSong() {
    comparing = true;
    await act(async () => {
      const r = await sw.compareInContext(shortlisted, { range: rangeOf(store, undefined), reference: store.track, mode: 'layer', gainDb: 0, loudnessMatch: true });
      compared = r.results.map((x) => {
        const mk = (x.masking as { with: string; band: string; severity: string }[]);
        return { candidate: String(x.candidate), text: `level ${x.relative_level_db ?? '?'} dB vs ${track.name} · mix ${x.mix_lufs_delta ?? '?'} LU · peak ${x.true_peak_delta_db ?? '?'} dB${mk.length ? ` · masks ${mk.map((m) => `${m.with} ${m.band}`).join(', ')}` : ''}${r.project_restored ? '' : ' · PROJECT NOT RESTORED'}` };
      });
    });
    comparing = false;
  }
  const fix = (x: Candidate) => x.validation?.suggested[0];
  const head = (c: Commission, x: Candidate) => (x.traits && x.extra ? headline(c.brief, x.traits, x.extra) : null);
  const lic = (c: Commission) => `${c.provider}${c.licence.license !== 'unknown' ? ` · ${c.licence.license}` : ' · licence unknown'}${c.licence.commercial_use !== 'unknown' ? ` · commercial ${c.licence.commercial_use}` : ''}`;
  const stop = (e: KeyboardEvent) => e.stopPropagation();

  // SHOW IN SAMPLES (from the chat): scroll the commission into view and mark it for a moment.
  let lit = $state<string | null>(null);
  $effect(() => {
    const id = sw.focus;
    if (!id) return;
    queueMicrotask(() => {
      document.querySelector(`[data-sound-job="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
      lit = id;
      sw.focus = null;
      setTimeout(() => { if (lit === id) lit = null; }, 1600);
    });
  });
</script>

{#snippet job(c: Commission, depth: number)}
  <div class="job" class:lit={lit === c.id} style:--d={depth} data-sound-job={c.id}>
    <div class="jh">
      <b>{c.brief.name}</b>
      <span class="m">{c.id}{c.by === 'agent' ? ' · agent' : ''}{c.parent ? ` · ${c.parent.method} from ${c.parent.candidate}` : ''} · {c.status}{c.progress && ACTIVE.has(c.status) ? ` ${c.progress.completed}/${c.progress.requested}` : ''}</span>
      {#if ACTIVE.has(c.status) && c.status !== 'awaiting_approval'}<button onclick={() => act(() => sw.jobs.cancel(c.id))}>CANCEL</button>{/if}
    </div>
    {#if c.parent}<div class="m">“{c.parent.instruction}”</div>{/if}
    {#if c.status === 'awaiting_approval'}
      <div class="appr" data-sound-approval>
        <div class="row"><span class="m grow" title={c.approval?.reason}>{c.provider} · {c.sent.count} × {c.sent.duration_seconds.toFixed(1)} s{c.estimate ? ` · ${c.estimate.cost === null ? 'cost unknown' : `≈ ${c.estimate.cost} ${c.estimate.unit}`}` : ''}{c.sent.audio ? ' · sends audio' : ''}</span><button class="go" onclick={() => act(() => sw.jobs.approve(c.id))} data-sound-approve>APPROVE</button><button onclick={() => act(() => sw.jobs.cancel(c.id))}>CANCEL</button></div>
        <details class="pd" data-sound-prompt><summary>PROMPT</summary><div class="prompt">{c.sent.prompt}{c.sent.negative ? ` — not: ${c.sent.negative}` : ''}</div></details>
      </div>
    {:else if c.approval?.approved}
      <details class="pd" data-sound-prompt><summary>PROMPT · {c.approval.approved.auto ? 'auto-approved' : 'approved'}</summary><div class="prompt">{c.sent.prompt}{c.sent.negative ? ` — not: ${c.sent.negative}` : ''}</div></details>
    {/if}
    {#if c.error}<div class="bad">{c.error.kind}: {c.error.message}</div>{/if}
    {#each c.candidates.filter((x) => !(x.parent && x.method === 'correction')) as x (x.id)}
      {@render cand(c, x, 0)}
      {#each c.candidates.filter((k) => k.parent === x.id && k.method === 'correction') as k (k.id)}{@render cand(c, k, 1)}{/each}
      {#each childrenOf(x.id) as r (r.id)}{@render job(r, 1)}{/each}
    {/each}
  </div>
{/snippet}

{#snippet cand(c: Commission, x: Candidate, depth: number)}
  {@const h = head(c, x)}
  <div class="cand" class:off={x.status === 'rejected' || x.status === 'failed' || x.status === 'expired'} style:--d={depth} data-sound-cand={x.id}>
    <div class="row">
      {#if x.sample}<svg viewBox="0 0 48 20" preserveAspectRatio="none" class="wave" aria-hidden="true"><path d={peaks[x.sample] ?? ''} /></svg>{/if}
      <button disabled={!x.sample} title="Audition" onclick={() => x.sample && void previewSample(x.sample)}>▶</button>
      <span class="id">{x.id.slice(-2)}</span>
      {#if h}<span>{h.duration_seconds}s · {h.detected_note ?? '—'}{h.tuning_error_cents !== undefined ? ` ${h.tuning_error_cents > 0 ? '+' : ''}${h.tuning_error_cents}¢` : ''} · atk {h.attack_ms} · dec {h.decay_ms} · {h.peak_dbfs} dBFS</span>{/if}
      <span class="m">{x.status}{x.note ? ` · ${x.note}` : ''}</span>
    </div>
    {#if x.error}<div class="bad">{x.error.message}</div>{/if}
    {#if x.validation?.issues.length}<div class="row">{#each x.validation.issues as i (i)}<span class="chip">{i}</span>{/each}</div>{/if}
    {#if x.sample && x.status !== 'rejected' && x.status !== 'expired'}
      <div class="row acts">
        <button class:on={x.status === 'shortlisted'} disabled={x.status === 'adopted'} title="Shortlist" onclick={() => act(() => sw.jobs.setCandidate(x.id, x.status === 'shortlisted' ? 'ready' : 'shortlisted'))}>★</button>
        {#if fix(x)}<button title={fix(x)!.why} onclick={() => act(() => sw.correct(x.id, { ...fix(x)!.ops }))}>FIX</button>{/if}
        <button onclick={() => { refining = refining === x.id ? null : x.id; instruction = ''; }}>REFINE</button>
        <button disabled={x.status === 'adopted'} onclick={() => act(() => sw.adopt([x.id]))}>ADOPT</button>
        <button title={`Map onto ${track.name}`} onclick={() => act(() => sw.map([x.id], { track: store.track }))}>MAP</button>
        <button title={`A new track plays ${track.name}'s notes with this sound`} onclick={() => act(() => sw.map([x.id], { layerWith: store.track }))}>LAYER</button>
        <button disabled={x.status === 'adopted'} onclick={() => act(() => sw.jobs.reject([x.id]))}>REJECT</button>
      </div>
    {/if}
    {#if refining === x.id}
      <div class="row"><input class="grow" bind:value={instruction} placeholder="shorter decay, a little brighter" onkeydown={(e) => { stop(e); if (e.key === 'Enter' && instruction.trim()) { void act(() => sw.refine(x.id, { instruction: instruction.trim(), actor: 'you', approved: true })); refining = null; } }} /><button disabled={!instruction.trim()} onclick={() => { void act(() => sw.refine(x.id, { instruction: instruction.trim(), actor: 'you', approved: true })); refining = null; }}>SEND</button></div>
    {/if}
    <div class="m prov">{lic(c)}{x.model ? ` · ${x.model}` : ''}{x.seed !== undefined ? ` · seed ${x.seed}` : ''}{x.method && x.parent ? ` · ${x.method} of ${x.parent}` : ''}</div>
    {#if compared}{#each compared.filter((r) => r.candidate === x.id) as r (r.candidate)}<div class="cmp">IN SONG: {r.text}</div>{/each}{/if}
  </div>
{/snippet}

<div class="com" data-sound-commissions>
  <div class="row">
    <span class="m grow">{list.length} commission{list.length === 1 ? '' : 's'} · selected track {store.track + 1} {track.name}</span>
    <button disabled={!shortlisted.length || comparing} title={`Render the song with each shortlisted sound layered over ${track.name}, then put it back`} onclick={compareInSong} data-sound-compare>{comparing ? 'COMPARING…' : `COMPARE IN SONG (${shortlisted.length})`}</button>
  </div>
  {#if err}<div class="bad">{err}</div>{/if}
  {#each top as c (c.id)}{@render job(c, 0)}{/each}
  {#if !list.length}<div class="m">nothing commissioned for this project yet</div>{/if}
</div>

<style>
  .com { display: flex; flex-direction: column; gap: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
  .grow { flex: 1; min-width: 0; }
  .m { color: var(--soft); }
  .job { border: 1px solid var(--line2); border-radius: 3px; padding: 5px 6px; display: flex; flex-direction: column; gap: 4px; margin-left: calc(var(--d) * 12px); }
  .jh { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .jh .m { flex: 1; min-width: 0; }
  .cand { display: flex; flex-direction: column; gap: 3px; padding: 3px 0 3px calc(var(--d) * 12px); border-top: 1px solid var(--line); }
  .cand.off { opacity: 0.45; }
  .wave { width: 72px; height: 22px; flex: none; background: var(--ground); border-radius: 2px; }
  .wave path { stroke: var(--green); stroke-width: 1; fill: none; }
  .id { font-weight: 600; }
  .chip { padding: 0 5px; border: 1px solid var(--red, #e5484d); color: var(--red, #e5484d); border-radius: 8px; font-size: 9px; }
  .acts button { padding: 2px 5px; }
  .prov { font-size: 9px; }
  .appr { border-left: 2px solid var(--yellow, #e5a50a); padding: 2px 0 2px 6px; display: flex; flex-direction: column; gap: 3px; }
  .pd summary { cursor: pointer; color: var(--soft); font: 600 9px var(--mono); letter-spacing: 0.05em; }
  .pd .prompt { margin-top: 3px; }
  .job.lit { border-color: var(--yellow, #e5a50a); }
  .prompt { background: var(--ground); padding: 4px; border-radius: 3px; white-space: pre-wrap; }
  .cmp { color: var(--blue); font-size: 10px; }
  .bad { color: var(--red, #e5484d); }
  input { font: 11px var(--mono); background: var(--ground); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 2px 5px; }
  button { font: 600 10px var(--mono); background: var(--card); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 3px 7px; cursor: pointer; }
  button:disabled { opacity: 0.5; }
  button.on { background: var(--yellow, #e5a50a); color: var(--ground); }
  .go { background: var(--text); color: var(--ground); border-color: var(--text); }
</style>
