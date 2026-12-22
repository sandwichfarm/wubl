<script lang="ts">
  /**
   * PROFILE (⌘⇧Y): one page for you and for anyone else. Their identity on the left, then sections: OVERVIEW (the
   * latest note and article, then projects), PROJECTS, and more to come. Sections are a list, so a new one is a row in
   * SECTIONS and a component.
   */
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { account, openSignIn } from '../nostr/account.svelte.ts';
  import { openDiscover } from '../nostr/discover.svelte.ts';
  import { closeProfile, openProfile, PersonModel, profileUi, pubkeyOf } from '../nostr/person.svelte.ts';
  import { projectRows } from '../nostr/profile-projects.ts';
  import { lastSongKey } from '../nostr/ledger.ts';
  import { publishing } from '../nostr/publishing.svelte.ts';
  import { library } from '../library.ts';
  import type { ProjectInfo } from '../projects.ts';
  import ProfileCard from './ProfileCard.svelte';
  import ProfileLatest from './ProfileLatest.svelte';
  import ProfileProjects from './ProfileProjects.svelte';
  import ProfileActivity from './ProfileActivity.svelte';

  let { store }: { store: Store } = $props();

  type Section = 'overview' | 'projects' | 'activity';
  const SECTIONS: { id: Section; label: string; soon?: true }[] = [
    { id: 'overview', label: 'OVERVIEW' }, { id: 'projects', label: 'PROJECTS' }, { id: 'activity', label: 'ACTIVITY' },
  ];
  let section = $state<Section>('overview');
  const m = new PersonModel();
  let root: HTMLDivElement;
  let ask = $state('');
  let askBad = $state(false);
  let local = $state.raw<ProjectInfo[]>([]);

  const view = $derived(m.view);
  const own = $derived(!profileUi.pubkey || m.own);
  const rows = $derived(projectRows(own, view?.songs ?? [], own ? local : [], (id) => ({
    state: publishing.projectState(id), coordinate: publishing.ledger[lastSongKey(id, publishing.ledger)]?.coordinate,
  })));
  const reading = $derived(view ? (!view.lists.done ? view.lists : view.latest) : null);

  async function go(e: Event) {
    e.preventDefault();
    const pk = await pubkeyOf(ask);
    askBad = !pk;
    if (pk) { ask = ''; openProfile(pk, profileUi.back); }
  }
  function back() { closeProfile(); openDiscover(); }
  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeProfile(); return; }
    // Keep studio keys (SPACE, Q W E R, piano keys) out of the studio, and out of DISCOVER underneath.
    e.stopPropagation();
  }

  // Whose page: the one asked for, else the account (it follows sign-in and sign-out).
  $effect(() => { const pk = profileUi.pubkey; account.pubkey; untrack(() => { section = 'overview'; void m.show(pk); }); });
  $effect(() => { if (own && account.pubkey) void library.list('').then((l) => { local = l; }); });
  onMount(() => { root?.focus(); });
  onDestroy(() => m.close());
</script>

<div class="profile" role="dialog" aria-label="Profile" tabindex="-1" bind:this={root} onkeydown={onkey} onkeyup={(e) => e.stopPropagation()} data-profile={m.pubkey ?? ''} data-own={own}>
  <div class="bar">
    <span class="title">PROFILE</span><span class="kb">⌘⇧Y</span>
    {#if profileUi.back === 'discover'}<button class="sec" onclick={back} data-profile-back>← DISCOVER</button>{:else if own && m.pubkey}<span class="you">● YOU</span>{/if}
    <form class="search" onsubmit={go}>
      <label class="sr" for="profile-ask">Open a profile</label>
      <input id="profile-ask" bind:value={ask} oninput={() => { askBad = false; }} placeholder="open a profile: npub or nprofile" class:bad={askBad} autocomplete="off" spellcheck="false" data-profile-ask />
    </form>
    {#if askBad}<span class="bad-note">not an npub</span>{/if}
    {#if reading}
      <span class="prog" data-profile-progress data-done={view?.latest.done}>{reading.relays} {reading.relays === 1 ? 'RELAY' : 'RELAYS'} · {reading.answered} ANSWERED</span>
      <span class="dot" class:busy={!view?.latest.done}></span>
    {/if}
    <button class="x" aria-label="Close" onclick={closeProfile}>✕</button>
  </div>

  {#if !m.pubkey}
    <div class="out" data-profile-signed-out>
      <span class="ring"></span>
      <b>No account here</b>
      <span class="dim">Sign in to see what you’ve published.</span>
      <button class="pri" onclick={openSignIn} data-profile-signin>SIGN IN</button>
      <span class="dim small">Someone else’s profile still opens signed out: paste their npub above.</span>
    </div>
  {:else}
    <div class="grid">
      <ProfileCard model={m} {own} {view}>
        <nav class="sections" aria-label="Sections">
          <span class="lb">Sections</span>
          {#each SECTIONS as s (s.id)}
            <button class="kind" class:on={section === s.id} disabled={s.soon} onclick={() => { section = s.id; }} data-profile-section={s.id}>
              <span>{s.label}</span><span class="n">{s.soon ? 'soon' : s.id === 'projects' ? rows.length : ''}</span>
            </button>
          {/each}
        </nav>
      </ProfileCard>
      {#if section === 'activity'}
        {#key m.pubkey}<ProfileActivity {store} pubkey={m.pubkey} />{/key}
      {:else}
        <ProfileProjects {store} model={m} {rows} {own} full={section === 'projects'}>
          {#if section === 'overview' && view}<ProfileLatest {view} />{/if}
        </ProfileProjects>
      {/if}
    </div>
  {/if}
</div>

<style>
  .profile { position: fixed; inset: 0; z-index: 39; background: var(--ground); color: var(--text); display: flex; flex-direction: column; outline: none; font-family: var(--sans); }
  .bar { height: 40px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 14px; background: var(--panel); border-bottom: 1px solid var(--line); font-family: var(--mono); }
  .title { font: 800 13px var(--mono); }
  .kb { font-size: 10px; color: var(--muted); }
  .you { font: 700 10px var(--mono); letter-spacing: 0.12em; color: var(--green); }
  .search { flex: 1; min-width: 0; max-width: 420px; display: flex; }
  .sr { position: absolute; left: -9999px; }
  .search input { flex: 1; height: 26px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 12px var(--mono); padding: 0 8px; }
  .search input.bad { border-color: var(--pink); }
  .bad-note { font-size: 10px; color: var(--pink); }
  .prog { margin-left: auto; font-size: 10px; color: var(--muted); white-space: nowrap; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); flex-shrink: 0; }
  .dot.busy { background: var(--blue); }
  .x { margin-left: auto; background: none; border: 0; color: var(--muted); font-size: 14px; cursor: pointer; }
  .prog + .dot + .x { margin-left: 0; }
  .x:hover { color: var(--text); }
  .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: clamp(260px, 21vw, 320px) minmax(0, 1fr) clamp(320px, 26vw, 380px); }
  .sections { display: flex; flex-direction: column; gap: 6px; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .kind { display: flex; justify-content: space-between; height: 28px; align-items: center; padding: 0 8px; border-radius: 3px; border: 1px solid var(--line); background: transparent; color: var(--text); font: 700 11px var(--mono); cursor: pointer; }
  .kind.on { border-color: var(--text); background: #1c1c22; }
  .kind:disabled { color: var(--muted); cursor: default; }
  .kind .n { color: var(--muted); font-weight: 400; }
  .out { margin: 80px auto; width: min(420px, 90vw); display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }
  .out b { font-size: 24px; }
  .ring { width: 64px; height: 64px; border-radius: 50%; border: 1px dashed var(--line2); }
  .dim { color: #c9c9d2; font-size: 14px; }
  .small { font: 10px/1.5 var(--mono); color: var(--muted); }
  .pri, .sec { height: 30px; padding: 0 12px; border-radius: 3px; font: 800 11px var(--mono); cursor: pointer; }
  .pri { border: 0; background: var(--text); color: var(--ground); }
  .sec { border: 1px solid var(--line2); background: none; color: var(--text); height: 26px; }
</style>
