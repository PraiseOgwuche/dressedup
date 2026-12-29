import { ResolvedBody, Rig } from './body';
import { EDGE, Mesh, Trim, nearest } from './pattern';
import { ClothPattern } from './spec';

export type Air = { x: number; y: number; z: number };

/**
 * Position-based cloth. Every particle knows the body point beneath it, so the
 * body acts as a moving wall (cheap and never tunnels), while tapered capsules
 * on the legs push out skirts and coat tails that hang free of the surface.
 */
export class Cloth {
  readonly count: number;
  readonly pos: Float32Array;
  readonly normal: Float32Array;
  readonly tris: Uint32Array;
  private readonly prev: Float32Array;
  /** Skinned pattern position, body wall point and wall normal, this step. */
  private readonly target: Float32Array;
  private readonly wall: Float32Array;
  private readonly wallN: Float32Array;
  private readonly restP: Float32Array;
  private readonly restS: Float32Array;
  private readonly restN: Float32Array;
  private readonly bi: Uint8Array;
  private readonly bw: Float32Array;
  private readonly reach: Float32Array;
  private readonly hold: Float32Array;
  private readonly free: Uint8Array;
  /** 1/-1 for trouser legs that must not cross the body's midline. */
  private readonly legSide: Int8Array;
  private readonly edges: Uint32Array;
  private readonly len: Float32Array;
  private readonly bends: Uint32Array;
  private readonly bendLen: Float32Array;
  /** How far out a covered layer may move before the one above gets in the way. */
  readonly ceiling: Float32Array;
  private readonly capsules: Capsule[];
  /** Collars and hoods: each point, and the cloth beneath that carries it. */
  private readonly trims: { i: number; on: [number, number][] }[] = [];
  /** Shrinks the leg shapes where a skirt leaves the body, so it falls without a ledge. */
  private readonly ease: Float32Array;
  private readonly gap: Float32Array;
  private readonly bendK: number;
  private readonly drag: number;
  private clock = 0;

  constructor(mesh: Mesh, private readonly pat: ClothPattern, body: ResolvedBody, private rig: Rig, legRoom = 0) {
    const n = mesh.v.length;
    this.count = n;
    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.normal = new Float32Array(n * 3);
    this.target = new Float32Array(n * 3);
    this.wall = new Float32Array(n * 3);
    this.wallN = new Float32Array(n * 3);
    this.restP = new Float32Array(n * 3);
    this.restS = new Float32Array(n * 3);
    this.restN = new Float32Array(n * 3);
    this.bi = new Uint8Array(n * 4);
    this.bw = new Float32Array(n * 4);
    this.reach = new Float32Array(n);
    this.hold = new Float32Array(n);
    this.free = new Uint8Array(n);
    this.legSide = new Int8Array(n);
    this.ceiling = new Float32Array(n).fill(1);
    this.tris = Uint32Array.from(mesh.tris);
    this.gap = Float32Array.from(mesh.v, (v) => 0.0025 + pat.fabric.thick * 0.5 + (v.under > 0 ? v.under + 0.003 : 0));
    this.bendK = 0.04 + pat.fabric.stiff * 0.5;
    this.drag = pat.fabric.name === 'silk' ? 2.6 : pat.fabric.stiff > 0.5 ? 0.9 : 1.6;

    const waistY = body.head('spine04').y;
    const top = Math.max(...mesh.v.map((v) => v.s[1]));
    mesh.v.forEach((v, i) => {
      this.restP.set(v.p, i * 3);
      this.restS.set(v.s, i * 3);
      this.restN.set(v.n, i * 3);
      const list = [...v.bones].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = list.reduce((s, x) => s + x[1], 0) || 1;
      list.forEach(([b, w], k) => {
        this.bi[i * 4 + k] = b;
        this.bw[i * 4 + k] = w / sum;
      });
      const room = Math.hypot(v.p[0] - v.s[0], v.p[1] - v.s[1], v.p[2] - v.s[2]);
      const L = pat.loose;
      let reach = 0.003 + room * 0.7 + L * 0.012;
      if (v.arm > 0.5) reach += L * 0.02 * Math.min(1, Math.max(0, v.a) / Math.max(0.5, pat.sleeve));
      else if (pat.kind !== 'bottom') reach += (top - v.s[1]) * 0.09 * (0.25 + L);
      if (pat.tucked) reach = 0.003 + Math.min(reach, Math.max(0, v.s[1] - waistY) * 0.12);
      if ((pat.kind === 'bottom' || pat.kind === 'jumpsuit') && v.l > 0.15 && v.arm < 0.3) {
        reach += (pat.leg === 'skinny' ? 0.004 : 0.03 * (0.5 + L)) * Math.min(1, v.l) + (pat.leg === 'wide' || pat.leg === 'flare' ? 0.06 * Math.max(0, v.l - 0.6) : 0);
        if (v.l < 0.95) this.legSide[i] = Math.abs(v.s[0]) > 0.02 ? v.side : 0;
      }
      if (v.edge & EDGE.front) reach += 0.012;
      if (v.hang > 0) {
        // Carries on from the cloth above, or that would sag over this and bunch up.
        reach = Math.max(0.02, reach) + v.hang * (0.16 + pat.flare * 0.32) + (pat.front === 'open' ? v.hang * 0.1 : 0);
        this.free[i] = 1;
      }
      // Seams that carry the weight stay where the body holds them.
      const pinned = v.edge & EDGE.waist || (v.edge & EDGE.neck && pat.front !== 'open') || (pat.neckline === 'strapless' && v.edge & EDGE.neck);
      const nearTop = pat.kind === 'bottom' || pat.kind === 'skirt' ? Math.max(0, 1 - (top - v.s[1]) / 0.05) : 0;
      if (pinned) reach = 0.0008;
      else if (nearTop) reach *= 1 - nearTop * 0.85;
      const snug = v.edge & EDGE.sleeve && pat.sleeve > 1.6 && pat.ribbed;
      if (snug || (v.edge & EDGE.leg && pat.leg === 'jogger')) reach = 0.006;
      if (v.trim) reach = v.trim === Trim.Hood ? 0.004 + v.across * 0.008 : 0.0025;
      this.reach[i] = reach;
      if (v.trim) this.free[i] = 2;
      this.hold[i] = (0.006 + pat.fabric.stiff * 0.05) * (v.hang > 0 ? 0.35 * (1 - v.hang * 0.7) : 1) + (1 - Math.min(1, L * 1.4)) * 0.03 + (v.arm > 0.5 ? 0.02 : 0);
    });

    const edges = new Map<number, number[]>();
    const T = mesh.tris;
    for (let i = 0; i < T.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const a = T[i + k];
        const b = T[i + ((k + 1) % 3)];
        const c = T[i + ((k + 2) % 3)];
        const key = a < b ? a * 1e6 + b : b * 1e6 + a;
        const e = edges.get(key);
        if (e) e.push(c);
        else edges.set(key, [a, b, c]);
      }
    }
    const E: number[] = [];
    const B: number[] = [];
    for (const e of edges.values()) {
      E.push(e[0], e[1]);
      if (e.length > 3) B.push(e[2], e[3]);
    }
    this.edges = Uint32Array.from(E);
    this.bends = Uint32Array.from(B);
    const dist = (a: number, b: number) =>
      Math.hypot(this.restP[a * 3] - this.restP[b * 3], this.restP[a * 3 + 1] - this.restP[b * 3 + 1], this.restP[a * 3 + 2] - this.restP[b * 3 + 2]);
    // A touch of extra cloth is what lets soft fabrics fold instead of looking inflated.
    const slack = pat.loose < 0.08 ? 1 : 1 + (1 - pat.fabric.stiff) * 0.018 * Math.min(1, pat.loose * 2);
    this.len = Float32Array.from({ length: E.length / 2 }, (_, i) => dist(E[i * 2], E[i * 2 + 1]) * slack);
    this.bendLen = Float32Array.from({ length: B.length / 2 }, (_, i) => dist(B[i * 2], B[i * 2 + 1]) * slack);

    this.capsules = mesh.v.some((v) => v.hang > 0) ? legCapsules(body, 0.017 + (pat.layer === 2 ? legRoom : 0)) : [];
    // Trims are added last, so indices into the cloth proper line up.
    const cloth = mesh.v.filter((v) => !v.trim);
    mesh.v.forEach((v, i) => {
      if (v.trim) this.trims.push({ i, on: nearest(cloth, v.p, 5) });
    });
    const leaves = mesh.v.reduce((m, v) => (v.hang > 0 ? Math.max(m, v.p[1]) : m), -Infinity);
    this.ease = Float32Array.from(mesh.v, (v) => {
      if (v.hang <= 0) return 0;
      const t = Math.min(1, (leaves - v.p[1]) / 0.16);
      return 0.032 * (1 - t * t * (3 - 2 * t));
    });
    this.reset();
  }

  setRig(rig: Rig): void {
    this.rig = rig;
  }

  /** Caps outward movement so this layer stays inside the one above. */
  keepUnder(mesh: Mesh): void {
    mesh.v.forEach((v, i) => {
      if (v.hang > 0 || v.trim) return;
      const off = (v.p[0] - v.s[0]) * v.n[0] + (v.p[1] - v.s[1]) * v.n[1] + (v.p[2] - v.s[2]) * v.n[2];
      this.ceiling[i] = Math.max(this.gap[i] + 0.0005, Math.max(0, off) + 0.002);
    });
  }

  reset(): void {
    this.skin();
    this.pos.set(this.target);
    this.prev.set(this.target);
    this.updateNormals();
  }

  private skin(): void {
    const { m } = this.rig;
    const { bi, bw, restP, restS, restN, target, wall, wallN } = this;
    for (let i = 0, o = 0, k = 0; i < this.count; i++, o += 3, k += 4) {
      let a0 = 0, a1 = 0, a2 = 0, a3 = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, c0 = 0, c1 = 0, c2 = 0, c3 = 0;
      for (let j = 0; j < 4; j++) {
        const w = bw[k + j];
        if (w === 0) break;
        const e = bi[k + j] * 12;
        a0 += m[e] * w; a1 += m[e + 1] * w; a2 += m[e + 2] * w; a3 += m[e + 3] * w;
        b0 += m[e + 4] * w; b1 += m[e + 5] * w; b2 += m[e + 6] * w; b3 += m[e + 7] * w;
        c0 += m[e + 8] * w; c1 += m[e + 9] * w; c2 += m[e + 10] * w; c3 += m[e + 11] * w;
      }
      let x = restP[o], y = restP[o + 1], z = restP[o + 2];
      target[o] = a0 * x + a1 * y + a2 * z + a3;
      target[o + 1] = b0 * x + b1 * y + b2 * z + b3;
      target[o + 2] = c0 * x + c1 * y + c2 * z + c3;
      x = restS[o]; y = restS[o + 1]; z = restS[o + 2];
      wall[o] = a0 * x + a1 * y + a2 * z + a3;
      wall[o + 1] = b0 * x + b1 * y + b2 * z + b3;
      wall[o + 2] = c0 * x + c1 * y + c2 * z + c3;
      x = restN[o]; y = restN[o + 1]; z = restN[o + 2];
      const nx = a0 * x + a1 * y + a2 * z, ny = b0 * x + b1 * y + b2 * z, nz = c0 * x + c1 * y + c2 * z;
      const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      wallN[o] = nx * l; wallN[o + 1] = ny * l; wallN[o + 2] = nz * l;
    }
  }

  step(dt: number, air: Air, substeps: number, iterations: number): void {
    this.skin();
    const { pos, prev, target, count, hold, normal } = this;
    this.clock += dt;
    const h = dt / substeps;
    const g = -9.81 * h * h;
    const damp = Math.exp(-h * this.drag);
    const push = h * h * (this.pat.fabric.name === 'silk' ? 34 : this.pat.fabric.stiff > 0.5 ? 9 : 20);
    const gust = 0.5 + 0.5 * Math.sin(this.clock * 1.3) * Math.sin(this.clock * 0.71 + 1);
    for (const c of this.capsules) c.update(this.rig);
    for (let s = 0; s < substeps; s++) {
      for (let i = 0, o = 0; i < count; i++, o += 3) {
        const x = pos[o], y = pos[o + 1], z = pos[o + 2];
        let vx = (x - prev[o]) * damp, vy = (y - prev[o + 1]) * damp, vz = (z - prev[o + 2]) * damp;
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > 0.0016) {
          const k = 0.04 / Math.sqrt(v2);
          vx *= k; vy *= k; vz *= k;
        }
        // Air pushes along the surface normal, so panels billow and swing.
        const flutter = 1 + 0.6 * Math.sin(this.clock * 5.1 + y * 14 + x * 9) * gust;
        const rel = (air.x * normal[o] + air.y * normal[o + 1] + air.z * normal[o + 2]) * push * 0.05 * flutter;
        prev[o] = x; prev[o + 1] = y; prev[o + 2] = z;
        const k = hold[i];
        pos[o] = x + vx + normal[o] * rel + (target[o] - x) * k;
        pos[o + 1] = y + vy + g + normal[o + 1] * rel + (target[o + 1] - y) * k;
        pos[o + 2] = z + vz + normal[o + 2] * rel + (target[o + 2] - z) * k;
      }
      for (let it = 0; it < iterations; it++) {
        this.solveEdges();
        if (it === 0) this.solveBends();
        this.solveBody();
      }
    }
    this.carryTrims();
    this.updateNormals();
  }

  /** Collars move exactly as the cloth under them does, so it never pokes through. */
  private carryTrims(): void {
    const { pos, prev, target } = this;
    for (const { i, on } of this.trims) {
      for (let a = 0; a < 3; a++) {
        let moved = 0;
        for (const [j, w] of on) moved += (pos[j * 3 + a] - target[j * 3 + a]) * w;
        pos[i * 3 + a] = prev[i * 3 + a] = target[i * 3 + a] + moved;
      }
    }
  }

  private solveEdges(): void {
    const { pos, edges, len } = this;
    const allow = 1 + this.pat.fabric.stretch * 0.5;
    const squash = 0.12 + this.pat.fabric.stiff * 0.5;
    for (let i = 0, e = 0; i < len.length; i++, e += 2) {
      const a = edges[e] * 3, b = edges[e + 1] * 3;
      const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const r = len[i];
      let k: number;
      if (d > r * allow) k = ((d - r * allow) / d) * 0.5;
      else if (d < r) k = ((d - r) / d) * 0.5 * squash;
      else continue;
      pos[a] += dx * k; pos[a + 1] += dy * k; pos[a + 2] += dz * k;
      pos[b] -= dx * k; pos[b + 1] -= dy * k; pos[b + 2] -= dz * k;
    }
  }

  private solveBends(): void {
    const { pos, bends, bendLen, bendK } = this;
    for (let i = 0, e = 0; i < bendLen.length; i++, e += 2) {
      const a = bends[e] * 3, b = bends[e + 1] * 3;
      const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      if (d >= bendLen[i]) continue;
      const k = ((d - bendLen[i]) / d) * 0.5 * bendK;
      pos[a] += dx * k; pos[a + 1] += dy * k; pos[a + 2] += dz * k;
      pos[b] -= dx * k; pos[b + 1] -= dy * k; pos[b + 2] -= dz * k;
    }
  }

  private solveBody(): void {
    const { pos, target, wall, wallN, reach, free, gap, ceiling, legSide, capsules, ease, count } = this;
    const root = this.rig.p[0];
    const q = this.rig.m;
    // Body's sideways axis, from the root bone's rotation.
    const lx = q[0], ly = q[4], lz = q[8];
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      let x = pos[o], y = pos[o + 1], z = pos[o + 2];
      const dx = x - target[o], dy = y - target[o + 1], dz = z - target[o + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      const R = reach[i];
      if (d2 > R * R) {
        const k = R / Math.sqrt(d2);
        x = target[o] + dx * k; y = target[o + 1] + dy * k; z = target[o + 2] + dz * k;
      }
      if (free[i] === 2) {
        // Collars and hoods simply ride on the shoulders.
      } else if (free[i]) {
        for (let c = 0; c < capsules.length; c++) {
          const C = capsules[c];
          const t0 = (x - C.ax) * C.dx + (y - C.ay) * C.dy + (z - C.az) * C.dz;
          const t = t0 < 0 ? 0 : t0 > C.len ? C.len : t0;
          const px = x - C.ax - C.dx * t, py = y - C.ay - C.dy * t, pz = z - C.az - C.dz * t;
          const r = C.r0 + (C.r1 - C.r0) * (t / C.len) - ease[i];
          const l2 = px * px + py * py + pz * pz;
          if (l2 < r * r) {
            const k = r / (Math.sqrt(l2) || 1e-6) - 1;
            x += px * k; y += py * k; z += pz * k;
          }
        }
      } else {
        const nx = wallN[o], ny = wallN[o + 1], nz = wallN[o + 2];
        const h = (x - wall[o]) * nx + (y - wall[o + 1]) * ny + (z - wall[o + 2]) * nz;
        const g = gap[i];
        const lim = h < g ? g - h : h > ceiling[i] ? ceiling[i] - h : 0;
        if (lim !== 0) {
          x += nx * lim; y += ny * lim; z += nz * lim;
        }
        if (legSide[i] !== 0) {
          const s = ((x - root.x) * lx + (y - root.y) * ly + (z - root.z) * lz) * legSide[i];
          if (s < 0.003) {
            const k = (0.003 - s) * legSide[i];
            x += lx * k; y += ly * k; z += lz * k;
          }
        }
      }
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
    }
  }

  updateNormals(): void {
    const { pos, normal, tris } = this;
    normal.fill(0);
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      normal[a] += nx; normal[a + 1] += ny; normal[a + 2] += nz;
      normal[b] += nx; normal[b + 1] += ny; normal[b + 2] += nz;
      normal[c] += nx; normal[c + 1] += ny; normal[c + 2] += nz;
    }
    for (let i = 0; i < normal.length; i += 3) {
      const l = 1 / (Math.sqrt(normal[i] * normal[i] + normal[i + 1] * normal[i + 1] + normal[i + 2] * normal[i + 2]) || 1);
      normal[i] *= l; normal[i + 1] *= l; normal[i + 2] *= l;
    }
  }
}

/** A rounded limb segment, fixed to one bone. */
class Capsule {
  ax = 0; ay = 0; az = 0; dx = 0; dy = 1; dz = 0; len = 1;
  constructor(private bone: number, private p0: number[], private p1: number[], readonly r0: number, readonly r1: number) {}
  update(rig: Rig): void {
    const { m } = rig;
    const e = this.bone * 12;
    const at = (p: number[], r: number) => m[e + r] * p[0] + m[e + r + 1] * p[1] + m[e + r + 2] * p[2] + m[e + r + 3];
    this.ax = at(this.p0, 0); this.ay = at(this.p0, 4); this.az = at(this.p0, 8);
    const x = at(this.p1, 0) - this.ax, y = at(this.p1, 4) - this.ay, z = at(this.p1, 8) - this.az;
    this.len = Math.hypot(x, y, z) || 1e-6;
    this.dx = x / this.len; this.dy = y / this.len; this.dz = z / this.len;
  }
}

/** Fits capsules to the actual thighs and calves, which sit off the bone line on fuller bodies. */
function legCapsules(body: ResolvedBody, pad: number): Capsule[] {
  const skin = body.positions('body');
  const slice = (bone: string, y: number): { p: number[]; r: number } => {
    const c = body.head(bone);
    const side = Math.sign(c.x);
    const pts: number[] = [];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < skin.length; i += 3) {
      const x = skin[i], z = skin[i + 2];
      if (x * side < 0.004 || Math.abs(skin[i + 1] - y) > 0.012 || Math.abs(x - c.x) > 0.16) continue;
      pts.push(x, z);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    if (!pts.length) return { p: [c.x, y, c.z], r: 0.05 };
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    let sum = 0, far = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const d = Math.hypot(pts[i] - cx, pts[i + 1] - cz);
      sum += d;
      far = Math.max(far, d);
    }
    // Between the average and the widest point: covers the thigh without bulging.
    return { p: [cx, y, cz], r: (sum / (pts.length / 2)) * 0.4 + far * 0.6 };
  };
  const out: Capsule[] = [];
  for (const S of ['L', 'R']) {
    const [h, k, f] = [`upperleg01.${S}`, `lowerleg01.${S}`, `foot.${S}`];
    const hy = body.head(h).y, ky = body.head(k).y, fy = body.head(f).y;
    const down = (t: number) => hy + (ky - hy) * t;
    const top = slice(h, down(0.26));
    const mid = slice(h, down(0.6));
    const knee = slice(k, ky);
    const calf = slice(k, ky * 0.7 + fy * 0.3);
    const ankle = slice(f, fy + 0.02);
    // Carry the widest part up to the hip, where slices would run into the pelvis.
    const hip = [top.p[0], down(0.08), top.p[2]];
    const [up, low] = [body.boneIndex[h], body.boneIndex[k]];
    out.push(new Capsule(up, hip, top.p, top.r + pad, top.r + pad));
    out.push(new Capsule(up, top.p, mid.p, top.r + pad, mid.r + pad));
    out.push(new Capsule(up, mid.p, knee.p, mid.r + pad, knee.r + pad));
    out.push(new Capsule(low, knee.p, calf.p, knee.r + pad, calf.r + pad));
    out.push(new Capsule(low, calf.p, ankle.p, calf.r + pad, ankle.r + pad));
  }
  return out;
}
