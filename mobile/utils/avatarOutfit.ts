import { ClosetItem } from '../types';

export type AvatarSlot =
  | 'top' | 'bottom' | 'dress' | 'outerwear' | 'shoes' | 'headwear' | 'bag' | 'accessory';

export type AvatarOutfit = Partial<Record<AvatarSlot, ClosetItem | null>>;

/** One garment as the avatar engine receives it (`ItemInput` in avatar-engine/src/spec.ts). */
export type AvatarItem = {
  id: string;
  slot: AvatarSlot;
  category: string;
  subcategory?: string | null;
  name: string;
  color: string;
  pattern?: string | null;
  material?: string | null;
  cut?: Record<string, string> | null;
  photo?: string | null;
};

const SLOTS: AvatarSlot[] = ['shoes', 'bottom', 'top', 'dress', 'outerwear', 'headwear', 'bag', 'accessory'];

const NAMED: [RegExp, string][] = [
  [/navy/, '#1F2A44'], [/charcoal/, '#3A3A3A'], [/black/, '#1A1A1A'], [/off.?white|ivory/, '#F0EBDF'],
  [/white/, '#F2F0EA'], [/silver/, '#B9BCC0'], [/gr[ae]y/, '#8A8580'], [/burgundy|maroon|wine/, '#5E1F2B'],
  [/rust|terracotta/, '#A14A32'], [/coral|salmon/, '#E08470'], [/red/, '#B33A2B'], [/orange/, '#C56A2B'],
  [/mustard/, '#C2952B'], [/gold/, '#C9A24B'], [/yellow/, '#E0BE4A'], [/olive/, '#6B6E3F'], [/khaki/, '#B5A67A'],
  [/mint/, '#A9CDB8'], [/teal|turquoise/, '#2E7C7B'], [/green/, '#3E6B4F'], [/light blue|sky|baby blue/, '#9DBAD6'],
  [/denim|blue/, '#3E5F8A'], [/lavender|lilac/, '#B7A6CC'], [/purple|violet/, '#6B4C7A'], [/pink|rose/, '#D4899A'],
  [/beige|sand|stone/, '#C8B89A'], [/camel|tan/, '#B8956A'], [/cream/, '#F0E6D2'], [/brown|chocolate/, '#6B4A32'],
];

const FALLBACK: Record<AvatarSlot, string> = {
  top: '#D8D4CC', bottom: '#3E4A5A', dress: '#6B4C5A', outerwear: '#54606E',
  shoes: '#2A2E35', headwear: '#2F3A4A', bag: '#6B4A32', accessory: '#2A2E35',
};

export function garmentColor(item: ClosetItem, slot: AvatarSlot): string {
  if (/^#[0-9a-f]{6}$/i.test(item.color_hex ?? '')) return item.color_hex!;
  const name = (item.color ?? '').toLowerCase();
  return NAMED.find(([pattern]) => pattern.test(name))?.[1] ?? FALLBACK[slot];
}

/** The picture to sew from. Receipts and care labels aren't pictures of clothes. */
export function garmentPhotoUrl(item: ClosetItem): string | null {
  const url = item.thumbnail_url || item.image_url;
  return url && !/\/(receipts|labels)\//.test(url) ? url : null;
}

export function toAvatarItems(outfit: AvatarOutfit): AvatarItem[] {
  return SLOTS.flatMap((slot) => {
    const item = outfit[slot];
    // A dress replaces the top and bottom.
    if (!item || (outfit.dress && (slot === 'top' || slot === 'bottom'))) return [];
    return [{
      id: String(item.id),
      slot,
      category: item.category,
      subcategory: item.subcategory,
      name: item.name,
      color: garmentColor(item, slot),
      pattern: item.pattern,
      material: item.material,
      cut: item.cut,
    }];
  });
}
