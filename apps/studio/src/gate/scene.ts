/**
 * The "too small" screen's toy: a field of bars in wubl's eight track colours, like a step sequencer seen from
 * above, rippling on its own. It answers to motion: tilt a phone (or move the mouse) to swing the camera,
 * shake it for a burst, tap or click a bar to drop a ripple and hear a note. Loaded only when the gate shows.
 */
import * as THREE from 'three';

const COLORS = ['#FF6B1A', '#3D7BFF', '#1FD18A', '#9B5CFF', '#FFD21F', '#19D3E6', '#FF3DA8', '#F4F4F4'];
const N = 16; // bars per side
const GAP = 1.15;
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16]; // pentatonic steps, one per colour column pair

interface Ripple { x: number; z: number; t0: number; amp: number }
export interface SceneStats { ripples: number; frames: number; tilt: { x: number; y: number }; shakes: number }
export interface Scene { stop(): void; ripple(x: number, z: number, amp?: number): void; readonly stats: SceneStats }

export function startScene(canvas: HTMLCanvasElement, opts: { reducedMotion?: boolean } = {}): Scene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0a0a0c, 18, 44);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x1a1030, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(6, 14, 8);
  scene.add(key);
  const rim = new THREE.PointLight(0xff6b1a, 40, 40);
  rim.position.set(-8, 4, -6);
  scene.add(rim);

  const geo = new THREE.BoxGeometry(0.86, 1, 0.86);
  geo.translate(0, 0.5, 0); // grow from the floor
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.15 });
  const bars = new THREE.InstancedMesh(geo, mat, N * N);
  bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(bars);
  const base = Array.from({ length: N * N }, (_, i) => new THREE.Color(COLORS[Math.floor((i % N) / 2) % COLORS.length]!));
  const white = new THREE.Color('#ffffff');
  const tmpC = new THREE.Color();
  const m4 = new THREE.Matrix4();
  const off = ((N - 1) * GAP) / 2;
  const pos = (i: number) => ({ x: (i % N) * GAP - off, z: Math.floor(i / N) * GAP - off });

  const ripples: Ripple[] = [];
  const stats: SceneStats = { ripples: 0, frames: 0, tilt: { x: 0, y: 0 }, shakes: 0 };
  const ambient = opts.reducedMotion ? 0.12 : 0.35;
  const clock = new THREE.Clock();
  const ripple = (x: number, z: number, amp = 1.6) => {
    ripples.push({ x, z, t0: clock.getElapsedTime(), amp });
    if (ripples.length > 24) ripples.shift();
    stats.ripples++;
  };

  // ---- input: camera tilt from the pointer or the device's orientation (smoothed)
  const tilt = { x: 0, y: 0 };
  const want = { x: 0, y: 0 };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    want.x = (e.clientX / window.innerWidth) * 2 - 1;
    want.y = (e.clientY / window.innerHeight) * 2 - 1;
    // Sweeping the mouse across the grid trails ripples.
    const hit = pick(e.clientX, e.clientY);
    if (hit && Math.hypot(e.movementX, e.movementY) > 14) ripple(hit.x, hit.z, 0.7);
  };
  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.gamma === null || e.beta === null) return;
    want.x = Math.max(-1, Math.min(1, e.gamma / 35));
    want.y = Math.max(-1, Math.min(1, (e.beta - 45) / 35));
  };
  // Shake: a jolt in acceleration drops ripples all over.
  let lastShake = 0;
  let lastAcc: { x: number; y: number; z: number } | null = null;
  const onMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null) return;
    const cur = { x: a.x, y: a.y, z: a.z };
    if (lastAcc) {
      const jolt = Math.abs(cur.x - lastAcc.x) + Math.abs(cur.y - lastAcc.y) + Math.abs(cur.z - lastAcc.z);
      const now = performance.now();
      if (jolt > 18 && now - lastShake > 450) {
        lastShake = now;
        stats.shakes++;
        for (let k = 0; k < 4; k++) ripple((Math.random() - 0.5) * N * GAP, (Math.random() - 0.5) * N * GAP, 2.2);
        pluck(Math.floor(Math.random() * SCALE.length), 0.12);
      }
    }
    lastAcc = cur;
  };

  // ---- tap/click: ripple where it lands, and a note for its column
  const ray = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitV = new THREE.Vector3();
  function pick(cx: number, cy: number): { x: number; z: number } | null {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
    // The bar under the finger first (tall front bars hide the floor behind them), else the floor.
    const hit = ray.intersectObject(bars, false)[0];
    if (hit && hit.instanceId !== undefined) return pos(hit.instanceId);
    if (!ray.ray.intersectPlane(floor, hitV)) return null;
    if (Math.abs(hitV.x) > off + 1 || Math.abs(hitV.z) > off + 1) return null;
    return { x: hitV.x, z: hitV.z };
  }
  const onDown = (e: PointerEvent) => {
    const hit = pick(e.clientX, e.clientY);
    if (!hit) return;
    ripple(hit.x, hit.z, 2);
    pluck(Math.max(0, Math.min(SCALE.length - 1, Math.floor(((hit.x + off) / (N * GAP)) * SCALE.length))), 0.18);
  };

  let audio: AudioContext | null = null;
  function pluck(step: number, vol: number) {
    try {
      audio ??= new AudioContext();
      const t = audio.currentTime;
      const o = audio.createOscillator();
      const g = audio.createGain();
      const f = audio.createBiquadFilter();
      o.type = 'sawtooth';
      o.frequency.value = 220 * 2 ** ((SCALE[step] ?? 0) / 12);
      f.type = 'lowpass';
      f.frequency.setValueAtTime(3200, t);
      f.frequency.exponentialRampToValueAtTime(260, t + 0.45);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(f).connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + 0.62);
    } catch { /* no audio: the ripple is enough */ }
  }

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('deviceorientation', onOrient);
  window.addEventListener('devicemotion', onMotion);

  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Portrait screens back the camera off so the whole field stays in view.
    camera.fov = camera.aspect < 1 ? 62 : 42;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  // A first ripple so it greets you moving.
  ripple(0, 0, 2.4);

  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const t = clock.getElapsedTime();
    tilt.x += (want.x - tilt.x) * 0.06;
    tilt.y += (want.y - tilt.y) * 0.06;
    stats.tilt = { x: tilt.x, y: tilt.y };
    const yaw = 0.62 + tilt.x * 0.55 + (opts.reducedMotion ? 0 : Math.sin(t * 0.12) * 0.12);
    const pitch = 0.62 + tilt.y * 0.22;
    const dist = 24;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(0, 0.6, 0);
    while (ripples.length && t - ripples[0]!.t0 > 6) ripples.shift();
    for (let i = 0; i < N * N; i++) {
      const { x, z } = pos(i);
      let h = 0.35 + ambient * (1 + Math.sin(t * 1.3 + x * 0.55) * Math.cos(t * 0.9 + z * 0.45));
      for (const r of ripples) {
        const age = t - r.t0;
        const d = Math.hypot(x - r.x, z - r.z);
        const front = age * 7;
        if (d > front + 2) continue;
        h += r.amp * Math.exp(-age * 0.9) * Math.exp(-Math.abs(d - front) * 0.35) * Math.max(0, Math.cos((d - front) * 0.9));
      }
      h = Math.max(0.12, h);
      m4.makeScale(1, h, 1).setPosition(x, 0, z);
      bars.setMatrixAt(i, m4);
      tmpC.copy(base[i]!).lerp(white, Math.min(0.55, Math.max(0, (h - 1.2) * 0.25)));
      bars.setColorAt(i, tmpC);
    }
    bars.instanceMatrix.needsUpdate = true;
    if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
    renderer.render(scene, camera);
    stats.frames++;
  };
  frame();

  return {
    stats,
    ripple,
    stop() {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('deviceorientation', onOrient);
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('resize', resize);
      void audio?.close();
      geo.dispose();
      mat.dispose();
      renderer.dispose();
    },
  };
}
