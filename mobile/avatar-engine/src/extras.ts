import * as THREE from 'three';

import { ResolvedBody, Rig } from './body';
import { canvasTexture, fabricMaterial } from './fabric';
import { HeadSurface, bind, centre, rigid } from './figure';
import { Footing } from './motion';
import { Dressform, EDGE, clip, cloneMesh, Mesh, normals } from './pattern';
import { PhotoRead, readPhoto } from './photo';
import { ItemInput, patternFor } from './spec';

const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;
const has = (t: string, ...w: string[]) => w.some((x) => t.includes(x));
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Turns a cut of the dressform into a mesh that simply follows the skeleton. */
export function skinned(mesh: Mesh, rig: Rig, material: THREE.Material): THREE.SkinnedMesh {
  const n = mesh.v.length;
  const pos = new Float32Array(n * 3);
  const si = new Uint8Array(n * 4);
  const sw = new Float32Array(n * 4);
  const cloth = new Float32Array(n * 4);
  const uv = new Float32Array(n * 2);
  mesh.v.forEach((v, i) => {
    pos.set(v.p, i * 3);
    const list = [...v.bones].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = list.reduce((s, x) => s + x[1], 0) || 1;
    list.forEach(([b, w], k) => {
      si[i * 4 + k] = b;
      sw[i * 4 + k] = w / sum;
    });
    const u = Math.atan2(v.p[0], v.p[2]) * 0.12;
    cloth.set([u, v.p[1], 0, 1], i * 4);
    uv.set([u / 0.24, v.p[1] / 0.24], i * 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setAttribute('aCloth', new THREE.BufferAttribute(cloth, 4));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(mesh.tris);
  g.computeVertexNormals();
  return bind(g, material, rig);
}

function offsetMesh(mesh: Mesh, d: number | ((v: Mesh['v'][0]) => number)): Mesh {
  for (const v of mesh.v) {
    const k = typeof d === 'number' ? d : d(v);
    v.p = [v.s[0] + v.n[0] * k, v.s[1] + v.n[1] * k, v.s[2] + v.n[2] * k];
  }
  return mesh;
}

/** Plain underwear so the avatar is never undressed. */
export function baseLayer(form: Dressform, rig: Rig, need: { top: boolean; bottom: boolean }): THREE.Object3D {
  const M = form.marks;
  const group = new THREE.Group();
  const fabric = patternFor({ id: '', slot: 'top', subcategory: 'sports-bra' }).fabric;
  const mat = fabricMaterial(null, '#b9b2a8', fabric);
  if (need.bottom) {
    let m = clip(cloneMesh(form.mesh), (v) => M.waistY - 0.055 - v.s[1] - v.arm * 2, EDGE.waist);
    m = clip(m, (v) => (0.42 - v.l) * 0.4 + v.arm, EDGE.leg);
    group.add(skinned(offsetMesh(m, 0.0018), rig, mat));
  }
  if (need.top) {
    const lo = M.armpitY - 0.115;
    let m = clip(cloneMesh(form.mesh), (v) => v.s[1] - lo + v.arm * 2, EDGE.hem);
    m = clip(m, (v) => 0.45 - v.arm, EDGE.sleeve);
    m = clip(m, (v) => {
      const strap = Math.abs(Math.abs(v.s[0]) - M.shoulderX * 0.6) < 0.018 ? 0.02 - Math.abs(Math.abs(v.s[0]) - M.shoulderX * 0.6) : -1;
      return Math.max(M.armpitY + 0.004 - v.s[1], strap);
    }, EDGE.neck);
    group.add(skinned(offsetMesh(m, 0.0018), rig, mat));
  }
  return group;
}

// ------------------------------------------------------------------- shoes

type ShoeKind = 'sneakers' | 'boots' | 'heels' | 'flats' | 'sandals' | 'loafers';
export type Shoes = { group: THREE.Group; footing: Footing; covered: (v: number) => boolean };

type Foot = {
  origin: THREE.Vector3;
  fwd: THREE.Vector3;
  right: THREE.Vector3;
  len: number;
  back: number;
  at: (u: number) => { l: number; r: number; h: number };
};

function measureFoot(body: ResolvedBody, skin: Float32Array, S: 'L' | 'R'): Foot {
  const ankle = body.head(`foot.${S}`);
  const ball = body.head(`toe1-1.${S}`);
  const fwd = V(ball.x - ankle.x, 0, ball.z - ankle.z).normalize();
  const right = V(fwd.z, 0, -fwd.x);
  const sgn = Math.sign(ankle.x);
  const pts: [number, number, number][] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < skin.length; i += 3) {
    if (skin[i + 1] > ankle.y + 0.02 || skin[i] * sgn < 0.01) continue;
    const dx = skin[i] - ankle.x;
    const dz = skin[i + 2] - ankle.z;
    const f = dx * fwd.x + dz * fwd.z;
    if (Math.abs(f) > 0.3) continue;
    pts.push([f, dx * right.x + dz * right.z, skin[i + 1]]);
    if (skin[i + 1] < 0.05) {
      lo = Math.min(lo, f);
      hi = Math.max(hi, f);
    }
  }
  // Overlapping windows, then a blur: toes and ankle bones must not print through.
  const N = 30;
  const raw = Array.from({ length: N }, (_, i) => {
    const c = lerp(lo, hi, i / (N - 1));
    let l = 0;
    let r = 0;
    let h = 0;
    for (const [f, s, y] of pts) {
      const d = Math.abs(f - c) / (hi - lo);
      if (d > 0.055) continue;
      l = Math.min(l, s);
      r = Math.max(r, s);
      h = Math.max(h, y);
    }
    return { l, r, h };
  });
  let fine = raw;
  for (let k = 0; k < 4; k++) {
    fine = fine.map((q, i) => {
      const a = fine[Math.max(0, i - 1)];
      const b = fine[Math.min(N - 1, i + 1)];
      return { l: (a.l + q.l * 2 + b.l) / 4, r: (a.r + q.r * 2 + b.r) / 4, h: (a.h + q.h * 2 + b.h) / 4 };
    });
  }
  return {
    origin: V(ankle.x, 0, ankle.z),
    fwd,
    right,
    len: hi - lo,
    back: lo,
    at: (u) => {
      const x = clamp(u, 0, 1) * (N - 1);
      const i = Math.min(N - 2, Math.floor(x));
      const t = x - i;
      return { l: lerp(fine[i].l, fine[i + 1].l, t), r: lerp(fine[i].r, fine[i + 1].r, t), h: lerp(fine[i].h, fine[i + 1].h, t) };
    },
  };
}

function shoeKind(text: string): ShoeKind {
  if (has(text, 'boot')) return 'boots';
  if (has(text, 'heel', 'pump', 'stiletto', 'wedge')) return 'heels';
  if (has(text, 'sandal', 'slide', 'flip', 'slipper')) return 'sandals';
  if (has(text, 'loafer', 'oxford', 'derby', 'brogue', 'moccasin', 'dress shoe', 'monk')) return 'loafers';
  if (has(text, 'flat', 'ballet', 'ballerina', 'mule')) return 'flats';
  return 'sneakers';
}

export function buildShoes(item: ItemInput, form: Dressform, rig: Rig, skin: Float32Array, photo: PhotoRead | null, underTrousers: boolean): Shoes {
  const text = `${item.subcategory ?? ''} ${item.name ?? ''}`.toLowerCase();
  const kind = shoeKind(text);
  const cut = item.cut ?? {};
  const body = form.body;
  const heelBy = { flat: 0, low: 0.022, mid: 0.055, high: 0.088, platform: 0.05 } as const;
  const heel = cut.heel ? heelBy[cut.heel] : kind === 'heels' ? 0.08 : kind === 'boots' ? 0.024 : kind === 'loafers' ? 0.014 : 0;
  const sole = cut.heel === 'platform' ? 0.045 : { sneakers: 0.028, boots: 0.02, heels: 0.007, flats: 0.007, sandals: 0.016, loafers: 0.011 }[kind];
  const color = photo?.colors.upper ?? item.color ?? '#5a5a5a';
  const dark = new THREE.Color(color).multiplyScalar(0.45);
  const soleColor = photo && kind === 'sneakers' ? photo.colors.sole : kind === 'sneakers' ? '#efece6' : `#${dark.getHexString()}`;
  const leather = !has(`${item.material ?? ''} ${text}`, 'suede', 'canvas', 'mesh', 'knit') && kind !== 'sneakers';
  const upperMat = new THREE.MeshPhysicalMaterial({ color, roughness: leather ? 0.36 : 0.68, clearcoat: leather ? 0.35 : 0, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
  const soleMat = new THREE.MeshStandardMaterial({ color: soleColor, roughness: 0.75, side: THREE.DoubleSide });
  const trimMat = new THREE.MeshStandardMaterial({ color: item.secondaryColor ?? (new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).l > 0.55 ? '#d9d5cd' : '#f2efe9'), roughness: 0.8 });
  const group = new THREE.Group();
  const hidden = new Uint8Array(skin.length / 3);
  const pointed = cut.toe ? cut.toe === 'pointed' : kind === 'heels' || kind === 'flats';
  const openToe = cut.toe === 'open' || kind === 'sandals';

  for (const S of ['L', 'R'] as const) {
    const foot = measureFoot(body, skin, S);
    const len = foot.len;
    const extra = kind === 'sneakers' ? 0.012 : pointed ? 0.02 : 0.009;
    const arch = Math.asin(Math.min(0.85, heel / (Math.hypot(body.head(`toe1-1.${S}`).x - foot.origin.x, body.head(`toe1-1.${S}`).z - foot.origin.z) + 0.045)));
    const ballU = (body.head(`toe1-1.${S}`).clone().sub(foot.origin).dot(foot.fwd) - foot.back) / len;
    const place = (u: number, s: number, y: number) => foot.origin.clone().addScaledVector(foot.fwd, foot.back + u * len).addScaledVector(foot.right, s).setY(y);
    /** Section of the shoe at u (can run past the toes): centre, half width, height. */
    const section = (u: number) => {
      const f = foot.at(Math.min(u, 0.93));
      const c = (f.l + f.r) / 2;
      let w = (f.r - f.l) / 2 + (kind === 'sneakers' ? 0.0065 : 0.004);
      const heelRound = Math.sqrt(clamp(1 - ((0.13 - u) / 0.155) ** 2, 0, 1));
      if (u < 0.13) w = ((foot.at(0.13).r - foot.at(0.13).l) / 2 + 0.005) * Math.max(0.02, heelRound);
      const endU = 1 + extra / len;
      const start = pointed ? 0.72 : 0.82;
      if (u > start) {
        const t = clamp((u - start) / (endU - start), 0, 1);
        const wide = (foot.at(start).r - foot.at(start).l) / 2 + 0.005;
        w = wide * (pointed ? 1 - t ** 1.5 * 0.93 : Math.sqrt(Math.max(0, 1 - t ** 2.3)));
      }
      const cs = u > start ? lerp((foot.at(start).l + foot.at(start).r) / 2, c, 0.4) : c;
      const toeH = (kind === 'sneakers' ? 0.05 : pointed ? 0.033 : 0.043) * Math.sqrt(clamp(1 - ((u - 0.8) / (endU - 0.8 + 0.004)) ** 2, 0, 1)) + 0.004;
      return { c: cs, w: Math.max(w, 0.0015), footH: f.h, toeH, endU };
    };
    const endU = 1 + extra / len;
    const ankleY = body.head(`foot.${S}`).y;
    /** Where the foot goes in: everything behind this is an open topline. */
    const openTo = { sneakers: 0.47, boots: 0.44, loafers: 0.5, heels: 0.69, flats: 0.69, sandals: -1 }[kind];
    const over = (u: number) => {
      const s = section(u);
      return u > 0.72 ? lerp(s.footH + 0.007, s.toeH, smooth(u, 0.72, 0.87)) : s.footH + 0.007;
    };
    const topAt = (u: number): number => {
      if (u >= openTo) return over(u);
      const vamp = over(openTo);
      switch (kind) {
        case 'sneakers':
          return lerp(lerp(ankleY + 0.004, ankleY - 0.012, smooth(u, 0.02, 0.24)), vamp, smooth(u, 0.3, openTo));
        case 'boots':
          return ankleY + 0.012;
        case 'loafers':
          return lerp(lerp(0.058, 0.047, smooth(u, 0.02, 0.24)), vamp, smooth(u, 0.32, openTo));
        default:
          return lerp(lerp(0.054, 0.027, smooth(u, 0.02, 0.26)), vamp, smooth(u, 0.52, openTo) ** 2);
      }
    };
    const weights = (u: number): [number, number] => {
      const t = smooth(u, ballU - 0.06, ballU + 0.07);
      return [1 - t, t];
    };
    const fi = rig.index(`foot.${S}`);
    const ti = rig.index(`toe1-1.${S}`);

    const loft = (u0: number, u1: number, mat: THREE.Material, grow = 0) => {
      const N = Math.max(6, Math.round((u1 - u0) * 64));
      const K = 26;
      const mid = K / 2;
      const P: number[] = [];
      const U: number[] = [];
      const I: number[] = [];
      const us = Array.from({ length: N + 1 }, (_, i) => lerp(u0, u1, i / N));
      us.forEach((u, i) => {
        const s = section(u);
        const top = topAt(u) + grow;
        const open = u < openTo;
        for (let k = 0; k <= K; k++) {
          const side = k < mid ? 1 : k > mid ? -1 : 0;
          let x: number;
          let y: number;
          if (open) {
            // Upright wall, then a rolled edge turning back inside.
            const t = side > 0 ? k / (mid - 1) : side < 0 ? (K - k) / (mid - 1) : 1;
            const wall = Math.min(1, t / 0.8);
            const lipT = Math.max(0, (t - 0.8) / 0.2);
            x = (side || 1) * (s.w + grow - 0.004 * wall ** 2 + Math.sin(Math.PI * wall) * 0.0025 - Math.sin(lipT * 1.57) * 0.0065);
            y = top * wall + Math.sin(lipT * Math.PI) * 0.0018 - lipT * 0.007;
          } else {
            const a = (k / K) * Math.PI;
            x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.8 * (s.w + grow);
            y = Math.sin(a) ** 0.82 * top;
          }
          const p = place(u, s.c + x, y);
          P.push(p.x, p.y, p.z);
          U.push(u);
        }
        if (i < N) for (let k = 0; k < K; k++) {
          if (open && (k === mid - 1 || k === mid)) continue;
          const a = i * (K + 1) + k;
          I.push(a, a + K + 1, a + 1, a + 1, a + K + 1, a + K + 2);
        }
      });
      group.add(bone2(P, U, I, mat));
    };
    const bone2 = (P: number[], U: number[], I: number[], mat: THREE.Material) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setIndex(I);
      const si = new Uint8Array(U.length * 4);
      const sw = new Float32Array(U.length * 4);
      U.forEach((u, i) => {
        si.set([fi, ti], i * 4);
        sw.set(weights(u), i * 4);
      });
      g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      g.computeVertexNormals();
      return bind(g, mat, rig);
    };

    // --- sole: outline swept down to the ground, following a raised heel
    const down = V(0, -1, 0).applyAxisAngle(foot.right, -arch);
    const outline: { u: number; s: number }[] = [];
    const Ns = 40;
    for (let i = 0; i <= Ns; i++) outline.push({ u: lerp(-0.024, endU, i / Ns), s: 1 });
    for (let i = Ns; i >= 0; i--) outline.push({ u: lerp(-0.024, endU, i / Ns), s: -1 });
    const lip = kind === 'sneakers' ? 0.012 : 0.0015;
    const flare = kind === 'sneakers' ? 0.004 : 0.001;
    {
      const P: number[] = [];
      const U: number[] = [];
      const I: number[] = [];
      const levels = [lip, lip * 0.4, -sole * 0.5, -sole, -sole];
      const n = outline.length;
      levels.forEach((y, r) => {
        for (const o of outline) {
          const s = section(o.u);
          const shrink = r === levels.length - 1 ? 0.0 : 1;
          const bulge = r === 2 ? flare : r === 0 ? flare * 0.3 : flare * 0.7;
          const p = place(o.u, s.c + o.s * (s.w + bulge) * shrink, y + (kind === 'sneakers' ? smooth(o.u, 0.86, 1.05) * 0.006 : 0));
          P.push(p.x, p.y, p.z);
          U.push(o.u);
        }
        if (r > 0) for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const a = (r - 1) * n;
          I.push(a + i, a + j, r * n + i, a + j, r * n + j, r * n + i);
        }
      });
      group.add(bone2(P, U, I, soleMat));
    }
    if (heel > 0.004) {
      const block = kind === 'heels' && heel > 0.05 && !has(text, 'block', 'wedge');
      const uEnd = has(text, 'wedge') || cut.heel === 'platform' ? 0.72 : block ? 0.17 : 0.27;
      const P: number[] = [];
      const U: number[] = [];
      const I: number[] = [];
      const M = 24;
      const R = 7;
      for (let r = 0; r <= R; r++) {
        const f = r / R;
        for (let i = 0; i < M; i++) {
          const a = (i / M) * Math.PI * 2;
          const c = Math.cos(a);
          const u = lerp(-0.02, uEnd, (c + 1) / 2);
          const s = section(u);
          const neck = block ? lerp(1, 0.2, Math.sqrt(f)) : lerp(1, 0.94, f);
          const uu = lerp(block ? 0.055 : (uEnd - 0.02) / 2, u, neck);
          const drop = Math.max(0, heel * (1 - clamp(uu / Math.max(ballU, 0.5), 0, 1)));
          const p = place(uu, s.c + Math.sin(a) * s.w * 0.94 * neck, -sole * 0.4).addScaledVector(down, (drop + sole * 0.6) * f);
          P.push(p.x, p.y, p.z);
          U.push(0);
          if (r > 0) {
            const j = (i + 1) % M;
            const q = (r - 1) * M;
            I.push(q + i, q + j, r * M + i, q + j, r * M + j, r * M + i);
          }
        }
      }
      const tip = P.length / 3;
      const base = (R * M) * 3;
      const cp = [0, 0, 0];
      for (let i = 0; i < M; i++) for (let a = 0; a < 3; a++) cp[a] += P[base + i * 3 + a] / M;
      P.push(...cp);
      U.push(0);
      for (let i = 0; i < M; i++) I.push(R * M + i, R * M + ((i + 1) % M), tip);
      group.add(bone2(P, U, I, soleMat));
    }

    // --- upper
    if (kind === 'sandals') {
      loft(0.6, 0.76, upperMat, 0.0015);
      if (!has(text, 'slide', 'flip', 'slipper')) loft(0.3, 0.4, upperMat, 0.0015);
    } else {
      loft(-0.022, openToe ? 0.86 : endU, upperMat);
      if (kind === 'sneakers') {
        for (let i = 0; i < 5; i++) loft(0.49 + i * 0.048, 0.507 + i * 0.048, trimMat, 0.0026);
      }
      if (kind === 'loafers') loft(0.5, 0.57, upperMat, 0.0024);
    }
    for (let i = 0; i < skin.length; i += 3) {
      const d = V(skin[i], 0, skin[i + 2]).sub(foot.origin);
      if (skin[i] * Math.sign(foot.origin.x) < 0.01 || skin[i + 1] > ankleY + 0.01) continue;
      const u = (d.dot(foot.fwd) - foot.back) / len;
      if (u < -0.1 || u > 1.1) continue;
      if (kind !== 'sandals' && !(openToe && u > 0.8) && skin[i + 1] < topAt(clamp(u, 0, 1)) - 0.012) hidden[i / 3] = 1;
    }
  }

  // --- boot shafts are cut from the leg itself
  if (kind === 'boots') {
    const tall = cut.shaft ?? (has(text, 'knee', 'riding', 'cowboy') ? 'knee' : has(text, 'chelsea', 'ankle', 'chukka', 'desert') ? 'ankle' : 'calf');
    // Under trousers only the ankle shows; the shaft would fight the hem.
    const upTo = underTrousers ? 1.8 : { low: 1.82, ankle: 1.72, calf: 1.48, knee: 1.12 }[tall];
    const ankleY = body.head('foot.L').y;
    let m = clip(cloneMesh(form.mesh), (v) => (v.l - upTo) * 0.4 - v.arm * 4, EDGE.leg);
    m = clip(m, (v) => v.s[1] - ankleY * 0.62, EDGE.hem);
    offsetMesh(m, (v) => 0.0065 + 0.007 * smooth(v.s[1], ankleY, ankleY + 0.12));
    normals(m, 'p', 'n');
    group.add(skinned(m, rig, upperMat));
  }
  return { group, footing: { sole: Math.max(sole, 0), heel }, covered: (i) => hidden[i] === 1 };
}

// ---------------------------------------------------------------- headwear

export function buildHeadwear(item: ItemInput, body: ResolvedBody, rig: Rig, skin: Float32Array, photo: PhotoRead | null): THREE.Group {
  const text = `${item.subcategory ?? ''} ${item.name ?? ''}`.toLowerCase();
  const kind = has(text, 'beanie', 'knit hat', 'toque') ? 'beanie' : has(text, 'headband', 'bandana', 'durag') ? 'band' : has(text, 'cap', 'visor', 'snapback') ? 'cap' : 'hat';
  const group = new THREE.Group();
  const surface = new HeadSurface(body, skin);
  const eye = centre(body.positions('eyeL'));
  const c = V(0, eye.y + 0.03, surface.centre.z - 0.004);
  const head = rig.index('head');
  const fabric = patternFor({ ...item, slot: 'top', subcategory: kind === 'beanie' ? 'sweater' : 'shirt' }).fabric;
  const color = photo?.colors.main ?? item.color ?? '#444';
  const mat = fabricMaterial(null, color, fabric);
  const add = (P: number[], I: number[], cloth: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aCloth', new THREE.Float32BufferAttribute(cloth, 4));
    g.setIndex(I);
    g.computeVertexNormals();
    group.add(bind(rigid(g, head), mat, rig));
  };
  /** Height of the edge of the crown for a direction round the head. */
  const edgeY = (az: number) => {
    const f = Math.cos(az);
    if (kind === 'beanie') return eye.y + lerp(0.006, 0.05, smooth(f, -0.4, 0.8));
    if (kind === 'band') return eye.y + lerp(0.012, 0.056, smooth(f, -0.4, 0.8));
    return eye.y + lerp(0.02, 0.057, smooth(f, -0.5, 0.7));
  };
  const lift = kind === 'beanie' ? 0.013 : 0.011;
  const COLS = 64;
  const ROWS = 22;
  const poleR = surface.hit(c, V(0.02, 1, 0.01))?.point.distanceTo(c) ?? 0.1;
  const rim: THREE.Vector3[] = [];
  const crown = (from: number, extra: number, rib: number) => {
    const P: number[] = [];
    const I: number[] = [];
    const C: number[] = [];
    for (let a = 0; a <= COLS; a++) {
      const az = (a / COLS) * Math.PI * 2;
      const ey = edgeY(az);
      const flat = surface.hit(c, V(Math.sin(az), (ey - c.y) / 0.095, Math.cos(az)));
      const edge = flat ? flat.point : V(Math.sin(az) * 0.09, ey, Math.cos(az) * 0.09);
      const polarEnd = Math.atan2(Math.hypot(edge.x - c.x, edge.z - c.z), edge.y - c.y);
      for (let r = 0; r <= ROWS; r++) {
        const t = lerp(from, 1, r / ROWS);
        const polar = Math.max(0.001, t * polarEnd);
        const dir = V(Math.sin(az) * Math.sin(polar), Math.cos(polar), Math.cos(az) * Math.sin(polar));
        const h = surface.hit(c, dir.clone().add(V(0.0013, 0, 0.0007)));
        const own = Math.min(h ? h.point.distanceTo(c) : poleR, poleR * 1.3);
        // Rays bunch up at the crown, so settle on one height there.
        let rad = lerp(poleR, own, smooth(polar, 0.05, 0.5)) + lift + extra;
        if (kind === 'beanie') rad += 0.02 * smooth(1 - t, 0.2, 0.7);
        if (kind === 'hat') rad += 0.016 * smooth(1 - t, 0.1, 0.5);
        const p = c.clone().addScaledVector(dir, rad);
        P.push(p.x, p.y, p.z);
        C.push(az * 0.095, t * 0.16, rib, 1 - t < 0.02 ? 0.017 : 1);
        if (r === ROWS && extra === 0) rim[a] = p;
        if (a < COLS && r < ROWS) {
          const i = a * (ROWS + 1) + r;
          I.push(i, i + 1, i + ROWS + 1, i + 1, i + ROWS + 2, i + ROWS + 1);
        }
      }
    }
    add(P, I, C);
  };
  if (kind === 'band') crown(0.72, 0, 1);
  else crown(0, 0, kind === 'beanie' ? 1 : 0);
  if (kind === 'beanie') crown(0.66, 0.006, 1);

  if (kind === 'cap' || kind === 'hat') {
    const P: number[] = [];
    const I: number[] = [];
    const C: number[] = [];
    const R = 8;
    const backwards = has(text, 'backward') ? Math.PI : 0;
    for (let a = 0; a <= COLS; a++) {
      const az = (a / COLS) * Math.PI * 2;
      const o = rim[a % COLS];
      const d = V(Math.sin(az), 0, Math.cos(az));
      const f = Math.cos(az - backwards);
      const reach = kind === 'cap' ? 0.074 * Math.sqrt(smooth(f, 0.42, 0.92)) : has(text, 'bucket') ? 0.045 : 0.062;
      for (let r = 0; r <= R; r++) {
        const t = r / R;
        const p = o.clone().addScaledVector(d, reach * t - 0.001);
        if (kind === 'cap') p.y += -0.012 * t - Math.sin(az) ** 2 * 0.045 * t + 0.003;
        else p.y += has(text, 'bucket') ? -0.034 * t : -0.008 * t + 0.01 * t * t - Math.abs(Math.sin(az)) * -0.006 * t;
        P.push(p.x, p.y, p.z);
        C.push(az * 0.12, t * 0.07, 0, 1);
        if (a < COLS && r < R) {
          const i = a * (R + 1) + r;
          I.push(i, i + 1, i + R + 1, i + 1, i + R + 2, i + R + 1);
        }
      }
    }
    add(P, I, C);
    const button = new THREE.SphereGeometry(0.0055, 16, 12).scale(1, 0.5, 1);
    const crownTop = surface.hit(c, V(0, 1, 0));
    if (kind === 'cap' && crownTop) {
      button.translate(c.x, crownTop.point.y + lift + 0.001, c.z);
      group.add(bind(rigid(button, head), new THREE.MeshStandardMaterial({ color, roughness: 0.8 }), rig));
    }
  }
  return group;
}

// -------------------------------------------------------------------- bags

export type Carry = { group: THREE.Group; update: (dt: number) => void };

export function buildBag(item: ItemInput, form: Dressform, rig: Rig, photo: PhotoRead | null, renderer: THREE.WebGLRenderer): Carry {
  const text = `${item.subcategory ?? ''} ${item.name ?? ''}`.toLowerCase();
  const kind = has(text, 'backpack', 'rucksack') ? 'backpack' : has(text, 'crossbody', 'messenger', 'sling', 'fanny') ? 'crossbody' : has(text, 'clutch', 'pouch', 'wallet') ? 'clutch' : has(text, 'duffel', 'gym', 'weekender') ? 'duffel' : 'tote';
  const [w, h, d] = { backpack: [0.27, 0.38, 0.13], crossbody: [0.2, 0.14, 0.055], clutch: [0.22, 0.12, 0.03], duffel: [0.42, 0.23, 0.2], tote: [0.31, 0.28, 0.11] }[kind];
  const color = photo?.colors.main ?? item.color ?? '#6b4a32';
  const fabric = patternFor({ ...item, slot: 'top' }).fabric;
  const rough = has((item.material ?? '').toLowerCase(), 'leather') || !item.material ? 0.42 : fabric.rough;
  const plain = new THREE.MeshPhysicalMaterial({ color, roughness: rough });
  const body = new THREE.BoxGeometry(w, h, d, 12, 12, 6);
  const P = body.getAttribute('position') as THREE.BufferAttribute;
  const round = kind === 'duffel' ? 0.09 : 0.025;
  for (let i = 0; i < P.count; i++) {
    const v = V(P.getX(i), P.getY(i), P.getZ(i));
    const q = v.clone();
    const inner = V(w / 2 - round, h / 2 - round, d / 2 - Math.min(round, d / 2 - 0.004));
    const cl = V(clamp(q.x, -inner.x, inner.x), clamp(q.y, -inner.y, inner.y), clamp(q.z, -inner.z, inner.z));
    const off = q.sub(cl);
    if (off.length() > 1e-5) off.setLength(Math.min(round, off.length()));
    v.copy(cl).add(off);
    if (kind === 'tote') v.z *= lerp(1, 0.45, smooth(v.y, -h / 2, h / 2));
    v.z += Math.sign(v.z) * 0.012 * (1 - (v.x / (w / 2)) ** 2) * (1 - (v.y / (h / 2)) ** 2);
    P.setXYZ(i, v.x, v.y, v.z);
  }
  body.computeVertexNormals();
  let front: THREE.Material = plain;
  const usable = photo?.mappable && item.cut?.view !== 'worn' && item.cut?.view !== 'angled';
  if (photo && usable) {
    // The body of the bag is the widest part of the photo; handles sit above it.
    const rows = photo.rows;
    let y0 = photo.top;
    const widest = Math.max(...rows.map((r) => (r ? r.r - r.l : 0)));
    while (y0 < photo.bottom && (rows[y0] ? rows[y0]!.r - rows[y0]!.l : 0) < widest * 0.75) y0++;
    let l = Infinity;
    let r = 0;
    for (let y = y0; y <= photo.bottom; y++) if (rows[y]) {
      l = Math.min(l, rows[y]!.l);
      r = Math.max(r, rows[y]!.r);
    }
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    c.getContext('2d')!.drawImage(photo.photo, l, y0, r - l, photo.bottom - y0, 0, 0, 512, 512);
    front = new THREE.MeshPhysicalMaterial({ map: canvasTexture(c, renderer, false), roughness: rough });
  }
  const mesh = new THREE.Mesh(body, [plain, plain, plain, plain, front, front]);
  mesh.castShadow = mesh.receiveShadow = true;
  const strapMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color).multiplyScalar(0.72), roughness: rough });
  const group = new THREE.Group();
  const hang = new THREE.Group();
  group.add(hang);
  hang.add(mesh);
  const tube = (pts: THREE.Vector3[], r: number, flat = 1) => {
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, r, 8);
    void flat;
    const t = new THREE.Mesh(g, strapMat);
    t.castShadow = true;
    return t;
  };

  if (kind === 'backpack') {
    const M = form.marks;
    let backZ = 0;
    for (const v of form.mesh.v) if (Math.abs(v.s[0]) < 0.08 && v.s[1] > M.waistY && v.s[1] < M.shoulderY) backZ = Math.min(backZ, v.s[2]);
    const bone = rig.index('spine02');
    const rest = form.body.bones[bone].head;
    const at = V(0, M.shoulderY - 0.2, backZ - d / 2 - 0.028);
    mesh.position.copy(at).sub(rest);
    mesh.rotation.y = Math.PI;
    for (const s of [1, -1]) {
      const x = s * M.shoulderX * 0.62;
      const front2 = (y: number) => {
        let z = -1;
        for (const v of form.mesh.v) if (Math.abs(v.s[0] - x) < 0.025 && Math.abs(v.s[1] - y) < 0.025) z = Math.max(z, v.s[2]);
        return z + 0.03;
      };
      const pts = [V(x * 0.8, at.y + h * 0.36, backZ - 0.03), V(x, M.shoulderY + 0.065, -0.01), V(x, M.shoulderY - 0.03, front2(M.shoulderY - 0.03)), V(x * 1.12, M.armpitY - 0.03, front2(M.armpitY - 0.03)), V(s * M.shoulderX * 1.02, M.armpitY - 0.12, 0.01), V(x * 1.1, at.y - h * 0.36, backZ - 0.03)];
      hang.add(tube(pts.map((p) => p.sub(rest)), 0.0085));
    }
    return {
      group,
      update: () => {
        group.position.copy(rig.p[bone]);
        group.quaternion.copy(rig.q[bone]);
      },
    };
  }

  if (kind === 'crossbody') {
    const M = form.marks;
    const bone = rig.index('spine03');
    const rest = form.body.bones[bone].head;
    const slope = (t: number, side: 1 | -1) => {
      // Runs from the right shoulder down to the left hip, front then back.
      const x = lerp(-M.shoulderX * 0.52, M.shoulderX * 0.98, t);
      const y = lerp(M.shoulderY + 0.055, M.hipY + 0.05, t);
      let z = side > 0 ? -1 : 1;
      for (const v of form.mesh.v) if (Math.abs(v.s[0] - clamp(x, -0.16, 0.13)) < 0.022 && Math.abs(v.s[1] - y) < 0.022 && v.arm < 0.4) z = side > 0 ? Math.max(z, v.s[2]) : Math.min(z, v.s[2]);
      if (Math.abs(z) === 1) z = 0;
      return V(x, y, z + side * 0.034 * (1 - Math.max(0, t - 0.8) * 3));
    };
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 8; i++) pts.push(slope(i / 8, 1));
    for (let i = 8; i >= 0; i--) pts.push(slope(i / 8, -1));
    pts.push(pts[0].clone());
    hang.add(tube(pts.map((p) => p.sub(rest)), 0.0055));
    mesh.position.copy(V(M.shoulderX * 1.02 + 0.03, M.hipY - 0.03, 0.045)).sub(rest);
    mesh.rotation.y = Math.PI / 2 - 0.35;
    return {
      group,
      update: () => {
        group.position.copy(rig.p[bone]);
        group.quaternion.copy(rig.q[bone]);
      },
    };
  }

  // Carried in the hand: a damped pendulum below the fingers.
  const drop = kind === 'clutch' ? 0.02 : 0.13;
  mesh.position.y = -(drop + h / 2);
  mesh.rotation.y = Math.PI / 2;
  if (kind !== 'clutch') {
    for (const s of [1, -1]) {
      const z = s * d * 0.28;
      const t = tube([V(-w * 0.24, -drop - 0.012, z), V(-w * 0.18, -0.035, z * 0.6), V(0, -0.004, z * 0.2), V(w * 0.18, -0.035, z * 0.6), V(w * 0.24, -drop - 0.012, z)], 0.0055);
      const turn = new THREE.Group();
      turn.rotation.y = Math.PI / 2;
      turn.add(t);
      hang.add(turn);
    }
  }
  const grip = rig.index('finger3-2.L');
  const last = V();
  const vel = V();
  const tilt = new THREE.Vector2();
  const spin = new THREE.Vector2();
  let ready = false;
  return {
    group,
    update: (dt) => {
      const p = rig.p[grip];
      if (!ready) last.copy(p);
      ready = true;
      const v = p.clone().sub(last).divideScalar(Math.max(dt, 1e-3));
      const acc = v.clone().sub(vel).divideScalar(Math.max(dt, 1e-3));
      vel.lerp(v, 0.5);
      last.copy(p);
      const L = drop + h / 2;
      for (const [k, a] of [['x', clamp(acc.z, -9, 9)], ['y', clamp(-acc.x, -9, 9)]] as ['x' | 'y', number][]) {
        spin[k] += (-(9.81 / L) * tilt[k] + (a / L) * 0.35 - spin[k] * 3.2) * dt;
        tilt[k] = clamp(tilt[k] + spin[k] * dt, -0.5, 0.5);
      }
      group.position.copy(p);
      const root = rig.q[0];
      const yaw = Math.atan2(2 * (root.w * root.y + root.x * root.z), 1 - 2 * (root.y * root.y + root.x * root.x));
      group.rotation.set(tilt.x, yaw + 0.12, tilt.y, 'XYZ');
      // Keep it clear of the thigh.
      group.position.addScaledVector(V(Math.cos(yaw), 0, -Math.sin(yaw)), 0.02 + d * 0.35);
    },
  };
}

// ------------------------------------------------------------- accessories

/** A closed loop round the body at a height, offset clear of the clothes. */
function loop(form: Dressform, worn: Float32Array, y: number, pick: (v: Mesh['v'][0]) => boolean, lift: number, tilt = 0): THREE.Vector3[] {
  const N = 48;
  const best = new Array<THREE.Vector3 | null>(N).fill(null);
  const rad = new Float32Array(N);
  let cx = 0;
  let cz = 0;
  let n = 0;
  const near = form.mesh.v.filter((v) => pick(v) && Math.abs(v.s[1] - y - tilt * v.s[2]) < 0.022);
  for (const v of near) {
    cx += v.s[0];
    cz += v.s[2];
    n++;
  }
  cx /= n || 1;
  cz /= n || 1;
  for (const v of near) {
    const x = v.s[0] - cx;
    const z = v.s[2] - cz;
    const b = Math.round(((Math.atan2(x, z) / (Math.PI * 2) + 1) % 1) * N) % N;
    const r = Math.hypot(x, z) + (v.id >= 0 ? worn[v.id] : 0) + lift;
    if (r > rad[b]) {
      rad[b] = r;
      const a = (b / N) * Math.PI * 2;
      best[b] = V(cx + Math.sin(a) * r, y + tilt * v.s[2], cz + Math.cos(a) * r);
    }
  }
  return best.filter((p): p is THREE.Vector3 => !!p);
}

export function buildAccessory(item: ItemInput, form: Dressform, rig: Rig, worn: Float32Array, photo: PhotoRead | null): THREE.Group {
  const text = `${item.subcategory ?? ''} ${item.name ?? ''}`.toLowerCase();
  const group = new THREE.Group();
  const M = form.marks;
  const metalName = has(`${item.material ?? ''} ${item.color ?? ''} ${text}`.toLowerCase(), 'gold') ? '#d6a84f' : '#c9ccd1';
  const metal = new THREE.MeshPhysicalMaterial({ color: metalName, metalness: 1, roughness: 0.24 });
  const color = photo?.colors.main ?? item.color ?? '#3a2a20';
  const solid = new THREE.MeshPhysicalMaterial({ color, roughness: 0.5 });
  const ring = (pts: THREE.Vector3[], bone: string, r: number, ry: number, mat: THREE.Material) => {
    if (pts.length < 4) return;
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, 1, 10, true);
    // Flatten the tube into a strap: thin outwards, wide along the body.
    const curve = new THREE.CatmullRomCurve3(pts, true);
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < P.count; i++) {
      const c = curve.getPointAt((Math.floor(i / 11) / 96) % 1);
      const o = V(P.getX(i), P.getY(i), P.getZ(i)).sub(c);
      P.setXYZ(i, c.x + o.x * r, c.y + o.y * ry, c.z + o.z * r);
    }
    g.computeVertexNormals();
    group.add(bind(rigid(g, rig.index(bone)), mat, rig));
  };

  if (has(text, 'sunglass', 'glasses', 'eyewear')) {
    const eye = centre(form.body.positions('eyeL'));
    const lens = new THREE.MeshPhysicalMaterial({ color: has(text, 'sun') ? '#15181c' : '#dfe8ee', roughness: 0.06, metalness: 0.2, transparent: true, opacity: has(text, 'sun') ? 0.92 : 0.22 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => group.add(bind(rigid(g, rig.index('head')), m, rig));
    for (const s of [1, -1]) {
      const shape = new THREE.Shape();
      shape.absellipse(0, 0, 0.029, 0.0235, 0, Math.PI * 2);
      const g = new THREE.ShapeGeometry(shape, 32);
      g.rotateY(s * 0.12);
      g.translate(s * eye.x * 1.04, eye.y - 0.002, eye.z + 0.026);
      add(g, lens);
      const rim = new THREE.TorusGeometry(1, 0.055, 8, 48);
      rim.scale(0.029, 0.0235, 0.028);
      rim.rotateY(s * 0.12);
      rim.translate(s * eye.x * 1.04, eye.y - 0.002, eye.z + 0.026);
      add(rim, solid);
      const x = s * (eye.x + 0.031);
      const arm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(x, eye.y + 0.006, eye.z + 0.021), V(s * 0.075, eye.y + 0.006, eye.z - 0.03), V(s * 0.079, eye.y + 0.004, eye.z - 0.085), V(s * 0.076, eye.y - 0.014, eye.z - 0.105)]), 20, 0.0018, 6);
      add(arm, solid);
    }
    const bridge = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(-0.011, eye.y + 0.002, eye.z + 0.029), V(0, eye.y + 0.006, eye.z + 0.031), V(0.011, eye.y + 0.002, eye.z + 0.029)]), 10, 0.0018, 6);
    add(bridge, solid);
  } else if (has(text, 'belt')) {
    const pts = loop(form, worn, M.waistY - 0.045, (v) => v.arm < 0.3, 0.004);
    ring(pts, 'spine05', 0.0028, 0.017, solid);
    const front = pts.reduce((a, b) => (b.z > a.z ? b : a), pts[0] ?? V());
    const buckle = new THREE.TorusGeometry(0.02, 0.0028, 8, 4);
    buckle.rotateZ(Math.PI / 4);
    buckle.scale(1.1, 1, 1);
    buckle.translate(0, front.y, front.z + 0.004);
    group.add(bind(rigid(buckle, rig.index('spine05')), metal, rig));
  } else if (has(text, 'watch', 'bracelet', 'bangle')) {
    const wrist = form.body.head('wrist.L');
    const el = form.body.head('lowerarm01.L');
    const dir = wrist.clone().sub(el).normalize();
    const at = wrist.clone().addScaledVector(dir, -0.022);
    const g = new THREE.TorusGeometry(0.0315, has(text, 'watch') ? 0.0045 : 0.0026, 8, 48);
    g.scale(1, 0.86, has(text, 'watch') ? 2 : 1);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), dir));
    g.translate(at.x, at.y, at.z);
    group.add(bind(rigid(g, rig.index('lowerarm02.L')), has(text, 'watch') ? solid : metal, rig));
    if (has(text, 'watch')) {
      const out = V(0.75, 0.55, -0.35).addScaledVector(dir, -V(0.75, 0.55, -0.35).dot(dir)).normalize();
      const face = new THREE.CylinderGeometry(0.0185, 0.0185, 0.008, 32);
      face.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), out));
      const p = at.clone().addScaledVector(out, 0.034);
      face.translate(p.x, p.y, p.z);
      group.add(bind(rigid(face, rig.index('lowerarm02.L')), metal, rig));
    }
  } else if (has(text, 'necklace', 'chain', 'pendant', 'choker')) {
    const pts = loop(form, worn, M.pitY + (has(text, 'choker') ? 0.05 : 0.012), (v) => v.arm < 0.1 && Math.abs(v.s[0]) < 0.085, 0.002, -0.55);
    ring(pts, 'spine01', 0.0018, 0.0018, metal);
  } else if (has(text, 'scarf')) {
    const fabric = patternFor({ ...item, slot: 'top', subcategory: 'sweater' }).fabric;
    const wool = new THREE.MeshPhysicalMaterial({ color, roughness: 0.95, sheen: fabric.sheen });
    const y = M.pitY + 0.05;
    for (const [dy, r] of [[0, 0.026], [0.028, 0.022]] as const) {
      const pts = loop(form, worn, y + dy, (v) => v.arm < 0.1 && Math.abs(v.s[0]) < 0.09, 0.02, -0.3);
      ring(pts, 'neck01', r, 0.024, wool);
    }
    let z = -1;
    for (const v of form.mesh.v) if (Math.abs(v.s[0] - 0.045) < 0.03 && Math.abs(v.s[1] - M.armpitY) < 0.03) z = Math.max(z, v.s[2] + (worn[v.id] ?? 0));
    const tail = new THREE.CapsuleGeometry(0.034, 0.22, 6, 20).scale(1.15, 1, 0.32);
    tail.translate(0.045, y - 0.14, z + 0.016);
    group.add(bind(rigid(tail, rig.index('spine02')), wool, rig));
  } else if (has(text, 'earring')) {
    for (const s of [1, -1]) {
      const eye = centre(form.body.positions('eyeL'));
      const hoop = new THREE.TorusGeometry(has(text, 'hoop') ? 0.014 : 0.004, 0.0013, 8, 32);
      hoop.rotateY(Math.PI / 2);
      hoop.translate(s * 0.0745, eye.y - (has(text, 'hoop') ? 0.056 : 0.045), eye.z - 0.072);
      group.add(bind(rigid(hoop, rig.index('head')), metal, rig));
    }
  } else if (has(text, 'tie') && !has(text, 'hair')) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 8; i++) {
      const y = lerp(M.pitY + 0.03, M.waistY + 0.02, i / 8);
      let z = -1;
      for (const v of form.mesh.v) if (Math.abs(v.s[0]) < 0.02 && Math.abs(v.s[1] - y) < 0.025) z = Math.max(z, v.s[2] + (worn[v.id] ?? 0));
      pts.push(V(0, y, z + 0.005));
    }
    const P: number[] = [];
    const I: number[] = [];
    pts.forEach((p, i) => {
      const w = i === 0 ? 0.017 : i === pts.length - 1 ? 0.004 : lerp(0.014, 0.039, i / (pts.length - 2));
      P.push(p.x - w, p.y, p.z, p.x, p.y - (i === pts.length - 1 ? 0.02 : 0), p.z + 0.004, p.x + w, p.y, p.z);
      if (i) for (const k of [0, 1]) {
        const a = (i - 1) * 3 + k;
        I.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(I);
    g.computeVertexNormals();
    group.add(bind(rigid(g, rig.index('spine02')), new THREE.MeshPhysicalMaterial({ color, roughness: 0.45, sheen: 0.5, side: THREE.DoubleSide }), rig));
  }
  return group;
}

export { readPhoto };
