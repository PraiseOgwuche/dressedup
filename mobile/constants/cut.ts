/**
 * How a garment is made, for sewing it onto the avatar. Read from the photo by
 * the server and correctable by hand. Values mirror `Cut` in
 * avatar-engine/src/spec.ts and `GarmentCut` in backend/app/schemas/closet.py.
 */
export type CutOption = { key: string; label: string; options: string[] };

const SLEEVE = { key: 'sleeve', label: 'Sleeves', options: ['none', 'cap', 'short', 'elbow', 'three-quarter', 'long'] };
const NECKLINE = {
  key: 'neckline',
  label: 'Neckline',
  options: ['crew', 'v', 'scoop', 'square', 'turtle', 'boat', 'strapless', 'halter', 'strappy'],
};
const COLLAR = { key: 'collar', label: 'Collar', options: ['none', 'shirt', 'polo', 'lapel', 'stand', 'hood'] };
const FRONT = { key: 'front', label: 'Front', options: ['closed', 'open', 'buttoned', 'zip'] };
const LEG = { key: 'leg', label: 'Leg', options: ['skinny', 'slim', 'straight', 'wide', 'flare', 'jogger'] };
const SILHOUETTE = { key: 'silhouette', label: 'Shape', options: ['fitted', 'straight', 'a-line', 'full'] };
const TOE = { key: 'toe', label: 'Toe', options: ['round', 'pointed', 'square', 'open'] };
const HEEL = { key: 'heel', label: 'Heel', options: ['flat', 'low', 'mid', 'high', 'platform'] };
const SHAFT = { key: 'shaft', label: 'Boot height', options: ['low', 'ankle', 'calf', 'knee'] };

const length = (...options: string[]): CutOption => ({ key: 'length', label: 'Length', options });

/** The details worth asking about for this kind of item. */
export function cutOptions(category: string, subcategory?: string | null): CutOption[] {
  const sub = subcategory ?? '';
  switch (category) {
    case 'top':
      return [SLEEVE, NECKLINE, COLLAR, FRONT, length('cropped', 'waist', 'hip', 'thigh')];
    case 'bottom':
      return /skirt|skort/.test(sub)
        ? [SILHOUETTE, length('thigh', 'knee', 'midi', 'ankle')]
        : [LEG, length('thigh', 'knee', 'midi', 'ankle')];
    case 'dress':
      return /jumpsuit|romper/.test(sub)
        ? [SLEEVE, NECKLINE, LEG, length('thigh', 'knee', 'midi', 'ankle')]
        : [SLEEVE, NECKLINE, SILHOUETTE, length('thigh', 'knee', 'midi', 'ankle')];
    case 'outerwear':
      return [SLEEVE, COLLAR, length('cropped', 'waist', 'hip', 'thigh', 'knee', 'midi')];
    case 'footwear':
      return /boot/.test(sub) ? [TOE, HEEL, SHAFT] : [TOE, HEEL];
    default:
      return [];
  }
}
