import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { calm, COLOR, drag, ease, keyPiece, stage } from "./scene-kit.js";

export type Ending = "held" | "yes" | "none" | "spam";

/** The deposit's whole life with real objects: the sender's wallet, the contract as a vault, and one key between them: the deposit. */
export function vault(host: HTMLElement, labels: { sender: HTMLElement; contract: HTMLElement }): (e: Ending) => void {
  const s = stage(host, 28);
  const { scene, camera } = s;
  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-5, 8, 9);
  scene.add(key);
  const world = new THREE.Group();
  scene.add(world);
  const mat = (color: number, metalness = 0.25, roughness = 0.42) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
  const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const shadow = (x: number, w: number, d: number) => {
    const m = add(world, new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: COLOR.blue, transparent: true, opacity: 0.16, depthWrite: false }), x, 0.005, 0.1);
    m.rotation.x = -Math.PI / 2;
    m.scale.set(w, d, 1);
  };

  // The vault: a rounded block with a real round hole in it.
  const VX = 1.75;
  const safe = new THREE.Group();
  safe.position.set(VX, 1.5, 0);
  world.add(safe);
  const steel = mat(COLOR.blue);
  const wall = new THREE.Shape();
  const [a, r] = [1.4, 0.28];
  wall.moveTo(-a + r, -a).lineTo(a - r, -a).quadraticCurveTo(a, -a, a, -a + r).lineTo(a, a - r).quadraticCurveTo(a, a, a - r, a).lineTo(-a + r, a).quadraticCurveTo(-a, a, -a, a - r).lineTo(-a, -a + r).quadraticCurveTo(-a, -a, -a + r, -a);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.98, 0, Math.PI * 2, true);
  wall.holes.push(hole);
  const shell = new THREE.ExtrudeGeometry(wall, { depth: 1.7, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 4, curveSegments: 72 });
  shell.translate(0, 0, -0.85);
  add(safe, shell, steel);
  add(safe, new THREE.BoxGeometry(2.6, 2.6, 0.1), mat(0x021a52, 0.1, 0.8), 0, 0, -0.85);
  for (const x of [-1, 1]) add(safe, new RoundedBoxGeometry(0.42, 0.24, 1.3, 4, 0.06), mat(COLOR.night), x, -1.5, 0);
  const pale = mat(COLOR.sand, 0.2, 0.4);
  add(safe, new THREE.TorusGeometry(1.06, 0.045, 14, 96), pale, 0, 0, 0.91);

  const hinge = new THREE.Group();
  hinge.position.set(1.08, 0, 0.92);
  safe.add(hinge);
  const plug = new THREE.CylinderGeometry(0.95, 0.95, 0.26, 72);
  plug.rotateX(Math.PI / 2);
  add(hinge, plug, steel, -1.08, 0, 0.02);
  add(hinge, new RoundedBoxGeometry(0.24, 0.7, 0.24, 4, 0.05), mat(COLOR.night), 0, 0, 0.02);
  const wheel = new THREE.Group();
  wheel.position.set(-1.08, 0, 0.3);
  hinge.add(wheel);
  add(wheel, new THREE.TorusGeometry(0.44, 0.055, 14, 64), pale);
  for (let i = 0; i < 3; i++) {
    const bar = new THREE.CylinderGeometry(0.045, 0.045, 1.12, 14);
    bar.rotateZ((i * Math.PI) / 3);
    add(wheel, bar, pale);
  }
  const hub = new THREE.CylinderGeometry(0.13, 0.13, 0.26, 32);
  hub.rotateX(Math.PI / 2);
  add(wheel, hub, pale, 0, 0, -0.04);

  // Time running out, drawn as a ring that fills up around the opening.
  const clock = add(safe, new THREE.TorusGeometry(1.19, 0.06, 12, 128), new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, 0, 0.93);
  clock.rotation.set(0, Math.PI, Math.PI / 2);
  const clockSize = clock.geometry.index!.count;
  const fill = (t: number) => clock.geometry.setDrawRange(0, Math.floor((clockSize * t) / 6) * 6);
  fill(0);
  // A tube is stored ring by ring; put the triangles in order around the circle so that a part of them is an arc.
  {
    const index = clock.geometry.index!.array;
    const [tube, turn] = [12, 128];
    const sorted = new Uint32Array(index.length);
    let n = 0;
    for (let i = 0; i < turn; i++) for (let j = 0; j < tube; j++) for (let k = 0; k < 6; k++) sorted[n++] = index[(j * turn + i) * 6 + k]!;
    clock.geometry.setIndex(new THREE.BufferAttribute(sorted, 1));
  }

  // The sender's wallet: two leather sides with a gap for the key.
  const WX = -3.05;
  const wallet = new THREE.Group();
  wallet.position.set(WX, 0.62, 0);
  wallet.rotation.y = 0.24;
  world.add(wallet);
  const leather = mat(COLOR.night, 0.05, 0.62);
  add(wallet, new RoundedBoxGeometry(2.1, 1.2, 0.26, 6, 0.12), leather, 0, 0, 0.3);
  add(wallet, new RoundedBoxGeometry(2.1, 1.42, 0.26, 6, 0.12), leather, 0, 0.1, -0.3);
  add(wallet, new RoundedBoxGeometry(2.02, 0.22, 0.7, 4, 0.08), leather, 0, -0.5, 0);
  add(wallet, new RoundedBoxGeometry(0.62, 0.4, 0.1, 5, 0.05), pale, 0.76, 0.02, 0.44);
  const stud = new THREE.CylinderGeometry(0.075, 0.075, 0.06, 24);
  stud.rotateX(Math.PI / 2);
  add(wallet, stud, leather, 0.62, 0.02, 0.5);
  shadow(VX, 1.95, 0.95);
  shadow(WX, 1.4, 0.6);

  const money = keyPiece();
  money.scale.setScalar(0.6);
  world.add(money);
  const HOME = new THREE.Vector3(WX, 1.42, 0);
  const SAFE = new THREE.Vector3(VX, 1.5, 0.35);
  money.position.copy(HOME);
  money.rotation.y = 0.24;

  const OPEN = 2.15;
  hinge.rotation.y = OPEN;
  let run = 0;
  let still = true;
  let jolt = 0;
  const tween = (id: number, secs: number, f: (t: number) => void) =>
    new Promise<void>((done) => {
      if (calm) {
        f(1);
        done();
        return;
      }
      const t0 = performance.now();
      const tick = () => {
        if (id !== run) return; // a newer choice took over; this one never finishes
        const t = Math.min(1, (performance.now() - t0) / 1000 / secs);
        f(t);
        if (t < 1) requestAnimationFrame(tick);
        else done();
      };
      tick();
    });
  const door = (id: number, to: number, secs: number) => {
    const from = hinge.rotation.y;
    return tween(id, Math.abs(to - from) < 0.01 ? 0.01 : secs, (t) => {
      hinge.rotation.y = from + (to - from) * ease(t);
    });
  };
  const fly = (id: number, to: THREE.Vector3, facing: number) => {
    const from = money.position.clone();
    if (from.distanceTo(to) < 0.05) return Promise.resolve();
    const turn = money.rotation.y;
    const end = facing + Math.PI * 2 * Math.round((turn + Math.PI * 4 - facing) / (Math.PI * 2));
    still = false;
    return tween(id, 1.35, (t) => {
      const e = ease(t);
      money.position.lerpVectors(from, to, e);
      money.position.y += Math.sin(Math.PI * e) * 1.15;
      money.position.z += Math.sin(Math.PI * e) * 1.7;
      money.rotation.y = turn + (end - turn) * e;
      if (t === 1) {
        money.rotation.y = facing;
        still = true;
      }
    });
  };
  const paint = (id: number, color: number, secs: number) => {
    const from = steel.color.clone();
    const to = new THREE.Color(color);
    return tween(id, secs, (t) => void steel.color.lerpColors(from, to, t));
  };
  const play = async (e: Ending) => {
    const id = ++run;
    fill(0);
    void paint(id, COLOR.blue, 0.4);
    await door(id, OPEN, 0.7);
    if (e === "held") return fly(id, SAFE, 0);
    await fly(id, SAFE, 0);
    if (e === "none") {
      await tween(id, 1.6, fill);
      await fly(id, HOME, 0.24);
      fill(0);
    } else if (e === "yes") {
      await tween(id, 0.25, () => {});
      await fly(id, HOME, 0.24);
    } else {
      await door(id, 0, 0.55);
      jolt = 1;
      const from = wheel.rotation.z;
      const spin = tween(id, 1.1, (t) => {
        wheel.rotation.z = from - Math.PI * 2.5 * ease(t);
      });
      await Promise.all([spin, paint(id, COLOR.night, 1.1)]);
    }
  };

  let turned = 0;
  let wanted = 0;
  let dragging = false;
  s.canvas.style.cursor = "grab";
  drag(s.canvas, {
    move: (dx) => {
      dragging = true;
      wanted = THREE.MathUtils.clamp(wanted + dx * 0.008, -0.85, 0.85);
    },
    end: () => {
      dragging = false;
    },
  });
  s.canvas.addEventListener("pointermove", (e) => {
    if (!dragging && e.pointerType === "mouse") wanted = ((e.offsetX / s.canvas.clientWidth) * 2 - 1) * 0.28;
  });

  let [w, h] = [1, 1];
  s.onSize((width, height) => {
    [w, h] = [width, height];
    // Step back on narrow screens until both the wallet and the vault fit.
    const far = Math.max(9.4, 9.6 / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect));
    camera.position.set(0, 1.5 + far * 0.2, far * 0.98);
    camera.lookAt(0, 1.42, 0);
  });
  const p = new THREE.Vector3();
  const tag = (el: HTMLElement, x: number) => {
    world.localToWorld(p.set(x, -0.18, 1.1)).project(camera);
    el.style.transform = `translate(-50%, 0) translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`;
  };
  s.onFrame((dt, now) => {
    turned += (wanted - turned) * Math.min(1, dt * 5);
    world.rotation.y = turned;
    jolt *= Math.exp(-dt * 7);
    safe.position.x = VX + Math.sin(now * 70) * 0.035 * jolt;
    if (still && !calm) money.rotation.y += Math.cos(now * 1.4) * 0.12 * dt;
    tag(labels.sender, WX);
    tag(labels.contract, VX);
  });
  return (e) => void play(e);
}
