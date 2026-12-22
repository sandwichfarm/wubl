import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstancedMesh, Matrix4, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { startScene, type Scene as GateScene } from '../src/gate/scene.ts';

// Keep the real camera, meshes, raycaster, clock and transforms. The only part
// of Three.js that needs a graphics device is the final draw.
const renderer = vi.hoisted(() => vi.fn());
vi.mock('three', async load => ({ ...await load<typeof import('three')>(), WebGLRenderer: renderer }));

class Surface {
  readonly setSize = vi.fn();
  readonly setPixelRatio = vi.fn();
  readonly setClearColor = vi.fn();
  readonly dispose = vi.fn();
  camera!: PerspectiveCamera;
  bars!: InstancedMesh;

  render(scene: Scene, camera: PerspectiveCamera) {
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    this.camera = camera;
    this.bars = scene.children.find((node): node is InstancedMesh => node instanceof InstancedMesh)!;
  }

  bar(index: number) {
    const matrix = new Matrix4();
    this.bars.getMatrixAt(index, matrix);
    return new Vector3(0, 1, 0).applyMatrix4(matrix);
  }
}

function audioOutput() {
  const connect = vi.fn((next: object) => next);
  const param = () => ({ setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  return {
    currentTime: 2, destination: {}, close: vi.fn(() => Promise.resolve()), connect,
    createOscillator: vi.fn(() => ({ type: 'sine', frequency: { value: 0 }, start: vi.fn(), stop: vi.fn(), connect })),
    createBiquadFilter: vi.fn(() => ({ type: 'allpass', frequency: param(), connect })),
    createGain: vi.fn(() => ({ gain: param(), connect })),
  };
}

function frameLoop() {
  let now = 1000, next = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { pending.set(++next, cb); return next; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
  return (ms = 16) => {
    now += ms;
    const ready = [...pending.values()];
    pending.clear();
    for (const draw of ready) draw(now);
  };
}

let active: GateScene | undefined;
afterEach(() => {
  active?.stop();
  active = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openGate({ reducedMotion, devicePixelRatio }: { reducedMotion?: boolean; devicePixelRatio?: number } = {}) {
  const screen = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 640, devicePixelRatio });
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 0, clientHeight: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: screen.innerWidth, height: screen.innerHeight }),
  });
  const frame = frameLoop();
  const surface = new Surface();
  renderer.mockImplementation(function () { return surface; });
  const audio = audioOutput();
  const openAudio = vi.fn(function () { return audio; });
  vi.stubGlobal('window', screen);
  vi.stubGlobal('AudioContext', openAudio);
  const scene = startScene(canvas as HTMLCanvasElement, reducedMotion === undefined ? undefined : { reducedMotion });
  active = scene;
  const point = (world: Vector3) => {
    const p = world.clone().project(surface.camera);
    expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(1);
    return { clientX: (1 + p.x) * screen.innerWidth / 2, clientY: (1 - p.y) * screen.innerHeight / 2 };
  };
  return { scene, screen, canvas, surface, frame, audio, openAudio, point };
}

function emit(target: EventTarget, type: string, data: object) {
  target.dispatchEvent(Object.assign(new Event(type), data));
}

const centre = 8 * 16 + 8;

describe('small viewport scene', () => {
  it('uses one instanced field, caps display density and backs the camera away in portrait', () => {
    const { surface, scene, canvas, screen, frame, openAudio } = openGate({ devicePixelRatio: 3 });
    expect(surface.bars.count).toBe(16 * 16);
    expect(surface.setPixelRatio).toHaveBeenCalledWith(2);
    expect(surface.setSize).toHaveBeenCalledWith(1000, 640, false);
    expect(surface.camera.fov).toBe(42);
    expect(scene.stats).toMatchObject({ frames: 1, ripples: 1, shakes: 0 });
    const first = surface.camera.position.clone();
    canvas.clientWidth = 390;
    canvas.clientHeight = 844;
    screen.dispatchEvent(new Event('resize'));
    frame(1000);
    expect(surface.setSize).toHaveBeenLastCalledWith(390, 844, false);
    expect(surface.camera.aspect).toBeCloseTo(390 / 844);
    expect(surface.camera.fov).toBe(62);
    expect(first.distanceTo(surface.camera.position)).toBeGreaterThan(0);
    expect(openAudio).not.toHaveBeenCalled();
  });

  it('keeps the reduced-motion camera still while ripples decay and the oldest of 25 is retired', () => {
    const { surface, scene, frame } = openGate({ reducedMotion: true });
    expect(surface.setPixelRatio).toHaveBeenCalledWith(1);
    const first = surface.camera.position.clone();
    frame(6200);
    const bar = surface.bar(centre);
    expect(bar.y).toBeLessThan(0.6);
    scene.ripple(bar.x, bar.z);
    frame();
    expect(surface.bar(centre).y).toBeGreaterThan(1.5);
    const far = surface.bar(0);
    for (let i = 0; i < 24; i++) scene.ripple(far.x, far.z);
    frame();
    expect(surface.bar(centre).y).toBeLessThan(0.6);
    expect(surface.camera.position).toEqual(first);
    expect(scene.stats.ripples).toBe(26);
  });

  it('ignores touch movement and incomplete orientation readings, and clamps a large tilt', () => {
    const { screen, scene, frame } = openGate();
    emit(screen, 'pointermove', { pointerType: 'touch', clientX: 100, clientY: 0, movementX: 100, movementY: 80 });
    emit(screen, 'deviceorientation', { gamma: null, beta: 80 });
    emit(screen, 'deviceorientation', { gamma: 70, beta: null });
    frame();
    expect(scene.stats.tilt).toEqual({ x: 0, y: 0 });
    emit(screen, 'deviceorientation', { gamma: 70, beta: -10 });
    frame();
    expect(scene.stats.tilt).toEqual({ x: 0.06, y: -0.06 });
    expect(scene.stats.ripples).toBe(1);
  });

  it('ignores a tap above the horizon when a portrait screen tilts towards the floor', () => {
    const { screen, canvas, scene, frame, openAudio } = openGate({ reducedMotion: true });
    Object.assign(screen, { innerWidth: 390, innerHeight: 844 });
    screen.dispatchEvent(new Event('resize'));
    emit(screen, 'deviceorientation', { gamma: 0, beta: 0 });
    for (let i = 0; i < 15; i++) frame();
    emit(canvas, 'pointerdown', { clientX: 195, clientY: 0 });
    expect(scene.stats.ripples).toBe(1);
    expect(openAudio).not.toHaveBeenCalled();
  });

  it('distinguishes a fast mouse sweep from hovering without opening audio', () => {
    const { screen, scene, frame, point, surface, openAudio } = openGate();
    const cursor = { ...point(surface.bar(centre)), pointerType: 'mouse', movementY: 0 };
    emit(screen, 'pointermove', { ...cursor, movementX: 14 });
    expect(scene.stats.ripples).toBe(1);
    emit(screen, 'pointermove', { ...cursor, movementX: 15 });
    frame();
    expect(scene.stats.ripples).toBe(2);
    expect(scene.stats.tilt.y).toBeLessThan(0);
    expect(openAudio).not.toHaveBeenCalled();
  });
});

describe('small viewport instruments', () => {
  it('picks the nearest bar, then the open floor, and plays the note for each column', () => {
    const { canvas, point, surface, scene, audio, openAudio } = openGate();
    emit(canvas, 'pointerdown', { clientX: 0, clientY: 0 });
    expect(openAudio).not.toHaveBeenCalled();
    const bar = surface.bar(centre);
    bar.y *= 0.8;
    emit(canvas, 'pointerdown', point(bar));
    emit(canvas, 'pointerdown', point(new Vector3(9.3, 0, 0)));
    expect(scene.stats.ripples).toBe(3);
    expect(openAudio).toHaveBeenCalledOnce();
    const notes = audio.createOscillator.mock.results.map(result => result.value);
    expect(notes).toHaveLength(2);
    expect(notes[0].frequency.value).toBeCloseTo(220 * 2 ** (9 / 12));
    expect(notes[1].frequency.value).toBeCloseTo(220 * 2 ** (16 / 12));
    expect(notes[0].type).toBe('sawtooth');
    expect(notes[0].start).toHaveBeenCalledWith(2);
    expect(notes[0].stop).toHaveBeenCalledWith(2.62);
    const filter = audio.createBiquadFilter.mock.results[0]!.value;
    const gain = audio.createGain.mock.results[0]!.value;
    expect(filter.type).toBe('lowpass');
    expect(filter.frequency.setValueAtTime).toHaveBeenCalledWith(3200, 2);
    expect(filter.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(260, 2.45);
    expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.18, 2);
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.0001, 2.6);
    expect(audio.connect.mock.calls.slice(0, 3)).toEqual([[filter], [gain], [audio.destination]]);
  });

  it('requires a real jolt and a full cooldown before each four-ripple burst', () => {
    const { scene, screen, frame, audio } = openGate();
    const gravity = (x: number | null) => emit(screen, 'devicemotion', { accelerationIncludingGravity: { x, y: 9.8, z: 0 } });
    emit(screen, 'devicemotion', { accelerationIncludingGravity: null });
    gravity(null);
    gravity(0);
    gravity(18);
    expect(scene.stats.shakes).toBe(0);
    gravity(-1);
    expect(scene.stats).toMatchObject({ shakes: 1, ripples: 5 });
    frame(450);
    gravity(18);
    expect(scene.stats.shakes).toBe(1);
    frame(1);
    gravity(-1);
    expect(scene.stats).toMatchObject({ shakes: 2, ripples: 9 });
    expect(audio.createGain.mock.results[0]!.value.gain.setValueAtTime).toHaveBeenCalledWith(0.12, 2);
  });

  it('keeps responding visually when the browser refuses audio', () => {
    const { scene, canvas, frame } = openGate();
    vi.stubGlobal('AudioContext', undefined);
    emit(canvas, 'pointerdown', { clientX: 500, clientY: 320 });
    frame();
    expect(scene.stats).toMatchObject({ frames: 2, ripples: 2 });
  });

  it('removes all event handlers, releases graphics and closes audio when the gate lifts', () => {
    const { surface, canvas, screen, frame, scene, audio } = openGate();
    const geometry = vi.spyOn(surface.bars.geometry, 'dispose');
    const material = surface.bars.material;
    if (Array.isArray(material)) throw new Error('Expected a single instanced material');
    const release = vi.spyOn(material, 'dispose');
    const tap = { clientX: 500, clientY: 320 };
    emit(canvas, 'pointerdown', tap);
    scene.stop();
    active = undefined;
    expect(audio.close).toHaveBeenCalledOnce();
    expect(surface.dispose).toHaveBeenCalledOnce();
    expect(geometry).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    emit(canvas, 'pointerdown', tap);
    emit(screen, 'pointermove', { ...tap, pointerType: 'mouse', movementX: 40, movementY: 0 });
    screen.dispatchEvent(new Event('resize'));
    for (const x of [0, 25]) emit(screen, 'devicemotion', { accelerationIncludingGravity: { x, y: 9.8, z: 0 } });
    frame();
    expect(surface.setSize).toHaveBeenCalledOnce();
    expect(scene.stats).toMatchObject({ frames: 1, ripples: 2 });
  });
});
