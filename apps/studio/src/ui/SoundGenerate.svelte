<script lang="ts">
  // SAMPLES › GENERATE: commission sounds from a generator (issue #69). The estimate line is a draft (nothing is
  // sent); GENERATE is the musician's approval of exactly that estimate. Keys are never shown, only that one is set.
  import type { Store } from '../state.svelte.ts';
  import { SOUND_TYPES } from '../sound/brief.ts';
  import { ACTIVE, type Commission } from '../sound/jobs.ts';
  import { KIND_LABEL } from '../sound/llm.ts';

  let { store, ondone }: { store: Store; ondone?: () => void } = $props();
  const sw = $derived(store.sound);

  let description = $state(''), type = $state<string>('pitched-one-shot'), tags = $state(''), root = $state('C4');
  let duration = $state(1.5), count = $state(4), provider = $state('auto'), reference = $state('');
  let atk = $state<[string, string]>(['', '']), dec = $state<[string, string]>(['', '']);
  let dry = $state(true), isolated = $state(true), quiet = $state(false), negative = $state(''), seed = $state(''), channels = $state(2);
  let est = $state<Commission | null>(null), estErr = $state(''), busy = $state(false), err = $state('');

  const pitched = $derived(type === 'pitched-one-shot' || type === 'sustained');
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  const pair = (p: [string, string]) => { const a = num(p[0]), b = num(p[1]); return a === null && b === null ? undefined : [a ?? b!, b ?? a!]; };
  const input = $derived.by(() => {
    const o: Record<string, unknown> = { type, description: description.trim(), duration_seconds: duration, candidates: count, isolated, dry, output: { channels } };
    const ch = tags.split(',').map((x) => x.trim()).filter(Boolean);
    if (ch.length) o.character = ch;
    if (pitched && root.trim()) o.root_note = root.trim();
    const a = pair(atk), d = pair(dec);
    if (a) o.attack_ms = a;
    if (d) o.decay_ms = d;
    if (quiet) o.no_background_noise = true;
    if (negative.trim()) o.negative_prompt = negative.trim();
    if (num(seed) !== null) o.seed = Math.round(Number(seed));
    if (reference) o.reference_sample = reference;
    return o;
  });

  // Live estimate: a draft commission, debounced. Nothing is sent or stored.
  $effect(() => {
    const i = input, p = provider;
    void sw.version;
    if (!description.trim()) { est = null; estErr = ''; return; }
    const t = setTimeout(async () => {
      try { est = (await sw.commission(i, { actor: 'you', draft: true, provider: p })).commission; estErr = ''; } catch (e) { est = null; estErr = e instanceof Error ? e.message : String(e); }
    }, 250);
    return () => clearTimeout(t);
  });

  async function generate() {
    busy = true; err = '';
    try { await sw.commission(input, { actor: 'you', approved: true, provider }); ondone?.(); } catch (e) { err = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  }

  // Providers and permissions.
  type P = Awaited<ReturnType<typeof sw.providers>>[number];
  let provs = $state<P[]>([]);
  $effect(() => { void sw.version; void sw.providers().then((l) => (provs = l)); });
  const running = $derived.by(() => { void sw.version; return sw.listFor().filter((c) => ACTIVE.has(c.status)); });
  const refs = $derived(store.samples.filter((x) => !x.candidate));
  const st = $derived(sw.settings);
  let unit = $state('credits');
  const costOf = (k: 'max_cost_per_request' | 'preapproved_per_project') => st[k][unit] ?? 0;
  const setCost = (k: 'max_cost_per_request' | 'preapproved_per_project', v: number) => sw.setSettings({ [k]: { ...st[k], [unit]: Math.max(0, v || 0) } });
  const toggle = (id: string) => sw.setSettings({ enabled: { ...st.enabled, [id]: !st.enabled[id] } });

  let addKind = $state<'elevenlabs' | 'http'>('elevenlabs'), addName = $state(''), addBase = $state(''), addKey = $state(''), addErr = $state('');
  async function addProvider() {
    addErr = '';
    try {
      const id = addKind === 'elevenlabs' ? 'elevenlabs' : `http-${(addName || addBase).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'server'}`;
      await sw.saveProvider({ id, kind: addKind, name: addName.trim() || (addKind === 'elevenlabs' ? 'ElevenLabs' : 'Sound server'), base: addBase.trim(), model: '' }, addKey ? addKey : undefined);
      addKey = ''; addName = ''; addBase = '';
    } catch (e) { addErr = e instanceof Error ? e.message : String(e); }
  }
  const stop = (e: KeyboardEvent) => e.stopPropagation();

  const GROUPS = [['builtin', 'BUILT IN'], ['service', 'SOUND SERVICES'], ['connection', 'FROM YOUR CONNECTIONS']] as const;
  const plural = (t: string) => `${t.replace(/-/g, ' ')}${/s$/.test(t) ? '' : 's'}`;
  /** The chosen VIA provider can't make this TYPE: name the ones that can. */
  const misfit = $derived.by(() => {
    if (provider === 'auto') return null;
    const p = provs.find((x) => x.id === provider);
    if (!p?.capabilities || p.capabilities.types.includes(type)) return null;
    return { p, can: provs.filter((x) => x.ready && x.capabilities?.types.includes(type)) };
  });
</script>

<div class="gen" data-sound-generate>
  <textarea rows="3" placeholder="softly struck porcelain and wood, warm, short natural decay" aria-label="Describe the sound" bind:value={description} onkeydown={stop} data-sound-desc></textarea>
  <div class="row">
    <label>TYPE <select bind:value={type}>{#each SOUND_TYPES as t (t)}<option value={t}>{t}</option>{/each}</select></label>
    <label>NOTE <input class="s" bind:value={root} disabled={!pitched} onkeydown={stop} /></label>
    <label>SEC <input class="s" type="number" min="0.05" max="30" step="0.1" bind:value={duration} onkeydown={stop} /></label>
    <label>× <input class="s" type="number" min="1" max="8" bind:value={count} onkeydown={stop} /></label>
  </div>
  <div class="row">
    <label class="grow">TAGS <input bind:value={tags} placeholder="warm, wooden, intimate" onkeydown={stop} /></label>
    <label>VIA <select bind:value={provider}><option value="auto">auto</option>{#each provs as p (p.id)}<option value={p.id} disabled={!p.ready}>{p.name}</option>{/each}</select></label>
  </div>
  <label class="row">REFERENCE <select class="grow" bind:value={reference}><option value="">none</option>{#each refs as r (r.id)}<option value={r.id}>{r.name}</option>{/each}</select></label>
  <details class="adv">
    <summary>ADVANCED</summary>
    <div class="row">
      <label>ATTACK ms <input class="s" bind:value={atk[0]} placeholder="min" onkeydown={stop} />–<input class="s" bind:value={atk[1]} placeholder="max" onkeydown={stop} /></label>
      <label>DECAY ms <input class="s" bind:value={dec[0]} placeholder="min" onkeydown={stop} />–<input class="s" bind:value={dec[1]} placeholder="max" onkeydown={stop} /></label>
    </div>
    <div class="row">
      <label><input type="checkbox" bind:checked={dry} /> dry</label>
      <label><input type="checkbox" bind:checked={isolated} /> isolated</label>
      <label><input type="checkbox" bind:checked={quiet} /> no noise</label>
      <label>SEED <input class="s" bind:value={seed} onkeydown={stop} /></label>
      <label>CH <select bind:value={channels}><option value={1}>mono</option><option value={2}>stereo</option></select></label>
    </div>
    <label class="row">NOT <input class="grow" bind:value={negative} placeholder="reverb, hiss, low rumble" onkeydown={stop} /></label>
  </details>
  <div class="est" data-sound-estimate>
    {#if misfit}
      <div class="warn" data-sound-misfit><b>{misfit.p.name}</b> can't make <b>{type}</b>: it makes {misfit.p.kind ? KIND_LABEL[misfit.p.kind] : 'other types'} ({misfit.p.capabilities?.types.join(', ')}).</div>
      <div class="m">{#if misfit.can.length}These can: {#each misfit.can as c, i (c.id)}{i ? ', ' : ''}<b>{c.name}</b>{c.capabilities ? ` (${c.capabilities.cost})` : ''}{/each}.{:else}No ready provider makes {type}.{/if}</div>
    {/if}
    {#if estErr && !misfit}<span class="bad">{estErr}</span>
    {:else if est}
      {est.provider} · {est.sent.count} × {est.sent.duration_seconds.toFixed(1)} s ·
      {est.estimate ? (est.estimate.cost === null ? 'cost unknown' : est.estimate.cost === 0 ? 'free' : `≈ ${est.estimate.cost} ${est.estimate.unit}`) : 'free'}
      {#if est.estimate?.seconds != null} · ~{Math.round(est.estimate.seconds)} s{/if}
      {#each est.feasibility.items.filter((x) => x.outcome !== 'guaranteed' && x.outcome !== 'not-requested') as f (f.feature)}<span class="chip">{f.feature}: {f.outcome}</span>{/each}
    {:else if !misfit}{description.trim() ? 'estimating…' : 'describe the sound to see the estimate'}{/if}
  </div>
  <div class="row">
    <button class="go" disabled={busy || !est} onclick={generate} data-sound-go>GENERATE</button>
    {#if err}<span class="bad">{err}</span>{/if}
  </div>
  {#each running as c (c.id)}
    <div class="run">{c.id} · {c.brief.name} · {c.status}{c.progress ? ` ${c.progress.completed}/${c.progress.requested}` : ''}{c.by === 'agent' ? ' · agent' : ''} <button onclick={() => void sw.jobs.cancel(c.id)}>CANCEL</button></div>
  {/each}

  <div class="prov" data-sound-providers>
    <div class="h">PROVIDERS</div>
    {#each GROUPS as [g, label] (g)}
      {@const list = provs.filter((p) => (p.group ?? 'service') === g)}
      {#if list.length || g === 'connection'}<div class="gh" data-sound-group={g}>{label}</div>{/if}
      {#each list as p (p.id)}
        {@const cfg = sw.configs.find((c) => c.id === p.id)}
        <div class="p" data-sound-provider={p.id}>
          <label><input type="checkbox" checked={p.enabled} onchange={() => toggle(p.id)} /> {p.name}</label>
          {#if p.kind}<span class="kb" class:mu={p.kind === 'music'}>{p.kind === 'music' ? 'MUSIC' : 'SPEAKS'}</span>{/if}
          {#if g === 'connection' && p.capabilities}
            <span class="m">{p.capabilities.types.map(plural).join(', ')} · ≤ {p.capabilities.max_duration_seconds} s · {p.capabilities.cost === 'metered' ? 'per use (provider price)' : p.capabilities.cost}{p.why ? ` · ${p.why}` : ''}</span>
          {:else}
            <span class="m">{p.capabilities ? `${p.capabilities.execution} · ${p.capabilities.cost} · licence ${p.capabilities.licence.license}` : ''}{cfg ? ` · ${cfg.secret ? 'key set' : 'no key'}` : ''}{p.why ? ` · ${p.why}` : ''}</span>
          {/if}
          {#if cfg}<button title="Remove this provider and its key" onclick={() => sw.removeProvider(p.id)}>×</button>{/if}
        </div>
      {/each}
      {#if g === 'connection'}<div class="m note" data-sound-conn-note>Only connections whose model makes sound and that you marked SOUND are listed (AGENT › CONNECTIONS › USE IT AS).</div>{/if}
    {/each}
    <div class="row">
      <label><input type="checkbox" checked={st.local_only} onchange={() => sw.setSettings({ local_only: !st.local_only })} /> local only</label>
      <label><input type="checkbox" checked={st.allow_remote} onchange={() => sw.setSettings({ allow_remote: !st.allow_remote })} /> allow remote</label>
      <label><input type="checkbox" checked={st.allow_audio_sharing} onchange={() => sw.setSettings({ allow_audio_sharing: !st.allow_audio_sharing })} /> share audio</label>
      <label title="An agent's paid or uncertain-cost sound requests go ahead without asking; the cost limits still apply"><input type="checkbox" checked={st.auto_approve} onchange={() => sw.setSettings({ auto_approve: !st.auto_approve })} data-sound-auto-approve /> auto approve</label>
      <label>MAX × <input class="s" type="number" min="1" max="8" value={st.max_candidates} onchange={(e) => sw.setSettings({ max_candidates: Math.max(1, Math.min(8, Number(e.currentTarget.value) || 1)) })} onkeydown={stop} /></label>
    </div>
    <div class="row">
      <label>UNIT <input class="s" bind:value={unit} onkeydown={stop} /></label>
      <label>MAX / REQUEST <input class="s" type="number" min="0" value={costOf('max_cost_per_request')} onchange={(e) => setCost('max_cost_per_request', Number(e.currentTarget.value))} onkeydown={stop} /></label>
      <label>PRE-APPROVED / PROJECT <input class="s" type="number" min="0" value={costOf('preapproved_per_project')} onchange={(e) => setCost('preapproved_per_project', Number(e.currentTarget.value))} onkeydown={stop} /></label>
    </div>
    <div class="row">
      <select bind:value={addKind}><option value="elevenlabs">ElevenLabs</option><option value="http">sound server</option></select>
      {#if addKind === 'http'}<input class="grow" bind:value={addName} placeholder="name" onkeydown={stop} /><input class="grow" bind:value={addBase} placeholder="http://127.0.0.1:8000" onkeydown={stop} />{/if}
      <input class="grow" type="password" autocomplete="off" bind:value={addKey} placeholder={addKind === 'http' ? 'key (optional)' : 'API key'} onkeydown={stop} />
      <button onclick={addProvider} data-sound-add-provider>ADD</button>
    </div>
    {#if addErr}<span class="bad">{addErr}</span>{/if}
  </div>
</div>

<style>
  .gen { display: flex; flex-direction: column; gap: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  label { display: inline-flex; gap: 4px; align-items: center; color: var(--soft); font-size: 10px; }
  .grow { flex: 1; min-width: 0; }
  label.grow input, label.grow select { flex: 1; min-width: 0; }
  label select { max-width: 160px; }
  input, select, textarea { font: 11px var(--mono); background: var(--ground); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 2px 5px; box-sizing: border-box; }
  textarea { resize: vertical; width: 100%; }
  input.s { width: 52px; }
  input[type='checkbox'] { padding: 0; }
  button { font: 600 10px var(--mono); background: var(--card); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 3px 7px; cursor: pointer; }
  button:disabled { opacity: 0.5; }
  .go { background: var(--text); color: var(--ground); border-color: var(--text); }
  .adv summary { cursor: pointer; color: var(--soft); font-size: 10px; }
  .adv[open] { display: flex; flex-direction: column; gap: 5px; }
  .est { color: var(--soft); line-height: 1.6; }
  .chip { display: inline-block; margin-left: 4px; padding: 0 5px; border: 1px solid var(--line2); border-radius: 8px; font-size: 9px; }
  .bad { color: var(--red, #e5484d); }
  .run { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
  .prov { border-top: 1px solid var(--line2); padding-top: 6px; display: flex; flex-direction: column; gap: 5px; }
  .h { font-weight: 600; font-size: 10px; letter-spacing: 0.05em; }
  .p { display: flex; gap: 6px; align-items: center; }
  .gh { margin-top: 4px; font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .kb { font: 700 8px var(--mono); letter-spacing: 0.07em; padding: 1px 4px; border-radius: 2px; color: #000; background: var(--blue); flex-shrink: 0; }
  .kb.mu { background: var(--orange); }
  .m { color: var(--soft); font-size: 10px; }
  .m.note { white-space: normal; line-height: 1.45; }
  .warn { border: 1px solid color-mix(in srgb, var(--pink) 55%, transparent); background: color-mix(in srgb, var(--pink) 8%, transparent); border-radius: 3px; padding: 6px 8px; font-size: 10.5px; line-height: 1.45; color: var(--text); margin-bottom: 4px; }
  .p .m { color: var(--soft); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
