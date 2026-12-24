import { edgeTable, triTable } from "three/examples/jsm/objects/MarchingCubes.js";

// Shapes as distances: below zero is inside. Joining distances smoothly gives bodies without seams, and no model file to download.
type V = [number, number, number];
type Shape = (x: number, y: number, z: number) => number;

/** A limb: a rounded stick from a to b that may taper. */
const limb = (a: V, b: V, r1: number, r2 = r1): Shape => {
  const d: V = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  return (x, y, z) => {
    const [p, q, r] = [x - a[0], y - a[1], z - a[2]];
    const t = Math.max(0, Math.min(1, (p * d[0] + q * d[1] + r * d[2]) / len));
    return Math.hypot(p - d[0] * t, q - d[1] * t, r - d[2] * t) - (r1 + (r2 - r1) * t);
  };
};
const egg = (c: V, r: V): Shape => {
  const least = Math.min(...r);
  return (x, y, z) => (Math.hypot((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]) - 1) * least;
};
/** A rounded box; `half` holds half its width, height and depth. */
const block = (c: V, half: V, r: number): Shape => (x, y, z) => {
  const [a, b, d] = [Math.abs(x - c[0]) - half[0] + r, Math.abs(y - c[1]) - half[1] + r, Math.abs(z - c[2]) - half[2] + r];
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(d, 0)) + Math.min(Math.max(a, b, d), 0) - r;
};
/** A rounded box between two heights whose width and depth change on the way up. */
const taper = (y0: number, y1: number, wide: [number, number], deep: [number, number], r: number): Shape => (x, y, z) => {
  const t = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
  const [w, d] = [wide[0] + (wide[1] - wide[0]) * t, deep[0] + (deep[1] - deep[0]) * t];
  return block([0, (y0 + y1) / 2, 0], [w, (y1 - y0) / 2, d], r)(x, y, z) * 0.9;
};
/** Join shapes, blending over a distance of k. */
const melt = (k: number, ...shapes: Shape[]): Shape => (x, y, z) => {
  let d = Infinity;
  for (const s of shapes) {
    const e = s(x, y, z);
    const h = d === Infinity ? 0 : Math.max(k - Math.abs(d - e), 0) / k;
    d = Math.min(d, e) - h * h * k * 0.25;
  }
  return d;
};
const both = (...shapes: Shape[]): Shape => (x, y, z) => {
  let d = Infinity;
  for (const s of shapes) d = Math.min(d, s(x, y, z));
  return d;
};
const cut = (a: Shape, b: Shape): Shape => (x, y, z) => Math.max(a(x, y, z), -b(x, y, z));

/** A person in a long coat, about 7.5 heads tall. The feet stand on y = 0 and the face looks towards +z. */
const person = (): Shape => {
  const legs = melt(
    0.1,
    limb([-0.17, 1.62, 0], [-0.2, 0.92, 0.03], 0.2, 0.135),
    limb([-0.2, 0.92, 0.03], [-0.21, 0.16, -0.03], 0.135, 0.085),
    limb([-0.21, 0.09, -0.04], [-0.25, 0.06, 0.22], 0.085, 0.07),
    limb([0.17, 1.62, 0], [0.24, 0.93, 0.1], 0.2, 0.135),
    limb([0.24, 0.93, 0.1], [0.29, 0.16, 0.02], 0.135, 0.085),
    limb([0.29, 0.09, 0.02], [0.37, 0.06, 0.26], 0.085, 0.07),
  );
  const torso = melt(0.22, egg([0, 2.08, 0], [0.29, 0.36, 0.2]), egg([0, 2.47, 0.01], [0.4, 0.34, 0.235]), limb([-0.36, 2.68, 0], [0.36, 2.68, 0], 0.13), limb([0, 2.72, 0], [0, 3.02, 0.03], 0.11, 0.1));
  // The coat: an oval that narrows at the waist, widens to the hem and hangs in soft folds.
  const cloth: Shape = (x, y, z) => {
    const t = Math.max(0, Math.min(1, (2.62 - y) / 1.95));
    const waist = Math.exp(-((y - 2.02) ** 2) * 9) * 0.05;
    const fold = 1 + 0.035 * t * Math.sin(Math.atan2(z, x) * 7 + 1);
    const [wide, deep] = [0.4 + 0.1 * t * t - waist, 0.235 + 0.11 * t - waist * 0.6];
    return Math.max((Math.hypot(x / (wide * fold), (z + 0.02) / (deep * fold)) - 1) * deep, 0.66 + 0.05 * x - y, y - 2.66);
  };
  const coat = cut(cloth, block([0.05, 0.9, 0.36], [0.035, 0.86, 0.3], 0.03));
  const arm = (s: number) =>
    melt(0.08, limb([0.44 * s, 2.6, 0], [0.565 * s, 2.08, -0.03], 0.15, 0.118), limb([0.565 * s, 2.08, -0.03], [0.55 * s, 1.64, 0.085], 0.118, 0.1), egg([0.54 * s, 1.48, 0.12], [0.055, 0.12, 0.075]));
  const collar = melt(0.05, limb([-0.13, 2.83, -0.06], [-0.1, 2.62, 0.2], 0.075, 0.045), limb([0.13, 2.83, -0.06], [0.1, 2.62, 0.2], 0.075, 0.045), limb([-0.13, 2.84, -0.07], [0.13, 2.84, -0.07], 0.08));
  const head = melt(0.09, egg([0, 3.28, 0], [0.185, 0.235, 0.215]), egg([0, 3.15, 0.06], [0.135, 0.15, 0.15]), egg([0, 3.21, 0.215], [0.03, 0.055, 0.04]));
  const hair = melt(0.05, egg([0, 3.35, -0.035], [0.2, 0.2, 0.215]), egg([0.05, 3.47, 0.07], [0.14, 0.07, 0.12]));
  return melt(0.05, legs, melt(0.1, torso, coat), arm(-1), arm(1), collar, head, hair);
};

/** An AI agent of the same height: hard parts with gaps at the joints, and a helmet with a slot for the visor. */
const agent = (): Shape => {
  const leg = (s: number) =>
    both(limb([0.19 * s, 1.55, 0], [0.22 * s, 1, 0.03], 0.19, 0.15), limb([0.225 * s, 0.98, 0.03], [0.225 * s, 0.86, 0.03], 0.115), limb([0.225 * s, 0.76, 0.03], [0.235 * s, 0.26, 0], 0.155, 0.12), block([0.24 * s, 0.085, 0.06], [0.135, 0.085, 0.25], 0.07));
  const arm = (s: number) =>
    both(limb([0.5 * s, 2.6, 0], [0.6 * s, 2.14, 0], 0.165, 0.115), limb([0.605 * s, 2.1, 0], [0.61 * s, 1.96, 0.02], 0.085), limb([0.61 * s, 1.87, 0.03], [0.59 * s, 1.58, 0.11], 0.125, 0.098), egg([0.585 * s, 1.43, 0.14], [0.06, 0.12, 0.085]));
  const helmet = cut(melt(0.08, block([0, 3.27, 0], [0.245, 0.27, 0.26], 0.215), block([0, 3.12, 0.05], [0.17, 0.13, 0.19], 0.12)), block([0, VISOR, 0.3], [0.215, 0.085, 0.1], 0.06));
  const trunk = both(taper(2.02, 2.84, [0.27, 0.47], [0.2, 0.25], 0.17), taper(1.52, 1.86, [0.25, 0.34], [0.19, 0.215], 0.13), limb([0, 1.8, 0], [0, 2.1, 0], 0.2), limb([0, 2.8, 0], [0, 3.05, 0], 0.115));
  return both(leg(1), leg(-1), arm(1), arm(-1), trunk, helmet);
};
const VISOR = 3.29;

export interface Solid {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
}

const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]] as const;
const CORNERS: V[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];

/** Turn a shape into triangles (marching cubes with cells of `size`). Lighting comes from the shape itself, so it stays smooth. */
export function carve(shape: Shape, size = 0.03): Solid {
  const low: V = [-0.8, -0.04, -0.48];
  const [nx, ny, nz] = [Math.ceil(1.6 / size) + 1, Math.ceil(3.64 / size) + 1, Math.ceil(0.98 / size) + 1];
  // Most of the space is far from the surface. Ask once per block of 4 x 4 x 4 and skip it when the surface cannot be inside.
  const grid = new Float32Array(nx * ny * nz).fill(1);
  const B = 4;
  const reach = B * size * 1.35;
  for (let k0 = 0; k0 < nz; k0 += B)
    for (let j0 = 0; j0 < ny; j0 += B)
      for (let i0 = 0; i0 < nx; i0 += B) {
        const middle = shape(low[0] + (i0 + 1.5) * size, low[1] + (j0 + 1.5) * size, low[2] + (k0 + 1.5) * size);
        const far = Math.abs(middle) > reach;
        for (let k = k0; k < Math.min(k0 + B, nz); k++)
          for (let j = j0; j < Math.min(j0 + B, ny); j++)
            for (let i = i0; i < Math.min(i0 + B, nx); i++) grid[i + nx * (j + ny * k)] = far ? middle : shape(low[0] + i * size, low[1] + j * size, low[2] + k * size);
      }
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  /** Neighbouring cells share their corners: each point on an edge of the grid is made once. */
  const made = new Map<number, number>();
  const value = new Float32Array(8);
  const point = (cell: V, edge: number) => {
    const [a, b] = EDGES[edge]!;
    const at = (c: number) => cell[0] + CORNERS[c]![0] + nx * (cell[1] + CORNERS[c]![1] + ny * (cell[2] + CORNERS[c]![2]));
    const id = Math.min(at(a), at(b)) * 3 + (CORNERS[a]![0] !== CORNERS[b]![0] ? 0 : CORNERS[a]![1] !== CORNERS[b]![1] ? 1 : 2);
    const known = made.get(id);
    if (known !== undefined) return void index.push(known);
    made.set(id, position.length / 3);
    index.push(position.length / 3);
    const t = value[a]! / (value[a]! - value[b]!);
    const p = cell.map((c, m) => low[m]! + (c + CORNERS[a]![m]! + (CORNERS[b]![m]! - CORNERS[a]![m]!) * t) * size) as V;
    const e = 0.012;
    const [x, y, z] = p;
    const g = [shape(x + e, y, z) - shape(x - e, y, z), shape(x, y + e, z) - shape(x, y - e, z), shape(x, y, z + e) - shape(x, y, z - e)];
    const len = Math.hypot(...g) || 1;
    position.push(...p);
    normal.push(g[0]! / len, g[1]! / len, g[2]! / len);
  };
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          const [a, b, d] = CORNERS[c]!;
          value[c] = grid[i + a + nx * (j + b + ny * (k + d))]!;
          if (value[c]! < 0) inside |= 1 << c;
        }
        if (!edgeTable[inside]) continue;
        for (let t = inside * 16; triTable[t] !== -1; t += 3) for (const m of [0, 2, 1]) point([i, j, k], triTable[t + m]!);
      }
  return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint32Array(index) };
}
export const shapes = { human: person, agent };
