<script lang="ts">
  import type { DeviceRef } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import Encoder from './Encoder.svelte';
  import { ENCODER_COLORS, ENCODER_KEYS } from './keys.ts';

  let { store }: { store: Store } = $props();
  const t = $derived(store.selectedTrack);
  const chain = $derived<(DeviceRef | null)[]>([t.instrument, ...t.effects]);
  const STATUS: Record<string, string> = { loading: '#3D7BFF', streaming: '#1FD18A', starved: '#FFD21F', stopped: '#FF3DA8' };
</script>

<section class="chain" aria-label="Device chain">
  <div class="side">
    <div class="label">CHAIN</div>
    <div class="tname" style:color={t.color}>{t.name}</div>
    <div class="label hint">Q W E R + ↑↓<br />TAB page · 2 device view</div>
  </div>
  {#each chain as ref, slot (ref?.id ?? `empty-${slot}`)}
    {#if ref}
      {@const info = store.info(ref)}
      {@const hello = info?.hello}
      {@const selected = store.deviceSlot === slot}
      {@const page = selected ? store.page : 0}
      <div class="card" class:sel={selected} class:first={slot === 0} style:--c={slot === 0 ? t.color : '#26262E'}
        role="button" tabindex="0" onclick={() => { if (store.deviceSlot !== slot) { store.deviceSlot = slot; store.page = 0; } }}
        onkeydown={(e) => { if (e.key === 'Enter') { store.deviceSlot = slot; store.page = 0; } }}>
        <div class="top">
          <span class="dot" style:background={STATUS[info?.status ?? 'loading']} title={info?.error ?? info?.status ?? 'loading'}></span>
          <span class="dname">{hello?.name ?? ref.kind}</span>
          <span class="role mono">{slot === 0 ? 'INSTRUMENT' : 'EFFECT'}</span>
          {#if hello}<span class="page mono">{hello.pages[page]?.name ?? ''} {page + 1}/{hello.pages.length}</span>{/if}
          <button class="x" aria-label={`Remove ${ref.kind}`} onclick={(e) => { e.stopPropagation(); store.removeDevice(store.track, slot); }}>×</button>
        </div>
        {#if info?.status === 'stopped'}
          <div class="stopped">
            <span>Stopped: {info.error}. The track is muted; the song continues.</span>
            <button onclick={(e) => { e.stopPropagation(); void store.studio.reload(ref.id); }}>RELOAD</button>
          </div>
        {:else if hello}
          <div class="encs">
            {#each hello.pages[page]?.params ?? [] as pid, k (pid)}
              {@const spec = hello.params.find((p) => p.id === pid)}
              {#if spec}
                <Encoder {spec} value={store.paramValue(ref, spec)} color={ENCODER_COLORS[k]!} keyName={selected ? ENCODER_KEYS[k]!.toUpperCase() : ''}
                  onchange={(v) => store.setParam(ref.id, spec.id, v)} />
              {/if}
            {/each}
          </div>
        {:else}
          <div class="loading mono">handshaking…</div>
        {/if}
      </div>
    {/if}
  {/each}
  {#if !t.instrument}
    <div class="empty">Pick an instrument from DEVICES to play this track.</div>
  {/if}
</section>

<style>
  .chain { height: 196px; flex-shrink: 0; border-top: 1px solid var(--line); background: var(--panel); display: flex; gap: 10px; padding: 12px; align-items: stretch; }
  .side { width: 110px; flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; }
  .tname { font-weight: 700; font-size: 22px; }
  .hint { margin-top: auto; line-height: 1.6; }
  .card { flex: 1; min-width: 0; max-width: 520px; display: flex; flex-direction: column; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 14px; background: var(--card); border: 1.5px solid #26262E; cursor: pointer; }
  .card.first { flex: 1.3; border-color: var(--c); }
  .card.sel { box-shadow: 0 0 0 2px var(--text) inset; }
  .top { display: flex; align-items: center; gap: 8px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .dname { font-weight: 700; font-size: 15px; }
  .role, .page { font-size: 10px; color: var(--muted); }
  .page { margin-left: auto; }
  .x { border: 0; background: none; color: var(--muted); font-size: 18px; line-height: 1; padding: 0 2px; }
  .encs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
  .stopped { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--pink); }
  .stopped button { align-self: flex-start; border: 0; border-radius: 6px; padding: 5px 10px; background: var(--pink); color: var(--ground); font-family: var(--mono); font-weight: 800; font-size: 11px; }
  .loading { color: var(--blue); font-size: 12px; }
  .empty { align-self: center; color: var(--muted); font-size: 14px; }
</style>
