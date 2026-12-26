// Needs headless Chromium (npx playwright install chromium). Run with: pnpm test:tooling
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { buildModule } from '../../packages/cli/src/build.ts';
import { runConformance, runWubl } from '../../packages/conformance/src/index.ts';

import { BUNDLED_DEVICES } from '../../apps/studio/src/generated/devices.ts';
import { BUNDLED_DEVICE_PINS } from '../../apps/studio/src/generated/device-pins.ts';
import { BUNDLED_WASM, BUNDLED_WASM_PINS } from '../../apps/studio/src/generated/wasm-devices.ts';
import { LEGACY_DEVICES } from '../../apps/studio/src/generated/legacy-devices.ts';

const directory = mkdtempSync(join(tmpdir(), 'wubl-builtins-'));
function artifact(name: string, source: string | Uint8Array) {
  const path = join(directory, name);
  writeFileSync(path, source);
  return path;
}

const fx = (f: string) => join(import.meta.dirname, 'fixtures', f);
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true, args: ['--mute-audio'] }); });
afterAll(async () => {
  rmSync(directory, { force: true, recursive: true });
  await browser.close();
});

describe('standalone FLOW', () => {
  it('pins exactly the 50 reviewed HTML modules independently of runtime project data', () => {
    const ids = BUNDLED_DEVICES.map(device => device.id);
    expect(ids).toHaveLength(50);
    expect(Object.isFrozen(BUNDLED_DEVICE_PINS)).toBe(true);
    expect(Object.keys(BUNDLED_DEVICE_PINS)).toEqual(ids);
  });

  it.each(BUNDLED_DEVICES.map(({ id }) => id))('checks every declared capability in %s over the isolated iframe', async id => {
    const device = BUNDLED_DEVICES.find(entry => entry.id === id)!;
    expect(device).toMatchObject({ protocol: 'flow', projection: 'iframe', hash: BUNDLED_DEVICE_PINS[id] });
    expect(device.html).not.toMatch(/napplet|['"]flow\.(?:opened|pull|signal)['"]/i);
    const report = await runConformance(artifact(id + '.html', device.html), {
      browser, protocol: 'flow', applicationPin: BUNDLED_DEVICE_PINS[id], currentSdk: true,
    });
    expect(report.artifact.sha256).toBe(device.hash);
    expect(report.wubl.checks.filter(check => !check.ok)).toEqual([]);
    expect(report.module).toMatchObject({ role: device.role, transport: 'flow', encodings: ['f32'] });
    expect(report.ok).toBe(true);
  }, 60_000);

  it('admits a diagnostic build of the interactive surface with production dependencies', async () => {
    const built = await buildModule(join(import.meta.dirname, '../../devices/torus'), { minify: false });
    const report = await runWubl(built.html, { browser, protocol: 'flow', applicationPin: built.hash });
    expect(report.checks.filter(check => !check.ok)).toEqual([]);
  }, 60_000);

  const variants = ['acid', 'fx-saturate'].flatMap(id => [{ id, pinned: true }, { id, pinned: false }]);
  it.each(variants)('checks the compiled $id (application pin $pinned) with the same fixtures', async ({ id, pinned }) => {
    const device = BUNDLED_WASM[id]!;
    const path = artifact(id + '.wasm', device.wasm);
    const applicationPin = pinned ? BUNDLED_WASM_PINS[id] : undefined;
    const report = await runConformance(path, { browser, protocol: 'flow', applicationPin });
    expect(report.artifact.sha256).toBe(device.hash);
    expect(report.wubl.checks.filter(check => !check.ok)).toEqual([]);
    expect(report.ok).toBe(true);
    await expect(runConformance(path, { browser })).rejects.toThrow(/requires FLOW/);
  }, 60_000);

  it('checks a single inert document without an application pin or historical guest', async () => {
    const gain = await runConformance(fx('gain.html'), { browser, protocol: 'flow' });
    expect(gain.module).toMatchObject({ name: 'Inline gain', role: 'effect', transport: 'flow' });
    expect(gain.wubl.checks.filter(check => !check.ok)).toEqual([]);
    expect(gain.ok).toBe(true);
  }, 60_000);

  it('refuses unsupported JavaScript caller bindings before starting a browser page', async () => {
    const before = browser.contexts().length;
    for (const protocol of ['FLOW', 'unknown', null]) {
      await expect(Reflect.apply(runWubl, null, ['<script></script>', { browser, protocol }])).rejects.toThrow(/Unsupported module binding/);
    }
    await expect(runConformance(fx('gain.html'), { browser, applicationPin: BUNDLED_DEVICE_PINS.acid }))
      .rejects.toThrow(/Application pins require FLOW/);
    expect(browser.contexts()).toHaveLength(before);
  });

  it('rejects altered bytes before launching a reviewed guest and keeps frame access private', async () => {
    const { html } = BUNDLED_DEVICES[0]!;
    const before = browser.contexts().length;
    await expect(runWubl(html + ' ', { browser, protocol: 'flow', applicationPin: BUNDLED_DEVICE_PINS.acid }))
      .rejects.toThrow(/pin mismatch/);
    await expect(runWubl(html, { browser, protocol: 'flow' })).rejects.toThrow(/FLOW document/);
    expect(browser.contexts()).toHaveLength(before);
  });
});

describe('@wubl/conformance', () => {
  it('passes a built SDK module on both passes, including the outside-wubl notice', async () => {
    const acid = LEGACY_DEVICES.find(device => device.id === 'acid')!;
    const r = await runConformance(artifact('historical.html', acid.html), { browser, budgetMs: 5 });
    expect(r.artifact.sha256).toBe(acid.hash);
    expect(r.wubl.checks.filter((c) => !c.ok)).toEqual([]);
    expect('ok' in r.upstream && r.upstream.ok).toBe(true);
    expect(r.module?.name).toBe('acid');
    expect(r.ok).toBe(true);
  }, 60_000);

  it('runs an unchanged hand-written 0.3.0 module through the guest adapter', async () => {
    const r = await runConformance(fx('handwritten.html'), { browser, budgetMs: 5 });
    expect(r.module).toMatchObject({ protocol: '0.3.0', transport: 'legacy' });
    expect(r.wubl.checks.filter((c) => !c.ok && c.severity === 'error')).toEqual([]);
    expect(r.wubl.checks.find((c) => c.name.includes('notice'))).toMatchObject({ ok: false, severity: 'warning' });
    expect(r.ok).toBe(true);
  }, 60_000);

  it('runs a direct hand-written FLOW module with timed pulls and transferred output', async () => {
    const r = await runConformance(fx('flow.html'), { browser, budgetMs: 5 });
    expect(r.module).toMatchObject({ protocol: '0.6.0', transport: 'flow' });
    expect('ok' in r.upstream && r.upstream.ok).toBe(true);
    expect(r.wubl.checks.filter(c => !c.ok).map(c => c.severity)).toEqual(['warning']);
    expect(r.ok).toBe(true);
  }, 60_000);

  it('releases the check page in a reused browser when the module overwrites the bootstrap', async () => {
    const before = browser.contexts().length;
    await expect(runWubl('<script>delete window.__wublOpen</script>', { browser })).rejects.toThrow('frame did not boot');
    expect(browser.contexts()).toHaveLength(before);
  });

  it.each(['f32', 'i16b64'])('preserves %s effect input and snapshots output before reuse', async encoding => {
    const effect = `<script>
      window.napplet?.flow?.onOpened(flow => {
        const encoding = '${encoding}';
        flow.onSignal(m => {
          if (m.type === 'configure' && m.encoding === encoding) flow.signal({ type: 'ready' });
        });
        flow.onPull(({ id, start, length, payload }) => {
          const input = payload.input;
          if (input && (encoding === 'f32' ? !(input instanceof Float32Array) : typeof input !== 'string')) {
            return flow.fail(id, 'unexpected input encoding in device realm');
          }
          const samples = new Float32Array(length * 2 + 1).subarray(1);
          if (input instanceof Float32Array) samples.set(input);
          const pcm = encoding === 'f32' ? samples : input || btoa('\\0'.repeat(length * 4));
          flow.reply(id, { type: 'block', t0: start, frames: length, pcm });
          samples.fill(NaN);
          if (!samples.byteLength) flow.signal({ type: 'fault', message: 'scratch buffer detached' });
        });
        flow.signal({ type: 'hello', protocol: '0.3.0', name: 'copy', role: 'effect',
          encodings: [encoding], params: [], pages: [] });
      });
    </script>`;
    const r = await runWubl(effect, { browser, budgetMs: 5 });
    expect(r.hello?.transport).toBeUndefined();
    expect(r.checks.filter(c => !c.ok && c.severity === 'error')).toEqual([]);
  }, 60_000);

  it('fails a module that answers a render twice', async () => {
    const r = await runConformance(fx('broken.html'), { browser, upstream: false });
    expect(r.ok).toBe(false);
    expect(r.wubl.checks.find((c) => c.name === 'one block per render, right shape')).toMatchObject({ ok: false });
  }, 60_000);
});
