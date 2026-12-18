<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import { agentPanel } from '../agent/state.svelte.ts';
  import { blank, COLORS, EFFORTS, hostOf, keyHint, modelOf, STATUS_LABEL, type Connection } from '../agent/connections.ts';
  import { listModelInfo, provider, PROVIDERS, type ProviderId } from '../agent/providers.ts';
  import { CAP_LABEL, canSound, capsFromInfo, infoOf, soundKindOf, type Cap, type ModelInfo, type Tri } from '../agent/capabilities.ts';
  import { KIND_LABEL } from '../sound/llm.ts';
  import AgentCaps from './AgentCaps.svelte';
  import { MEDIA_LABEL, MEDIA_SETTINGS } from '../agent/media.ts';
  import { openMenu, SEP } from './gesture.ts';
  import { openUsage, planAvailable } from '../agent/chatgpt.ts';
  import ChatGPTButton from './ChatGPTButton.svelte';
  import { desktopAgent } from '../agent/desktop.ts';
  const desktopCopy = (t: string) => desktopAgent()?.copy?.(t) ?? navigator.clipboard?.writeText(t);

  let { store }: { store: Store } = $props();
  const a = $derived(agentPanel(store));

  // ---- the edit form works on a copy; SAVE writes it back
  type Draft = { -readonly [K in keyof Connection]: Connection[K] };
  let form = $state<Draft | null>(null);
  /** A key typed in: undefined until the person types one (the stored key is kept). */
  let key = $state<string | undefined>(undefined);
  let showKey = $state(false);
  let models = $state<string[]>([]);
  /** What the provider said about each model (OpenRouter: modalities, tools, prices; others: ids only). */
  let infos = $state<ModelInfo[]>([]);
  let filter = $state<'all' | 'tools' | 'hears' | 'sound'>('all');  let test = $state<{ ok: boolean; text: string } | null>(null);
  let error = $state('');
  let confirmDelete = $state(false);
  let pass = $state('');
  $effect(() => {
    const e = a.editing;
    form = e ? { ...e } : null;
    key = undefined; showKey = false; models = []; infos = []; filter = 'all'; test = null; error = ''; confirmDelete = false;
  });
  const prov = $derived(form ? provider(form.provider) : null);
  const isNew = $derived(!!form && !a.conn(form.id));
  const hasKey = $derived(!!form?.secret && key === undefined);
  const stop = (e: KeyboardEvent) => e.stopPropagation();
  const plan = planAvailable();
  /** The saved connection behind the form (its account changes when signing in or out). */
  const saved = $derived(form ? a.conn(form.id) : undefined);
  const account = $derived(saved?.account);
  const signingHere = $derived(!!form && a.signing?.conn === form.id);
  $effect(() => {
    // A signed-in plan connection lists the account's models when its form opens.
    if (prov?.signIn && saved && account?.signedIn && account.planUse && a.vaultState === 'unlocked') void a.loadPlanModels(saved).catch(() => {});
  });
  /** The passphrase field sits above the button and may be scrolled out of view: bring it back and focus it. */
  function focusPass() { const el = document.querySelector<HTMLInputElement>('[data-plan-pass]'); el?.scrollIntoView({ block: 'center' }); el?.focus(); }
  async function signIn(consent = false) {
    if (!form) return;
    // The sign-in is sealed with the key vault: set it up or unlock it right here, then go on to sign in.
    if (a.vaultState === 'off') {
      if (pass.length < 8) { a.planError = 'Choose a passphrase of at least 8 characters first.'; focusPass(); return; }
      if (!(await a.setup(pass, 'tab', false, true))) { a.planError = a.vaultError; return; }
      pass = '';
    } else if (a.vaultState === 'locked' && a.vaultMode === 'keystore') {
      a.planError = 'Your keys can’t be opened. See KEYS.'; return;
    } else if (a.vaultState === 'locked') {
      if (!pass) { a.planError = 'Enter your passphrase to unlock your keys first.'; focusPass(); return; }
      if (!(await a.unlock(pass))) { a.planError = a.vaultError || 'wrong passphrase'; return; }
      pass = '';
    }
    if (!form.name.trim()) form.name = 'chatgpt plan';
    const ok = await a.signIn({ ...(saved ?? {}), ...form, ...(saved?.account ? { account: saved.account } : {}) }, { consent });
    if (ok && form) { const now = a.conn(form.id); if (now) form = { ...now }; }
  }
  function useKeyInstead() { a.editing = { ...blank('openai', a.connections) }; }

  async function currentKey(): Promise<string> {
    if (key !== undefined) return key.trim();
    const saved = form && a.conn(form.id);
    return saved ? a.keyOf(saved) : '';
  }
  async function fetchModels() {
    if (!form || !prov) return;
    test = null;
    try {
      infos = await listModelInfo(prov, await currentKey(), form.baseURL);
      models = infos.map((i) => i.id);
      if (infos.length) a.learned(form, infos);
      test = models.length ? { ok: true, text: `key works · ${models.length} model${models.length === 1 ? '' : 's'}` } : { ok: false, text: 'no models listed' };
    } catch (e) { models = []; test = { ok: false, text: `could not list models: ${e instanceof Error ? e.message : String(e)}` }; }
  }
  async function save() {
    if (!form) return;
    error = '';
    if (!form.name.trim()) { error = 'give it a name'; return; }
    // A new key while the keys are locked: unlock here first, so it can be sealed.
    if (key?.trim() && a.vaultState === 'locked' && a.vaultMode === 'keystore') { error = 'your keys can’t be opened: see KEYS'; return; }
    if (key?.trim() && a.vaultState === 'locked') { if (!(await a.unlock(pass))) { error = a.vaultError || 'unlock the keys first'; return; } pass = ''; }
    try { await a.saveConnection({ ...form, name: form.name.trim() }, key); a.editing = null; a.view = 'connections'; }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  function setProvider(id: ProviderId) {
    if (!form) return;
    const auto = PROVIDERS.some((p) => p.label.toLowerCase().replace(/ \(.*\)$/, '') === form!.name.replace(/ \d+$/, ''));
    form = { ...form, provider: id, model: '', baseURL: '', ...(auto ? { name: provider(id).label.toLowerCase().replace(/ \(.*\)$/, '') } : {}) };
    models = []; infos = []; test = null;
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
  // ---- what the model can do (agent/capabilities.ts)
  const view = $derived.by(() => { void a.version; return form ? a.capsOf(form, modelOf(form)) : null; });
  const info = $derived.by(() => { void a.version; return form ? infoOf(form.provider, form.baseURL, modelOf(form)) : null; });
  const kind = $derived(soundKindOf(info));
  // A model OpenRouter hasn't described to us yet: ask its public list (no key), so the CAN row and the sound role are right.
  $effect(() => { if (form?.provider === 'openrouter' && modelOf(form) && !info) void a.learnModels([{ ...form }]); });
  const modal = $derived(infos.some((i) => i.output.length || i.input.length));
  const fits = (i: ModelInfo): boolean => filter === 'all' || (filter === 'tools' ? i.tools === true : filter === 'hears' ? i.input.includes('audio') : soundKindOf(i) === 'music' || soundKindOf(i) === 'voice');
  const shownModels = $derived(infos.filter(fits));
  const speechCount = $derived(filter === 'sound' ? infos.filter((i) => soundKindOf(i) === 'speech').length : 0);
  const capsOfInfo = (i: ModelInfo): Record<Cap, Tri> => ({ tools: 'unknown', sees: 'unknown', hears: 'unknown', speaks: 'unknown', music: 'unknown', ...capsFromInfo(i) });
  const sourceNotes = $derived.by(() => {
    if (!view) return '';
    const bits: string[] = [];
    for (const [k, f] of Object.entries(view.from) as [Cap, string][]) {
      if (f === 'learned') bits.push(`${CAP_LABEL[k]}: refused in this session (learned).`);
      else if (f === 'known') bits.push(`${CAP_LABEL[k]}: ${view.caps[k]} for every ${prov?.label ?? ''} model (known).`);
      else if (f === 'set') bits.push(`${CAP_LABEL[k]}: set by you.`);
    }
    return bits.join(' ');
  });
  function setCap(k: Cap, v: 'auto' | 'yes' | 'no') {
    if (!form) return;
    const next = { ...(form.caps ?? {}) };
    if (v === 'auto') delete next[k]; else next[k] = v;
    form.caps = next;
  }
  function setRoleDraft(r: 'sub' | 'sound', on: boolean) { if (form) form.roles = { ...(form.roles ?? {}), [r]: on }; }
  function toggleSub(slug: string, on: boolean) {
    if (!form) return;
    const cur = new Set(form.subModels ?? []);
    if (on) cur.add(slug); else cur.delete(slug);
    form.subModels = [...cur];
  }
  const line2 = (c: Connection) => [provider(c.provider).label, modelOf(c), ...(c.account?.email ? [c.account.email] : []), ...(c.provider === 'anthropic' ? [`effort ${c.effort}`] : []), ...(c.baseURL ? [hostOf(c)] : []), ...(c.media && c.media !== 'auto' ? [`media ${MEDIA_LABEL[c.media].toLowerCase()}`] : [])].join(' · ');
</script>

{#snippet planBlock()}
  {#if !plan}
    <p class="note" data-plan-web><b>ChatGPT plan</b> works in the wubl desktop app. Here, use a ChatGPT API key.</p>
  {:else if signingHere}
    <div class="wait" data-plan-signing>
      <span class="spin" aria-hidden="true"></span>
      <b>Finish signing in in your browser</b>
      <p class="note">A ChatGPT sign-in page opened in your default browser. Choose the account and workspace, name the app, and allow plan usage.</p>
      <span class="row"><button class="btn" data-plan-copy onclick={() => a.signing && void (desktopCopy(a.signing.url))}>COPY LINK</button><button class="btn" data-plan-reopen onclick={() => a.reopenSignIn()}>OPEN AGAIN</button><button class="btn danger" data-plan-cancel onclick={() => a.cancelSignIn()}>CANCEL</button></span>
      <p class="note">Waiting on 127.0.0.1 · times out in 10 min</p>
    </div>
  {:else if account?.signedIn}
    <div class="kv"><span>ACCOUNT</span><span class="in ro" data-plan-account>{account.email || 'signed in'}</span></div>
    <div class="kv"><span>PLAN USE</span><span class="tag {account.planUse ? 'ready' : 'noplan'}" data-plan-use>{account.planUse ? 'ALLOWED' : 'NOT ALLOWED'}</span></div>
    {#if account.planUse}
      <label class="kv"><span>MODEL</span><select data-plan-model value={form?.model ?? ''} onkeydown={stop} onchange={(e) => form && (form.model = (e.currentTarget as HTMLSelectElement).value)}>
        {#if !form?.model && !a.planModelList.length}<option value="" disabled>{a.planModelsError ? 'no models' : 'loading models…'}</option>{/if}
        {#if form?.model && !a.planModelList.some((m) => m.slug === form?.model)}<option value={form.model}>{form.model}</option>{/if}
        {#each a.planModelList as m (m.slug)}<option value={m.slug}>{m.name}</option>{/each}</select></label>
      {#if a.planModelsError}<p class="bad" data-plan-models-error>{a.planModelsError} <button class="lnk" data-plan-models-retry onclick={() => saved && void a.loadPlanModels(saved).catch(() => {})}>Try again</button></p>{/if}
      <p class="note">The list is what this account may pick from; a model is confirmed only when a reply completes. Plan limits are shared with ChatGPT and other apps.</p>
      <button class="lnk" data-manage-usage onclick={openUsage}>Manage usage in ChatGPT ↗</button>
      {#if a.planModelList.length}
        <div class="lbl">ALSO FOR SUB-AGENTS</div>
        <div class="chk" data-plan-submodels>
          {#each a.planModelList as m (m.slug)}
            {@const main = m.slug === form?.model}
            <label class="ck" data-plan-submodel={m.slug}><input type="checkbox" checked={main || !!form?.subModels?.includes(m.slug)} disabled={main} onchange={(e) => toggleSub(m.slug, e.currentTarget.checked)} />{m.name}{#if main}<span class="mut">main</span>{/if}</label>
          {/each}
        </div>
        <p class="note">Plan limits are shared by every request: the chat agent, its sub-agents, and ChatGPT itself. Parallel sub-agents use it up faster. OpenAI's own multi-agent mode isn't allowed on plan usage, so wubl runs the sub-agents itself. Put this connection on the TEAM (⑂ next to the connection picker) to offer them.</p>
      {/if}
      <div class="warn" data-plan-nosound>Plan usage is text and pictures only: it can't hear audio or make sound, so it is never a sound provider.</div>
    {:else}
      <div class="warn p" data-plan-notallowed>Plan usage wasn't allowed when you signed in, so wubl can't send requests on this connection.</div>
      <span class="row"><button class="btn wh" data-plan-allow onclick={() => signIn(true)}>ALLOW PLAN USE</button><button class="btn" data-plan-usekey onclick={useKeyInstead}>USE AN API KEY INSTEAD</button></span>
    {/if}
    <div class="kv"><span></span><button class="btn danger" data-plan-signout onclick={() => saved && void a.signOut(saved)}>SIGN OUT</button></div>
  {:else}
    {#if a.signedOut && a.signedOut.conn === form?.id}
      {#if a.signedOut.confirmed}<div class="warn g" data-plan-signedout>Signed out. OpenAI confirmed the session is revoked.</div>
      {:else}<div class="warn" data-plan-signedout>Signed out here, but OpenAI didn't confirm the revoke. To be sure, disconnect wubl in ChatGPT settings.</div>{/if}
    {/if}
    <b class="h2">Use your ChatGPT plan</b>
    <p class="note">Run the agent on the usage included in your ChatGPT plan. wubl has no subscription or charges of its own. Your browser opens to sign in; wubl never sees your password.</p>
    {#if a.vaultState !== 'unlocked' && a.vaultMode === 'keystore'}
      <p class="bad" data-keystore-unavailable>Your keys can't be opened ({a.vaultUnavailable ?? 'this computer’s keystore gave no key'}). See KEYS.</p>
    {:else if a.vaultState !== 'unlocked'}
      <label class="kv"><span>{a.vaultState === 'off' ? 'PASSPHRASE' : '🔒 PASSPHRASE'}</span><input type="password" data-plan-pass autocomplete={a.vaultState === 'off' ? 'new-password' : 'current-password'}
        placeholder={a.vaultState === 'off' ? 'at least 8 characters' : 'to unlock your keys'} bind:value={pass} onkeydown={(e) => { stop(e); if (e.key === 'Enter') void signIn(); }} /></label>
      <p class="note">{a.vaultState === 'off' ? 'The ChatGPT sign-in is always encrypted: this passphrase protects it, and your API keys too. You need it again after the app restarts.' : 'Unlock your keys to keep the ChatGPT sign-in with them.'}</p>
    {/if}
    <ChatGPTButton onclick={() => signIn()} />
    <p class="note">The sign-in is kept encrypted with your other keys ({a.vaultMode === 'keystore' ? 'sealed by this computer’s keystore' : 'passphrase or passkey'}) in a file only you can read. Manage or limit wubl's usage in <b>ChatGPT settings → Usage</b>.{#if account} Signing in again reuses this registration ({account.email}).{/if}</p>
  {/if}
  {#if a.planError}<p class="bad" data-plan-error>{a.planError}</p>{/if}
{/snippet}

{#if a.view === 'edit' && form && prov}
  <div class="page" data-conn-form>
    <div class="ptop"><button class="bk" aria-label="Back" onclick={() => { a.editing = null; a.view = 'connections'; }}>←</button>{isNew ? 'NEW CONNECTION' : 'EDIT CONNECTION'}</div>
    <div class="sec">
      <label class="kv"><span>NAME</span><input data-name bind:value={form.name} spellcheck="false" onkeydown={stop} /></label>
      <label class="kv"><span>PROVIDER</span><select data-provider value={form.provider} onkeydown={stop} onchange={(e) => setProvider((e.currentTarget as HTMLSelectElement).value as ProviderId)}>
        {#each PROVIDERS as p (p.id)}<option value={p.id} disabled={!!p.signIn && !plan}>{p.signIn && !plan ? `${p.label} · desktop app` : p.label}</option>{/each}</select></label>
      {#if prov.signIn}
        {@render planBlock()}
      {:else}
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
      {#if modal}
        <div class="mlist" data-model-list>
          <span class="seg" data-model-filter>{#each [['all', 'ALL'], ['tools', 'TOOLS'], ['hears', 'HEARS'], ['sound', 'MAKES SOUND']] as [f, l] (f)}<button class:on={filter === f} data-filter={f} onclick={() => (filter = f as typeof filter)}>{l}</button>{/each}</span>
          <div class="ml">
            {#each shownModels.filter((i) => filter !== 'sound' || soundKindOf(i) !== 'speech') as i (i.id)}
              <button class="mi" class:on={form.model === i.id} data-model-item={i.id} onclick={() => form && (form.model = i.id)}><span class="mid">{i.id}</span><AgentCaps caps={capsOfInfo(i)} /></button>
            {:else}<p class="note">No models match.</p>{/each}
          </div>
          {#if speechCount}<p class="note" data-speech-count>+ {speechCount} text-to-speech models</p>{/if}
          {#if filter === 'sound'}<p class="note">MUSIC: songs and clips (Lyria, 30 s clip or a full song). SPEAKS: a voice. None of these make drum hits or instrument notes on demand.</p>{/if}
        </div>
      {/if}
      {#if view}
        <div class="kv" data-can><span>CAN</span><AgentCaps caps={view.caps} full /></div>
        {#if view.reported && info}
          <p class="note" data-caps-source>from <b>{prov.label}'s model list</b> · input {info.input.join(', ') || '?'} · output {info.output.join(', ') || '?'} · tools {info.tools === null ? '?' : info.tools ? '✓' : '✗'}</p>
        {:else}
          <p class="note" data-caps-source><b>{prov.label} doesn't report capabilities.</b> {sourceNotes}</p>
          {#each [['tools', 'TOOLS'], ['hears', 'HEARS']] as [k, l] (k)}
            {@const cur = form.caps?.[k as Cap] ?? 'auto'}
            <div class="kv"><span>{l}</span><span class="seg" data-cap-set={k}>{#each ['auto', 'yes', 'no'] as v (v)}<button class:on={cur === v} onclick={() => setCap(k as Cap, v as 'auto')}>{v.toUpperCase()}</button>{/each}</span></div>
          {/each}
          <p class="note">AUTO tries and remembers a refusal. A sub-agent role needs TOOLS to be yes or unknown; a sound role needs SPEAKS or MUSIC to be yes.</p>
        {/if}
        <div class="lbl">USE IT AS</div>
        <div class="roles" data-roles>
          <label class="ck"><input type="checkbox" checked disabled />chat agent</label>
          <label class="ck" class:dim={view.caps.tools === 'no'}><input type="checkbox" data-role-sub checked={!!form.roles?.sub} disabled={view.caps.tools === 'no'} onchange={(e) => setRoleDraft('sub', e.currentTarget.checked)} />sub-agent</label>
          <label class="ck" class:dim={!canSound(view.caps)}><input type="checkbox" data-role-sound checked={!!form.roles?.sound} disabled={!canSound(view.caps)} onchange={(e) => setRoleDraft('sound', e.currentTarget.checked)} />sound</label>
        </div>
        {#if kind}<p class="note" data-sound-kind>Sound from this model is <b>{KIND_LABEL[kind]}</b>. It is offered in SAMPLES › GENERATE for that, not for drums or instruments.</p>
        {:else}<p class="note">This model isn't known to make sound, so it can't be a sound provider.</p>{/if}
      {/if}
      {#if form.provider === 'anthropic'}
        <div class="kv"><span>EFFORT</span><span class="seg">{#each EFFORTS as ef (ef)}<button class:on={form.effort === ef} onclick={() => form && (form.effort = ef)}>{ef === 'medium' ? 'MED' : ef.toUpperCase()}</button>{/each}</span></div>
      {/if}
      <div class="kv" title="What the agent may attach for this model: spectrogram images, rendered audio. AUTO sends what the model is known to take and, when a model refuses media, sends a text note instead for the rest of the session."><span>MEDIA</span><span class="seg" data-media>{#each MEDIA_SETTINGS as m (m)}<button class:on={(form.media ?? 'auto') === m} onclick={() => form && (form.media = m)}>{MEDIA_LABEL[m]}</button>{/each}</span></div>
      <label class="kv"><span>ENDPOINT</span><input data-endpoint placeholder={prov.baseURL.replace(/^https?:\/\//, '') || 'https://your-server/v1'} value={form.baseURL} spellcheck="false" onkeydown={stop} oninput={(e) => form && (form.baseURL = (e.currentTarget as HTMLInputElement).value.trim())} /></label>
      <div class="kv"><span>COLOUR</span><span class="seg sw">{#each COLORS as c (c)}<button class:on={form.color === c} style:background={c} aria-label={`colour ${c}`} onclick={() => form && (form.color = c)}></button>{/each}</span></div>
      <div class="kv"><span class={test ? (test.ok ? 'ok' : 'bad') : ''} data-test-result>{test ? (test.ok ? `✓ ${test.text}` : test.text) : ''}</span><button class="btn" data-test onclick={fetchModels}>TEST</button></div>
      <p class="note">{#if prov.keyUrl}Get a key at {prov.keyUrl.replace(/^https:\/\//, '')}.{' '}{/if}The key is {a.vaultMode === 'keystore' ? 'sealed by this computer’s keystore' : a.vaultState === 'off' ? 'stored unencrypted' : 'encrypted'} in this {a.desktop ? 'app' : 'browser'}'s storage and sent only to <b>{form.baseURL || prov.baseURL || 'your endpoint'}</b>. Requests are billed to it.{#if form.provider === 'ollama'} Ollama must allow this origin (OLLAMA_ORIGINS).{/if}</p>
      {/if}
      {#if a.vaultState === 'locked' && a.vaultMode === 'keystore' && key?.trim()}
        <p class="bad" data-keystore-unavailable>Your keys can't be opened ({a.vaultUnavailable ?? 'this computer’s keystore gave no key'}), so a new key can't be saved. See KEYS.</p>
      {:else if a.vaultState === 'locked' && key?.trim()}
        <label class="kv"><span>🔒 PASSPHRASE</span><input type="password" data-form-pass placeholder="to encrypt this key" bind:value={pass} onkeydown={(e) => { stop(e); if (e.key === 'Enter') void save(); }} /></label>
      {/if}
      {#if error}<p class="bad" data-form-error>{error}</p>{/if}
      <div class="kv acts">
        {#if !isNew}
          {#if confirmDelete}<button class="btn danger" data-delete-yes onclick={() => { a.deleteConnection(form!.id); a.editing = null; a.view = 'connections'; }}>DELETE {form.name}?</button>
          {:else}<button class="btn danger" onclick={() => (confirmDelete = true)}>DELETE</button>{/if}
        {:else}<span></span>{/if}
        <span class="row"><button class="btn" onclick={() => { a.editing = null; a.view = 'connections'; }}>CANCEL</button>{#if !prov.signIn || saved}<button class="btn wh" data-save onclick={save}>SAVE</button>{/if}</span>
      </div>
    </div>
  </div>
{:else}
  <div class="page" data-conn-page>
    <div class="ptop"><button class="bk" aria-label="Back" onclick={() => (a.view = 'chat')}>←</button>CONNECTIONS<button class="btn r" data-conn-new onclick={() => a.newConnection()}>+ NEW</button></div>
    <div class="cards">
      {#if !plan}<p class="note pad" data-plan-web><b>ChatGPT plan</b> works in the wubl desktop app. Here, use a ChatGPT API key.</p>{/if}
      {#if !a.connections.length}<p class="note pad">No connections yet. A connection is a provider, its API key and a model. Add as many as you like, several per provider too.</p>{/if}
      {#each a.connections as c, i (c.id)}
        {@const s = a.status(c)}
        <div class="card" class:sel={c.id === a.active?.id} data-conn-card={c.name} role="button" tabindex="0"
          ondblclick={() => a.edit(c.id)} oncontextmenu={(e) => rowMenu(e, c)} onkeydown={(e) => { if (e.key === 'Enter') a.edit(c.id); }}>
          <div class="l1"><span class="dot" style:background={c.color}></span><span class="nm">{c.name}</span>
            <span class="r">{#if c.id === a.conns.def}<span title="Default for new conversations">★</span>{/if}<span class="tag {s}">{STATUS_LABEL[s]}</span>{#if i < 9}<span class="k">⌥{i + 1}</span>{/if}<button class="mini" aria-label={`${c.name} menu`} data-conn-menu onclick={(e) => rowMenu(e, c)}>⋯</button></span></div>
          <div class="l2">{line2(c)}</div>
          {#if true}
            {@const cv = a.capsOf(c)}
            <div class="l3" data-conn-caps><AgentCaps caps={cv.caps} />{#if cv.caps.tools !== 'yes' && canSound(cv.caps)}<span class="mut">sound only</span>{:else if !cv.reported && Object.values(cv.from).includes('unknown')}<span class="mut">{s === 'local' ? 'local · ' : ''}unknown</span>{/if}</div>
          {/if}
        </div>
      {/each}
    </div>
    <div class="foot">
      {#if a.vaultOpening}
        <span>KEYS · opening…</span>
      {:else if a.vaultMode === 'keystore'}
        <button class="lnk" data-keys-keystore onclick={() => (a.view = 'keys')}>KEYS · {a.vaultState === 'unlocked' ? 'sealed by this computer’s keystore' : 'the keystore gave no key'}</button>
      {:else if a.vaultState === 'off'}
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
  .tag.signin, .tag.noplan { color: var(--pink); border: 1px solid color-mix(in srgb, var(--pink) 50%, transparent); }
  .tag.desktop { color: var(--muted); border: 1px solid var(--line2); }
  .l3 { display: flex; align-items: center; gap: 6px; padding-left: 13px; flex-wrap: wrap; }
  .mut { color: var(--muted); font-size: 9.5px; font-weight: 500; margin-left: 4px; }
  .lbl { margin-top: 6px; font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .chk { display: flex; flex-direction: column; gap: 3px; }
  .roles { display: flex; gap: 10px; flex-wrap: wrap; }
  .ck { display: inline-flex; align-items: center; gap: 5px; font: 600 10.5px var(--mono); color: var(--text); }
  .ck.dim { opacity: 0.45; }
  .ck input { margin: 0; }
  .mlist { display: flex; flex-direction: column; gap: 4px; border: 1px solid var(--line2); border-radius: 3px; padding: 5px; background: var(--card); }
  .ml { display: flex; flex-direction: column; max-height: 176px; overflow: auto; }
  .mi { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 4px; border: 0; border-radius: 2px; background: none; color: var(--text); font: 600 10px var(--mono); text-align: left; min-height: 22px; }
  .mi:hover, .mi.on { background: var(--line2); }
  .mid { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .h2 { font: 700 13px var(--sans); color: var(--text); margin-top: 6px; }
  .wait { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 9px; margin-top: 30px; font: 700 12px var(--sans); }
  .spin { width: 22px; height: 22px; border-radius: 50%; border: 3px solid var(--line2); border-top-color: var(--orange); animation: spin 0.9s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  .warn { border: 1px solid color-mix(in srgb, var(--yellow) 50%, transparent); background: color-mix(in srgb, var(--yellow) 8%, transparent); border-radius: 3px; padding: 7px 8px; font-size: 10px; line-height: 1.45; }
  .warn.p { border-color: color-mix(in srgb, var(--pink) 55%, transparent); background: color-mix(in srgb, var(--pink) 8%, transparent); }
  .warn.g { border-color: color-mix(in srgb, var(--green) 45%, transparent); background: color-mix(in srgb, var(--green) 7%, transparent); }
</style>
