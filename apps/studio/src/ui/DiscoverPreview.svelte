<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import { liveControl } from './live-control.ts';
  import { duration } from '../project-info.ts';
  import { hasAudio, playable, type Thumbnail } from '../nostr/preview-window.ts';
  import type { Audition } from '../nostr/audition.svelte.ts';
  import type { RowView } from '../nostr/social.ts';
  import DiscoverChart from './DiscoverChart.svelte';
  import { drawable, grid, pitchRange, seconds, size, songFiles, songStats } from './discover-preview.ts';

  let { row, data, color, audition, store }: {
    row: RowView; data?: Thumbnail; color: string; audition: Audition; store: Store;
  } = $props();

  const active = $derived(audition.revision === row.revision);
  const notes = $derived(row.group === 'clips' && !hasAudio(row));
  const instrument = $derived(notes && audition.instrument(row));
  const empty = $derived(data?.kind === 'notes' && !data.notes.length);
  const action = $derived(active ? (audition.playing ? 'Stop' : 'Cancel') : 'Play');
  let seek = $state<number>();
  const position = $derived(seek ?? (active ? audition.progress : undefined));
</script>

<div class="preview" style:--accent={color} data-discover-panel={data?.kind}>
  {#if data?.kind === 'song'}
    {@const stats = songStats(data)}
    <div class="top">
      <span>{data.activity?.kind === 'timeline' ? 'Timeline' : data.activity ? 'Scenes' : 'Song details'}</span>
      <b>{[data.duration !== undefined && duration(data.duration), songFiles(data)].filter(Boolean).join(' · ')}</b>
    </div>
    {#if data.activity}
      <div class="timeline" role="img" aria-label={`Activity on ${data.activity.rows.length} tracks, by ${data.activity.kind === 'timeline' ? 'time' : 'scene'}`}>
        <DiscoverChart {data} {color} large />
      </div>
    {/if}
    {#if stats.length}
      <dl>
        {#each stats as [label, value]}
          <div><dt>{label}</dt><dd>{value}</dd></div>
        {/each}
      </dl>
    {/if}
  {:else if playable(row)}
    <div class="top">
      <span>{notes ? 'Piano roll' : 'Waveform'}</span>
      {#if data?.kind === 'audio' && data.source !== 'none'}
        <b title={data.source === 'publisher' ? 'Supplied by the publisher. Choose Local only to check against the audio.' : 'Drawn from verified audio on this device.'}>
          {data.source === 'publisher' ? 'Publisher' : 'Local · verified audio'}
        </b>
      {:else if data?.kind === 'notes'}
        <b>{grid(data).length} · {data.bpm ?? store.project.bpm} BPM</b>
      {/if}
    </div>
    <div class="view" class:notes>
      {#if data && data.kind !== 'error' && drawable(data)}
        <DiscoverChart {data} {color} {position} large />
        {#if data.kind === 'audio'}
          <input type="range" min="0" max="1000" step="1" value={Math.round((position ?? 0) * 1000)}
            aria-label="Play from this position" aria-valuetext={data.duration ? seconds((position ?? 0) * data.duration) : Math.round((position ?? 0) * 100) + '%'}
            title="Play from here" data-discover-seek
            oninput={e => { seek = e.currentTarget.valueAsNumber / 1000; }}
            onpointercancel={() => { seek = undefined; }}
            onchange={e => { const at = e.currentTarget.valueAsNumber / 1000; seek = undefined; void audition.toggle(row, at); }} />
        {/if}
      {:else}
        <span class="placeholder">{!data ? 'Loading preview…' : data.kind === 'error' ? data.message : data.kind === 'audio' ? data.reason : 'No notes in this clip'}</span>
      {/if}
    </div>
    <div class="caption">
      {#if data?.kind === 'audio'}
        <span>{size(data.bytes)}{data.bpm ? ' · ' + data.bpm + ' BPM' : ''}</span>
        {#if data.duration}
          <span>{position === undefined ? seconds(data.duration) : seconds(position * data.duration) + ' / ' + seconds(data.duration)}</span>
        {/if}
      {:else if data?.kind === 'notes'}
        <span>{data.notes.length} {data.notes.length === 1 ? 'note' : 'notes'}{data.sig ? ' · ' + data.sig : ''}</span>
        <span>{pitchRange(data)}</span>
      {/if}
    </div>
    <div class="controls">
      <button class="toggle" disabled={!active && !store.liveRender && (empty || (notes && !instrument))}
        {...liveControl(store, undefined, notes && !active)}
        onclick={() => void audition.toggle(row)} aria-label={action + ' ' + row.title} data-discover-toggle data-playing={active && audition.playing}>
        <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
          {#if active}<rect x="2" y="2" width="10" height="10" rx="1"/>{:else}<path d="M3 1 13 7 3 13Z"/>{/if}
        </svg>
        {action}
      </button>
      {#if notes}
        <label>
          <span>Preview instrument</span>
          <select aria-label="Preview instrument" data-discover-instrument value={instrument ? instrument.id : ''}
            disabled={!instrument} onchange={e => audition.choose(row, e.currentTarget.value)}>
            {#if !instrument}<option value="">None available</option>{/if}
            {#each audition.instruments as o (o.id)}
              <option value={o.id} disabled={!!o.disabled}>{o.label}{o.disabled ? ' · ' + o.disabled : ''}</option>
            {/each}
          </select>
        </label>
      {:else if active && !audition.playing}
        <span role="status">Loading audio…</span>
      {:else if data?.kind === 'audio' && data.peaks}
        <span>Click the waveform to seek</span>
      {/if}
    </div>
    {#if notes && !instrument}<div role="status">Load or unmute an instrument to hear this clip.</div>
    {:else if audition.error}<div role="alert">{audition.error}</div>{/if}
  {:else if data?.kind === 'error'}
    <div role="alert">{data.message}</div>
  {:else}
    <span>Loading song details…</span>
  {/if}
</div>

<style>
  .preview { flex-shrink: 0; display: flex; flex-direction: column; gap: 8px; color: var(--muted); font: 10px var(--mono); }
  .top, .caption { display: flex; justify-content: space-between; gap: 6px; align-items: baseline; }
  .top span, label span, dt { font: 600 10px var(--mono); text-transform: uppercase; letter-spacing: 0.1em; }
  .top b { font-weight: 500; color: var(--text); }
  .view, .timeline { background: var(--ground); position: relative; height: 96px; border: 1px solid var(--line); border-radius: 3px; overflow: hidden; }
  .timeline { padding: 8px; }
  .view.notes { height: 132px; }
  .placeholder { display: grid; place-items: center; padding: 12px; height: 100%; text-align: center; overflow-wrap: anywhere; }
  input[type="range"] { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; margin: 0; opacity: 0; cursor: crosshair; }
  .view:has(input:focus-visible) { outline: 2px solid var(--orange); }
  .caption { min-height: 13px; font-variant-numeric: tabular-nums; }
  .controls { display: flex; align-items: center; gap: 12px; margin-top: 2px; }
  .toggle { flex-shrink: 0; align-self: flex-end; padding: 0 14px; min-width: 90px; height: 32px; display: flex; align-items: center; justify-content: center; gap: 7px; color: var(--ground); background: var(--accent); border: 0; border-radius: 3px; text-transform: uppercase; font: 800 12px var(--mono); }
  .toggle:hover { background: var(--text); }
  .toggle:disabled { opacity: 0.45; cursor: default; }
  label { display: flex; flex: 1; flex-direction: column; gap: 3px; min-width: 0; }
  label span { font-size: 9px; }
  select { width: 100%; min-width: 0; height: 32px; background: var(--card); padding: 0 5px; font: 600 11px var(--mono); color: var(--text); border-radius: 3px; border: 1px solid var(--line2); text-overflow: ellipsis; cursor: pointer; }
  select:focus-visible { outline: 2px solid var(--orange); }
  [role="alert"] { color: var(--pink); line-height: 1.5; overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0; background: var(--ground); padding: 10px; border-radius: 3px; border: 1px solid var(--line); }
  dt { font-size: 9px; }
  dd { margin: 2px 0 0; font-size: 15px; color: var(--text); font-weight: bold; overflow-wrap: anywhere; }
  @media (max-height: 700px) { .view.notes { height: 96px; } .timeline, .view { height: 78px; } }
</style>
