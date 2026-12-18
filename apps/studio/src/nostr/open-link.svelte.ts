/**
 * Opening an unlisted song from its link: the address bar (#unlisted=…) or FILE › Open link…. The link holds the song's
 * key, so it is taken out of the address bar at once and is never logged, stored or sent. Works signed out.
 */
import type { Store } from '../state.svelte.ts';
import { nostrClient } from './account.svelte.ts';
import type { TreeProgress } from './trees.ts';

export interface LinkProblem { title: string; text: string; action: 'paste' | 'retry' | 'close' }

/** What went wrong and what to do about it, in plain words. */
export function problemOf(r: { text: string; fault?: string }): LinkProblem {
  if (r.text === 'This link has no key') return { title: r.text, text: 'The end of the link is missing, so the song can’t be decrypted. Ask for the whole link, up to the last character.', action: 'paste' };
  if (r.fault === 'key') return { title: 'The key in this link is wrong', text: 'It does not open this song. The link may have been cut or changed on the way. Ask for it again.', action: 'paste' };
  if (/newer wubl/.test(r.text)) return { title: 'This song needs a newer wubl', text: 'It was shared in a format this version can’t read. Reload the page, or update the desktop app, then open the link again.', action: 'close' };
  const some = /^(\d+) of (\d+) files can’t be found: (.*)$/.exec(r.text);
  if (some) {
    const left = Number(some[2]) - Number(some[1]);
    return { title: `${some[1]} of ${some[2]} files can’t be found`, text: `${some[3]}. No server has all of their parts.${left ? ` The other ${left} files are kept here, so trying again only fetches what is missing.` : ''}`, action: 'retry' };
  }
  if (r.fault === 'missing') return { title: 'The song can’t be found', text: 'None of the relays and servers in this link has it right now. It may have been deleted, or they may be offline.', action: 'retry' };
  if (/not a link/.test(r.text)) return { title: 'This is not a link to an unlisted song', text: 'An unlisted link looks like https://wubl.one/app/#unlisted=…&k=…', action: 'paste' };
  if (r.fault) return { title: 'This song is damaged', text: `Its list of files is not valid, so nothing was opened. (${r.text})`, action: 'close' };
  return { title: 'The song could not be opened', text: r.text, action: 'retry' };
}

class OpenLink {
  open = $state(false);
  busy = $state(false);
  status = $state('');
  progress = $state.raw<TreeProgress | null>(null);
  /** Bytes per second since it started. */
  rate = $state(0);
  problem = $state.raw<LinkProblem | null>(null);
  private link = '';
  private stopper: AbortController | null = null;

  show() { this.open = true; if (!this.busy) this.problem = null; }
  /** Closing stops the download; finished parts stay for next time. */
  close() { this.stopper?.abort(); this.open = false; this.problem = null; this.link = ''; }
  another() { this.problem = null; this.link = ''; }
  retry(store: Store) { return this.start(store, this.link); }

  async start(store: Store, link: string) {
    if (this.busy || !link.trim()) return;
    this.link = link; this.open = true; this.busy = true; this.problem = null; this.progress = null; this.rate = 0; this.status = '';
    const stop = this.stopper = new AbortController(), began = performance.now();
    let own: { close(): void } | null = null;
    try {
      const [core, lib, samples, { NostrClient }] = await Promise.all([import('./open.ts'), import('../library.ts'), import('../samples.ts'), import('@wubl/nostr')]);
      let client = await nostrClient();
      // Signed out: a client for this one song. e2e builds may allow loopback servers; production never does.
      if (!client) own = client = new NostrClient(import.meta.env.MODE === 'e2e' && localStorage.getItem('wubl:e2e:loopback') ? { settings: { allowPrivateHints: true } } : {});
      const r = await core.openUnlisted(link, {
        client, signal: stop.signal, getSample: samples.getSample,
        openSong: async zip => lib.openedNote(await lib.openSongFile(store, zip)),
        progress: t => { this.status = t; },
        treeProgress: p => { this.progress = p; this.rate = Math.max(0, p.bytes - p.kept) / Math.max(0.5, (performance.now() - began) / 1000); },
      });
      if (stop.signal.aborted) return;
      if (r.ok) { store.flash(r.text); this.open = false; this.link = ''; } else this.problem = problemOf(r);
    } catch (e) {
      if (!stop.signal.aborted) this.problem = problemOf({ text: e instanceof Error ? e.message : String(e) });
    } finally { own?.close(); if (this.stopper === stop) { this.busy = false; this.stopper = null; } }
  }

  /** Take an unlisted link out of the address bar. Returns it, or null. */
  take(): string | null {
    if (!/^#unlisted=/.test(location.hash)) return null;
    const link = location.hash;
    history.replaceState(history.state, '', location.pathname + location.search);
    return link;
  }
}
export const openLink = new OpenLink();
