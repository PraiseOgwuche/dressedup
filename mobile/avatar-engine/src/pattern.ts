import * as THREE from 'three';

import { ResolvedBody, getPiece } from './body';
import { ClothPattern, LegStyle } from './spec';

export type P3 = [number, number, number];
export const enum Region {
  Torso = 0,
  Arm = 1,
  Leg = 2,
}

/** One garment point: where it sits on the body and where the pattern puts it. */
export type Vtx = {
  /** Body surface point underneath and its outward normal. */
  s: P3;
  n: P3;
  /** Garment rest position. */
  p: P3;
  bones: Map<number, number>;
  arm: number;
  /** Arm coordinate 0..2 and leg coordinate 0..2. */
  a: number;
  l: number;
  side: number;
  /** Bit flags of the cuts this point lies on. */
  edge: number;
  /** How far down a hanging panel (0 = attached, 1 = hem). */
  hang: number;
  /** Index in the dressform, or -1 for points created by a cut. */
  id: number;
  /** Thickness of the layers already worn at this point. */
  under: number;
  trim: Trim;
  /** 0..1 across a trim piece, used for rib texture direction. */
  across: number;
};

export const enum Trim {
  None = 0,
  Rib = 1,
  Collar = 2,
  Hood = 3,
}

export const EDGE = { neck: 1, hem: 2, sleeve: 4, front: 8, waist: 16, leg: 32 };

export type Mesh = { v: Vtx[]; tris: number[] };

const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
const mix3 = (a: P3, b: P3, t: number): P3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export type Landmarks = {
  shoulderY: number;
  armpitY: number;
  waistY: number;
  hipY: number;
  crotchY: number;
  kneeY: number;
  ankleY: number;
  pitY: number;
  neckZ: number;
  shoulderX: number;
};

/** The body's fitted surface, subdivided once and annotated with limb coordinates. */
export class Dressform {
  readonly mesh: Mesh;
  readonly marks: Landmarks;
  private readonly arms: { sh: THREE.Vector3; u: THREE.Vector3; l1: number; el: THREE.Vector3; f: THREE.Vector3; l2: number }[];
  private readonly legs: { hip: THREE.Vector3; knee: THREE.Vector3; ankle: THREE.Vector3 }[];

  constructor(readonly body: ResolvedBody) {
    this.arms = ['L', 'R'].map((S) => {
      const sh = body.head(`upperarm01.${S}`);
      const el = body.head(`lowerarm01.${S}`);
      const wr = body.head(`wrist.${S}`);
      return { sh, u: el.clone().sub(sh).normalize(), l1: el.distanceTo(sh), el, f: wr.clone().sub(el).normalize(), l2: wr.distanceTo(el) };
    });
    this.legs = ['L', 'R'].map((S) => ({
      hip: body.head(`upperleg01.${S}`),
      knee: body.head(`lowerleg01.${S}`),
      ankle: body.head(`foot.${S}`),
    }));
    this.mesh = this.subdivide();
    this.annotate(this.mesh.v);
    this.marks = this.measure();
  }

  /** Catmull-Clark on the quad mesh; skin weights go through the same stencils. */
  private subdivide(): Mesh {
    const piece = getPiece('tights');
    const pos = this.body.positions('tights');
    const quads: number[][] = [];
    for (let i = 0; i < piece.index.length; i += 6) {
      quads.push([piece.index[i], piece.index[i + 1], piece.index[i + 2], piece.index[i + 5]]);
    }
    type S = Map<number, number>;
    const n = piece.count;
    const key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
    const edges = new Map<number, { a: number; b: number; faces: number[]; id: number }>();
    quads.forEach((q, f) => {
      for (let k = 0; k < 4; k++) {
        const a = q[k];
        const b = q[(k + 1) % 4];
        const e = edges.get(key(a, b));
        if (e) e.faces.push(f);
        else edges.set(key(a, b), { a, b, faces: [f], id: 0 });
      }
    });
    const stencils: S[] = Array.from({ length: n }, () => new Map());
    const add = (s: S, i: number, w: number) => s.set(i, (s.get(i) ?? 0) + w);
    const vFaces: number[][] = Array.from({ length: n }, () => []);
    const vEdges: { other: number; border: boolean }[][] = Array.from({ length: n }, () => []);
    quads.forEach((q, f) => q.forEach((v) => vFaces[v].push(f)));
    for (const e of edges.values()) {
      const border = e.faces.length < 2;
      vEdges[e.a].push({ other: e.b, border });
      vEdges[e.b].push({ other: e.a, border });
    }
    for (let v = 0; v < n; v++) {
      const s = stencils[v];
      const borders = vEdges[v].filter((e) => e.border);
      if (borders.length >= 2) {
        add(s, v, 0.75);
        for (const b of borders.slice(0, 2)) add(s, b.other, 0.125);
        continue;
      }
      const k = vFaces[v].length;
      if (!k) {
        add(s, v, 1);
        continue;
      }
      add(s, v, (k - 2) / k);
      for (const e of vEdges[v]) add(s, e.other, 1 / (k * k));
      for (const f of vFaces[v]) for (const c of quads[f]) add(s, c, 1 / (4 * k * k));
    }
    const faceId = quads.map((q) => {
      const s: S = new Map();
      for (const c of q) add(s, c, 0.25);
      return stencils.push(s) - 1;
    });
    for (const e of edges.values()) {
      const s: S = new Map();
      if (e.faces.length === 2) {
        add(s, e.a, 0.25);
        add(s, e.b, 0.25);
        for (const f of e.faces) for (const c of quads[f]) add(s, c, 0.0625);
        add(s, e.a, 0.0);
        const sum = [...s.values()].reduce((x, y) => x + y, 0);
        if (Math.abs(sum - 1) > 1e-6) for (const [k, w] of s) s.set(k, w / sum);
      } else {
        add(s, e.a, 0.5);
        add(s, e.b, 0.5);
      }
      e.id = stencils.push(s) - 1;
    }
    const v: Vtx[] = stencils.map((s) => {
      const p: P3 = [0, 0, 0];
      const bones = new Map<number, number>();
      for (const [i, w] of s) {
        for (let a = 0; a < 3; a++) p[a] += pos[i * 3 + a] * w;
        for (let k = 0; k < 4; k++) {
          const bw = piece.skinWeight[i * 4 + k];
          if (bw) add(bones, piece.skinIndex[i * 4 + k], (bw / 255) * w);
        }
      }
      return { s: p, n: [0, 0, 0], p: [...p] as P3, bones, arm: 0, a: 0, l: 0, side: 1, edge: 0, hang: 0, id: -1, under: 0, trim: Trim.None, across: 0 };
    });
    const tris: number[] = [];
    quads.forEach((q, f) => {
      for (let k = 0; k < 4; k++) {
        const c = q[k];
        const e1 = edges.get(key(c, q[(k + 1) % 4]))!.id;
        const e0 = edges.get(key(q[(k + 3) % 4], c))!.id;
        const m = faceId[f];
        // Alternate the diagonal so cloth has no preferred shear direction.
        if ((f + k) % 2) tris.push(c, e1, m, c, m, e0);
        else tris.push(c, e1, e0, e1, m, e0);
      }
    });
    v.forEach((q, i) => (q.id = i));
    const mesh = { v, tris };
    normals(mesh, 's', 'n');
    return mesh;
  }

  private annotate(verts: Vtx[]): void {
    const { body } = this;
    const armBones = [new Set<number>(), new Set<number>()];
    body.bones.forEach((b, i) => {
      if (/^(upperarm|lowerarm|wrist|finger)/.test(b.name)) armBones[b.name.endsWith('L') ? 0 : 1].add(i);
    });
    for (const v of verts) {
      const k = v.s[0] >= 0 ? 0 : 1;
      v.side = k === 0 ? 1 : -1;
      let arm = 0;
      for (const [b, w] of v.bones) if (armBones[k].has(b)) arm += w;
      v.arm = arm;
      const p = new THREE.Vector3(...v.s);
      const A = this.arms[k];
      const a1 = p.clone().sub(A.sh).dot(A.u) / A.l1;
      const a2 = 1 + p.clone().sub(A.el).dot(A.f) / A.l2;
      const t = smooth(a1 + a2, 1.7, 2.3);
      v.a = lerp(a1, a2, t);
      const L = this.legs[k];
      v.l = p.y > L.knee.y ? (L.hip.y - p.y) / (L.hip.y - L.knee.y) : 1 + (L.knee.y - p.y) / (L.knee.y - L.ankle.y);
    }
  }

  private measure(): Landmarks {
    const { body } = this;
    const v = this.mesh.v;
    const sh = body.head('upperarm01.L');
    let crotchY = Infinity;
    for (const q of v) if (Math.abs(q.s[0]) < 0.006) crotchY = Math.min(crotchY, q.s[1]);
    const widthAt = (y: number) => {
      let w = 0;
      for (const q of v) if (q.arm < 0.3 && Math.abs(q.s[1] - y) < 0.012) w = Math.max(w, Math.abs(q.s[0]));
      return w;
    };
    const hipY0 = body.head('upperleg01.L').y;
    let waistY = 0;
    let best = Infinity;
    for (let y = hipY0 + 0.09; y < sh.y - 0.2; y += 0.01) {
      const w = widthAt(y);
      if (w && w < best) {
        best = w;
        waistY = y;
      }
    }
    let armpitY = -Infinity;
    for (const q of v) if (q.arm > 0.35 && q.arm < 0.65 && q.n[1] < -0.5) armpitY = Math.max(armpitY, q.s[1]);
    if (!Number.isFinite(armpitY)) armpitY = sh.y - 0.09;
    return {
      shoulderY: sh.y,
      armpitY,
      waistY,
      hipY: hipY0 - 0.01,
      crotchY,
      kneeY: body.head('lowerleg01.L').y,
      ankleY: body.head('foot.L').y,
      pitY: body.head('clavicle.L').y,
      neckZ: body.head('neck01').z,
      shoulderX: sh.x,
    };
  }

  armAxis(v: Vtx): THREE.Vector3 {
    const A = this.arms[v.side > 0 ? 0 : 1];
    return v.a < 1 ? A.sh.clone().addScaledVector(A.u, v.a * A.l1) : A.el.clone().addScaledVector(A.f, (v.a - 1) * A.l2);
  }

  legAxis(side: number, y: number): THREE.Vector3 {
    const L = this.legs[side > 0 ? 0 : 1];
    if (y > L.knee.y) return L.hip.clone().lerp(L.knee, (L.hip.y - y) / (L.hip.y - L.knee.y));
    return L.knee.clone().lerp(L.ankle, (L.knee.y - y) / (L.knee.y - L.ankle.y));
  }

  /** Converts the "0 waist, 1 hip, 2 knee, 3 ankle" hem scale to a height. */
  hemY(h: number): number {
    const m = this.marks;
    if (h < 0) return lerp(m.waistY, m.armpitY, -h);
    if (h < 1) return lerp(m.waistY, m.hipY, h);
    if (h < 2) return lerp(m.hipY, m.kneeY, h - 1);
    return lerp(m.kneeY, m.ankleY, h - 2);
  }
}

export function normals(mesh: Mesh, from: 's' | 'p', to: 'n'): void {
  for (const v of mesh.v) v[to] = [0, 0, 0];
  const { v, tris } = mesh;
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [v[tris[i]], v[tris[i + 1]], v[tris[i + 2]]];
    const [A, B, C] = [a[from], b[from], c[from]];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    for (const q of [a, b, c]) {
      q[to][0] += x;
      q[to][1] += y;
      q[to][2] += z;
    }
  }
  for (const q of v) {
    const n = q[to];
    const l = Math.hypot(...n) || 1;
    n[0] /= l;
    n[1] /= l;
    n[2] /= l;
  }
}

function blendVtx(a: Vtx, b: Vtx, t: number): Vtx {
  const bones = new Map<number, number>();
  for (const [k, w] of a.bones) bones.set(k, w * (1 - t));
  for (const [k, w] of b.bones) bones.set(k, (bones.get(k) ?? 0) + w * t);
  const n = mix3(a.n, b.n, t);
  const l = Math.hypot(...n) || 1;
  return {
    s: mix3(a.s, b.s, t),
    n: [n[0] / l, n[1] / l, n[2] / l],
    p: mix3(a.p, b.p, t),
    bones,
    arm: lerp(a.arm, b.arm, t),
    a: lerp(a.a, b.a, t),
    l: lerp(a.l, b.l, t),
    side: a.side,
    edge: a.edge & b.edge,
    hang: lerp(a.hang, b.hang, t),
    id: -1,
    under: lerp(a.under, b.under, t),
    trim: a.trim,
    across: lerp(a.across, b.across, t),
  };
}

export const cloneMesh = (m: Mesh): Mesh => ({
  v: m.v.map((q) => ({ ...q, s: [...q.s] as P3, n: [...q.n] as P3, p: [...q.p] as P3, bones: new Map(q.bones) })),
  tris: m.tris.slice(),
});

/** Keeps the part of the mesh where `field` is positive, with a clean cut edge. */
export function clip(mesh: Mesh, field: (v: Vtx) => number, edge: number): Mesh {
  const { v } = mesh;
  const f = v.map(field);
  // Slide near-miss points onto the cut line rather than leaving sliver triangles.
  const snap = new Map<number, { t: number; to: number }>();
  const consider = (i: number, j: number) => {
    if (f[i] > 0 === f[j] > 0) return;
    const t = f[i] / (f[i] - f[j]);
    if (t < 0.28 && t < (snap.get(i)?.t ?? 1)) snap.set(i, { t, to: j });
    if (1 - t < 0.28 && 1 - t < (snap.get(j)?.t ?? 1)) snap.set(j, { t: 1 - t, to: i });
  };
  for (let i = 0; i < mesh.tris.length; i += 3) {
    const [a, b, c] = [mesh.tris[i], mesh.tris[i + 1], mesh.tris[i + 2]];
    consider(a, b);
    consider(b, c);
    consider(c, a);
  }
  const verts = v.slice();
  for (const [i, { t, to }] of snap) {
    const keep = v[i].edge;
    verts[i] = blendVtx(v[i], v[to], t);
    verts[i].side = v[i].side;
    verts[i].edge = keep | edge;
    f[i] = 0;
  }
  const cuts = new Map<number, number>();
  const cut = (i: number, j: number) => {
    const key = i < j ? i * 1e6 + j : j * 1e6 + i;
    let id = cuts.get(key);
    if (id === undefined) {
      const q = blendVtx(verts[i], verts[j], f[i] / (f[i] - f[j]));
      q.edge |= edge;
      id = verts.push(q) - 1;
      f.push(0);
      cuts.set(key, id);
    }
    return id;
  };
  const tris: number[] = [];
  for (let i = 0; i < mesh.tris.length; i += 3) {
    const t = [mesh.tris[i], mesh.tris[i + 1], mesh.tris[i + 2]];
    if (t.every((k) => f[k] >= 0)) {
      if (t.some((k) => f[k] > 0)) tris.push(...t);
      continue;
    }
    if (t.every((k) => f[k] <= 0)) continue;
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = t[k];
      const b = t[(k + 1) % 3];
      if (f[a] >= 0) poly.push(a);
      if ((f[a] > 0 && f[b] < 0) || (f[a] < 0 && f[b] > 0)) poly.push(cut(a, b));
    }
    for (let k = 1; k + 1 < poly.length; k++) tris.push(poly[0], poly[k], poly[k + 1]);
  }
  return compact({ v: verts, tris });
}

export function compact(mesh: Mesh): Mesh {
  const map = new Map<number, number>();
  const v: Vtx[] = [];
  const tris = mesh.tris.map((i) => {
    let k = map.get(i);
    if (k === undefined) {
      k = v.push(mesh.v[i]) - 1;
      map.set(i, k);
    }
    return k;
  });
  return { v, tris };
}

/** Ordered open boundary chains whose points all carry the given edge flag. */
export function boundary(mesh: Mesh, edge: number): number[][] {
  const next = new Map<number, number>();
  const seen = new Set<string>();
  for (let i = 0; i < mesh.tris.length; i += 3) for (let k = 0; k < 3; k++) seen.add(`${mesh.tris[i + k]},${mesh.tris[i + ((k + 1) % 3)]}`);
  for (const e of seen) {
    const [a, b] = e.split(',').map(Number);
    if (seen.has(`${b},${a}`)) continue;
    if (mesh.v[a].edge & edge && mesh.v[b].edge & edge) next.set(a, b);
  }
  const starts = [...next.keys()];
  const ends = new Set(next.values());
  const done = new Set<number>();
  const chains: number[][] = [];
  const walk = (s: number) => {
    const chain = [s];
    done.add(s);
    let c = next.get(s);
    while (c !== undefined && !done.has(c)) {
      chain.push(c);
      done.add(c);
      c = next.get(c);
    }
    if (c === s) chain.push(s);
    if (chain.length > 3) chains.push(chain);
  };
  for (const s of starts) if (!ends.has(s) && !done.has(s)) walk(s);
  for (const s of starts) if (!done.has(s)) walk(s);
  return chains.sort((a, b) => b.length - a.length);
}

// ------------------------------------------------------------- the pattern

const NECK: Record<string, [w: number, front: number, back: number, p: number]> = {
  crew: [0.078, 0.052, 0.012, 2.1],
  v: [0.078, 0.165, 0.014, 1.15],
  scoop: [0.092, 0.118, 0.05, 2.2],
  square: [0.108, 0.115, 0.05, 6],
  boat: [0.125, 0.038, 0.022, 2.4],
  halter: [0.07, 0.07, 0.3, 2],
  strappy: [0.112, 0.14, 0.2, 2.6],
};

/** Leg radii in metres at the knee and hem, and how much of the thigh they widen. */
const LEG: Record<LegStyle, [knee: number, hem: number, thigh: number]> = {
  skinny: [0, 0, 0],
  slim: [0.066, 0.062, 0.2],
  straight: [0.083, 0.086, 0.6],
  wide: [0.112, 0.135, 1],
  flare: [0.066, 0.13, 0.25],
  jogger: [0.082, 0.07, 0.7],
};

/**
 * Cuts one garment. `worn` holds, per dressform point, how far out the layers
 * already on the body reach; the new piece goes over them and adds itself.
 */
export function buildPattern(form: Dressform, pat: ClothPattern, worn: Float32Array): Mesh {
  const M = form.marks;
  const hasLegs = pat.kind === 'bottom' || pat.kind === 'jumpsuit';
  const hasTop = pat.kind !== 'bottom' && pat.kind !== 'skirt';
  const scale = form.body.height / 1.66;
  const ease = 0.0045 + pat.fabric.thick + pat.loose * (pat.layer === 2 ? 0.013 : 0.01);
  let mesh = cloneMesh(form.mesh);
  for (const v of mesh.v) v.under = worn[v.id];
  inflate(form, mesh, pat, ease);

  // Everything above/below the garment's own span goes first.
  const waistTop = M.waistY - (pat.kind === 'skirt' ? 0.0 : 0.028) * scale;
  const splitY = M.hipY - 0.012;
  if (!hasTop) mesh = clip(mesh, (v) => waistTop - v.s[1] - v.arm * 2, EDGE.waist);
  if (hasTop) {
    const hemY = form.hemY(pat.hem);
    if (!hasLegs) mesh = clip(mesh, (v) => v.s[1] - Math.max(hemY, splitY) + v.arm * 2, EDGE.hem);
    mesh = clip(mesh, neckField(form, pat), EDGE.neck);
    if (pat.sleeve > 0.1) {
      mesh = clip(mesh, (v) => (pat.sleeve - v.a) * 0.27 + (1 - Math.min(1, v.arm * 1.35)) * 0.4, EDGE.sleeve);
    } else {
      const inset = pat.neckline === 'strappy' ? -0.05 : pat.layer === 2 ? -0.004 : -0.024;
      mesh = clip(mesh, (v) => {
        const dx = Math.abs(v.s[0]) - M.shoulderX - inset * scale;
        const dy = v.s[1] - M.shoulderY;
        const under = Math.max(0, M.armpitY - 0.012 - v.s[1]) * (1 - smooth(v.arm, 0.15, 0.5));
        return -(dx * 0.93 - dy * 0.12) + under * 4 - smooth(v.arm, 0.4, 0.9) * 0.1;
      }, EDGE.sleeve);
    }
    if (pat.front === 'open') {
      const gap = pat.collar === 'lapel' ? 0.034 : 0.03;
      mesh = clip(mesh, (v) => {
        if (v.s[2] < form.marks.neckZ + 0.02 && v.s[1] > M.crotchY) return 0.2;
        const drop = smooth(M.shoulderY - v.s[1], -0.02, 0.34);
        return Math.abs(v.s[0]) - lerp(gap * 1.4, gap + 0.012, drop);
      }, EDGE.front);
    }
  }
  if (pat.kind === 'skirt') mesh = clip(mesh, (v) => v.s[1] - splitY, EDGE.hem);
  if (hasLegs) mesh = clip(mesh, (v) => (pat.legHem - v.l) * 0.4 + (v.s[1] > M.crotchY && pat.legHem > 0.3 ? 0.1 : 0) + v.arm, EDGE.leg);

  const kept = new Set(mesh.v.map((v) => v.id));
  relax(mesh, pat.loose < 0.08 ? 1 : Math.round(4 + pat.loose * 8), ease * 0.75);
  for (const v of mesh.v) {
    if (v.id < 0) continue;
    const off = (v.p[0] - v.s[0]) * v.n[0] + (v.p[1] - v.s[1]) * v.n[1] + (v.p[2] - v.s[2]) * v.n[2];
    worn[v.id] = Math.max(worn[v.id], Math.min(0.045, off) + pat.fabric.thick * 0.5);
  }
  spread(form.mesh, worn, kept);
  if (pat.fabric.name === 'puffer') {
    // Quilted baffles run round the body and round each sleeve.
    for (const v of mesh.v) {
      const along = v.arm > 0.5 ? v.a * 0.27 : v.s[1];
      const puff = Math.sqrt(Math.abs(Math.sin((along / 0.085) * Math.PI))) * 0.017 - 0.006;
      for (let a = 0; a < 3; a++) v.p[a] += v.n[a] * puff;
    }
  }
  if (!hasLegs && form.hemY(pat.hem) < splitY - 0.01) {
    mesh = extendDown(form, mesh, pat, splitY, form.hemY(pat.hem));
    // A coat stays closer to the hips, or trousers would show through it.
    bridgeHip(mesh, splitY, pat.layer === 2 ? 10 : 44, ease * 0.75);
  }
  mesh = compact(mesh);
  addTrims(form, mesh, pat);
  return mesh;
}

/** Softens the step where an under-layer ends, so the piece above does not kink. */
function spread(mesh: Mesh, worn: Float32Array, kept: Set<number>): void {
  for (let it = 0; it < 4; it++) {
    const sum = new Float32Array(worn.length);
    const n = new Float32Array(worn.length);
    for (let i = 0; i < mesh.tris.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const a = mesh.tris[i + k];
        const b = mesh.tris[i + ((k + 1) % 3)];
        sum[a] += worn[b];
        sum[b] += worn[a];
        n[a]++;
        n[b]++;
      }
    }
    for (let i = 0; i < worn.length; i++) if (!kept.has(i) && n[i]) worn[i] = Math.max(worn[i], (sum[i] / n[i]) * 0.86);
  }
}

function neckField(form: Dressform, pat: ClothPattern): (v: Vtx) => number {
  const M = form.marks;
  const k = form.body.height / 1.66;
  if (pat.neckline === 'strapless') {
    const y = M.armpitY - 0.004;
    return (v) => y + Math.min(0.012, Math.abs(v.s[0]) * 0.12) - v.s[1];
  }
  if (pat.neckline === 'turtle') {
    const y = form.body.head('neck01').y + 0.05 * k;
    return (v) => y + (M.neckZ - v.s[2]) * 0.35 - v.s[1];
  }
  let [w, front, back, p] = NECK[pat.neckline] ?? NECK.crew;
  if (pat.collar !== 'none') [w, front, back, p] = pat.collar === 'lapel' ? [0.078, 0.2, 0.008, 1.1] : pat.collar === 'hood' ? [0.082, 0.06, 0.012, 2] : pat.photoCollar ? [0.07, 0.092, 0.004, 1.25] : [0.069, 0.044, 0.004, 2];
  if (pat.layer === 2) w += 0.006;
  w *= k;
  // Height of the shoulder ridge where the opening meets it.
  let top = -Infinity;
  for (const v of form.mesh.v) if (v.arm < 0.2 && Math.abs(Math.abs(v.s[0]) - w) < 0.012) top = Math.max(top, v.s[1]);
  return (v) => {
    const isFront = v.s[2] > M.neckZ - 0.004;
    const d = (isFront ? front : back) * k;
    const x = Math.abs(v.s[0]) / w;
    const y = Math.max(0, top - v.s[1]) / d;
    return ((x ** p + y ** p) ** (1 / p) - 1) * Math.min(w, d) - (v.s[1] > top + 0.012 && x < 1.35 ? (v.s[1] - top - 0.012) * 3 : 0);
  };
}

/** Pushes the second-skin surface out to the garment's own shape. */
function inflate(form: Dressform, mesh: Mesh, pat: ClothPattern, ease: number): void {
  const M = form.marks;
  const ROWS = 72;
  const COLS = 48;
  const lo = M.crotchY - 0.03;
  const hi = M.armpitY + 0.015;
  const row = (y: number) => ((y - lo) / (hi - lo)) * (ROWS - 1);
  // Torso centre line, front to back.
  const zf = new Float32Array(ROWS).fill(-1);
  const zb = new Float32Array(ROWS).fill(1);
  for (const v of mesh.v) {
    const r = Math.round(row(v.s[1]));
    if (r < 0 || r >= ROWS || v.arm > 0.4) continue;
    zf[r] = Math.max(zf[r], v.s[2]);
    zb[r] = Math.min(zb[r], v.s[2]);
  }
  const zc = new Float32Array(ROWS);
  for (let r = 0; r < ROWS; r++) zc[r] = zf[r] > zb[r] ? (zf[r] + zb[r]) / 2 : r ? zc[r - 1] : 0;
  const axisZ = (y: number) => zc[Math.min(ROWS - 1, Math.max(0, Math.round(row(y))))];
  const R = new Float32Array(ROWS * COLS);
  const bin = (v: Vtx) => {
    const th = Math.atan2(v.s[0], v.s[2] - axisZ(v.s[1]));
    return ((th / (Math.PI * 2)) * COLS + COLS) % COLS;
  };
  for (const v of mesh.v) {
    const r = Math.round(row(v.s[1]));
    if (r < 0 || r >= ROWS || v.arm > 0.4) continue;
    const c = Math.round(bin(v)) % COLS;
    R[r * COLS + c] = Math.max(R[r * COLS + c], Math.hypot(v.s[0], v.s[2] - axisZ(v.s[1])));
  }
  // Fill empty bins, then let the cloth hang: it cannot follow the body back in.
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (R[r * COLS + c]) continue;
      for (let d = 1; d < COLS / 2; d++) {
        const m = Math.max(R[r * COLS + ((c + d) % COLS)], R[r * COLS + ((c - d + COLS) % COLS)]);
        if (m) {
          R[r * COLS + c] = m;
          break;
        }
      }
    }
  }
  const H = R.slice();
  const dy = (hi - lo) / (ROWS - 1);
  const taper = lerp(1.4, 0.02, smooth(pat.loose, 0, 0.5));
  for (let r = ROWS - 2; r >= 0; r--) for (let c = 0; c < COLS; c++) H[r * COLS + c] = Math.max(R[r * COLS + c], H[(r + 1) * COLS + c] - taper * dy);
  const blur = H.slice();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      let s = 0;
      let w = 0;
      for (let i = -3; i <= 3; i++) {
        for (let j = -2; j <= 2; j++) {
          const rr = r + i;
          if (rr < 0 || rr >= ROWS) continue;
          s += H[rr * COLS + ((c + j + COLS) % COLS)];
          w++;
        }
      }
      blur[r * COLS + c] = Math.max(R[r * COLS + c], s / w);
    }
  }
  const hang = (v: Vtx) => {
    const r = Math.min(ROWS - 1.001, Math.max(0, row(v.s[1])));
    const c = bin(v);
    const r0 = Math.floor(r);
    const c0 = Math.floor(c);
    const at = (i: number, j: number) => blur[Math.min(ROWS - 1, i) * COLS + (j % COLS)];
    return lerp(lerp(at(r0, c0), at(r0, c0 + 1), c - c0), lerp(at(r0 + 1, c0), at(r0 + 1, c0 + 1), c - c0), r - r0);
  };

  const hasLegs = pat.kind === 'bottom' || pat.kind === 'jumpsuit';
  const [knee, hem, thigh] = LEG[pat.leg];
  const roomy = pat.legHem < 1.1 && pat.leg !== 'skinny' ? 0.012 + pat.loose * 0.02 : 0;
  for (const v of mesh.v) {
    const e = Math.max(ease, v.under + 0.004 + ease * 0.45);
    const out: P3 = [v.s[0] + v.n[0] * e, v.s[1] + v.n[1] * e * 0.6, v.s[2] + v.n[2] * e];
    const torso = (1 - smooth(v.arm, 0.05, 0.5)) * smooth(hi - v.s[1], -0.01, 0.05);
    const inLeg = hasLegs ? smooth(M.crotchY + 0.05 - v.s[1], 0, 0.1) : 0;
    if (torso > 0 && inLeg < 1 && v.s[1] > lo) {
      const z = axisZ(v.s[1]);
      const own = Math.hypot(v.s[0], v.s[2] - z) || 1e-4;
      let target = hasLegs && pat.kind === 'bottom' ? own : Math.max(own, hang(v));
      if (pat.tucked) target = lerp(own, target, smooth(v.s[1] - M.waistY, 0.015, 0.12));
      const add = (target - own) * torso * (1 - inLeg);
      out[0] += (v.s[0] / own) * add;
      out[2] += ((v.s[2] - z) / own) * add;
    }
    if (inLeg > 0) {
      const ax = form.legAxis(v.side, v.s[1]);
      const dx = v.s[0] - ax.x;
      const dz = v.s[2] - ax.z;
      const own = Math.hypot(dx, dz) || 1e-4;
      const l = Math.max(0, v.l);
      const kneeR = Math.max(knee * (0.9 + pat.loose * 0.22), 0);
      const hemR = pat.leg === 'jogger' ? lerp(hem, 0.045, smooth(l, 1.78, 1.92)) : hem * (0.9 + pat.loose * 0.22);
      const want = l < 1 ? lerp(own + e + thigh * 0.014 * (0.5 + pat.loose), kneeR, smooth(l, 0.15, 1)) : lerp(kneeR, hemR, smooth(l, 1, 1.85));
      const r = Math.max(own + e + roomy * smooth(l, 0.1, 0.6), want);
      out[0] = lerp(out[0], ax.x + (dx / own) * r, inLeg);
      out[2] = lerp(out[2], ax.z + (dz / own) * r, inLeg);
    }
    if (v.arm > 0.05) {
      const ax = form.armAxis(v);
      const d = new THREE.Vector3(...v.s).sub(ax);
      const own = d.length() || 1e-4;
      const room = (pat.loose * 0.017 + (pat.sleeve < 1.1 ? pat.loose * 0.018 : 0)) * lerp(1, 0.55, smooth(v.a, 0.6, 1.9));
      const cuffed = pat.sleeve > 1.6 && (pat.ribbed || pat.collar === 'shirt') ? smooth(v.a, 1.72, 1.94) : 0;
      const w = smooth(v.arm, 0.2, 0.95);
      // Sleeves hang straight from the bicep rather than hugging the elbow.
      const straight = Math.max(0, lerp(0.05, 0.034, smooth(v.a, 0.3, 1.9)) * (0.85 + pat.loose * 0.3) - own) * smooth(pat.loose, 0.08, 0.4);
      const r = own + e + lerp(room + straight, 0.002, cuffed);
      const q = ax.addScaledVector(d, r / own);
      out[0] = lerp(out[0], q.x, w);
      out[1] = lerp(out[1], q.y, w);
      out[2] = lerp(out[2], q.z, w);
    }
    v.p = out;
  }
}

/** Laplacian smoothing that never lets the cloth sink closer than `gap` to the body. */
function relax(mesh: Mesh, iterations: number, gap: number): void {
  const nb: Set<number>[] = mesh.v.map(() => new Set());
  const { tris, v } = mesh;
  for (let i = 0; i < tris.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      nb[tris[i + k]].add(tris[i + ((k + 1) % 3)]);
      nb[tris[i + ((k + 1) % 3)]].add(tris[i + k]);
    }
  }
  for (let it = 0; it < iterations; it++) {
    const next = v.map((q, i) => {
      let around = [...nb[i]];
      // Cut edges only slide along themselves, so hems stay straight.
      if (q.edge) around = around.filter((j) => v[j].edge & q.edge);
      if (around.length < 2) return q.p;
      const c: P3 = [0, 0, 0];
      for (const j of around) for (let a = 0; a < 3; a++) c[a] += v[j].p[a] / around.length;
      const p = mix3(q.p, c, 0.5);
      const d = (p[0] - q.s[0]) * q.n[0] + (p[1] - q.s[1]) * q.n[1] + (p[2] - q.s[2]) * q.n[2];
      if (d < gap) for (let a = 0; a < 3; a++) p[a] += q.n[a] * (gap - d);
      return p;
    });
    next.forEach((p, i) => (v[i].p = p));
  }
}

/** The `k` closest points and their weights, nearest first. */
export function nearest(v: Vtx[], at: P3, k: number): [number, number][] {
  const best: [number, number][] = [];
  for (let i = 0; i < v.length; i++) {
    const p = v[i].p;
    const d = (p[0] - at[0]) ** 2 + (p[1] - at[1]) ** 2 + (p[2] - at[2]) ** 2;
    if (best.length === k && d >= best[k - 1][1]) continue;
    let j = best.length < k ? best.length : k - 1;
    while (j > 0 && best[j - 1][1] > d) {
      best[j] = best[j - 1];
      j--;
    }
    best[j] = [i, d];
  }
  const sum = best.reduce((s, b) => s + 1 / (b[1] + 1e-5), 0);
  return best.map(([i, d]) => [i, 1 / (d + 1e-5) / sum]);
}

/**
 * Cloth bridges the fold where leg meets hip instead of creasing into it, so
 * shape and skinning are evened out across the line where a skirt starts to hang.
 */
function bridgeHip(mesh: Mesh, splitY: number, passes: number, gap: number): void {
  const { v, tris } = mesh;
  const pull = v.map((q) =>
    q.arm > 0.3 || q.edge & EDGE.waist ? 0 : q.hang > 0 ? 1 - smooth(splitY - q.p[1], 0.02, 0.12) : 1 - smooth(q.s[1] - splitY, 0.03, 0.15),
  );
  const nb: Set<number>[] = v.map(() => new Set());
  for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = tris[i + k], b = tris[i + ((k + 1) % 3)];
    nb[a].add(b);
    nb[b].add(a);
  }
  for (let it = 0; it < passes; it++) {
    const next = v.map((q, i) => {
      if (pull[i] <= 0) return null;
      let around = [...nb[i]];
      if (q.edge) around = around.filter((j) => v[j].edge & q.edge);
      if (around.length < 2) return null;
      const t = 0.5 * pull[i];
      const c: P3 = [0, 0, 0];
      const n: P3 = [q.n[0] * (1 - t), q.n[1] * (1 - t), q.n[2] * (1 - t)];
      const bones = new Map<number, number>();
      for (const [b, w] of q.bones) bones.set(b, w * (1 - t));
      for (const j of around) {
        for (let a = 0; a < 3; a++) {
          c[a] += v[j].p[a] / around.length;
          n[a] += (v[j].n[a] * t) / around.length;
        }
        for (const [b, w] of v[j].bones) bones.set(b, (bones.get(b) ?? 0) + (w * t) / around.length);
      }
      const l = Math.hypot(...n) || 1;
      // Every other pass pushes back out, or smoothing would shrink the garment.
      const p = mix3(q.p, c, it % 2 ? -t * 1.04 : t);
      p[1] = q.p[1];
      const d = (p[0] - q.s[0]) * q.n[0] + (p[1] - q.s[1]) * q.n[1] + (p[2] - q.s[2]) * q.n[2];
      const clear = Math.max(gap, q.under > 0 ? q.under + 0.005 : 0);
      if (!q.hang && d < clear) for (let a = 0; a < 3; a++) p[a] += q.n[a] * (clear - d);
      return { p, n: [n[0] / l, n[1] / l, n[2] / l] as P3, bones };
    });
    next.forEach((r, i) => r && Object.assign(v[i], r));
  }
  v.forEach((q, i) => {
    if (q.hang > 0) q.s = [...q.p] as P3;
    else if (pull[i] > 0) {
      // The cloth rests on this evened-out shape, not on the fold in the skin.
      const d = Math.max(gap, q.under + 0.006);
      q.s = mix3(q.s, [q.p[0] - q.n[0] * d, q.p[1] - q.n[1] * d, q.p[2] - q.n[2] * d], pull[i]);
    }
  });
}

/** Grows skirts, dresses and coats down from the hip cut, ring by ring. */
function extendDown(form: Dressform, mesh: Mesh, pat: ClothPattern, fromY: number, toY: number): Mesh {
  const M = form.marks;
  const v = mesh.v.slice();
  const tris = mesh.tris.slice();
  const bi = form.body.boneIndex;
  const rows = Math.max(3, Math.round((fromY - toY) / 0.026));
  for (const chain of boundary({ v, tris }, EDGE.hem)) {
    const closed = chain[0] === chain[chain.length - 1];
    const ring = closed ? chain.slice(0, -1) : chain;
    let cx = 0;
    let cz = 0;
    if (closed || pat.front === 'open') {
      for (const i of ring) {
        cx += v[i].p[0] / ring.length;
        cz += v[i].p[2] / ring.length;
      }
      if (!closed) {
        cx = 0;
        cz = form.body.head('upperleg01.L').z - 0.005;
      }
    }
    let prev = ring;
    const start = ring.map((i) => v[i]);
    for (const q of start) q.edge &= ~EDGE.hem;
    const folds = pat.flare > 0.6 ? 14 : 9;
    for (let r = 1; r <= rows; r++) {
      const f = r / rows;
      const y = lerp(fromY, toY, f);
      const down = fromY - y;
      const row = start.map((q) => {
        const dx = q.p[0] - cx;
        const dz = q.p[2] - cz;
        const rad = Math.hypot(dx, dz) || 1e-4;
        const th = Math.atan2(dx, dz);
        // Flare as a cone; fuller skirts also get soft folds.
        const cone = down * (pat.flare * 0.62 + 0.015) - down * (pat.flare < 0.06 ? 0.045 : 0);
        const fold = Math.sin(th * folds) * pat.flare * 0.028 * smooth(f, 0, 0.6);
        const R = Math.max(rad + cone + fold, 0.06);
        // The cut follows the hip line exactly at the top and levels out below.
        const p: P3 = [cx + (dx / rad) * R, lerp(q.p[1], fromY, Math.min(1, f * 3)) - down, cz + (dz / rad) * R];
        const w = pat.flare < 0.06 ? 0.5 : 0.22 * (1 - pat.flare * 0.6);
        const legW = w * smooth(f, 0, 0.9);
        const left = smooth(p[0], -0.09, 0.09);
        const bones = new Map<number, number>();
        for (const [b, bw] of q.bones) bones.set(b, bw * (1 - f) * (1 - legW));
        const put = (b: number, bw: number) => bones.set(b, (bones.get(b) ?? 0) + bw);
        put(bi.root, f * (1 - legW));
        put(bi['upperleg01.L'], legW * left);
        put(bi['upperleg01.R'], legW * (1 - left));
        return v.push({
          s: [...p] as P3, n: [dx / rad, 0, dz / rad], p, bones, arm: 0, a: 0, l: (M.hipY - y) / (M.hipY - M.kneeY),
          side: p[0] >= 0 ? 1 : -1, edge: (q.edge & EDGE.front) | (r === rows ? EDGE.hem : 0), hang: f, id: -1, under: q.under, trim: Trim.None, across: 0,
        }) - 1;
      });
      const n = ring.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n;
        // Boundary edges run a->b on the upper mesh, so the new faces run b->a.
        if ((i + r) % 2) tris.push(prev[j], prev[i], row[i], prev[j], row[i], row[j]);
        else tris.push(prev[i], row[i], row[j], prev[i], row[j], prev[j]);
      }
      prev = row;
    }
  }
  return { v, tris };
}

// ------------------------------------------------------------------- trims

/** Adds rows of points off an edge of the cloth. `at` returns each new position. */
function strip(
  mesh: Mesh,
  chain: number[],
  rows: number,
  trim: Trim,
  at: (base: Vtx, row: number, i: number, n: number) => { p: P3; ref?: Vtx },
): void {
  const closed = chain[0] === chain[chain.length - 1];
  const ring = closed ? chain.slice(0, -1) : chain;
  let prev = ring;
  // Trims get their own copy of the seam so their texture can differ.
  for (let r = 0; r <= rows; r++) {
    const row = ring.map((id, i) => {
      const b = mesh.v[id];
      const { p, ref } = r === 0 ? { p: [...b.p] as P3, ref: b } : at(b, r, i, ring.length);
      const src = ref ?? b;
      return mesh.v.push({ ...src, s: [...p] as P3, n: [...src.n] as P3, p, bones: new Map(src.bones), edge: 0, hang: 0, id: -1, trim, across: r / rows }) - 1;
    });
    if (r > 0) {
      const n = ring.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n;
        mesh.tris.push(prev[j], prev[i], row[i], prev[j], row[i], row[j]);
      }
    }
    prev = row;
  }
}

function addTrims(form: Dressform, mesh: Mesh, pat: ClothPattern): void {
  if (pat.kind === 'bottom' || pat.kind === 'skirt' || pat.neckline === 'strapless') return;
  const M = form.marks;
  const k = form.body.height / 1.66;
  const base = mesh.v.slice();
  const nz = M.neckZ;
  const outward = (v: Vtx): P3 => {
    const x = v.p[0];
    const z = v.p[2] - nz - 0.012;
    const l = Math.hypot(x, z) || 1;
    return [x / l, 0, z / l];
  };
  const frontness = (v: Vtx) => outward(v)[2];
  const neck = boundary(mesh, EDGE.neck)[0];
  if (!neck) return;

  /** Rests a point on the garment underneath it. */
  const rest = (x: number, y: number, z: number, lift: number): { p: P3; ref: Vtx } => {
    // Averaged over the few nearest points, or the trim's edge comes out ragged.
    const near = nearest(base, [x, y, z], 5);
    const p: P3 = [0, 0, 0];
    const n: P3 = [0, 0, 0];
    for (const [i, w] of near) for (let a = 0; a < 3; a++) {
      p[a] += base[i].p[a] * w;
      n[a] += base[i].n[a] * w;
    }
    const l = Math.hypot(...n) || 1;
    const up = lift - ((x - p[0]) * n[0] + (y - p[1]) * n[1] + (z - p[2]) * n[2]) / l;
    return { p: [x + (n[0] / l) * up, y + (n[1] / l) * up, z + (n[2] / l) * up], ref: base[near[0][0]] };
  };

  if (pat.collar === 'lapel') {
    // One continuous edge: up the left front, round the neck, down the right.
    const edge = boundary(mesh, EDGE.neck | EDGE.front)[0] ?? neck;
    const button = M.waistY + 0.035;
    strip(mesh, edge, 5, Trim.Collar, (v, r) => {
      const f = r / 5;
      const o = outward(v);
      const onNeck = smooth(v.p[1], M.pitY - 0.03, M.pitY + 0.05);
      const open = smooth(v.p[1], button, M.pitY - 0.05);
      const notch = Math.exp(-(((v.p[1] - (M.pitY + 0.002)) / 0.012) ** 2));
      const width = lerp(0.078 * open * (1 - notch * 0.42), 0.052, onNeck) * k;
      const side = Math.sign(v.p[0]) || 1;
      const dir: P3 = [lerp(side, o[0], onNeck), lerp(0.12, -0.28, onNeck), lerp(0, o[2], onNeck)];
      const roll = Math.sin(Math.PI * Math.min(1, f * 1.15)) * lerp(0.006, 0.016, onNeck) + 0.0045;
      return rest(v.p[0] + dir[0] * width * f, v.p[1] + dir[1] * width * f, v.p[2] + dir[2] * width * f, open < 0.01 && onNeck < 0.01 ? 0.001 : roll);
    });
    return;
  }

  if (pat.collar === 'shirt' || pat.collar === 'polo') {
    const stand = (pat.collar === 'shirt' ? 0.021 : 0.015) * k;
    strip(mesh, neck, 6, Trim.Collar, (v, r) => {
      const o = outward(v);
      const front = smooth(frontness(v), 0.35, 0.96);
      const gap = pat.front === 'open' ? 1 : smooth(Math.abs(v.p[0]), 0.002, 0.016);
      const rear = pat.photoCollar ? smooth(-frontness(v), -0.45, 0.25) : 1;
      const leaf = rear * (0.036 + front * 0.026) * k * lerp(0.15, 1, gap);
      const lean = 0.003;
      const up = stand * lerp(0.12, 1, rear);
      if (r <= 2) return { p: [v.p[0] - o[0] * lean * r, v.p[1] + (up * r) / 2, v.p[2] - o[2] * lean * r] };
      const f = (r - 2) / 4;
      const spreadX = Math.sign(v.p[0]) * front * 0.022 * f * gap;
      const x = v.p[0] + o[0] * (0.004 + leaf * 0.42 * f) + spreadX;
      const y = v.p[1] + up - leaf * f * 0.92;
      const z = v.p[2] + o[2] * (0.006 + leaf * 0.34 * f);
      const q = rest(x, y, z, 0.0055);
      const free: P3 = [x, y, z];
      const clear = (free[0] - q.p[0]) * q.ref.n[0] + (free[1] - q.p[1]) * q.ref.n[1] + (free[2] - q.p[2]) * q.ref.n[2];
      return { p: clear > 0 ? free : q.p };
    });
    return;
  }

  if (pat.collar === 'hood') {
    // A hood worn down: rises behind the neck, then folds over onto the back.
    const path: [number, number][] = [[0.004, 0.024], [0.018, 0.05], [0.046, 0.058], [0.075, 0.038], [0.088, -0.004], [0.082, -0.056], [0.056, -0.1], [0.026, -0.122]];
    strip(mesh, neck, path.length, Trim.Hood, (v, r) => {
      const o = outward(v);
      const back = smooth(-frontness(v), -0.75, 0.75);
      const [out, up] = path[r - 1];
      const w = lerp(0.3, 1, back) * k;
      const fall = up < 0 ? up * back ** 1.4 : up * lerp(0.75, 1, back);
      const x = v.p[0] + o[0] * out * w * lerp(0.8, 1.05, back);
      const y = v.p[1] + fall * k;
      const z = v.p[2] + o[2] * out * w;
      const q = rest(x, y, z, 0.007 + (r === path.length ? 0 : 0.004));
      const clear = (x - q.p[0]) * q.ref.n[0] + (y - q.p[1]) * q.ref.n[1] + (z - q.p[2]) * q.ref.n[2];
      return { p: clear > 0 ? [x, y, z] : q.p };
    });
    return;
  }

  if (pat.collar === 'stand') {
    const h = (pat.fabric.name === 'puffer' ? 0.062 : 0.04) * k;
    strip(mesh, neck, 3, Trim.Rib, (v, r) => {
      const o = outward(v);
      return { p: [v.p[0] - o[0] * 0.004 * r, v.p[1] + (h * r) / 3, v.p[2] - o[2] * 0.004 * r] };
    });
    return;
  }

  if (pat.neckline === 'turtle') {
    const up = 0.032 * k;
    strip(mesh, neck, 6, Trim.Rib, (v, r) => {
      const o = outward(v);
      const [dy, dr] = r <= 3 ? [(up * r) / 3, 0] : [up - ((r - 3) / 3) * up * 1.15, 0.004 + (r - 3) * 0.0012];
      return { p: [v.p[0] + o[0] * dr, v.p[1] + dy, v.p[2] + o[2] * dr] };
    });
    return;
  }

  if (pat.neckline === 'crew' && pat.layer === 1) {
    const w = (pat.ribbed ? 0.02 : 0.013) * k;
    strip(mesh, neck, 2, Trim.Rib, (v, r) => {
      const o = outward(v);
      const f = (r / 2) * w;
      return { p: [v.p[0] - o[0] * f * 0.72, v.p[1] + f * 0.62, v.p[2] - o[2] * f * 0.6] };
    });
  }
}
