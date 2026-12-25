import './audio/prepare-wasm.ts';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/800.css';
import './ui/global.css';
import { mount } from 'svelte';
import App from './ui/App.svelte';
import { demoProject } from './demo.ts';
import { starterProject } from './starter.ts';
import { loadProject } from './persist.ts';
import { ensureOpen } from './library.ts';
import { Store } from './state.svelte.ts';
import TooSmall from './gate/TooSmall.svelte';
import { untilFits } from './viewport.ts';
import { agentPanel } from './agent/state.svelte.ts';
import { setAddressCopies } from './library.ts';
import { installSettings } from './settings/bind.ts';

// Below the minimum viewport the studio isn't shown, and on a too-small screen it never even starts
// (no modules, no audio): the gate shows instead. It stays mounted and covers the studio again if the
// window later shrinks.
const gate = document.createElement('div');
document.body.append(gate);
mount(TooSmall, { target: gate });
await untilFits();

const frames = document.createElement('div');
frames.id = 'frames';
document.body.append(frames);

const saved = await loadProject();
// First run opens the demo song on the timeline. `?starter` opens the small session groove instead (the e2e suites use it).
const starter = new URLSearchParams(location.search).has('starter');
const store = new Store(saved ?? (starter ? starterProject() : demoProject()), frames);
if (!saved && !starter) store.usePreset('ARRANGE');
(window as unknown as { __wubl: Store }).__wubl = store;
// Kept settings go back into the studio before anything plays (settings/bind.ts).
installSettings(store);
// A save bundles a copy of each module the song loads by address: the one resolved this session, else the one
// kept here (from an earlier resolve or an opened song file), verified again. See Studio.resolveAddress.
setAddressCopies((address) => store.studio.addressCopy(address));
// The song on screen is always a project: the first run's song becomes one, a later run writes into the open one.
store.projectReady = ensureOpen(store).then(() => { store.saveState = 'saved'; }, () => { store.saveState = 'off'; });
mount(App, { target: document.getElementById('app')!, props: { store } });
void store.start().catch((e) => { store.status = `could not start audio: ${String(e)}`; });
// Connections the user turned on last time (WebMCP in the browser, the local MCP endpoint on desktop).
void agentPanel(store).restore();
