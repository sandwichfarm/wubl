/**
 * The 3D Push: a WebGL picture of the same PushFrame the hardware and the flat panel show. It only draws and
 * tells which control is under a point; gestures stay in ui/push-input. Draws when something changed, never
 * on an idle loop, so it costs the audio nothing while the surface is still. Loaded on first use.
 *
 * The rounded slabs and the glow under lit pads are adapted from ablesim (https://github.com/ktamas77/ablesim).
 *
 * MIT License. Copyright (c) 2026 Tamas Kalman
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
 * to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of
 * the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
 * THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
 * CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { pushColors, type PushScreen } from './display.ts';
import { BODY, GRID, PITCH, layout3d, type Control3D } from './layout3d.ts';
import { push1Lines, type PushFrame, type PushModel } from './protocol.ts';

export interface Dial { position: number | null; color: string }
export interface View3D {
  frame: PushFrame;
  /** Knobs by CC. */
  dials: Record<number, Dial>;
  /** Buttons by CC and pads by 128 + note, as in PushInput. */
  held: Record<number, boolean>;
  /** Pad velocity, 0 to 1, shown on the touch strip. */
  velocity: number;
}
export interface PushScene {
  update(view: View3D): void;
  /** The control under a point of the window. Gaps in the pad grid count as the nearest pad. */
  pick(x: number, y: number): Control3D | null;
  /** Where a point of the window falls on the tops of the pads, in centimetres. */
  surface(x: number, y: number): { x: number; z: number } | null;
  /** Where a control is in the window. */
  locate(kind: Control3D['kind'], id: number): { x: number; y: number } | null;
  orbit(dx: number, dy: number): void;
  zoom(x: number, y: number, factor: number): void;
  reset(): void;
  resize(): void;
  dispose(): void;
  readonly stats: { draws: number; legends: number; light: boolean };
}

const TOP = { pad: 0.4, button: 0.22, knob: 1.5 };
const START = { yaw: 0, pitch: 1.08 };
const dark = (color: string) => color === 'off' || color === 'dim';

/** A rounded slab lying flat, its base at y = 0. */
function slab(w: number, d: number, h: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape(), x = -w / 2, y = -d / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y).quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r).quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d).quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r).quadraticCurveTo(x, y, x + r, y);
  const bevel = Math.min(0.06, h / 3);
  return new THREE.ExtrudeGeometry(s, {
    depth: h - 2 * bevel, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 6,
  }).translate(0, 0, bevel).rotateX(-Math.PI / 2);
}

function canvas2d(width: number, height: number): CanvasRenderingContext2D {
  const ctx = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');
  if (!ctx) throw new Error('No 2D canvas');
  return ctx;
}

/** Without a GPU the browser draws WebGL on the CPU, next to the audio. Chromium does not count that as a
 * `failIfMajorPerformanceCaveat`, so go by the renderer's name. */
function software(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return false;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** Throws when WebGL is unavailable. */
export function startPushScene(canvas: HTMLCanvasElement, model: PushModel, screen: PushScreen): PushScene {
  // On the CPU, leave out what costs most, since it can make the audio miss deadlines.
  const light = software();
  const DPI = light ? 28 : 56; // legend pixels per centimetre
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !light, alpha: true });
  renderer.setPixelRatio(light ? 1 : Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = !light;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const stats = { draws: 0, legends: 0, light };
  const trash: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(thing: T): T => { trash.push(thing); return thing; };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 400);
  if (light) scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.1));
  else {
    const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = own(pmrem.fromScene(room, 0.04)).texture;
    scene.environmentIntensity = 0.32;
    room.dispose();
    pmrem.dispose();
  }
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-16, 34, -14);
  sun.castShadow = !light;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 5, far: 80 });
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.002;
  scene.add(sun);

  const plastic = (color: number, roughness = 0.5) => own(new THREE.MeshStandardMaterial({ color, roughness }));
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, z: number, y = 0, shadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = shadow;
    scene.add(mesh);
    return mesh;
  };
  const texture = (ctx: CanvasRenderingContext2D) => {
    const map = own(new THREE.CanvasTexture(ctx.canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = light ? 1 : renderer.capabilities.getMaxAnisotropy(); // seen at a flat angle
    if (light) {
      map.generateMipmaps = false;
      map.minFilter = THREE.LinearFilter;
    }
    return map;
  };
  const flat = (w: number, d: number) => own(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2));

  // ---- the device
  const layout = layout3d(model);
  const body = add(own(slab(BODY.w, BODY.d, 2.4, 1.1)), plastic(0x16161a, 0.7), 0, 0, -2.4);
  add(own(slab(layout.screen.w + 0.5, layout.screen.d + 0.3, 0.06, 0.15)), plastic(0x030304, 0.15), layout.screen.x, layout.screen.z, -0.03);

  const shapes = new Map<string, THREE.BufferGeometry>();
  const shape = (w: number, d: number, h: number, r: number) => {
    const key = [w.toFixed(3), d.toFixed(3), h].join();
    let geometry = shapes.get(key);
    if (!geometry) shapes.set(key, geometry = own(slab(w, d, h, r)));
    return geometry;
  };
  const fade = canvas2d(64, 64), gradient = fade.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, '#ffff');
  gradient.addColorStop(0.55, '#fff6');
  gradient.addColorStop(1, '#fff0');
  fade.fillStyle = gradient;
  fade.fillRect(0, 0, 64, 64);
  const haze = texture(fade), hazeShape = flat(PITCH * 1.9, PITCH * 1.9);

  type Part = { control: Control3D; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; glow?: THREE.MeshBasicMaterial; mark?: THREE.MeshBasicMaterial };
  const parts: Part[] = [];
  const meshes: THREE.Object3D[] = [body];
  const controlOf = new Map<THREE.Object3D, Control3D>();
  let strip: THREE.Mesh | undefined;
  for (const control of layout.controls) {
    const { kind, x, z, w, d } = control;
    let mesh: Part['mesh'], glow: Part['glow'], mark: Part['mark'];
    if (kind === 'knob') {
      const big = w > 2, height = big ? 0.9 : TOP.knob;
      mesh = add(own(new THREE.CylinderGeometry(w * 0.44, w * 0.48, height, 48).translate(0, height / 2, 0)), plastic(0x24242a, 0.38), x, z) as Part['mesh'];
      mark = own(new THREE.MeshBasicMaterial());
      const tick = new THREE.Mesh(own(new THREE.BoxGeometry(0.13, 0.05, w * 0.26).translate(0, height + 0.01, -w * 0.28)), mark);
      mesh.add(tick);
    } else if (kind === 'strip') {
      mesh = add(shape(w, d, 0.1, 0.3), plastic(0x060608, 0.25), x, z) as Part['mesh'];
      strip = add(own(new THREE.BoxGeometry(w - 0.5, 0.02, 1).translate(0, 0, -0.5)), own(new THREE.MeshBasicMaterial({ color: pushColors.orange })), x, z + d / 2 - 0.2, 0.12, false);
    } else {
      mesh = add(shape(w, d, kind === 'pad' ? TOP.pad : TOP.button, kind === 'pad' ? 0.26 : 0.13), plastic(kind === 'pad' ? 0x26262c : 0x0c0c0f, 0.5), x, z) as Part['mesh'];
      if (kind === 'pad') {
        glow = own(new THREE.MeshBasicMaterial({ map: haze, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
        add(hazeShape, glow, x, z, 0.02, false);
      }
    }
    parts.push({ control, mesh, glow, mark });
    meshes.push(mesh);
    controlOf.set(mesh, control);
  }

  // ---- the display, and the legends printed on buttons and pads
  const lcd = model === 'push1' ? canvas2d(1100, 148) : null;
  let display: THREE.CanvasTexture | undefined;
  const displayMaterial = own(new THREE.MeshBasicMaterial());
  const glass = add(flat(layout.screen.w, layout.screen.d), displayMaterial, layout.screen.x, layout.screen.z, 0.05, false);
  const overlay = (ctx: CanvasRenderingContext2D, w: number, d: number, x: number, z: number, y: number) => {
    const map = texture(ctx);
    add(flat(w, d), own(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false })), x, z, y, false).renderOrder = 1;
    return { ctx, map, key: '' };
  };
  const buttonInk = overlay(canvas2d(BODY.w * DPI, Math.round(BODY.d * DPI)), BODY.w, BODY.d, 0, 0, TOP.button + 0.01);
  const padInk = overlay(canvas2d(1024, 1024), GRID.size, GRID.size, GRID.x + GRID.size / 2, GRID.z + GRID.size / 2, TOP.pad + 0.01);
  const buttons = layout.controls.filter(c => c.kind === 'button' || c.kind === 'light');

  function drawButtons(frame: PushFrame) {
    const ink = buttons.map(c => {
      const color = frame.buttons[c.id] ?? 'off';
      const scene = c.id >= 36 && c.id <= 43 && c.kind === 'light';
      const text = c.kind === 'button' ? c.text : scene ? frame.sceneText[43 - c.id] ?? '' : '';
      return [text, dark(color) ? (c.kind === 'light' ? pushColors.white : '#A2A2AE') : c.kind === 'light' ? '#0A0A0C' : pushColors[color]] as const;
    });
    const key = ink.flat().join('|');
    if (key === buttonInk.key) return;
    buttonInk.key = key;
    const { ctx, map } = buttonInk;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    buttons.forEach((c, i) => {
      const [text, color] = ink[i]!;
      const size = Math.min(c.d * 0.62, text.length === 1 ? 0.75 : 0.5, ((c.w - 0.16) / text.length) * 1.65);
      ctx.font = `700 ${Math.round(size * DPI)}px "JetBrains Mono", monospace`;
      ctx.fillStyle = color;
      ctx.fillText(text, (c.x + BODY.w / 2) * DPI, (c.z + BODY.d / 2) * DPI + 2, (c.w - 0.1) * DPI);
    });
    map.needsUpdate = true;
    stats.legends++;
  }

  function drawPads(frame: PushFrame) {
    const key = JSON.stringify([frame.padText, frame.padStates, frame.selectedPad, frame.pads.map(dark)]);
    if (key === padInk.key) return;
    padInk.key = key;
    const { ctx, map } = padInk;
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 64; i++) {
      const x = (i % 8) * 128, y = Math.floor(i / 8) * 128;
      ctx.fillStyle = dark(frame.pads[i] ?? 'off') ? pushColors.white : '#0A0A0C';
      ctx.font = '800 25px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(frame.padText[i] ?? '', x + 64, y + 66, 104);
      const state = frame.padStates[i];
      ctx.textAlign = 'left';
      if (state) ctx.fillText(state === 'playing' ? '▶' : state === 'queued' ? '▸▸' : '●', x + 16, y + 28);
      if (model === 'push3' && frame.selectedPad === i) {
        ctx.strokeStyle = pushColors.white;
        ctx.lineWidth = 5;
        ctx.strokeRect(x + 14, y + 14, 100, 100);
      }
    }
    map.needsUpdate = true;
    stats.legends++;
  }

  let shown = -1, lcdKey = '';
  function drawDisplay(frame: PushFrame) {
    if (lcd) {
      const lines = push1Lines(frame), key = lines.join('\n');
      if (display && key === lcdKey) return;
      lcdKey = key;
      lcd.fillStyle = '#201905';
      lcd.fillRect(0, 0, 1100, 148);
      lcd.fillStyle = '#ffd993';
      lcd.font = '600 26px "JetBrains Mono", monospace';
      lcd.textBaseline = 'middle';
      lines.forEach((line, i) => lcd.fillText(line, 12, 22 + i * 35, 1076));
      display ??= texture(lcd);
    } else {
      const source = screen.render(frame);
      if (display && shown === screen.revision) return;
      shown = screen.revision;
      display ??= texture(source.getContext('2d')!);
    }
    display.needsUpdate = true;
    if (displayMaterial.map !== display) {
      displayMaterial.map = display;
      displayMaterial.needsUpdate = true;
    }
  }

  // ---- fingers on MPE pads
  const dot = own(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 24)), ring = own(new THREE.RingGeometry(0.34, 0.46, 32).rotateX(-Math.PI / 2));
  const dotInk = plastic(0x0a0a0c), ringInk = own(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const fingers = Array.from({ length: 15 }, () => {
    const group = new THREE.Group();
    const halo = new THREE.Mesh(ring, ringInk);
    halo.position.y = 0.04;
    group.add(new THREE.Mesh(dot, dotInk), halo);
    group.visible = false;
    scene.add(group);
    return { group, halo };
  });

  const color = new THREE.Color();
  function update({ frame, dials, held, velocity }: View3D) {
    for (const { control: c, mesh, glow, mark } of parts) {
      if (c.kind === 'knob') {
        const dial = dials[c.id];
        mesh.rotation.y = -((dial?.position ?? 0.5) - 0.5) * 4.7; // 270 degrees from end to end
        mark!.color.set(dial?.position == null ? '#62626d' : dial.color);
        continue;
      }
      if (c.kind === 'strip') continue;
      const pad = c.kind === 'pad';
      const led = (pad ? frame.pads[(7 - Math.floor((c.id - 36) / 8)) * 8 + (c.id - 36) % 8] : frame.buttons[c.id]) ?? 'off';
      const down = !!held[pad ? 128 + c.id : c.id];
      mesh.position.y = down ? (pad ? -0.14 : -0.1) : 0;
      const level = led === 'off' ? 0 : c.kind === 'button' ? (led === 'dim' ? 0 : 0.07) : led === 'dim' ? 0.45 : 0.85;
      mesh.material.emissive.copy(color.set(c.kind === 'button' && down ? pushColors.orange : pushColors[led]));
      mesh.material.emissiveIntensity = c.kind === 'button' && down ? 0.6 : down ? Math.max(level, 0.3) * 1.15 : level;
      if (glow) {
        glow.color.copy(color.set(pushColors[led]));
        glow.opacity = dark(led) ? 0 : 0.5;
      }
    }
    if (strip) strip.scale.z = Math.max(0.01, velocity * (GRID.size - 0.7));
    const active = Object.entries(frame.fingers ?? {});
    fingers.forEach(({ group, halo }, i) => {
      const entry = active[i];
      group.visible = !!entry;
      if (!entry) return;
      const n = Number(entry[0]) - 36, { bend, slide, pressure } = entry[1];
      group.position.set(GRID.x + PITCH * (n % 8 + 0.5 + Math.max(-1, Math.min(1, bend)) * 0.33), TOP.pad, GRID.z + PITCH * (7.5 - Math.floor(n / 8) - slide * 0.33));
      halo.scale.setScalar(1 + pressure * 0.9);
    });
    drawDisplay(frame);
    drawButtons(frame);
    drawPads(frame);
    invalidate();
  }

  // ---- the camera circles a target on the surface, at the distance where the whole body fits
  const target = new THREE.Vector3(), home = new THREE.Vector3(), direction = new THREE.Vector3(), corner = new THREE.Vector3();
  let { yaw, pitch } = START, scale = 1, distance = 60;
  const corners = [-1, 1].flatMap(x => [-1, 1].flatMap(z => [-2.4, 1].map(y => new THREE.Vector3(x * BODY.w / 2, y, z * BODY.d / 2))));
  function place(at: THREE.Vector3, far: number) {
    direction.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    camera.position.copy(at).addScaledVector(direction, far);
    camera.lookAt(at);
    camera.updateMatrixWorld();
  }
  function fit() {
    const offset = target.clone().sub(home);
    home.set(0, 0, 0);
    for (let i = 0; i < 12; i++) {
      place(home, distance);
      let reach = 0, high = -Infinity, low = Infinity;
      for (const c of corners) {
        corner.copy(c).project(camera);
        reach = Math.max(reach, Math.abs(corner.x));
        high = Math.max(high, corner.y);
        low = Math.min(low, corner.y);
      }
      // Centre it vertically, then move in or out until it fills the view.
      home.addScaledVector(corner.set(0, 1, 0).applyQuaternion(camera.quaternion), ((high + low) / 2) * distance * Math.tan(camera.fov * Math.PI / 360));
      distance *= Math.max(reach, (high - low) / 2) / 0.97;
    }
    target.copy(home).add(offset);
    invalidate();
  }

  const ray = new THREE.Raycaster(), plane = new THREE.Plane(), up = new THREE.Vector3(0, 1, 0), point = new THREE.Vector3();
  function aim(x: number, y: number) {
    const r = canvas.getBoundingClientRect();
    place(target, distance * scale);
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera);
  }
  function surface(x: number, y: number, height = TOP.pad) {
    aim(x, y);
    return ray.ray.intersectPlane(plane.set(up, -height), point) ? { x: point.x, z: point.z } : null;
  }

  let queued = 0;
  function invalidate() {
    queued ||= requestAnimationFrame(() => {
      queued = 0;
      if (!canvas.clientWidth) return; // hidden since; waking draws again
      place(target, distance * scale);
      renderer.render(scene, camera);
      // The key light never moves, and a pressed button shifts its shadow by a millimetre.
      renderer.shadowMap.autoUpdate = false;
      stats.draws++;
    });
  }
  let width = 0, height = 0;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (w === width && h === height) return;
    [width, height] = [w, h];
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fit();
  }
  const restored = () => { renderer.shadowMap.needsUpdate = true; invalidate(); };
  canvas.addEventListener('webglcontextrestored', restored);
  let disposed = false;
  // A legend drawn before its font arrived is drawn again with it.
  void Promise.all(['700', '800'].map(w => document.fonts.load(w + ' 20px "JetBrains Mono"'))).then(() => {
    if (disposed || !last) return;
    buttonInk.key = padInk.key = '';
    update(last);
  }).catch(() => {});
  let last: View3D | undefined;
  resize();

  return {
    stats, surface, resize,
    update(view) { last = view; update(view); },
    pick(x, y) {
      aim(x, y);
      const hit = ray.intersectObjects(meshes, false)[0];
      const control = hit && controlOf.get(hit.object);
      if (control) return control;
      const at = hit && surface(x, y);
      if (!at) return null;
      const col = Math.floor((at.x - GRID.x) / PITCH), row = Math.floor((at.z - GRID.z) / PITCH);
      if (col < 0 || col > 7 || row < 0 || row > 7) return null;
      return layout.controls.find(c => c.kind === 'pad' && c.id === 92 - row * 8 + col) ?? null;
    },
    locate(kind, id) {
      const c = layout.controls.find(c => c.kind === kind && c.id === id);
      if (!c) return null;
      place(target, distance * scale);
      const height = kind === 'knob' ? (c.w > 2 ? 0.9 : TOP.knob) : kind === 'strip' ? 0.1 : kind === 'pad' ? TOP.pad : TOP.button;
      const r = canvas.getBoundingClientRect(), p = corner.set(c.x, height, c.z).project(camera);
      return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
    },
    orbit(dx, dy) {
      yaw = Math.max(-1.2, Math.min(1.2, yaw - dx * 0.006));
      pitch = Math.max(0.3, Math.min(1.55, pitch + dy * 0.006));
      fit();
    },
    zoom(x, y, factor) {
      // Keep the point under the cursor still.
      const at = surface(x, y, 0);
      const next = Math.max(0.3, Math.min(1, scale * factor)), ratio = next / scale;
      scale = next;
      if (scale === 1) target.copy(home);
      else if (at) target.lerp(corner.set(Math.max(-BODY.w / 2, Math.min(BODY.w / 2, at.x)), 0, Math.max(-BODY.d / 2, Math.min(BODY.d / 2, at.z))), 1 - ratio);
      invalidate();
    },
    reset() {
      ({ yaw, pitch } = START);
      scale = 1;
      target.copy(home);
      fit();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      canvas.removeEventListener('webglcontextrestored', restored);
      glass.removeFromParent();
      for (const thing of trash) thing.dispose();
      sun.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
