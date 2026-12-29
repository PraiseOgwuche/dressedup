import * as THREE from 'three';

import { Rig } from './body';

export type MotionMode = 'idle' | 'walk' | 'pose';
/** How the shoes change the stance, in metres. */
export type Footing = { sole: number; heel: number };

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Catmull-Rom through evenly wrapped keys: [phase, value][] with phase in 0..1. */
function curve(keys: [number, number][], p: number): number {
  const n = keys.length;
  let i = n - 1;
  for (let k = 0; k < n; k++) if (p >= keys[k][0]) i = k;
  if (p < keys[0][0]) i = n - 1;
  const at = (j: number) => {
    const w = Math.floor(j / n);
    const k = keys[((j % n) + n) % n];
    return [k[0] + w, k[1]];
  };
  const base = p < keys[0][0] ? i - n : i;
  const [p0, p1, p2, p3] = [at(base - 1), at(base), at(base + 1), at(base + 2)];
  const t = (p - p1[0]) / (p2[0] - p1[0]);
  const m1 = ((p2[1] - p0[1]) / (p2[0] - p0[0])) * (p2[0] - p1[0]);
  const m2 = ((p3[1] - p1[1]) / (p3[0] - p1[0])) * (p2[0] - p1[0]);
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
}

const STANCE = 0.62;
const FOOT_PITCH: [number, number][] = [
  [0, 0.3], [0.09, 0.02], [0.36, -0.02], [0.5, -0.42], [0.62, -0.95], [0.72, -0.62], [0.86, 0.1], [0.95, 0.32],
];
const ARM_SWING: [number, number][] = [[0, -0.42], [0.25, -0.05], [0.5, 0.36], [0.75, 0.05]];

type FootPlan = { x: number; z: number; lift: number; pitch: number; turn: number };
type Plan = {
  pelvis: THREE.Vector3;
  pelvisRot: THREE.Euler;
  chest: THREE.Euler;
  head: THREE.Euler;
  feet: [FootPlan, FootPlan];
  arms: [{ swing: number; out: number; elbow: number; twist: number }, { swing: number; out: number; elbow: number; twist: number }];
};

export class Motion {
  mode: MotionMode = 'idle';
  yaw = 0;
  footing: Footing = { sole: 0, heel: 0 };
  /** Forward travel speed in m/s, used as headwind for the cloth. */
  speed = 0;
  private walk = 0;
  private stance = 0;
  private phase = 0;
  private time = 0;

  constructor(private rig: Rig) {}

  setRig(rig: Rig): void {
    this.rig = rig;
  }

  step(dt: number): void {
    this.time += dt;
    const ease = 1 - Math.exp(-dt * 3.2);
    this.walk += ((this.mode === 'walk' ? 1 : 0) - this.walk) * ease;
    this.stance += ((this.mode === 'pose' ? 1 : 0) - this.stance) * ease;
    if (this.walk < 0.001 && this.mode !== 'walk') this.phase = 0;
    this.phase = (this.phase + dt / 1.16) % 1;
    this.apply(this.plan());
  }

  private plan(): Plan {
    const { rig, time: t, phase: p } = this;
    const body = rig.body;
    const fem = 1 - body.shape.build;
    const leg = body.head('upperleg01.L').y;
    const hip = body.head('upperleg01.L').x;
    const wide = Math.max(0, body.shape.weight);
    const noise = (s: number, k: number) => Math.sin(t * s + k) * 0.6 + Math.sin(t * s * 1.73 + k * 2.1) * 0.4;

    // Standing: weight settles over one leg and slowly drifts to the other.
    const shift = Math.tanh(1.9 * Math.sin(t * 0.36 + 0.9)) * (1 - this.stance * 1) + this.stance;
    const breath = Math.sin(t * 1.55);
    const still: Plan = {
      pelvis: V(shift * 0.026, -0.006 - Math.abs(shift) * 0.004, 0),
      pelvisRot: new THREE.Euler(0.02, shift * -0.05, shift * mix(0.035, 0.065, fem)),
      chest: new THREE.Euler(-0.02 + breath * 0.008, shift * 0.05 + noise(0.31, 1) * 0.03, -shift * mix(0.045, 0.08, fem)),
      head: new THREE.Euler(0.02 + noise(0.43, 2) * 0.03, noise(0.29, 4) * 0.13 - this.stance * 0.22, shift * 0.02 + noise(0.37, 7) * 0.02),
      feet: [0, 1].map((side) => {
        const s = side === 0 ? 1 : -1;
        const free = Math.max(0, -s * shift);
        return {
          x: s * (hip * 0.92 + 0.012 + free * 0.02),
          z: free * 0.045 + this.stance * (side === 1 ? 0.07 : -0.01) - 0.01,
          lift: 0,
          pitch: 0,
          turn: s * (0.17 + free * 0.12),
        };
      }) as [FootPlan, FootPlan],
      arms: [0, 1].map((side) => {
        const s = side === 0 ? 1 : -1;
        return {
          swing: 0.03 + noise(0.5, side * 3) * 0.02 + s * shift * 0.03,
          out: 0.15 + wide * 0.09 + breath * 0.006 + Math.max(0, s * shift) * 0.03 * fem,
          elbow: 0.24 + noise(0.41, side * 5) * 0.03,
          twist: 0,
        };
      }) as Plan['arms'],
    };
    if (this.walk < 0.001) return still;

    const stride = leg * 1.28;
    const foot = (phase: number, s: number): FootPlan => {
      const reach = (stride * STANCE) / 2;
      let z: number;
      let lift = 0;
      if (phase < STANCE) z = mix(reach, -reach, phase / STANCE);
      else {
        const u = (phase - STANCE) / (1 - STANCE);
        z = mix(-reach, reach, u * u * (3 - 2 * u) * 0.55 + u * 0.45);
        lift = Math.sin(Math.PI * u) ** 1.4 * 0.035;
      }
      return { x: s * mix(hip * 0.55, hip * 0.3, fem), z: z + 0.02, lift, pitch: curve(FOOT_PITCH, phase), turn: s * 0.07 };
    };
    const TAU = Math.PI * 2;
    const sway = Math.sin(TAU * (p - 0.06));
    const twist = Math.cos(TAU * (p - 0.02));
    const walk: Plan = {
      pelvis: V(sway * 0.017, -0.034 + Math.cos(2 * TAU * (p - 0.31)) * 0.015, 0),
      pelvisRot: new THREE.Euler(0.045, -twist * 0.11, sway * mix(0.035, 0.075, fem)),
      chest: new THREE.Euler(-0.02, twist * 0.2, -sway * mix(0.04, 0.085, fem)),
      head: new THREE.Euler(-0.015 + Math.cos(2 * TAU * p) * 0.01, -twist * 0.09, sway * 0.01),
      feet: [foot(p, 1), foot((p + 0.5) % 1, -1)],
      arms: [0, 1].map((side) => {
        const q = (p + side * 0.5) % 1;
        const swing = curve(ARM_SWING, q);
        return { swing: swing * 0.92, out: 0.14 + wide * 0.09, elbow: 0.34 + Math.max(0, swing) * 0.5, twist: 0 };
      }) as Plan['arms'],
    };
    return blend(still, walk, smooth(0, 1, this.walk));
  }

  private apply(plan: Plan): void {
    const { rig } = this;
    const body = rig.body;
    const yaw = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), this.yaw);
    const { sole, heel } = this.footing;
    this.speed = this.walk * 1.35;

    // --- feet first, so the pelvis can sit at a height both legs can reach
    const feet = [0, 1].map((side) => {
      const S = side === 0 ? 'L' : 'R';
      const f = plan.feet[side];
      const ankle = body.head(`foot.${S}`);
      const ball = body.head(`toe1-1.${S}`);
      const heelPt = V(ankle.x, 0, ankle.z - 0.045);
      const ballPt = V(ball.x, 0, ball.z);
      const restTurn = Math.atan2(ball.x - ankle.x, ball.z - ankle.z);
      const len = Math.hypot(ball.x - ankle.x, ball.z - ankle.z) + 0.045;
      const arch = Math.asin(Math.min(0.85, heel / len));
      const flat = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), f.turn - restTurn);
      const side3 = V(1, 0, 0).applyAxisAngle(V(0, 1, 0), f.turn);
      const pitchNow = -f.pitch + arch;
      const rot = new THREE.Quaternion().setFromAxisAngle(side3, pitchNow).multiply(flat);
      // Heel strike pivots on the heel, push-off on the ball of the foot.
      const onBall = f.pitch <= 0;
      const pivotRest = onBall ? ballPt : heelPt;
      const target = V(f.x, sole + f.lift, f.z);
      const ballFlat = target.clone().add(ballPt.clone().sub(V(ankle.x, 0, ankle.z)).applyQuaternion(flat));
      const heelFlat = target.clone().add(heelPt.clone().sub(V(ankle.x, 0, ankle.z)).applyQuaternion(flat));
      if (!onBall) heelFlat.y += heel;
      const pivot = onBall ? ballFlat : heelFlat;
      const anklePos = ankle.clone().sub(pivotRest).applyQuaternion(rot).add(pivot);
      const toeBend = Math.min(0.75, Math.max(0, pitchNow));
      const toe = new THREE.Quaternion().setFromAxisAngle(side3, pitchNow - toeBend).multiply(flat);
      return { S, rot, toe, ankle: anklePos, turn: f.turn };
    });

    const root = body.head('root');
    const hipL = body.head('upperleg01.L');
    const pelvisQ = new THREE.Quaternion().setFromEuler(plan.pelvisRot);
    let rootY = root.y + sole + heel * 0.9 + plan.pelvis.y;
    for (const f of feet) {
      const hipRest = body.head(`upperleg01.${f.S}`);
      const l1 = body.head(`lowerleg01.${f.S}`).distanceTo(hipRest);
      const l2 = body.head(`foot.${f.S}`).distanceTo(body.head(`lowerleg01.${f.S}`));
      const off = hipRest.clone().sub(root).applyQuaternion(pelvisQ);
      const dx = plan.pelvis.x + off.x - f.ankle.x;
      const dz = plan.pelvis.z + off.z - f.ankle.z;
      const maxLen = (l1 + l2) * 0.993;
      const maxY = Math.sqrt(Math.max(0.01, maxLen * maxLen - dx * dx - dz * dz)) + f.ankle.y - off.y;
      rootY = Math.min(rootY, maxY);
    }

    const world = (q: THREE.Quaternion) => yaw.clone().multiply(q);
    const ri = rig.index('root');
    rig.p[ri].set(plan.pelvis.x, rootY, root.z + plan.pelvis.z).applyQuaternion(yaw);
    rig.q[ri].copy(world(pelvisQ));

    // --- spine: spread the bend over the column so nothing creases
    const chain: [string, number][] = [['spine05', 0.12], ['spine04', 0.2], ['spine03', 0.24], ['spine02', 0.24], ['spine01', 0.2]];
    const { chest } = plan;
    for (const [name, k] of chain) {
      rig.rotate(rig.index(name), new THREE.Quaternion().setFromEuler(new THREE.Euler(chest.x * k, chest.y * k, chest.z * k)));
    }
    const h = plan.head;
    for (const [name, k] of [['neck01', 0.2], ['neck02', 0.2], ['neck03', 0.2], ['head', 0.4]] as [string, number][]) {
      rig.rotate(rig.index(name), new THREE.Quaternion().setFromEuler(new THREE.Euler(h.x * k, h.y * k, h.z * k)));
    }

    // --- legs
    for (const f of feet) {
      const { S } = f;
      rig.rotate(rig.index(`pelvis.${S}`), new THREE.Quaternion());
      const i1 = rig.index(`upperleg01.${S}`);
      const i3 = rig.index(`lowerleg01.${S}`);
      const i5 = rig.index(`foot.${S}`);
      rig.place(i1);
      const r1 = body.head(`upperleg01.${S}`);
      const r3 = body.head(`lowerleg01.${S}`);
      const r5 = body.head(`foot.${S}`);
      const hipP = rig.p[i1];
      const ankle = f.ankle.clone().applyQuaternion(yaw);
      const l1 = r3.distanceTo(r1);
      const l2 = r5.distanceTo(r3);
      const to = ankle.clone().sub(hipP);
      const d = Math.min(to.length(), (l1 + l2) * 0.9995);
      to.normalize();
      const pole = V(Math.sin(f.turn * 0.8), 0, Math.cos(f.turn * 0.8)).applyQuaternion(yaw);
      pole.addScaledVector(to, -pole.dot(to)).normalize();
      const a = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
      const knee = hipP.clone().addScaledVector(to, Math.cos(a) * l1).addScaledVector(pole, Math.sin(a) * l1);
      const thigh = knee.clone().sub(hipP).normalize();
      const shin = hipP.clone().addScaledVector(to, d).sub(knee).normalize();
      const fwd = V(0, 0, 1);
      const qThigh = align(r3.clone().sub(r1).normalize(), fwd, thigh, pole);
      const qShin = align(r5.clone().sub(r3).normalize(), fwd, shin, pole);
      rig.set(i1, qThigh);
      rig.rotate(rig.index(`upperleg02.${S}`), new THREE.Quaternion());
      rig.set(i3, qShin);
      rig.rotate(rig.index(`lowerleg02.${S}`), new THREE.Quaternion());
      rig.set(i5, world(f.rot));
      rig.set(rig.index(`toe1-1.${S}`), world(f.toe));
    }

    // --- arms hang from the ribcage and swing about it
    const chestQ = rig.q[rig.index('spine01')];
    for (const side of [0, 1]) {
      const S = side === 0 ? 'L' : 'R';
      const s = side === 0 ? 1 : -1;
      const arm = plan.arms[side];
      rig.rotate(rig.index(`clavicle.${S}`), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -s * 0.05)));
      rig.rotate(rig.index(`shoulder01.${S}`), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -s * 0.16)));
      const sh = body.head(`upperarm01.${S}`);
      const el = body.head(`lowerarm01.${S}`);
      const wr = body.head(`wrist.${S}`);
      const upR = el.clone().sub(sh).normalize();
      const loR = wr.clone().sub(el).normalize();
      const hingeR = upR.clone().cross(loR).normalize();
      const up = V(s * Math.sin(arm.out), -Math.cos(arm.out), 0).applyAxisAngle(V(1, 0, 0), -arm.swing).normalize();
      // The elbow only folds forward, and slightly across the body.
      const bendAxis = V(-1, s * -0.12, s * 0.22).normalize();
      bendAxis.addScaledVector(up, -bendAxis.dot(up)).normalize();
      const lo = up.clone().applyAxisAngle(bendAxis, arm.elbow);
      const frame = chestQ.clone();
      const soft = world(new THREE.Quaternion());
      frame.slerp(soft, 0.45);
      const upW = up.applyQuaternion(frame);
      const loW = lo.applyQuaternion(frame);
      const hingeW = bendAxis.clone().applyQuaternion(frame);
      rig.set(rig.index(`upperarm01.${S}`), align(upR, hingeR, upW, hingeW));
      rig.rotate(rig.index(`upperarm02.${S}`), new THREE.Quaternion());
      const qLo = align(loR, hingeR, loW, hingeW);
      rig.set(rig.index(`lowerarm01.${S}`), qLo);
      const twist = (k: number) => new THREE.Quaternion().setFromAxisAngle(loW, s * k);
      rig.set(rig.index(`lowerarm02.${S}`), twist(PALM_TURN * 0.5).multiply(qLo));
      const qHand = twist(PALM_TURN).multiply(qLo);
      rig.set(rig.index(`wrist.${S}`), qHand);
      this.curlFingers(S, s);
    }
    rig.commit();
  }

  private curlFingers(S: string, s: number): void {
    const { rig } = this;
    const body = rig.body;
    const wrist = body.head(`wrist.${S}`);
    const index = body.head(`finger2-1.${S}`).clone().sub(wrist);
    const pinky = body.head(`finger5-1.${S}`).clone().sub(wrist);
    const palm = index.cross(pinky).multiplyScalar(s).normalize();
    for (let f = 1; f <= 5; f++) {
      for (let j = 1; j <= 3; j++) {
        const name = `finger${f}-${j}.${S}`;
        const i = rig.index(name);
        const dir = body.tail(name).clone().sub(body.head(name)).normalize();
        const axis = dir.clone().cross(palm).normalize();
        const amount = f === 1 ? 0.1 : (0.16 + (f - 2) * 0.045) * (j === 1 ? 0.8 : 1.15);
        rig.rotate(i, new THREE.Quaternion().setFromAxisAngle(axis, -amount));
      }
    }
  }
}

/** Forearm roll that brings the palms round to face the thighs. */
const PALM_TURN = 0.35;

const mA = new THREE.Matrix4();
const mB = new THREE.Matrix4();
/** Rotation taking the frame (dirA, sideA) onto (dirB, sideB). */
function align(dirA: THREE.Vector3, sideA: THREE.Vector3, dirB: THREE.Vector3, sideB: THREE.Vector3): THREE.Quaternion {
  const basis = (m: THREE.Matrix4, d: THREE.Vector3, s: THREE.Vector3) => {
    const x = d.clone().normalize();
    const y = s.clone().addScaledVector(x, -s.dot(x)).normalize();
    return m.makeBasis(x, y, x.clone().cross(y));
  };
  basis(mA, dirA, sideA);
  basis(mB, dirB, sideB);
  return new THREE.Quaternion().setFromRotationMatrix(mB.multiply(mA.transpose()));
}

function blend(a: Plan, b: Plan, k: number): Plan {
  const eul = (x: THREE.Euler, y: THREE.Euler) => new THREE.Euler(mix(x.x, y.x, k), mix(x.y, y.y, k), mix(x.z, y.z, k));
  const obj = <T extends Record<string, number>>(x: T, y: T): T =>
    Object.fromEntries(Object.keys(x).map((key) => [key, mix(x[key], y[key], k)])) as T;
  return {
    pelvis: a.pelvis.clone().lerp(b.pelvis, k),
    pelvisRot: eul(a.pelvisRot, b.pelvisRot),
    chest: eul(a.chest, b.chest),
    head: eul(a.head, b.head),
    feet: [obj(a.feet[0], b.feet[0]), obj(a.feet[1], b.feet[1])],
    arms: [obj(a.arms[0], b.arms[0]), obj(a.arms[1], b.arms[1])],
  };
}
