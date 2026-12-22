/** Experimental combined runtime and sink: only a host-transferred control port is intercepted. */
import { startRuntimeWorker } from '@kehto/shell';

// MessagePort queues its own frames until bindSinkControl starts the port.
const pending: MessagePort[] = [];
let attach = (port: MessagePort) => { pending.push(port); };
// This is a private host→runtime link, not a napplet envelope or a pre-ACL observer.
self.addEventListener('message', (event: MessageEvent) => {
  const message = event.data;
  if (message?.t !== 'media-port' || message.name !== 'wubl-sink-control' || !(message.port instanceof MessagePort)) return;
  attach(message.port);
});
startRuntimeWorker(self as never);

const { bindSinkControl, SinkWorkerCore } = await import('./sink-worker-core.ts');
attach = control => {
  const core = new SinkWorkerCore((value, transfer = []) => control.postMessage(value, transfer));
  bindSinkControl(control, core);
};
for (const control of pending) attach(control);
pending.length = 0;
