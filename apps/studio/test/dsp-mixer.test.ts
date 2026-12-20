import { afterEach, expect, it, vi } from 'vitest';
import { RINGS } from '@wubl/engine';
import { FRAMES } from '../../../experiments/dsp-wasm/host/chain.ts';
import { rate, modules, instrument, on, TestPort } from './dsp-fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Mixer {
  port: TestPort;
  process(input: Float32Array[][], output: Float32Array[][]): boolean;
}

let WorkletMixer: (new () => Mixer) | undefined;
async function worklet() {
  vi.stubGlobal('AudioWorkletProcessor', class { readonly port = new TestPort(); });
  vi.stubGlobal('registerProcessor', (_: string, ctor: new () => Mixer) => { WorkletMixer = ctor; });
  vi.stubGlobal('sampleRate', rate);
  vi.stubGlobal('currentFrame', 0);
  if (!WorkletMixer) await import('../../../packages/worklet/src/mixer.ts');
  if (!WorkletMixer) throw new Error('Worklet failed to register the mixer');
  const mixer = new WorkletMixer();
  mixer.port.receive({ t: 'gains', gains: new Float32Array(RINGS * 2).fill(1), master: 1 });
  mixer.port.receive({ t: 'expectTracks', mask: Array.from({ length: RINGS }, (_, index) => Number(index === 1)) });
  return mixer;
}

function quantum(mixer: Mixer, frame: number) {
  vi.stubGlobal('currentFrame', frame);
  const left = new Float32Array(128);
  const right = new Float32Array(128);
  mixer.process([], [[left, right]]);
  return [left, right];
}

function expectLevel(channels: Float32Array[], level: number) {
  for (const channel of channels) expect(channel.every(sample => sample === level)).toBe(true);
}

function starved(mixer: Mixer, track: number) {
  const meters = mixer.port.posted.findLast((event) => (event as { t: string }).t === 'meters') as { starved: number[] } | undefined;
  expect(meters).toBeDefined();
  return meters!.starved[track];
}

it('counts gaps under later queued blocks and accepts a reordered reply before its deadline', async () => {
  for (const late of [false, true]) {
    const mixer = await worklet();
    const write = (t0: number) => mixer.port.receive({ t: 'blk', track: 1, t0, data: new Float32Array(FRAMES * 2).fill(.25) });
    write(0);
    write(2 * FRAMES);
    if (!late) write(FRAMES);
    for (let t = 0; t < 2 * FRAMES; t += 128) expectLevel(quantum(mixer, t), t < FRAMES || !late ? .25 : 0);
    expect(starved(mixer, 1)).toBe(late ? 4 : 0);
  }
});

it('retires worker PCM, reports its missing quanta and keeps the ordinary block after it playable', async () => {
  const mixer = await worklet();
  const worker = new TestPort();
  mixer.port.receive({ t: 'mixerPort', port: worker });
  mixer.port.receive({ t: 'pcmOpen', track: 1, token: 7 });
  worker.receive({ t: 'blk', track: 1, token: 7, t0: FRAMES, data: new Float32Array(FRAMES * 2).fill(0.7) });
  mixer.port.receive({ t: 'blk', track: 1, t0: FRAMES * 2, data: new Float32Array(FRAMES * 2).fill(0.25) });
  worker.receive({ t: 'blk', track: 1, token: 7, t0: FRAMES * 2, data: new Float32Array(FRAMES * 2).fill(0.75) });
  mixer.port.receive({ t: 'pcmClose', track: 1, token: 7 });
  worker.receive({ t: 'blk', track: 1, token: 7, t0: FRAMES, data: new Float32Array(FRAMES * 2).fill(0.7) });
  for (let frame = FRAMES; frame < FRAMES * 2; frame += 128) expectLevel(quantum(mixer, frame), 0);
  for (let frame = FRAMES * 2; frame < FRAMES * 3; frame += 128) expectLevel(quantum(mixer, frame), 0.25);
  expect(starved(mixer, 1)).toBe(4);
});

it('clears only the unread suffix on sync close and rejects delayed old-token blocks', async () => {
  const mixer = await worklet();
  mixer.port.receive({ t: 'dspOpen', track: 1, token: 7, stages: [instrument], modules });
  mixer.port.receive({ t: 'dspBlock', track: 1, token: 7, t0: 0, events: [[on(0)]] });
  mixer.port.receive({ t: 'dspBlock', track: 1, token: 7, t0: FRAMES, events: [[]] });
  const [started] = quantum(mixer, 0);
  expect(started!.some(sample => Math.abs(sample) > 0.01)).toBe(true);
  vi.stubGlobal('currentFrame', 128);
  mixer.port.receive({ t: 'dspClose', track: 1, token: 7 });
  mixer.port.receive({ t: 'dspBlock', track: 1, token: 7, t0: FRAMES, events: [[on(FRAMES, 65)]] });
  mixer.port.receive({ t: 'blk', track: 1, t0: FRAMES, data: new Float32Array(FRAMES * 2).fill(0.25) });
  for (let frame = 128; frame < FRAMES; frame += 128) expectLevel(quantum(mixer, frame), 0);
  for (let frame = FRAMES; frame < FRAMES * 2; frame += 128) expectLevel(quantum(mixer, frame), 0.25);
  expect(starved(mixer, 1)).toBe(3);
});

it('quarantines the rest of a rendered sync block when its live replay faults', async () => {
  const mixer = await worklet();
  mixer.port.receive({ t: 'dspOpen', track: 1, token: 7, stages: [instrument], modules });
  mixer.port.receive({ t: 'dspBlock', track: 1, token: 7, t0: 0, events: [[on(0)]] });
  expect(quantum(mixer, 0)[0]!.some(sample => sample !== 0)).toBe(true);
  vi.stubGlobal('currentFrame', 128);
  mixer.port.receive({ t: 'dspLive', track: 1, token: 7, event: { kind: 'on', note: 1e9, vel: 0.9 } });
  expectLevel(quantum(mixer, 128), 0);
  expect(mixer.port.posted).toContainEqual({ t: 'dspFault', track: 1, token: 7, message: expect.stringMatching(/non-finite/i) });
  mixer.port.receive({ t: 'dspOpen', track: 1, token: 8, stages: [instrument], modules });
  mixer.port.receive({ t: 'dspBlock', track: 1, token: 8, t0: FRAMES, events: [[on(FRAMES, 65)]] });
  mixer.port.receive({ t: 'dspClose', track: 1, token: 7 });
  expect(quantum(mixer, FRAMES)[0]!.some(sample => sample !== 0)).toBe(true);
});

it('counts a trap in the first accepted plan, excluding idle, quiet and ordinary fallback', async () => {
  for (const mode of ['trap','idle','quiet','ordinary']) {
    const mixer=await worklet();
    mixer.port.receive({t:'dspOpen',track:1,token:42,stages:[instrument],modules});
    if (mode==='quiet') mixer.port.receive({t:'quiet',until:FRAMES*2});
    if (mode!=='idle') mixer.port.receive({t:'dspBlock',track:1,token:42,t0:FRAMES,events:[[on(FRAMES,1e9)]]});
    if (mode==='ordinary') mixer.port.receive({t:'blk',track:1,t0:FRAMES,data:new Float32Array(FRAMES*2).fill(.25)});
    for (let t=0;t<FRAMES*2;t+=128) expectLevel(quantum(mixer,t),mode==='ordinary' && t>=FRAMES ? .25 : 0);
    if (mode!=='idle') expect(mixer.port.posted).toContainEqual(expect.objectContaining({t:'dspFault',token:42}));
    expect(starved(mixer,1)).toBe(mode==='trap' ? 4 : 0);
  }
});

it('captures all four quanta of the committed sync block while forecasting the next one', async () => {
  const mixer=await worklet();
  mixer.port.receive({t:'dspOpen',track:1,token:2,stages:[instrument],modules});
  for (let i=0;i<4;i++) {
    const t0=FRAMES*i;
    mixer.port.receive({t:'dspBlock',track:1,token:2,t0,events:[[on(t0,50+i)]]});
  }
  mixer.port.receive({t:'listen',track:1,frame:FRAMES,id:1,blocks:2});
  const audio=new Float32Array(FRAMES*8);
  for (let t=0;t<FRAMES*4;t+=128) {
    const [l,r]=quantum(mixer,t);
    for(let i=0;i<128;i++){audio[(t+i)*2]=l![i]!;audio[(t+i)*2+1]=r![i]!;}
  }
  const captured=mixer.port.posted.filter((m): m is { t:'listen'; data:Float32Array; frame:number } =>
    (m as { t:string }).t==='listen');
  expect(captured).toHaveLength(2);
  for (const m of captured) {
    expect(m.data.some(v=>Math.abs(v)>.001)).toBe(true);
    expect(m.data).toEqual(audio.slice(m.frame*2,(m.frame+FRAMES)*2));
  }
  expect(starved(mixer,1)).toBe(0);
});
