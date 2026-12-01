<script lang="ts">
  import { formatParam, unitFromParam } from '@wubl/protocol';
  import type { Store } from '../state.svelte.ts';
  import Encoder from './Encoder.svelte';
  import { ENCODER_COLORS, ENCODER_KEYS, PIANO } from './keys.ts';

  let { store }: { store: Store } = $props();
  let slotEl: HTMLDivElement | undefined = $state();
  const t = $derived(store.selectedTrack);
  const ref = $derived(store.selectedDevice);
  const info = $derived(store.info(ref));
  const hello = $derived(info?.hello ?? null);
  const chain = $derived([t.instrument, ...t.effects]);
  const pianoKeys = Object.entries(PIANO).slice(0, 13);
  const BLACK = new Set([1, 3, 6, 8, 10]);
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // Place the device's own frame over the surface slot; it never moves in the DOM.
  $effect(() => {
    const r = ref;
    const h = hello;
    const el = slotEl;
    if (!r || !h?.surface || !el) return;
    const frame = store.studio.frameOf(r.id);
    if (!frame) return;
    const { w, h: hh } = h.surface;
    frame.style.width = `${w}px`;
    frame.style.height = `${hh}px`;
    let raf = 0;
    const place = () => {
      const b = el.getBoundingClientRect();
      const s = Math.min(b.width / w, b.height / hh, 2);
      frame.style.left = `${b.left + (b.width - w * s) / 2}px`;
      frame.style.top = `${b.top + (b.height - hh * s) / 2}px`;
      frame.style.transform = `scale(${s})`;
      raf = requestAnimationFrame(place);
    };
    place();
    return () => {
      cancelAnimationFrame(raf);
      frame.style.left = '-20000px';
      frame.style.transform = '';
    };
  });
</script>

<div class="dv">
  <section class="focus">
    <div class="titlebar">
      <span class="label">{t.name} · DEVICE {store.deviceSlot + 1}/{chain.filter(Boolean).length || 1}</span>
      <h1 style:color={hello?.color ?? t.color}>{hello?.name ?? ref?.kind ?? 'no device'}</h1>
      {#if info}
        <span class="mono sub">{info.kind} · sha256 {store.studio.devices.get(info.instanceId)?.handle.hash.slice(0, 10)}…</span>
        <span class="pills mono">
          <span class="pill" class:ok={info.status === 'streaming'} class:warn={info.status === 'starved'} class:bad={info.status === 'stopped'}>{info.status.toUpperCase()}</span>
          <span class="pill">LIVE {store.liveMs}ms</span>
        </span>
      {/if}
    </div>

    <nav class="chainnav" aria-label="Chain">
      {#each chain as d, i (d?.id ?? i)}
        {#if d}<button class:on={store.deviceSlot === i} onclick={() => { store.deviceSlot = i; store.page = 0; }}>{store.hello(d)?.name ?? d.kind}</button>{/if}
      {/each}
      <span class="label right">← → device</span>
    </nav>

    <div class="surface" bind:this={slotEl} style:border-color={hello?.color ?? t.color}>
      <span class="label tag">{hello?.surface ? "DEVICE SURFACE · the napplet's own pixels, sandboxed" : 'HEADLESS DEVICE · every control drawn by the shell'}</span>
      {#if hello && !hello.surface && ref}
        <div class="allparams">
          {#each hello.params as p, k (p.id)}
            {@const v = store.paramValue(ref, p)}
            <div class="pp">
              <span class="label">{p.name}</span>
              <div class="bar"><div style:width={`${unitFromParam(p, v) * 100}%`} style:background={ENCODER_COLORS[k % 4]}></div></div>
              <span class="mono pv">{formatParam(p, v)}</span>
            </div>
          {/each}
        </div>
      {/if}
      {#if !ref}<div class="none">This track has no instrument. Pick one in Session → DEVICES.</div>{/if}
    </div>

    {#if hello && ref}
      <nav class="pages" aria-label="Parameter pages">
        {#each hello.pages as pg, i (pg.name)}
          <button class:on={store.page === i} onclick={() => (store.page = i)}>{pg.name}</button>
        {/each}
        <span class="label right">TAB next page · SHIFT+drag fine · double-click resets</span>
      </nav>
      <div class="bigencs">
        {#each hello.pages[store.page]?.params ?? [] as pid, k (pid)}
          {@const spec = hello.params.find((p) => p.id === pid)}
          {#if spec}
            <div class="benc">
              <Encoder {spec} value={store.paramValue(ref, spec)} color={ENCODER_COLORS[k]!} size={84} keyName={ENCODER_KEYS[k]!.toUpperCase()} onchange={(v) => store.setParam(ref.id, spec.id, v)} />
            </div>
          {/if}
        {/each}
      </div>
    {/if}

    {#if store.deviceSlot === 0}
      <div class="piano" aria-label="Computer keyboard as piano">
        {#each pianoKeys as [key, off] (key)}
          {@const note = (store.octave + 1) * 12 + off}
          <button class="key" class:black={BLACK.has(off % 12)}
            onpointerdown={() => store.noteOn(note)} onpointerup={() => store.noteOff(note)} onpointerleave={() => store.noteOff(note)}>
            <span>{key.toUpperCase()}</span><span class="nn">{NAMES[off % 12]}{store.octave + Math.floor(off / 12)}</span>
          </button>
        {/each}
        <span class="label legend">[ ] octave {store.octave}<br />- = velocity {Math.round(store.velocity * 100)}</span>
      </div>
    {/if}
  </section>

  <aside class="explain">
    <h2>The shell becomes the device</h2>
    <p>A device declares its parameters, pages, colour and an optional surface. The shell draws the encoders, pages, keyboard and health in its own language. The device paints only its surface, and a device with no surface still gets a full page.</p>
    {#if hello}
      <div class="decl mono">
        <span class="label">WHAT {hello.name.toUpperCase()} DECLARED</span>
        <pre>{JSON.stringify({ role: hello.role, protocol: hello.protocol, surface: hello.surface ?? null, voices: hello.voices ?? undefined, pages: hello.pages.map((p) => `${p.name}: ${p.params.join(', ')}`) }, null, 2)}</pre>
      </div>
    {/if}
    <div class="flows mono">
      <div><span class="label">SHELL → DEVICE</span><span>render: events with sample times (+ input PCM for effects)</span></div>
      <div><span class="label">DEVICE → SHELL</span><span>one audio block per render, surface edits</span></div>
    </div>
  </aside>
</div>

<style>
  .dv { flex: 1; min-height: 0; display: flex; gap: 18px; padding: 18px; }
  .focus { flex: 1.55; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  .titlebar { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 42px; letter-spacing: -0.04em; }
  .sub { font-size: 12px; color: var(--muted); }
  .pills { margin-left: auto; display: flex; gap: 6px; font-size: 11px; }
  .pill { padding: 4px 8px; border-radius: 6px; background: #1C1C22; }
  .pill.ok { background: #12301F; color: var(--green); }
  .pill.warn { background: #332B0A; color: var(--yellow); }
  .pill.bad { background: #3A1029; color: var(--pink); }
  .chainnav, .pages { display: flex; gap: 6px; align-items: center; }
  .chainnav button, .pages button { border: 0; border-radius: 8px; padding: 7px 13px; background: #1C1C22; color: var(--muted); font-family: var(--mono); font-size: 12px; font-weight: 600; }
  .chainnav button.on, .pages button.on { background: var(--text); color: var(--ground); font-weight: 800; }
  .right { margin-left: auto; }
  .surface { position: relative; flex: 1; min-height: 200px; border-radius: 18px; background: #050507; border: 1.5px solid; overflow: hidden; display: flex; align-items: center; justify-content: center; }
  .tag { position: absolute; top: 10px; left: 14px; }
  .allparams { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; width: 100%; padding: 36px 16px 16px; }
  .pp { background: var(--ground); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
  .bar { height: 6px; border-radius: 3px; background: #24242C; }
  .bar div { height: 6px; border-radius: 3px; }
  .pv { font-size: 13px; font-weight: 800; }
  .none { color: var(--muted); }
  .bigencs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .benc { background: var(--cell); border-radius: 16px; padding: 12px; border: 1px solid var(--line); display: flex; justify-content: center; }
  .piano { display: flex; gap: 4px; align-items: flex-start; }
  .key { flex: 1; height: 70px; border: 0; border-radius: 8px; background: var(--text); color: var(--ground); display: flex; flex-direction: column; justify-content: flex-end; align-items: center; padding-bottom: 6px; font-family: var(--mono); font-size: 11px; font-weight: 800; }
  .key.black { height: 54px; background: #1C1C22; color: var(--text); }
  .key:active { background: var(--green); color: var(--ground); }
  .nn { opacity: 0.7; }
  .legend { margin-left: 10px; line-height: 1.6; align-self: center; }
  .explain { flex: 1; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  h2 { margin: 0; font-size: 26px; letter-spacing: -0.03em; }
  .explain p { margin: 0; font-size: 14px; line-height: 1.5; color: var(--soft); }
  .decl { background: #050507; border: 1px solid var(--line); border-radius: 14px; padding: 12px; flex: 1; min-height: 0; overflow: auto; }
  pre { margin: 6px 0 0; font-size: 11.5px; line-height: 1.5; color: #D6D6DE; white-space: pre-wrap; }
  .flows { display: flex; gap: 10px; font-size: 11px; }
  .flows div { flex: 1; background: var(--cell); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 4px; }
</style>
