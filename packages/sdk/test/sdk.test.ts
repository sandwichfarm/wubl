import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectToWubl, renderWublNotice, WUBL_DOMAINS, WUBL_NAPS, WUBL_TOPIC } from '../src/index.ts';

const g = globalThis as Record<string, unknown>;
afterEach(() => { delete g.napplet; delete g.window; vi.useRealTimers(); });

describe('@wubl/sdk', () => {
  it('exposes exactly the three wubl domains, each pinned to a NAP revision', () => {
    expect([...WUBL_DOMAINS]).toEqual(['inc', 'theme', 'resource']);
    for (const d of WUBL_DOMAINS) expect(WUBL_NAPS[d].source).toMatch(/^napplet\/naps/);
    expect(WUBL_TOPIC).toBe('wubl');
  });

  it('the notice says wubl module, links to wubl, and never says napplet', () => {
    for (const where of ['standalone', 'nip5d'] as const) {
      const html = renderWublNotice({ name: 'acid', role: 'instrument' }, where);
      expect(html).toContain('acid');
      expect(html).toContain('an instrument for wubl');
      expect(html).toContain('https://wubl.one');
      expect(html).toContain('What is a wubl module?');
      expect(html.toLowerCase()).not.toContain('napplet');
    }
    expect(renderWublNotice({ name: '<b>x</b>' }, 'nip5d')).not.toContain('<b>x</b>');
  });

  it('standalone: no window.napplet decides at once', async () => {
    const c = connectToWubl({ module: { name: 'x' }, onChannel: () => {} });
    expect(await c.kind).toBe('standalone');
  });

  it('a NIP-5D shell without INC is not wubl', async () => {
    g.napplet = {};
    expect(await connectToWubl({ module: { name: 'x' }, onChannel: () => {} }).kind).toBe('nip5d');
  });

  function fakeInc() {
    let opened: ((h: unknown) => void) | null = null;
    g.window = globalThis;
    g.napplet = { inc: { channel: { onOpened: (cb: (h: unknown) => void) => { opened = cb; return { close() { opened = null; } }; } } } };
    return { open: (h: unknown) => opened?.(h) };
  }

  it('a shell that opens the channel is wubl, and the module gets the handle', async () => {
    const inc = fakeInc();
    const got: unknown[] = [];
    const c = connectToWubl({ module: { name: 'x' }, onChannel: (h) => got.push(h), timeoutMs: 1000 });
    inc.open({ id: 'ch1' });
    expect(await c.kind).toBe('wubl');
    expect(got).toEqual([{ id: 'ch1' }]);
  });

  it('a shell with INC that never opens the channel is called not-wubl at the timeout; a late open still connects', async () => {
    vi.useFakeTimers();
    const inc = fakeInc();
    const got: unknown[] = [];
    const c = connectToWubl({ module: { name: 'x' }, onChannel: (h) => got.push(h), timeoutMs: 4000 });
    vi.advanceTimersByTime(4001);
    expect(await c.kind).toBe('nip5d');
    inc.open({ id: 'late' });
    expect(got).toEqual([{ id: 'late' }]);
  });
});
