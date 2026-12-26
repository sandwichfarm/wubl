/** Kehto owns historical registrations. The host transfers standalone endpoints over a private control link. */
import { dedicatedWorkerScope, startRuntimeWorker } from '@kehto/shell';
import type { SinkWorkerCore } from './sink-worker-core.ts';

// Install the runtime listener before loading the Wasm slot implementation.
// The runtime replays early host ports and MessagePort queues their messages.
startRuntimeWorker(dedicatedWorkerScope(), async context => {
  const [worker, devices] = await Promise.all([import('./sink-worker-core.ts'), import('./runtime-device-flows.ts')]);
  const flows = devices.createRuntimeDeviceFlows();
  let core: SinkWorkerCore | undefined;
  let disconnect: (() => void) | undefined;
  flows.chainResult = (id, channel, payload, validated) => core?.result(id, channel, payload, validated);
  flows.chainFailure = (id, channel, reason) => core?.failure(id, channel, reason);
  flows.chainRetire = channel => core?.retire(channel);
  context.onMediaPort((name, port) => {
    if (name === 'wubl-device-control') flows.attach(port);
    if (name !== 'wubl-sink-control') return;
    // Drop old jobs before a replacement can accept render replies.
    disconnect?.();
    core = new worker.SinkWorkerCore((value, transfer = []) => port.postMessage(value, transfer), flows);
    disconnect = worker.bindSinkControl(port, core);
  });
  return { services: { flow: flows.service }, onNappletBound: flows.bound };
});
