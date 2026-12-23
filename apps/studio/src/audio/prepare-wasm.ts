// Consume requests started in the document head. Development builds and
// hosts that block inline scripts still fetch both files here.
import { prepareEngine } from '@wubl/engine/worker';
import { fitsNow } from '../viewport.ts';
import { prepareMixer } from './worklet.ts';

interface StartupScript extends HTMLScriptElement {
  downloads?: { engine: Promise<Response>; mixer?: Promise<Response> };
}

function prepare() {
  const script = document.querySelector<StartupScript>('script[data-wubl-wasm]');
  prepareEngine(script?.downloads?.engine);
  if (!window.wublAudio && fitsNow()) prepareMixer(script?.downloads?.mixer);
  if (script) delete script.downloads;
}

prepare();
