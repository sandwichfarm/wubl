import {
  checkHello, checkReport, decodePcm, encodePcm, negotiateEncoding,
  type DeviceEvent, type Encoding, type Hello, type ReportMessage,
} from '@wubl/protocol';
import type { DeviceHandle } from './device-handle.ts';
import { checkDeviceAudio, configureTrial, type TrialOptions } from './device-trial.ts';

type Message = Record<string, unknown>;
type Settings = Pick<TrialOptions, 'sampleRate' | 'frames' | 'bpm'>;

function mailbox(handle: DeviceHandle) {
  const inbox: Message[] = [];
  const reports: unknown[] = [];
  const waiters = new Set<() => void>();
  const wake = () => { for (const resume of [...waiters]) resume(); };
  let closed: string | null = null;
  let generation = 0;
  // A failed batch may have siblings waiting for a frame number the next run will reuse.
  function interrupt() {
    generation++;
    inbox.length = 0;
    wake();
  }
  function fault() {
    const f = inbox.find(m => m.type === 'fault');
    return f ? `fault: ${String(f.message ?? 'device fault')}` : closed !== null ? `closed: ${closed}` : null;
  }
  async function waitFor(matches: (message: Message) => boolean, deadline: number): Promise<Message | null> {
    const current = generation;
    while (current === generation) {
      const i = inbox.findIndex(matches);
      if (i >= 0) return inbox.splice(i, 1)[0]!;
      const left = deadline - performance.now();
      if (fault() !== null || left <= 0) return null;
      await new Promise<void>(resolve => {
        const resume = () => { clearTimeout(timer); waiters.delete(resume); resolve(); };
        const timer = setTimeout(resume, left);
        waiters.add(resume);
      });
    }
    throw new Error('Workbench interrupted before reply');
  }
  handle.onClosed(reason => { closed = reason; wake(); });
  // Buffered replies never receive the synchronous listener's validation grant.
  handle.onMessage(payload => {
    if (typeof payload !== 'object' || payload === null) return;
    const message = payload as Message;
    if (message.type === 'report') {
      if (reports.length < 4096) reports.push(message);
      return;
    }
    inbox.push(message);
    wake();
  });
  return {
    inbox, reports, waitFor, interrupt, fault,
    send(message: Message, own?: boolean) {
      if (own) handle.send(message, true);
      else handle.send(message);
    },
    close() { interrupt(); handle.close(); },
  };
}

type Port = ReturnType<typeof mailbox> & { hello: Hello; enc: Encoding };

function workbench(port: Port, settings: Settings) {
  const fail = (what: string) => new Error(port.fault() ?? what);
  return {
    hello: port.hello,
    async reset() {
      port.interrupt();
      configureTrial(port, settings);
      if (!(await port.waitFor(m => m.type === 'ready', performance.now() + 5000))) throw fail('no ready after configure');
      // A completed block can race configure. No block before ready belongs to the new run.
      for (let i = port.inbox.length - 1; i >= 0; i--) if (port.inbox[i]!.type === 'block') port.inbox.splice(i, 1);
    },
    async render(t0: number, frames: number, events: readonly DeviceEvent[], input?: Float32Array) {
      // Only a transferable Float32 stimulus needs a snapshot. The caller reuses the original.
      const own = !!input && port.enc === 'f32';
      const source = input ? { input: encodePcm(own ? input.slice() : input, port.enc) } : {};
      port.send({ type: 'render', t0, frames, events, bpm: settings.bpm, playing: true, ...source }, own);
      const b = await port.waitFor(m => m.type === 'block' && m.t0 === t0, performance.now() + 10000);
      if (!b) throw fail(`no block for the render at frame ${t0} within 10 s`);
      const pcm = b.frames === frames ? decodePcm(b.pcm, frames) : null;
      if (!pcm) throw fail(`a malformed block at frame ${t0}`);
      return { pcm, ms: typeof b.ms === 'number' && Number.isFinite(b.ms) ? b.ms : null };
    },
    reports(): ReportMessage[] {
      const messages = port.reports.splice(0);
      if (port.hello.reports !== true) return [];
      return messages.map(checkReport).filter((r): r is ReportMessage => typeof r !== 'string');
    },
  };
}

/** Consume an isolated handle. The eight-second hello budget starts before mounting.
 * Failure closes the handle. On success the caller owns close for the whole audition. */
export async function openDeviceAudition(handle: DeviceHandle, deadline: number) {
  const channel = mailbox(handle);
  function reject(reason: string, hello?: Hello) {
    channel.close();
    return { ok: false as const, reason, ...(hello ? { hello } : {}) };
  }
  const raw = await channel.waitFor(m => m.type === 'hello', deadline);
  if (!raw) return reject(channel.fault() ?? 'no handshake in 8 s');
  const hello = checkHello(raw);
  if (typeof hello === 'string') return reject(hello);
  const enc = negotiateEncoding(hello.encodings);
  if (!enc) return reject('no common encoding', hello);
  const port = { ...channel, hello, enc };
  return {
    ok: true as const, hello, close: port.close, fault: port.fault,
    check: (options: TrialOptions) => checkDeviceAudio(port, options),
    workbench: (settings: Settings) => workbench(port, settings),
  };
}
