// Each dedicated worker needs its own instance, but can reuse the page's
// compiled code. A private reply port keeps this out of device and job traffic.
const request = 'wubl:engine-module';
let compiled: WebAssembly.Module | undefined;

type Initialize = (input?: { module_or_path: WebAssembly.Module }) => Promise<unknown>;

function fromPage(): Promise<WebAssembly.Module | undefined> {
  const { port1, port2 } = new MessageChannel();
  return new Promise(resolve => {
    const finish = (module?: WebAssembly.Module) => {
      clearTimeout(timer);
      port1.close();
      resolve(module);
    };
    // A worker loaded on its own can still fetch the static asset.
    const timer = setTimeout(finish, 1000);
    port1.onmessage = event => finish(event.data instanceof WebAssembly.Module ? event.data : undefined);
    port1.onmessageerror = () => finish();
    self.postMessage(request, { transfer: [port2] });
  });
}

/** The studio's Vite loader calls this once per realm. Unnamed standalone
 * workers use the same streaming download as a cold page. */
export async function initializeEngine(init: Initialize, module: () => WebAssembly.Module): Promise<void> {
  const page = typeof document !== 'undefined';
  const shared = !page && self.name.startsWith('wubl-') ? await fromPage() : undefined;
  await init(shared && { module_or_path: shared });
  if (page) compiled = module();
}

export function engineWorker(worker: Worker): Worker {
  if (!compiled) return worker;
  const reply = (event: MessageEvent) => {
    const port = event.ports[0];
    if (event.data !== request || !port) return;
    event.stopImmediatePropagation();
    worker.removeEventListener('message', reply, true);
    try {
      // The receiver closes its end after delivery. Closing here can make
      // Firefox discard a queued WebAssembly.Module with a messageerror.
      port.postMessage(compiled);
    } catch (error) {
      // Some agent clusters cannot clone Wasm code. Ask for the local asset.
      if (!(error instanceof DOMException && error.name === 'DataCloneError')) throw error;
      port.postMessage(null);
    }
  };
  worker.addEventListener('message', reply, true);
  return worker;
}
