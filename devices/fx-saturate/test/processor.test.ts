import { expect, it, vi } from 'vitest';
import { runProcessor } from '@wubl/device/flow';
import { definition } from '../src/device.ts';

vi.mock('@wubl/device/flow', () => ({ runProcessor: vi.fn() }));

it('registers the unmodified effect with Studio controls in the worker entry', async () => {
  await import('../src/processor.ts');
  expect(runProcessor).toHaveBeenCalledOnce();
  expect(vi.mocked(runProcessor).mock.calls[0]![0]).toBe(definition);
  expect(definition.surface).toBeUndefined();
  expect(definition.pages.map(page => page.params)).toEqual([['type', 'drive', 'tone', 'mix'], ['out']]);
});
