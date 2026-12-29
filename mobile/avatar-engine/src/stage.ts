import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

import { BodyShape, DEFAULT_SHAPE, ResolvedBody, Rig } from './body';
import { Carry, baseLayer, buildAccessory, buildBag, buildHeadwear, buildShoes } from './extras';
import { DEFAULT_LOOK, Figure, Look } from './figure';
import { Garment } from './garment';
import { Motion } from './motion';
import { Dressform } from './pattern';
import { loadImage, readPhoto } from './photo';
import { ItemInput, patternFor } from './spec';

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
  shape: BodyShape = { ...DEFAULT_SHAPE };
  look: Look = { ...DEFAULT_LOOK };
  body!: ResolvedBody;
  rig!: Rig;
  figure!: Figure;
  motion!: Motion;
  form!: Dressform;
  garments: Garment[] = [];
  items: ItemInput[] = [];
  private worn: THREE.Object3D[] = [];
  private carry: Carry[] = [];
  private dressToken = 0;
  /** Constraint passes per substep; lowered automatically on slow phones. */
  private quality = 3;
  background = '#F4F1EC';
  paused = false;
  /** Slow turntable speed in rad/s; 0 stands still. */
  autoTurn = 0;
  zoom = 0;
  private focusY = 0.6;
  private targetYaw = 0;
  private spin = 0;
  private turning = false;
  private last = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(3, window.devicePixelRatio || 1));
    this.renderer.setClearColor(this.background);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();

    const key = new THREE.DirectionalLight('#fff6ee', 2.35);
    key.position.set(1.15, 3.9, 2.5);
    key.target.position.set(0, 0.9, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -1.05, right: 1.05, top: 1.25, bottom: -1.15, near: 1, far: 7 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.012;
    key.shadow.radius = 7;
    const fill = new THREE.DirectionalLight('#dfe9ff', 0.55);
    fill.position.set(-2.6, 1.6, 1.8);
    const rim = new THREE.DirectionalLight('#ffffff', 1.5);
    rim.position.set(-1.2, 2.6, -2.8);
    this.scene.add(key, key.target, fill, rim);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 48), new THREE.ShadowMaterial({ opacity: 0.16 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    void this.rebuild();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  async rebuild(): Promise<void> {
    if (this.figure) {
      this.scene.remove(this.figure.group);
      this.figure.dispose();
    }
    this.body = new ResolvedBody(this.shape);
    this.rig = new Rig(this.body);
    this.figure = new Figure(this.body, this.rig, this.look);
    if (this.motion) this.motion.setRig(this.rig);
    else this.motion = new Motion(this.rig);
    this.motion.yaw = this.targetYaw;
    this.scene.add(this.figure.group);
    this.form = new Dressform(this.body);
    await this.dress(this.items);
  }

  /** Dresses the avatar. Photos are decoded first so nothing appears half-made. */
  async dress(items: ItemInput[]): Promise<void> {
    const token = ++this.dressToken;
    const photos = await Promise.all(items.map((i) => (i.photo ? loadImage(i.photo).catch(() => null) : null)));
    if (token !== this.dressToken) return;
    // A new look is shown from the front, however the last one was left turned.
    if (items.some((i) => !this.items.some((old) => old.id === i.id))) {
      this.targetYaw = Math.round(this.targetYaw / (2 * Math.PI)) * 2 * Math.PI;
      this.spin = 0;
    }
    this.items = items;
    for (const g of this.garments) {
      this.scene.remove(g.group);
      g.dispose();
    }
    for (const o of this.worn) {
      this.scene.remove(o);
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const mat of mesh.material ? [mesh.material].flat() : []) {
          (mat as THREE.MeshStandardMaterial).map?.dispose();
          mat.dispose();
        }
      });
    }
    this.garments = [];
    this.worn = [];
    this.carry = [];
    const { form, rig, figure, renderer } = this;
    const layers = new Float32Array(form.mesh.v.length);
    const show = (o: THREE.Object3D) => {
      this.worn.push(o);
      this.scene.add(o);
    };
    const object = (i: number) => (photos[i] ? readPhoto(photos[i]!, 'object') : null);

    // Shoes set the stance, so they come before anything is simulated.
    let covered: ((v: number) => boolean) | null = null;
    const legsOn = items.find((i) => i.slot === 'bottom');
    const lp = legsOn && patternFor(legsOn);
    const longLegs = !!lp && lp.kind === 'bottom' && lp.legHem > 1.6 && lp.leg !== 'skinny';
    this.motion.footing = { sole: 0, heel: 0 };
    items.forEach((item, i) => {
      if (item.slot !== 'shoes') return;
      const s = buildShoes(item, form, rig, figure.rest, object(i), longLegs);
      this.motion.footing = s.footing;
      covered = s.covered;
      show(s.group);
    });
    this.motion.step(0);

    const cloth = items
      .map((item, i) => ({ item, photo: photos[i], pattern: patternFor(item) }))
      .filter((c) => ['top', 'bottom', 'dress', 'outerwear'].includes(c.item.slot));
    const bottom = cloth.find((c) => c.item.slot === 'bottom');
    for (const c of cloth) {
      if (c.item.slot !== 'top' || !bottom) continue;
      const formal = c.pattern.collar === 'shirt' && c.pattern.fabric.name === 'woven' && /trouser|chino|suit|slack/.test(`${bottom.item.subcategory} ${bottom.item.name}`.toLowerCase());
      const skirt = bottom.pattern.kind === 'skirt' && !c.pattern.ribbed && c.pattern.collar !== 'hood';
      if (formal || skirt) c.pattern.tucked = true;
    }
    if (cloth.some((c) => c.pattern.layer === 2)) for (const c of cloth) if (c.pattern.layer === 1 && c.item.slot !== 'bottom') c.pattern.loose = Math.min(c.pattern.loose, 0.34);
    const order = (p: (typeof cloth)[number]) => (p.pattern.layer === 2 ? 3 : p.item.slot === 'bottom' ? 1 : p.pattern.tucked ? 0 : 2);
    cloth.sort((a, b) => order(a) - order(b));
    const outer = cloth.find((c) => c.pattern.layer === 2);
    // Coat tails need to clear whatever is on the legs.
    const b = bottom?.pattern;
    const legRoom = !b ? 0.006 : b.leg === 'skinny' ? 0.012 : (b.leg === 'wide' ? 0.06 : 0.024) + b.loose * 0.02;
    for (const c of cloth) this.garments.push(new Garment(c.item, c.pattern, { form, rig, worn: layers, renderer, photo: c.photo, legRoom }));
    if (outer) for (const g of this.garments) if (g.pattern.layer === 1) g.cloth.keepUnder(g.mesh);
    for (const g of this.garments) this.scene.add(g.group);

    const top = cloth.some((c) => c.pattern.kind !== 'bottom' && c.pattern.kind !== 'skirt');
    const legs = cloth.some((c) => c.pattern.kind !== 'top' && c.pattern.kind !== 'outer');
    if (!top || !legs) show(baseLayer(form, rig, { top: !top, bottom: !legs }));
    figure.setHat(items.some((i) => i.slot === 'headwear'), this.look);
    items.forEach((item, i) => {
      if (item.slot === 'headwear') show(buildHeadwear(item, this.body, rig, figure.rest, object(i)));
      if (item.slot === 'accessory') show(buildAccessory(item, form, rig, layers, object(i)));
      if (item.slot === 'bag') {
        const bag = buildBag(item, form, rig, photos[i] ? readPhoto(photos[i]!, 'skirt') : null, renderer);
        this.carry.push(bag);
        show(bag.group);
      }
    });
    this.hideCovered(covered);
    for (let i = 0; i < 40; i++) this.simulate(1 / 60);
    this.frame();
  }

  /** Removes skin that sits well inside the clothes. */
  private hideCovered(shoes: ((v: number) => boolean) | null): void {
    const skin = this.figure.rest;
    const out = new Uint8Array(skin.length / 3);
    const cell = 0.03;
    const key = (x: number, y: number, z: number) => (Math.floor(x / cell) + 512) * 1048576 + (Math.floor(y / cell) + 512) * 1024 + Math.floor(z / cell) + 512;
    const grid = new Map<number, { p: number[]; edge: number }[]>();
    for (const g of this.garments) {
      const edge = g.mesh.v.filter((v) => v.edge);
      for (const v of g.mesh.v) {
        if (v.trim || v.hang > 0) continue;
        let d = 1;
        for (const e of edge) d = Math.min(d, (e.s[0] - v.s[0]) ** 2 + (e.s[1] - v.s[1]) ** 2 + (e.s[2] - v.s[2]) ** 2);
        const k = key(...v.s);
        const list = grid.get(k);
        const entry = { p: v.s, edge: Math.sqrt(d) };
        if (list) list.push(entry);
        else grid.set(k, [entry]);
      }
    }
    // Legs under a closed skirt can't be seen, so they can't show through it either.
    const skirts = this.garments
      .filter((g) => g.pattern.kind === 'skirt' || g.pattern.kind === 'dress')
      .map((g) => {
        const hang = g.mesh.v.filter((v) => v.hang > 0);
        const top = Math.max(...hang.map((v) => v.p[1]));
        const near = hang.filter((v) => v.p[1] > top - 0.05);
        return {
          // The skirt bends more gently than the hip inside it, so hide a little above the join.
          top: top + 0.05,
          low: Math.min(...hang.map((v) => v.p[1])) + 0.07 + g.pattern.flare * 0.12,
          // Hands hang at the same height, further out.
          wide: Math.max(...near.map((v) => Math.abs(v.p[0]))) + 0.02,
        };
      });
    for (let i = 0; i < out.length; i++) {
      const [x, y, z] = [skin[i * 3], skin[i * 3 + 1], skin[i * 3 + 2]];
      if (skirts.some((s) => y < s.top && y > s.low && Math.abs(x) < s.wide)) {
        out[i] = 1;
        continue;
      }
      if (shoes?.(i)) {
        out[i] = 1;
        continue;
      }
      let best = 0.02 ** 2;
      let edge = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        for (const q of grid.get(key(x + a * cell, y + b * cell, z + c * cell)) ?? []) {
          const d = (q.p[0] - x) ** 2 + (q.p[1] - y) ** 2 + (q.p[2] - z) ** 2;
          if (d < best) {
            best = d;
            edge = q.edge;
          }
        }
      }
      if (edge > 0.032) out[i] = 1;
    }
    this.figure.hide(out);
  }

  private simulate(dt: number): void {
    const { yaw, speed } = this.motion;
    this.motion.step(dt);
    const air = { x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed };
    for (const g of this.garments) g.step(dt, air, 2, this.quality);
    for (const c of this.carry) c.update(dt);
  }

  /** Places the camera for the current zoom: 0 = whole outfit, 1 = close up. */
  frame(): void {
    const tall = this.body.height + this.motion.footing.sole + this.motion.footing.heel;
    const z = this.zoom;
    const fit = Math.max(1, 0.62 / this.camera.aspect);
    // Leave headroom for hats and hair as well as the floor shadow.
    const far = ((tall + 0.24) / 2 / Math.tan((this.camera.fov * Math.PI) / 360)) * fit;
    const dist = THREE.MathUtils.lerp(far, 1.15, z);
    const y = THREE.MathUtils.lerp(tall / 2 + 0.035, this.focusY * tall, Math.min(1, z * 1.6));
    this.camera.position.set(0, y + 0.1 * (1 - z), dist);
    this.camera.lookAt(0, y, 0);
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.frame();
  }

  /** Recolours or restyles in place; only a new body shape needs new clothes. */
  async setLook(look: Partial<Look>): Promise<void> {
    const before = this.look;
    this.look = { ...before, ...look };
    if (this.look.skin !== before.skin) this.figure.setSkin(this.look.skin);
    if (this.look.hair !== before.hair || this.look.hairStyle !== before.hairStyle) this.figure.setHat(this.items.some((i) => i.slot === 'headwear'), this.look);
    if (this.look.eyes !== before.eyes) this.figure.setEyes(this.look.eyes);
  }

  async setShape(shape: Partial<BodyShape>): Promise<void> {
    const next = { ...this.shape, ...shape };
    if (JSON.stringify(next) === JSON.stringify(this.shape)) return;
    this.shape = next;
    await this.rebuild();
    this.frame();
  }

  /** Turns the avatar by a finger movement in points; vertical pans when zoomed. */
  drag(dx: number, dy: number): void {
    this.turning = true;
    this.spin = dx * 0.55;
    this.targetYaw += dx * 0.0105;
    if (this.zoom > 0.05) this.focusY = THREE.MathUtils.clamp(this.focusY + dy * 0.0016 * (1 - this.zoom * 0.5), 0.05, 0.97);
    this.frame();
  }

  /** Zooms by the change in distance between two fingers, in points. */
  pinch(by: number): void {
    this.turning = true;
    this.zoom = THREE.MathUtils.clamp(this.zoom + by / 260, 0, 1);
    this.frame();
  }

  release(): void {
    this.turning = false;
  }

  /** Double tap: look closely at a height (0 top .. 1 bottom), or step back. */
  toggleZoom(at: number): void {
    this.zoom = this.zoom > 0.05 ? 0 : 0.6;
    this.focusY = 1 - at * 0.98;
    this.frame();
  }

  tick(dt: number): void {
    // Follow the finger with a little weight, then coast; clothes feel the turn.
    if (!this.turning) {
      this.targetYaw += this.spin * dt;
      this.spin *= Math.exp(-dt * 3.2);
      if (this.autoTurn && Math.abs(this.spin) < 0.05) this.targetYaw += this.autoTurn * dt;
    }
    this.motion.yaw += (this.targetYaw - this.motion.yaw) * (1 - Math.exp(-dt * 13));
    this.simulate(dt);
    this.figure.animate(dt);
    this.renderer.render(this.scene, this.camera);
  }

  setBackground(color: string): void {
    this.background = color;
    this.renderer.setClearColor(color);
  }

  /** A still of the current pose, for sharing. */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/jpeg', 0.9);
  }

  start(): void {
    let slow = 0;
    let apart = 0;
    const sharpness = (ratio: number) => {
      this.renderer.setPixelRatio(ratio);
      this.resize();
    };
    const loop = (now: number) => {
      requestAnimationFrame(loop);
      const real = (now - this.last) / 1000 || 0.016;
      this.last = now;
      if (this.paused || (window as unknown as { hold?: boolean }).hold) return;
      const began = performance.now();
      this.tick(Math.min(0.034, real));
      // Trade sharpness and constraint passes for a steady frame rate. Capped, so
      // one long frame while something loads doesn't count as a slow phone.
      slow = slow * 0.97 + Math.min(30, performance.now() - began) * 0.03;
      apart = apart * 0.97 + Math.min(0.06, real) * 0.03;
      const ratio = this.renderer.getPixelRatio();
      if (apart > 0.024 && ratio > 2) {
        sharpness(2);
        apart = 0;
      }
      if (slow > 13 && this.quality > 1) {
        this.quality--;
        slow = 6;
      } else if (slow > 14 && ratio > 1.25) {
        sharpness(1.25);
        slow = 6;
      }
    };
    requestAnimationFrame(loop);
  }
}
