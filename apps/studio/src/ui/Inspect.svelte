<script lang="ts">
  import { liveControl } from './live-control.ts';
  import { meterBar, meterBeat, LIVE, PPQ, regionEnd, TICKS_PER_BAR, TRACK_COLORS } from '@wubl/engine';
  import { say, type Store } from '../state.svelte.ts';

  let { store }: { store: Store } = $props();
  const t = $derived(store.selectedTrack);
  const clip = $derived(store.selectedClip);
  const ref = $derived(store.selectedDevice);
  const info = $derived(store.info(ref));
  const hello = $derived(info?.hello ?? null);
  const hash = $derived(info ? store.studio.devices.get(info.instanceId)?.handle.hash ?? '' : '');
  const EDITORS = [['', 'AUTO'], ['roll', 'ROLL'], ['steps', 'STEPS'], ['tracker', 'TRACKER']] as const;
  const declaration = $derived(hello ? JSON.stringify({ ...hello, type: undefined }, null, 2) : '');
  const tv = $derived(store.tracks[store.track]);
  const region = $derived(store.region?.track === store.track ? store.selectedRegion : null);
  /** Sidechain picker: only for an instrument that declared one (protocol 0.3). */
  const takesSidechain = $derived(!!hello?.sidechain && store.deviceSlot === 0);
  const scNow = $derived(takesSidechain ? store.sidechainOf(store.track) : null);
  const scOk = $derived(takesSidechain ? store.sidechainChoices(store.track) : []);
  /** The stored choice names something, but it resolves to none (a removed track, or a loop). */
  const scIgnored = $derived(takesSidechain && !!ref?.sidechain && !scNow);
  const audio = $derived(clip?.audio ?? null);
  const stretch = $derived(store.stretchStatus(clip));
  const srcSeconds = $derived(audio ? (store.samples.find((x) => x.id === audio.sample)?.seconds ?? store.audioWork.info(audio.sample)?.seconds ?? audio.frames / 48000) : 0);
  const shortId = (id: string) => `${id.slice(0, 11)}…${id.slice(-3)}`;
  const setBpm = (b: number) => store.setAudio(store.track, store.scene, { bpm: Math.round(Math.min(999, Math.max(20, b)) * 10) / 10 });
  const fmtLen = (from: number, t: number) => Number((store.meter.bar(from + t) - store.meter.bar(from)).toFixed(2));
  function nudge(field: 'start' | 'length' | 'offset', dir: number, e: MouseEvent) {
    const r = region;
    if (!r) return;
    const at = field === 'length' ? regionEnd(r) : r.startTick;
    const d = e.shiftKey && field !== 'offset' ? store.meter.tick(store.meter.bar(at) + dir) - at : dir * (field === 'offset' ? PPQ : meterBeat(store.meter.meter(at)));
    const L = clip?.lengthTicks ?? TICKS_PER_BAR;
    store.updateRegion(store.track, r.id, (x) =>
      field === 'start' ? { ...x, startTick: Math.max(0, x.startTick + d) }
      : field === 'length' ? { ...x, lengthTicks: Math.max(PPQ, x.lengthTicks + d) }
      : { ...x, offsetTicks: (((x.offsetTicks + d) % L) + L) % L }, `region:${field}:${r.id}`);
  }
</script>

<div class="in">
  <details open>
    <summary>TRACK · {t.name}</summary>
    <div class="sec">
      <label class="kv"><span>NAME</span><input value={t.name} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} onchange={(e) => store.renameTrack(store.track, (e.currentTarget as HTMLInputElement).value)} /></label>
      <div class="kv"><span>COLOUR</span>
        <span class="sw">{#each TRACK_COLORS as c (c)}<button aria-label={`Colour ${c}`} class:on={t.color === c} style:background={c} onclick={() => store.setTrackColor(store.track, c)}></button>{/each}</span>
      </div>
      <div class="kv"><span>VOLUME</span><b>{t.volume <= -70 ? '-inf' : `${t.volume.toFixed(1)} dB`}</b></div>
      <div class="kv"><span>PAN</span><b>{Math.abs(t.pan) < 0.01 ? 'C' : `${t.pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(t.pan) * 50)}`}</b></div>
      <div class="kv"><span>EDITOR</span>
        <span class="seg">
          {#each EDITORS as [v, label] (v)}
            <button class:on={(t.editor ?? '') === v} onclick={() => store.setTrackEditor(store.track, (v || undefined) as 'roll' | 'steps' | 'tracker' | undefined)}>{label}</button>
          {/each}
        </span>
      </div>
      <div class="kv"><span>PLAYS FROM</span>
        <span class="seg">
          <button class:on={tv?.source !== 'session'} {...liveControl(store, 'Its timeline lane')} onclick={() => tv?.source === 'session' && store.backToTimeline(store.track)}>TL</button>
          <button class:on={tv?.source === 'session'} {...liveControl(store, 'GROOVE: launch a clip to take it off the timeline')} onclick={() => tv?.source !== 'session' && store.launch(store.track, store.scene)}>GROOVE</button>
        </span>
      </div>
      <label class="kv chk"><span>LOCK EDITOR</span><input type="checkbox" checked={!!t.editorLocked} disabled={!t.editor} onchange={(e) => store.setTrackEditor(store.track, t.editor, (e.currentTarget as HTMLInputElement).checked)} /></label>
    </div>
  </details>

  <details open>
    <summary>CLIP · {clip ? clip.name : `slot ${store.scene + 1} empty`}</summary>
    <div class="sec">
      {#if clip}
        <label class="kv"><span>NAME</span><input value={clip.name} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} onchange={(e) => store.renameClip((e.currentTarget as HTMLInputElement).value)} /></label>
        <div class="kv"><span>LENGTH</span><span class="seg">{#each [1, 2, 4, 8] as b (b)}<button class:on={clip.lengthTicks === b * (clip.meter ? meterBar(clip.meter) : TICKS_PER_BAR)} onclick={() => store.setClipBars(b)}>{b}</button>{/each}</span></div>
        <div class="kv"><span>NOTES</span><b>{clip.notes.length}</b></div>
        <div class="kv"><span>SWING</span><b>PROJECT {Math.round(store.project.swing * 100)}%</b></div>
        <div class="kv"><span>TRANSPOSE</span><span class="seg"><button onclick={() => store.transpose(-12)}>-12</button><button onclick={() => store.transpose(-1)}>-1</button><button onclick={() => store.transpose(1)}>+1</button><button onclick={() => store.transpose(12)}>+12</button></span></div>
        <div class="kv"><span>CLIPBOARD</span><span class="seg"><button onclick={() => store.copyClip()}>COPY</button><button onclick={() => store.cutClip()}>CUT</button><button disabled={!store.clipboard} onclick={() => store.pasteClip()}>PASTE</button></span></div>
      {:else}
        {#if !store.project.tracks[store.track]?.group}<button class="wide" onclick={() => store.createClip()}>NEW 1-BAR CLIP</button>{/if}
        {#if store.clipboard}<button class="wide" onclick={() => store.pasteClip()}>PASTE {store.clipboard.name}</button>{/if}
      {/if}
    </div>
  </details>

  {#if audio && clip}
    <details open data-inspect-audio>
      <summary>AUDIO</summary>
      <div class="sec">
        <div class="kv"><span>SAMPLE</span><b title={audio.sample} data-sample-id={audio.sample}>{shortId(audio.sample)} · {srcSeconds.toFixed(1)} s</b></div>
        <div class="kv"><span>START · LENGTH</span><b>{(audio.start / 48000).toFixed(3)} s · {Math.round(clip.lengthTicks / TICKS_PER_BAR)} BAR{clip.lengthTicks > TICKS_PER_BAR ? 'S' : ''}</b></div>
        <div class="kv"><span>GAIN</span><b>{audio.gain > 0 ? '+' : ''}{audio.gain.toFixed(1)} dB</b></div>
        {#if audio.slices}<div class="kv"><span>SLICES</span><b>{audio.slices.length} · NOTES 36–{35 + audio.slices.length}</b></div>{/if}
        <div class="kv"><span>WARP</span><span class="seg" data-inspect-warp>
          <button class:on={!audio.warp} onclick={() => audio.warp && store.setAudio(store.track, store.scene, { warp: false })}>OFF</button>
          <button class:on={!!audio.warp} onclick={() => !audio.warp && void store.stretchClip(store.track, store.scene)}>BEATS</button>
        </span></div>
        <div class="kv"><span>SOURCE BPM</span><span class="seg">
          <b class="rv" data-inspect-bpm>{audio.bpm.toFixed(1)}</b>
          <button title="Double the source tempo" onclick={() => setBpm(audio.bpm * 2)}>×2</button>
          <button title="Halve the source tempo" onclick={() => setBpm(audio.bpm / 2)}>÷2</button>
        </span></div>
        <div class="kv"><span>STRETCH</span><b data-inspect-stretch={stretch} class:ok={stretch === 'ready'} class:warn={stretch === 'rendering' || stretch === 'waiting'} class:bad={!['off', 'ready', 'rendering', 'waiting'].includes(stretch)}
          title={stretch}>{stretch === 'off' ? 'off · plays at its own speed' : `${+audio.bpm.toFixed(1)} → ${+store.project.bpm.toFixed(1)} · ×${(audio.bpm / store.project.bpm).toFixed(2)} · ${stretch}`}</b></div>
        <div class="kv"><span></span><span class="seg"><button data-inspect-bounce {...liveControl(store)} onclick={() => store.openBounce(store.track, store.scene, 'clip')}>BOUNCE</button></span></div>
      </div>
    </details>
  {/if}

  {#if region}
    <details open>
      <summary>REGION · bar {Math.floor(store.meter.bar(region.startTick))}</summary>
      <div class="sec">
        {#each [['start', 'START', store.meter.position(region.startTick)], ['length', 'LENGTH', `${fmtLen(region.startTick, region.lengthTicks)} BARS`], ['offset', 'OFFSET', `${Math.round(region.offsetTicks / PPQ)} BEATS`]] as [f, label, v] (f)}
          <div class="kv"><span>{label}</span><span class="seg"><button aria-label={`${label} earlier`} title="a beat · SHIFT a bar" onclick={(e) => nudge(f as 'start', -1, e)}>−</button><b class="rv">{v}</b><button aria-label={`${label} later`} title="a beat · SHIFT a bar" onclick={(e) => nudge(f as 'start', 1, e)}>+</button></span></div>
        {/each}
        <div class="kv"><span>ENDS</span><b>{store.meter.position(regionEnd(region))}</b></div>
        <div class="kv"><span></span><span class="seg"><button onclick={() => store.loopSelection()}>LOOP IT</button><button onclick={() => store.duplicateRegion()}>DUPLICATE</button><button class="danger" onclick={() => store.deleteRegion()}>DELETE</button></span></div>
      </div>
    </details>
  {/if}

  <details open>
    <summary>MODULE · {hello?.name ?? ref?.kind ?? 'none'}</summary>
    <div class="sec">
      {#if ref}
        <div class="kv"><span>STATUS</span><b class:ok={info?.status === 'streaming'} class:warn={info?.status === 'starved'} class:bad={info?.status === 'stopped'}>{(info?.status ?? 'loading').toUpperCase()}</b></div>
        {#if info?.error}<div class="err">{say(info.error ?? '')}</div>{/if}
        {#if info?.note}<div class="note" data-from-copy>{say(info.note)}</div>{/if}
        <div class="kv"><span>KIND</span><b>{hello ? (hello.voices ? 'INSTRUMENT · VOICES' : hello.role.toUpperCase()) : '—'}</b></div>
        <div class="kv"><span>PROTOCOL</span><b>{hello?.protocol ?? '—'}</b></div>
        <div class="kv"><span>SHA256</span><b title={hash}>{hash.slice(0, 12)}…</b></div>
        <div class="kv"><span>NOTE FX</span><b>{hello?.noteFx?.map((f) => f.name).join(' ') || 'none'}</b></div>
        {#if takesSidechain}
          <div class="kv" data-sidechain-picker><span title="What modulates this instrument: another track's sound (before its fader, so it can stay muted) or the live input">SIDECHAIN</span>
            <span class="seg">
              <button class:on={!scNow} data-sc="none" onclick={() => store.setSidechain(store.track, null)}>—</button>
              {#each store.project.tracks as tr, i (tr.id)}
                <button class:on={scNow?.kind === 'track' && scNow.track === i} data-sc={i} disabled={!scOk[i]} title={i === store.track ? 'its own track' : scOk[i] ? `track ${i + 1}: ${tr.name}` : `track ${i + 1} already listens to this one`} style:--tc={tr.color} onclick={() => store.setSidechain(store.track, i)}>{i + 1}</button>
              {/each}
              <button class:on={scNow?.kind === 'live'} data-sc="live" {...liveControl(store, 'The live input (asks for the microphone)', store.live !== 'on')} onclick={() => store.setSidechain(store.track, LIVE)}>LIVE</button>
            </span>
          </div>
          {#if scIgnored}<div class="err">SIDECHAIN SOURCE IGNORED: ITS TRACK IS GONE OR IT WOULD LOOP</div>{/if}
          {#if scNow?.kind === 'live'}
            <div class="kv" data-live-state={store.live}><span>LIVE INPUT</span>
              {#if store.live === 'on'}
                <span class="seg"><b class="ok">ON</b><span class="lvl"><i style:width={`${Math.round(Math.min(1, store.liveLevel) * 100)}%`}></i></span><button onclick={() => store.disarmLive()}>OFF</button></span>
              {:else if store.live === 'pending'}
                <b>ASKING…</b>
              {:else}
                <span class="seg">{#if store.live === 'denied'}<b class="bad" title={store.liveError}>DENIED</b>{/if}<button data-live-arm {...liveControl(store)} onclick={() => void store.armLive()}>ARM</button></span>
              {/if}
            </div>
          {/if}
        {/if}
        <div class="kv"><span>BYPASS</span><span class="seg"><button class:on={!ref.bypass} onclick={() => ref.bypass && store.toggleBypass(ref.id)}>ON</button><button class:on={!!ref.bypass} onclick={() => !ref.bypass && store.toggleBypass(ref.id)}>BYPASS</button></span></div>
        <div class="kv"><span></span><span class="seg"><button onclick={() => void store.studio.reload(ref.id)}>RELOAD</button><button class="danger" onclick={() => store.removeDevice(store.track, store.deviceSlot)}>REMOVE</button></span></div>
      {:else}
        <p>No module here. Pick one in the browser.</p>
      {/if}
    </div>
  </details>

  {#if hello}
    <details class="decl">
      <summary>DECLARATION</summary>
      <pre>{declaration}</pre>
    </details>
  {/if}
</div>

<style>
  .in { flex: 1; min-height: 0; overflow: auto; background: var(--panel); font-family: var(--mono); font-size: 11px; }
  details > summary { height: 24px; display: flex; align-items: center; padding: 0 8px; border-bottom: 1px solid var(--line); font-size: 9px; letter-spacing: 0.12em; color: var(--muted); cursor: pointer; list-style: none; }
  details > summary::before { content: '▸'; margin-right: 6px; }
  details[open] > summary::before { content: '▾'; }
  details > summary::-webkit-details-marker { display: none; }
  .sec { padding: 6px 8px 8px; display: flex; flex-direction: column; gap: 3px; }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; }
  .kv > span:first-child { color: var(--muted); font-size: 10px; }
  .kv input:not([type]) { width: 140px; height: 20px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 700 11px var(--mono); padding: 0 5px; }
  .sw { display: flex; gap: 2px; }
  .sw button { width: 13px; height: 13px; border: 0; border-radius: 2px; padding: 0; }
  .sw button.on { box-shadow: 0 0 0 2px var(--text); }
  .seg { display: flex; gap: 1px; }
  .seg button { border: 0; border-radius: 2px; padding: 2px 5px; background: #1C1C22; color: var(--muted); font: 700 9.5px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .seg button.danger { color: var(--pink); }
  .seg button:disabled { opacity: 0.4; }
  .seg button[data-sc]:not([data-sc='none']):not([data-sc='live']) { box-shadow: inset 0 -2px 0 var(--tc); }
  .lvl { width: 48px; height: 8px; background: #1C1C22; border-radius: 1px; align-self: center; overflow: hidden; }
  .lvl i { display: block; height: 100%; background: var(--green, #1FD18A); }
  .rv { min-width: 76px; text-align: center; font-size: 10.5px; }
  .wide { border: 0; border-radius: 2px; padding: 4px; background: #1C1C22; font: 700 10px var(--mono); }
  b.ok { color: var(--green); }
  b.warn { color: var(--yellow); }
  b.bad { color: var(--pink); }
  .err { color: var(--pink); font-size: 10px; }
  .note { color: var(--yellow); font-size: 10px; }
  p { margin: 0; color: var(--muted); }
  .decl pre { margin: 0; padding: 8px; font-size: 10px; line-height: 1.45; color: #D6D6DE; white-space: pre-wrap; background: #050507; }
</style>
