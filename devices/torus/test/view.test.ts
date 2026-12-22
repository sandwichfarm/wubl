import { afterEach, expect, it, vi } from 'vitest';
import { TorusView } from '../src/instrument/view.ts';
import { homePoseForViewport } from '../src/instrument/stage.ts';

// Exercise real Three geometry, cameras and ray casting without opening a GPU
// context. The first renderer request fails as it can on a low-memory device.
const gpu = vi.hoisted(() => ({
  requests: [] as boolean[],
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
    getContext() { return { getExtension: () => null }; }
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
  vi.clearAllMocks();
});

it('falls back to single sampling, fits upright glass after rotation and frees the room on teardown', () => {
  const rect = { width: 1180, height: 740, left: 0, top: 0 };
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  vi.stubGlobal('document', {
    createElement: () => ({
      get clientWidth() { return rect.width; },
      get clientHeight() { return rect.height; },
      getBoundingClientRect: () => rect,
    }),
  });
  const view = new TorusView(document.createElement('canvas'));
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
