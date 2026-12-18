<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { compatible } from '../push/ports.ts';
  import { supportsPushDisplay } from '../push/display.ts';
  import { midiUi, setMidiLearn } from './midi-ui.svelte.ts';
  import PushSurface from './PushSurface.svelte';

  let { store }: { store: Store } = $props();
  const view = $derived(store.pushView);
  let inputId = $state('');
  let outputId = $state('');
  let left = $state(false);
  const input = $derived(view.inputs.find(p => p.id === inputId) ?? view.inputs[0]);
  const outputs = $derived(view.outputs.filter(p => input && compatible(input, p)));
  const output = $derived(outputs.find(p => p.id === outputId) ?? (outputs.length === 1 ? outputs[0] : undefined));
  const active = $derived(view.phase === 'active');
  const name = $derived(view.model === 'push1' ? 'Push 1' : 'Push 2');

  onDestroy(() => store.push.hide());
</script>

<div class="panel" role="dialog" aria-label="Ableton Push" data-push-panel class:left class:active>
  <div class="bar">
    <svg width="15" height="15" viewBox="0 0 15 15" fill="var(--orange)" aria-hidden="true">
      {#each Array(9) as _, i}<rect x={(i % 3) * 5} y={Math.floor(i / 3) * 5} width="4" height="4" />{/each}
    </svg>
    <strong>{view.model ? name : 'Ableton Push'}</strong>
    {#if view.pair}
      <span class="status" class:live={active}>{active ? view.pair.input.port + ' PORT' : view.phase}</span>
      {#if view.firmware}<span class="muted">FW {view.firmware}</span>{/if}
      {#if active && view.model === 'push2'}
        <button data-push-display disabled={view.display !== 'off' || !supportsPushDisplay()} onclick={() => void store.push.enableDisplay()}>
          {view.display === 'on' ? 'USB DISPLAY ON' : view.display === 'opening' ? 'PAIRING…' : supportsPushDisplay() ? 'ENABLE DISPLAY' : 'NO WEBUSB'}
        </button>
      {:else if active}
        <span class="muted">{view.sysex ? 'LCD ON' : 'NO SYSEX'}</span>
      {/if}
    {:else if active}
      <span class="status live">VIRTUAL</span>
      <div class="switch">
        <button aria-label="Virtual Push 1" aria-pressed={view.model === 'push1'} onclick={() => store.push.virtual('push1')}>1</button>
        <button aria-label="Virtual Push 2" aria-pressed={view.model === 'push2'} onclick={() => store.push.virtual('push2')}>2</button>
      </div>
    {/if}
    <span class="spacer"></span>
    {#if active}<button title="Move panel to the other side" aria-label="Move panel" onclick={() => (left = !left)}>{left ? '→' : '←'}</button>{/if}
    <button class="learn" onclick={() => setMidiLearn(true)}>MIDI LEARN</button>
    {#if view.model}
      <button data-push-disconnect onclick={() => store.push.disconnect()}>{view.pair ? 'DISCONNECT' : 'SETUP'}</button>
    {/if}
    <button class="close" aria-label="Close Push" title={view.pair ? 'Hide panel and keep Push connected (Esc)' : 'Close (Esc)'} onclick={() => (midiUi.push = false)}>×</button>
  </div>
  {#if view.message}<p class="alert" role="status">{view.message}</p>{/if}

  {#if view.model && view.frame}
    {#key view.model}
      <PushSurface {store} model={view.model} frame={view.frame} />
    {/key}
  {:else if view.pair}
    <div class="block" role="status">
      <h2>{view.phase === 'waiting' ? 'Waiting for Push' : view.phase === 'failed' ? 'Connection stopped' : 'Connecting…'}</h2>
      <p>{view.pair.input.name} · {view.pair.output.name}</p>
      <p>{view.phase === 'waiting' ? 'Reconnect the same ports to resume, or disconnect to choose another pair.' : 'Release these ports in other music apps before connecting.'}</p>
    </div>
  {:else}
    <div class="block">
      <h2>Connect a Push 1 or 2</h2>
      <p>Close Live and any app using Push. Allow MIDI and SysEx for port switching and the Push 1 display.</p>
      {#if view.phase === 'ready'}
        {#if view.inputs.length}
          <label>INPUT
            <select data-push-input value={input?.id} onchange={e => { inputId = e.currentTarget.value; outputId = ''; }}>
              {#each view.inputs as port (port.id)}<option value={port.id}>{port.name}</option>{/each}
            </select>
          </label>
          <label>OUTPUT
            <select data-push-output value={output?.id ?? ''} disabled={!outputs.length} onchange={e => (outputId = e.currentTarget.value)}>
              {#if outputs.length > 1}<option value="" disabled>Choose a matching output</option>{/if}
              {#each outputs as port (port.id)}<option value={port.id}>{port.name}</option>
              {:else}<option value="">No matching output</option>{/each}
            </select>
          </label>
          <p>Choose the same device and port for both.{input?.port === 'user' && !view.sysex ? ' User requires SysEx unless Push is already in User mode.' : ' Choose Live when available.'}</p>
        {:else}
          <p class="notice" role="status">No Push inputs found. Plug in a Push or try the virtual pads below.</p>
        {/if}
      {/if}
      <div class="actions">
        {#if input && view.phase === 'ready'}
          <button class="primary" data-push-connect disabled={!output} onclick={() => input && output && store.push.connect(input.id, output.id)}>CONNECT</button>
        {/if}
        <button class:primary={view.phase !== 'ready'} data-push-scan disabled={view.phase === 'scanning'} onclick={() => void store.push.scan()}>
          {view.phase === 'scanning' ? 'FINDING…' : view.phase === 'ready' ? 'SCAN AGAIN' : 'FIND PUSH'}
        </button>
      </div>
    </div>
    <div class="block">
      <h2>Play without hardware</h2>
      <p>Launch clips, play notes and turn encoders in the open song. The virtual pads use your keyboard velocity.</p>
      <div class="actions">
        <button data-push-virtual="push1" onclick={() => store.push.virtual('push1')}>VIRTUAL PUSH 1</button>
        <button data-push-virtual="push2" onclick={() => store.push.virtual('push2')}>VIRTUAL PUSH 2</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .panel { position: fixed; z-index: 60; top: 40px; right: 12px; width: 486px; max-height: calc(100dvh - 48px); overflow: auto; border: 1px solid var(--line2); background: var(--panel); font: 11px var(--mono); }
  .panel.active { width: 774px; }
  .panel.left { right: auto; left: 12px; }
  .bar, .actions, .switch { display: flex; align-items: center; gap: 8px; }
  .bar { height: 40px; padding: 0 12px; border-bottom: 1px solid var(--line2); background: var(--card); }
  .switch { gap: 0; }
  .spacer { flex: 1; }
  strong, h2 { font: 700 16px var(--sans); }
  strong { letter-spacing: -0.02em; }
  h2 { margin: 0; }
  .status { color: var(--yellow); text-transform: uppercase; font-size: 10px; letter-spacing: .08em; }
  .status.live { color: var(--green); }
  .status:before { content: '● '; }
  .muted, .learn { color: var(--muted); }
  button { height: 24px; border: 1px solid var(--line2); padding: 0 8px; background: var(--panel); letter-spacing: .04em; }
  button:hover:enabled { color: var(--white); border-color: var(--soft); }
  button[aria-pressed="true"], .actions button:hover:enabled { background: var(--text); color: var(--ground); }
  button:disabled { color: var(--muted); cursor: default; }
  .close { font-size: 17px; padding: 0 6px; border: none; background: none; }
  .block { padding: 18px 20px; }
  .block + .block { border-top: 1px solid var(--line2); }
  p { font: 14px/1.4 var(--sans); color: var(--soft); margin: 6px 0 12px; }
  .alert { margin: 0; border-bottom: 1px solid var(--line); padding: 8px 14px; color: var(--yellow); overflow-wrap: anywhere; }
  .notice { color: var(--orange); }
  .actions button { height: 30px; font-weight: 600; padding: 0 12px; font-size: 12px; background: var(--card); }
  .actions .primary { background: var(--orange); color: var(--ground); border-color: var(--orange); }
  .actions .primary:disabled { opacity: 0.6; }
  label { display: grid; grid-template-columns: 70px minmax(0, 1fr); align-items: center; margin: 8px 0; color: var(--muted); letter-spacing: .10em; }
  select { background: var(--card); border: 1px solid var(--line2); font: 12px var(--mono); padding: 6px; color: var(--text); }
</style>
