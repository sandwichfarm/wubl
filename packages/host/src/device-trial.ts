import { decodePcm, encodePcm, PROTOCOL_VERSION, type Encoding, type Hello } from '@wubl/protocol';
import { checkedBlock } from './pcm.ts';

type Message = Record<string, unknown>;

interface TrialPort {
  readonly hello: Pick<Hello, 'role'>;
  readonly enc: Encoding;
  readonly inbox: readonly Message[];
  send(message: Message, handOffInput?: boolean): void;
  waitFor(matches: (message: Message) => boolean, deadline: number): Promise<Message | null>;
  fault(): string | null;
}

export interface TrialOptions {
  readonly sampleRate: number;
  readonly frames: number;
  readonly bpm: number;
  readonly timeoutMs: number;
  readonly exercise?: boolean;
  readonly restore?: { readonly params: Readonly<Record<string, number>>; readonly state?: unknown };
}

type Result = { ok: true; peak?: number } | { ok: false; reason: string };

export function configureTrial(port: TrialPort, { sampleRate, frames }: Pick<TrialOptions, 'sampleRate' | 'frames'>) {
  port.send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate, blockFrames: frames, channels: 2, encoding: port.enc });
}

function render(port: TrialPort, { sampleRate, frames, bpm }: TrialOptions, t0: number) {
  const events = port.hello.role === 'instrument' && t0 === frames ? [{ t: t0, kind: 'on', note: 60, vel: 0.8 }] : [];
  const request = { type: 'render', t0, frames, events, bpm, playing: t0 !== 0 };
  if (port.hello.role !== 'effect') return port.send(request);
  // Both silence and the continuous 220 Hz test tone are exclusive, single-use inputs.
  const pcm = new Float32Array(frames * 2);
  if (t0) {
    for (let i = 0; i < frames; i++) pcm[i * 2] = pcm[i * 2 + 1] = 0.5 * Math.sin((2 * Math.PI * 220 * (t0 + i)) / sampleRate);
  }
  port.send({ ...request, input: encodePcm(pcm, port.enc) }, port.enc === 'f32');
}

async function exercise(port: TrialPort, options: TrialOptions): Promise<Result> {
  const { frames, timeoutMs } = options;
  let peak = 0;
  for (let b = 1; b <= 4; b++) {
    const t0 = b * frames;
    const deadline = performance.now() + timeoutMs;
    render(port, options, t0);
    const out = await port.waitFor((m) => m.type === 'block' && m.t0 === t0, deadline);
    const pcm = out && out.frames === frames ? decodePcm(out.pcm, frames) : null;
    if (!pcm) return { ok: false, reason: port.fault() ?? `no block for a played render (t0 ${t0})` };
    for (const x of pcm) {
      if (!Number.isFinite(x)) return { ok: false, reason: 'output is not finite (NaN or Infinity) when played' };
      peak = Math.max(peak, Math.abs(x));
    }
    if (peak > 4) return { ok: false, reason: `output too loud when played (peak ${peak.toFixed(2)}, must stay under 4)` };
  }
  return { ok: true, peak };
}

/** Qualify an isolated candidate without ever routing its output into the mixer. */
export async function checkDeviceAudio(port: TrialPort, options: TrialOptions): Promise<Result> {
  const { frames, timeoutMs, restore } = options;
  const deadline = performance.now() + timeoutMs;
  const bad = (): Result => ({ ok: false, reason: port.fault() ?? 'bad test render' });
  configureTrial(port, options);
  if (!(await port.waitFor((m) => m.type === 'ready', deadline))) return bad();
  if (restore) port.send({ type: 'state.set', state: { params: restore.params, device: restore.state ?? null } });
  render(port, options, 0);
  const blk = await port.waitFor((m) => m.type === 'block', deadline);
  // Quarantine replies can be buffered. They cannot carry the synchronous listener's validation grant.
  if (!blk || blk.t0 !== 0 || blk.frames !== frames || !checkedBlock(decodePcm(blk.pcm, frames), frames)) return bad();
  // A second reply in the existing grace window violates the one-block contract.
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (port.fault() || port.inbox.some((m) => m.type === 'block')) return bad();
  return options.exercise ? exercise(port, options) : { ok: true };
}
