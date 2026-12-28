// Diagnostic-only host bundle. This is evaluated in a throwaway page, never
// written to a package, staged Studio build, registry or application artifact.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { devicePolicies, reviewedEffect } from '@wubl/host/build';
import { sha } from '../standalone/manifest.mjs';
import { sdkFixture } from './inventory.mjs';

export async function fixturePolicy(root, spec, digest, effect = reviewedEffect) {
  if (spec.arm !== 'I' || !['transport','dsp'].includes(spec.series)) return null;
  // Regenerate the named, checked-in kernel and SDK independently of the
  // document handed to mount. No project, input document or guest grants a pin.
  const guest = await sdkFixture(root, 'I', spec.series);
  assert.equal(guest.artifact.sha256, digest, 'Wrong guest digest');
  const builtin = await effect();
  const html = readFileSync(join(root, 'devices/fx-saturate/dist/device.html'), 'utf8');
  assert.equal(sha(html), builtin.documentPin, 'Wrong effect digest');
  assert.equal(sha(builtin.source), builtin.applicationPin, 'Wrong processor digest');
  const entry = (id, html, hash) => ({ id, html, hash, interactive:false, role:'effect' });
  const entries = [
    entry('fx-saturate', html, builtin.documentPin),
    entry('diagnostic-' + spec.series, guest.source, digest),
  ];
  return devicePolicies(entries, entries.map(e => e.id), {
    text:builtin.source, contents:Buffer.from(builtin.source),
  });
}

export async function isolatedHost(root, policy) {
  let replacements = 0;
  const plugins = policy ? [{
    name:'isolated-probe',
    setup(builder) {
      builder.onLoad({ filter:/[/\\]generated[/\\]device-policies\.ts$/ }, () => {
        replacements++;
        return { contents:policy, loader:'ts' };
      });
    },
  }] : [];
  const built = await build({
    stdin:{ contents:"export { DeviceHost } from '@wubl/host'", resolveDir:join(root,'packages/host') },
    format:'iife', globalName:'TestHost', bundle:true, write:false, platform:'browser', plugins,
    absWorkingDir:root, define:{ 'import.meta.env.DEV':'false' }, logLevel:'silent', legalComments:'none',
  });
  assert.equal(replacements, policy ? 1 : 0, 'Wrong policy registration count');
  return built.outputFiles[0].text;
}

export async function probePage(page, url) {
  const policy = '<meta http-equiv="Content-Security-Policy" content="frame-src \'none\'">';
  // Match the Studio CSP. No script from the app or test host persists in this page.
  await page.route(url, route => route.fulfill({
    contentType:'text/html', body:'<!doctype html>' + policy + '<body>',
    headers:{ 'Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'none'" },
  }));
  await page.goto(url);
}
