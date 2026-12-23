import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { SoftwarePaint } from "./software-paint.ts";
import {
  angDiff,
  cavityAnchor,
  easeOutCubic,
  MAJOR_R,
  MINOR_R,
  pointToTorus,
  posePoint,
  shellGap,
  torusNormal,
  torusPoint,
  trackPoint,
  tubeDistance,
  wrap,
  SHELF_Z,
  type ProbeBody,
  type ShelfSpot,
  type Vec3,
} from "./motion";
import {
  CAMERA_ELEVATION,
  cameraFarClip,
  cameraFarDistance,
  cameraFitDistance,
  DEFAULT_FOV,
  homePoseForViewport,
  NEAR_CAMERA_DIST,
} from "./stage";
import {
  gridFromDetail,
  clampDetail,
  midiLabel,
  triangleCorners,
  trianglePitch,
  triKey,
  type TriId,
} from "./theory";
import { INSTRUMENT_COLOR, shapeRadius, shapeReach, type ProbeSpec, type ShapeId } from "./types";

const NEON = 0x3dfff2;
const INK = 0x05060a;

export type PlacedProbe = {
  body: ProbeBody;
  spec: ProbeSpec;
  world: Vec3;
  midi: number;
  pc: number;
};

type TriCell = TriId & { pc: number; midi: number };

function geometryFor(shape: ShapeId): THREE.BufferGeometry {
  switch (shape) {
    case "sphere":
      return new THREE.SphereGeometry(0.16, 64, 48);
    case "box":
      return new THREE.BoxGeometry(0.26, 0.26, 0.26);
    case "triangle": {
      const geo = new THREE.TetrahedronGeometry(0.22, 0);
      geo.computeVertexNormals();
      return geo;
    }
  }
}

function labelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext("2d");
  if (g) {
    g.clearRect(0, 0, 512, 256);
    g.fillStyle = "#f4fdff";
    g.font = "600 120px Outfit, system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.shadowColor = "#3dfff2";
    g.shadowBlur = 28;
    g.fillText(text, 256, 136);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildTriangles(detail: number): { geo: THREE.BufferGeometry; cells: TriCell[] } {
  const grid = gridFromDetail(detail);
  const count = grid.u * grid.v * 2;
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  const cells: TriCell[] = [];
  let cursor = 0;
  const shrink = 0.992;
  const veil = new Float32Array(count * 3);
  veil.fill(0.82);
  for (let iv = 0; iv < grid.v; iv++) {
    for (let iu = 0; iu < grid.u; iu++) {
      for (const flip of [0, 1] as const) {
        const tri = { iu, iv, flip };
        const corners = triangleCorners(tri, grid).map(([u, v]) => torusPoint(u, v));
        const c = {
          x: (corners[0]!.x + corners[1]!.x + corners[2]!.x) / 3,
          y: (corners[0]!.y + corners[1]!.y + corners[2]!.y) / 3,
          z: (corners[0]!.z + corners[1]!.z + corners[2]!.z) / 3,
        };
        const pitch = trianglePitch(tri, grid);
        const hues: Array<[number, number, number]> = [
          [0.02, 1, 0.98],
          [1, 0.02, 0.88],
          [0.78, 1, 0.02],
          [0.7, 0.18, 1],
        ];
        const rgb = hues[(iu + iv + flip) % hues.length]!;
        for (const pt of corners) {
          positions[cursor] = c.x + (pt.x - c.x) * shrink;
          positions[cursor + 1] = c.y + (pt.y - c.y) * shrink;
          positions[cursor + 2] = c.z + (pt.z - c.z) * shrink;
          colors[cursor] = rgb[0]!;
          colors[cursor + 1] = rgb[1]!;
          colors[cursor + 2] = rgb[2]!;
          cursor += 3;
        }
        cells.push({ ...tri, pc: pitch.pc, midi: pitch.midi });
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("veil", new THREE.BufferAttribute(veil, 1));
  geo.computeVertexNormals();
  return { geo, cells };
}

export class TorusView {
  readonly renderer: THREE.WebGLRenderer;
  private readonly software?: SoftwarePaint;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly face = new THREE.Group();
  private readonly group = new THREE.Group();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly normal = new THREE.Vector3();
  private probes: THREE.Mesh[] = [];
  private pluses: THREE.Sprite[] = [];
  private plusMap: THREE.CanvasTexture | null = null;
  private probeGeoms: THREE.BufferGeometry[] = [];
  private disposed = false;
  private dist = 13.6;
  private fitted = false;
  private userZoomed = false;
  private fullBleed = false;
  private lastPortrait: boolean | null = null;
  private detail = 0;
  private triMesh: THREE.Mesh | null = null;
  private triGeo: THREE.BufferGeometry | null = null;
  private triCells: TriCell[] = [];
  private baseColors = new Float32Array(0);
  private readonly noteSprites: THREE.Sprite[] = [];
  private readonly labelMaps = new Map<string, THREE.CanvasTexture>();
  private readonly labelPos = new THREE.Vector3();
  private readonly labelNormal = new THREE.Vector3();
  private readonly toCam = new THREE.Vector3();
  private readonly move = new THREE.Vector3();
  private readonly qAlign = new THREE.Quaternion();
  private readonly qDelta = new THREE.Quaternion();
  private readonly qInv = new THREE.Quaternion();
  private readonly qWorld = new THREE.Quaternion();
  private readonly qUpright = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly ring: THREE.Mesh;
  private readonly ringAxis = new THREE.Vector3(0, 0, 1);
  private readonly qRing = new THREE.Quaternion();
  private readonly shell: THREE.Mesh;
  private readonly camLocal = new THREE.Vector3();
  private readonly faceEdgeA = new THREE.Vector3();
  private readonly faceEdgeB = new THREE.Vector3();
  private readonly faceN = new THREE.Vector3();
  private readonly faceMid = new THREE.Vector3();
  private readonly gaze = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private shapeTags: THREE.Sprite[] = [];
  private shapeNotes: string[] = [];
  private slot = 0;
  private held: number | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envTex: THREE.Texture | null = null;
  private room: THREE.Scene | null = null;

  constructor(canvas: HTMLCanvasElement) {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        powerPreference: "default",
      });
    }
    // A CPU WebGL implementation can block the whole studio (including the
    // audio channels) for seconds compiling the full resolution environment.
    const gl = renderer.getContext();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    if (debug && /swiftshader|llvmpipe|softpipe/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))) {
      this.software = new SoftwarePaint();
      canvas.addEventListener("webglcontextrestored", this.software.invalidate);
    }
    renderer.setClearColor(INK, 1);
    const mobile =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(pointer: coarse)").matches ||
        Math.min(window.innerWidth, window.innerHeight) <= 540);
    renderer.setPixelRatio(this.software ? 0.5 : Math.min(window.devicePixelRatio || 1, mobile ? 1.75 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ReinhardToneMapping;
    renderer.toneMappingExposure = 1.68;
    this.renderer = renderer;

    const camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.08, 160);
    this.camera = camera;
    this.scene.add(camera);

    this.scene.add(new THREE.HemisphereLight(0x9af8ff, 0x3a0848, 1.05));
    const key = new THREE.DirectionalLight(0xf4fdff, 2.6);
    key.position.set(4.2, 6.2, 5.4);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xff2bd6, 1.05);
    fill.position.set(0.2, 0.8, 8);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xd6ff3a, 1.35);
    rim.position.set(-5.5, 1.4, -3.2);
    this.scene.add(rim);
    const heart = new THREE.PointLight(0x3dfff2, 22, 14, 2);
    heart.position.set(0, 0, 0);
    this.face.add(heart);
    const heart2 = new THREE.PointLight(0xff2bd6, 14, 12, 2);
    heart2.position.set(0.4, -0.6, 1.2);
    this.face.add(heart2);
    const heart3 = new THREE.PointLight(0xc084fc, 9, 11, 2);
    heart3.position.set(-0.9, 1.05, -0.55);
    this.face.add(heart3);

    if (!this.software) {
      try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        const env = pmrem.fromScene(room, 0.04).texture;
        this.scene.environment = env;
        this.pmrem = pmrem;
        this.envTex = env;
        this.room = room;
      } catch {
        /* metal still reads from the lights */
      }
    }

    this.group.rotation.order = "YXZ";
    this.face.add(this.group);
    this.scene.add(this.face);
    this.shell = new THREE.Mesh(
      new THREE.TorusGeometry(MAJOR_R, MINOR_R, 48, 144),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
    );
    this.shell.rotation.x = -Math.PI / 2;
    this.group.add(this.shell);
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.024, 12, 56),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        emissive: NEON,
        emissiveIntensity: 4.2,
        metalness: 0.1,
        roughness: 0.05,
        transmission: 0.18,
        thickness: 0.2,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        transparent: true,
        opacity: 0.95,
      }),
    );
    this.ring.visible = false;
    this.scene.add(this.ring);
    this.setDetail(6);
    this.applyCamera();
  }

  setDetail(detail: number): void {
    const next = clampDetail(detail);
    if (next === this.detail && this.triMesh) return;
    this.software?.invalidate();
    this.detail = next;
    const built = buildTriangles(next);
    this.triGeo?.dispose();
    this.triGeo = built.geo;
    this.triCells = built.cells;
    const color = built.geo.getAttribute("color");
    this.baseColors = new Float32Array((color?.array as Float32Array | undefined) ?? []);
    if (!this.triMesh) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        vertexColors: true,
        metalness: 0,
        roughness: 0.02,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
        transmission: 0.78,
        thickness: 0.72,
        ior: 1.48,
        attenuationColor: new THREE.Color(0xffffff),
        attenuationDistance: 0.62,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
        emissive: 0x05060a,
        emissiveIntensity: 0.2,
        envMapIntensity: 2.15,
        depthWrite: false,
      });
      mat.customProgramCacheKey = () => "torus-veil-neon-2";
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float veil;\nvarying float vVeil;")
          .replace("#include <project_vertex>", "#include <project_vertex>\nvVeil = veil;");
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying float vVeil;")
          .replace(
            "#include <opaque_fragment>",
            `vec3 veilView = normalize(vViewPosition);
float veilFresnel = pow(1.0 - clamp(abs(dot(normalize(normal), veilView)), 0.0, 1.0), 1.8);
vec3 veilTint = vColor.rgb;
outgoingLight = mix(outgoingLight, veilTint * (1.35 + veilFresnel * 1.8), 0.78);
outgoingLight += veilTint * veilFresnel * 0.85;
diffuseColor.a = clamp((0.62 + veilFresnel * 0.34) * vVeil, 0.0, 1.0);
#include <opaque_fragment>`,
          );
      };
      this.triMesh = new THREE.Mesh(built.geo, mat);
      this.group.add(this.triMesh);
    } else {
      this.triMesh.geometry = built.geo;
    }
  }

  resize(): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const mobile =
      window.matchMedia?.("(pointer: coarse)").matches || Math.min(w, h) <= 540;
    this.renderer.setPixelRatio(this.software ? 0.5 : Math.min(window.devicePixelRatio || 1, mobile ? 2 : 3));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.far = cameraFarClip(this.camera.aspect, this.camera.fov);
    this.camera.updateProjectionMatrix();
    const portrait = h >= w;
    if (!this.fitted || (this.lastPortrait !== portrait && !this.userZoomed)) {
      this.dist = cameraFitDistance(
        this.camera.aspect,
        this.camera.fov,
        homePoseForViewport(w, h),
        this.fullBleed,
      );
      this.fitted = true;
    } else {
      this.dist = Math.min(this.farDistance(), Math.max(NEAR_CAMERA_DIST, this.dist));
    }
    this.lastPortrait = portrait;
    this.applyCamera();
  }

  setFullBleed(on: boolean): void {
    if (this.fullBleed === on) return;
    this.fullBleed = on;
    if (this.fitted && !this.userZoomed) {
      this.dist = this.fitDistance();
    }
    this.applyCamera();
  }

  setSlot(index: number): void {
    this.slot = index;
  }

  setHeld(index: number | null): void {
    this.held = index;
  }

  /** Torus angles under the pointer, so a pull carries the shape with the mouse. */
  surfaceAt(x: number, y: number): { u: number; v: number } | null {
    const local = this.shellLocal(x, y);
    if (!local) return null;
    return pointToTorus(local);
  }

  /** The glass point under the pointer, in the torus frame. Null if the pointer missed the ring. */
  shellLocal(x: number, y: number): Vec3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || !this.shell) return null;
    this.ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    this.group.updateMatrixWorld(true);
    const hit = this.raycaster.intersectObject(this.shell, false)[0];
    if (!hit) return null;
    this.group.worldToLocal(this.camLocal.copy(hit.point));
    return { x: this.camLocal.x, y: this.camLocal.y, z: this.camLocal.z };
  }

  /**
   * Yaw and pitch that carry a grabbed glass point toward the pointer.
   * Pull down on an edge and that edge moves down.
   */
  pullTo(local: Vec3, x: number, y: number): { yaw: number; pitch: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const target = {
      x: ((x - rect.left) / rect.width) * 2 - 1,
      y: -((y - rect.top) / rect.height) * 2 + 1,
    };
    this.camera.updateMatrixWorld(true);
    const liftY = this.face.position.y;
    const project = (yaw: number, pitch: number) => {
      const w = posePoint({ yaw, pitch, roll: this.face.rotation.z }, local);
      this.labelPos.set(w.x, w.y + liftY, w.z).project(this.camera);
      if (this.labelPos.z > 1) return null;
      return { x: this.labelPos.x, y: this.labelPos.y };
    };
    return trackPoint(this.group.rotation.y, this.group.rotation.x, project, target, true);
  }
  shelfAt(x: number, y: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    this.ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;
    if (Math.abs(dir.z) < 1e-5) return null;
    const t = (SHELF_Z - origin.z) / dir.z;
    if (t < 0) return null;
    return { x: origin.x + dir.x * t, y: origin.y + dir.y * t };
  }

  /** Screen step that carries a shape with the pointer. dx/dy are pixels, +dy is down. */
  screenStep(u: number, v: number, dx: number, dy: number, radius: number): { du: number; dv: number } {
    const eps = 0.03;
    const s0 = this.projectUv(u, v, radius);
    const su = this.projectUv(wrap(u + eps), v, radius);
    const sv = this.projectUv(u, wrap(v + eps), radius);
    if (!s0 || !su || !sv) return { du: dx * 0.003, dv: -dy * 0.003 };
    const dxdu = (su.x - s0.x) / eps;
    const dydu = (su.y - s0.y) / eps;
    const dxdv = (sv.x - s0.x) / eps;
    const dydv = (sv.y - s0.y) / eps;
    const det = dxdu * dydv - dxdv * dydu;
    if (Math.abs(det) < 1.5) return { du: dx * 0.003, dv: -dy * 0.003 };
    let du = (dx * dydv - dy * dxdv) / det;
    let dv = (dxdu * dy - dydu * dx) / det;
    const len = Math.hypot(du, dv);
    if (len > 0.8) {
      du *= 0.8 / len;
      dv *= 0.8 / len;
    }
    return { du, dv };
  }

  private projectUv(u: number, v: number, radius: number): { x: number; y: number } | null {
    const skin = torusPoint(u, v);
    const n = torusNormal(u, v);
    const gap = shellGap(v, radius);
    const p = posePoint(this.glassPose(), {
      x: skin.x + n.x * gap,
      y: skin.y + n.y * gap,
      z: skin.z + n.z * gap,
    });
    this.camera.updateMatrixWorld(true);
    this.labelPos.set(p.x, p.y + this.face.position.y, p.z).project(this.camera);
    if (this.labelPos.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: (this.labelPos.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-this.labelPos.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  }
  zoomBy(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const clamped = Math.min(1.5, Math.max(-1.5, delta));
    const next = this.dist * Math.exp(-clamped);
    this.dist = Math.min(this.farDistance(), Math.max(NEAR_CAMERA_DIST, next));
    this.userZoomed = Math.abs(this.dist - this.fitDistance()) > 0.35;
    this.applyCamera();
  }

  setDistance(dist: number, markUser = true): void {
    if (!Number.isFinite(dist)) return;
    this.dist = Math.min(this.farDistance(), Math.max(NEAR_CAMERA_DIST, dist));
    this.userZoomed = markUser;
    this.applyCamera();
  }

  fitDistance(pose?: { yaw: number; pitch: number; roll?: number }): number {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    return cameraFitDistance(
      this.camera.aspect || w / Math.max(1, h),
      this.camera.fov,
      pose ?? homePoseForViewport(w, h),
      this.fullBleed,
    );
  }

  nearDistance(): number {
    return NEAR_CAMERA_DIST;
  }

  fitView(pose?: { yaw: number; pitch: number; roll?: number }): void {
    this.dist = this.fitDistance(pose);
    this.userZoomed = false;
    this.fitted = true;
    this.applyCamera();
  }

  /**
   * Furthest camera. The ring's width on screen is then a quarter of the view,
   * so zoom-out can shrink it that far without hitting the far clipping plane.
   */
  farDistance(): number {
    return cameraFarDistance(this.camera.aspect || 1, this.camera.fov);
  }

  distance(): number {
    return this.dist;
  }

  /** Slide the whole ring up or down. Positive lift is up on screen. */
  setLift(lift: number): void {
    this.face.position.y = lift;
  }

  private applyCamera(): void {
    this.software?.invalidate();
    const portrait = this.camera.aspect < 1;
    const dist = this.dist;
    this.camera.position.set(0, dist * CAMERA_ELEVATION, dist);
    if (portrait) {
      const tanV = Math.tan(((this.camera.fov * Math.PI) / 180) / 2);
      const lookY = -Math.min(0.95, dist * tanV * 0.085);
      this.camera.lookAt(0, lookY, 0);
    } else {
      this.camera.lookAt(0, this.fullBleed ? 0 : -0.2, 0);
    }
  }

  setPose(yaw: number, pitch: number, roll = this.face.rotation.z): void {
    this.group.rotation.order = "YXZ";
    this.group.rotation.y = yaw;
    this.group.rotation.x = pitch;
    this.group.rotation.z = 0;
    this.face.rotation.z = roll;
    this.face.updateMatrixWorld(true);
  }

  private glassPose(): { yaw: number; pitch: number; roll: number } {
    return {
      yaw: this.group.rotation.y,
      pitch: this.group.rotation.x,
      roll: this.face.rotation.z,
    };
  }

  /** Index of a plus floating above a shape, or null. */
  pickPlus(x: number, y: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1) return null;
    let best = -1;
    let bestD = 48;
    this.pluses.forEach((sprite, i) => {
      if (!sprite.visible) return;
      this.labelPos.copy(sprite.position).project(this.camera);
      if (this.labelPos.z > 1) return;
      const sx = (this.labelPos.x * 0.5 + 0.5) * rect.width + rect.left;
      const sy = (-this.labelPos.y * 0.5 + 0.5) * rect.height + rect.top;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best >= 0 ? best : null;
  }

  /** True when the pointer has left the ring, so a dragged shape can be removed. */
  pastTheRing(x: number, y: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1) return false;
    const pose = this.glassPose();
    const liftY = this.face.position.y;
    const project = (p: Vec3) => {
      const w = posePoint(pose, p);
      this.labelPos.set(w.x, w.y + liftY, w.z).project(this.camera);
      return {
        x: (this.labelPos.x * 0.5 + 0.5) * rect.width + rect.left,
        y: (-this.labelPos.y * 0.5 + 0.5) * rect.height + rect.top,
      };
    };
    const center = project({ x: 0, y: 0, z: 0 });
    let rim = 48;
    for (let i = 0; i < 8; i++) {
      const edge = project(torusPoint((i / 8) * Math.PI * 2, 0));
      rim = Math.max(rim, Math.hypot(edge.x - center.x, edge.y - center.y));
    }
    return Math.hypot(x - center.x, y - center.y) > rim * 1.14;
  }

  /** Index of the shape under the pointer, or null. */
  pick(x: number, y: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    this.ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.probes, false);
    for (const hit of hits) {
      const index = this.probes.indexOf(hit.object as THREE.Mesh);
      if (index >= 0 && this.probes[index]?.visible) return index;
    }
    let best = -1;
    let bestD = 36;
    this.probes.forEach((mesh, i) => {
      if (!mesh.visible) return;
      this.labelPos.copy(mesh.position).project(this.camera);
      if (this.labelPos.z > 1) return;
      const sx = (this.labelPos.x * 0.5 + 0.5) * rect.width + rect.left;
      const sy = (-this.labelPos.y * 0.5 + 0.5) * rect.height + rect.top;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best >= 0 ? best : null;
  }

  probeScreen(): Array<{ x: number; y: number }> {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return this.probes.map((mesh) => {
      this.labelPos.copy(mesh.position).project(this.camera);
      return {
        x: (this.labelPos.x * 0.5 + 0.5) * rect.width + rect.left,
        y: (-this.labelPos.y * 0.5 + 0.5) * rect.height + rect.top,
      };
    });
  }

  /** Axis-aligned screen rectangle covering the outer torus tube in CSS pixels. */
  screenBounds(): { left: number; right: number; top: number; bottom: number; width: number; height: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    this.camera.updateMatrixWorld(true);
    const pose = this.glassPose();
    const liftY = this.face.position.y;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < 24; i++) {
      const u = (i / 24) * Math.PI * 2;
      for (let j = 0; j < 8; j++) {
        const v = (j / 8) * Math.PI * 2;
        const w = posePoint(pose, torusPoint(u, v));
        this.labelPos.set(w.x, w.y + liftY, w.z).project(this.camera);
        if (this.labelPos.z > 1) return null;
        const sx = (this.labelPos.x * 0.5 + 0.5) * rect.width + rect.left;
        const sy = (-this.labelPos.y * 0.5 + 0.5) * rect.height + rect.top;
        if (sx < left) left = sx;
        if (sx > right) right = sx;
        if (sy < top) top = sy;
        if (sy > bottom) bottom = sy;
      }
    }
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }

  private ensureProbes(specs: ProbeSpec[]): void {
    const same =
      this.probes.length === specs.length &&
      specs.every((spec, i) => this.probes[i]?.userData.shape === spec.shape);
    if (same) {
      specs.forEach((spec, i) => {
        const mesh = this.probes[i];
        if (mesh) mesh.scale.setScalar(spec.scale);
      });
      return;
    }
    for (const mesh of this.probes) {
      this.scene.remove(mesh);
      (mesh.material as THREE.Material).dispose();
    }
    for (const geo of this.probeGeoms) geo.dispose();
    this.probes = [];
    this.probeGeoms = [];
    for (const plus of this.pluses) {
      this.scene.remove(plus);
      (plus.material as THREE.Material).dispose();
    }
    this.pluses = [];
    const plusMap = this.plusTexture();
    specs.forEach((spec, i) => {
      const geo = geometryFor(spec.shape);
      const color = new THREE.Color(INSTRUMENT_COLOR[spec.instrument] ?? NEON);
      const material = new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.0,
        roughness: 0.04,
        transmission: 0.68,
        thickness: 1.05,
        ior: 1.45,
        attenuationColor: color,
        attenuationDistance: 0.16,
        emissive: color,
        emissiveIntensity: 2.85,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.7,
        transparent: true,
      });
      const mesh = new THREE.Mesh(geo, material);
      mesh.userData.shape = spec.shape;
      mesh.userData.hue = color.getHex();
      mesh.userData.roll = new THREE.Quaternion();
      mesh.scale.setScalar(spec.scale);
      this.scene.add(mesh);
      this.probes.push(mesh);
      this.probeGeoms.push(geo);
      const plus = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: plusMap,
          transparent: true,
          depthWrite: false,
          depthTest: false,
          color: NEON,
        }),
      );
      plus.scale.set(0.48, 0.48, 1);
      plus.renderOrder = 12;
      plus.userData.kind = "plus";
      this.scene.add(plus);
      this.pluses.push(plus);
    });
  }

  private plusTexture(): THREE.CanvasTexture {
    if (this.plusMap) return this.plusMap;
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const g = canvas.getContext("2d");
    if (g) {
      g.clearRect(0, 0, 128, 128);
      g.fillStyle = "rgba(16, 14, 11, 0.72)";
      g.beginPath();
      g.arc(64, 64, 58, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#3dfff2";
      g.lineWidth = 6;
      g.stroke();
      g.strokeStyle = "#f4fdff";
      g.lineWidth = 10;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(64, 36);
      g.lineTo(64, 92);
      g.moveTo(36, 64);
      g.lineTo(92, 64);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.plusMap = tex;
    return tex;
  }

  private rollOnto(mesh: THREE.Mesh, u: number, v: number, radius: number, t: number): void {
    const roll = mesh.userData.roll as THREE.Quaternion;
    const prevU = mesh.userData.prevU as number | undefined;
    const prevV = mesh.userData.prevV as number | undefined;
    if (t > 0.9 && prevU !== undefined && prevV !== undefined) {
      const du = angDiff(u, prevU);
      const dv = angDiff(v, prevV);
      if (Math.abs(du) + Math.abs(dv) > 1e-5 && Math.abs(du) < 1.2 && Math.abs(dv) < 1.2) {
        const eps = 0.015;
        const pose = this.glassPose();
        const p = posePoint(pose, torusPoint(u, v));
        const pu = posePoint(pose, torusPoint(u + eps, v));
        const pv = posePoint(pose, torusPoint(u, v + eps));
        this.move.set(
          ((pu.x - p.x) / eps) * du + ((pv.x - p.x) / eps) * dv,
          ((pu.y - p.y) / eps) * du + ((pv.y - p.y) / eps) * dv,
          ((pu.z - p.z) / eps) * du + ((pv.z - p.z) / eps) * dv,
        );
        const dist = this.move.length();
        if (dist > 1e-5) {
          this.qInv.copy(this.qAlign).invert();
          this.move.applyQuaternion(this.qInv);
          this.axis.set(-this.move.z, 0, this.move.x);
          if (this.axis.lengthSq() > 1e-8) {
            this.axis.normalize();
            this.qDelta.setFromAxisAngle(this.axis, dist / Math.max(0.08, radius));
            roll.premultiply(this.qDelta);
          }
        }
      }
    }
    mesh.userData.prevU = u;
    mesh.userData.prevV = v;
    mesh.quaternion.copy(this.qAlign).multiply(roll);
    if (t < 0.999) mesh.quaternion.slerp(this.qUpright, 1 - t);
  }

  private tagShape(index: number, mesh: THREE.Mesh, radius: number, text: string): void {
    let sprite = this.shapeTags[index];
    if (!sprite) {
      sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }),
      );
      sprite.renderOrder = 24;
      this.scene.add(sprite);
      this.shapeTags[index] = sprite;
    }
    if (!text) {
      sprite.visible = false;
      return;
    }
    sprite.visible = true;
    const mat = sprite.material as THREE.SpriteMaterial;
    mat.map = this.texFor(text);
    mat.opacity = 1;
    this.camera.updateMatrixWorld(true);
    this.camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    sprite.position.copy(mesh.position).addScaledVector(this.camUp, radius + 0.28);
    sprite.scale.set(0.62, 0.31, 1);
  }

  /** Note names that sit above the shapes the hand has placed. */
  setShapeNotes(notes: string[]): void {
    this.shapeNotes = notes;
  }

  place(
    bodies: ProbeBody[],
    specs: ProbeSpec[],
    insert: number,
    shelves: ShelfSpot[],
    locals: Vec3[] | null = null,
  ): PlacedProbe[] {
    this.ensureProbes(specs);
    const t = easeOutCubic(insert);
    const placed: PlacedProbe[] = [];
    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(this.qWorld);
    bodies.forEach((body, i) => {
      const spec = specs[i];
      const mesh = this.probes[i];
      if (!spec || !mesh) return;
      mesh.visible = true;
      const mat = mesh.material as THREE.MeshPhysicalMaterial;
      const hex = INSTRUMENT_COLOR[spec.instrument] ?? NEON;
      if (mesh.userData.hue !== hex) {
        mesh.userData.hue = hex;
        mat.color.setHex(hex);
        mat.emissive.setHex(hex);
        mat.attenuationColor.setHex(hex);
      }
      const hot = !spec.on ? 0.2 : i === this.held ? 4.6 : i === this.slot ? 3.8 : 2.85;
      mat.emissiveIntensity = hot;
      const radius = shapeRadius(spec.shape, spec.scale);
      const local = locals?.[i] ?? cavityAnchor(body.u, body.v, radius);
      this.camLocal.set(local.x, local.y, local.z);
      this.group.localToWorld(this.camLocal);
      const world = { x: this.camLocal.x, y: this.camLocal.y, z: this.camLocal.z };
      mesh.position.set(world.x, world.y, world.z);
      mesh.userData.reach = shapeReach(spec.shape, spec.scale);
      const plus = this.pluses[i];
      if (plus) plus.visible = false;
      const n = torusNormal(body.u, body.v);
      this.normal.set(n.x, n.y, n.z).applyQuaternion(this.qWorld);
      if (this.normal.lengthSq() < 1e-6) this.normal.set(0, 1, 0);
      this.normal.normalize();
      this.qAlign.setFromUnitVectors(this.up, this.normal);
      this.rollOnto(mesh, body.u, body.v, radius, t);
      if (i === this.slot) {
        this.ring.visible = true;
        this.ring.position.copy(mesh.position);
        this.ring.quaternion.copy(this.camera.quaternion);
        this.ring.scale.setScalar(Math.max(0.95, radius / 0.165));
        const ringMat = this.ring.material as THREE.MeshPhysicalMaterial;
        const hue = INSTRUMENT_COLOR[spec.instrument] ?? NEON;
        ringMat.color.setHex(0xffffff);
        ringMat.emissive.setHex(hue);
        ringMat.emissiveIntensity = !spec.on ? 1.8 : i === this.held ? 6.2 : 4.4;
        ringMat.opacity = spec.on ? 0.96 : 0.48;
      }
      this.tagShape(i, mesh, radius, spec.on ? (this.shapeNotes[i] ?? "") : "");
      placed.push({ body, spec, world, midi: -1, pc: 0 });
    });
    if (!specs[this.slot]) this.ring.visible = false;
    for (let i = specs.length; i < this.shapeTags.length; i++) {
      const tag = this.shapeTags[i];
      if (tag) tag.visible = false;
    }
    return placed;
  }

  /**
   * Where each visible shape sits in the glass. `inside` is true only when the
   * whole shape is within the tube, measured in the torus's own space.
   */
  containment(): { tube: number; reach: number; inside: boolean }[] {
    this.group.updateMatrixWorld(true);
    const out: { tube: number; reach: number; inside: boolean }[] = [];
    for (const mesh of this.probes) {
      if (!mesh.visible) continue;
      const local = this.group.worldToLocal(mesh.getWorldPosition(this.move));
      const tube = tubeDistance({ x: local.x, y: local.y, z: local.z });
      const reach = typeof mesh.userData.reach === "number" ? mesh.userData.reach : 0.2;
      out.push({
        tube,
        reach,
        inside: tube + reach < MINOR_R - 0.005,
      });
    }
    return out;
  }

  /** Light the triangles currently sounding and name them. */
  highlight(tris: TriId[]): void {
    const attr = this.triGeo?.getAttribute("color") as THREE.BufferAttribute | undefined;
    if (!attr || this.baseColors.length !== attr.array.length) return;
    const arr = attr.array as Float32Array;
    arr.set(this.baseColors);
    const on = new Set(tris.map((tri) => triKey(tri)));
    const shown: TriCell[] = [];
    for (let i = 0; i < this.triCells.length; i++) {
      const cell = this.triCells[i];
      if (!cell || !on.has(triKey(cell))) continue;
      shown.push(cell);
      for (let k = 0; k < 9; k++) {
        const idx = i * 9 + k;
        arr[idx] = Math.min(1, (this.baseColors[idx] ?? 0) * 1.7 + 0.22);
      }
    }
    attr.needsUpdate = true;
    this.placeNotes(shown.slice(0, 9));
  }

  private texFor(label: string): THREE.CanvasTexture {
    const existing = this.labelMaps.get(label);
    if (existing) return existing;
    const tex = labelTexture(label);
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.labelMaps.set(label, tex);
    return tex;
  }

  private placeNotes(cells: TriCell[]): void {
    const grid = gridFromDetail(this.detail);
    while (this.noteSprites.length < cells.length) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: true }),
      );
      this.group.add(sprite);
      this.noteSprites.push(sprite);
    }
    this.noteSprites.forEach((sprite, i) => {
      const cell = cells[i];
      if (!cell) {
        sprite.visible = false;
        return;
      }
      const corners = triangleCorners(cell, grid);
      const pts = corners.map(([u, v]) => torusPoint(u, v));
      const c = {
        x: (pts[0]!.x + pts[1]!.x + pts[2]!.x) / 3,
        y: (pts[0]!.y + pts[1]!.y + pts[2]!.y) / 3,
        z: (pts[0]!.z + pts[1]!.z + pts[2]!.z) / 3,
      };
      const n = torusNormal(corners[0]![0], corners[0]![1]);
      sprite.position.set(c.x + n.x * 0.08, c.y + n.y * 0.08, c.z + n.z * 0.08);
      sprite.scale.set(0.46, 0.23, 1);
      sprite.userData.n = n;
      const mat = sprite.material as THREE.SpriteMaterial;
      mat.map = this.texFor(midiLabel(cell.midi));
      mat.opacity = 1;
      sprite.visible = true;
    });
  }

  /** Faces aimed at the middle of the view go clear so the inside stays readable. */
  private veil(): void {
    const geo = this.triGeo;
    if (!geo) return;
    const pos = geo.getAttribute("position");
    const veil = geo.getAttribute("veil") as THREE.BufferAttribute | undefined;
    if (!pos || !veil) return;
    this.group.worldToLocal(this.camLocal.copy(this.camera.position));
    this.gaze.copy(this.camLocal).multiplyScalar(-1);
    if (this.gaze.lengthSq() < 1e-6) return;
    this.gaze.normalize();
    const src = pos.array as Float32Array;
    const dst = veil.array as Float32Array;
    for (let i = 0; i < src.length; i += 9) {
      const x0 = src[i] ?? 0;
      const y0 = src[i + 1] ?? 0;
      const z0 = src[i + 2] ?? 0;
      this.faceMid.set(
        (x0 + (src[i + 3] ?? 0) + (src[i + 6] ?? 0)) / 3,
        (y0 + (src[i + 4] ?? 0) + (src[i + 7] ?? 0)) / 3,
        (z0 + (src[i + 5] ?? 0) + (src[i + 8] ?? 0)) / 3,
      );
      this.faceEdgeA.set((src[i + 3] ?? 0) - x0, (src[i + 4] ?? 0) - y0, (src[i + 5] ?? 0) - z0);
      this.faceEdgeB.set((src[i + 6] ?? 0) - x0, (src[i + 7] ?? 0) - y0, (src[i + 8] ?? 0) - z0);
      this.faceN.crossVectors(this.faceEdgeA, this.faceEdgeB);
      if (this.faceN.lengthSq() < 1e-8) continue;
      this.faceN.normalize();
      this.toCam.copy(this.camLocal).sub(this.faceMid);
      const dist = this.toCam.length();
      if (dist < 1e-4) continue;
      this.toCam.multiplyScalar(1 / dist);
      const facing = Math.abs(this.faceN.dot(this.toCam));
      const center = Math.max(0, -this.toCam.dot(this.gaze));
      const rim = 1 - facing;
      const open = facing * center * center;
      const body = 0.38 + 0.62 * Math.pow(rim, 0.4);
      const alpha = Math.min(0.97, Math.max(0.02, 0.02 + 0.96 * (1 - open) * body));
      const v = i / 3;
      dst[v] = alpha;
      dst[v + 1] = alpha;
      dst[v + 2] = alpha;
    }
    veil.needsUpdate = true;
  }

  render(): void {
    if (this.disposed) return;
    if (this.software) {
      const empty = !this.probes.length;
      if (empty) this.group.updateWorldMatrix(true, false);
      if (!this.software.due(performance.now(), empty ? this.group.matrixWorld : undefined)) return;
    }
    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(this.qWorld);
    this.veil();
    const cam = this.camera.position;
    for (const label of this.noteSprites) {
      if (!label.visible) continue;
      const n = label.userData.n as { x: number; y: number; z: number } | undefined;
      if (!n) continue;
      label.getWorldPosition(this.labelPos);
      this.labelNormal.set(n.x, n.y, n.z).applyQuaternion(this.qWorld);
      this.toCam.copy(cam).sub(this.labelPos);
      label.visible = this.labelNormal.dot(this.toCam) > 0.15;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    if (this.software) this.renderer.domElement.removeEventListener("webglcontextrestored", this.software.invalidate);
    this.envTex?.dispose();
    this.pmrem?.dispose();
    this.room?.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    for (const tex of this.labelMaps.values()) tex.dispose();
    this.triGeo?.dispose();
    this.renderer.dispose();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  }
}
