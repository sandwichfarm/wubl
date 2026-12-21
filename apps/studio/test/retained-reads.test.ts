import { beforeEach, expect, it, vi } from 'vitest';
import { retainedReads } from '../src/ui/retained-reads.ts';

const tracker = vi.hoisted(() => ({ enabled:true, reads:new Set<string>() }));
vi.mock('svelte', () => ({
  untrack<T>(read: () => T) {
    const previous = tracker.enabled;
    tracker.enabled = false;
    try { return read(); } finally { tracker.enabled = previous; }
  },
}));

function subscribe(key: string) {
  if (tracker.enabled) tracker.reads.add(key);
}

class Fixture {
  #value = 1;
  get value() { subscribe('value'); return this.#value; }
  set value(value: number) { this.#value = value; }
  add(n: number) { return this.value + n; }
}

beforeEach(() => {
  tracker.enabled = true;
  tracker.reads.clear();
});

it('tracks data while visible and visibility alone after a hidden edit', () => {
  let active = true;
  const source = new Fixture();
  const view = retainedReads(source, () => { subscribe('active'); return active; });
  const add = view.add;
  expect(view.value).toBe(1);
  expect(add(2)).toBe(3);
  expect([...tracker.reads]).toEqual(['value']);

  active = false;
  tracker.reads.clear();
  view.value = 4;
  expect(view.value).toBe(4);
  expect(view.add).toBe(add);
  expect(add(2)).toBe(6);
  expect([...tracker.reads]).toEqual(['active']);

  active = true;
  tracker.reads.clear();
  source.value = 6;
  expect(add(2)).toBe(8);
  expect([...tracker.reads]).toEqual(['value']);
});

it('restores tracking when a hidden read throws', () => {
  const view = retainedReads({ get value() { subscribe('value'); throw Error('unavailable'); } }, () => {
    subscribe('active');
    return false;
  });
  expect(() => view.value).toThrow('unavailable');
  expect(tracker.enabled).toBe(true);
  expect([...tracker.reads]).toEqual(['active']);
});
