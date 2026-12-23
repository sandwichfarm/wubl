import { afterEach, describe, expect, it, vi } from 'vitest';
import { deviceFlow } from '../../../tests/fixtures/device-flow.ts';
import { connectToWubl, incOnChannelOpened, renderWublNotice, WUBL_DOMAINS, WUBL_NAPS, WUBL_TOPIC } from '../src/index.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('rebuilds the prior inbound callback on the granted device flow without a channel grant', async () => {
  const { connect } = deviceFlow();
  const onChannel = vi.fn();
  const c = connectToWubl({ module: { name: 'older' }, onChannel });
  const { replies } = connect('old');
  expect(await c.kind).toBe('wubl');
  const [handle] = onChannel.mock.calls[0];
  handle.emit({ type: 'hello' });
  expect(replies).toEqual([{ type: 'hello', transport: 'legacy' }]);
  c.close();
  connect('other');
  expect(onChannel).toHaveBeenCalledOnce();
});

it('supports the old inbound subscription only on an authorized device flow', () => {
  const opened = vi.fn();
  expect(() => incOnChannelOpened(opened)).toThrow('did not grant');
  vi.stubGlobal('napplet', { inc: { channel: { onOpened: opened } } });
  expect(() => incOnChannelOpened(opened)).toThrow('did not grant');
  const { connect } = deviceFlow();
  const sub = incOnChannelOpened(opened);
  expect(connect('wrong', { format: 'text' }).handle.close).toHaveBeenCalledOnce();
  connect('old');
  sub.close();
  connect('new');
  expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'old', peer: 'shell' }));
});

describe('@wubl/sdk', () => {
  it('exposes exactly the three wubl domains, each pinned to a NAP revision', () => {
    expect([...WUBL_DOMAINS]).toEqual(['flow', 'theme', 'resource']);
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
    const c = connectToWubl({ module: { name: 'x' }, onFlow: () => {} });
    expect(await c.kind).toBe('standalone');
  });

  it('a NIP-5D shell without FLOW is not wubl', async () => {
    vi.stubGlobal('napplet', {});
    expect(await connectToWubl({ module: { name: 'x' }, onFlow: () => {} }).kind).toBe('nip5d');
  });

  it('accepts the device format and clock only and stops listening on close', async () => {
    const { connect } = deviceFlow();
    const onFlow = vi.fn();
    const c = connectToWubl({ module: { name: 'x' }, onFlow, timeoutMs: 1000 });
    for (const other of [{ format: 'text' }, { ticksPerSecond: 1000 }, { capacity: 1 }]) {
      expect(connect('other', other).handle.close).toHaveBeenCalledOnce();
    }
    const { handle } = connect('first');
    expect(await c.kind).toBe('wubl');
    expect(onFlow).toHaveBeenCalledExactlyOnceWith(handle);
    c.close();
    connect('after-close');
    expect(onFlow).toHaveBeenCalledOnce();
  });

  it('accepts a late flow after the notice without changing the original detection result', async () => {
    vi.useFakeTimers();
    const { connect } = deviceFlow();
    const onFlow = vi.fn();
    const c = connectToWubl({ module: { name: 'x' }, onFlow, notice: false });
    vi.advanceTimersByTime(4001);
    expect(await c.kind).toBe('nip5d');
    const { handle } = connect('late');
    expect(onFlow).toHaveBeenCalledExactlyOnceWith(handle);
    expect(await c.kind).toBe('nip5d');
  });
});

it('can suppress notices without a shell and time out with notices enabled in a generic FLOW shell', async () => {
  const opts = { module: { name: 'delayed' }, onFlow: vi.fn() };
  expect(await connectToWubl({ ...opts, notice: false }).kind).toBe('standalone');
  vi.useFakeTimers();
  deviceFlow();
  const guest = connectToWubl(opts);
  vi.advanceTimersByTime(4000);
  expect(await guest.kind).toBe('nip5d');
  guest.close();
});
