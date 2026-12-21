<script lang="ts">
  /**
   * The Publish window's rows for listeners: the MIX (a music track that nostr music apps play, in the encodings ticked
   * here plus any audio file attached) and the STEMS (one file per ticked track). Ticking a row turns it on for this
   * song; PUBLISH renders both in one pass before anything is sent.
   */
  import type { PlanItem } from '../nostr/derive.ts';
  import { releaseAudio } from '../nostr/release-audio.svelte.ts';
  import { mixKey, stemsKey } from '../nostr/release-keys.ts';
  import StateGlyph from './StateGlyph.svelte';

  let { items, change, tone }: { items: readonly PlanItem[]; change: (i: PlanItem) => string; tone: (i: PlanItem) => string } = $props();

  const c = $derived(releaseAudio.choice);
  const mix = $derived(items.find(i => i.key === mixKey(releaseAudio.projectId)));
  const stems = $derived(items.find(i => i.key === stemsKey(releaseAudio.projectId)));
  const sources = $derived(releaseAudio.sources);
  const picked = $derived(sources.filter(s => !c.skip.includes(s.track)));
  const formats = $derived([...(c.mp3 ? ['MP3'] : []), ...(c.wav ? ['WAV'] : []), ...releaseAudio.attached.map(f => f.name.split('.').at(-1)!.toUpperCase())]);

  let input = $state<HTMLInputElement>();
  let error = $state('');
  async function add(e: Event) {
    const files = [...((e.currentTarget as HTMLInputElement).files ?? [])];
    error = '';
    for (const f of files) await releaseAudio.attach(f).catch((x: unknown) => { error = x instanceof Error ? x.message : String(x); });
    if (input) input.value = '';
  }
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
</script>

<div class="head sect" data-publish-audio>FOR LISTENERS</div>
<div class="row item" class:dimmed={!c.mix || (mix && !mix.send)} data-nostr-publish-row="mix" data-nostr-state={mix?.state ?? 'off'}>
  <button class="ck" class:on={c.mix} role="checkbox" aria-checked={c.mix} aria-label="Publish the mix" onclick={() => releaseAudio.set({ mix: !c.mix })}
    title={c.mix ? 'the mix goes out with the song; click to leave it out' : 'click to publish the mix'} data-publish-mix-tick>{c.mix ? '✓' : ''}</button>
  {#if mix}<StateGlyph state={mix.state} progress={mix.progress} />{:else}<span></span>{/if}
  <span class="k">MIX</span>
  <span class="name"><b>Mix · {formats.join(' + ')}</b><span class="dim">a track music apps play · a cover is made from it</span></span>
  <span class="chg" style:color={mix ? tone(mix) : 'var(--muted)'}>{mix ? (mix.send && !mix.files.length ? 'rendered when you publish' : change(mix)) : 'left out'}</span>
  <span class="dim"></span>
</div>
{#if c.mix}
  <div class="opts" data-publish-mix-formats>
    <button class="chip" class:on={c.mp3} aria-pressed={c.mp3} onclick={() => releaseAudio.set({ mp3: !c.mp3 })} title="MP3, 320 kbps: plays everywhere" data-publish-format="mp3">MP3</button>
    <button class="chip" class:on={c.wav} aria-pressed={c.wav} onclick={() => releaseAudio.set({ wav: !c.wav })} title="WAV, 16-bit 48 kHz: lossless" data-publish-format="wav">WAV</button>
    {#each releaseAudio.attached as f (f.sha256)}
      <span class="chip on file" title="{f.name} · {f.mime} · {mb(f.size)}" data-publish-attached={f.name}>{f.name}<button class="x" aria-label="Remove {f.name}" onclick={() => releaseAudio.detach(f.sha256)}>×</button></span>
    {/each}
    <button class="chip add" onclick={() => input?.click()} title="Add an audio file of any type: a master made elsewhere, a FLAC, an AAC…" data-publish-attach>+ AUDIO FILE</button>
    <input bind:this={input} type="file" accept="audio/*" multiple hidden onchange={add} />
    {#if error}<span class="err" role="alert">{error}</span>{/if}
  </div>
{/if}
<div class="row item" class:dimmed={!c.stems || (stems && !stems.send)} data-nostr-publish-row="stems" data-nostr-state={stems?.state ?? 'off'}>
  <button class="ck" class:on={c.stems} role="checkbox" aria-checked={c.stems} aria-label="Publish stems" disabled={!sources.length} onclick={() => releaseAudio.set({ stems: !c.stems })}
    title={!sources.length ? 'no track has an instrument' : c.stems ? 'click to leave the stems out' : 'click to publish stems'} data-publish-stems-tick>{c.stems ? '✓' : ''}</button>
  {#if stems}<StateGlyph state={stems.state} progress={stems.progress} />{:else}<span></span>{/if}
  <span class="k">STEMS</span>
  <span class="name"><b>Stems · {picked.length} of {sources.length} tracks</b><span class="dim">WAV · line up sample for sample from bar 1</span></span>
  <span class="chg" style:color={stems ? tone(stems) : 'var(--muted)'}>{stems ? (stems.send && !stems.files.length ? 'rendered when you publish' : change(stems)) : 'left out'}</span>
  <span class="dim"></span>
</div>
{#if c.stems}
  <div class="opts" data-publish-stem-tracks>
    {#each sources as s (s.track)}
      {@const on = !c.skip.includes(s.track)}
      <button class="chip" class:on aria-pressed={on} onclick={() => releaseAudio.toggleStem(s.track)} data-publish-stem={s.track}>{s.name}</button>
    {/each}
  </div>
{/if}

<style>
  .sect { font-size: 9px; letter-spacing: 0.12em; color: var(--muted); padding: 14px 16px 8px; border-bottom: 1px solid var(--line); }
  .row { display: grid; grid-template-columns: 18px 16px 60px minmax(0, 1fr) 200px 70px; gap: 10px; align-items: center; padding: 0 16px; }
  .item { min-height: 44px; border-bottom: 1px solid #17171c; }
  .item.dimmed { opacity: 0.45; }
  .ck { padding: 0; cursor: pointer; background: none; width: 16px; height: 16px; box-sizing: border-box; border-radius: 2px; border: 1px solid #4a4a55; color: var(--ground); font: 800 11px var(--mono); display: grid; place-items: center; }
  .ck.on { background: var(--text); border-color: var(--text); }
  .ck:disabled { cursor: default; opacity: 0.5; }
  .k { font-size: 9px; color: #6e6e7a; }
  .name { display: flex; flex-direction: column; gap: 1px; min-width: 0; padding-left: 18px; }
  .name b { font: 700 13px var(--sans); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dim { font-size: 10px; color: var(--muted); }
  .chg { font-size: 10px; }
  .opts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px 16px 10px 148px; border-bottom: 1px solid #17171c; }
  .chip { height: 22px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 2px; background: none; color: var(--muted); font: 700 9px var(--mono); letter-spacing: 0.06em; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .chip.on { border-color: var(--text); color: var(--text); }
  .chip.file { max-width: 220px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; cursor: default; text-transform: none; }
  .chip.add { border-style: dashed; }
  .x { border: 0; background: none; color: var(--muted); cursor: pointer; padding: 0; font: 700 12px var(--mono); }
  .err { font-size: 10px; color: var(--pink); }
</style>
