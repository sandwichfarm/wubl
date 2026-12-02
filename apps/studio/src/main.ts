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
import { Store } from './state.svelte.ts';

const frames = document.createElement('div');
frames.id = 'frames';
document.body.append(frames);

const saved = await loadProject();
// First run opens the demo song on the timeline. `?starter` opens the small session groove instead (the e2e suites use it).
const starter = new URLSearchParams(location.search).has('starter');
const store = new Store(saved ?? (starter ? starterProject() : demoProject()), frames);
if (!saved && !starter) store.usePreset('ARRANGE');
(window as unknown as { __wubl: Store }).__wubl = store;
mount(App, { target: document.getElementById('app')!, props: { store } });
void store.start().catch((e) => { store.status = `could not start audio: ${String(e)}`; });
