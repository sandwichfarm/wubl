<script lang="ts">
  /**
   * The prompt PUBLISH shows before sending under a restrictive licence (all rights reserved, no derivatives,
   * non-commercial). CHANGE LICENCE opens the picker in place; the choice is the song's licence (PROJECT INFO).
   */
  import { untrack } from 'svelte';
  import { licenseOf, termsLine } from '../licenses/catalogue.ts';
  import { enforcementNote, restrictive } from '../licenses/rules.ts';
  import LicensePicker from './LicensePicker.svelte';

  let { license, allowed, locked, onchange, onconfirm, oncancel }: {
    license: string; allowed?: (id: string) => boolean; locked?: string;
    onchange: (id: string) => void; onconfirm: () => void; oncancel: () => void;
  } = $props();
  const l = $derived(licenseOf(license));
  const strict = $derived(restrictive(license));
  const note = $derived(enforcementNote(license));
  let changing = $state(false);
  let go = $state<HTMLButtonElement>();
  $effect(() => { if (go && !changing) untrack(() => go!.focus()); });
  function pick(id: string) { changing = false; onchange(id); }
  function onkey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation();
    if (changing) changing = false; else oncancel();
  }
</script>

<div class="veil" role="presentation" onpointerdown={oncancel}></div>
<div class="ask" role="alertdialog" aria-label="Licence enforcement" tabindex="-1" onkeydown={onkey} data-license-confirm={license}>
  <span class="lb">Before you publish</span>
  {#if strict}<p><b>{note.lead}</b> {note.text}</p>{:else}<p><b>{l.short}:</b> {termsLine(l)}.</p>{/if}
  <div class="under">
    <span class="dim">Publishing under</span>
    {#if changing}
      <LicensePicker inline startOpen value={license} {allowed} {locked} label="Change licence" onchange={pick} />
    {:else}
      <b>{l.short}</b>{#if l.url}<a href={l.url} target="_blank" rel="noopener noreferrer">TEXT ↗</a>{/if}
      {#if !locked}<button class="chg" onclick={() => (changing = true)} data-license-confirm-change>CHANGE LICENCE</button>{/if}
    {/if}
  </div>
  <div class="two">
    <button class="go" bind:this={go} onclick={onconfirm} data-license-confirm-go>PUBLISH UNDER {l.short.toUpperCase()}</button>
    <button class="btn" onclick={oncancel} data-license-confirm-back>BACK</button>
  </div>
</div>

<style>
  .veil { position: absolute; inset: 0; z-index: 5; background: rgba(0, 0, 0, 0.55); }
  .ask { position: absolute; z-index: 6; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 440px; display: flex; flex-direction: column; gap: 10px;
    padding: 16px 18px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  p { margin: 0; font: 13px/1.5 var(--sans); color: #c9c9d2; }
  p b { color: var(--text); }
  .under { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font: 12px var(--sans); color: var(--text); }
  .dim { color: var(--muted); }
  a { font: 700 9px var(--mono); letter-spacing: 0.08em; color: var(--muted); text-decoration: none; }
  a:hover { color: var(--text); }
  .chg { margin-left: auto; height: 24px; padding: 0 10px; border: 1px solid var(--line2); border-radius: 3px; background: none; color: var(--text); font: 800 9px var(--mono); letter-spacing: 0.08em; cursor: pointer; }
  .two { display: flex; gap: 8px; margin-top: 4px; }
  .go, .btn { border-radius: 3px; font: 800 10px var(--mono); cursor: pointer; padding: 0 12px; height: 32px; }
  .go { flex: 1; border: 0; background: var(--orange); color: var(--ground); }
  .btn { border: 1px solid var(--line2); background: none; color: var(--text); }
</style>
