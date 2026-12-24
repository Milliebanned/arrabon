import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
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

/** The deposit, drawn as a key: it is what gets a newcomer in. About 2 tall, flat side facing +z. */
export function keyPiece(): THREE.Group {
  const pale = flat(0xf6e9cb, 0.1, 0.4);
  const g = new THREE.Group();
  const bar = (w: number, h: number, x: number, y: number) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, 0.18, 4, 0.05), pale);
    m.position.set(x, y, 0);
    g.add(m);
  };
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.12, 24, 72), pale);
  ring.position.y = 0.6;
  g.add(ring);
  bar(0.19, 1.4, 0, -0.42);
  bar(0.46, 0.17, 0.27, -0.95);
  bar(0.33, 0.17, 0.2, -0.63);
  g.rotation.z = -0.5;
  const whole = new THREE.Group();
  whole.add(g);
  return whole;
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
