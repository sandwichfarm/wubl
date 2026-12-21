import { handleSinkMessage, SinkWorkerCore } from './sink-worker-core.ts';
import type { HostWorkerMessage } from './worker-protocol.ts';
const core = new SinkWorkerCore((message, transfer = []) => self.postMessage(message, {transfer}));
self.onmessage = ({ data }: MessageEvent<HostWorkerMessage>) => handleSinkMessage(core, data);
