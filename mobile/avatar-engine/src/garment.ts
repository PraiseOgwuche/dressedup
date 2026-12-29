import * as THREE from 'three';

import { Rig } from './body';
import { Air, Cloth } from './cloth';
import { canvasTexture, fabricMaterial } from './fabric';
import { Dressform, EDGE, Mesh, Trim, Vtx, boundary, buildPattern } from './pattern';
import { PhotoRead, SleeveMap, drawnSwatch, readPhoto } from './photo';
import { ClothPattern, ItemInput } from './spec';

export type Dressing = { form: Dressform; rig: Rig; worn: Float32Array; renderer: THREE.WebGLRenderer; photo: HTMLImageElement | null; legRoom: number };

const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const ALL_OVER = new Set(['striped', 'plaid', 'checked', 'floral', 'polka-dot', 'animal-print', 'camo']);

type Flat = {
  /** Metres from the front (or back) centre line, and the half width there. */
  x: number;
  half: number;
  y: number;
  front: boolean;
  zone: 'torso' | 'arm' | 'leg' | 'trim';
};

/** A simulated piece of clothing: pattern + cloth + what is drawn. */
export class Garment {
  readonly group = new THREE.Group();
  readonly mesh: Mesh;
  readonly cloth: Cloth;
  readonly read: PhotoRead | null;
  /** True when the item's own photo is on the front, not just its fabric. */
  readonly mapped: boolean;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly source: Uint32Array;
  private readonly drawPos: Float32Array;
  private readonly drawNor: Float32Array;

  constructor(readonly item: ItemInput, readonly pattern: ClothPattern, ctx: Dressing) {
    const legs = pattern.kind === 'bottom';
    this.read = ctx.photo ? readPhoto(ctx.photo, legs ? 'legs' : pattern.kind === 'skirt' ? 'skirt' : 'upper', ALL_OVER.has(item.pattern ?? '')) : null;
    const view = item.cut?.view;
    this.mapped = !!this.read?.mappable && view !== 'worn' && view !== 'folded' && view !== 'angled' && pattern.kind !== 'jumpsuit';

    // The photo already shows its own collar on the front; only the back needs building.
    pattern.photoCollar = this.mapped && (pattern.collar === 'shirt' || pattern.collar === 'polo');
    this.mesh = buildPattern(ctx.form, pattern, ctx.worn);
    this.cloth = new Cloth(this.mesh, pattern, ctx.form.body, ctx.rig, ctx.legRoom);

    const map = new Unwrap(ctx.form, this.mesh, pattern, this.read, this.mapped, ALL_OVER.has(item.pattern ?? ''));
    const { index, source, uv, cloth, photoCount } = map.run();
    this.source = source;
    this.drawPos = new Float32Array(source.length * 3);
    this.drawNor = new Float32Array(source.length * 3);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.drawPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(this.drawNor, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geometry.setAttribute('aCloth', new THREE.BufferAttribute(cloth, 4));
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.geometry.addGroup(0, photoCount, 0);
    this.geometry.addGroup(photoCount, index.length - photoCount, 1);

    const useSwatch = this.read && view !== 'worn';
    const swatch = useSwatch ? this.read!.swatch : drawnSwatch(item.color ?? this.read?.colors.main ?? '#8a8a8a', item.secondaryColor, item.pattern);
    const plain = canvasTexture(swatch, ctx.renderer, !!useSwatch);
    if (!useSwatch) plain.wrapS = plain.wrapT = THREE.RepeatWrapping;
    const fabric = fabricMaterial(plain, null, pattern.fabric);
    const front = this.mapped ? fabricMaterial(canvasTexture(this.read!.photo, ctx.renderer, false), null, pattern.fabric, { baked: true }) : fabric;
    const m = new THREE.Mesh(this.geometry, [front, fabric]);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    this.group.add(m);
    this.sync();
  }

  step(dt: number, air: Air, substeps: number, iterations: number): void {
    this.cloth.step(dt, air, substeps, iterations);
    this.sync();
  }

  sync(): void {
    const { source, drawPos, drawNor } = this;
    const { pos, normal } = this.cloth;
    for (let i = 0, o = 0; i < source.length; i++, o += 3) {
      const p = source[i] * 3;
      drawPos[o] = pos[p];
      drawPos[o + 1] = pos[p + 1];
      drawPos[o + 2] = pos[p + 2];
      drawNor[o] = normal[p];
      drawNor[o + 1] = normal[p + 1];
      drawNor[o + 2] = normal[p + 2];
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.group.traverse((o) => {
      const mats = (o as THREE.Mesh).material;
      if (!mats) return;
      for (const m of Array.isArray(mats) ? mats : [mats]) {
        (m as THREE.MeshPhysicalMaterial).map?.dispose();
        m.dispose();
      }
    });
  }
}

/** Lays the sewn shape flat again so the photo can be matched to it. */
class Unwrap {
  private readonly halfByRow = new Map<number, { f: number; b: number }>();
  private readonly legHalf = new Map<string, number>();
  private readonly axisZ: (y: number) => number;
  private readonly top: number;
  private readonly bottom: number;
  private readonly shoulderY: number;
  private readonly chestHalf: number;
  private readonly hemDist: Float32Array;

  constructor(
    private readonly form: Dressform,
    private readonly mesh: Mesh,
    private readonly pat: ClothPattern,
    private readonly read: PhotoRead | null,
    private readonly mapped: boolean,
    private readonly allOver: boolean,
  ) {
    const body = mesh.v.filter((v) => !v.trim);
    this.top = Math.max(...body.map((v) => v.p[1]));
    this.bottom = Math.min(...body.map((v) => v.p[1]));
    const z = new Map<number, [number, number]>();
    for (const v of body) {
      if (v.arm > 0.4) continue;
      const r = Math.round(v.p[1] / 0.02);
      const e = z.get(r) ?? [Infinity, -Infinity];
      z.set(r, [Math.min(e[0], v.p[2]), Math.max(e[1], v.p[2])]);
    }
    const mid = (r: number) => {
      const e = z.get(r);
      return e ? (e[0] + e[1]) / 2 : null;
    };
    this.axisZ = (y) => {
      const r = Math.round(y / 0.02);
      for (let d = 0; d < 12; d++) {
        const a = mid(r + d) ?? mid(r - d);
        if (a !== null) return a;
      }
      return 0;
    };
    // Flat width at each height = distance walked round the cloth to the side seam.
    for (const v of body) {
      if (v.arm > 0.45) continue;
      const f = this.torso(v);
      const r = Math.round(v.p[1] / 0.02);
      const e = this.halfByRow.get(r) ?? { f: 0, b: 0 };
      if (f.front) e.f = Math.max(e.f, Math.abs(f.x));
      else e.b = Math.max(e.b, Math.abs(f.x));
      this.halfByRow.set(r, e);
    }
    // Even out the measured widths; stripes show the slightest step.
    for (let pass = 0; pass < 3; pass++) {
      const was = new Map(this.halfByRow);
      for (const [r, e] of was) {
        const list = [was.get(r - 2), was.get(r - 1), e, was.get(r + 1), was.get(r + 2)].filter((q): q is { f: number; b: number } => !!q);
        this.halfByRow.set(r, { f: list.reduce((s, q) => s + q.f, 0) / list.length, b: list.reduce((s, q) => s + q.b, 0) / list.length });
      }
    }
    this.chestHalf = this.half(form.marks.armpitY - 0.075, true);
    let ridge = -Infinity;
    for (const v of body) if (Math.abs(Math.abs(v.p[0]) - this.chestHalf * 0.42) < 0.02 && v.arm < 0.4) ridge = Math.max(ridge, v.p[1]);
    this.shoulderY = Number.isFinite(ridge) ? ridge : this.top;
    this.hemDist = this.measureHems();
  }

  private torso(v: Vtx): { x: number; front: boolean } {
    const z = v.p[2] - this.axisZ(v.p[1]);
    const front = z >= 0;
    const th = Math.atan2(v.p[0], Math.abs(z));
    const r = Math.hypot(v.p[0], z);
    return { x: th * r * 0.96, front };
  }

  private half(y: number, front: boolean): number {
    const r = y / 0.02;
    const lo = this.halfByRow.get(Math.floor(r)) ?? this.halfByRow.get(Math.ceil(r));
    const hi = this.halfByRow.get(Math.ceil(r)) ?? lo;
    if (!lo || !hi) return this.chestHalf || 0.25;
    return front ? lerp(lo.f, hi.f, r - Math.floor(r)) : lerp(lo.b, hi.b, r - Math.floor(r));
  }

  private measureHems(): Float32Array {
    const out = new Float32Array(this.mesh.v.length).fill(1);
    const pts: Vtx[] = [];
    for (const v of this.mesh.v) if (v.edge & (EDGE.hem | EDGE.sleeve | EDGE.leg | EDGE.waist)) pts.push(v);
    this.mesh.v.forEach((v, i) => {
      let d = 1;
      for (const q of pts) {
        const e = (q.p[0] - v.p[0]) ** 2 + (q.p[1] - v.p[1]) ** 2 + (q.p[2] - v.p[2]) ** 2;
        if (e < d) d = e;
      }
      out[i] = Math.sqrt(d);
    });
    return out;
  }

  /** Every corner of a triangle is flattened as the same body part, so seams stay clean. */
  private zoneOf(t: Vtx[]): Flat['zone'] {
    if (t.some((v) => v.trim)) return 'trim';
    if (t.filter((v) => v.arm > 0.5).length >= 2) return 'arm';
    const legs = this.pat.kind === 'bottom' || this.pat.kind === 'jumpsuit';
    return legs && t.filter((v) => v.p[1] < this.form.marks.crotchY + 0.005).length >= 2 ? 'leg' : 'torso';
  }

  private flat(v: Vtx, front: boolean, zone: Flat['zone']): Flat {
    if (zone === 'trim') {
      const a = Math.atan2(v.p[0], v.p[2] - this.form.marks.neckZ);
      return { x: a * 0.09, half: 0.28, y: v.across * 0.09, front, zone: 'trim' };
    }
    if (zone === 'arm') {
      const ax = this.form.armAxis(v);
      const d = new THREE.Vector3(...v.p).sub(ax);
      const r = d.length();
      // Up the arm's outer edge is one side of the flattened sleeve, inner the other.
      const across = d.y * 0.77 + d.x * v.side * 0.64;
      const th = Math.asin(clamp(across / (r || 1), -1, 1));
      return { x: th * r, half: (Math.PI / 2) * r, y: v.a, front, zone: 'arm' };
    }
    if (zone === 'leg') {
      const ax = this.form.legAxis(v.side, v.s[1]);
      const dx = v.p[0] - ax.x;
      const dz = v.p[2] - ax.z;
      const r = Math.hypot(dx, dz);
      return { x: Math.asin(clamp(dx / (r || 1), -1, 1)) * r, half: (Math.PI / 2) * r, y: v.p[1], front, zone: 'leg' };
    }
    const t = this.torso(v);
    const half = this.half(v.p[1], front);
    return { x: t.front === front ? t.x : Math.sign(t.x) * half, half, y: v.p[1], front, zone: 'torso' };
  }

  private isFront(v: Vtx): boolean {
    if (v.arm > 0.5) return v.p[2] >= this.form.armAxis(v).z;
    const legs = this.pat.kind === 'bottom' || this.pat.kind === 'jumpsuit';
    if (legs && v.p[1] < this.form.marks.crotchY + 0.005) return v.p[2] >= this.form.legAxis(v.side, v.s[1]).z;
    return v.p[2] >= this.axisZ(v.p[1]);
  }

  /** Photo pixel for a flattened point, or null when the photo cannot cover it. */
  private pixel(v: Vtx, f: Flat): [number, number] | null {
    const R = this.read!;
    const s = clamp(f.x / (f.half || 1), -1, 1);
    const inset = 0.985;
    const row = (rows: ({ l: number; r: number } | null)[], y: number) => {
      const c = clamp(Math.round(y), R.top, R.bottom);
      for (let d = 0; d < R.height; d++) {
        const a = rows[c - d] ?? rows[c + d];
        if (a) return a;
      }
      return null;
    };
    if (f.zone === 'trim') return null;
    if (f.zone === 'arm') {
      if (this.allOver) return null;
      const map: SleeveMap | null = R.sleeves[v.side > 0 ? 1 : 0] ?? R.sleeves[v.side > 0 ? 0 : 1];
      if (!map || this.pat.sleeve < 0.2) return null;
      const t = clamp(v.a / this.pat.sleeve, 0, 1);
      // Keep the cloth's true scale across the sleeve so stripes stay even.
      const own = R.sleeves[v.side > 0 ? 1 : 0];
      const right = own ? v.side > 0 : v.side < 0;
      const scale = R.chest / this.chestHalf;
      const across = map.mid + (right ? -1 : 1) * f.x * scale * 0.94;
      const down = map.len * t * 0.96;
      return [map.sx + map.ax * down - map.ay * across, map.sy + map.ay * down + map.ax * across];
    }
    if (this.pat.kind === 'bottom') {
      const crotch = this.form.marks.crotchY;
      const hemY = this.bottom;
      if (f.zone === 'leg' && R.legs) {
        const y = lerp(R.crotch, R.bottom - 1, clamp((crotch - v.p[1]) / (crotch - hemY), 0, 1));
        const e = row(R.legs[v.side > 0 ? 1 : 0], y);
        return e ? [lerp(e.l, e.r, s * inset * 0.5 + 0.5), y] : null;
      }
      const y = lerp(R.top + 1, R.crotch, clamp((this.top - v.p[1]) / (this.top - crotch), 0, 1));
      const e = row(R.rows, y);
      return e ? [lerp(e.l, e.r, s * inset * 0.5 + 0.5), y] : null;
    }
    if (this.pat.kind === 'skirt') {
      const y = lerp(R.top + 1, R.bottom - 1, clamp((this.top - v.p[1]) / (this.top - this.bottom), 0, 1));
      const e = row(R.rows, y);
      return e ? [lerp(e.l, e.r, s * inset * 0.5 + 0.5), y] : null;
    }
    const t = (this.shoulderY - v.p[1]) / (this.shoulderY - this.bottom);
    const y = clamp(lerp(R.shoulder, R.bottom - 1, t), R.top + 1, R.bottom - 1);
    // Above the armpit there is no side seam to match, so ease into true scale.
    const true_ = R.cx + (f.x / this.chestHalf) * R.chest * inset;
    const e = row(R.rows, y);
    if (!e) return null;
    const w = THREE.MathUtils.smoothstep(v.p[1], this.form.marks.armpitY - 0.2, this.form.marks.armpitY - 0.05);
    return [lerp(lerp(e.l, e.r, s * inset * 0.5 + 0.5), true_, w), y];
  }

  run() {
    const { mesh, read, mapped } = this;
    const source: number[] = [];
    const uv: number[] = [];
    const cloth: number[] = [];
    const seen = new Map<number, number>();
    const photoTris: number[] = [];
    const plainTris: number[] = [];
    const tall = this.shoulderY - this.bottom;
    const pxPerM = read ? (read.bottom - read.shoulder) / Math.max(0.1, this.pat.kind === 'bottom' || this.pat.kind === 'skirt' ? this.top - this.bottom : tall) : 1;
    const repeatX = read ? Math.max(0.03, read.swatchPx.w / pxPerM) : 0.24;
    const repeatY = read ? Math.max(0.03, read.swatchPx.h / pxPerM) : 0.24;
    const ribZone = this.pat.ribbed ? 0.055 : 0;

    const ZONES: Flat['zone'][] = ['torso', 'arm', 'leg', 'trim'];
    const corner = (i: number, front: boolean, photo: boolean, zone: Flat['zone']): number => {
      const key = i * 16 + ZONES.indexOf(zone) * 4 + (front ? 2 : 0) + (photo ? 1 : 0);
      let id = seen.get(key);
      if (id !== undefined) return id;
      const v = mesh.v[i];
      const f = this.flat(v, front, zone);
      const m = f.zone === 'arm' ? f.y * 0.27 : f.y;
      const px = photo ? this.pixel(v, f) : null;
      if (px) uv.push(clamp(px[0] / read!.width, 0.001, 0.999), 1 - clamp(px[1] / read!.height, 0.001, 0.999));
      else uv.push(f.x / repeatX, m / repeatY);
      const d = this.hemDist[i];
      const rib = v.trim === Trim.Rib ? (this.pat.fabric.name === 'puffer' ? 0 : 1) : ribZone && d < ribZone ? 1 : 0;
      const waist = this.pat.kind === 'bottom' && this.pat.leg === 'jogger' && d < 0.04 ? 1 : 0;
      cloth.push(f.x, m, Math.max(rib, waist), v.trim ? 1 : d);
      id = source.push(i) - 1;
      seen.set(key, id);
      return id;
    };

    for (let i = 0; i < mesh.tris.length; i += 3) {
      const t = [mesh.tris[i], mesh.tris[i + 1], mesh.tris[i + 2]];
      const zone = this.zoneOf(t.map((k) => mesh.v[k]));
      const front = t.filter((k) => this.isFront(mesh.v[k])).length >= 2;
      let photo = mapped && front && !t.some((k) => mesh.v[k].trim);
      if (photo && t.some((k) => !this.pixel(mesh.v[k], this.flat(mesh.v[k], front, zone)))) photo = false;
      (photo ? photoTris : plainTris).push(...t.map((k) => corner(k, front, photo, zone)));
    }
    return {
      index: Uint32Array.from([...photoTris, ...plainTris]),
      source: Uint32Array.from(source),
      uv: Float32Array.from(uv),
      cloth: Float32Array.from(cloth),
      photoCount: photoTris.length,
    };
  }
}

export { boundary };
