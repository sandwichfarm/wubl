<script lang="ts">
  /**
   * PUBLISH › LICENCE: what this goes out under, changeable here (it is the song's PROJECT INFO licence), with the
   * one line the song it came from adds. EVERYTHING OF MINE has no song: it uses the default from SETTINGS › SHARING.
   */
  import { licenseOf, termsLine } from '../licenses/catalogue.ts';
  import type { OriginRule } from '../licenses/rules.ts';
  import LicensePicker from './LicensePicker.svelte';

  let { license, rule, mine, own, onchange }: {
    license: string; rule: OriginRule | null; mine: boolean;
    /** The song names its own licence (else it is the default). */
    own: boolean; onchange: (id: string) => void;
  } = $props();
  const l = $derived(licenseOf(license));
</script>

<span class="lb">Licence</span>
<div class="lic" data-nostr-publish-license={license}>
  {#if mine}
    <span class="cur"><b>{l.short}</b>{#if l.url}<a href={l.url} target="_blank" rel="noopener noreferrer">TEXT ↗</a>{/if}</span>
    <span class="dim">your default (SETTINGS › SHARING); samples that say otherwise keep theirs</span>
  {:else}
    <LicensePicker value={license} allowed={rule?.allowed} locked={rule?.lockedTo ? `${rule.note}: set by the song this came from` : undefined} {onchange} />
    <span class="dim">{termsLine(l)}{own ? '' : ' · your default'} · on every event and in every sample</span>
  {/if}
  {#if rule?.blocked}<span class="line" data-nostr-license-blocked title={rule.blocked}><b class="tag no">NOT YOURS</b>{rule.blocked}</span>
  {:else if rule?.note}<span class="line" data-nostr-license-rule><b class="tag">FROM</b>{rule.note}</span>{/if}
</div>

<style>
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .lic { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .cur { display: inline-flex; gap: 8px; align-items: baseline; font: 11px var(--mono); color: var(--text); }
  .cur a { font: 700 9px var(--mono); color: var(--muted); text-decoration: none; }
  .dim { font: 10px/1.4 var(--mono); color: var(--muted); }
  .line { display: flex; gap: 6px; align-items: baseline; font: 10px/1.4 var(--mono); color: var(--muted); }
  .tag { font: 700 8px var(--mono); letter-spacing: 0.1em; color: var(--orange); white-space: nowrap; }
  .tag.no { color: var(--pink); }
</style>
