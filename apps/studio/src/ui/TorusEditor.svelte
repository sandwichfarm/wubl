<script lang="ts">
  import { liveControl } from './live-control.ts';
  import { TICKS_PER_BAR as BAR, TICKS_PER_STEP as STEP, newId, emptyClip } from '@wubl/engine';
  import { TORUS_SHAPES, torusBody, torusScene, type TorusAction, type TorusEvent, type TorusPattern } from '@wubl/device-torus/performance';
  import type { Store } from '../state.svelte.ts';
  import TorusFields from './TorusFields.svelte';
  import Tracker from './Tracker.svelte';

  let { store, tracker }: { store: Store; tracker: boolean } = $props();
  const names = ['Sphere', 'Prism', 'Cube', 'Motion', 'Snapshot'];
  const colors = ['#42e4da', '#f4c655', '#af91ff', '#77acff', '#ff71a2'];
  const glyphs = ['●', '▲', '■', '∿', '▣'];
  const modes = [
    ['reset', 'Restart from the same state every loop'],
    ['free', 'Keep moving across loops and apply launch impulses'],
    ['once', 'Play events once per launch, then let the shapes keep moving'],
  ] as const;
  const actionLabels = { edit: 'EDIT', pin: 'PIN', drop: 'DROP', mute: 'MUTE', unmute: 'ON', remove: 'DEL', scene: '∿' };
  const clip = $derived(store.selectedClip);
  const instance = $derived(store.selectedTrack.instrument!);
  const length = $derived(clip?.lengthTicks ?? BAR);
  const bars = $derived(Math.ceil(length / BAR));
  const live = $derived(store.tracks[store.track]);
  const playing = $derived(store.playing && live?.slot === store.scene);
  const pattern = $derived<TorusPattern>(clip?.torus ?? { mode: 'reset', initial: torusScene(), events: [] });
  const events = $derived(pattern.events);
  const mode = $derived(pattern.once ? 'once' : pattern.mode);
  const motionOnly = $derived(playing && mode === 'once' && events.length > 0 && store.tick !== null && store.tick - live!.startTick >= length);
  const playStep = $derived(playing && (!motionOnly || store.rec) ? Math.floor(live!.progress * length / STEP) : -1);
  let bar = $state(0);
  let row = $state(0);
  let cursor = $state(0);
  let id = $state('');
  let notes = $state(false);
  let panel: HTMLElement;
  const selected = $derived(events.find(e => e.id === id));
  const first = $derived(Math.min(bar, bars - 1) * 16);
  const steps = $derived(Array.from({ length: 16 }, (_, i) => first + i));
  const grouped = $derived.by(() => {
    const groups = new Map<number, TorusEvent[]>();
    for (const e of events) {
      const col = Math.floor(e.tick / STEP);
      const group = groups.get(col) ?? [];
      group.push(e);
      groups.set(col, group);
    }
    return groups;
  });
  const lane = (e: TorusEvent) => e.action === 'snapshot' ? 4 : e.action === 'scene' ? 3 : TORUS_SHAPES.indexOf(e.body.shape);
  const hex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  const index = (e: TorusEvent) => Math.floor(e.tick / STEP);
  function save(changes: Partial<TorusPattern>) {
    const next = { ...pattern, ...changes };
    next.events = [...next.events].sort((a, b) => a.tick - b.tick);
    store.setSelectedClip({ ...(clip ?? emptyClip('TORUS')), torus: next });
  }
  function select(e: TorusEvent) {
    id = e.id;
    row = lane(e);
    cursor = index(e);
    bar = Math.floor(cursor / 16);
  }
  function edit(e: TorusEvent) {
    save({ events: events.map(x => x.id === e.id ? e : x) });
    select(e);
  }
  function erase(e: TorusEvent) {
    save({ events: events.filter(x => x.id !== e.id) });
    if (e.id === id) id = '';
  }
  function append(action: TorusAction, step: number) {
    const event = { ...action, id: newId('cue'), tick: step * STEP };
    save({ events: [...events, event] });
    select(event);
  }
  function add(r: number, step: number) {
    if (r === 4) { void capture(step); return; }
    if (r === 3) {
      const previous = events.filter(e => e.tick <= step * STEP && 'scene' in e).at(-1);
      append({ action: 'scene', scene: { ...(previous && 'scene' in previous ? previous.scene : pattern.initial) } }, step);
      return;
    }
    const used = new Set(events.flatMap(e => e.action === 'snapshot' ? e.bodies.map(b => b.slot) : 'body' in e ? [e.body.slot] : []));
    let slot = 0;
    while (slot < 9 && used.has(slot)) slot++;
    if (slot === 9) {
      // Prefer a previously used slot of the same shape when all nine are taken.
      const last = events.find(e => 'body' in e && e.body.shape === TORUS_SHAPES[r]);
      slot = last && 'body' in last ? last.body.slot : 0;
      store.flash('Reusing shape #' + (slot + 1) + ' · nine targets per clip');
    }
    append({ action: 'spawn', body: torusBody(slot, TORUS_SHAPES[r]) }, step);
  }
  async function capture(step: number) {
    const track = store.track, scene = store.scene;
    const snap = await store.studio.captureTorus(instance.id);
    if (track !== store.track || scene !== store.scene || step * STEP >= length) return;
    if (!snap || !snap.bodies.length) { store.flash('Open STAGE and add a shape first'); return; }
    append(snap, step);
  }
  function hit(r: number, step: number, remove = false, force = false) {
    const group = (grouped.get(step) ?? []).filter(e => lane(e) === r);
    const active = group.findIndex(e => e.id === id);
    if (remove) {
      const e = group[Math.max(0, active)];
      if (e) erase(e);
    } else if (group.length && !force) select(group[(active + 1) % group.length]!);
    else add(r, step);
  }
  function page(i: number) {
    bar = i;
    cursor = i * 16;
    id = '';
  }
  function showStage() {
    store.openWindow(instance.id);
    const area = panel.getBoundingClientRect();
    const scale = Math.max(0.5, Math.min(1, (area.top - 121) / 740, (innerWidth - 40) / 1180));
    store.moveWindow(instance.id, { x: Math.round((innerWidth - 1180 * scale) / 2), y: 48, scale });
  }
  function record() {
    if (store.renderBlocks()) return;
    if (store.rec && playing) { store.setRecording(false); return; }
    if (!clip) store.createClip();
    store.setRecording(true);
    if (!playing) store.launch(store.track, store.scene);
    showStage();
  }

  $effect(() => {
    if (notes && tracker) return;
    store.keyHandlers.bottom = (key, note) => {
      if (note !== null && store.rec && note % 12 < 3) {
        add(note % 12, cursor);
        cursor = (cursor + 1) % Math.ceil(length / STEP);
      } else if (key.key === 'Enter') { hit(row, cursor, false, key.shiftKey); return true; }
      else if (key.key === 'Delete' || key.key === 'Backspace') { hit(row, cursor, true); return true; }
      else if (key.key === 'ArrowRight') cursor = (cursor + 1) % Math.ceil(length / STEP);
      else if (key.key === 'ArrowLeft') cursor = (cursor + Math.ceil(length / STEP) - 1) % Math.ceil(length / STEP);
      else if (key.key === 'ArrowUp') row = (row + 4) % 5;
      else if (key.key === 'ArrowDown') row = (row + 1) % 5;
      else return false;
      bar = Math.floor(cursor / 16);
      id = grouped.get(cursor)?.find(e => lane(e) === row)?.id ?? '';
      return true;
    };
    return () => { delete store.keyHandlers.bottom; };
  });
</script>

<section class="torus" bind:this={panel} data-torus-editor={tracker ? 'tracker' : 'steps'}>
  <nav aria-label="Torus performance">
    <button class="launch" {...liveControl(store)} disabled={!clip && !store.liveRender} onclick={() => store.launch(store.track, store.scene)}>{playing ? '■ STOP' : '▶ LAUNCH'}</button>
    <button class="record" class:armed={store.rec && playing} onclick={record} {...liveControl(store, 'Arm REC, launch this clip and play Torus')}>{store.rec && playing ? '● END REC' : '● REC'}</button>
    <button onclick={showStage}>STAGE ↗</button>
    <span class="divider"></span>
    {#each modes as [choice, title]}
      <button class:active={mode === choice} aria-pressed={mode === choice} {title}
        onclick={() => save({ mode: choice === 'reset' ? 'reset' : 'free', once: choice === 'once' })}>{choice}</button>
    {/each}
    <select aria-label="Clip length in bars" value={bars} onchange={e => {
      if (clip) store.setClipBars(+e.currentTarget.value);
      else store.createClip(store.track, store.scene, +e.currentTarget.value);
      page(0);
    }}>{#each [1,2,4,8] as n}<option value={n}>{n} BAR{n === 1 ? '' : 'S'}</option>{/each}</select>
    {#if tracker}<button class:active={notes} onclick={() => notes = !notes}>{notes ? 'SHAPES' : 'NOTES'}</button>{/if}
    {#if !tracker || !notes}
      <button title="Capture all current shapes, their velocities and the ring at the cursor" onclick={() => capture(cursor)}>▣ CAPTURE</button>
      <button disabled={!events.length} title="Snap events to the nearest sixteenth" onclick={() => save({ events: events.map(e => ({ ...e, tick: Math.max(0, Math.min(length - STEP, Math.round(e.tick / STEP) * STEP)) })) })}>QUANT 1/16</button>
      {#if motionOnly}
        <span class="counter motion" title="Relaunch the clip to play its events again">MOTION ONLY</span>
      {:else}
        <span class="counter">{events.length} EVENT{events.length === 1 ? '' : 'S'}</span>
      {/if}
    {/if}
  </nav>
  {#if notes && tracker}
    <Tracker {store} pane="bottom" tracks={[store.track]} />
  {:else}
    <div class="workspace">
      <main>
        {#if bars > 1}
          <div class="bars">{#each Array(bars) as _, i}<button class:active={first === i * 16} class:now={Math.floor(playStep / 16) === i} onclick={() => page(i)}>BAR {i + 1}</button>{/each}</div>
        {/if}
        {#if tracker}
          <div class="list">
            <div class="line heading"><span>ROW</span><span>TICK</span><span>ACTION</span><span>SHAPE</span><span>VOICE</span><span>SIZE</span><span>VOL</span><span>RING °</span></div>
            {#each steps as step}
              {#each grouped.get(step) ?? [null] as e}
                <button class="line" class:chosen={e ? e.id === id : step === cursor && !id} class:now={step === playStep}
                  style:--accent={e ? colors[lane(e)] : 'var(--muted)'} data-torus-row={step}
                  onclick={() => { if (e) select(e); else { cursor = step; id = ''; } }}
                  ondblclick={() => { if (!e) add(row, step); }}>
                  <span>{hex(step)}</span><span>{e?.tick ?? step * STEP}</span>
                  {#if e}
                    <b>{e.action}</b>
                    {#if 'body' in e}
                      <b>{glyphs[lane(e)]} {names[lane(e)]} {e.body.slot + 1}</b><span>{e.body.instrument}</span><span>{e.body.scale.toFixed(2)}</span><span>{Math.round(e.body.volume * 100)}%</span><span>{Math.round(e.body.u * 180 / Math.PI)}</span>
                    {:else}<b class="wide">{e.action === 'snapshot' ? e.bodies.length + ' SHAPES' : e.scene.pattern} · {e.scene.a4} HZ</b>{/if}
                  {:else}<span class="wide">· · ·</span>{/if}
                </button>
              {/each}
            {/each}
          </div>
          <div class="add">{#each names as name, r}<button style:color={colors[r]} onclick={() => add(r, cursor)}>+ {name}</button>{/each}</div>
        {:else}
          <div class="scroll">
            <div class="matrix">
              <button class="initial" onclick={() => id = ''}>RING SETUP</button>
              {#each steps as step}
                <button class="time" class:beat={step % 4 === 0} class:now={playStep === step} class:point={step === cursor}
                  onclick={() => { cursor = step; id = ''; }}>{step + 1}</button>
              {/each}
              {#each names as name, r}
                <button class="lane" style:color={colors[r]} onclick={() => add(r, cursor)}><b>{glyphs[r]}</b>{name}</button>
                {#each steps as step}
                  {@const cues = (grouped.get(step) ?? []).filter(e => lane(e) === r)}
                  {@const firstCue = cues[0]}
                  <button class="pad" class:beat={step % 4 === 0} class:now={step === playStep} class:point={r === row && cursor === step}
                    class:hit={!!firstCue} style:--accent={colors[r]} data-torus-step={r + ':' + step}
                    aria-label={name + ' step ' + (step + 1)} aria-pressed={!!firstCue}
                    title={firstCue ? cues.map(e => e.action + ' · tick ' + e.tick).join(', ') : 'Add ' + name}
                    onclick={e => hit(r, step, e.altKey, e.shiftKey)}
                    oncontextmenu={e => { e.preventDefault(); e.stopPropagation(); hit(r, step, true); }}>
                    {#if firstCue}
                      {#if cues.length > 1}×{cues.length}
                      {:else if firstCue.action === 'spawn'}{firstCue.body.slot + 1}
                      {:else if firstCue.action === 'snapshot'}{firstCue.bodies.length}
                      {:else}<span class="action">{actionLabels[firstCue.action]}</span>{/if}
                    {/if}
                  </button>
                {/each}
              {/each}
            </div>
          </div>
          <footer>Click to add or edit · Shift-click stacks · Right-click removes · REC captures the stage</footer>
        {/if}
      </main>
      {#key selected?.id}
        <TorusFields event={selected} initial={pattern.initial} {length} change={edit}
          changeInitial={initial => save({ initial })} remove={() => { if (selected) erase(selected); }} />
      {/key}
    </div>
  {/if}
</section>

<style>
  .torus { --mint:#42e4da; display:flex; flex:1; min-height:0; flex-direction:column; background:#0b0b10; color:var(--text); font:700 10.5px var(--mono); text-transform:uppercase; }
  nav,.bars,.add { display:flex; align-items:center; gap:4px; padding:6px 9px; flex-shrink:0; overflow-x:auto; }
  nav { border-bottom:1px solid var(--line2); background:var(--panel); }
  button,select { color:var(--soft); background:#1b1b23; border:1px solid var(--line2); border-radius:3px; padding:0 7px; height:23px; font:inherit; font-size:10px; white-space:nowrap; text-transform:uppercase; }
  button:hover,select:hover { filter:brightness(1.3); color:white; border-color:currentColor; }
  button:disabled { opacity:.4; }
  .divider { height:16px; border-left:1px solid var(--line2); margin:0 3px; }
  .counter { color:var(--muted); margin-left:auto; white-space:nowrap; font-size:10px; }
  .counter.motion { color:var(--mint); }
  .launch { background:var(--green); color:#09120e; border-color:transparent; }
  .record { color:var(--pink); }
  .record.armed { color:white; background:#c22a55; }
  .active { background:var(--text); color:#0a0a11; }
  .workspace { flex:1; display:flex; min-height:0; }
  main { flex:1; min-width:0; display:flex; flex-direction:column; }
  .bars { padding-bottom:0; }
  .bars button { height:19px; font-size:9px; }
  .scroll,.list { flex:1; min-height:0; overflow:auto; }
  .matrix { display:grid; min-width:464px; height:100%; min-height:155px; padding:6px 9px 5px; gap:4px; grid-template-columns:84px repeat(16,minmax(0,1fr)); grid-template-rows:19px repeat(5,minmax(20px,1fr)); }
  .matrix button { padding:0; height:100%; border-color:transparent; }
  .lane, .initial, .time { background:transparent; }
  .initial, .lane { text-align:left; font-size:10px; }
  .initial { font-size:9px; color:var(--muted); }
  .lane b { display:inline-block; width:19px; font-size:13px; }
  .time { font-size:10px; color:var(--muted); }
  .time.beat { color:var(--text); }
  .pad { background:#202028; }
  .pad.beat { background:#32323d; }
  .pad.hit { background:var(--accent); color:#08090f; font-size:11px; }
  .pad .action { font-size:9px; letter-spacing:-0.5px; }
  .pad.point { outline:2px solid white; outline-offset:1px; }
  .time.point { color:var(--mint); }
  .now { box-shadow:inset 0 -3px var(--orange,#ff6b1a); }
  footer { padding:5px 10px 8px; color:var(--muted); font-size:10px; text-transform:none; font-weight:500; }
  .line { display:grid; grid-template-columns: 35px 52px 1.2fr 1.45fr 1.25fr 0.8fr 0.7fr 0.85fr; align-items:center; width:100%; min-width:470px; text-align:left; border:none; border-radius:0; background:#101016; padding:0 10px; height:22px; }
  .line:nth-child(odd) { background:#16161d; }
  .line b { color:var(--accent); }
  .line .wide { grid-column:span 4; }
  .line.heading { position:sticky; top:0; color:var(--muted); background:#1f1f29; font-size:9px; letter-spacing:0.6px; z-index:1; }
  .line.chosen { background:#32323e; box-shadow:inset 3px 0 var(--mint); }
  .line.now { background:#4d2c19; }
  .add { background:var(--panel); border-top:1px solid var(--line2); }
</style>
