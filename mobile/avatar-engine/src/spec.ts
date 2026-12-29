/** What the app tells the engine about one item, and the pattern it turns into. */

export type ItemInput = {
  id: string;
  slot: 'top' | 'bottom' | 'dress' | 'outerwear' | 'shoes' | 'headwear' | 'bag' | 'accessory';
  category?: string | null;
  subcategory?: string | null;
  name?: string | null;
  color?: string | null;
  secondaryColor?: string | null;
  pattern?: string | null;
  material?: string | null;
  fit?: string | null;
  /** Cut details read from the photo by the backend; all optional. */
  cut?: Partial<Cut> | null;
  /** data: URI of the background-removed photo. */
  photo?: string | null;
};

export type Cut = {
  sleeve: 'none' | 'cap' | 'short' | 'elbow' | 'three-quarter' | 'long';
  neckline: Neckline;
  collar: 'none' | 'shirt' | 'polo' | 'lapel' | 'stand' | 'hood';
  front: 'closed' | 'open' | 'buttoned' | 'zip';
  length: 'cropped' | 'waist' | 'hip' | 'thigh' | 'knee' | 'midi' | 'ankle';
  leg: 'skinny' | 'slim' | 'straight' | 'wide' | 'flare' | 'jogger';
  silhouette: 'fitted' | 'straight' | 'a-line' | 'full';
  toe: 'round' | 'pointed' | 'square' | 'open';
  heel: 'flat' | 'low' | 'mid' | 'high' | 'platform';
  shaft: 'low' | 'ankle' | 'calf' | 'knee';
  /** How the item was photographed; only laid-out photos can be mapped on. */
  view: 'flat' | 'hanger' | 'worn' | 'folded' | 'angled';
};

export type Neckline = 'crew' | 'v' | 'scoop' | 'square' | 'turtle' | 'boat' | 'strapless' | 'halter' | 'strappy';
export type LegStyle = Cut['leg'];

export type ClothPattern = {
  kind: 'top' | 'bottom' | 'skirt' | 'dress' | 'jumpsuit' | 'outer';
  /** Arm coordinate of the cuff: 0 shoulder, 1 elbow, 2 wrist. */
  sleeve: number;
  neckline: Neckline;
  collar: Cut['collar'];
  front: Cut['front'];
  /** 0 waist, 1 hip, 2 knee, 3 ankle. Only for things that hang from above. */
  hem: number;
  /** Leg coordinate of the hem: 0 hip, 1 knee, 2 ankle. */
  legHem: number;
  leg: LegStyle;
  flare: number;
  /** 0 second skin .. 1 oversized. */
  loose: number;
  ribbed: boolean;
  waistband: boolean;
  fabric: Fabric;
  layer: number;
  tucked: boolean;
  /** The mapped photo supplies the front of the collar. */
  photoCollar?: boolean;
};

export type Fabric = {
  name: 'jersey' | 'knit' | 'denim' | 'woven' | 'leather' | 'silk' | 'wool' | 'fleece' | 'puffer' | 'lycra' | 'linen';
  /** Mass-normalised bend resistance, 0..1. */
  stiff: number;
  /** Fraction of stretch tolerated. */
  stretch: number;
  thick: number;
  rough: number;
  sheen: number;
};

const FABRICS: Record<Fabric['name'], Fabric> = {
  jersey: { name: 'jersey', stiff: 0.12, stretch: 0.03, thick: 0.0012, rough: 0.86, sheen: 0.2 },
  knit: { name: 'knit', stiff: 0.22, stretch: 0.04, thick: 0.004, rough: 0.92, sheen: 0.45 },
  denim: { name: 'denim', stiff: 0.55, stretch: 0.004, thick: 0.002, rough: 0.84, sheen: 0.08 },
  woven: { name: 'woven', stiff: 0.26, stretch: 0.006, thick: 0.001, rough: 0.78, sheen: 0.12 },
  linen: { name: 'linen', stiff: 0.32, stretch: 0.005, thick: 0.0012, rough: 0.9, sheen: 0.1 },
  leather: { name: 'leather', stiff: 0.7, stretch: 0.004, thick: 0.0025, rough: 0.42, sheen: 0 },
  silk: { name: 'silk', stiff: 0.03, stretch: 0.008, thick: 0.0006, rough: 0.47, sheen: 0.5 },
  wool: { name: 'wool', stiff: 0.6, stretch: 0.006, thick: 0.004, rough: 0.94, sheen: 0.5 },
  fleece: { name: 'fleece', stiff: 0.36, stretch: 0.02, thick: 0.0035, rough: 0.95, sheen: 0.4 },
  puffer: { name: 'puffer', stiff: 0.75, stretch: 0.004, thick: 0.02, rough: 0.46, sheen: 0.05 },
  lycra: { name: 'lycra', stiff: 0.1, stretch: 0.06, thick: 0.001, rough: 0.6, sheen: 0.15 },
};

const has = (text: string, ...words: string[]) => words.some((w) => text.includes(w));

function fabricFor(item: ItemInput, text: string, sub: string): Fabric {
  const m = (item.material ?? '').toLowerCase();
  const pick = (): Fabric['name'] => {
    if (has(text, 'puffer', 'down jacket', 'quilted') || m === 'down') return 'puffer';
    if (has(m, 'denim') || has(text, 'denim') || sub === 'jeans') return 'denim';
    if (has(m, 'leather', 'suede')) return 'leather';
    if (has(m, 'silk', 'viscose', 'satin') || has(text, 'satin', 'silk')) return 'silk';
    if (has(m, 'linen')) return 'linen';
    if (has(sub, 'sweater', 'cardigan') || has(text, 'knit', 'turtleneck')) return 'knit';
    if (has(m, 'wool', 'cashmere') || sub === 'coat') return 'wool';
    if (has(sub, 'hoodie', 'joggers', 'tracksuit') || has(text, 'sweatshirt', 'fleece', 'sweatpant')) return 'fleece';
    if (has(sub, 'leggings', 'sports-bra', 'bikini', 'one-piece', 'athletic-top')) return 'lycra';
    if (has(sub, 't-shirt', 'tank', 'polo', 'undershirt')) return 'jersey';
    return 'woven';
  };
  return { ...FABRICS[pick()] };
}

const SLEEVE: Record<Cut['sleeve'], number> = { none: 0, cap: 0.24, short: 0.56, elbow: 0.92, 'three-quarter': 1.45, long: 1.97 };
const HEM: Record<Cut['length'], number> = { cropped: 0.1, waist: 0.45, hip: 0.92, thigh: 1.4, knee: 1.95, midi: 2.5, ankle: 2.93 };

const LOOSE: Record<string, number> = { tight: 0.04, fitted: 0.12, slim: 0.2, regular: 0.45, relaxed: 0.7, loose: 0.8, oversized: 1, baggy: 1 };

/** Chooses the pattern: photo-read cut details first, then the item's type and name. */
export function patternFor(item: ItemInput): ClothPattern {
  const sub = (item.subcategory ?? '').toLowerCase();
  const cat = (item.category ?? '').toLowerCase();
  const text = `${sub} ${item.name ?? ''}`.toLowerCase();
  const cut = item.cut ?? {};
  const fabric = fabricFor(item, text, sub);
  const fitted = item.fit ? LOOSE[item.fit.toLowerCase()] : undefined;

  const p: ClothPattern = {
    kind: 'top', sleeve: SLEEVE.short, neckline: 'crew', collar: 'none', front: 'closed', hem: HEM.hip, legHem: 1.93,
    leg: 'straight', flare: 0, loose: 0.45, ribbed: false, waistband: false, fabric, layer: 1, tucked: false,
  };

  const isJump = has(text, 'jumpsuit', 'romper', 'playsuit', 'overall', 'dungaree');
  if (item.slot === 'dress' || (cat === 'dress' && item.slot !== 'outerwear')) p.kind = isJump ? 'jumpsuit' : 'dress';
  else if (item.slot === 'bottom') p.kind = has(text, 'skirt', 'skort', 'sarong') ? 'skirt' : 'bottom';
  else if (item.slot === 'outerwear') p.kind = 'outer';

  switch (p.kind) {
    case 'top':
      if (has(text, 'tank', 'camisole', 'cami', 'sleeveless', 'undershirt', 'singlet')) Object.assign(p, { sleeve: 0, neckline: 'scoop', loose: 0.28 });
      if (has(text, 'cami', 'strappy', 'spaghetti')) p.neckline = 'strappy';
      if (has(text, 'sports-bra', 'sports bra', 'bralette', 'bra', 'bikini') && !has(text, 'braid')) Object.assign(p, { sleeve: 0, neckline: 'scoop', hem: -0.55, loose: 0 });
      if (sub === 'shirt' || has(text, 'button-down', 'button down', 'button-up', 'oxford', 'flannel', 'dress shirt')) Object.assign(p, { sleeve: SLEEVE.long, collar: 'shirt', front: 'buttoned', loose: 0.5, hem: 1.05 });
      if (sub === 'blouse') Object.assign(p, { sleeve: SLEEVE.long, neckline: 'v', loose: 0.55 });
      if (sub === 'polo') Object.assign(p, { collar: 'polo', ribbed: true });
      if (has(text, 'sweater', 'jumper', 'crewneck', 'sweatshirt', 'pullover')) Object.assign(p, { sleeve: SLEEVE.long, ribbed: true, loose: 0.6 });
      if (has(text, 'hoodie', 'hooded')) Object.assign(p, { sleeve: SLEEVE.long, ribbed: true, collar: 'hood', loose: 0.72 });
      if (has(text, 'turtleneck', 'roll neck', 'mock neck')) Object.assign(p, { sleeve: SLEEVE.long, neckline: 'turtle' });
      if (has(text, 'long-sleeve', 'long sleeve', 'henley', 'tracksuit')) p.sleeve = SLEEVE.long;
      if (has(text, 'v-neck', 'v neck')) p.neckline = 'v';
      if (has(text, 'crop')) p.hem = HEM.cropped;
      if (has(text, 'oversize')) p.loose = 1;
      if (has(text, 'bodysuit', 'corset')) Object.assign(p, { tucked: true, loose: 0.05 });
      break;
    case 'bottom':
      p.waistband = true;
      if (sub === 'jeans') Object.assign(p, { leg: 'slim', loose: 0.3 });
      if (has(text, 'legging', 'tights')) Object.assign(p, { leg: 'skinny', loose: 0 });
      if (has(text, 'jogger', 'sweatpant', 'track pant')) Object.assign(p, { leg: 'jogger', loose: 0.6, legHem: 1.92 });
      if (has(text, 'skinny')) p.leg = 'skinny';
      if (has(text, 'wide', 'palazzo', 'baggy', 'parachute')) p.leg = 'wide';
      if (has(text, 'flare', 'bootcut', 'bell')) p.leg = 'flare';
      if (has(text, 'cargo')) Object.assign(p, { leg: 'straight', loose: 0.7 });
      if (has(text, 'short', 'trunk', 'boxers')) Object.assign(p, { legHem: 0.72, leg: 'straight', loose: 0.6 });
      if (has(text, 'brief', 'bikini')) Object.assign(p, { legHem: 0.06, loose: 0, leg: 'skinny' });
      if (has(text, 'capri', 'cropped')) p.legHem = 1.5;
      break;
    case 'skirt':
      p.waistband = true;
      Object.assign(p, { hem: 1.95, flare: 0.35, loose: 0.3 });
      if (has(text, 'mini', 'tennis', 'skort')) p.hem = 1.5;
      if (has(text, 'midi')) p.hem = HEM.midi;
      if (has(text, 'maxi', 'long')) p.hem = HEM.ankle;
      if (has(text, 'pencil', 'bodycon')) p.flare = 0;
      if (has(text, 'pleated', 'circle', 'skater', 'tennis', 'tulle', 'full')) p.flare = 0.85;
      break;
    case 'dress':
      Object.assign(p, { sleeve: 0, neckline: 'scoop', hem: 1.95, flare: 0.4, loose: 0.2 });
      if (has(text, 'mini')) p.hem = 1.42;
      if (has(text, 'midi')) p.hem = HEM.midi;
      if (has(text, 'maxi', 'gown')) Object.assign(p, { hem: HEM.ankle, flare: 0.55 });
      if (has(text, 'bodycon', 'sheath', 'slip')) Object.assign(p, { flare: 0.08, loose: 0.1 });
      if (has(text, 'slip', 'sundress', 'strappy')) p.neckline = 'strappy';
      if (has(text, 'shirt dress', 'shirtdress')) Object.assign(p, { collar: 'shirt', front: 'buttoned', sleeve: SLEEVE.long, neckline: 'crew', loose: 0.5 });
      if (has(text, 'strapless')) p.neckline = 'strapless';
      if (has(text, 'wrap')) p.neckline = 'v';
      break;
    case 'jumpsuit':
      Object.assign(p, { sleeve: 0, neckline: 'v', loose: 0.35, leg: 'straight' });
      if (has(text, 'romper', 'playsuit')) p.legHem = 0.6;
      break;
    case 'outer':
      Object.assign(p, { layer: 2, sleeve: SLEEVE.long, front: 'open', loose: 0.6, hem: HEM.hip });
      if (has(sub, 'coat') || has(text, 'trench', 'overcoat', 'topcoat')) Object.assign(p, { hem: 1.98, collar: 'lapel', loose: 0.7, flare: 0.12 });
      if (has(text, 'blazer', 'suit jacket')) Object.assign(p, { collar: 'lapel', hem: 1.15, loose: 0.45 });
      if (has(text, 'parka')) Object.assign(p, { hem: 1.4, collar: 'hood', loose: 0.85 });
      if (has(text, 'cardigan')) Object.assign(p, { ribbed: true, loose: 0.6, neckline: 'v' });
      if (has(text, 'vest', 'gilet')) p.sleeve = 0;
      if (has(text, 'denim', 'trucker')) Object.assign(p, { collar: 'shirt', hem: 0.72 });
      if (has(text, 'bomber', 'varsity')) Object.assign(p, { collar: 'stand', ribbed: true, hem: 0.72 });
      if (has(text, 'puffer')) Object.assign(p, { collar: 'stand', loose: 0.9 });
      if (has(text, 'leather', 'biker', 'moto')) Object.assign(p, { collar: 'shirt', hem: 0.72, loose: 0.4 });
      if (has(text, 'hoodie', 'zip-up', 'zip up')) Object.assign(p, { collar: 'hood', ribbed: true });
      if (sub === 'jacket' && p.collar === 'none') p.collar = 'stand';
      break;
  }

  // Anything the photo told us beats the guesses above.
  if (cut.sleeve) p.sleeve = SLEEVE[cut.sleeve];
  if (cut.neckline) p.neckline = cut.neckline;
  if (cut.collar) p.collar = cut.collar;
  if (cut.front && p.kind !== 'bottom') p.front = p.kind === 'outer' && cut.front !== 'closed' ? 'open' : cut.front;
  if (cut.leg) p.leg = cut.leg;
  if (cut.length) {
    if (p.kind === 'bottom' || p.kind === 'jumpsuit') {
      p.legHem = { cropped: 0.4, waist: 0.4, hip: 0.4, thigh: 0.62, knee: 0.95, midi: 1.5, ankle: 1.93 }[cut.length];
    } else p.hem = HEM[cut.length];
  }
  if (cut.silhouette) {
    p.flare = { fitted: 0.03, straight: 0.15, 'a-line': 0.45, full: 0.9 }[cut.silhouette];
    if (cut.silhouette === 'fitted' && fitted === undefined) p.loose = Math.min(p.loose, 0.12);
  }
  if (fitted !== undefined) p.loose = fitted;
  if (p.kind === 'skirt' || p.kind === 'dress') p.hem = Math.max(p.hem, 1.4);
  if (p.fabric.name === 'lycra') p.loose = Math.min(p.loose, 0.1);
  return p;
}
