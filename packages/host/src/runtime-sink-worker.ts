/** Experimental combined runtime and sink: only a host-transferred control port is intercepted. */
import { startRuntimeWorker } from '@kehto/shell';
import { bindSinkControl, SinkWorkerCore } from './sink-worker-core.ts';

// This is a private host→runtime link, not a napplet envelope or a pre-ACL observer.
self.addEventListener('message', (event: MessageEvent) => {
  const message = event.data;
  if (message?.t !== 'media-port' || message.name !== 'wubl-sink-control' || !(message.port instanceof MessagePort)) return;
  const control = message.port;
  const core = new SinkWorkerCore((value, transfer = []) => control.postMessage(value, transfer));
  bindSinkControl(control, core);
});
startRuntimeWorker(self as never);
