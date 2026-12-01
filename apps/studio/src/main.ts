import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/800.css';
import './ui/global.css';
import { mount } from 'svelte';
import App from './ui/App.svelte';
import { demoProject } from './demo.ts';
import { loadProject } from './persist.ts';
import { Store } from './state.svelte.ts';

const frames = document.createElement('div');
frames.id = 'frames';
document.body.append(frames);

const saved = await loadProject();
const store = new Store(saved ?? demoProject(), frames);
(window as unknown as { __wubl: Store }).__wubl = store;
mount(App, { target: document.getElementById('app')!, props: { store } });
void store.start().catch((e) => { store.status = `could not start audio: ${String(e)}`; });
