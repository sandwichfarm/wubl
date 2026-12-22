import type { HostWorkerMessage } from './worker-protocol.ts';

// Worker messages may be dispatched while the slot library instantiates its Wasm.
// Retain the transferred ports and buffers, then switch to direct dispatch.
const pending: HostWorkerMessage[] = [];
self.onmessage = ({ data }: MessageEvent<HostWorkerMessage>) => pending.push(data);
const { handleSinkMessage, SinkWorkerCore } = await import('./sink-worker-core.ts');
const core = new SinkWorkerCore((message, transfer = []) => self.postMessage(message, {transfer}));
self.onmessage = ({ data }: MessageEvent<HostWorkerMessage>) => handleSinkMessage(core, data);
for (const data of pending) handleSinkMessage(core, data);
pending.length = 0;
