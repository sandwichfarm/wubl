import { afterEach, expect, it, vi } from 'vitest';
import { copyText, edit, hasSelection } from '../src/ui/clipboard.ts';

afterEach(() => vi.unstubAllGlobals());

it('prefers the desktop bridges and does not retry a refused cut on a different selection', async () => {
  const copy = vi.fn().mockResolvedValue(undefined);
  const run = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('window gone'));
  const writeText = vi.fn();
  const execCommand = vi.fn();
  vi.stubGlobal('window', { wublAgent: { copy }, wublEdit: { run } });
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('document', { execCommand });
  expect(await copyText('copied')).toBe(true);
  expect(copy).toHaveBeenCalledWith('copied');
  expect(writeText).not.toHaveBeenCalled();
  expect(await edit('selectAll')).toBe(true);
  expect(await edit('cut')).toBe(false);
  expect(run.mock.calls.flat()).toEqual(['selectAll', 'cut']);
  expect(execCommand).not.toHaveBeenCalled();
});

it('falls back to the browser clipboard for text and only inserts after an accepted paste', async () => {
  const denied = new Error('permission denied');
  const writeText = vi.fn().mockResolvedValue(undefined);
  const readText = vi.fn().mockResolvedValueOnce('verse\nchorus').mockRejectedValueOnce(denied);
  const insert = vi.fn();
  vi.stubGlobal('window', { wublAgent: { copy: vi.fn().mockRejectedValue(denied) } });
  vi.stubGlobal('navigator', { clipboard: { writeText, readText } });
  expect(await copyText('selection')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('selection');
  expect(await edit('paste')).toBe(false);
  expect(readText).not.toHaveBeenCalled();
  expect(await edit('paste', insert)).toBe(true);
  expect(await edit('paste', insert)).toBe(false);
  expect(insert).toHaveBeenCalledExactlyOnceWith('verse\nchorus');
});

it.each([true, false])('restores every selected range after a legacy copy (accepted %s)', async accepted => {
  const original = [{ index: 0 }, { index: 1 }];
  const ranges = [...original];
  const selection = {
    get isCollapsed() { return !ranges.length; },
    get rangeCount() { return ranges.length; },
    getRangeAt: (i: number) => ({ cloneRange: () => ({ ...ranges[i]! }) }),
    removeAllRanges: () => { ranges.length = 0; },
    addRange: (r: { index: number }) => ranges.push(r),
    toString: () => '',
  };
  vi.stubGlobal('window', { getSelection: () => selection });
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
  let attached = false;
  const field = {
    value: '', style: {}, setAttribute: vi.fn(),
    select: selection.removeAllRanges,
    remove: () => { attached = false; },
  };
  let duringCopy: { attached: boolean; selected: boolean } | undefined;
  const execCommand = vi.fn(() => {
    duringCopy = { attached, selected: hasSelection() };
    if (!accepted) throw new Error('copy blocked');
    return true;
  });
  vi.stubGlobal('document', {
    createElement: () => field,
    body: { append: () => { attached = true; } },
    execCommand,
  });
  expect(hasSelection()).toBe(true);
  expect(await copyText('B♭')).toBe(accepted);
  expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy');
  expect(duringCopy).toEqual({ attached: true, selected: false });
  expect(field.value).toBe('B♭');
  expect(attached).toBe(false);
  expect(ranges).toEqual(original);
  expect(ranges[0]).not.toBe(original[0]);
});
