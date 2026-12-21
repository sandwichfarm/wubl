<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { CC, P3, padNote, push1Lines, sceneCC, type PushFrame, type PushModel } from '../push/protocol.ts';
  import { pushColors } from '../push/display.ts';
  import { ENCODER_COLORS } from './keys.ts';
  import PushKnob from './PushKnob.svelte';
  import PushScene from './PushScene.svelte';
  import { liveControl } from './live-control.ts';
  import { midiUi } from './midi-ui.svelte.ts';
  import { PushInput, modifiers, padIndex, liveKey } from './push-input.svelte.ts';

  let { store, model, frame }: { store: Store; model: PushModel; frame: PushFrame } = $props();
  const one = $derived(model === 'push1');
  const three = $derived(model === 'push3');
  const master = $derived(store.project.masterVolume ?? 0);
  const trackVolume = $derived(frame.buttons[P3.volumePress] === 'white');
  const volume = $derived(trackVolume ? store.selectedTrack.volume : master);
  const swing = $derived(frame.buttons[P3.tempoPress] === 'white');
  const tempo = $derived(swing ? Math.round(store.project.swing * 100) + '%' : store.project.bpm + ' BPM');
  let screen: HTMLCanvasElement | undefined = $state();
  $effect(() => {
    if (screen && !one) screen.getContext('2d')?.drawImage(store.push.screen.render(frame), 0, 0);
  });

  // svelte-ignore state_referenced_locally (PushPanel remounts the surface for each model)
  const input = new PushInput(store, model === 'push3');
  const { send } = input;
  const origins = new Map<number, { x: number; y: number; width: number; height: number }>();
  let hint = $state('');
  // Pointer capture lets a finger leave its pad before lifting.
  function press(e: PointerEvent, id: number) {
    if (!input.press(e, id)) return;
    const key = e.currentTarget as Element;
    key.setPointerCapture(e.pointerId);
    const { width, height } = key.getBoundingClientRect();
    origins.set(id, { x: e.clientX, y: e.clientY, width, height });
  }
  function move(e: PointerEvent, id: number) {
    const origin = origins.get(id);
    if (origin) input.express(e, id, (e.clientX - origin.x) / origin.width, (origin.y - e.clientY) / origin.height);
  }
  function keyboard(e: KeyboardEvent, id: number) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat || input.pressed(id)) return;
    if (e.type === 'keydown') input.down(id, e.shiftKey, Math.round(store.velocity * 127));
    else input.up(id);
  }
  const release = () => input.release();
  onDestroy(release);
  // Going between flat and 3D drops whatever pointers either one holds.
  $effect(() => {
    void midiUi.push3d;
    return release;
  });
  // Building the 3D scene can cost the audio a few deadlines, so once opened it stays, asleep, behind the flat view.
  let built = $state(false);
  $effect.pre(() => { if (midiUi.push3d) built = true; });
</script>

<svelte:window onblur={release} />

{#snippet key(id: number, text: string, kind = '')}
  {@const pad = id >= 128}
  {@const note = id - 128}
  {@const i = pad ? padIndex(note) : 0}
  {@const color = (pad ? frame.pads[i] : frame.buttons[id]) ?? 'off'}
  {@const label = (pad ? frame.padLabels[i] : frame.buttonLabels[id]) || text}
  {@const finger = frame.fingers?.[note]}
  {@const control = liveControl(store, label + (modifiers.includes(id) ? ' · right-click to hold' : ''), liveKey(frame, id))}
  <button class="key {kind}" class:pad class:held={input.held[id]} class:dark={color === 'off' || color === 'dim'}
    class:selected={three && pad && frame.selectedPad === i}
    class:lit={color !== 'off' && color !== 'dim'} style:--led={pushColors[color]}
    data-pad={pad ? note : undefined} data-cc={!pad ? id : undefined} data-led={color} data-activity={pad ? frame.padStates[i] : undefined}
    aria-label={label || `Control ${id}`} {...control} data-live-editable={pad || kind === 'scene' ? '' : undefined}
    onpointerenter={() => (hint = control.title || label)} onpointerleave={() => (hint = '')}
    onpointerdown={e => press(e, id)} onpointermove={e => move(e, id)} onpointerup={e => input.lift(e, id)} onpointercancel={e => input.lift(e, id)} onlostpointercapture={e => input.lift(e, id)}
    oncontextmenu={e => { e.preventDefault(); e.stopPropagation(); input.right(id); }}
    onkeydown={e => keyboard(e, id)} onkeyup={e => keyboard(e, id)} onblur={() => { if (!input.pressed(id)) input.up(id); }}
    onclick={e => { if (e.detail === 0) { input.down(id, false, Math.round(store.velocity * 127)); input.up(id); } }}>
    <span class:playing={!!finger}>{text}</span>
    {#if finger}
      <i class="finger" style:left={50 + Math.max(-1, Math.min(1, finger.bend)) * 35 + '%'}
        style:top={50 - finger.slide * 35 + '%'} style:--force={finger.pressure}></i>
    {/if}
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

{#snippet navigation()}
  <div class="pair">
    {@render key(CC.octaveDown, 'OCT−')}{@render key(CC.octaveUp, 'OCT+')}
  </div>
  <div class="pair">
    {@render key(CC.pageLeft, '‹ PG')}{@render key(CC.pageRight, 'PG ›')}
  </div>
{/snippet}

<div class="surface">
  {#if built}
    <PushScene {store} {model} {frame} {input} {trackVolume} {swing} awake={midiUi.push3d} onhint={text => (hint = text)} />
  {/if}
  {#if !midiUi.push3d}
  <div class="head">
    <div class="meta">
      {#if three}
        <div class="pair">
          <PushKnob cc={CC.masterEncoder} pressCC={P3.volumePress} label={trackVolume ? 'Track volume' : 'Main volume'}
            value={volume.toFixed(1) + ' dB'} position={(volume + 70) / 76} color="var(--green)" action={trackVolume ? 'adjust main volume' : 'adjust track volume'}
            caption={(trackVolume ? 'TRACK ' : 'MAIN ') + volume.toFixed(1) + ' dB'} {send} />
        </div>
        <div class="pair">{@render key(P3.sets, 'SETS')}{@render key(CC.setup, 'SETUP')}</div>
        <div class="pair">{@render key(P3.learn, 'LEARN')}{@render key(P3.save, 'SAVE')}</div>
        <div class="pair">{@render key(CC.undo, 'UNDO')}{@render key(CC.user, 'USER')}</div>
        <div class="pair">{@render key(P3.lock, 'LOCK')}{@render key(CC.stop, '■ STOP')}</div>
        <div class="pair">{@render key(CC.mute, 'MUTE')}{@render key(CC.solo, 'SOLO')}</div>
      {:else}
        <div class="pair">
          <PushKnob cc={CC.tempo} label="Tempo" value={store.project.bpm + ' BPM'} position={(store.project.bpm - 20) / 280} color="var(--orange)" caption="BPM" {send} />
          <PushKnob cc={CC.swing} label="Swing" value={Math.round(store.project.swing * 100) + '%'} position={store.project.swing} color="var(--white)" caption="SWING" {send} />
        </div>
        {@render key(CC.tapTempo, 'TAP TEMPO')}
        {@render key(CC.metronome, 'METRONOME')}
        {@render key(CC.delete, 'DELETE')}
        {@render key(CC.undo, 'UNDO')}
      {/if}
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
      {#if three}
        {@const held = store.liveRender && liveKey(frame, P3.jogPress)}
        <div class="jog">
          {@render key(P3.jogLeft, '‹')}
          <PushKnob cc={P3.jog} pressCC={P3.jogPress} pressHeld={held} label="Jog wheel" value={frame.jog?.label ?? ''}
            position={frame.jog?.position ?? 0} color="var(--orange)" action={frame.buttonLabels[P3.jogPress]?.toLowerCase()} {send} />
          {@render key(P3.jogRight, '›')}
          <span>{frame.jog?.browsing ? 'LOAD' : held ? '' : '▶'} {frame.jog?.label}</span>
        </div>
        <div class="pair">{@render key(CC.device, 'DEVICE')}{@render key(CC.mix, 'MIX')}</div>
        <div class="pair">{@render key(CC.clip, 'CLIP')}{@render key(P3.sessionScreen, 'SCENE')}</div>
        <div class="pair">{@render key(P3.add, '+ ADD')}{@render key(P3.swap, 'SWAP')}</div>
        {@render key(CC.master, 'MAIN')}
      {:else}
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
      {/if}
    </div>
  </div>
  <div class="body">
    <div class="tools">
      {#if three}
        <div class="tempo">
          <PushKnob cc={CC.tempo} pressCC={P3.tempoPress} label={swing ? 'Swing' : 'Tempo'} value={tempo}
            position={swing ? store.project.swing : (store.project.bpm - 20) / 280} color="var(--orange)" caption={swing ? 'SWING ' + tempo : tempo}
            action={swing ? 'adjust tempo' : 'adjust swing'} {send} />
        </div>
        {@render key(CC.tapTempo, 'TAP TEMPO')}
        {@render key(CC.metronome, 'METRONOME')}
        <div class="space"></div>
        {@render key(CC.quantize, 'QUANTIZE')}
        {@render key(CC.fixedLength, 'FIXED LEN')}
        {@render key(CC.automate, 'AUTOMATE')}
        {@render key(P3.new, 'NEW')}
        {@render key(P3.capture, 'CAPTURE')}
      {:else}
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
      {/if}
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
        {#if three}
          <div class="arrows dpad">
            {@render key(CC.up, '↑')}{@render key(CC.left, '←')}{@render key(CC.right, '→')}
            {@render key(P3.center, '●')}{@render key(CC.down, '↓')}
          </div>
          {@render key(CC.session, 'SESSION')}
          {@render key(CC.note, 'NOTE')}
          <div class="pair">{@render key(CC.scale, 'SCALE')}{@render key(CC.layout, 'LAYOUT')}</div>
          <div class="pair">{@render key(CC.repeat, 'REPEAT')}{@render key(CC.accent, 'ACCENT')}</div>
          <div class="pair">{@render key(CC.double, 'DOUBLE')}{@render key(CC.duplicate, 'DUP')}</div>
          <div class="pair">{@render key(CC.convert, 'CONVERT')}{@render key(CC.delete, 'DELETE')}</div>
          {@render navigation()}
        {:else}
          {@render key(CC.session, 'SESSION')}
          {@render key(CC.note, 'NOTE')}
          {@render key(CC.scale, 'SCALE')}
          {@render navigation()}
          <div class="arrows">
            {@render key(CC.up, '↑')}{@render key(CC.left, '←')}{@render key(CC.right, '→')}{@render key(CC.down, '↓')}
          </div>
          {@render key(CC.mute, 'MUTE')}
          {@render key(CC.solo, 'SOLO')}
          {@render key(CC.stop, '■ STOP')}
        {/if}
        <div class="space"></div>
        {@render key(CC.select, 'SELECT')}
        {@render key(CC.shift, 'SHIFT')}
      </div>
    </div>
  </div>
  {/if}
  <div class="foot">
    {#if input.latch !== null}<strong>HELD · {input.latch === P3.new ? 'NEW' : Object.keys(CC).find(k => CC[k as keyof typeof CC] === input.latch)?.toUpperCase()}</strong>{/if}
    {#if frame.fingers}
      <strong>MPE ×{Object.keys(frame.fingers).length}</strong>
      <span class="axes">{frame.gesture}</span>
    {:else if midiUi.push3d}
      <span>{hint || 'Drag the body to turn it · Scroll to zoom · Double-click to reset'}</span>
    {:else if three}
      <span>{hint || (frame.buttons[CC.note] === 'white' ? 'MPE · Drag ↔ for pitch and ↕ for tone on Poly' : store.liveRender ? 'Turn the wheel to select a scene' : 'Turn the wheel to select a scene · Press to launch')}</span>
    {:else}
      <span>{hint || 'Drag or scroll an encoder · Right-click a modifier to hold it'}</span>
    {/if}
    <div class="pedal">{@render key(CC.sustain, 'SUSTAIN')}</div>
    <label class="vel" title="Shift + touch strip · pad velocity">
      VEL {Math.round(store.velocity * 127)}/127
      <input data-push-strip aria-label="Pad velocity" type="range" min="5" max="100" value={Math.round(store.velocity * 100)}
        oninput={e => input.strip(e.currentTarget.valueAsNumber)} />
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
  .meta > .jog:first-child { height: 66px; }
  .jog { display: grid; grid-template-columns: 35px 1fr 35px; grid-template-rows: 50px 16px; align-items: center; text-align: center; }
  .jog .key { height: 30px; font-size: 18px; }
  .jog span { grid-column: 1 / -1; font: 10px var(--mono); color: var(--orange); letter-spacing: .07em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tempo { display: flex; justify-content: center; height: 52px; }
  .tempo :global(button) { width: 100%; }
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
  .pad.selected { box-shadow: inset 0 0 0 2px var(--ground), inset 0 0 0 4px var(--white); }
  .pad .playing { position: absolute; top: 3px; left: 4px; font-size: 9px; }
  .finger { position: absolute; pointer-events: none; width: 10px; height: 10px; background: var(--ground); border-radius: 50%; transform: translate(-50%, -50%); border: 2px solid white; box-shadow: 0 0 0 calc(1px + 7px * var(--force)) #0005; }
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
  .dpad { grid-template-rows: repeat(3, 1fr); flex: 2.6; }
  .dpad .key:nth-child(2), .dpad .key:nth-child(3) { grid-row: 2; }
  .dpad .key:nth-child(4) { grid-area: 2 / 2; }
  .dpad .key:last-child { grid-area: 3 / 2; }
  .foot { display: flex; align-items: center; gap: 8px; padding: 7px 0; font-size: 10px; color: var(--muted); }
  .foot span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .foot strong { color: var(--orange); }
  .foot .axes { color: var(--text); white-space: pre; }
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
