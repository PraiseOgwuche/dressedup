/**
 * Reads a background-removed garment photo: finds the outline, works out where
 * the body, sleeves and legs are, and prepares two images: the photo itself with
 * its edges bled outwards, and a clean swatch of the fabric for everything the
 * photo cannot show (back, linings, collars).
 */

type Row = { l: number; r: number } | null;

export type SleeveMap = { sx: number; sy: number; ax: number; ay: number; len: number; /** Middle of the sleeve, off the axis, in pixels. */ mid: number };

export type PhotoRead = {
  photo: HTMLCanvasElement;
  swatch: HTMLCanvasElement;
  /** Pixels in the photo per swatch repeat; the swatch keeps the photo's scale. */
  swatchPx: { w: number; h: number };
  width: number;
  height: number;
  /** Outline rows for the torso (or the hips of trousers). */
  rows: Row[];
  /** Each trouser leg's outline, viewer's left first. */
  legs: [Row[], Row[]] | null;
  crotch: number;
  top: number;
  bottom: number;
  shoulder: number;
  cx: number;
  chest: number;
  sleeves: [SleeveMap | null, SleeveMap | null];
  /** False when the outline does not look like a laid-out garment. */
  mappable: boolean;
  colors: Palette;
};

export type Palette = { main: string; dark: string; light: string; sole: string; upper: string };

const MAX = 1024;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  await img.decode();
  return img;
}

const percentile = (list: number[], p: number) => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))];
};
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

export function readPhoto(img: CanvasImageSource & { width: number; height: number }, kind: 'upper' | 'legs' | 'skirt' | 'object', patterned = false): PhotoRead | null {
  const k = Math.min(1, MAX / Math.max(img.width, img.height));
  const W = Math.max(8, Math.round(img.width * k));
  const H = Math.max(8, Math.round(img.height * k));
  const photo = document.createElement('canvas');
  photo.width = W;
  photo.height = H;
  const ctx = photo.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H);
  const px = data.data;
  const mask = new Uint8Array(W * H);
  let area = 0;
  for (let i = 0; i < mask.length; i++) if (px[i * 4 + 3] > 215) {
    mask[i] = 1;
    area++;
  }
  // No transparency means the background was never removed: nothing to trace.
  const opaque = area > W * H * 0.97;
  if (area < W * H * 0.04) return null;

  if (kind !== 'object' && !opaque) peelBackground(px, mask, W, H);

  // Shave the soft halo background removal leaves behind.
  const solid = mask.slice();
  const shave = Math.max(1, Math.round(W / 340));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      if (x < shave || y < shave || x >= W - shave || y >= H - shave || !mask[i - shave] || !mask[i + shave] || !mask[i - shave * W] || !mask[i + shave * W]) solid[i] = 0;
    }
  }

  let top = H;
  let bottom = 0;
  const runs: { l: number; r: number }[][] = [];
  for (let y = 0; y < H; y++) {
    const row: { l: number; r: number }[] = [];
    let start = -1;
    for (let x = 0; x <= W; x++) {
      const on = x < W && solid[y * W + x];
      if (on && start < 0) start = x;
      else if (!on && start >= 0) {
        if (x - start > W * 0.012) row.push({ l: start, r: x - 1 });
        start = -1;
      }
    }
    if (row.length) {
      top = Math.min(top, y);
      bottom = y;
    }
    runs.push(row);
  }
  const tall = bottom - top;
  if (tall < 16) return null;
  let sumX = 0;
  for (let y = top; y <= bottom; y++) for (const r of runs[y]) sumX += ((r.l + r.r) / 2) * (r.r - r.l + 1);
  const total = runs.reduce((s, row) => s + row.reduce((q, r) => q + r.r - r.l + 1, 0), 0);
  let cx = sumX / total;

  const middle = (y: number): Row => {
    let best: Row = null;
    for (const r of runs[y]) if (r.l <= cx && r.r >= cx) best = r;
    return best;
  };

  const rows: Row[] = Array(H).fill(null);
  let legs: [Row[], Row[]] | null = null;
  let crotch = bottom;
  let shoulder = top;
  let chest = 0;
  const sleeves: [SleeveMap | null, SleeveMap | null] = [null, null];
  let mappable = !opaque;

  if (kind === 'legs') {
    // Climb from the hem until the gap between the legs closes.
    let gapRows = 0;
    for (let y = bottom; y > top; y--) {
      const split = !middle(y) && runs[y].some((r) => r.r < cx) && runs[y].some((r) => r.l > cx);
      if (split) {
        gapRows++;
        crotch = y;
      } else if (gapRows > 4 && bottom - y > gapRows + 6) break;
    }
    if (gapRows < tall * 0.04) crotch = top + tall * (tall > W * 1.1 ? 0.36 : 0.62);
    const L: Row[] = Array(H).fill(null);
    const R: Row[] = Array(H).fill(null);
    for (let y = top; y <= bottom; y++) {
      if (!runs[y].length) continue;
      const l = runs[y][0].l;
      const r = runs[y][runs[y].length - 1].r;
      rows[y] = { l, r };
      const left = runs[y].filter((q) => q.r < cx);
      const right = runs[y].filter((q) => q.l > cx);
      if (y >= crotch) {
        L[y] = left.length ? { l: left[0].l, r: left[left.length - 1].r } : { l, r: cx };
        R[y] = right.length ? { l: right[0].l, r: right[right.length - 1].r } : { l: cx, r };
      }
    }
    legs = [L, R];
    const w = percentile(rows.filter(Boolean).map((r) => r!.r - r!.l), 0.5);
    chest = w / 2;
    if (tall < w * 0.45) mappable = false;
  } else {
    const spans: number[] = [];
    for (let y = Math.round(top + tall * 0.42); y < top + tall * 0.94; y++) {
      const m = middle(y);
      if (m) spans.push(m.r - m.l);
    }
    if (!spans.length) mappable = false;
    // The narrow end of the spread is the body without sleeves lying against it.
    const w = spans.length ? percentile(spans, 0.2) : W * 0.5;
    chest = w / 2;
    const centres: number[] = [];
    for (let y = Math.round(top + tall * 0.42); y < top + tall * 0.94; y++) {
      const m = middle(y);
      if (m && Math.abs(m.r - m.l - w) < w * 0.12) centres.push((m.l + m.r) / 2);
    }
    if (centres.length) cx = percentile(centres, 0.5);
    for (let y = top; y <= bottom; y++) {
      const m = middle(y);
      if (m && m.r - m.l > w * 0.55) {
        shoulder = y;
        break;
      }
    }
    for (let y = top; y <= bottom; y++) {
      const m = middle(y);
      const e = { l: cx - chest, r: cx + chest };
      if (kind === 'skirt' && m) rows[y] = m;
      else if (m) {
        const low = y > top + tall * 0.6;
        const tol = chest * (low ? 0.6 : 0.16);
        rows[y] = { l: Math.abs(m.l - e.l) < tol ? m.l : e.l, r: Math.abs(m.r - e.r) < tol ? m.r : e.r };
      } else rows[y] = e;
    }
    if (kind === 'upper') {
      for (const side of [0, 1] as const) sleeves[side] = traceSleeve(solid, W, H, cx, chest, shoulder, bottom, side);
      if (tall < w * 0.5 || tall > w * 5) mappable = false;
    }
  }

  const span = Math.round(tall * 0.025);
  const smoothRows = steady(rows, span);
  if (legs) legs = [steady(legs[0], span), steady(legs[1], span)];

  const plain = Math.round(Math.max(24, Math.min(W, H) * 0.16));
  let swatchPx = { w: plain, h: plain };
  let swatch: HTMLCanvasElement;
  if (patterned && kind !== 'object') {
    // Patterns need a big true-scale piece, taken beside the placket and below the collar.
    const legRow = legs ? legs[1][Math.round(lerp(crotch, bottom, 0.4))] : null;
    const x0 = legRow ? legRow.l + (legRow.r - legRow.l) * 0.14 : cx + chest * 0.14;
    const x1 = legRow ? legRow.r - (legRow.r - legRow.l) * 0.14 : cx + chest * 0.86;
    const y0 = legs ? lerp(crotch, bottom, 0.12) : top + tall * 0.34;
    const y1 = bottom - tall * 0.1;
    swatchPx = { w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) };
    swatch = document.createElement('canvas');
    swatch.width = swatch.height = 512;
    swatch.getContext('2d')!.drawImage(photo, x0, y0, swatchPx.w, swatchPx.h, 0, 0, 512, 512);
  } else swatch = cutSwatch(photo, solid, W, H, plain);
  const colors = palette(px, solid, W, H, top, bottom);
  bleed(data, solid, W, H);
  ctx.putImageData(data, 0, 0);
  return { photo, swatch, swatchPx, width: W, height: H, rows: smoothRows, legs, crotch, top, bottom, shoulder, cx, chest, sleeves, mappable, colors };
}

/**
 * Background removal often leaves shadows or bedding stuck to the outline, most
 * of all between trouser legs. On plain garments, anything reachable from the
 * edge that is clearly not the garment's colour is peeled away.
 */
function peelBackground(px: Uint8ClampedArray, mask: Uint8Array, W: number, H: number): void {
  const list: number[][] = [];
  for (let y = 0; y < H; y += 5) for (let x = 0; x < W; x += 5) if (mask[y * W + x]) {
    const i = (y * W + x) * 4;
    list.push([px[i], px[i + 1], px[i + 2]]);
  }
  if (list.length < 80) return;
  const mid = [0, 1, 2].map((c) => percentile(list.map((q) => q[c]), 0.55));
  const dist = (r: number, g: number, b: number) => {
    // Weigh darkness less than hue: folds are dark, bedding is a different colour.
    const l = (r + g + b - mid[0] - mid[1] - mid[2]) / 3;
    return Math.hypot(r - mid[0] - l, g - mid[1] - l, b - mid[2] - l) * 2.1 + Math.abs(l) * 0.8;
  };
  const spreadOf = percentile(list.map((q) => dist(q[0], q[1], q[2])), 0.6);
  if (spreadOf > 30) return; // patterned: colour says nothing about background
  const limit = Math.max(34, spreadOf * 2.4);
  const queue: number[] = [];
  const seen = new Uint8Array(W * H);
  const visit = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = y * W + x;
    if (seen[i] || !mask[i]) return;
    seen[i] = 1;
    if (dist(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) > limit) queue.push(i);
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (mask[i] && (x === 0 || y === 0 || x === W - 1 || y === H - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - W] || !mask[i + W])) visit(x, y);
  }
  const before = mask.reduce((s, v) => s + v, 0);
  const gone: number[] = [];
  while (queue.length) {
    const i = queue.pop()!;
    gone.push(i);
    const x = i % W;
    const y = (i / W) | 0;
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  if (gone.length > before * 0.45) return;
  for (const i of gone) mask[i] = 0;
}

/** Running mean over outline rows so one stray pixel cannot kink a stripe. */
function steady(rows: Row[], span: number): Row[] {
  return rows.map((row, y) => {
    if (!row) return row;
    let l = 0;
    let r = 0;
    let n = 0;
    for (let d = -span; d <= span; d++) {
      const q = rows[y + d];
      if (!q) continue;
      l += q.l;
      r += q.r;
      n++;
    }
    return { l: l / n, r: r / n };
  });
}

function traceSleeve(solid: Uint8Array, W: number, H: number, cx: number, chest: number, shoulder: number, bottom: number, side: 0 | 1): SleeveMap | null {
  const dir = side === 0 ? -1 : 1;
  const edge = cx + dir * chest;
  const sx = edge - dir * chest * 0.12;
  const sy = shoulder + (bottom - shoulder) * 0.1;
  const pts: number[] = [];
  for (let y = shoulder; y <= bottom; y += 2) {
    for (let x = side === 0 ? 0 : Math.ceil(edge); x < (side === 0 ? edge : W); x += 2) {
      if (solid[y * W + Math.round(x)]) pts.push(x, y);
    }
  }
  if (pts.length / 2 < (W * H) / 4 / 90) return null;
  const far: { d: number; x: number; y: number }[] = [];
  for (let i = 0; i < pts.length; i += 2) far.push({ d: Math.hypot(pts[i] - sx, pts[i + 1] - sy), x: pts[i], y: pts[i + 1] });
  far.sort((a, b) => b.d - a.d);
  const tip = far.slice(0, Math.max(8, Math.floor(far.length * 0.08)));
  const ex = tip.reduce((s, p) => s + p.x, 0) / tip.length;
  const ey = tip.reduce((s, p) => s + p.y, 0) / tip.length;
  const len = Math.hypot(ex - sx, ey - sy) * 1.04;
  if (len < chest * 0.3) return null;
  const ax = (ex - sx) / Math.hypot(ex - sx, ey - sy);
  const ay = (ey - sy) / Math.hypot(ex - sx, ey - sy);
  const N = 32;
  const width = Array.from({ length: N }, () => ({ a: 0, b: 0 }));
  for (let i = 0; i < pts.length; i += 2) {
    const dx = pts[i] - sx;
    const dy = pts[i + 1] - sy;
    const t = Math.floor(((dx * ax + dy * ay) / len) * N);
    if (t < 0 || t >= N) continue;
    const u = -dx * ay + dy * ax;
    width[t].a = Math.min(width[t].a, u);
    width[t].b = Math.max(width[t].b, u);
  }
  for (let i = 0; i < N; i++) {
    if (width[i].b - width[i].a > 4) continue;
    const near = width.map((w, j) => ({ w, d: Math.abs(j - i) })).filter((q) => q.w.b - q.w.a > 4).sort((p, q) => p.d - q.d)[0];
    if (!near) return null;
    width[i] = { ...near.w };
  }
  const mids = width.slice(8, 30).map((w) => (w.a + w.b) / 2);
  return { sx, sy, ax, ay, len, mid: percentile(mids, 0.5) };
}

/** Finds the calmest patch of cloth so the back is plain fabric, not a stray logo. */
function cutSwatch(photo: HTMLCanvasElement, solid: Uint8Array, W: number, H: number, size: number): HTMLCanvasElement {
  const src = photo.getContext('2d')!.getImageData(0, 0, W, H).data;
  let best = { score: Infinity, x: Math.max(0, (W - size) >> 1), y: Math.max(0, (H - size) >> 1) };
  const step = Math.max(4, size >> 2);
  for (let y = 0; y + size < H; y += step) {
    for (let x = 0; x + size < W; x += step) {
      let n = 0;
      let inside = 0;
      const s = [0, 0, 0];
      const q = [0, 0, 0];
      for (let j = 0; j < size; j += 4) {
        for (let i = 0; i < size; i += 4) {
          const p = (y + j) * W + x + i;
          n++;
          if (!solid[p]) continue;
          inside++;
          for (let c = 0; c < 3; c++) {
            const v = src[p * 4 + c];
            s[c] += v;
            q[c] += v * v;
          }
        }
      }
      if (inside < n * 0.995) continue;
      let variance = 0;
      for (let c = 0; c < 3; c++) variance += q[c] / inside - (s[c] / inside) ** 2;
      if (variance < best.score) best = { score: variance, x, y };
    }
  }
  const out = document.createElement('canvas');
  out.width = out.height = 256;
  const g = out.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(photo, best.x, best.y, size, size, 0, 0, 256, 256);
  // Remove the patch's own light falloff, which would show as a repeating grid.
  const d = g.getImageData(0, 0, 256, 256);
  const N = 8;
  const cell = 256 / N;
  const mean = new Float32Array(N * N * 3);
  const all = [0, 0, 0];
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const m = (Math.floor(y / cell) * N + Math.floor(x / cell)) * 3;
      for (let c = 0; c < 3; c++) {
        const v = d.data[(y * 256 + x) * 4 + c];
        mean[m + c] += v / (cell * cell);
        all[c] += v / 65536;
      }
    }
  }
  const at = (gx: number, gy: number, c: number) => mean[(Math.min(N - 1, Math.max(0, gy)) * N + Math.min(N - 1, Math.max(0, gx))) * 3 + c];
  const flat = best.score < 900 ? 1 : 0;
  for (let y = 0; y < 256 && flat; y++) {
    for (let x = 0; x < 256; x++) {
      const fx = x / cell - 0.5;
      const fy = y / cell - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      for (let c = 0; c < 3; c++) {
        const low = (at(x0, y0, c) * (1 - tx) + at(x0 + 1, y0, c) * tx) * (1 - ty) + (at(x0, y0 + 1, c) * (1 - tx) + at(x0 + 1, y0 + 1, c) * tx) * ty;
        const i = (y * 256 + x) * 4 + c;
        d.data[i] = d.data[i] - low + all[c];
      }
    }
  }
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255;
  g.putImageData(d, 0, 0);
  return out;
}

function palette(px: Uint8ClampedArray, solid: Uint8Array, W: number, H: number, top: number, bottom: number): Palette {
  const mean = (y0: number, y1: number, from = 0.35, to = 0.65) => {
    const list: number[][] = [];
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, y1); y += 2) {
      for (let x = 0; x < W; x += 2) {
        const i = y * W + x;
        if (solid[i]) list.push([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]);
      }
    }
    if (!list.length) return [128, 128, 128];
    // Median by brightness: ignores highlights, laces and labels.
    list.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
    const mid = list.slice(Math.floor(list.length * from), Math.max(1, Math.ceil(list.length * to)));
    return [0, 1, 2].map((c) => mid.reduce((s, q) => s + q[c], 0) / mid.length);
  };
  const tall = bottom - top;
  const main = mean(top, bottom);
  // Indoor photos render white shoes grey, so lift neutral colours back up.
  const lift = (c: number[]) => {
    const hi = Math.max(...c);
    const lo = Math.min(...c);
    const k = hi - lo < 36 && hi > 95 ? Math.min(1.7, 236 / hi) : 1;
    return c.map((v) => v * k);
  };
  const upper = lift(mean(top + tall * 0.15, top + tall * 0.7, 0.55, 0.85));
  const sole = lift(mean(bottom - tall * 0.1, bottom));
  const css = (c: number[], k = 1) => hex(Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k));
  return { main: css(main), dark: css(main, 0.7), light: css(main, 1.25), sole: css(sole), upper: css(upper) };
}

/** Extends edge colours outwards so seams never sample the removed background. */
function bleed(data: ImageData, solid: Uint8Array, W: number, H: number): void {
  const px = data.data;
  const copy = (to: number, from: number) => {
    px[to * 4] = px[from * 4];
    px[to * 4 + 1] = px[from * 4 + 1];
    px[to * 4 + 2] = px[from * 4 + 2];
    px[to * 4 + 3] = 255;
  };
  const filled = new Uint8Array(H);
  for (let y = 0; y < H; y++) {
    const near = new Int32Array(W).fill(-1);
    let last = -1;
    for (let x = 0; x < W; x++) {
      if (solid[y * W + x]) last = x;
      near[x] = last;
    }
    if (last < 0) continue;
    filled[y] = 1;
    last = -1;
    for (let x = W - 1; x >= 0; x--) {
      if (solid[y * W + x]) last = x;
      else {
        const a = near[x];
        const b = last;
        const from = a < 0 ? b : b < 0 ? a : x - a < b - x ? a : b;
        copy(y * W + x, y * W + from);
      }
    }
  }
  let last = -1;
  for (let y = 0; y < H; y++) {
    if (filled[y]) last = y;
    else if (last >= 0) for (let x = 0; x < W; x++) copy(y * W + x, last * W + x);
  }
  last = -1;
  for (let y = H - 1; y >= 0; y--) {
    if (filled[y]) last = y;
    else if (last >= 0 && !filled.slice(0, y).some(Boolean)) for (let x = 0; x < W; x++) copy(y * W + x, last * W + x);
  }
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
}

/** Fabric for items with no usable photo: colour plus a drawn pattern, 24 cm per repeat. */
export function drawnSwatch(color: string, second: string | null | undefined, pattern: string | null | undefined): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  g.fillRect(0, 0, 512, 512);
  const [r, gg, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const light = 0.3 * r + 0.59 * gg + 0.11 * b > 140;
  const ink = second || (light ? '#2b2f38' : '#f1ede4');
  g.fillStyle = ink;
  g.strokeStyle = ink;
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  switch (pattern) {
    case 'striped':
      for (let i = 0; i < 8; i++) g.fillRect(0, i * 64, 512, 26);
      break;
    case 'plaid':
    case 'checked':
      g.globalAlpha = 0.42;
      for (let i = 0; i < 4; i++) {
        g.fillRect(0, i * 128, 512, 52);
        g.fillRect(i * 128, 0, 52, 512);
        g.fillRect(0, i * 128 + 86, 512, 7);
        g.fillRect(i * 128 + 86, 0, 7, 512);
      }
      break;
    case 'polka-dot':
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
        g.beginPath();
        g.arc(i * 64 + (j % 2 ? 48 : 16), j * 64 + 32, 12, 0, 7);
        g.fill();
      }
      break;
    case 'floral':
      for (let i = 0; i < 34; i++) {
        const x = rnd() * 512;
        const y = rnd() * 512;
        const s = 9 + rnd() * 13;
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) {
            g.beginPath();
            g.arc(x + ox + Math.cos(a) * s, y + oy + Math.sin(a) * s, s * 0.62, 0, 7);
            g.fill();
          }
        }
      }
      break;
    case 'camo':
    case 'animal-print':
      g.globalAlpha = 0.75;
      for (let i = 0; i < (pattern === 'camo' ? 26 : 90); i++) {
        const s = pattern === 'camo' ? 50 : 13;
        g.beginPath();
        g.ellipse(rnd() * 512, rnd() * 512, s * (0.6 + rnd()), s * (0.3 + rnd() * 0.5), rnd() * 3, 0, 7);
        g.fill();
      }
      break;
  }
  return c;
}
