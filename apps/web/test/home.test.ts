import { afterEach, expect, it, vi } from 'vitest';

const motion = vi.hoisted(() => ({
  tick: vi.fn<(frame: () => void) => void>(),
  scroll: vi.fn(),
  position: 0,
}));
vi.mock('gsap', () => ({
  gsap: {
    registerPlugin: vi.fn(),
    ticker: { add: motion.tick },
    timeline: () => ({
      addLabel: vi.fn(),
      time: () => motion.position,
      to() { return this; },
      from() { return this; },
      fromTo() { return this; },
    }),
  },
}));
vi.mock('gsap/ScrollTrigger', () => ({ ScrollTrigger: { create: motion.scroll } }));

class PageElement {
  hidden = true;
  disabled = false;
  textContent = '';
  href = '';
  dataset: Record<string, string> = {};
  classList = { add: vi.fn(), toggle: vi.fn() };
  attributes = new Map<string, string>();
  actions = new Map<string, () => void | Promise<void>>();
  label?: PageElement;
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(name: string, run: () => void) { this.actions.set(name, run); }
  querySelector() { return this.label ??= new PageElement(); }
  appendChild(child: PageElement) { return child; }
}

function home(reduced: boolean, userAgent: string) {
  vi.resetModules();
  const elements = new Map<string, PageElement>();
  const scenes = Array.from({ length: 9 }, (_, i) => {
    const element = new PageElement();
    element.dataset.scene = String(i);
    return element;
  });
  const downloads = [new PageElement(), new PageElement()];
  const element = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, new PageElement());
    return elements.get(selector)!;
  };
  const tiles: PageElement[] = [];
  vi.stubGlobal('document', {
    documentElement: element('html'),
    querySelector: element,
    querySelectorAll: (selector: string) => selector === '.scene' ? scenes : downloads,
    createElementNS: (_namespace: string, type: string) => {
      const part = new PageElement();
      if (type === 'polygon') tiles.push(part);
      return part;
    },
  });
  vi.stubGlobal('navigator', { userAgent });
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal('location', { hash: '' });
  vi.stubGlobal('innerWidth', 640);
  vi.stubGlobal('window', {});
  vi.stubGlobal('__FACTS__', { version: 'test', modules: 5, instruments: 3, effects: 2, tools: 1, actions: 1 });
  const resize = vi.fn();
  const frame = vi.fn();
  vi.stubGlobal('addEventListener', resize);
  vi.stubGlobal('requestAnimationFrame', frame);
  const observe = vi.fn();
  let notify!: (entries: { isIntersecting: boolean; target: PageElement }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    observe = observe;
    constructor(callback: typeof notify) { notify = callback; }
  });
  return { element, scenes, downloads, observe, tiles, resize, frame, intersect: (entries: Parameters<typeof notify>[0]) => notify(entries) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  motion.position = 0;
});

it('follows visible sections without pinning reduced-motion readers or starting audio', async () => {
  const page = home(true, 'iPhone like Mac OS X');
  const blocked = vi.fn(() => { throw new Error('device unavailable'); });
  vi.stubGlobal('AudioContext', class { constructor() { blocked(); } });
  await import('../src/main.ts');
  expect(page.element('html').classList.add).toHaveBeenCalledWith('static');
  expect(page.observe.mock.calls.map(([section]) => section)).toEqual(page.scenes);
  expect(motion.scroll).not.toHaveBeenCalled();
  expect(page.downloads.every(link => !link.href)).toBe(true);
  expect(page.element('#scn').textContent).toBe('RING');
  page.intersect([
    { target: page.scenes[5]!, isIntersecting: true },
    { target: page.scenes[6]!, isIntersecting: false },
  ]);
  page.frame.mock.calls.at(-1)![0]();
  expect(page.element('#scn').textContent).toBe('ENGINE');
  expect(page.element('#machine').textContent).toContain('SOUND OFF');
  expect(blocked).not.toHaveBeenCalled();
  const button = page.element('#sound');
  await button.actions.get('click')!();
  expect(blocked).toHaveBeenCalledOnce();
  expect(button.label?.textContent).toBe('UNAVAILABLE');
  expect(button.disabled).toBe(false);
  expect(button.attributes.has('aria-pressed')).toBe(false);
});

it('keeps animated module solos and metering wired across a responsive resize', async () => {
  const page = home(false, 'Linux x86_64');
  const { Sound } = await import('../src/sound.ts');
  const solo = vi.spyOn(Sound.prototype, 'solo');
  const level = vi.spyOn(Sound.prototype, 'level').mockReturnValue(0.25);
  vi.spyOn(Sound.prototype, 'on', 'get').mockReturnValue(true);
  await import('../src/main.ts');
  expect(page.downloads.every(link => link.href.endsWith('/wubl-linux-x64.tar.gz'))).toBe(true);
  const art = page.element('#art');
  const narrow = art.attributes.get('viewBox');
  vi.stubGlobal('innerWidth', 1366);
  page.resize.mock.calls.find(([name]) => name === 'resize')![1]();
  expect(art.attributes.get('viewBox')).not.toBe(narrow);
  motion.position = 3 * 2.4;
  motion.tick.mock.calls[0]![0]();
  expect(page.element('#scn').textContent).toBe('SOUND');
  const modules = page.tiles.filter(tile => tile.actions.has('pointerenter'));
  expect(modules).toHaveLength(4);
  for (const tile of modules) {
    await tile.actions.get('pointerenter')!();
    await tile.actions.get('pointerleave')!();
  }
  expect(solo.mock.calls.flat()).toEqual(['drums', null, 'bass', null, 'keys', null, 'air', null]);
  for (const layer of ['air', 'bass', 'keys', 'drums'] as const) expect(level).toHaveBeenCalledWith(layer);
});
