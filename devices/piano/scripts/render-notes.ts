/** Render single notes to raw mono f32 (48 kHz) for analysis: node render-notes.ts <outdir> note:vel:seconds ... */
import { writeFileSync } from 'node:fs';
import { harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const [outdir, ...specs] = process.argv.slice(2);
const set: Record<string, number> = JSON.parse(process.env.PIANO_PARAMS ?? '{}');
const def = { ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) };
for (const spec of specs) {
  const [n, v, secs] = spec.split(':').map(Number) as [number, number, number];
  const h = harness(def);
  const blocks = Math.ceil((secs * 48000) / 512);
  const mono = new Float32Array(blocks * 512);
  const t0 = performance.now();
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(b === 0 ? [{ t: 0, kind: 'on', note: n, vel: v }] : []);
    for (let i = 0; i < 512; i++) mono[b * 512 + i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) * 0.5;
  }
  const ms = performance.now() - t0;
  writeFileSync(`${outdir}/n${n}_v${v}.f32`, Buffer.from(mono.buffer));
  let pk = 0; for (const x of mono) pk = Math.max(pk, Math.abs(x));
  console.log(`n${n} v${v} peak ${pk.toFixed(3)} ${(ms / blocks).toFixed(3)} ms/block`);
}
