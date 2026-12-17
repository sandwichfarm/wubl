<script lang="ts">
  /**
   * An agent reply as markdown. The text is parsed to a tree (agent/markdown.ts) and drawn with Svelte elements,
   * so everything in it is escaped text: no {@html}, no innerHTML. Links open outside the studio (a new tab; the
   * desktop app hands them to the system browser).
   */
  import { parse, type Block, type Inline } from '../agent/markdown.ts';
  import { copyText } from './clipboard.ts';

  let { text }: { text: string } = $props();
  const tree = $derived(parse(text));
  /** The code block last copied (by its text), and whether that worked. */
  let copied = $state<{ code: string; ok: boolean } | null>(null);

  async function copyCode(code: string) {
    const ok = await copyText(code);
    const mark = { code, ok };
    copied = mark;
    setTimeout(() => { if (copied === mark) copied = null; }, 1500);
  }
</script>

{#snippet inl(nodes: readonly Inline[])}{#each nodes as n, k (k)}{#if n.t === 'text'}{n.v}{:else if n.t === 'br'}<br />{:else if n.t === 'code'}<code>{n.v}</code>{:else if n.t === 'b'}<strong>{@render inl(n.c)}</strong>{:else if n.t === 'i'}<em>{@render inl(n.c)}</em>{:else if n.t === 's'}<s>{@render inl(n.c)}</s>{:else if n.t === 'a'}<a href={n.href} target="_blank" rel="noopener noreferrer nofollow" title={n.href}>{@render inl(n.c)}</a>{/if}{/each}{/snippet}

{#snippet blocks(bs: readonly Block[])}
  {#each bs as b, k (k)}
    {#if b.t === 'p'}<p>{@render inl(b.c)}</p>
    {:else if b.t === 'h'}<svelte:element this={`h${Math.min(6, b.level + 2)}`} class="h h{b.level}">{@render inl(b.c)}</svelte:element>
    {:else if b.t === 'code'}
      <div class="pre" data-code>
        <pre><code>{b.text}</code></pre>
        <button class="cc" class:shown={copied?.code === b.text} title="Copy this code" data-copy-code onclick={() => copyCode(b.text)}>{b.lang ? `${b.lang} · ` : ''}{copied?.code === b.text ? (copied.ok ? 'COPIED' : 'COPY FAILED') : 'COPY'}</button>
      </div>
    {:else if b.t === 'list'}
      {#if b.ordered}
        <ol start={b.start}>{#each b.items as it, j (j)}<li class:task={it.task !== null}>{#if it.task !== null}<span class="box" class:on={it.task} aria-label={it.task ? 'done' : 'not done'}>{it.task ? '✓' : ''}</span>{/if}{@render blocks(it.c)}</li>{/each}</ol>
      {:else}
        <ul>{#each b.items as it, j (j)}<li class:task={it.task !== null}>{#if it.task !== null}<span class="box" class:on={it.task} aria-label={it.task ? 'done' : 'not done'}>{it.task ? '✓' : ''}</span>{/if}{@render blocks(it.c)}</li>{/each}</ul>
      {/if}
    {:else if b.t === 'quote'}<blockquote>{@render blocks(b.c)}</blockquote>
    {:else if b.t === 'hr'}<hr />
    {:else if b.t === 'table'}
      <div class="tw"><table>
        <thead><tr>{#each b.head as c, j (j)}<th style:text-align={b.align[j]}>{@render inl(c)}</th>{/each}</tr></thead>
        <tbody>{#each b.rows as r, j (j)}<tr>{#each r as c, m (m)}<td style:text-align={b.align[m]}>{@render inl(c)}</td>{/each}</tr>{/each}</tbody>
      </table></div>
    {/if}
  {/each}
{/snippet}

<div class="md">{@render blocks(tree)}</div>

<style>
  .md { display: flex; flex-direction: column; gap: 6px; min-width: 0; overflow-wrap: anywhere; }
  .md :global(p) { margin: 0; }
  .md :global(.h) { margin: 4px 0 0; font-family: var(--sans); color: var(--text); line-height: 1.3; }
  .md :global(.h1) { font-size: 15px; }
  .md :global(.h2) { font-size: 13.5px; }
  .md :global(.h3), .md :global(.h4), .md :global(.h5), .md :global(.h6) { font-size: 12px; }
  .md :global(strong) { color: var(--text); font-weight: 700; }
  .md :global(code) { font-family: var(--mono); font-size: 10.5px; background: #1C1C22; border-radius: 2px; padding: 0 3px; color: #E8E8EE; }
  .md :global(a) { color: var(--blue); text-decoration: underline; text-underline-offset: 2px; }
  .md :global(a:hover) { color: var(--text); }
  .md :global(ul), .md :global(ol) { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 2px; }
  .md :global(li > .md), .md :global(li) > :global(p) { margin: 0; }
  .md :global(li.task) { list-style: none; position: relative; }
  .md :global(li .box) { position: absolute; left: -16px; top: 3px; width: 10px; height: 10px; border: 1px solid var(--line2); border-radius: 2px; font-size: 8px; line-height: 10px; text-align: center; color: var(--ground); }
  .md :global(li .box.on) { background: var(--green); border-color: var(--green); }
  .md :global(blockquote) { margin: 0; padding: 0 0 0 8px; border-left: 2px solid var(--line2); color: var(--soft); display: flex; flex-direction: column; gap: 6px; }
  .md :global(hr) { border: 0; border-top: 1px solid var(--line2); margin: 2px 0; width: 100%; }
  .pre { position: relative; }
  .pre pre { margin: 0; background: #0B0B0E; border: 1px solid var(--line); border-radius: 3px; padding: 6px 8px; overflow-x: auto; white-space: pre; }
  .pre pre code { background: none; padding: 0; font-size: 10.5px; line-height: 1.45; color: #D6D6DE; }
  .cc { position: absolute; top: 3px; right: 3px; border: 1px solid var(--line2); border-radius: 2px; background: var(--card); color: var(--muted); font: 700 8.5px var(--mono); letter-spacing: 0.06em; padding: 2px 5px; opacity: 0; transition: opacity 0.12s; }
  .pre:hover .cc, .cc:focus-visible, .cc.shown { opacity: 1; }
  .cc:hover { color: var(--text); }
  .tw { overflow-x: auto; max-width: 100%; }
  .md :global(table) { border-collapse: collapse; font-size: 11px; }
  .md :global(th), .md :global(td) { border: 1px solid var(--line2); padding: 3px 6px; vertical-align: top; }
  .md :global(th) { background: #15151A; color: var(--text); font-weight: 700; }
</style>
