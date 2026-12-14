import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EFFECT = (name: string) => `import { Smoother, type DeviceDefinition } from '@wubl/device';

/** A tiny drive + tone effect: a starting point. Rename it, then make it yours. */
export const definition: DeviceDefinition = {
  name: ${JSON.stringify(name)},
  role: 'effect',
  color: '#1FD18A',
  params: [
    { id: 'drive', name: 'DRIVE', min: 0, max: 1, default: 0.3 },
    { id: 'tone', name: 'TONE', min: 0, max: 1, default: 0.5 },
    { id: 'mix', name: 'MIX', min: 0, max: 1, default: 1 },
    { id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.8 },
  ],
  pages: [{ name: 'MAIN', params: ['drive', 'tone', 'mix', 'level'] }],
  create({ sampleRate }) {
    const drive = new Smoother(0.3, 20, sampleRate);
    let tone = 0.5; let mix = 1; let level = 0.8;
    let zl = 0; let zr = 0;
    return {
      param(id, value) {
        if (id === 'drive') drive.target = value;
        else if (id === 'tone') tone = value;
        else if (id === 'mix') mix = value;
        else if (id === 'level') level = value;
      },
      panic() { zl = 0; zr = 0; },
      render(out, offset, frames, ctx) {
        const input = ctx.input;
        if (!input) return;
        const a = 0.05 + tone * 0.9;
        for (let i = 0; i < frames; i++) {
          const k = 1 + drive.next() * 20;
          const l = input[(offset + i) * 2]!; const r = input[(offset + i) * 2 + 1]!;
          zl += a * (Math.tanh(l * k) / Math.tanh(k) - zl);
          zr += a * (Math.tanh(r * k) / Math.tanh(k) - zr);
          out[(offset + i) * 2] = (l + (zl - l) * mix) * level;
          out[(offset + i) * 2 + 1] = (r + (zr - r) * mix) * level;
        }
      },
    };
  },
};
`;

/** Copy the wubl device template into `<repo>/devices/<id>` and name it. */
export function scaffold(repo: string, id: string, role: 'instrument' | 'effect'): string {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw new Error(`module id "${id}": lowercase letters, digits and dashes, starting with a letter`);
  const dir = join(repo, 'devices', id);
  if (existsSync(dir)) throw new Error(`devices/${id} already exists`);
  cpSync(join(repo, 'skills/build-device/template'), dir, { recursive: true, filter: (src) => !src.includes('node_modules') });
  const pkgPath = join(dir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name: string; wubl: { title: string; role: string } };
  pkg.name = `@wubl/device-${id}`;
  pkg.wubl = { title: id, role };
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  const devPath = join(dir, 'src/device.ts');
  writeFileSync(devPath, role === 'effect' ? EFFECT(id) : readFileSync(devPath, 'utf8').replace("name: 'template'", `name: ${JSON.stringify(id)}`));
  return dir;
}
