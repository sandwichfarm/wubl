<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import { agentPanel } from '../agent/state.svelte.ts';
  import { COLORS, EFFORTS, hostOf, keyHint, modelOf, STATUS_LABEL, type Connection } from '../agent/connections.ts';
  import { listModels, provider, PROVIDERS, type ProviderId } from '../agent/providers.ts';
  import { MEDIA_LABEL, MEDIA_SETTINGS } from '../agent/media.ts';
  import { openMenu, SEP } from './gesture.ts';

  let { store }: { store: Store } = $props();
  const a = $derived(agentPanel(store));

  // ---- the edit form works on a copy; SAVE writes it back
  type Draft = { -readonly [K in keyof Connection]: Connection[K] };
  let form = $state<Draft | null>(null);
  /** A key typed in: undefined until the person types one (the stored key is kept). */
  let key = $state<string | undefined>(undefined);
  let showKey = $state(false);
  let models = $state<string[]>([]);
  let test = $state<{ ok: boolean; text: string } | null>(null);
  let error = $state('');
  let confirmDelete = $state(false);
  let pass = $state('');
  $effect(() => {
    const e = a.editing;
    form = e ? { ...e } : null;
    key = undefined; showKey = false; models = []; test = null; error = ''; confirmDelete = false;
  });
  const prov = $derived(form ? provider(form.provider) : null);
  const isNew = $derived(!!form && !a.conn(form.id));
  const hasKey = $derived(!!form?.secret && key === undefined);
  const stop = (e: KeyboardEvent) => e.stopPropagation();

  async function currentKey(): Promise<string> {
    if (key !== undefined) return key.trim();
    const saved = form && a.conn(form.id);
    return saved ? a.keyOf(saved) : '';
  }
  async function fetchModels() {
    if (!form || !prov) return;
    test = null;
    try {
      models = await listModels(prov, await currentKey(), form.baseURL);
      test = models.length ? { ok: true, text: `key works · ${models.length} model${models.length === 1 ? '' : 's'}` } : { ok: false, text: 'no models listed' };
    } catch (e) { models = []; test = { ok: false, text: `could not list models: ${e instanceof Error ? e.message : String(e)}` }; }
  }
  async function save() {
    if (!form) return;
    error = '';
    if (!form.name.trim()) { error = 'give it a name'; return; }
    // A new key while the keys are locked: unlock here first, so it can be sealed.
    if (key?.trim() && a.vaultState === 'locked') { if (!(await a.unlock(pass))) { error = a.vaultError || 'unlock the keys first'; return; } pass = ''; }
    try { await a.saveConnection({ ...form, name: form.name.trim() }, key); a.editing = null; a.view = 'connections'; }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  function setProvider(id: ProviderId) {
    if (!form) return;
    const auto = PROVIDERS.some((p) => p.label.toLowerCase().replace(/ \(.*\)$/, '') === form!.name.replace(/ \d+$/, ''));
    form = { ...form, provider: id, model: '', baseURL: '', ...(auto ? { name: provider(id).label.toLowerCase().replace(/ \(.*\)$/, '') } : {}) };
    models = []; test = null;
  }
  function rowMenu(e: MouseEvent, c: Connection) {
    const i = a.connections.findIndex((x) => x.id === c.id);
    openMenu(store, e, c.name, [
      { label: 'Edit', run: () => a.edit(c.id) },
      { label: 'Use in this conversation', run: () => { a.use(c.id); a.view = 'chat'; } },
      { label: 'Make default ★', on: a.conns.def === c.id, run: () => a.makeDefault(c.id) },
      { label: 'Duplicate', run: () => a.duplicate(c.id) },
      { label: 'Move', row: [{ label: '▲ UP', run: i > 0 ? () => a.move(c.id, -1) : undefined }, { label: '▼ DOWN', run: i < a.connections.length - 1 ? () => a.move(c.id, 1) : undefined }].map((x) => ({ ...x, run: x.run ?? (() => {}) })) },
      SEP,
      { label: 'Delete', danger: true, run: () => a.deleteConnection(c.id) },
    ]);
  }
  const line2 = (c: Connection) => [provider(c.provider).label, modelOf(c), ...(c.provider === 'anthropic' ? [`effort ${c.effort}`] : []), ...(c.baseURL ? [hostOf(c)] : []), ...(c.media && c.media !== 'auto' ? [`media ${MEDIA_LABEL[c.media].toLowerCase()}`] : [])].join(' · ');
</script>

{#if a.view === 'edit' && form && prov}
  <div class="page" data-conn-form>
    <div class="ptop"><button class="bk" aria-label="Back" onclick={() => { a.editing = null; a.view = 'connections'; }}>←</button>{isNew ? 'NEW CONNECTION' : 'EDIT CONNECTION'}</div>
    <div class="sec">
      <label class="kv"><span>NAME</span><input data-name bind:value={form.name} spellcheck="false" onkeydown={stop} /></label>
      <label class="kv"><span>PROVIDER</span><select data-provider value={form.provider} onkeydown={stop} onchange={(e) => setProvider((e.currentTarget as HTMLSelectElement).value as ProviderId)}>
        {#each PROVIDERS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}</select></label>
      <div class="kv"><span>API KEY</span>
        {#if hasKey}
          <span class="in ro" data-key-saved>{a.status(form) === 'locked' ? '🔒 locked' : `•••••••• ${keyHint(form)}`}<button class="mini" data-key-replace onclick={() => (key = '')}>REPLACE</button></span>
        {:else}
          <span class="row"><input data-key type={showKey ? 'text' : 'password'} autocomplete="off" spellcheck="false" placeholder={prov.keyHint} value={key ?? ''} oninput={(e) => (key = (e.currentTarget as HTMLInputElement).value)} onkeydown={stop} />
          <button class="mini" onclick={() => (showKey = !showKey)}>{showKey ? 'HIDE' : 'SHOW'}</button></span>
        {/if}
      </div>
      <label class="kv"><span>MODEL</span><span class="row">
        <input data-model list="wubl-models" value={form.model || prov.defaultModel} spellcheck="false" onkeydown={stop} oninput={(e) => form && (form.model = (e.currentTarget as HTMLInputElement).value.trim())} />
        <button class="mini" title="Fetch this provider's models" onclick={fetchModels}>{models.length ? models.length : '↻'}</button></span></label>
      <datalist id="wubl-models">{#each models as m (m)}<option value={m}></option>{/each}</datalist>
      {#if form.provider === 'anthropic'}
        <div class="kv"><span>EFFORT</span><span class="seg">{#each EFFORTS as ef (ef)}<button class:on={form.effort === ef} onclick={() => form && (form.effort = ef)}>{ef === 'medium' ? 'MED' : ef.toUpperCase()}</button>{/each}</span></div>
      {/if}
      <div class="kv" title="What the agent may attach for this model: spectrogram images, rendered audio. AUTO sends what the model is known to take and, when a model refuses media, sends a text note instead for the rest of the session."><span>MEDIA</span><span class="seg" data-media>{#each MEDIA_SETTINGS as m (m)}<button class:on={(form.media ?? 'auto') === m} onclick={() => form && (form.media = m)}>{MEDIA_LABEL[m]}</button>{/each}</span></div>
      <label class="kv"><span>ENDPOINT</span><input data-endpoint placeholder={prov.baseURL.replace(/^https?:\/\//, '') || 'https://your-server/v1'} value={form.baseURL} spellcheck="false" onkeydown={stop} oninput={(e) => form && (form.baseURL = (e.currentTarget as HTMLInputElement).value.trim())} /></label>
      <div class="kv"><span>COLOUR</span><span class="seg sw">{#each COLORS as c (c)}<button class:on={form.color === c} style:background={c} aria-label={`colour ${c}`} onclick={() => form && (form.color = c)}></button>{/each}</span></div>
      <div class="kv"><span class={test ? (test.ok ? 'ok' : 'bad') : ''} data-test-result>{test ? (test.ok ? `✓ ${test.text}` : test.text) : ''}</span><button class="btn" data-test onclick={fetchModels}>TEST</button></div>
      <p class="note">{#if prov.keyUrl}Get a key at {prov.keyUrl.replace(/^https:\/\//, '')}. {/if}The key is {a.vaultState === 'off' ? 'stored unencrypted' : 'encrypted'} in this {a.desktop ? 'app' : 'browser'}'s storage and sent only to <b>{form.baseURL || prov.baseURL || 'your endpoint'}</b>. Requests are billed to it.{#if form.provider === 'ollama'} Ollama must allow this origin (OLLAMA_ORIGINS).{/if}</p>
      {#if a.vaultState === 'locked' && key?.trim()}
        <label class="kv"><span>🔒 PASSPHRASE</span><input type="password" data-form-pass placeholder="to encrypt this key" bind:value={pass} onkeydown={(e) => { stop(e); if (e.key === 'Enter') void save(); }} /></label>
      {/if}
      {#if error}<p class="bad" data-form-error>{error}</p>{/if}
      <div class="kv acts">
        {#if !isNew}
          {#if confirmDelete}<button class="btn danger" data-delete-yes onclick={() => { a.deleteConnection(form!.id); a.editing = null; a.view = 'connections'; }}>DELETE {form.name}?</button>
          {:else}<button class="btn danger" onclick={() => (confirmDelete = true)}>DELETE</button>{/if}
        {:else}<span></span>{/if}
        <span class="row"><button class="btn" onclick={() => { a.editing = null; a.view = 'connections'; }}>CANCEL</button><button class="btn wh" data-save onclick={save}>SAVE</button></span>
      </div>
    </div>
  </div>
{:else}
  <div class="page" data-conn-page>
    <div class="ptop"><button class="bk" aria-label="Back" onclick={() => (a.view = 'chat')}>←</button>CONNECTIONS<button class="btn r" data-conn-new onclick={() => a.newConnection()}>+ NEW</button></div>
    <div class="cards">
      {#if !a.connections.length}<p class="note pad">No connections yet. A connection is a provider, its API key and a model. Add as many as you like, several per provider too.</p>{/if}
      {#each a.connections as c, i (c.id)}
        {@const s = a.status(c)}
        <div class="card" class:sel={c.id === a.active?.id} data-conn-card={c.name} role="button" tabindex="0"
          ondblclick={() => a.edit(c.id)} oncontextmenu={(e) => rowMenu(e, c)} onkeydown={(e) => { if (e.key === 'Enter') a.edit(c.id); }}>
          <div class="l1"><span class="dot" style:background={c.color}></span><span class="nm">{c.name}</span>
            <span class="r">{#if c.id === a.conns.def}<span title="Default for new conversations">★</span>{/if}<span class="tag {s}">{STATUS_LABEL[s]}</span>{#if i < 9}<span class="k">⌥{i + 1}</span>{/if}<button class="mini" aria-label={`${c.name} menu`} data-conn-menu onclick={(e) => rowMenu(e, c)}>⋯</button></span></div>
          <div class="l2">{line2(c)}</div>
        </div>
      {/each}
    </div>
    <div class="foot">
      {#if a.vaultState === 'off'}
        <span>KEYS · stored unencrypted</span><button class="btn" data-protect onclick={() => (a.view = 'setup')}>PROTECT KEYS</button>
      {:else}
        <button class="lnk" onclick={() => (a.view = 'keys')}>KEYS · AES-256-GCM, {a.vaultState === 'unlocked' ? 'unlocked for this session' : 'locked'}</button>
        {#if a.vaultState === 'unlocked'}<button class="btn" data-lock-now onclick={() => a.lock()}>LOCK NOW</button>{/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .page { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
  .ptop { height: 30px; flex-shrink: 0; display: flex; align-items: center; gap: 8px; padding: 0 8px; border-bottom: 1px solid var(--line); font: 700 10px var(--mono); letter-spacing: 0.1em; }
  .bk { background: none; border: 0; color: var(--muted); font: 700 12px var(--mono); padding: 0 2px; }
  .r { margin-left: auto; }
  .btn { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 9.5px var(--mono); letter-spacing: 0.05em; color: var(--soft); white-space: nowrap; }
  .btn.wh { background: var(--text); border-color: var(--text); color: var(--ground); }
  .btn.danger { border-color: color-mix(in srgb, var(--pink) 60%, transparent); color: var(--pink); background: none; }
  .cards { display: flex; flex-direction: column; gap: 6px; padding: 6px 8px; }
  .card { border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 7px 8px; display: flex; flex-direction: column; gap: 4px; cursor: default; }
  .card.sel { border-color: var(--text); }
  .card:focus-visible { outline: 2px solid var(--orange); }
  .l1 { display: flex; align-items: center; gap: 6px; font: 700 11px var(--mono); min-width: 0; }
  .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .l1 .r { display: flex; gap: 5px; align-items: center; color: var(--muted); flex-shrink: 0; }
  .k { font-size: 9px; }
  .l2 { color: var(--muted); font-size: 10px; padding-left: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; display: inline-block; }
  .tag { font: 700 8px var(--mono); letter-spacing: 0.08em; padding: 1px 4px; border-radius: 2px; }
  .tag.ready { color: var(--green); border: 1px solid color-mix(in srgb, var(--green) 45%, transparent); }
  .tag.local { color: var(--blue); border: 1px solid color-mix(in srgb, var(--blue) 50%, transparent); }
  .tag.locked { color: #000; background: var(--yellow); }
  .tag.nokey, .tag.setup { color: var(--pink); border: 1px solid color-mix(in srgb, var(--pink) 50%, transparent); }
  .foot { margin-top: auto; flex-shrink: 0; border-top: 1px solid var(--line); padding: 7px 8px; display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 9.5px; color: var(--muted); }
  .lnk { background: none; border: 0; color: var(--muted); font: 9.5px var(--mono); padding: 0; text-align: left; }
  .sec { padding: 6px 8px; display: flex; flex-direction: column; gap: 5px; }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; }
  .kv > span:first-child { color: var(--muted); font-size: 10px; white-space: nowrap; }
  .kv input, select { width: 160px; min-width: 0; height: 22px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); padding: 0 6px; }
  .kv input:focus-visible, select:focus-visible { outline: 2px solid var(--orange); }
  .row { display: flex; gap: 3px; align-items: center; }
  .row input { width: 122px; }
  .in.ro { width: 160px; height: 22px; display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 0 3px 0 6px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; font: 600 10.5px var(--mono); }
  .seg { display: flex; gap: 1px; }
  .seg button, .mini { border: 0; border-radius: 2px; padding: 2px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .sw button { width: 18px; height: 16px; opacity: 0.55; }
  .sw button.on { opacity: 1; outline: 2px solid var(--text); outline-offset: -2px; }
  .ok { color: var(--green) !important; }
  .bad { color: var(--pink) !important; font-size: 10px; margin: 0; }
  .note { margin: 0; color: var(--muted); font-size: 9.5px; line-height: 1.45; }
  .note b { color: var(--soft); }
  .pad { padding: 4px 0; }
  .acts { margin-top: 6px; }
</style>
