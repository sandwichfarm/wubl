import { SinkWorkerCore } from './sink-worker-core.ts';
import type { HostWorkerMessage } from './worker-protocol.ts';
const core = new SinkWorkerCore((message, transfer = []) => self.postMessage(message, {transfer}));
self.onmessage = ({ data }: MessageEvent<HostWorkerMessage>) => {
  switch (data.t) {
    case 'attach': core.attach(data.sink, data.port); break;
    case 'mixer': core.attachMixer(data.port, data.transfer); break;
    case 'send': core.send(data.sink, data.message); break;
    case 'chain': core.start(data.id, data.stages, data.block); break;
    case 'retire': core.retire(data.sink, data.channel); break;
    case 'cancel': core.cancel(data.track); break;
    case 'cancelJobs': core.cancelJobs(data.ids); break;
    case 'confirmSlow': core.confirmSlow(data.id, data.stage); break;
    case 'ping': core.ping(data.id); break;
    case 'watch': core.attachLiveness(data.port); break;
  }
};
