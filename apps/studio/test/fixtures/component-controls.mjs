// Isolate the views from application startup. The full Studio exercises the
// actual registry, login, publishing queue and transport in separate journeys.
import { createRawSnippet, mount } from 'svelte';
import { emptyProject } from '@wubl/engine';
import { library } from '../../src/library.ts';
import { account, signInUi } from '../../src/nostr/account.svelte.ts';
import { DiscoverModel } from '../../src/nostr/discover.svelte.ts';
import { localProjectOf } from '../../src/nostr/feed-open.ts';
import { assetKey, unlistedKey } from '../../src/nostr/ledger.ts';
import { publishing } from '../../src/nostr/publishing.svelte.ts';
import { openSettings, settings } from '../../src/settings/live.svelte.ts';
import { choice, text } from '../../src/settings/types.ts';
import Discover from '../../src/ui/Discover.svelte';
import Pane from '../../src/ui/Pane.svelte';
import Settings from '../../src/ui/Settings.svelte';
import SignerPrompt from '../../src/ui/SignerPrompt.svelte';
import StateGlyph from '../../src/ui/StateGlyph.svelte';

const target = document.querySelector('main');

function registry() {
  // Both definitions are supported by the registry. Current defaults have
  // no text field or choice with more than five alternatives.
  settings.registry.register({
    id: 'midi', title: 'Port setup', help: 'Naming and channel filter', order: 999,
    settings: {
      alias: text({ label: 'Port name', help: 'A short name', default: 'Keys', max: 8 }),
      source: choice({ label: 'Input channel', help: 'Channel to listen on',
        options: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 }),
    },
  });
  openSettings('midi');
  mount(Settings, { target, props: { store: { overlay: 0 } } });
}

function panel() {
  const snippet = render => createRawSnippet(() => ({ render }));
  const props = {
    id: 'bottom', title: 'Editor', store: { focus: 'right' },
    views: [['steps', 'STEPS']], active: 'steps', onview() {},
    tools: snippet(() => '<button type="button">Zoom</button>'),
    children: snippet(() => '<section>Steps</section>'),
  };
  mount(Pane, { target, props });
}

function modifiedGlyph() {
  // The isolated page has no Studio theme. Supply the published ring colour.
  target.style.setProperty('--green', '#1FD18A');
  mount(StateGlyph, { target, props: { state: 'modified', label: true } });
  mount(StateGlyph, { target, props: { state: 'modified', size: 10 } });
}

function readOnly() {
  // A read-only session normally stops the queue. Supply a pending prompt
  // here to test its defensive UI without opening a session or signing.
  account.readOnly = true;
  account.method = 'readonly';
  window.decisions = [];
  publishing.prompts = [{
    request: { title: 'Save a song', entries: [{ kind: 33572, label: 'Song', detail: 'One event' }] },
    resolve: decision => window.decisions.push(decision),
  }];
  publishing.needsUnlock = true;
  window.wantsSignIn = () => signInUi.open;
  mount(SignerPrompt, { target });
}

function waiting() {
  localStorage.setItem('wubl:e2e:auto-resend-s', '2');
  account.method = 'remote';
  publishing.queue = { jobs: [{ id: 'save', stage: 'signing', entries: [{ signed: false }] }] };
  window.resends = [];
  publishing.resend = id => { window.resends.push(id); return true; };
  mount(SignerPrompt, { target });
}

function editions() {
  window.checkEditions = async () => {
    const { id } = await library.create(emptyProject('After midnight'));
    const key = assetKey.song(id);
    const listed = '33572:' + 'a'.repeat(64) + ':public';
    const unlisted = '33572:' + 'a'.repeat(64) + ':private';
    const resolve = async time => {
      publishing.ledger = {
        [key]: { coordinate: listed, publishedAt: time },
        [unlistedKey(key)]: { coordinate: unlisted, publishedAt: 200 },
      };
      return Promise.all([listed, unlisted].map(localProjectOf));
    };
    return { id, before: await resolve(100), after: await resolve(300) };
  };
}

function feedFormats() {
  // Simulate a newer feed recognizing a song format before this editor can
  // open it. The current catalog filter excludes unknown kinds.
  const song = (slot, kind, key) => ({
    slot, kind, key, revision: key, title: key, group: 'songs', subtitle: 'Song', createdAt: 1,
    trust: { kind: 'unknown', text: 'Unknown', n: 0 }, author: 'A', pubkey: 'a'.repeat(64), source: 'feed', score: 0,
  });
  DiscoverModel.prototype.connect = async function () {
    this.session = {
      discover: async (_, post) => post({
        ...this.view, order: Int32Array.of(0, 1),
        put: [song(0, 39999, 'future'), song(1, 33572, 'known')],
        counts: { ...this.view.counts, songs: 2, everything: 2 },
        progress: { ...this.view.progress, done: true },
      }),
      detail: async (_, post) => post(null),
      preview: async () => ({ kind: 'error', message: 'No waveform' }),
    };
    this.ready = true;
    this.setSource('global');
  };
  mount(Discover, { target, props: { store: { project: emptyProject('Discovery') } } });
}

const examples = { panel, registry, modifiedGlyph, readOnly, waiting, editions, feedFormats };
examples[location.search.slice(1)]();
