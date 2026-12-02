// One-off scaffold of devices/op1-<id> packages (package.json, main.ts, test). device.ts is written by hand.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const ids = { synth: ['cluster', 'digital', 'dimension', 'dna', 'drwave', 'dsynth', 'fm', 'phase', 'pulse', 'string', 'voltage', 'dbox'],
  effect: ['amp', 'cwo', 'delay', 'fazer', 'grid', 'mother', 'nitro', 'phone', 'punch', 'spring', 'terminal'] };
const titles = { drwave: 'dr wave' };
for (const [role, list] of Object.entries(ids)) for (const id of list) {
  const dir = join('devices', `op1-${id}`);
  mkdirSync(join(dir, 'src'), { recursive: true }); mkdirSync(join(dir, 'test'), { recursive: true });
  const r = role === 'synth' ? 'instrument' : 'effect';
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: `@wubl/device-op1-${id}`, private: true, type: 'module',
    dependencies: { '@wubl/device': 'workspace:*', '@wubl/op1': 'workspace:*' }, wubl: { title: titles[id] ?? id, role: r } }, null, 2) + '\n');
  writeFileSync(join(dir, 'src/main.ts'), `import { runDevice } from '@wubl/device';
import { op1Surface } from '@wubl/op1/module';
import { screen } from '@wubl/op1/screens/${id}';
import { definition, T1${id === 'dsynth' || id === 'dbox' ? ', SHIFT' : ''} } from './device.ts';

runDevice(definition, { surface: op1Surface(screen, { t1: T1, ${id === 'dsynth' || id === 'dbox' ? 'shift: SHIFT, ' : ''}params: definition.params }) });
`);
  if (!existsSync(join(dir, 'test/conformance.test.ts'))) writeFileSync(join(dir, 'test/conformance.test.ts'), `import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

describe(definition.name, () => {
  it('passes wubl device conformance', () => {
    const r = checkDevice(definition);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});
`);
}
