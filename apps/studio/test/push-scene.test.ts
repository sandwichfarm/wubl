import { afterEach, expect, it, vi } from 'vitest';
import type { Scene } from 'three';
import { PushScreen } from '../src/push/display.ts';
import { GRID, PITCH } from '../src/push/layout3d.ts';
import { blankFrame, CC, sceneCC } from '../src/push/protocol.ts';
import { startPushScene, type PushScene } from '../src/push/scene3d.ts';

// Preserve Three's real geometry, camera and hit testing. Only the GPU and raster outputs are fake.
const gpu = vi.hoisted(() => ({
  environment: vi.fn(), releaseEnvironment: vi.fn(), releaseRenderer: vi.fn(), loseContext: vi.fn(),
  ratio: vi.fn(), size: vi.fn(), rendered: vi.fn<(scene: Scene) => void>(),
}));
vi.mock('three', async importOriginal => {
  const three = await importOriginal<typeof import('three')>();
  return {
    ...three,
    WebGLRenderer: class {
      shadowMap = {};
      capabilities = { getMaxAnisotropy: () => 4 };
      setPixelRatio = gpu.ratio;
      setSize = gpu.size;
      render(scene: Scene) { scene.updateMatrixWorld(true); gpu.rendered(scene); }
      dispose = gpu.releaseRenderer;
      forceContextLoss = gpu.loseContext;
    },
    PMREMGenerator: class {
      fromScene() {
        gpu.environment();
        return { texture: new three.Texture(), dispose: gpu.releaseEnvironment };
      }
      dispose = vi.fn();
    },
  };
});

const surfaces = new Set<PushScene>();
afterEach(() => {
  for (const surface of surfaces) surface.dispose();
  surfaces.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fixture(renderer: string, model: 'push1' | 'push3' = 'push3', loadFont: () => Promise<unknown> = async () => []) {
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => { frames.set(++next, draw); return next; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const redraw = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const draw of pending) draw(0);
  };
  const labels = vi.fn(), outline = vi.fn();
  const probe = {
    getParameter: () => renderer, RENDERER: 0x1f01,
    getExtension: (name: string) => name === 'WEBGL_lose_context' ? { loseContext: vi.fn() } : null,
  };
  class Canvas extends EventTarget {
    clientWidth = 1000;
    clientHeight = 840;
    getBoundingClientRect() { return { left: 20, top: 10, width: this.clientWidth, height: this.clientHeight }; }
    getContext(type: string) {
      if (type === 'webgl2') return probe;
      return {
        canvas: this, clearRect: vi.fn(), fillRect: vi.fn(), strokeRect: outline, fillText: labels,
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
      };
    }
  }
  vi.stubGlobal('document', { createElement: () => new Canvas(), fonts: { load: loadFont } });
  vi.stubGlobal('window', { devicePixelRatio: 3 });
  const canvas = document.createElement('canvas');
  const scene = startPushScene(canvas, model, new PushScreen());
  surfaces.add(scene);
  const view = { frame: blankFrame(), dials: {}, held: {}, velocity: 0.8 };
  scene.update(view);
  redraw();
  return { scene, canvas, view, labels, redraw, frames, outline };
}

it('maps the spaces between adjacent pads to the nearest note, leaving the surrounding housing inert', () => {
  const { scene } = fixture('GPU');
  const first = scene.locate('pad', 92)!;
  const next = scene.locate('pad', 93)!;
  const at = scene.surface(first.x, first.y)!;
  expect(at.x).toBeCloseTo(GRID.x + PITCH / 2);
  expect(at.z).toBeCloseTo(GRID.z + PITCH / 2);
  const pick = (fraction: number) => scene.pick(first.x + (next.x - first.x) * fraction, first.y);
  expect(pick(0.48)).toMatchObject({ kind: 'pad', id: 92 });
  expect(pick(0.52)).toMatchObject({ kind: 'pad', id: 93 });
  expect(pick(-0.54)).toBeNull();
  expect(pick(-3)).toBeNull();
  expect(scene.locate('pad', 100)).toBeNull();
});

it('zooms toward the pointer, clamps magnification and returns to a fitted view', () => {
  const { scene, redraw } = fixture('GPU');
  const corner = () => scene.locate('pad', 92)!;
  const home = corner();
  const span = () => scene.locate('pad', 99)!.x - corner().x;
  const normal = span();
  scene.zoom(home.x, home.y, 0.5);
  redraw();
  expect(span()).toBeGreaterThan(normal * 1.9);
  expect(scene.pick(home.x, home.y)).toMatchObject({ kind: 'pad', id: 92 });
  scene.zoom(home.x, home.y, 0.1);
  const limit = span();
  scene.zoom(home.x, home.y, 0.5);
  expect(span()).toBeCloseTo(limit);
  scene.zoom(home.x, home.y, 20);
  expect(corner().x).toBeCloseTo(home.x);
  expect(corner().y).toBeCloseTo(home.y);
  scene.orbit(75, -20);
  redraw();
  const moved = corner();
  expect(moved.x).not.toBeCloseTo(home.x);
  expect(scene.pick(moved.x, moved.y)).toMatchObject({ kind: 'pad', id: 92 });
  scene.reset();
  expect(corner().x).toBeCloseTo(home.x);
});

it('draws the selected Push 3 pad and its finger independently so expression changes reuse the pad legend', () => {
  const { scene, view, redraw, outline } = fixture('GPU');
  const markers = () => gpu.rendered.mock.lastCall![0].children.filter(o => o.type === 'Group' && o.visible);
  view.frame.selectedPad = 0;
  view.frame.fingers = { 92: { pressure: 0.3, bend: 0, slide: 0 } };
  scene.update(view);
  redraw();
  expect(markers()).toHaveLength(1);
  expect(outline).toHaveBeenCalledOnce();
  const initial = markers()[0]!.position.clone();
  view.frame.fingers[92] = { pressure: 0.8, bend: 1, slide: 1 };
  scene.update(view);
  redraw();
  expect(markers()[0]!.position.x).toBeGreaterThan(initial.x);
  expect(markers()[0]!.position.z).toBeLessThan(initial.z);
  view.frame.fingers = {};
  scene.update(view);
  redraw();
  expect(markers()).toHaveLength(0);
  expect(outline).toHaveBeenCalledOnce();
});

it('coalesces draws and releases the lighting texture, event listener and pending frame on close', () => {
  const { scene, canvas, view, labels, redraw, frames } = fixture('GPU');
  expect(scene.stats).toEqual({ draws: 1, legends: 2, light: false });
  expect(gpu.environment).toHaveBeenCalledOnce();
  expect(gpu.ratio).toHaveBeenCalledWith(2);
  view.frame.sceneText[0] = '01';
  view.frame.buttons[sceneCC(0)] = 'green';
  scene.update(view);
  scene.update(view);
  expect(labels.mock.calls.some(([label]) => label === '01')).toBe(true);
  expect(scene.stats.legends).toBe(3);
  expect(frames.size).toBe(1);
  redraw();
  redraw();
  expect(scene.stats.draws).toBe(2);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(frames.size).toBe(1);
  scene.dispose();
  surfaces.delete(scene);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(frames.size).toBe(0);
  expect(gpu.releaseEnvironment).toHaveBeenCalledOnce();
  expect(gpu.releaseRenderer).toHaveBeenCalledOnce();
  expect(gpu.loseContext).toHaveBeenCalledOnce();
});

it('keeps Push 1 usable with software rendering and unavailable fonts', async () => {
  const { scene, view, redraw, labels } = fixture('ANGLE (SwiftShader)', 'push1', async () => { throw new Error('font blocked'); });
  await Promise.resolve();
  expect(scene.stats.light).toBe(true);
  expect(gpu.ratio).toHaveBeenCalledWith(1);
  expect(gpu.environment).not.toHaveBeenCalled();
  view.frame.lines[0] = 'CLIP 120 BPM';
  scene.update(view);
  redraw();
  expect(labels.mock.calls.some(([label]) => String(label).includes('CLIP 120 BPM'))).toBe(true);
  const point = scene.locate('knob', CC.encoder)!;
  expect(scene.pick(point.x, point.y)).toMatchObject({ kind: 'knob', id: CC.encoder });
});
