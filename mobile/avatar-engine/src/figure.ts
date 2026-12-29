import * as THREE from 'three';

import { ResolvedBody, Rig, computeNormals, getPiece } from './body';

export type Look = { skin: string; hair: string; hairStyle: HairStyle; eyes: string };
export type HairStyle = 'bald' | 'buzz' | 'short' | 'afro' | 'bob' | 'long' | 'bun';

export const DEFAULT_LOOK: Look = { skin: '#8D5A3C', hair: '#17110E', hairStyle: 'short', eyes: '#3B2414' };

const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

export function skinnedGeometry(body: ResolvedBody, name: string): THREE.BufferGeometry {
  const piece = getPiece(name);
  const pos = body.positions(name);
  const nor = new Float32Array(pos.length);
  computeNormals(pos, piece.index, nor);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(piece.skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.Uint8BufferAttribute(piece.skinWeight, 4, true));
  g.setIndex(new THREE.BufferAttribute(piece.index, 1));
  if (piece.blink) {
    g.morphAttributes.position = [new THREE.BufferAttribute(piece.blink, 3)];
    g.morphTargetsRelative = true;
  }
  return g;
}

/** Binds a mesh whose vertices are in rest space to the world-space rig. */
export function bind(geometry: THREE.BufferGeometry, material: THREE.Material, rig: Rig): THREE.SkinnedMesh {
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.bindMode = THREE.DetachedBindMode;
  mesh.bind(rig.skeleton, new THREE.Matrix4());
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Single-bone version for rigid pieces (eyes, hats, glasses). */
export function rigid(geometry: THREE.BufferGeometry, bone: number): THREE.BufferGeometry {
  const n = geometry.getAttribute('position').count;
  const si = new Uint8Array(n * 4);
  const sw = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    si[i * 4] = bone;
    sw[i * 4] = 255;
  }
  geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4));
  geometry.setAttribute('skinWeight', new THREE.Uint8BufferAttribute(sw, 4, true));
  return geometry;
}

const NOISE = /* glsl */ `
float h31(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yzx+33.33); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
`;

export function skinMaterial(skin: string): THREE.MeshPhysicalMaterial {
  const base = new THREE.Color(skin);
  const L = lum(base);
  const m = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: 0.52,
    specularIntensity: 0.55,
    sheen: 0.12,
    sheenRoughness: 0.5,
    sheenColor: base.clone().lerp(new THREE.Color('#e9d5cc'), 0.5),
  });
  // Lips and flush are derived from the skin, so every tone stays natural.
  const lip = base.clone().lerp(new THREE.Color('#8f2f33'), 0.42).multiplyScalar(L > 0.25 ? 0.86 : 0.98);
  const flush = base.clone().lerp(new THREE.Color('#c2452f'), 0.3);
  const scatter = base.clone().lerp(new THREE.Color('#ff3a18'), 0.55).multiplyScalar(0.55);
  m.onBeforeCompile = (s) => {
    s.uniforms.uLip = { value: lip };
    s.uniforms.uFlush = { value: flush };
    s.uniforms.uScatter = { value: scatter };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFace; varying vec2 vFace; varying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = aFace; vRest = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vFace; varying vec3 vRest; uniform vec3 uLip, uFlush, uScatter;${NOISE}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float mottle = vnoise(vRest*38.)*.6 + vnoise(vRest*110.)*.4;
        diffuseColor.rgb *= .955 + .09*mottle;
        diffuseColor.rgb = mix(diffuseColor.rgb, uFlush, vFace.y*.5);
        float lipMask = smoothstep(.22,.62,vFace.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, uLip, lipMask*.85);`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor + (vnoise(vRest*420.)-.5)*.14, .36, lipMask);')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          { // light bleeding through skin just past the shadow edge
            float nl = dot(normal, directionalLights[0].direction);
            float band = smoothstep(-.35,.05,nl) * (1. - smoothstep(.05,.45,nl));
            reflectedLight.directDiffuse += uScatter * band * directionalLights[0].color * .055;
          }
        #endif`,
      );
  };
  return m;
}

function faceAttribute(body: ResolvedBody, pos: Float32Array): Float32Array {
  const lips = getPiece('body').lips!;
  const out = new Float32Array(lips.length * 2);
  const eye = centre(body.positions('eyeL'));
  for (let i = 0; i < lips.length; i++) {
    out[i * 2] = lips[i] / 255;
    const dx = Math.abs(pos[i * 3]) - eye.x * 1.28;
    const dy = pos[i * 3 + 1] - (eye.y - 0.037);
    const dz = pos[i * 3 + 2] - eye.z;
    out[i * 2 + 1] = Math.exp(-(dx * dx + dy * dy + dz * dz * 0.4) / 0.00042);
  }
  return out;
}

export function centre(p: Float32Array): THREE.Vector3 {
  const b = new THREE.Box3().setFromArray(p as unknown as number[]);
  return b.getCenter(new THREE.Vector3());
}

function eyeMaterial(iris: string): THREE.MeshPhysicalMaterial {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d8d1c9';
  g.fillRect(0, 0, 256, 256);
  const R = 58;
  const col = new THREE.Color(iris);
  const css = (k: number) => `#${col.clone().multiplyScalar(k).getHexString()}`;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, R);
  grad.addColorStop(0, css(1.5));
  grad.addColorStop(0.55, css(1.35));
  grad.addColorStop(0.86, css(0.8));
  grad.addColorStop(1, '#0c0705');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(128, 128, R, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = 0.25;
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2;
    g.strokeStyle = i % 2 ? css(2.1) : css(0.5);
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * 24, 128 + Math.sin(a) * 24);
    g.lineTo(128 + Math.cos(a + 0.05) * (R - 6), 128 + Math.sin(a + 0.05) * (R - 6));
    g.stroke();
  }
  g.globalAlpha = 1;
  g.fillStyle = '#050403';
  g.beginPath();
  g.arc(128, 128, 23, 0, Math.PI * 2);
  g.fill();
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({ map, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.03 });
}

function eyeGeometry(body: ResolvedBody, side: 'eyeL' | 'eyeR', bone: number): THREE.BufferGeometry {
  const p = body.positions(side);
  const c = centre(p);
  const box = new THREE.Box3().setFromArray(p as unknown as number[]);
  const r = (box.max.y - box.min.y) / 2;
  const g = new THREE.SphereGeometry(r, 32, 24);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const back = pos.getZ(i) < 0;
    uv.setXY(i, back ? 0.01 : 0.5 + (pos.getX(i) / r) * 0.5, back ? 0.01 : 0.5 + (pos.getY(i) / r) * 0.5);
  }
  g.translate(c.x, c.y, c.z);
  return rigid(g, bone);
}

/** Casts from inside the head outwards, returning the skin surface point. */
export class HeadSurface {
  readonly centre: THREE.Vector3;
  private readonly tris: number[] = [];
  constructor(readonly body: ResolvedBody, readonly pos: Float32Array) {
    const top = body.tail('head');
    const eye = centre(body.positions('eyeL'));
    this.centre = new THREE.Vector3(0, eye.y + 0.012, eye.z - 0.085);
    const idx = getPiece('body').index;
    const floor = body.head('neck03').y - 0.02;
    for (let i = 0; i < idx.length; i += 3) if (pos[idx[i] * 3 + 1] > floor) this.tris.push(idx[i], idx[i + 1], idx[i + 2]);
    void top;
  }

  hit(origin: THREE.Vector3, dir: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const ray = new THREE.Ray(origin, dir.clone().normalize());
    const [a, b, c, q] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let best = -1;
    let out: { point: THREE.Vector3; normal: THREE.Vector3 } | null = null;
    for (let i = 0; i < this.tris.length; i += 3) {
      a.fromArray(this.pos, this.tris[i] * 3);
      b.fromArray(this.pos, this.tris[i + 1] * 3);
      c.fromArray(this.pos, this.tris[i + 2] * 3);
      if (!ray.intersectTriangle(a, b, c, false, q)) continue;
      const d = q.distanceTo(origin);
      if (d > best) {
        best = d;
        out = { point: q.clone(), normal: b.clone().sub(a).cross(c.clone().sub(a)).normalize() };
      }
    }
    return out;
  }
}

function brows(body: ResolvedBody, surface: HeadSurface, bone: number): THREE.BufferGeometry {
  const eye = centre(body.positions('eyeL'));
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const fem = 1 - body.shape.build;
  const N = 14;
  for (const s of [1, -1]) {
    const start = pos.length / 3;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const x = eye.x - 0.0165 + t * 0.041;
      const arch = Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.62) * (0.0045 + fem * 0.0016) - Math.max(0, t - 0.66) * 0.017;
      const thick = (0.0052 - fem * 0.0014) * (t < 0.12 ? 0.75 + t * 2 : 1 - Math.max(0, t - 0.4) * 1.15);
      for (const e of [-1, 1]) {
        const y = eye.y + 0.0195 + arch + (e * thick) / 1.2;
        const from = new THREE.Vector3(s * x, y, eye.z - 0.05);
        const h = surface.hit(from, new THREE.Vector3(s * 0.12, 0, 1));
        const p = h ? h.point.addScaledVector(h.normal, 0.0007) : from.setZ(eye.z + 0.02);
        const n = h ? h.normal : new THREE.Vector3(0, 0, 1);
        pos.push(p.x, p.y, p.z);
        nor.push(n.x, n.y, n.z);
        uv.push(t, e * 0.5 + 0.5);
      }
      if (i < N) {
        const k = start + i * 2;
        if (s > 0) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        else idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return rigid(g, bone);
}

function browTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.strokeStyle = '#fff';
  for (let i = 0; i < 520; i++) {
    const t = rnd();
    const y = 12 + rnd() * 40;
    g.globalAlpha = 0.35 + rnd() * 0.5;
    g.lineWidth = 0.8 + rnd() * 1.1;
    const lean = 0.35 + t * 1.1;
    const l = 14 + rnd() * 12;
    g.beginPath();
    g.moveTo(8 + t * 226, y);
    g.quadraticCurveTo(8 + t * 226 + l * 0.4, y - 7 / lean, 8 + t * 226 + l, y - 8 / lean + t * 6);
    g.stroke();
  }
  return new THREE.CanvasTexture(c);
}

// -------------------------------------------------------------------- hair
const SHELLS = { buzz: [10, 0.0032], short: [22, 0.014], afro: [34, 0.062] } as const;

/** Signed distance-ish field over the scalp: positive where hair grows. */
function scalpField(body: ResolvedBody, pos: Float32Array): Float32Array {
  const eye = centre(body.positions('eyeL'));
  const top = body.height;
  const n = pos.length / 3;
  const out = new Float32Array(n);
  const face = eye.z + 0.012;
  for (let i = 0; i < n; i++) {
    const x = Math.abs(pos[i * 3]);
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (y < eye.y - 0.12) {
      out[i] = -1;
      continue;
    }
    // Hairline: forehead at the front, temple, in front of the ear, nape.
    const back = (face - z) / 0.2;
    const forehead = eye.y + 0.062 - Math.max(0, x - 0.035) * 0.25;
    const temple = eye.y + 0.028;
    const ear = eye.y - 0.012;
    const nape = eye.y - 0.075;
    let line: number;
    if (back < 0.16) line = forehead;
    else if (back < 0.36) line = THREE.MathUtils.lerp(forehead, temple, THREE.MathUtils.smoothstep(back, 0.16, 0.36));
    else if (back < 0.62) line = THREE.MathUtils.lerp(temple, ear + 0.03, THREE.MathUtils.smoothstep(back, 0.36, 0.5));
    else line = THREE.MathUtils.lerp(ear + 0.03, nape, THREE.MathUtils.smoothstep(back, 0.62, 0.85));
    // Keep the ears themselves clear.
    const isEar = x > 0.0705 * (top / 1.66) && y < eye.y + 0.03 && back > 0.4 && back < 0.72;
    out[i] = isEar ? -1 : (y - line) / 0.018;
  }
  return out;
}

function shellHair(body: ResolvedBody, rig: Rig, style: keyof typeof SHELLS, color: string): THREE.Object3D {
  const [layers, length] = SHELLS[style];
  const src = getPiece('body');
  const pos = body.positions('body');
  const nor = new Float32Array(pos.length);
  computeNormals(pos, src.index, nor);
  const field = scalpField(body, pos);
  const map = new Map<number, number>();
  const ids: number[] = [];
  const tris: number[] = [];
  for (let i = 0; i < src.index.length; i += 3) {
    const t = [src.index[i], src.index[i + 1], src.index[i + 2]];
    if (!t.some((v) => field[v] > 0) || t.some((v) => field[v] <= -1)) continue;
    for (const v of t) {
      if (!map.has(v)) {
        map.set(v, ids.length);
        ids.push(v);
      }
      tris.push(map.get(v)!);
    }
  }
  const c0 = new THREE.Vector3(0, centre(body.positions('eyeL')).y + 0.03, body.head('head').z + 0.012);
  const n = ids.length;
  const P = new Float32Array(n * 3);
  const D = new Float32Array(n * 3);
  const F = new Float32Array(n);
  ids.forEach((v, i) => {
    const p = new THREE.Vector3().fromArray(pos, v * 3);
    const nn = new THREE.Vector3().fromArray(nor, v * 3);
    // An afro is a sphere around the skull, short hair follows the scalp.
    const radial = p.clone().sub(c0).normalize();
    const dir = style === 'afro' ? nn.lerp(radial, 0.75).normalize() : nn;
    const f = Math.max(0, Math.min(1, field[v]));
    p.toArray(P, i * 3);
    dir.toArray(D, i * 3);
    F[i] = f;
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(D, 3));
  g.setAttribute('aGrow', new THREE.BufferAttribute(F, 1));
  g.setAttribute('aLayer', new THREE.InstancedBufferAttribute(Float32Array.from({ length: layers }, (_, i) => (i + 0.5) / layers), 1));
  g.setIndex(tris);
  g.instanceCount = layers;
  rigid(g, rig.index('head'));
  const base = new THREE.Color(color);
  const density = style === 'afro' ? 520 : style === 'short' ? 640 : 1150;
  const m = new THREE.MeshStandardMaterial({ color: base, roughness: 1, envMapIntensity: 0.35, side: THREE.DoubleSide, alphaToCoverage: true });
  m.onBeforeCompile = (s) => {
    s.uniforms.uLen = { value: length };
    s.uniforms.uDensity = { value: density };
    s.uniforms.uCurl = { value: style === 'afro' ? 1 : style === 'short' ? 0.55 : 0 };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGrow, aLayer; uniform float uLen; varying float vLayer, vGrow; varying vec3 vRoot, vDir;')
      .replace('#include <begin_vertex>', `vec3 transformed = position + normal * uLen * aLayer * (.25 + .75*smoothstep(0.,1.,aGrow));
        vLayer = aLayer; vGrow = aGrow; vRoot = position; vDir = normal;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vLayer, vGrow; varying vec3 vRoot, vDir; uniform float uDensity, uCurl;${NOISE}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 q = vRoot + (vec3(vnoise(vRoot*170.+vLayer*5.), vnoise(vRoot.yzx*170.+9.+vLayer*5.), vnoise(vRoot.zxy*170.+21.))-.5)*.011*uCurl*(.4+vLayer);
        float strand = vnoise(q*uDensity);
        float clump = vnoise(vRoot*95.);
        float edge = smoothstep(.12,.95,vGrow + (vnoise(vRoot*700.)-.5)*.22);
        float need = mix(.16, .72, vLayer) + (1.-edge)*.7 - (clump-.5)*.34*uCurl;
        float cover = smoothstep(need-.07, need+.07, strand);
        if (cover < .03) discard;
        diffuseColor.a = cover;
        diffuseColor.rgb *= mix(.42, 1.25, vLayer) * (.85+.3*clump);`,
      );
  };
  const mesh = bind(g, m, rig);
  mesh.castShadow = style !== 'buzz';
  return mesh;
}

/** Long styles: a lofted surface that parts on top and falls around the neck. */
function lofted(body: ResolvedBody, rig: Rig, style: 'bob' | 'long' | 'bun', color: string, hat = false, cap = false): THREE.Object3D {
  const group = new THREE.Group();
  const pos = body.positions('body');
  const surface = new HeadSurface(body, pos);
  const eye = centre(body.positions('eyeL'));
  const c = new THREE.Vector3(0, eye.y + 0.028, body.head('head').z + 0.02);
  const crownR = surface.hit(c, new THREE.Vector3(0.02, 1, 0.01))?.point.distanceTo(c) ?? 0.1;
  const drop = style === 'long' ? 0.3 : style === 'bob' ? 0.115 : 0;
  const COLS = 72;
  const ROWS = 34;
  const P: number[] = [];
  const U: number[] = [];
  const I: number[] = [];
  const wNeck: number[] = [];
  for (let c0 = 0; c0 <= COLS; c0++) {
    // Azimuth runs from one side of the face, round the back, to the other.
    const u = c0 / COLS;
    let last = new THREE.Vector3();
    for (let r = 0; r <= ROWS; r++) {
      const v = r / ROWS;
      const headPart = style === 'bun' ? 1 : style === 'bob' ? 0.62 : 0.45;
      const k = Math.min(1, v / headPart);
      // A fine centre parting on top that opens into a curtain past the hairline.
      const open = style === 'bun' ? 0 : 0.035 + 0.6 * THREE.MathUtils.smoothstep(k, 0.4, 1);
      const az = open + u * (Math.PI * 2 - open * 2);
      const side = Math.cos(az); // 1 = front
      const frontLimit = style === 'bun' ? THREE.MathUtils.lerp(1.72, 0.98, THREE.MathUtils.smoothstep(side, -0.6, 0.75)) : THREE.MathUtils.lerp(1.62, 1.3, Math.max(0, side));
      const polar = 0.02 + k * frontLimit;
      const dir = new THREE.Vector3(Math.sin(az) * Math.sin(polar), Math.cos(polar), Math.cos(az) * Math.sin(polar));
      let p: THREE.Vector3;
      const full = style === 'bun' ? 0.0045 + (cap ? 0 : 0.006) * Math.sin(Math.PI * Math.min(1, k * 1.1)) : 0.0085 + 0.0085 * Math.sin(k * Math.PI * 0.62) + (cap ? 0 : 0.007 * THREE.MathUtils.smoothstep(k, 0.55, 0.95) * Math.exp(-((side / 0.45) ** 2))) - 0.003 * Math.exp(-(((u < 0.5 ? u : 1 - u) / 0.03) ** 2));
      const lift = hat ? full * THREE.MathUtils.lerp(0.3, 1, THREE.MathUtils.smoothstep(polar, 0.95, 1.4)) : full;
      if (v <= headPart || drop === 0) {
        const h = surface.hit(c, dir.clone().add(new THREE.Vector3(0.0013, 0, 0.0007)));
        const own = Math.min(h ? h.point.distanceTo(c) : crownR, 0.122);
        const rad = THREE.MathUtils.lerp(crownR, own, THREE.MathUtils.smoothstep(polar, 0.05, 0.5));
        p = c.clone().addScaledVector(dir, rad + lift * (style === 'bun' && k > 0.93 ? (1 - k) / 0.07 : 1));
        last = p.clone();
      } else {
        const f = (v - headPart) / (1 - headPart);
        const curl = style === 'bob' ? Math.sin(f * Math.PI) * 0.006 - f * f * 0.024 : Math.sin(f * 5 + az * 2) * 0.004 - 0.014 * THREE.MathUtils.smoothstep(f, 0.4, 0.8) * Math.abs(Math.sin(az));
        const out = new THREE.Vector3(last.x - c.x, 0, last.z - c.z).normalize();
        p = last.clone().addScaledVector(out, curl);
        p.y -= f * drop * (1 - Math.max(0, side) * 0.16 + 0.035 * Math.sin(az * 9) * f);
        // Settle behind the shoulders instead of cutting through them.
        const below = Math.max(0, body.head('upperarm01.L').y + 0.075 - p.y);
        const behind = THREE.MathUtils.smoothstep(-side, -0.15, 0.45);
        p.z -= Math.min(0.055, below * 0.5) * 0.25 * (1 - behind) + Math.min(0.075, below * 0.95) * behind;
      }
      P.push(p.x, p.y, p.z);
      U.push(u, v);
      wNeck.push(v <= headPart ? 0 : ((v - headPart) / (1 - headPart)) * 0.7);
      if (c0 < COLS && r < ROWS) {
        const a = c0 * (ROWS + 1) + r;
        const b = a + ROWS + 1;
        I.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  const n = P.length / 3;
  const si = new Uint8Array(n * 4);
  const sw = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    si.set([rig.index('head'), rig.index('spine01')], i * 4);
    const w = Math.round(wNeck[i] * 255);
    sw.set([255 - w, w], i * 4);
  }
  g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Uint8BufferAttribute(sw, 4, true));
  const mat = strandMaterial(color);
  group.add(bind(g, mat, rig));
  if (style === 'bun' && !cap) {
    const bun = new THREE.SphereGeometry(0.036, 32, 24);
    bun.scale(1, 0.9, 0.85);
    bun.rotateX(0.7);
    bun.translate(0, c.y + 0.078, c.z - 0.085);
    group.add(bind(rigid(bun, rig.index('head')), mat, rig));
  }
  return group;
}

function strandMaterial(color: string): THREE.MeshPhysicalMaterial {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const g = c.getContext('2d')!;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let x = 0; x < 1024; x++) {
    const v = Math.round(165 + rnd() * 90);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(x, 0, 1, 64);
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color).multiplyScalar(1.25),
    map,
    bumpMap: map,
    bumpScale: 1.4,
    roughness: 0.62,
    specularIntensity: 0.45,
    envMapIntensity: 0.5,
    anisotropy: 0.85,
    anisotropyRotation: Math.PI / 2,
    side: THREE.DoubleSide,
  });
}

export function buildHair(body: ResolvedBody, rig: Rig, look: Look, hat = false): THREE.Object3D | null {
  switch (look.hairStyle) {
    case 'bald':
      return null;
    case 'buzz':
    case 'short':
    case 'afro':
      return shellHair(body, rig, look.hairStyle, look.hair);
    default: {
      const group = new THREE.Group();
      group.add(lofted(body, rig, look.hairStyle, look.hair, hat));
      if (look.hairStyle !== 'bun') group.add(lofted(body, rig, 'bun', look.hair, hat, true));
      group.add(shellHair(body, rig, 'buzz', look.hair));
      return group;
    }
  }
}

/** Everything that makes up the person, minus clothes. */
export class Figure {
  readonly group = new THREE.Group();
  readonly skin: THREE.SkinnedMesh;
  readonly rest: Float32Array;
  private readonly fullIndex: Uint16Array;
  private hair: THREE.Object3D | null = null;
  private readonly lids: THREE.SkinnedMesh[];
  private readonly eyes: THREE.SkinnedMesh[] = [];
  private nextBlink = 1.5;
  private clock = 0;

  constructor(readonly body: ResolvedBody, readonly rig: Rig, look: Look) {
    const g = skinnedGeometry(body, 'body');
    this.rest = g.getAttribute('position').array as Float32Array;
    this.fullIndex = getPiece('body').index;
    g.setAttribute('aFace', new THREE.BufferAttribute(faceAttribute(body, this.rest), 2));
    this.skin = bind(g, skinMaterial(look.skin), rig);
    this.group.add(this.skin);
    const head = rig.index('head');
    const eyes = eyeMaterial(look.eyes);
    for (const side of ['eyeL', 'eyeR'] as const) {
      const e = bind(eyeGeometry(body, side, head), eyes, rig);
      e.castShadow = false;
      this.eyes.push(e);
      this.group.add(e);
    }
    const lashes = bind(skinnedGeometry(body, 'lashes'), new THREE.MeshStandardMaterial({ color: '#0d0908', roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.75 }), rig);
    lashes.castShadow = false;
    this.lids = [this.skin, lashes];
    this.group.add(lashes);
    const surface = new HeadSurface(body, this.rest);
    const browColor = new THREE.Color(look.hair).lerp(new THREE.Color('#1a100b'), 0.5);
    const brow = bind(
      brows(body, surface, head),
      new THREE.MeshStandardMaterial({ color: browColor, alphaMap: browTexture(), transparent: true, roughness: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
      rig,
    );
    brow.castShadow = false;
    this.group.add(brow);
    this.setHair(look);
  }

  /** Blinks every few seconds; lids rest slightly lowered so the gaze is relaxed. */
  animate(dt: number): void {
    this.clock += dt;
    let k = 0.1;
    const t = this.clock - this.nextBlink;
    if (t > 0) {
      k = Math.max(k, 1 - Math.abs(t - 0.07) / 0.075);
      if (t > 0.16) this.nextBlink = this.clock + 1.8 + Math.random() * 3.6;
    }
    for (const m of this.lids) if (m.morphTargetInfluences) m.morphTargetInfluences[0] = k;
  }

  setHair(look: Look, hat = false): void {
    if (this.hair) this.group.remove(this.hair);
    this.hair = buildHair(this.body, this.rig, look, hat);
    if (this.hair) this.group.add(this.hair);
  }

  /** Volume is flattened under a hat; long hair stays visible below it. */
  setHat(on: boolean, look: Look): void {
    const flat = on && (look.hairStyle === 'afro' || look.hairStyle === 'short' || look.hairStyle === 'bun');
    this.setHair(flat ? { ...look, hairStyle: 'buzz' } : look, on);
  }

  setEyes(color: string): void {
    const m = eyeMaterial(color);
    for (const e of this.eyes) e.material = m;
  }

  setSkin(color: string): void {
    (this.skin.material as THREE.Material).dispose();
    this.skin.material = skinMaterial(color);
  }

  /** Drops skin triangles that clothes fully cover, so nothing can poke through. */
  hide(covered: Uint8Array | null): void {
    const src = this.fullIndex;
    let out: Uint16Array = src;
    if (covered) {
      out = new Uint16Array(src.length);
      let n = 0;
      for (let i = 0; i < src.length; i += 3) {
        if (covered[src[i]] && covered[src[i + 1]] && covered[src[i + 2]]) continue;
        out[n++] = src[i];
        out[n++] = src[i + 1];
        out[n++] = src[i + 2];
      }
      out = out.slice(0, n);
    }
    this.skin.geometry.setIndex(new THREE.BufferAttribute(out, 1));
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
  }
}
