import { fixture } from './device-binding.ts';
import { afterEach, vi } from 'vitest';
import { DeviceHost } from '../src/index.ts';
import { createRuntimeDeviceFlows } from '../src/runtime-device-flows.ts';
import { bindSinkControl, SinkWorkerCore } from '../src/sink-worker-core.ts';

const ports: MessagePort[] = [];

afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

function attach(port: MessagePort, flows?: ReturnType<typeof createRuntimeDeviceFlows>) {
  ports.push(port);
  const core = new SinkWorkerCore((data, transfer = []) => port.postMessage(data, transfer), flows);
  if (flows) {
    flows.chainResult = (id, channel, payload, validated) => core.result(id, channel, payload, validated);
    flows.chainFailure = (id, channel, reason) => core.failure(id, channel, reason);
    flows.chainRetire = channel => core.retire(channel);
  }
  bindSinkControl(port, core);
}

export function start(place: 'main' | 'sink' | 'combined') {
  fixture.worker = place === 'combined';
  const flows = fixture.native = createRuntimeDeviceFlows();
  fixture.attach.mockImplementation((_, name, port) => {
    if (name === 'wubl-sink-control') return attach(port, flows);
    ports.push(port);
    flows.attach(port);
  });
  vi.stubGlobal('Worker', class {
    constructor() {
      const pair = new MessageChannel();
      attach(pair.port2);
      ports.push(pair.port1);
      return Object.assign(pair.port1, { terminate: () => pair.port1.close() });
    }
  });
  return new DeviceHost(document.createElement('main'), { sinkWorker: place !== 'main', runtimeWorker: fixture.worker });
}
