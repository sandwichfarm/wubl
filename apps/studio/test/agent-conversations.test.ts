import { describe, expect, it } from 'vitest';
import { settle, toAnthropic, toChat, type Turn } from '../src/agent/history.ts';
import { ConvStore, memoryConversations, MB, planClearing, titleOf, type ConvBody, type ConvMeta } from '../src/agent/conversations.ts';

const TURNS: Turn[] = [
  { role: 'user', text: 'make a bassline' },
  { role: 'assistant', text: 'Reading the session.', calls: [{ id: 'call.1', name: 'get_session', input: {} }] },
  { role: 'tool', results: [{ id: 'call.1', content: '{"bpm":120}' }] },
  { role: 'assistant', text: 'Writing it.', calls: [{ id: 'c2', name: 'write_clip', input: { track: 2 } }, { id: 'c3', name: 'transport', input: { action: 'play' } }] },
  { role: 'tool', results: [{ id: 'c2', content: '{"ok":true}' }, { id: 'c3', content: '{"error":"x"}', error: true }] },
  { role: 'assistant', text: 'Done.', calls: [] },
  { role: 'user', text: 'darker' },
];

describe('conversation history', () => {
  it('converts to Claude messages: alternating roles, tool results in user turns, ids made safe', () => {
    const m = toAnthropic(TURNS);
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user']);
    expect(m[1]!.content).toEqual([{ type: 'text', text: 'Reading the session.' }, { type: 'tool_use', id: 'call_1', name: 'get_session', input: {} }]);
    expect(m[2]!.content).toEqual([{ type: 'tool_result', tool_use_id: 'call_1', content: '{"bpm":120}' }]);
    expect((m[4]!.content as { is_error?: boolean }[])[1]!.is_error).toBe(true);
  });

  it('merges a tool result and the next message into one user turn', () => {
    const m = toAnthropic([...TURNS.slice(0, 3), { role: 'user', text: 'and louder' }]);
    expect(m.at(-1)!.role).toBe('user');
    expect((m.at(-1)!.content as { type: string }[]).map((b) => b.type)).toEqual(['tool_result', 'text']);
  });

  it('sends Claude’s own blocks back verbatim (thinking included) while it stays on Claude', () => {
    const native = [{ type: 'thinking', thinking: 'hmm', signature: 'sig' }, { type: 'text', text: 'Hi' }];
    const m = toAnthropic([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hi', calls: [], native }]);
    expect(m[1]!.content).toEqual(native);
    // On an OpenAI-style connection the same turn is its text only.
    expect(toChat([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hi', calls: [], native }])[1]).toEqual({ role: 'assistant', content: 'Hi' });
  });

  it('converts to chat completions: one tool message per result', () => {
    const c = toChat(TURNS);
    expect(c.map((x) => x.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool', 'tool', 'assistant', 'user']);
    expect(c[1]).toEqual({ role: 'assistant', content: 'Reading the session.', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_session', arguments: '{}' } }] });
    expect(c[2]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: '{"bpm":120}' });
  });

  it('settles a history that broke mid-turn', () => {
    const h: Turn[] = [...TURNS.slice(0, 6), { role: 'user', text: 'x' }, { role: 'assistant', text: '', calls: [{ id: 'z', name: 'get_session', input: {} }] }];
    settle(h);
    expect(h).toEqual(TURNS.slice(0, 6));
  });
});

const meta = (id: string, used: number, bytes: number, extra: Partial<ConvMeta> = {}): ConvMeta => ({
  id, title: id, connection: null, project: null, projectName: '', created: used, updated: used, used, pinned: false, messages: 1, bytes, search: '', ...extra,
});
const body = (id: string, size: number): ConvBody => ({ id, entries: [{ kind: 'user', text: 'x'.repeat(size) }], history: [] });

describe('conversation storage', () => {
  it('plans clearing least recently used first, never pinned or kept ones', () => {
    const ms = [meta('a', 1, 40), meta('b', 2, 40, { pinned: true }), meta('c', 3, 40), meta('d', 4, 40), meta('e', 0, 40, { cleared: 5 })];
    expect(planClearing(ms, 100, new Set())).toEqual(['a', 'c']);
    expect(planClearing(ms, 50, new Set(['a']))).toEqual(['c', 'd']);
    expect(planClearing(ms, 0, new Set(['a', 'c', 'd']))).toEqual([]);
  });

  it('keeps within the budget, leaving titles of what it cleared', async () => {
    let t = 0;
    const db = memoryConversations();
    const store = new ConvStore(db, () => 10, async () => null, () => ++t);
    const keep = new Set<string>();
    for (const id of ['one', 'two', 'three']) await store.save(meta(id, ++t, 0), body(id, 3 * MB), keep);
    // The fourth pushes past 10 MB: the oldest goes.
    const cleared = await store.save(meta('four', ++t, 0), body('four', 3 * MB), keep);
    expect(cleared.count).toBe(1);
    expect(cleared.titles).toEqual(['one']);
    const all = await store.list();
    expect(all.find((m) => m.id === 'one')!.cleared).toBeGreaterThan(0);
    expect(await store.body('one')).toBeNull();
    expect((await store.body('four'))!.entries).toHaveLength(1);
  });

  it('clears and retries when a write fails for want of space', async () => {
    const db = memoryConversations(7 * MB);
    const store = new ConvStore(db, () => 'auto', async () => null);
    let t = 0;
    await store.save(meta('a', ++t, 0), body('a', 3 * MB), new Set());
    await store.save(meta('b', ++t, 0), body('b', 3 * MB), new Set());
    const cleared = await store.save(meta('c', ++t, 0), body('c', 3 * MB), new Set(['b']));
    expect(cleared.titles).toEqual(['a']);
    expect(db.used()).toBeLessThanOrEqual(7 * MB);
    // Nothing left that may go: the write fails rather than clearing a kept one.
    await expect(store.save(meta('d', ++t, 0), body('d', 3 * MB), new Set(['b', 'c']))).rejects.toThrow();
  });

  it('clears when the browser reports wubl’s storage nearly full', async () => {
    const db = memoryConversations();
    let usage = 0;
    const store = new ConvStore(db, () => 'auto', async () => ({ usage, quota: 100 * MB }));
    await store.save(meta('a', 1, 0), body('a', 5 * MB), new Set());
    await store.save(meta('b', 2, 0), body('b', 5 * MB), new Set());
    usage = 95 * MB; // something else filled the disk
    const cleared = await store.save(meta('c', 3, 0), body('c', 1 * MB), new Set());
    expect(cleared.titles).toEqual(['a', 'b']);
  });

  it('titles come from the first message', () => {
    expect(titleOf('  make a\nbassline ')).toBe('make a bassline');
    expect(titleOf('x'.repeat(80))).toHaveLength(58);
  });
});
