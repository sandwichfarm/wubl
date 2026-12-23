import { afterEach, expect, it, vi } from 'vitest';
import { TorusView } from '../src/instrument/view.ts';
import { homePoseForViewport } from '../src/instrument/stage.ts';
import { mix3, shelfPoint } from '../src/instrument/motion.ts';

// Exercise real Three geometry, cameras and ray casting without opening a GPU
// context. The first renderer request fails as it can on a low-memory device.
const gpu = vi.hoisted(() => ({
  requests: [] as boolean[],
  software: false,
  draw: vi.fn(),
  disposeRenderer: vi.fn(),
  disposeEnvironment: vi.fn(),
  disposeTexture: vi.fn(),
}));

vi.mock('three', async importOriginal => {
  const three = await importOriginal<typeof import('three')>();
  class Renderer {
    domElement: HTMLCanvasElement;
    constructor(options: { canvas: HTMLCanvasElement; antialias: boolean }) {
      gpu.requests.push(options.antialias);
      if (options.antialias) throw new Error('Multisampling unavailable');
      this.domElement = options.canvas;
    }
    getContext() {
      return {
        getExtension: () => gpu.software ? { UNMASKED_RENDERER_WEBGL: 1 } : null,
        getParameter: () => 'SwiftShader',
      };
    }
    render = gpu.draw;
    setPixelRatio = vi.fn();
    setClearColor = vi.fn();
    setSize = vi.fn();
    dispose = gpu.disposeRenderer;
  }
  class Environment {
    fromScene() {
      const texture = new three.Texture();
      texture.addEventListener('dispose', gpu.disposeTexture);
      return { texture };
    }
    dispose = gpu.disposeEnvironment;
  }
  return { ...three, WebGLRenderer: Renderer, PMREMGenerator: Environment };
});

afterEach(() => {
  vi.unstubAllGlobals();
  gpu.requests.length = 0;
  gpu.software = false;
  vi.clearAllMocks();
});

function mountView(software = false) {
  gpu.software = software;
  const rect = { width: 1180, height: 740, left: 0, top: 0 };
  const events = new EventTarget();
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  vi.stubGlobal('document', {
    createElement: () => ({
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
      get clientWidth() { return rect.width; },
      get clientHeight() { return rect.height; },
      getBoundingClientRect: () => rect,
      getContext: () => null,
    }),
  });
  return { rect, view: new TorusView(document.createElement('canvas')) };
}

function paint(view: TorusView) {
  let now = 0;
  vi.stubGlobal('performance', { now: () => now });
  return (time: number) => {
    now = time;
    const before = gpu.draw.mock.calls.length;
    view.render();
    return gpu.draw.mock.calls.length > before;
  };
}

it('reuses an empty software stage until the scene, camera or WebGL context changes', ({ onTestFinished }) => {
  const { view } = mountView(true);
  onTestFinished(() => view.dispose());
  const draw = paint(view);
  expect(draw(0)).toBe(true);
  expect(draw(16)).toBe(false);
  expect(draw(200)).toBe(false);
  view.setPose(0.1, 0.3);
  expect(draw(220)).toBe(true);
  expect(draw(236)).toBe(false);
  expect(draw(300)).toBe(false);
  view.setDetail(4);
  expect(draw(305)).toBe(true);
  view.resize();
  expect(draw(705)).toBe(true);
  view.zoomBy(0.3);
  expect(draw(1105)).toBe(true);
  view.renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
  expect(draw(1505)).toBe(true);
  view.setLift(0.5);
  expect(draw(1905)).toBe(true);
  expect(draw(2305)).toBe(false);
});

it('allows time for audio after a slow software frame and draws immediately after a pause', ({ onTestFinished }) => {
  const { view } = mountView(true);
  onTestFinished(() => view.dispose());
  const draw = paint(view);
  view.place([], [{ shape: 'sphere', instrument: 'pulse', scale: 1, on: true, volume: 1 }], 1, []);
  expect([0, 16, 79, 80, 180, 279, 280, 1000].map(draw)).toEqual([
    true, false, false, true, false, false, true, true,
  ]);
  // A populated stage can take over 320 ms to draw on a software renderer.
  expect([1380, 1639, 1640, 2400].map(draw)).toEqual([false, false, true, true]);
});

it('keeps every hardware draw', ({ onTestFinished }) => {
  const { view } = mountView();
  onTestFinished(() => view.dispose());
  expect([0, 8, 16].map(paint(view))).toEqual([true, true, true]);
});

it('falls back to single sampling, fits upright glass after rotation and frees the room on teardown', () => {
  const { rect, view } = mountView();
  try {
    expect(gpu.requests).toEqual([true, false]);
    view.resize();
    const landscape = view.distance();
    view.zoomBy(0.3);
    const zoomed = view.distance();
    expect(zoomed).toBeLessThan(landscape);
    rect.width = 390;
    const pose = homePoseForViewport(rect.width, rect.height);
    view.setPose(pose.yaw, pose.pitch, pose.roll);
    view.resize();
    expect(view.distance()).toBeCloseTo(zoomed);
    view.fitView(pose);
    expect(view.distance()).toBeGreaterThan(landscape);
    const bounds = view.screenBounds()!;
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.right).toBeLessThan(rect.width);
    const center = bounds.left + bounds.width / 2;
    const mid = bounds.top + bounds.height / 2;
    expect(view.shellLocal(center, mid)).toBeNull();
    expect(view.shellLocal(center + bounds.width * 0.4, mid)).not.toBeNull();
  } finally {
    view.dispose();
  }
  expect(gpu.disposeTexture).toHaveBeenCalledTimes(1);
  expect(gpu.disposeEnvironment).toHaveBeenCalledTimes(1);
  expect(gpu.disposeRenderer).toHaveBeenCalledTimes(1);
});

it('maps a drag into the shelf plane at the canvas offset and rejects points behind the camera', ({ onTestFinished }) => {
  const { rect, view } = mountView();
  onTestFinished(() => view.dispose());
  rect.left = 47;
  rect.top = 83;
  view.resize();
  const bounds = view.screenBounds()!;
  const cx = rect.left + rect.width / 2;
  const cy = bounds.bottom;
  const start = shelfPoint(view.shelfAt(cx - 160, cy)!);
  const end = shelfPoint(view.shelfAt(cx + 160, cy)!);
  expect(start.x).toBeLessThan(0);
  expect(end.x).toBeCloseTo(-start.x, 8);
  const quarter = mix3(start, end, 0.25);
  const actual = view.shelfAt(cx - 80, cy)!;
  expect(actual.x).toBeCloseTo(quarter.x, 8);
  expect(actual.y).toBeCloseTo(quarter.y, 8);
  expect(view.shelfAt(cx, cy - 20)!.y).toBeGreaterThan(actual.y);
  view.setDistance(view.nearDistance());
  view.screenBounds();
  expect(view.shelfAt(cx, cy)).toBeNull();
});

it('preserves the direction of a screen pull across zoom levels and caps a large jump', ({ onTestFinished }) => {
  const { view } = mountView();
  onTestFinished(() => view.dispose());
  view.resize();
  view.setPose(0, 0);
  const drag = (dx: number, dy: number) => view.screenStep(Math.PI / 2, 0, dx, dy, 0.16);
  const far = drag(8, -8);
  expect(far.du).toBeLessThan(0);
  expect(far.dv).toBeGreaterThan(0);
  view.zoomBy(0.35);
  const near = drag(8, -8);
  expect(near.du).toBeGreaterThan(far.du);
  expect(near.dv).toBeLessThan(far.dv);
  const jump = drag(740, -740);
  expect(Math.hypot(jump.du, jump.dv)).toBeCloseTo(0.8, 8);
  expect(jump.du / jump.dv).toBeCloseTo(near.du / near.dv, 8);
});

it('hit-tests a pending plus in canvas coordinates and retires it when the body arrives', ({ onTestFinished }) => {
  const { rect, view } = mountView();
  onTestFinished(() => view.dispose());
  rect.left = 84;
  rect.top = 71;
  view.setFullBleed(true);
  view.resize();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const shape = { shape: 'sphere', instrument: 'pulse', scale: 1, on: true, volume: 1 } as const;
  const body = { u: 0, v: 0, vu: 0, vv: 0 };
  // Exercise the view independently with a shape reserved but no body yet.
  expect(view.place([], [shape], 1, [])).toHaveLength(0);
  expect(view.pickPlus(x, y)).toBe(0);
  expect(view.pickPlus(x + 47, y)).toBe(0);
  expect(view.pickPlus(x + 49, y)).toBeNull();
  expect(view.pickPlus(x - rect.left, y - rect.top)).toBeNull();
  expect(view.place([body], [shape], 1, [])).toHaveLength(1);
  expect(view.pickPlus(x, y)).toBeNull();
});
