<script lang="ts">
  import type { ParamSpec } from '@wubl/protocol';
  import type { Store } from '../state.svelte.ts';
  import Encoder from './Encoder.svelte';
  import { liveControl } from './live-control.ts';
  import { ENCODER_COLORS } from './keys.ts';

  let { store }: { store: Store } = $props();

  const VOLUME: ParamSpec = { id: 'volume', name: 'VOLUME', min: -70, max: 6, default: -6, unit: 'dB', step: 0.1 };
  const PAN: ParamSpec = { id: 'pan', name: 'PAN', min: -1, max: 1, default: 0, step: 0.01 };

  const t = $derived(store.selectedTrack);
  const inst = $derived(t.instrument);
  const hello = $derived(store.hello(inst));
  /** E and R: the first two params of the instrument's current page. */
  const pageParams = $derived.by(() => {
    if (!inst || !hello) return [] as ParamSpec[];
    const page = hello.pages[store.deviceSlot === 0 ? store.page : 0] ?? hello.pages[0];
    return (page?.params ?? []).slice(0, 2).map((id) => hello.params.find((p) => p.id === id)).filter((p): p is ParamSpec => !!p);
  });
  const scene = $derived(store.scene);
  const pos = $derived(store.songTick ?? store.cue);
</script>

<div class="deck" aria-label="Deck">
  <div class="tp">
    <div class="read">
      <button class="bpm" title="Scroll · SHIFT fine" onwheel={(e) => { e.preventDefault(); store.setBpm(store.project.bpm + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1)); }}><span>BPM </span><b>{store.project.bpm.toFixed(2)}</b></button>
      <b class="pos">{store.meter.position(pos)}</b>
    </div>
    <button class="play" class:on={store.playing} aria-label={store.playing ? 'Stop' : 'Play'} {...liveControl(store)} onclick={() => store.togglePlay()}>
      {#if store.playing}<svg width="13" height="13" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="1" fill="#0A0A0C" /></svg>
      {:else}<svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M2 1 L13 8 L2 15 Z" fill="#0A0A0C" /></svg>{/if}
    </button>
    <button class="key" class:rec={store.rec} aria-label="Record" aria-pressed={store.rec} {...liveControl(store)} onclick={() => store.setRecording(!store.rec)}><span class="dot"></span></button>
    <button class="key" onclick={() => store.tap()}>TAP</button>
    <button class="key" data-setting="audio.metronome" class:met={store.metronome} aria-pressed={store.metronome} onclick={() => store.setMetronome(!store.metronome)}>♩ CLICK</button>
  </div>

  <div class="encs">
    <Encoder spec={VOLUME} value={t.volume <= -70 ? -70 : t.volume} color={ENCODER_COLORS[0]} keyName="Q" size={72}
      onchange={(v) => store.editTrack(store.track, (x) => ({ ...x, volume: v <= -69.9 ? -70 : Math.round(v * 10) / 10 }), { coalesce: `vol:${store.track}` })} />
    <Encoder spec={PAN} value={t.pan} color={ENCODER_COLORS[1]} keyName="W" size={72}
      onchange={(v) => store.editTrack(store.track, (x) => ({ ...x, pan: Math.round(v * 100) / 100 }), { coalesce: `pan:${store.track}` })} />
    {#each [0, 1] as k (k)}
      {@const spec = pageParams[k]}
      {#if spec && inst}
        <Encoder {spec} value={store.paramValue(inst, spec)} color={ENCODER_COLORS[k + 2] ?? "#F4F4F4"} keyName={k === 0 ? 'E' : 'R'} size={72} onchange={(v) => store.setParam(inst.id, spec.id, v)} />
      {:else}
        <div class="none"><span>{k === 0 ? 'E' : 'R'}</span><span>{inst ? '—' : 'no module'}</span></div>
      {/if}
    {/each}
  </div>

  <div class="padsw">
    <div class="ph"><span>PADS · SCENE {store.project.scenes[scene]?.name ?? scene + 1} · {t.name}</span><span class="r">OCT {store.octave} · VEL {Math.round(store.velocity * 100)}</span></div>
    <div class="pads">
      {#each store.project.tracks as tr, i (tr.id)}
        {@const clip = tr.slots[scene]}
        {@const tv = store.tracks[i]}
        <button class="pad" class:filled={!!clip} class:playing={!store.liveRender && store.playing && tv?.slot === scene} class:queued={!store.liveRender && tv?.queued === scene} class:sel={store.track === i}
          data-live-editable {...liveControl(store, undefined, !!clip)}
          style:--c={tr.color} aria-label={clip ? `Launch ${tr.name} ${clip.name}` : `${tr.name}: slot empty`}
          onclick={() => { store.track = i; if (clip && !store.liveRender) store.launch(i, scene); }}>{clip?.name ?? ''}</button>
      {/each}
      {#each store.project.tracks as tr, i (tr.id)}
        <button class="pad stop" aria-label={`Stop ${tr.name}`} {...liveControl(store)} onclick={() => store.stopTrack(i)}>■</button>
      {/each}
    </div>
  </div>
</div>

<style>
  .deck { flex: 1; min-height: 0; display: grid; grid-template-columns: clamp(180px, 23%, 220px) minmax(0, 1fr) min(42%, 420px); gap: 1px; background: #121216; font-family: var(--mono); }
  .tp { background: #0F0F12; padding: 10px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto 1fr 1fr; gap: 6px; }
  .read { grid-column: 1 / 3; display: flex; justify-content: space-between; align-items: baseline; background: #050507; border-radius: 4px; padding: 5px 8px; }
  .bpm { border: 0; background: none; padding: 0; cursor: ns-resize; }
  .bpm span { font-size: 9px; color: var(--muted); }
  .bpm b { font-size: 18px; color: var(--orange); }
  .pos { font-size: 12px; }
  .tp button:not(.bpm) { border: 0; border-radius: 5px; display: flex; align-items: center; justify-content: center; font: 800 10px var(--mono); min-height: 28px; }
  .play { background: var(--green); }
  .play.on { background: var(--orange); }
  .key { background: #22222A; }
  .key.met { color: var(--orange); }
  .dot { width: 12px; height: 12px; border-radius: 50%; background: var(--pink); }
  .key.rec { background: var(--pink); }
  .key.rec .dot { background: var(--ground); }
  .encs { background: #0F0F12; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: center; padding: 0 10px; }
  .encs :global(svg) { max-width: 100%; height: auto; }
  .encs :global(.name), .encs :global(.val) { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .none { display: flex; flex-direction: column; align-items: center; gap: 4px; color: #5A5A66; font-size: 10px; }
  .padsw { background: #0F0F12; padding: 10px; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .ph { display: flex; font-size: 9px; letter-spacing: 0.12em; color: var(--muted); white-space: nowrap; overflow: hidden; }
  .ph .r { margin-left: auto; }
  .pads { flex: 1; display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); gap: 4px; }
  .pad { border: 0; border-radius: 4px; background: #1C1C22; color: var(--ground); font: 800 9px var(--mono); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; padding: 0 2px; }
  .pad.filled { background: var(--c); }
  .pad.filled[data-live-blocked] { background: #22222A; color: var(--muted); }
  .pad.sel { box-shadow: 0 0 0 2px var(--text); }
  .pad.playing { animation: pulse 0.5s steps(2) infinite; }
  .pad.queued { box-shadow: inset 0 0 0 2px var(--text); }
  .pad.stop { background: #22222A; color: var(--muted); }
  .pad.stop:hover { color: var(--text); }
  @keyframes pulse { 50% { filter: brightness(1.35); } }
</style>
