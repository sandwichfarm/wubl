<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { CC, padNote, push1Lines, sceneCC, type PushFrame, type PushModel } from '../push/protocol.ts';
  import { pushColors } from '../push/display.ts';
  import { ENCODER_COLORS } from './keys.ts';
  import PushKnob from './PushKnob.svelte';

  let { store, model, frame }: { store: Store; model: PushModel; frame: PushFrame } = $props();
  const one = $derived(model === 'push1');
  const master = $derived(store.project.masterVolume ?? 0);
  let screen: HTMLCanvasElement | undefined = $state();
  $effect(() => {
    if (screen && !one) screen.getContext('2d')?.drawImage(store.push.screen.render(frame), 0, 0);
  });

  // Pointer capture lets a finger leave its pad before lifting. Right-click holds
  // a modifier for the next gesture, so a mouse can also press button combinations.
  let held = $state<Record<number, boolean>>({});
  const pointers = new Map<number, number>();
  let latch = $state<number | null>(null);
  let hint = $state('');
  const modifiers: number[] = [CC.shift, CC.select, CC.delete, CC.duplicate, CC.new, CC.record, CC.solo, CC.mute, CC.stop, CC.repeat, CC.sustain, CC.layout, CC.automate];
  const button = (cc: number, down: boolean) => store.push.handle([0xb0, cc, down ? 127 : 0]);
  function send(bytes: number[], fine = false) {
    const shift = fine && !held[CC.shift];
    if (shift) button(CC.shift, true);
    store.push.handle(bytes);
    if (shift) button(CC.shift, false);
    if (latch !== null && (bytes[0] !== 0x90 || !bytes[2])) unlatch();
  }
  function strip(value: number) {
    const bend = Math.round(value * 16320 / 100);
    send([0xe0, bend & 127, bend >> 7], true);
  }
  function down(id: number, fine: boolean, velocity: number) {
    if (latch === id) { unlatch(true); return; }
    if (held[id]) return;
    held[id] = true;
    const shift = fine && !held[CC.shift];
    if (shift) button(CC.shift, true);
    if (id < 128) button(id, true);
    else store.push.handle([0x90, id - 128, velocity]);
    if (shift) button(CC.shift, false);
  }
  function up(id: number) {
    if (!held[id] || latch === id) return;
    delete held[id];
    if (id < 128) button(id, false);
    else store.push.handle([0x80, id - 128, 0]);
    unlatch();
  }
  function unlatch(cancel = false) {
    if (latch === null) return;
    if (cancel) store.push.cancelButton(latch);
    else button(latch, false);
    delete held[latch];
    latch = null;
  }
  function right(e: MouseEvent, id: number) {
    e.preventDefault();
    e.stopPropagation();
    if (!modifiers.includes(id) || pointers.has(id)) return;
    const cancel = latch === id;
    unlatch(true);
    if (!cancel) { down(id, false, 0); latch = id; }
  }
  function press(e: PointerEvent, id: number) {
    if (e.button !== 0 || pointers.has(id)) return;
    pointers.set(id, e.pointerId);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const v = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : store.velocity;
    down(id, e.shiftKey, Math.max(1, Math.round(v * 127)));
  }
  function lift(e: PointerEvent, id: number) {
    if (pointers.get(id) !== e.pointerId) return;
    pointers.delete(id);
    if (e.type !== 'pointerup' && id < 128) {
      store.push.cancelButton(id);
      delete held[id];
      unlatch(true);
    } else up(id);
  }
  function keyboard(e: KeyboardEvent, id: number) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat || pointers.has(id)) return;
    if (e.type === 'keydown') down(id, e.shiftKey, Math.round(store.velocity * 127));
    else up(id);
  }
  function release() {
    if (Object.keys(held).length) store.push.release();
    pointers.clear();
    held = {};
    latch = null;
  }
  onDestroy(release);
</script>

<svelte:window onblur={release} />

{#snippet key(id: number, text: string, kind = '')}
  {@const pad = id >= 128}
  {@const note = id - 128}
  {@const i = pad ? (7 - Math.floor((note - 36) / 8)) * 8 + (note - 36) % 8 : 0}
  {@const color = (pad ? frame.pads[i] : frame.buttons[id]) ?? 'off'}
  {@const label = (pad ? frame.padLabels[i] : frame.buttonLabels[id]) || text}
  <button class="key {kind}" class:pad class:held={held[id]} class:dark={color === 'off' || color === 'dim'}
    class:lit={color !== 'off' && color !== 'dim'} style:--led={pushColors[color]}
    data-pad={pad ? note : undefined} data-cc={!pad ? id : undefined} data-led={color} data-activity={pad ? frame.padStates[i] : undefined}
    aria-label={label || `Control ${id}`} title={label + (modifiers.includes(id) ? ' · right-click to hold' : '')}
    onpointerenter={() => (hint = label)} onpointerleave={() => (hint = '')}
    onpointerdown={e => press(e, id)} onpointerup={e => lift(e, id)} onpointercancel={e => lift(e, id)} onlostpointercapture={e => lift(e, id)}
    oncontextmenu={e => right(e, id)}
    onkeydown={e => keyboard(e, id)} onkeyup={e => keyboard(e, id)} onblur={() => { if (!pointers.has(id)) up(id); }}
    onclick={e => { if (e.detail === 0) { down(id, false, Math.round(store.velocity * 127)); up(id); } }}>
    <span>{text}</span>
  </button>
{/snippet}

{#snippet row(start: number)}
  <div class="row">
    {#each Array(8) as _, i}
      {@const cc = start + i}
      {@const name = start === CC.track ? frame.trackNames[i] : frame.buttonLabels[cc]}
      {@const short = start === CC.upper ? name?.replace(/^(Stop|Solo|Mute) .+$/, '$1') : name}
      {@render key(cc, one ? short || '·' : name ? String(i + 1) : '·', 'strip')}
    {/each}
  </div>
{/snippet}

<div class="surface">
  <div class="head">
    <div class="meta">
      <div class="pair">
        <PushKnob cc={CC.tempo} label="Tempo" value={store.project.bpm + ' BPM'} position={(store.project.bpm - 20) / 280} color="var(--orange)" caption="BPM" {send} />
        <PushKnob cc={CC.swing} label="Swing" value={Math.round(store.project.swing * 100) + '%'} position={store.project.swing} color="var(--white)" caption="SWING" {send} />
      </div>
      {@render key(CC.tapTempo, 'TAP TEMPO')}
      {@render key(CC.metronome, 'METRONOME')}
      {@render key(CC.delete, 'DELETE')}
      {@render key(CC.undo, 'UNDO')}
    </div>
    <div class="bank">
      <div class="row knobs">
        {#each Array(8) as _, i}
          <PushKnob cc={CC.encoder + i} label={`Encoder ${i + 1} ${frame.encoderLabels[i]}`} value={frame.encoderValues[i]!}
            position={frame.encoderPositions[i]!} color={ENCODER_COLORS[i % 4]!} {send} />
        {/each}
      </div>
      {#if one}
        <pre aria-label="Push 1 display" data-push-lcd>{push1Lines(frame).join('\n')}</pre>
        {@render row(CC.track)}
        {@render row(CC.upper)}
      {:else}
        {@render row(CC.upper)}
        <canvas bind:this={screen} aria-label={frame.lines.join(' ')} data-push-screen width="960" height="160"></canvas>
        {@render row(CC.track)}
      {/if}
    </div>
    <div class="meta">
      <div class="master">
        <PushKnob cc={CC.masterEncoder} label="Master volume" value={master.toFixed(1) + ' dB'} position={(master + 70) / 76} color="var(--green)" {send} />
        <span>{master.toFixed(1)} dB</span>
      </div>
      {@render key(CC.master, 'MASTER')}
      <div class="pair">
        {@render key(CC.mix, one ? 'TRACK' : 'MIX')}
        {@render key(CC.device, 'DEVICE')}
      </div>
      <div class="pair">
        {@render key(CC.clip, 'CLIP')}
        {@render key(CC.browse, 'BROWSE')}
      </div>
      {#if one}
        <div class="pair">{@render key(CC.volume, 'VOL')}{@render key(CC.panSend, 'PAN/SEND')}</div>
      {:else}
        <div class="pair">{@render key(CC.layout, 'LAYOUT')}{@render key(CC.convert, 'CONVERT')}</div>
      {/if}
    </div>
  </div>
  <div class="body">
    <div class="tools">
      {@render key(CC.addDevice, '+ DEVICE')}
      {@render key(CC.addTrack, '+ TRACK')}
      {@render key(CC.duplicate, 'DUPLICATE')}
      {@render key(CC.new, 'NEW')}
      {@render key(CC.double, 'DOUBLE')}
      {@render key(CC.quantize, 'QUANTIZE')}
      {@render key(CC.fixedLength, 'FIXED LEN')}
      {@render key(CC.automate, 'AUTOMATE')}
      {@render key(CC.repeat, 'REPEAT')}
      {@render key(CC.accent, 'ACCENT')}
      <div class="space"></div>
      {@render key(CC.record, '●  REC', 'transport')}
      {@render key(CC.play, '▶  PLAY', 'transport')}
    </div>
    <div class="pads">
      {#each frame.pads as _, i}
        {@render key(128 + padNote(i % 8, Math.floor(i / 8)), frame.padText[i] ?? '')}
      {/each}
    </div>
    <div class="side">
      <div class="scenes">
        {#each Array(8) as _, y}
          {@render key(sceneCC(y), (frame.buttons[CC.session] === 'white' ? '▶ ' : '') + (frame.sceneText[y] || ''), 'scene')}
        {/each}
      </div>
      <div class="tools">
        {@render key(CC.session, 'SESSION')}
        {@render key(CC.note, 'NOTE')}
        {@render key(CC.scale, 'SCALE')}
        <div class="pair">
          {@render key(CC.octaveDown, 'OCT−')}{@render key(CC.octaveUp, 'OCT+')}
        </div>
        <div class="pair">
          {@render key(CC.pageLeft, '‹ PG')}{@render key(CC.pageRight, 'PG ›')}
        </div>
        <div class="arrows">
          {@render key(CC.up, '↑')}{@render key(CC.left, '←')}{@render key(CC.right, '→')}{@render key(CC.down, '↓')}
        </div>
        {@render key(CC.mute, 'MUTE')}
        {@render key(CC.solo, 'SOLO')}
        {@render key(CC.stop, '■ STOP')}
        <div class="space"></div>
        {@render key(CC.select, 'SELECT')}
        {@render key(CC.shift, 'SHIFT')}
      </div>
    </div>
  </div>
  <div class="foot">
    {#if latch !== null}<strong>HELD · {Object.keys(CC).find(k => CC[k as keyof typeof CC] === latch)?.toUpperCase()}</strong>{/if}
    <span>{hint || 'Drag or scroll an encoder · Right-click a modifier to hold it'}</span>
    <div class="pedal">{@render key(CC.sustain, 'SUSTAIN')}</div>
    <label class="vel" title="Shift + touch strip · pad velocity">
      VEL {Math.round(store.velocity * 127)}/127
      <input data-push-strip aria-label="Pad velocity" type="range" min="5" max="100" value={Math.round(store.velocity * 100)}
        oninput={e => strip(e.currentTarget.valueAsNumber)} />
    </label>
  </div>
</div>

<style>
  .surface { padding: 12px 12px 0; background: var(--panel); --gap: 5px; --matrix: clamp(276px, calc(100dvh - 312px), 480px); }
  .head, .body { display: grid; grid-template-columns: 94px 480px 150px; gap: 12px; }
  .head { margin-bottom: 12px; }
  .meta, .bank, .tools { display: flex; flex-direction: column; gap: var(--gap); min-width: 0; }
  .meta .key, .tools .key, .meta .pair, .tools .pair { flex: 1; }
  .meta > :first-child { height: 48px; flex: none; }
  .pair, .master { display: flex; gap: var(--gap); min-height: 0; }
  .pair > :global(button), .master > :global(button) { flex: 1; }
  .master { align-items: center; }
  .master span { margin-right: 10px; font-size: 12px; }
  .row, .pads, .scenes { display: grid; gap: var(--gap); }
  .row, .pads { grid-template-columns: repeat(8, minmax(0, 1fr)); }
  .row { height: 22px; }
  .knobs { height: 39px; }
  canvas, pre { width: 100%; height: 80px; background: var(--ground); }
  pre { margin: 0; color: #ffd993; background: #201905; font: 11px/16px var(--mono); padding: 8px 0; text-align: center; }
  .body { height: var(--matrix); }
  .pads, .scenes { grid-template-rows: repeat(8, minmax(0, 1fr)); }
  .side { display: grid; grid-template-columns: 46px 94px; gap: 10px; }
  .key { padding: 0 2px; min-width: 0; min-height: 0; border: 1px solid var(--line2); border-radius: 3px; font: 600 10px var(--mono); background: var(--card); color: var(--soft); white-space: nowrap; touch-action: none; }
  .key span { display: block; overflow: hidden; text-overflow: ellipsis; }
  .pair .key { font-size: 9px; }
  .key.lit { border-color: var(--led); color: var(--led); }
  .pad, .strip, .scene { background: var(--led); border-color: transparent; color: var(--ground); }
  .pad { position: relative; border-radius: 4px; font-weight: 800; }
  .pad[data-activity]::before { position: absolute; top: 3px; left: 4px; content: '▶'; font-size: 8px; }
  .pad[data-activity="queued"]::before { content: '▸▸'; }
  .pad[data-activity="recording"]::before { content: '●'; }
  .pad.lit, .strip.lit, .scene.lit { color: var(--ground); }
  .pad.dark, .strip.dark, .scene.dark { color: var(--text); }
  .pad[data-led="off"] { background: #1c1c22; border-color: #29292f; }
  .strip { font-size: 10px; text-transform: uppercase; }
  .key:hover { outline: 1px solid var(--soft); outline-offset: 1px; }
  .key.held, .key:active { color: var(--ground); background: var(--white); outline: 2px solid var(--orange); outline-offset: 0; }
  .pad.held { background: var(--led); }
  .pad.held.dark { color: var(--text); }
  .tools .transport { flex: 1.35; font-size: 12px; }
  .space { height: 5px; }
  .arrows { display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(2, 1fr); flex: 2; gap: var(--gap); }
  .arrows .key { font-size: 15px; }
  .arrows .key:first-child { grid-area: 1 / 2; }
  .arrows .key:nth-child(2) { grid-area: 1 / 1 / 3; }
  .arrows .key:nth-child(3) { grid-area: 1 / 3 / 3; }
  .foot { display: flex; align-items: center; gap: 8px; padding: 7px 0; font-size: 10px; color: var(--muted); }
  .foot span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .foot strong { color: var(--orange); }
  .pedal { margin-left: auto; }
  .pedal .key { padding: 2px 8px; }
  .vel { display: flex; align-items: center; gap: 8px; color: var(--soft); white-space: nowrap; }
  .vel input { width: 98px; height: 14px; margin: 0; accent-color: var(--orange); }
  @media (max-height: 700px) {
    .surface { --gap: 3px; padding-top: 6px; }
    .knobs { height: 30px; }
    .meta > :first-child { height: 42px; }
    .head { margin-bottom: 6px; }
    .foot { padding: 3px 0; }
  }
</style>
