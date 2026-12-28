import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildModule, writeModule } from '../src/build.ts';
import { ensureConfig, untagged, withWublTopic } from '../src/deploy.ts';
import { slug } from '../src/make.ts';
import { renderSkills, SKILL_COMMANDS, UPSTREAM_INCLUDED } from '../src/skills.ts';

describe('wubl deploy: the #wubl topic', () => {
  it('adds wubl and wubl-<role> once, keeping the author\'s topics first', () => {
    expect(withWublTopic(['music', 'bass'], 'instrument')).toEqual(['music', 'bass', 'wubl', 'wubl-instrument']);
    expect(withWublTopic(['wubl', 'wubl-effect'], 'effect')).toEqual(['wubl', 'wubl-effect']);
    expect(withWublTopic(undefined, 'effect')).toEqual(['wubl', 'wubl-effect']);
  });

  it('creates a config that publishes one staged index.html, tagged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wubl-cli-'));
    expect(() => ensureConfig(dir, { title: 'acid', role: 'instrument' }, [], [])).toThrow(/--relay/);
    const r = ensureConfig(dir, { title: 'acid', role: 'instrument' }, ['wss://r.example'], ['https://b.example']);
    expect(r.created).toBe(true);
    const yaml = readFileSync(r.path, 'utf8');
    expect(yaml).toContain('sourceDir: .napplet/publish');
    expect(yaml).toMatch(/topics:\n\s+- wubl\n\s+- wubl-instrument/);
    expect(yaml).toContain('for wubl, the music workstation');
  });

  it('edits an existing config in place: keeps comments, settings and the author\'s topics', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wubl-cli-'));
    mkdirSync(join(dir, '.napplet'));
    const path = join(dir, '.napplet/config.yaml');
    writeFileSync(path, '# mine\nversion: 1\nsourceDir: build\nrelays:\n  - wss://mine.example\nmetadata:\n  title: acid\n  description: my bass\n  topics:\n    - "#Bass"\n');
    const r = ensureConfig(dir, { title: 'acid', role: 'instrument' }, [], []);
    expect(r.added).toEqual(['wubl', 'wubl-instrument']);
    const yaml = readFileSync(path, 'utf8');
    expect(yaml).toContain('# mine');
    expect(yaml).toContain('sourceDir: build');
    expect(yaml).toContain('description: my bass');
    expect(yaml).toMatch(/- bass\n\s+- wubl\n\s+- wubl-instrument/);
    expect(ensureConfig(dir, { title: 'acid', role: 'instrument' }, [], []).added).toEqual([]);
  });

  it('flags any manifest without ["t","wubl"]', () => {
    const tagged = { item: { target: 'root' }, signedEvent: { tags: [['x', 'h'], ['t', 'wubl']] } };
    const bare = { item: { target: 'snap' }, template: { tags: [['t', 'music']] } };
    expect(untagged({ manifests: [tagged] })).toEqual([]);
    expect(untagged({ manifests: [tagged, bare] })).toEqual(['snap']);
  });
});

describe('wubl make / skills', () => {
  it('slugs an idea into a module id', () => {
    expect(slug('A detuned SUPERSAW pad, slow attack')).toBe('a-detuned-supersaw');
    expect(slug('303 acid line')).toBe('m303-acid-line');
  });
  it('directs new modules to the FLOW binding in the device package', () => {
    const guidance = renderSkills();
    expect(guidance).toContain('NAP-FLOW');
    expect(guidance).toContain('@wubl/device');
    expect(guidance).not.toContain('NAP-INC');
  });
  it('installs wubl\'s skills plus only the upstream ones that apply', () => {
    const [own, upstream] = SKILL_COMMANDS(false);
    expect(own).toEqual(['skills', 'add', 'sandwichfarm/wubl', '-y']);
    expect(upstream).toEqual(['skills', 'add', 'napplet/web', ...UPSTREAM_INCLUDED.flatMap((s) => ['-s', s.name]), '-y']);
  });
});

it.each(['@wubl', '@wubl.one'])('selects one runtime at build time for %s projects', async scope => {
  const dir = mkdtempSync(join(tmpdir(), 'wubl-module-'));
  try {
    const dependency = join(dir, 'node_modules', scope, 'device');
    mkdirSync(dependency, { recursive: true });
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(join(dir, 'src/main.ts'), "import { run } from '" + scope + "/device/flow'; run()");
    writeFileSync(join(dependency, 'package.json'), JSON.stringify({ exports: { '.': './legacy.js', './flow': './flow.js' } }));
    writeFileSync(join(dependency, 'legacy.js'), 'export function run() { window.napplet.flow.onOpened() }');
    writeFileSync(join(dependency, 'flow.js'), 'export function run() { window.flow.define() }');
    const direct = await buildModule(dir);
    const path = writeModule(dir, direct);
    const historical = await buildModule(dir, { historical: true });
    expect(readFileSync(path, 'utf8')).toBe(direct.html);
    expect(direct.html).toContain('window.flow.define');
    expect(direct.html).not.toContain('napplet');
    expect(historical.html).toContain('window.napplet.flow');
    expect(historical.html).not.toContain('window.flow.define');
    expect(historical.hash).not.toEqual(direct.hash);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
