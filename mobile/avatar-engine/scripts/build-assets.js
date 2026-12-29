#!/usr/bin/env node
/**
 * Converts the MakeHuman base human (CC0 1.0) into the compact data the avatar
 * engine loads: eight body shapes, a reduced rig, skin weights and the fitted
 * "tights" surface that garments are cut from.
 *
 * Only needed when the source body changes; the output is committed.
 *
 *   curl -L https://codeload.github.com/makehumancommunity/makehuman/tar.gz/refs/heads/master | tar xz
 *   MAKEHUMAN_DATA=makehuman-master/makehuman/data node avatar-engine/scripts/build-assets.js
 */
const fs = require('fs');
const path = require('path');

const DATA = process.env.MAKEHUMAN_DATA;
if (!DATA) throw new Error('Set MAKEHUMAN_DATA to the makehuman/data folder');
const OUT = path.join(__dirname, '..', 'src', 'data', 'body.json');

const UNIT = 0.1; // MakeHuman works in decimetres
const QUANT = 10000; // int16 steps of 0.1 mm

// ---------------------------------------------------------------- base mesh
const positions = [];
const groups = {};
let group = '';
for (const line of fs.readFileSync(path.join(DATA, '3dobjs/base.obj'), 'utf8').split('\n')) {
  const p = line.trim().split(/\s+/);
  if (p[0] === 'v') positions.push(p.slice(1, 4).map(Number));
  else if (p[0] === 'g') group = p[1];
  else if (p[0] === 'f') {
    (groups[group] ??= []).push(p.slice(1).map((q) => Number(q.split('/')[0]) - 1));
  }
}
const vertexCount = positions.length;

function readTarget(name) {
  const out = new Float32Array(vertexCount * 3);
  const file = path.join(DATA, 'targets', name);
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim() || line[0] === '#') continue;
    const [i, x, y, z] = line.trim().split(/\s+/).map(Number);
    out[i * 3] = x;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = z;
  }
  return out;
}

function compose(parts) {
  const out = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    for (let a = 0; a < 3; a++) out[i * 3 + a] = positions[i][a];
  }
  for (const [name, w] of parts) {
    const t = readTarget(name);
    for (let i = 0; i < out.length; i++) out[i] += t[i] * w;
  }
  return out;
}

// Averaging the three source heads gives a neutral face for every skin tone.
const shape = (sex, muscle, weight) => {
  const parts = ['african', 'asian', 'caucasian'].map((r) => [
    `macrodetails/${r}-${sex}-young.target`,
    1 / 3,
  ]);
  parts.push([`macrodetails/universal-${sex}-young-${muscle}muscle-${weight}weight.target`, 1]);
  const prop = `macrodetails/proportions/${sex}-young-${muscle}muscle-${weight}weight-idealproportions.target`;
  if (fs.existsSync(path.join(DATA, 'targets', prop))) parts.push([prop, 0.6]);
  parts.push(['expression/units/caucasian/mouth-corner-puller.target', 0.16]);
  return compose(parts);
};

const SHAPES = {
  f: shape('female', 'average', 'average'),
  fHeavy: shape('female', 'average', 'max'),
  fSlim: shape('female', 'average', 'min'),
  fMuscle: shape('female', 'max', 'average'),
  m: shape('male', 'average', 'average'),
  mHeavy: shape('male', 'average', 'max'),
  mSlim: shape('male', 'average', 'min'),
  mMuscle: shape('male', 'max', 'average'),
};

// --------------------------------------------------------------------- rig
const rig = JSON.parse(fs.readFileSync(path.join(DATA, 'rigs/default.mhskel'), 'utf8'));
const weights = JSON.parse(fs.readFileSync(path.join(DATA, 'rigs/default_weights.mhw'), 'utf8')).weights;

const KEEP =
  /^(root|spine0[1-5]|neck0[1-3]|head|clavicle\.[LR]|shoulder01\.[LR]|upperarm0[12]\.[LR]|lowerarm0[12]\.[LR]|wrist\.[LR]|finger[1-5]-[1-3]\.[LR]|pelvis\.[LR]|upperleg0[12]\.[LR]|lowerleg0[12]\.[LR]|foot\.[LR]|toe1-1\.[LR])$/;

const resolveBone = (name) => {
  if (KEEP.test(name)) return name;
  const toe = name.match(/^toe\d-\d\.([LR])$/);
  if (toe) return `toe1-1.${toe[1]}`;
  const parent = rig.bones[name].parent;
  return parent ? resolveBone(parent) : 'root';
};

const bones = [];
const visit = (name) => {
  if (KEEP.test(name)) {
    const b = rig.bones[name];
    bones.push({ name, parent: b.parent ? resolveBone(b.parent) : null, head: b.head, tail: b.tail });
  }
  for (const [child, b] of Object.entries(rig.bones)) if (b.parent === name) visit(child);
};
visit('root');
const boneIndex = Object.fromEntries(bones.map((b, i) => [b.name, i]));

const influences = Array.from({ length: vertexCount }, () => new Map());
for (const [name, list] of Object.entries(weights)) {
  const bi = boneIndex[resolveBone(name)];
  for (const [v, w] of list) influences[v].set(bi, (influences[v].get(bi) ?? 0) + w);
}

const joint = (set, name) => {
  const ids = rig.joints[name];
  const c = [0, 0, 0];
  for (const i of ids) for (let a = 0; a < 3; a++) c[a] += (set[i * 3 + a] * UNIT) / ids.length;
  return c.map((v) => Number(v.toFixed(5)));
};

// ------------------------------------------------------------------ pieces
const b64 = (arr) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');

function piece(names) {
  const faces = names.flatMap((n) => groups[n]);
  const map = new Map();
  const ids = [];
  for (const f of faces) {
    for (const v of f) {
      if (!map.has(v)) {
        map.set(v, ids.length);
        ids.push(v);
      }
    }
  }
  const index = [];
  for (const f of faces) {
    const q = f.map((v) => map.get(v));
    index.push(q[0], q[1], q[2]);
    if (q.length === 4) index.push(q[0], q[2], q[3]);
  }
  const shapes = {};
  for (const [key, set] of Object.entries(SHAPES)) {
    const a = new Int16Array(ids.length * 3);
    ids.forEach((v, i) => {
      for (let k = 0; k < 3; k++) a[i * 3 + k] = Math.round(set[v * 3 + k] * UNIT * QUANT);
    });
    shapes[key] = b64(a);
  }
  const si = new Uint8Array(ids.length * 4);
  const sw = new Uint8Array(ids.length * 4);
  ids.forEach((v, i) => {
    let top = [...influences[v]].sort((x, y) => y[1] - x[1]).slice(0, 4);
    if (!top.length) top = [[boneIndex.head, 1]];
    const sum = top.reduce((s, t) => s + t[1], 0);
    let left = 255;
    top.forEach(([b, w], k) => {
      const q = k === top.length - 1 ? left : Math.min(left, Math.round((w / sum) * 255));
      left -= q;
      si[i * 4 + k] = b;
      sw[i * 4 + k] = q;
    });
  });
  return { ids, count: ids.length, index: b64(new Uint16Array(index)), shapes, skinIndex: b64(si), skinWeight: b64(sw) };
}

const magnitude = (names, ids) => {
  const m = new Float32Array(vertexCount);
  for (const n of names) {
    const t = readTarget(n);
    for (let i = 0; i < vertexCount; i++) m[i] += Math.hypot(t[i * 3], t[i * 3 + 1], t[i * 3 + 2]);
  }
  const max = Math.max(...ids.map((i) => m[i]));
  return b64(Uint8Array.from(ids.map((i) => Math.round((m[i] / max) * 255))));
};

const body = piece(['body']);
// The lip morphs move exactly the lip vertices, so they double as a lip mask.
body.lips = magnitude(['mouth/mouth-upperlip-volume-incr.target', 'mouth/mouth-lowerlip-volume-incr.target'], body.ids);

/** Closed-eye offsets, stored only for the points that move. */
const blinkFor = (ids) => {
  const l = readTarget('expression/units/caucasian/eye-left-closure.target');
  const r = readTarget('expression/units/caucasian/eye-right-closure.target');
  const at = [];
  const by = [];
  ids.forEach((v, i) => {
    const d = [0, 1, 2].map((a) => Math.round((l[v * 3 + a] + r[v * 3 + a]) * UNIT * QUANT));
    if (d.some(Boolean)) {
      at.push(i);
      by.push(...d);
    }
  });
  return { at: b64(Uint16Array.from(at)), by: b64(Int16Array.from(by)) };
};

const pieces = {
  body,
  tights: piece(['helper-tights']),
  hair: piece(['helper-hair']),
  lashes: piece(['helper-l-eyelashes-1', 'helper-l-eyelashes-2', 'helper-r-eyelashes-1', 'helper-r-eyelashes-2']),
  eyeL: piece(['helper-l-eye']),
  eyeR: piece(['helper-r-eye']),
};
pieces.body.blink = blinkFor(pieces.body.ids);
pieces.lashes.blink = blinkFor(pieces.lashes.ids);
for (const p of Object.values(pieces)) delete p.ids;

const out = {
  source: 'MakeHuman base human hm08, CC0 1.0',
  quant: QUANT,
  bones: bones.map((b) => ({
    name: b.name,
    parent: b.parent === null ? -1 : boneIndex[b.parent],
    head: Object.fromEntries(Object.entries(SHAPES).map(([k, s]) => [k, joint(s, b.head)])),
    tail: Object.fromEntries(Object.entries(SHAPES).map(([k, s]) => [k, joint(s, b.tail)])),
  })),
  pieces,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`${bones.length} bones, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
for (const [k, p] of Object.entries(pieces)) console.log(k, p.count);
for (const [k, s] of Object.entries(SHAPES)) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < 13380; i++) {
    lo = Math.min(lo, s[i * 3 + 1]);
    hi = Math.max(hi, s[i * 3 + 1]);
  }
  console.log(k, 'height', ((hi - lo) * UNIT).toFixed(3), 'm');
}
