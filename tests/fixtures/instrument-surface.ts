import { onTestFinished, vi } from 'vitest';

// Keep each instrument's real event handlers. Echo parameter edits as the
// host does and advance drawing only when the test requests the next frame.
export function instrumentSurface(specs: readonly { id: string; default: number }[], context: object | null = null) {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const params = Object.fromEntries(specs.map(p => [p.id, p.default]));
  const activity = new Map<number, number>();
  const api = {
    view: () => ({ params, activity }),
    setParam: vi.fn((id: string, value: number) => { params[id] = value; }),
    gesture: vi.fn(), saveState: vi.fn(),
  };
  class Control extends EventTarget {
    constructor(readonly tag: string) { super(); }
    dataset: Record<string, string> = {};
    style = {};
    append = vi.fn();
    setAttribute = vi.fn();
    setPointerCapture = vi.fn();
    getContext() { return context; }
    fire(type: string, fields: Record<string, number> = {}) {
      return this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, ...fields }));
    }
  }
  const created: Control[] = [];
  const createElement = (tag: string) => {
    const node = new Control(tag);
    created.push(node);
    return node;
  };
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('document', { head: createElement('head'), createElement, createElementNS: (_ns: string, tag: string) => createElement(tag) });
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  return {
    api, params, root: document.createElement('main'),
    control(id: string) {
      const match = created.find(el => el.dataset.param === id || el.tag === id);
      if (!match) throw Error('Missing instrument control ' + id);
      return match;
    },
    frame() {
      const draw = frames.shift();
      if (!draw) throw Error('Instrument did not schedule a frame');
      draw(16);
    },
  };
}
