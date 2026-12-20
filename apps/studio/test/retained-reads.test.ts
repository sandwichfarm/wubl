import { beforeEach, expect, it, vi } from 'vitest';
import { untrack } from 'svelte';
import { retainedReads } from '../src/ui/retained-reads.ts';

vi.mock('svelte', () => ({ untrack: vi.fn((read: () => unknown) => read()) }));

class Fixture {
  #value = 1;
  get value() { return this.#value; }
  set value(value: number) { this.#value = value; }
  add(n: number) { return this.#value + n; }
}

beforeEach(() => { vi.mocked(untrack).mockClear(); });

it('keeps class receivers intact and untracks hidden getters and methods', () => {
  let active = true;
  const source = new Fixture(), view = retainedReads(source, () => active);
  expect(view.value).toBe(1);
  expect(view.add(2)).toBe(3);
  expect(untrack).not.toHaveBeenCalled();
  active = false;
  expect(view.value).toBe(1);
  expect(view.add(2)).toBe(3);
  expect(untrack).toHaveBeenCalled();
  view.value = 4;
  active = true;
  expect(view.value).toBe(4);
  expect(view.add(2)).toBe(6);
});
