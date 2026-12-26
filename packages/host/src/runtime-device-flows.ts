/** This host control port is never transferred to a guest. */
import type { FlowBinding } from './flow-processor.ts';
import type { SampleChunk } from './device-samples.ts';
import { DeviceFlows, type DeviceNotice, type DeviceTransport, type RenderControl } from './device-flow.ts';
import { handOff, record } from './device-payload.ts';
import { ownedBuffer } from './pcm.ts';

type Command =
  | RenderControl
  | { t: 'bindFlow'; binding: FlowBinding }
  | { t: 'upload'; channel: string; chunk?: SampleChunk }
  | { t: 'device'; channel: string; payload: unknown }
  | { t: 'reopen'; channel: string }
  | { t: 'close'; channel: string };
type RuntimeNotice = DeviceNotice | { t: 'disconnected' };

export class RuntimeDeviceClient implements DeviceTransport {
  readonly remote = true;
  private disconnected = false;
  constructor(private readonly port: MessagePort, receive: (notice: DeviceNotice) => void, failed: (reason: string) => void) {
    const stop = () => {
      if (this.disconnected) return;
      this.dispose();
      failed('runtime device control closed');
    };
    port.onmessage = ({ data }: MessageEvent<RuntimeNotice>) => {
      if (this.disconnected) return;
      if (data.t === 'disconnected') stop();
      else receive(data);
    };
    port.onmessageerror = stop;
    port.addEventListener('close', stop, { once: true });
    port.start();
  }

  dispose() {
    if (this.disconnected) return;
    this.disconnected = true;
    this.port.close();
  }

  bindFlow(binding: FlowBinding) {
    if (this.disconnected) throw new Error('device runtime unavailable');
    this.port.postMessage({ t: 'bindFlow', binding } satisfies Command, [binding.port]);
  }

  upload(channel: string, chunk?: SampleChunk) {
    const buffer = chunk?.data.buffer;
    this.port.postMessage({ t: 'upload', channel, chunk } satisfies Command, buffer instanceof ArrayBuffer ? [buffer] : []);
  }

  send(channel: string, payload: unknown, handOffInput: boolean | ArrayBuffer[] = false) {
    if (this.disconnected) throw new Error('device runtime unavailable');
    const buffer = handOffInput === true ? handOff(payload) : undefined;
    const transfer = Array.isArray(handOffInput) ? handOffInput : buffer ? [buffer] : [];
    this.port.postMessage({ t: 'device', channel, payload } satisfies Command, transfer);
  }

  cancel() { /* the combined chain worker cancels its own outstanding pull */ }
  control(message: RenderControl) { this.port.postMessage(message); }
  close(channel: string) { this.port.postMessage({ t: 'close', channel } satisfies Command); }
  reopen(channel: string) {
    if (this.disconnected) throw new Error('device runtime unavailable');
    this.port.postMessage({ t: 'reopen', channel } satisfies Command);
  }
}

export function createRuntimeDeviceFlows() {
  let port: MessagePort | undefined;
  const notify = (notice: DeviceNotice) => {
    if (!port) return;
    const block = notice.t === 'block' || (notice.t === 'message' && notice.t0 !== undefined);
    const buffer = block ? ownedBuffer(record(notice.payload)?.pcm) : undefined;
    port.postMessage(notice, buffer ? [buffer] : []);
  };
  const flows = new DeviceFlows(notify);
  const { bound } = flows;
  // Keep only authenticated frame registrations until startup has a consumer.
  // An early guest cannot fill a queue with signals or blocks.
  const waiting = new Map<string, Parameters<typeof bound>[1]>();
  const bind = (...args: Parameters<typeof bound>) => {
    if (port) bound(...args);
    else waiting.set(...args);
  };
  const disconnect = (control: MessagePort) => {
    if (control !== port) return;
    port = undefined;
    // The sink can still answer pings. Tell the owner of the device handles
    // explicitly, since closing a browser port may leave its peer unaware.
    try { control.postMessage({ t: 'disconnected' } satisfies RuntimeNotice); }
    catch { /* An unusable old port must not prevent cleanup or replacement. */ }
    control.close();
    flows.closeAll();
  };
  const attach = (control: MessagePort) => {
    if (port) disconnect(port);
    port = control;
    control.addEventListener('close', () => disconnect(control), { once: true });
    control.onmessageerror = () => disconnect(control);
    control.onmessage = ({ data }: MessageEvent<Command>) => {
      if (control !== port) return;
      if (data.t === 'bindFlow') flows.bindFlow(data.binding);
      if (data.t === 'upload') flows.upload(data.channel, data.chunk);
      if (data.t === 'device') flows.sendFromHost(data.channel, data.payload);
      if (data.t === 'callerTimed' || data.t === 'cancelOffline') flows.control(data);
      if (data.t === 'close') flows.close(data.channel);
      if (data.t === 'reopen') {
        try { flows.reopen(data.channel); }
        catch (e) { notify({ t: 'closed', channel: data.channel, reason: String(e) }); }
      }
    };
    control.start();
    for (const [windowId, environment] of waiting) bound(windowId, environment);
    waiting.clear();
  };
  return Object.assign(flows, { attach, bound: bind });
}
