import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { assertBundledProcessor, isWorkbenchAsset, processorProgram, reviewedEffect } from '@wubl/host/build';

it('locates the exact reviewed script in the generated worker for coverage', async () => {
  const { source, applicationPin, digest } = await reviewedEffect();
  const { code, offset } = await processorProgram(source);
  expect(applicationPin).toBe(digest);
  expect(offset).toBeGreaterThan(0);
  expect(code.slice(offset, offset + source.length)).toBe(source);
});

it('preloads the Workbench parser and strict bootstrap without loading guest archives', () => {
  const assets = ['web/src/strict.ts', 'web/generated/strict-bootstrap.js'];
  for (const asset of assets) {
    expect(isWorkbenchAsset('/review/flow/' + asset)).toBe(true);
    expect(isWorkbenchAsset('C:\\build\\' + asset.replaceAll('/', '\\'))).toBe(true);
  }
  for (const other of [null, '/web/src/strict/document.ts', '/web/generated/bootstrap.ts', '/history/strict.ts',
    '/packages/host/history/history-fx.js', '/web/src/strict.ts.map']) expect(isWorkbenchAsset(other)).toBe(false);
});

it.each([['acid', 'instrument'], ['fx-saturate', 'effect']] as const)(
  'checks the compiled identity of %s against the reviewed registry', async (id, role) => {
    const bytes = new Uint8Array(readFileSync(new URL('../../../flow-guests/dist/' + id + '.wasm', import.meta.url)));
    await expect(assertBundledProcessor(bytes, id, role)).resolves.toBeUndefined();
    await expect(assertBundledProcessor(bytes, id + 'x', role)).rejects.toThrow('differs from registry');
    const other = role === 'instrument' ? 'effect' : 'instrument';
    await expect(assertBundledProcessor(bytes, id, other)).rejects.toThrow('differs from registry');
    await expect(assertBundledProcessor(bytes.slice(0, 8), id, role)).rejects.toThrow();
  },
);
