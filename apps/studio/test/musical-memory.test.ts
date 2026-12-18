import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEMORY_LIMIT, readMusicalMemory, saveMusicalMemory, withMusicalMemory } from '../src/agent/musical-memory.ts';
import { MEMORY_TOOLS } from '../src/agent/tools-memory.ts';
import { offersOf } from '../src/chat-actions/registry.ts';
import { musicalMemoryAction } from '../src/chat-actions/musical-memory.ts';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('musical memory', () => {
  it('defaults off, caps stored notes, and keeps saved notes separate from the prompt source', () => {
    expect(withMusicalMemory('System')).toBe('System');
    saveMusicalMemory(' Prefer dry percussion. ');
    expect(readMusicalMemory()).toBe('Prefer dry percussion.');
    expect(withMusicalMemory('New song')).toContain('Prefer dry percussion.');
    expect(() => saveMusicalMemory('a'.repeat(MEMORY_LIMIT + 1))).toThrow('characters');
    expect(withMusicalMemory('Another song')).toContain('Prefer dry percussion.');
    saveMusicalMemory('');
    expect(withMusicalMemory('System')).toBe('System');
  });

  it('saves an agent suggestion only when approved by the musician', async () => {
    const result = await MEMORY_TOOLS[0]!.run({} as never, { note: 'Keep the bass centered.' });
    const action = offersOf(result)![0]!;
    expect(readMusicalMemory()).toBe('');
    expect(musicalMemoryAction.view({} as never, action).state).toBe('open');
    musicalMemoryAction.press({} as never, action, 'save');
    expect(musicalMemoryAction.view({} as never, action).outcome).toBe('Saved');
    expect(readMusicalMemory()).toBe('Keep the bass centered.');
  });
});
