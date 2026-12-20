import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LATENCY } from '../../../devices/fx-saturate/src/device.ts';
import { FRAMES, MAX_EVENTS, MAX_LIVE_EVENTS, WasmChain, type DspCommand, type DspEvent, type Events, type Stage } from '../../../experiments/dsp-wasm/host/chain.ts';
import { SynchronousDsp } from '../../../experiments/dsp-wasm/host/pull.ts';
import type { DeviceEvent } from '../../../packages/protocol/src/index.ts';
import { OrderedInputs } from '../src/audio/wasm/inputs.ts';
import { DspRenderer, Projection } from '../src/audio/wasm/renderer.ts';
import { rate, start, modules, polyPatch, fxPatch, instrument, dryFx, on, param, panic, TestPort } from './dsp-fixtures.ts';

function synchronous() {
  const replies: DspEvent[] = [];
  const blocks: { track: number; t0: number; pcm: Float32Array }[] = [];
  const dsp = new SynchronousDsp(rate, reply => replies.push(structuredClone(reply)), (track, _token, t0, pcm) => {
    blocks.push({ track, t0, pcm: pcm.slice() });
  });
  return {
    replies, blocks, dsp,
    open(track: number, token: number, stages = [instrument]) {
      dsp.command({ t: 'dspOpen', track, token, stages, modules }, 0);
    },
    plan(track: number, token: number, t0: number, events: Events) {
      dsp.command({ t: 'dspBlock', track, token, t0, events: structuredClone(events) }, 0);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('web synchronous chain', () => {
  it('uses the full guest buffer when clamped events produce a single render', () => {
    const test = new WasmChain([instrument], modules, rate);
    const reference = new WasmChain([instrument], modules, rate);
    const prime = [[on(23, 53), on(201, 60), on(511, 65)]];
    test.render(0, prime);
    reference.render(0, prime);
    // As in DeviceCore, an event after the block clamps to the end and further out-of-order events cannot move it back.
    const actual = test.render(FRAMES, [[param(1500, 'noise', 82), on(550, 76)]]);
    const expected = reference.render(FRAMES, [[param(1024, 'noise', 82), on(1024, 76)]]);
    expect(actual).toEqual(expected);
    expect(test.render(1024, [[]])).toEqual(reference.render(1024, [[]]));
  });

  it('bounds plans before applying any events and rejects malformed timestamps and chains', () => {
    expect(() => new WasmChain([], modules, rate)).toThrow(/unsupported/i);
    expect(() => new WasmChain([instrument, instrument], modules, rate)).toThrow(/unsupported/i);
    expect(() => new WasmChain([instrument, ...Array<Stage>(9).fill(dryFx)], modules, rate)).toThrow(/unsupported/i);
    expect(() => new WasmChain([{ ...instrument, params: [0] }], modules, rate)).toThrow(/patch size/i);
    const chain = new WasmChain([instrument, dryFx], modules, rate);
    const limit = Array.from({ length: MAX_EVENTS - 1 }, () => panic(start));
    expect(() => chain.render(start, [[on(start), ...limit], [panic(start)]])).toThrow(/event batch/i);
    expect(() => chain.render(start, [[on(Number.NaN)], []])).toThrow(/event batch/i);
    expect(() => chain.render(start, [[on(start + 0.5)], []])).toThrow(/event batch/i);
    expect(() => chain.render(start, [[{kind:'data', t:start, data:{action:'expression',note:60,pressure:NaN}}], []])).toThrow(/event batch/i);
    expect(chain.render(start, [[], []]).every(sample => sample === 0)).toBe(true);
    const accepted = chain.render(start + FRAMES, [[...limit, on(start)], []]);
    expect(accepted.some(sample => Math.abs(sample) > 0.01)).toBe(true);
  });

  it('renders per-note expression, a short tap and a coincident retrigger in scheduler order', () => {
    const { dsp, open, blocks, plan } = synchronous();
    const at = start + 128;
    const data = {action:'expression' as const, note:62, bend:3.5, pressure:0.6, slide:-0.2};
    open(0, 7);
    plan(0, 7, start, [[on(start), on(at)]]);
    dsp.process(start);
    for (const event of [
      {kind:'off',note:60}, {kind:'on',note:62,vel:0.5},
      {kind:'data',data}, {kind:'off',note:62},
    ] as const) dsp.command({ t:'dspLive',track:0,token:7,event }, at);
    dsp.process(at);
    const expected = new WasmChain([instrument],modules,rate).render(start, [[
      on(start), {kind:'off',note:60,t:at}, on(at), on(at,62,0.5),
      {kind:'data',data,t:at}, {kind:'off',note:62,t:at+1},
    ]]);
    expect(blocks[1]!.pcm).toEqual(expected);
    const projection = new Projection('inst', 'poly', {...polyPatch});
    projection.remember(on(at,62));
    projection.remember({kind:'data',data});
    const held = projection.resume(at, []);
    expect(held.slice(-2)).toEqual([on(at,62), {kind:'data',data,t:at}]);
    projection.remember({kind:'off',note:62});
    expect(projection.resume(at, []).some(e=>e.kind==='data')).toBe(false);
  });

  it('keeps scheduled latency and replays the current block with a live panic in every stage', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    open(3, 7, [instrument, dryFx]);
    const events = [[on(start + 33), on(start + 61, 64)], []];
    plan(3, 7, start, events);
    dsp.process(start - 128);
    expect(blocks).toHaveLength(0);
    dsp.process(start);
    expect(blocks[0]!.pcm.findIndex(sample => sample !== 0)).toBe((33 + LATENCY) * 2);
    dsp.command({ t: 'dspLive', track: 3, token: 7, event: { kind: 'panic' } }, start + 128);
    dsp.process(start + 128);
    const check = new WasmChain([instrument, dryFx], modules, rate);
    const replay = [[...events[0]!, panic(start + 128)], [panic(start + 128)]];
    expect(blocks[1]!.pcm).toEqual(check.render(start, replay));
    expect(blocks[1]!.pcm.subarray(128 * 2).every(sample => sample === 0)).toBe(true);
    expect(replies.filter(message => message.t === 'dspDone')).toHaveLength(1);
  });

  it('keeps restored keys before their scheduled releases when a later live key replays the block', () => {
    const { dsp, open, blocks, plan } = synchronous();
    const projection = new Projection('inst', 'poly', { ...polyPatch });
    projection.remember(on(1, 60));
    const scheduled = projection.resume(start, [{ kind:'off', note:60, t:start }]);
    open(0, 7);
    plan(0, 7, start, [scheduled]);
    dsp.process(start);
    dsp.command({ t:'dspLive', track:0, token:7, event:{ kind:'on', note:67, vel:0.8 } }, start + 128);
    dsp.process(start + 128);
    const reference = new WasmChain([instrument], modules, rate);
    expect(blocks[1]!.pcm).toEqual(reference.render(start, [[...scheduled, on(start + 128, 67)]]));
    expect(blocks[1]!.pcm.subarray(0, 256)).toEqual(blocks[0]!.pcm.subarray(0, 256));
  });

  it('renders a live tap in a plan gap without fabricating a completion or an extra block', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    open(0, 7);
    plan(0, 7, start + FRAMES * 2, [[]]);
    const now = start + 128;
    dsp.command({ t:'dspLive', track:0, token:7, event:{ kind:'on', note:60, vel:.8 } }, now);
    dsp.command({ t:'dspLive', track:0, token:7, event:{ kind:'off', note:60 } }, now);
    dsp.process(now);
    dsp.process(now + 128);
    dsp.process(start + FRAMES);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.pcm.findIndex(v => v !== 0)).toEqual(256);
    expect(replies.filter(m => m.t === 'dspDone')).toHaveLength(0);
    dsp.process(start + FRAMES * 2);
    expect(replies.filter(m => m.t === 'dspDone')).toHaveLength(1);
  });

  it('allows a full scheduled batch alongside live input and bounds live events across replays', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    open(0, 7);
    plan(0, 7, start, [Array.from({ length:MAX_EVENTS }, () => panic(start))]);
    dsp.process(start);
    for (let i = 0; i < MAX_LIVE_EVENTS; i++) {
      const t = start + (i < 16 ? 128 : 256);
      dsp.command({ t:'dspLive', track:0, token:7, event:{ kind:'on', note:60, vel:.8 } }, t);
      if (i === 15) dsp.process(t);
    }
    dsp.process(start + 256);
    expect(blocks).toHaveLength(3);
    expect(blocks[1]!.pcm.findIndex(v => v !== 0)).toEqual(256);
    expect(replies.some(m => m.t === 'dspFault')).toBe(false);
    dsp.command({ t:'dspLive', track:0, token:7, event:{kind:'panic'} }, start + 384);
    expect(replies.at(-1)).toMatchObject({ t:'dspFault', message:expect.stringMatching(/Live input queue full/) });
  });

  it('merges a plan that arrives later in a live-only block from its pre-block state', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    open(0, 7);
    dsp.command({ t:'dspLive', track:0, token:7, event:{ kind:'on', note:60, vel:.8 } }, start);
    dsp.process(start);
    const scheduled = [param(start + 148, 'cutoff', 950), on(start + 211, 64)];
    plan(0, 7, start, [scheduled]);
    dsp.process(start + 128);
    const reference = new WasmChain([instrument], modules, rate);
    expect(blocks[1]!.pcm).toEqual(reference.render(start, [[on(start), ...scheduled]]));
    expect(replies.filter(m => m.t === 'dspDone')).toHaveLength(1);
  });

});

describe('synchronous ownership and faults', () => {
  it('finishes only the authorized range of a closing generation before a replacement', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    const cut = start + FRAMES;
    open(0, 7);
    plan(0, 7, start, [[on(start)]]);
    plan(0, 7, cut, [[on(cut)]]);
    dsp.command({ t: 'dspClose', track: 0, token: 7, until: cut }, start - 128);
    open(0, 8);
    plan(0, 8, start, [[on(start + 24)]]);
    plan(0, 8, cut, [[on(cut + 75)]]);
    plan(0, 7, cut, [[on(cut + 12)]]);
    dsp.process(start);
    dsp.process(cut);
    dsp.command({ t: 'dspLive', track: 0, token: 7, event: { kind: 'panic' } }, cut);
    dsp.process(cut + 128);
    expect(blocks.map(b => [b.t0, b.pcm.findIndex(v => v !== 0)])).toEqual([[start, 0], [cut, 150]]);
    expect(replies.flatMap(r => r.t === 'dspDone' ? [r.token] : [])).toEqual([7, 8]);
    expect(replies.some(r => r.t === 'dspFault')).toBe(false);
  });

  it('lets immediate revocation cancel a draining plan without revoking its successor', () => {
    const { dsp, open, blocks, plan } = synchronous();
    open(0, 7);
    plan(0, 7, start, [[on(start)]]);
    dsp.command({t:'dspClose', track:0, token:7, until:start + FRAMES}, start - 128);
    open(0, 8);
    dsp.command({t:'dspClose', track:0, token:7}, start - 128);
    plan(0, 8, start + FRAMES, [[on(start + FRAMES)]]);
    dsp.process(start);
    dsp.process(start + FRAMES);
    expect(blocks.map(b=>b.t0)).toEqual([start + FRAMES]);
  });

  it('cancels the old generation without disturbing a different track or its replacement', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    open(0, 7);
    open(1, 8);
    plan(0, 7, start, [[on(start)]]);
    plan(1, 8, start, [[on(start + 24)]]);
    dsp.command({ t: 'dspClose', track: 0, token: 7 }, start - 128);
    open(0, 9);
    dsp.command({ t: 'dspClose', track: 0, token: 7 }, start - 128);
    plan(0, 7, start, [[on(start)]]);
    plan(0, 9, start, [[on(start + 75)]]);
    dsp.process(start);
    expect(blocks.map(block => [block.track, block.pcm.findIndex(sample => sample !== 0)])).toEqual([[1, 48], [0, 150]]);
    expect(replies.flatMap(reply => reply.t === 'dspDone' ? [reply.token] : [])).toEqual([8, 9]);
  });

  it('faults bounded queues and corrupt output without muting the other track, then reopens', () => {
    const { dsp, open, blocks, plan, replies } = synchronous();
    open(0, 7);
    for (let i = 0; i <= 32; i++) plan(0, 7, start + FRAMES * i, [[on(start)]]);
    open(0, 9);
    open(1, 8);
    plan(0, 9, start, [[on(start, 1e9)]]);
    plan(1, 8, start, [[on(start + 12)]]);
    dsp.process(start);
    expect(blocks.map(block => block.track)).toEqual([1]);
    expect(replies).toContainEqual({ t: 'dspFault', track: 0, token: 7, message: expect.stringMatching(/invalid synchronous plan/i) });
    expect(replies).toContainEqual({ t: 'dspFault', track: 0, token: 9, message: expect.stringMatching(/non-finite/i) });
    open(0, 10);
    plan(0, 10, start + FRAMES, [[on(start + FRAMES)]]);
    dsp.process(start + FRAMES);
    expect(blocks.at(-1)?.pcm.some(sample => Math.abs(sample) > 0.01)).toBe(true);
    expect(replies.at(-1)).toMatchObject({ t: 'dspDone', track: 0, token: 10 });
  });
});

describe('web worker dispatch and recovery', () => {
  it('advances a stateful effect in planning order across reordered and dropped upstream replies', () => {
    const lost: number[] = [];
    const received: number[] = [];
    const stage = new OrderedInputs(t0 => lost.push(t0));
    const receive = (t: number) => stage.provide(t, () => received.push(t));
    const [a,b,c,d,e] = [start, start+FRAMES, start+2*FRAMES, start+3*FRAMES, start+4*FRAMES] as const;
    for (const t of [a,b,c,d]) stage.reserve(t, start);
    expect(receive(b)).toBe(true);
    expect(receive(b)).toBe(false);
    expect(receive(d)).toBe(true);
    expect(received).toEqual([]);
    expect(receive(a)).toBe(true);
    expect(received).toEqual([a,b]);
    expect(receive(a)).toBe(false);
    stage.reserve(e, c+FRAMES);
    expect(lost).toEqual([c]);
    expect(received).toEqual([a,b,d]);
    expect(receive(c)).toBe(false);
    stage.clear();
    expect(stage.pending).toBe(0);
    expect(receive(e)).toBe(false);
  });

  it('keeps projected insert queues bounded even if the source never responds', () => {
    const lost = vi.fn();
    const stage = new OrderedInputs(lost);
    for (let b=0; b<100; b++) stage.reserve(start+b*FRAMES, 0);
    expect(stage.pending).toBe(32);
    expect(lost).toHaveBeenCalledTimes(68);
  });

  it('transfers only owned PCM, tags direct blocks, and retains the dry input for a fallback', async () => {
    const scope: { onmessage?: (message: { data: unknown }) => void } = {};
    vi.stubGlobal('self', scope);
    await import('../src/audio/wasm/pool.worker.ts');
    const control = new TestPort();
    const mixer = new TestPort();
    scope.onmessage!({ data: { modules, sampleRate: rate, control, mixer, transfer: true } });
    control.receive({ type: 'configure', token: 4, track: 3, stages: [instrument] });
    control.receive({ type: 'render', token: 4, track: 3, t0: start, frames: FRAMES, events: [[on(start + 14)]], direct: true, pcmToken: 21 });
    expect(mixer.posted).toHaveLength(1);
    const first = mixer.posted[0] as { t: string; track: number; token: number; data: Float32Array };
    expect(first).toMatchObject({ t: 'blk', track: 3, token: 21 });
    expect(first.data.findIndex(sample => sample !== 0)).toBe(28);
    expect(control.posted[1]).toMatchObject({ t: 'dspDone', track: 3, token: 4, t0: start });
    expect(control.posted[1]).not.toHaveProperty('pcm');
    control.receive({ type: 'render', token: 4, track: 3, t0: start + FRAMES, frames: FRAMES, events: [[]], direct: true, pcmToken: 21 });
    expect(mixer.posted).toHaveLength(2);
    expect((mixer.posted[1] as typeof first).data.some(sample => sample !== 0)).toBe(true);
    expect(first.data.findIndex(sample => sample !== 0)).toBe(28);

    const dry = new Float32Array(FRAMES * 2);
    dry[0] = 0.75;
    dry[1] = -0.5;
    control.receive({ type: 'configure', token: 6, track: 4, stages: [dryFx] });
    control.receive({ type: 'render', token: 6, track: 4, t0: start, frames: FRAMES, events: [[]], input: dry, direct: false });
    const response = control.posted.at(-1) as { t: string; pcm: Float32Array };
    expect(response.t).toBe('dspDone');
    expect(response.pcm.subarray(0, LATENCY * 2).every(sample => sample === 0)).toBe(true);
    expect([...response.pcm.subarray(LATENCY * 2, LATENCY * 2 + 2)]).toEqual([0.75, -0.5]);
    expect(dry[0]).toBe(0.75);
    control.receive({ type:'render', token:6, track:4, t0:start-FRAMES, frames:FRAMES, events:[[]], input:dry, direct:false });
    expect(control.posted.at(-1)).toMatchObject({ t:'dspFault', token:6, track:4, message:expect.stringMatching(/out-of-order/) });
    expect(mixer.posted).toHaveLength(2);

    control.receive({ type: 'close', token: 4, track: 3 });
    control.receive({ type: 'render', token: 4, track: 3, t0: start + 2 * FRAMES, frames: FRAMES, events: [[]], direct: true, pcmToken: 21 });
    expect(control.posted.at(-1)).toMatchObject({ t: 'dspFault', track: 3, token: 4 });
    expect(mixer.posted).toHaveLength(2);
  });

});

describe('WASM state handoff', () => {
  it('hands a held note and patch to the fallback before applying new scheduled events', () => {
    const projection = new Projection('inst', 'poly', { ...polyPatch });
    projection.remember(on(1, 60, 0.61));
    projection.remember(on(2, 64, 0.73));
    projection.remember({ kind: 'off', note: 60, t: 3 });
    projection.remember(param(4, 'cutoff', 1800));
    projection.remember(param(5, 'unsupported', 1));
    const pending = [param(start + 63, 'cutoff', 950), { kind: 'off', t: start + 77, note: 64 } satisfies DeviceEvent];
    const resume = projection.resume(start, pending);
    expect(resume[0]).toEqual(panic(start));
    expect(resume).toContainEqual(param(start, 'cutoff', 1800));
    expect(resume.filter(event => event.kind === 'on')).toEqual([on(start, 64, 0.73)]);
    expect(resume.some(event => event.kind === 'param' && event.id === 'unsupported')).toBe(false);
    expect(resume.slice(-pending.length)).toEqual(pending);
    const out = new WasmChain([instrument], modules, rate).render(start, [resume]);
    expect(Math.abs(out[0]!)).toBeGreaterThan(0);
    projection.configure({cutoff:2300});
    const patch = projection.resume(start, []);
    expect(patch).toContainEqual(param(start, 'cutoff', 2300));
    expect(patch).toContainEqual(on(start, 64, 0.73));
    projection.remember(panic(start));
    expect(projection.resume(start, []).some(event => event.kind === 'on')).toBe(false);
  });

  it('rewinds automation and notes to the first replayable block while retaining live keys', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sent: DspCommand[] = [];
    const engine = new DspRenderer('sync', { native: true, send: m => sent.push(m), mixerPort: () => { throw Error(); } }, rate);
    const p = new Projection('inst', 'poly', { ...polyPatch });
    await engine.prepare();
    const seen: DeviceEvent[][] = [];
    const capture = () => seen.push(p.resume(start, []));
    engine.render({ track:0, modules:[p], t0:start, events:[[]], direct:true }, capture);
    const token = sent[0]!.token;
    engine.receive({ t: 'dspReady', track: 0, token });
    engine.render({ track:0, modules:[p], t0:start, events:[[]], direct:true }, () => {});
    engine.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null] });
    engine.render({ track:0, modules:[p], t0:start + FRAMES, events:[[]], direct:true }, () => {});
    p.remember(on(start + FRAMES, 58, 0.6));
    p.remember(param(start + FRAMES, 'cutoff', 1300));
    const t = start + 2 * FRAMES;
    const edits = [param(t + 22, 'cutoff', 740), { kind: 'off', note: 58, t: t + 240 } satisfies DeviceEvent];
    engine.render({ track:0, modules:[p], t0:t, events:[edits], direct:true }, capture);
    edits.forEach(e => p.remember(e));
    engine.render({ track:0, modules:[p], t0:t + FRAMES, events:[[]], direct:true }, capture);
    engine.advance(t - 1);
    expect(engine.live(0, p.id, { kind: 'on', note: 64, vel: 0.75 }, t + 2 * FRAMES)).toBe(true);
    engine.receive({ t: 'dspFault', track: 0, token, message: 'lost callback' });
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContainEqual(param(start, 'cutoff', 1300));
    expect(seen[0]).toContainEqual(on(start, 58, 0.6));
    expect(seen[0]).toContainEqual(on(start, 64, 0.75));
  });

  it('keeps already scheduled note-offs and retriggers after a live input and a callback fault', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sent: DspCommand[] = [];
    const engine = new DspRenderer('sync', { native:true, send:m=>sent.push(m), mixerPort:() => { throw Error(); } }, rate);
    const p = new Projection('inst', 'poly', { ...polyPatch });
    await engine.prepare();
    const done = vi.fn();
    engine.render({ track:0, modules:[p], t0:start, events:[[]], direct:true }, done);
    const token = sent[0]!.token;
    engine.receive({ t:'dspReady', track:0, token });
    engine.render({ track:0, modules:[p], t0:start, events:[[]], direct:true }, done);
    engine.receive({ t:'dspDone', track:0, token, t0:start, ms:[null] });
    const t = start + FRAMES;
    const future: DeviceEvent[] = [{kind:'off',note:64,t:t+10}, on(t+60, 67, 0.8)];
    engine.render({ track:0, modules:[p], t0:t, events:[future], direct:true }, done);
    for (const e of future) p.remember(e);
    engine.render({ track:0, modules:[p], t0:t+FRAMES, events:[[]], direct:true }, done);
    engine.advance(start);
    expect(engine.live(0, p.id, {kind:'on',note:64,vel:0.5}, t + 2 * FRAMES)).toBe(false);
    expect(engine.live(0, p.id, {kind:'on',note:67,vel:0.4}, t + 2 * FRAMES)).toBe(false);
    expect(engine.live(0, p.id, {kind:'on',note:69,vel:0.5}, t + 2 * FRAMES)).toBe(true);
    engine.receive({ t:'dspDone', track:0, token, t0:t, ms:[null] });
    engine.advance(t+128);
    engine.receive({ t:'dspFault', track:0, token, message:'interrupted' });
    expect(p.resume(t, []).filter(e=>e.kind==='on')).toEqual([on(t, 69, 0.5), on(t, 67, 0.8)]);
  });

  it('keeps only the eight most recently triggered Poly keys on recovery', () => {
    const p = new Projection('inst', 'poly', { ...polyPatch });
    for (let note = 60; note < 68; note++) p.remember(on(start, note));
    p.remember(on(start + 1, 60, 0.6));
    p.remember(on(start + 2, 62, 0));
    p.remember(on(start + 3, 68));
    p.remember({ kind:'off', note:68 });
    const at = start + FRAMES;
    expect(p.resume(at, []).filter(e => e.kind === 'on')).toEqual([
      ...[62, 63, 64, 65, 66, 67].map(note => on(at, note)), on(at, 60, 0.6),
    ]);
  });

});

describe('worker and callback lifecycles', () => {
  it('never sends a retired insert’s failed block through a successor that already rendered', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sent: DspCommand[] = [];
    const engine = new DspRenderer('sync', { native:true, send:m=>sent.push(m), mixerPort:() => { throw Error(); } }, rate);
    const p = new Projection('inst', 'poly', { ...polyPatch });
    const fx = new Projection('fx', 'fx-saturate', { ...fxPatch });
    const done = vi.fn();
    await engine.prepare();
    const submit = () => engine.render({ track:0, modules:[p, fx], t0:start, events:[[], []], direct:true }, done);
    expect(submit()).toBe(false);
    const token = sent[0]!.token;
    engine.receive({ t:'dspReady', track:0, token });
    expect(submit()).toBe(true);
    engine.suspend(fx.id);
    p.remember(on(start + FRAMES, 58));
    engine.receive({ t:'dspFault', track:0, token, message:'retired route stopped' });
    expect(done).toHaveBeenCalledExactlyOnceWith([], undefined, 'retired');
    expect(p.resume(start, [])).toContainEqual(on(start, 58));
    expect(engine.failures).toBe(1);
  });

  it('lets accepted plans finish during a normal handoff and cancels immediately on revocation', async () => {
    const sent: DspCommand[] = [];
    const renderer = new DspRenderer('sync', { native: true, send: m => sent.push(m), mixerPort: () => { throw Error(); } }, rate);
    const p = new Projection('inst', 'poly', { ...polyPatch });
    const fx = new Projection('fx', 'fx-saturate', { ...fxPatch });
    const done = vi.fn();
    await renderer.prepare();
    const submit = () => renderer.render({ track:0, modules:[p, fx], t0:start, events:[[], []], direct:true }, done);
    expect(submit()).toBe(false);
    const token = sent[0]!.token;
    renderer.receive({ t: 'dspReady', track: 0, token });
    expect(submit()).toBe(true);
    renderer.suspend(fx.id);
    expect(sent.at(-1)).toEqual({ t: 'dspClose', track: 0, token, until: start + FRAMES });
    expect(done).not.toHaveBeenCalled();
    expect(submit()).toBe(false);
    renderer.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null, null] });
    renderer.advance(start + FRAMES - 128);
    expect(renderer.active).toBe(1);
    expect(done).toHaveBeenCalledExactlyOnceWith([null, null], undefined);
    renderer.advance(start + FRAMES);
    expect(renderer.active).toBe(0);
    expect(sent.at(-1)).toMatchObject({ t: 'dspClose', token });
    expect(submit()).toBe(false);
    renderer.receive({ t: 'dspReady', track: 0, token: sent.at(-1)!.token });
    expect(submit()).toBe(true);
    renderer.release(p.id);
    expect(renderer.active).toBe(0);
    expect(done).toHaveBeenLastCalledWith([], undefined, 'cancelled');
  });

  it('enables immediate sync play only after the handoff and ignores old worker-callback generations', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => new Response(new Uint8Array(readFileSync(url)))));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sent: DspCommand[] = [];
    const renderer = new DspRenderer('sync', {
      native: false,
      send: message => sent.push(message),
      mixerPort: () => { throw Error('sync uses the worklet control port'); },
    }, rate);
    const projection = new Projection('instance', 'poly', { ...polyPatch });
    await renderer.prepare();
    const done = vi.fn();
    const pending = vi.fn();
    expect(renderer.render({ track:4, modules:[projection], t0:start, events:[[on(start + 8)]], direct:true }, done)).toBe(true);
    const open = sent[0] as Extract<DspCommand, { t: 'dspOpen' }>;
    expect(open.modules?.poly).toBeInstanceOf(WebAssembly.Module);
    expect(sent[1]).toMatchObject({t:'dspBlock', token:open.token, t0:start});
    expect(done).not.toHaveBeenCalled();
    renderer.receive({ t: 'dspReady', track: 4, token: open.token });
    expect(renderer.render({ track:4, modules:[projection], t0:start + FRAMES, events:[[]], direct:true }, pending)).toBe(true);
    const press = { kind: 'on' as const, note: 63, vel: 0.8 };
    const next = start + 2 * FRAMES;
    expect(renderer.live(4, projection.id, press, next)).toBe(false);
    renderer.receive({ t: 'dspDone', track: 4, token: open.token, t0: start, ms: [null] });
    expect(done).toHaveBeenCalledOnce();
    // A held key's expression and release cannot overtake the scheduled note.
    const expression = { action:'expression' as const, note:63, bend:1, pressure:0.8, slide:0 };
    expect(renderer.live(4, projection.id, { kind:'data', data:expression }, next)).toBe(false);
    expect(renderer.live(4, projection.id, { kind:'off', note:63 }, next)).toBe(false);
    expect(renderer.live(4, projection.id, { ...press, note:64 }, next)).toBe(true);
    expect(renderer.live(4, 'replacement', press, next)).toBe(false);
    renderer.advance(next + FRAMES - 1);
    expect(renderer.live(4, projection.id, press, next + FRAMES)).toBe(false);
    renderer.advance(next + 2 * FRAMES);
    expect(renderer.live(4, projection.id, press, next + 3 * FRAMES)).toBe(true);
    expect(sent.at(-1)).toMatchObject({ t: 'dspLive', track: 4, event: { kind: 'on', note: 63 } });
    renderer.receive({ t: 'dspFault', track: 4, token: open.token, message: 'guest rejected a bad event' });
    expect(pending).toHaveBeenCalledExactlyOnceWith([], undefined, 'guest rejected a bad event');
    expect(renderer.render({ track:4, modules:[projection], t0:start + 2 * FRAMES, events:[[]], direct:true }, pending)).toBe(false);
    renderer.release(projection.id);
    expect(renderer.render({ track:4, modules:[projection], t0:start + 2 * FRAMES, events:[[]], direct:true }, pending)).toBe(true);
    const replacement = sent.at(-2)!;
    expect(replacement.t).toBe('dspOpen');
    expect(replacement.token).not.toBe(open.token);
    renderer.receive({ t: 'dspDone', track: 4, token: open.token, t0: start + FRAMES, ms: [null] });
    expect(pending).toHaveBeenCalledOnce();
    expect(renderer.active).toBe(1);
    renderer.cancel();
  });
});
