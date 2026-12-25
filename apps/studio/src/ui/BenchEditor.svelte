<script lang="ts">
  import { onDestroy } from 'svelte';
  import { FLOW_INSTRUMENT } from '../agent/flow-instrument.ts';
  import { authorModule, copyRefusal, draftSource, editableSource, instancePin, type Target } from '../agent/module-authoring.ts';
  import { WORKBENCH_TOOLS } from '../agent/tools-workbench.ts';
  import { auditionModule } from '../bench/audition.ts';
  import { downloadBlob } from '../persist.ts';
  import type { Store } from '../state.svelte.ts';
  import { previewPcm } from './audio-ui.ts';

  interface Props {
    store: Store;
    kind: string | null;
    target: Record<string, unknown>;
    fresh: boolean;
    dirty: boolean;
    busy: string;
    ondone: () => void;
  }
  interface Source {
    key: string;
    code: string;
    format: 'flow' | 'javascript';
    local: boolean;
    original?: Target;
  }
  let { store, kind, target, fresh, dirty = $bindable(), busy = $bindable(), ondone }: Props = $props();
  let source = $state.raw<Source>();
  let code = $state('');
  let error = $state('');
  let porting = $state(false);
  let saved = $state('');
  let disposed = false;
  onDestroy(() => { disposed = true; });

  const ref = $derived(store.selectedDevice);
  const key = $derived(fresh ? 'new' : JSON.stringify([kind, ref?.id, ref?.pin, ref && copyRefusal(ref)]));
  const stale = $derived(source && source.key !== key);
  const format = $derived(porting ? 'flow' : source?.format);
  const signedScript = $derived(!source?.local && format === 'javascript');
  const disabled = $derived(!!busy || !code.trim() || !!stale);

  async function read(key: string): Promise<Source> {
    if (fresh) return { key, code: FLOW_INSTRUMENT, format: 'flow', local: true };
    const src = kind && await store.moduleBytes(kind, ref ? instancePin(store, ref) : undefined);
    if (!kind || !src) throw new Error('Select a module with editable source.');
    const original = { kind, src };
    return { key, original, ...await editableSource(original) };
  }

  function revert() {
    dirty = false;
    porting = false;
    saved = '';
    code = source!.code;
    error = '';
  }

  $effect(() => {
    if (dirty || busy || source?.key === key) return;
    let active = true;
    source = undefined;
    error = '';
    void read(key).then(value => {
      if (!active) return;
      source = value;
      revert();
    }, e => { if (active) error = e.message; });
    return () => { active = false; };
  });

  async function run(label: string, action: () => Promise<void>) {
    busy = label;
    error = '';
    try { await action(); }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = ''; }
  }

  function draft() {
    return authorModule(source?.original?.src.title ?? 'DRAFT', code, format);
  }

  async function hear(compare: boolean) {
    const original = source?.original;
    const src = await draftSource(draft());
    const pcm = await auditionModule(
      () => store.studio.benchDriver(src),
      compare && original ? () => store.studio.benchDriver(original.src) : undefined,
    );
    if (!disposed && !stale) await previewPcm(pcm);
  }

  async function download() {
    const { html } = draft();
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), 'module.flow.html');
  }

  async function install() {
    const { html, options } = draft();
    const track = store.track;
    const result = await store.transact(writer => writer.loadBytes(html, { ...options, track }), { actor: 'you', atomic: true });
    if (!result.ok) throw new Error(result.reason);
    dirty = false;
    ondone();
  }

  async function change(action: 'apply' | 'fork' | 'adopt') {
    const tool = WORKBENCH_TOOLS.find(t => t.name === 'patch_module')!;
    const edits = action === 'fork' ? { fork: true } : { note: 'edited by hand in BENCH' };
    const input = action === 'adopt' ? { ...target, adopt_fork: saved } : { ...target, format, code, ...edits };
    const r = await store.transact(writer => tool.run(writer, input), { actor: 'you', atomic: true }) as { ok: boolean; reason?: string; module: string };
    if (!r.ok) throw new Error(r.reason);
    dirty = false;
    if (action === 'fork' && format === 'flow' && ref) saved = r.module;
    else ondone();
  }
</script>

{#if error}<p class="err" role="alert">{error}</p>{/if}
{#if source}
  <p class="note">
    {#if stale}The selection changed. Return to this module or revert the draft.
    {:else if fresh}Paste one FLOW HTML document or edit this example. Adding an instrument replaces the one on track {store.track + 1}.
    {:else if saved}Fork saved locally. A/B plays the original, then the fork. Switching keeps the slot and its controls.
    {:else if porting}Paste a complete FLOW rewrite with matching controls. The original stays in the song.
    {:else if !source.local}Signed source. Changes require a separate FLOW fork.
    {:else}{format === 'flow' ? 'FLOW HTML' : 'JavaScript'} · APPLY updates every copy in this song. ⌘Z undoes it.
    {/if}
  </p>
  <textarea class="src" spellcheck="false" aria-label="Module source" readonly={!!busy || signedScript || !!saved}
    bind:value={code} oninput={() => (dirty = true)} data-bench-code></textarea>
  <div class="acts">
    {#if fresh}
      <button disabled={disabled} onclick={() => run('Checking', install)} data-bench-install>ADD TO TRACK {store.track + 1}</button>
    {:else if saved}
      <button disabled={disabled} onclick={() => run('Comparing', () => change('adopt'))} data-bench-adopt>SWITCH THIS SLOT</button>
    {:else}
      {#if source.local && !porting}
        <button disabled={!dirty || disabled} onclick={() => run('Applying', () => change('apply'))} data-bench-apply>APPLY</button>
      {/if}
      {#if !signedScript}
        <button disabled={disabled || (format === 'flow' && !dirty)} onclick={() => run('Forking', () => change('fork'))} data-bench-fork>FORK</button>
      {/if}
      {#if format === 'javascript'}
        <button disabled={disabled || dirty} onclick={() => { porting = true; code = ''; }} data-bench-port>FORK AS FLOW</button>
      {/if}
    {/if}
    {#if format === 'flow'}
      <button disabled={disabled} onclick={() => run('Rendering', () => hear(false))} data-bench-audition>AUDITION</button>
      {#if !fresh}<button disabled={disabled} onclick={() => run('Comparing', () => hear(true))} data-bench-ab>A/B</button>{/if}
      <button disabled={disabled} onclick={() => run('Saving', download)} data-bench-download>SAVE HTML</button>
    {/if}
    {#if dirty || porting || saved}<button disabled={!!busy} onclick={revert}>REVERT</button>{/if}
    {#if busy}<span role="status">{busy}…</span>{/if}
  </div>
{/if}

<style>
  .note, .err { color: var(--muted); line-height: 1.5; margin: 0 0 8px; }
  .err { color: var(--orange); overflow-wrap: anywhere; }
  .src { flex: 1; min-height: 180px; width: 100%; box-sizing: border-box; background: var(--cell); color: var(--text); border: 1px solid var(--line2); border-radius: 4px; font: 11px/1.5 var(--mono); padding: 8px; resize: none; tab-size: 2; margin-bottom: 8px; }
  .acts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; color: var(--muted); }
  button { font: 600 10px var(--mono); background: var(--card); color: var(--soft); border: 1px solid var(--line2); border-radius: 3px; padding: 4px 9px; cursor: pointer; letter-spacing: 0.06em; }
  button:first-child { background: var(--blue); color: #0A0A0C; border-color: var(--blue); }
  button:disabled { opacity: 0.4; cursor: default; }
</style>
