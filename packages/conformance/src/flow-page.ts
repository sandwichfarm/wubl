/** Browser checks run over the same isolated projection and private port as Studio. */
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import { connect } from '@sandwichfarm/flow/session';
import type { Binding, FlowSession, Ready, WasmOptions } from '@sandwichfarm/flow/types';
import { B, SR, runChecks, type RemoteSession } from '@wubl/device/conformance';
import {
  AUDIO_PROFILE, PROTOCOL_VERSION, SampleSender, decodeAudioResult, decodeDeviceSignal,
  encodeAudioWork, encodeShellSignal, type DeviceToShell, type Hello,
} from '@wubl/protocol';
import type { PageResult } from './page.ts';

export interface FlowFixture {
  source: { html: string } | { wasm: string };
  digest: string;
  applicationPin?: string;
  execution?: WasmOptions['execution'];
  timeoutMs: number;
  budgetMs?: number;
}

type Answer = 'hello' | 'ready' | 'block' | 'sample.ack';
interface Pending {
  answer: Answer;
  done(): void;
  reject(error: Error): void;
}

const configure = {
  type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: SR, blockFrames: B, channels: 2, encoding: 'f32',
};

class Processor implements RemoteSession {
  readonly out: DeviceToShell[] = [];
  private binding?: Binding;
  private flow?: FlowSession;
  private samples?: SampleSender;
  private description?: Record<string, unknown>;
  private pending?: Pending;
  private failure?: Error;

  async start(fixture: FlowFixture) {
    const { source, digest, applicationPin, timeoutMs } = fixture;
    const common = { digest, applicationPin, timeoutMs, onRevoked: this.fail };
    this.binding = 'html' in source
      ? await mountIframe({ ...common, html: source.html, title: 'Module check', container: document.body })
      : await mountWasm({ ...common, execution: fixture.execution, bytes: Uint8Array.from(atob(source.wasm), c => c.charCodeAt(0)) });
    const port = this.binding.port;
    await this.waitFor('hello', () => {
      this.flow = connect(port, {
        generation: 1, timeoutMs,
        offer: { profile: AUDIO_PROFILE, minor: 0, rate: SR, capacity: 1, maxBytes: 256 * 1024 },
        onClosed: this.fail,
        onReady: this.ready,
        onResult: result => this.receive(decodeAudioResult(result)),
        onSignal: this.signal,
      });
    }, timeoutMs);
    await this.waitFor('ready', () => this.flow!.signal(encodeShellSignal(configure)));
  }

  private ready = ({ description, maxBytes }: Ready) => {
    this.samples = new SampleSender((meta, data) => this.flow!.signal(meta, data), maxBytes);
    this.description = description as Record<string, unknown>;
    if (this.description.type === 'hello') this.signal(this.description);
  };

  private signal = (meta: unknown, data?: Uint8Array) => {
    if (this.samples!.accept(meta, data)) {
      if (!this.samples!.pending) this.complete('sample.ack');
      return;
    }
    const message = decodeDeviceSignal(meta, data);
    if (message.type === 'hello' && (message.role !== this.description!.role || message.name !== this.description!.name)) {
      return this.fail('Device identity changed after registration');
    }
    if (message.type === 'fault') return this.fail(message.message);
    if (message.type === 'param.batch' || message.type === 'motion' || message.type === 'fullscreen' || message.type === 'surface')
      return this.fail('Unexpected presentation message');
    this.receive(message);
  };

  private receive(message: DeviceToShell) {
    this.out.push(message);
    if (message.type === 'report' && this.pending?.answer === 'block') return;
    this.complete(message.type);
  }

  private complete(answer: string) {
    if (this.pending?.answer === answer) this.pending.done();
    else this.fail('Unexpected response ' + answer);
  }

  private fail = (reason: string) => {
    this.failure ??= new Error(reason);
    this.pending?.reject(this.failure);
  };

  private async waitFor(answer: Answer, issue: () => void | boolean, timeout = 1500) {
    if (this.failure) throw this.failure;
    const timer = window.setTimeout(() => this.fail('Timed out waiting for ' + answer), timeout);
    try {
      await new Promise<void>((done, reject) => {
        this.pending = { answer, done, reject };
        if (issue() === false) this.fail('FLOW refused the request for ' + answer);
      });
    } finally {
      clearTimeout(timer);
      this.pending = undefined;
    }
  }

  async send(message: unknown) {
    const before = this.out.length;
    if (message && typeof message === 'object' && 'type' in message && message.type === 'sample.load') {
      await this.waitFor('sample.ack', () => this.samples!.begin(message));
    } else {
      await this.waitFor('block', () => this.flow!.work(encodeAudioWork(message)) !== undefined);
    }
    return this.out.slice(before);
  }

  dispose() {
    this.flow?.close();
    this.binding?.dispose();
  }
}

async function start(fixture: FlowFixture) {
  const processor = new Processor();
  try {
    await processor.start(fixture);
    return processor;
  } catch (error) {
    processor.dispose();
    throw error;
  }
}

export async function runFlow(fixture: FlowFixture): Promise<PageResult> {
  const first = await start(fixture);
  const hello = first.out[0] as Hello;
  first.dispose();
  const result = await runChecks(hello, () => start(fixture), { budgetMs: fixture.budgetMs });
  const checks = result.checks.map(check => ({ ...check, severity: 'error' as const }));
  return { hello, checks, msPerBlock: result.msPerBlock };
}

Object.assign(globalThis, { __wublFlowConformance: runFlow });
