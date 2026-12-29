import * as THREE from 'three';

import raw from './data/body.json';

/** Body-shape controls exposed to the app. All are plain sliders. */
export type BodyShape = {
  /** 0 = feminine, 1 = masculine. */
  build: number;
  /** -1 slim .. 1 full. */
  weight: number;
  /** 0 .. 1. */
  muscle: number;
  /** -1 shorter .. 1 taller. */
  height: number;
};

export const DEFAULT_SHAPE: BodyShape = { build: 0.5, weight: -0.2, muscle: 0.25, height: 0 };

type ShapeKey = 'f' | 'fHeavy' | 'fSlim' | 'fMuscle' | 'm' | 'mHeavy' | 'mSlim' | 'mMuscle';
type RawPiece = {
  count: number;
  index: string;
  shapes: Record<ShapeKey, string>;
  skinIndex: string;
  skinWeight: string;
  lips?: string;
  blink?: { at: string; by: string };
};
type RawBody = {
  quant: number;
  bones: {
    name: string;
    parent: number;
    head: Record<ShapeKey, number[]>;
    tail: Record<ShapeKey, number[]>;
  }[];
  pieces: Record<string, RawPiece>;
};
const DATA = raw as unknown as RawBody;

function bytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export type Piece = {
  count: number;
  index: Uint16Array;
  shapes: Record<ShapeKey, Int16Array>;
  skinIndex: Uint8Array;
  skinWeight: Uint8Array;
  lips?: Uint8Array;
  /** Offsets in metres that close the eyes. */
  blink?: Float32Array;
};

const pieceCache = new Map<string, Piece>();
export function getPiece(name: string): Piece {
  let p = pieceCache.get(name);
  if (!p) {
    const r = DATA.pieces[name];
    const shapes = {} as Record<ShapeKey, Int16Array>;
    for (const k of Object.keys(r.shapes) as ShapeKey[]) shapes[k] = new Int16Array(bytes(r.shapes[k]).buffer);
    p = {
      count: r.count,
      index: new Uint16Array(bytes(r.index).buffer),
      shapes,
      skinIndex: bytes(r.skinIndex),
      skinWeight: bytes(r.skinWeight),
      lips: r.lips ? bytes(r.lips) : undefined,
    };
    if (r.blink) {
      const at = new Uint16Array(bytes(r.blink.at).buffer);
      const by = new Int16Array(bytes(r.blink.by).buffer);
      p.blink = new Float32Array(r.count * 3);
      at.forEach((v, i) => {
        for (let a = 0; a < 3; a++) p!.blink![v * 3 + a] = by[i * 3 + a] / DATA.quant;
      });
    }
    pieceCache.set(name, p);
  }
  return p;
}

function shapeWeights(s: BodyShape): Record<ShapeKey, number> {
  const g = Math.min(1, Math.max(0, s.build));
  const up = Math.max(0, s.weight) * 0.75;
  const down = Math.max(0, -s.weight) * 0.75;
  const mus = Math.min(1, Math.max(0, s.muscle)) * 0.7;
  const base = 1 - up - down - mus;
  return {
    f: (1 - g) * base,
    fHeavy: (1 - g) * up,
    fSlim: (1 - g) * down,
    fMuscle: (1 - g) * mus,
    m: g * base,
    mHeavy: g * up,
    mSlim: g * down,
    mMuscle: g * mus,
  };
}

export type BoneDef = { name: string; parent: number; head: THREE.Vector3; tail: THREE.Vector3 };

/** A body resolved for one set of sliders: rest pose geometry plus rig. */
export class ResolvedBody {
  readonly bones: BoneDef[];
  readonly boneIndex: Record<string, number>;
  readonly height: number;
  private readonly w: Record<ShapeKey, number>;
  private readonly scale: number;
  private readonly floor: number;

  constructor(readonly shape: BodyShape) {
    this.w = shapeWeights(shape);
    this.scale = 1 + Math.min(1, Math.max(-1, shape.height)) * 0.07;
    this.floor = 0;
    const p = this.positions('body');
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 1; i < p.length; i += 3) {
      if (p[i] < lo) lo = p[i];
      if (p[i] > hi) hi = p[i];
    }
    this.floor = lo;
    this.height = hi - lo;
    this.bones = DATA.bones.map((b) => ({
      name: b.name,
      parent: b.parent,
      head: this.point(b.head),
      tail: this.point(b.tail),
    }));
    this.boneIndex = Object.fromEntries(this.bones.map((b, i) => [b.name, i]));
  }

  private point(set: Record<ShapeKey, number[]>): THREE.Vector3 {
    const v = [0, 0, 0];
    for (const k of Object.keys(this.w) as ShapeKey[]) for (let a = 0; a < 3; a++) v[a] += set[k][a] * this.w[k];
    return new THREE.Vector3(v[0] * this.scale, v[1] * this.scale - this.floor, v[2] * this.scale);
  }

  positions(piece: string): Float32Array {
    const p = getPiece(piece);
    const out = new Float32Array(p.count * 3);
    for (const k of Object.keys(this.w) as ShapeKey[]) {
      const w = (this.w[k] * this.scale) / DATA.quant;
      if (w === 0) continue;
      const s = p.shapes[k];
      for (let i = 0; i < out.length; i++) out[i] += s[i] * w;
    }
    if (this.floor) for (let i = 1; i < out.length; i += 3) out[i] -= this.floor;
    return out;
  }

  head(name: string): THREE.Vector3 {
    return this.bones[this.boneIndex[name]].head;
  }

  tail(name: string): THREE.Vector3 {
    return this.bones[this.boneIndex[name]].tail;
  }
}

export function computeNormals(pos: Float32Array, index: ArrayLike<number>, out: Float32Array): void {
  out.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    out[a] += nx;
    out[a + 1] += ny;
    out[a + 2] += nz;
    out[b] += nx;
    out[b + 1] += ny;
    out[b + 2] += nz;
    out[c] += nx;
    out[c + 1] += ny;
    out[c + 2] += nz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= l;
    out[i + 1] /= l;
    out[i + 2] /= l;
  }
}

/**
 * World-space skeleton. Every bone rests with an identity rotation, so a pose
 * is just "where should this segment point", which keeps the motion code
 * independent of the body sliders.
 */
export class Rig {
  readonly skeleton: THREE.Skeleton;
  readonly q: THREE.Quaternion[];
  readonly p: THREE.Vector3[];
  /** 3x4 skinning matrices (row major), rest position -> world. */
  readonly m: Float32Array;

  constructor(readonly body: ResolvedBody) {
    const bones = body.bones.map(() => {
      const b = new THREE.Bone();
      b.matrixAutoUpdate = false;
      b.matrixWorldAutoUpdate = false;
      return b;
    });
    const inverses = body.bones.map((b) => new THREE.Matrix4().makeTranslation(-b.head.x, -b.head.y, -b.head.z));
    this.skeleton = new THREE.Skeleton(bones, inverses);
    this.q = body.bones.map(() => new THREE.Quaternion());
    this.p = body.bones.map((b) => b.head.clone());
    this.m = new Float32Array(body.bones.length * 12);
    this.commit();
  }

  index(name: string): number {
    return this.body.boneIndex[name];
  }

  /** Places a bone from its parent's current transform and sets its world rotation. */
  set(i: number, world: THREE.Quaternion): void {
    this.place(i);
    this.q[i].copy(world);
  }

  /** Like `set`, but the rotation is relative to the parent. */
  rotate(i: number, local: THREE.Quaternion): void {
    this.place(i);
    const parent = this.body.bones[i].parent;
    if (parent < 0) this.q[i].copy(local);
    else this.q[i].copy(this.q[parent]).multiply(local);
  }

  place(i: number): void {
    const def = this.body.bones[i];
    if (def.parent < 0) return;
    const parent = this.body.bones[def.parent];
    this.p[i].copy(def.head).sub(parent.head).applyQuaternion(this.q[def.parent]).add(this.p[def.parent]);
  }

  commit(): void {
    const e = this.m;
    for (let i = 0; i < this.q.length; i++) {
      const { x, y, z, w } = this.q[i];
      const h = this.body.bones[i].head;
      const o = i * 12;
      const r00 = 1 - 2 * (y * y + z * z);
      const r01 = 2 * (x * y - z * w);
      const r02 = 2 * (x * z + y * w);
      const r10 = 2 * (x * y + z * w);
      const r11 = 1 - 2 * (x * x + z * z);
      const r12 = 2 * (y * z - x * w);
      const r20 = 2 * (x * z - y * w);
      const r21 = 2 * (y * z + x * w);
      const r22 = 1 - 2 * (x * x + y * y);
      const p = this.p[i];
      e[o] = r00;
      e[o + 1] = r01;
      e[o + 2] = r02;
      e[o + 3] = p.x - (r00 * h.x + r01 * h.y + r02 * h.z);
      e[o + 4] = r10;
      e[o + 5] = r11;
      e[o + 6] = r12;
      e[o + 7] = p.y - (r10 * h.x + r11 * h.y + r12 * h.z);
      e[o + 8] = r20;
      e[o + 9] = r21;
      e[o + 10] = r22;
      e[o + 11] = p.z - (r20 * h.x + r21 * h.y + r22 * h.z);
      this.skeleton.bones[i].matrixWorld.set(
        r00, r01, r02, p.x,
        r10, r11, r12, p.y,
        r20, r21, r22, p.z,
        0, 0, 0, 1,
      );
    }
  }
}
