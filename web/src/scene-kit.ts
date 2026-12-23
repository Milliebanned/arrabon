import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const COLOR = { blue: 0x0439a6, bright: 0x0b55cf, sand: 0xeee0c3, night: 0x0a0f1f };
/** Visitors who ask their system for less motion get still scenes that jump to the result. */
export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  /** Called with the canvas size in CSS pixels, now and after every change. */
  onSize(f: (w: number, h: number) => void): void;
  /** Called before each frame while the canvas is on screen. */
  onFrame(f: (dt: number, now: number) => void): void;
}

/** One transparent canvas inside `host` that only draws while it can be seen. Throws when the browser has no WebGL. */
export function stage(host: HTMLElement, fov: number): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  host.prepend(canvas);
  host.classList.add("live");
  const scene = new THREE.Scene();
  const env = new THREE.PMREMGenerator(renderer);
  scene.environment = env.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.32;
  env.dispose();
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 400);
  const sizers: ((w: number, h: number) => void)[] = [];
  const frames: ((dt: number, now: number) => void)[] = [];
  const fit = () => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    for (const f of sizers) f(w, h);
  };
  new ResizeObserver(fit).observe(host);
  let last = 0;
  const frame = (ms: number) => {
    if (document.documentElement.classList.contains("halt")) {
      last = 0;
      return;
    }
    const now = ms / 1000;
    const dt = Math.min(0.05, last ? now - last : 0.016);
    last = now;
    for (const f of frames) f(dt, now);
    renderer.render(scene, camera);
  };
  new IntersectionObserver(([e]) => {
    last = 0;
    renderer.setAnimationLoop(e!.isIntersecting ? frame : null);
  }).observe(host);
  fit();
  return {
    scene,
    camera,
    canvas,
    onSize: (f) => {
      sizers.push(f);
      fit();
    },
    onFrame: (f) => void frames.push(f),
  };
}

const flat = (color: number, metalness: number, roughness: number) => new THREE.MeshStandardMaterial({ color, metalness, roughness });

/** The Arrabon coin: ridged edge, raised rim, and the logo on both faces. Radius 1, facing +z. */
export function coin(): THREE.Group {
  const g = new THREE.Group();
  const edge = new THREE.Shape();
  const ridges = 84;
  for (let i = 0; i <= ridges * 4; i++) {
    const a = (i / (ridges * 4)) * Math.PI * 2;
    const r = i % 4 < 2 ? 0.985 : 0.945;
    edge[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r);
  }
  const body = new THREE.ExtrudeGeometry(edge, { depth: 0.2, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.03, bevelSegments: 2 });
  body.translate(0, 0, -0.1);
  g.add(new THREE.Mesh(body, flat(COLOR.night, 0.55, 0.38)));

  const at = (x: number, y: number) => new THREE.Vector2(((x - 16) / 24) * 1.02, ((16 - y) / 24) * 1.02);
  const letter = new THREE.Shape([[12, 4], [20, 4], [29, 28], [21.5, 28], [16, 12.5], [10.5, 28], [3, 28]].map(([x, y]) => at(x!, y!)));
  const dot = new THREE.Shape();
  const c = at(16, 24);
  dot.absarc(c.x, c.y, (3 / 24) * 1.02, 0, Math.PI * 2, false);
  const logo = new THREE.ExtrudeGeometry([letter, dot], { depth: 0.035, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.015, bevelSegments: 3, curveSegments: 32 });
  const pale = flat(COLOR.sand, 0.15, 0.45);
  for (const side of [0, Math.PI]) {
    const face = new THREE.Group();
    const mark = new THREE.Mesh(logo, pale);
    mark.position.z = 0.125;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.018, 10, 96), pale);
    rim.position.z = 0.13;
    face.add(mark, rim);
    face.rotation.y = side;
    g.add(face);
  }
  return g;
}

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Horizontal and vertical dragging on a canvas, and taps that were not drags. Vertical swipes still scroll the page. */
export function drag(canvas: HTMLCanvasElement, on: { move?: (dx: number) => void; tap?: (e: PointerEvent) => void; end?: () => void }): void {
  let x = 0;
  let far = 0;
  let id = -1;
  canvas.addEventListener("pointerdown", (e) => {
    x = e.clientX;
    far = 0;
    id = e.pointerId;
    canvas.setPointerCapture(id);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== id) return;
    far += Math.abs(e.clientX - x);
    on.move?.(e.clientX - x);
    x = e.clientX;
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerId === id && far < 6) on.tap?.(e);
  });
  for (const type of ["pointerup", "pointercancel"] as const)
    canvas.addEventListener(type, () => {
      if (id !== -1) on.end?.();
      id = -1;
    });
}
