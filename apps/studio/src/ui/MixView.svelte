<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import Meter from './Meter.svelte';

  let { store }: { store: Store } = $props();
  const fmtVol = (v: number) => (v <= -70 ? '-inf' : `${v.toFixed(1)} dB`);
  const pos = (v: number) => Math.max(0, Math.min(1, (v + 70) / 76)); // -70..+6 dB

  function dragVol(i: number, e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const set = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const u = 1 - Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      const db = Math.round((u * 76 - 70) * 10) / 10;
      store.editTrack(i, (t) => ({ ...t, volume: db <= -69.5 ? -70 : db }));
    };
    set(e);
    el.onpointermove = (ev) => { if (ev.buttons) set(ev); };
    el.onpointerup = () => { el.onpointermove = null; };
  }
</script>

<div class="mix">
  {#each store.project.tracks as t, i (t.id)}
    <div class="ch" class:sel={store.track === i} style:--c={t.color}>
      <button class="name" onclick={() => (store.track = i)}>{t.name}</button>
      <div class="fader">
        <div class="meters"><Meter level={store.meters.peaks[i] ?? 0} color={t.color} /></div>
        <div class="track" role="slider" tabindex="0" aria-label={`${t.name} volume`} aria-valuenow={t.volume} aria-valuemin={-70} aria-valuemax={6}
          onpointerdown={(e) => dragVol(i, e)}
          onkeydown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); store.editTrack(i, (x) => ({ ...x, volume: Math.min(6, Math.max(-70, x.volume + (e.key === 'ArrowUp' ? 1 : -1))) })); } }}>
          <div class="cap" style:bottom={`calc(${pos(t.volume) * 100}% - 8px)`}></div>
        </div>
      </div>
      <span class="mono v">{fmtVol(t.volume)}</span>
      <input type="range" min="-1" max="1" step="0.02" value={t.pan} aria-label={`${t.name} pan`}
        oninput={(e) => store.editTrack(i, (x) => ({ ...x, pan: Number((e.currentTarget as HTMLInputElement).value) }))} />
      <div class="ms">
        <button class:mute={t.mute} aria-pressed={t.mute} onclick={() => store.editTrack(i, (x) => ({ ...x, mute: !x.mute }))}>M</button>
        <button class:solo={t.solo} aria-pressed={t.solo} onclick={() => store.editTrack(i, (x) => ({ ...x, solo: !x.solo }))}>S</button>
      </div>
      <span class="label">{store.meters.starved[i] ? `${store.meters.starved[i]} STARVED` : ''}</span>
    </div>
  {/each}
  <div class="ch master">
    <span class="name">MASTER</span>
    <div class="fader"><div class="meters"><Meter level={store.meters.master[0]} color="#FF6B1A" /><Meter level={store.meters.master[1]} color="#FF6B1A" /></div></div>
    <span class="mono v">{(20 * Math.log10(Math.max(1e-6, Math.max(...store.meters.master)))).toFixed(1)} dB</span>
  </div>
</div>

<style>
  .mix { flex: 1; min-height: 0; display: flex; gap: 10px; padding: 18px; }
  .ch { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 12px 8px; background: var(--cell); border-radius: 14px; border: 1.5px solid var(--line); }
  .ch.sel { border-color: var(--c); }
  .master { border-color: var(--orange); }
  .name { font-weight: 700; font-size: 15px; background: none; border: 0; color: var(--c, var(--text)); }
  .fader { flex: 1; display: flex; gap: 10px; width: 100%; justify-content: center; min-height: 0; }
  .meters { display: flex; gap: 4px; }
  .track { position: relative; width: 26px; background: #0A0A0C; border-radius: 8px; border: 1px solid var(--line2); cursor: ns-resize; touch-action: none; }
  .cap { position: absolute; left: -6px; right: -6px; height: 16px; border-radius: 4px; background: var(--c); }
  .v { font-size: 12px; font-weight: 800; }
  input[type='range'] { width: 90%; accent-color: var(--c); }
  .ms { display: flex; gap: 6px; }
  .ms button { width: 34px; height: 26px; border: 0; border-radius: 6px; background: var(--line); font-family: var(--mono); font-weight: 800; font-size: 12px; }
  .ms .mute { background: var(--yellow); color: var(--ground); }
  .ms .solo { background: var(--blue); color: var(--ground); }
</style>
