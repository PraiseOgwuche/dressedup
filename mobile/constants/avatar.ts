/** The person on the avatar. Mirrors `Look` and `BodyShape` in avatar-engine/src. */
export type HairStyle = 'bald' | 'buzz' | 'short' | 'afro' | 'bob' | 'long' | 'bun';
export type AvatarLook = { skin: string; hair: string; hairStyle: HairStyle; eyes: string };
export type AvatarShape = { build: number; weight: number; muscle: number; height: number };
export type AvatarConfig = { look: AvatarLook; shape: AvatarShape };

export const DEFAULT_AVATAR: AvatarConfig = {
  look: { skin: '#8D5A3C', hair: '#17110E', hairStyle: 'short', eyes: '#3B2414' },
  shape: { build: 0.5, weight: -0.2, muscle: 0.25, height: 0 },
};

/** Deep to fair, with warm and cool options in between. */
export const SKIN_TONES = [
  '#3B2219', '#4A2C1D', '#5C3826', '#6F4530', '#8D5A3C', '#A46C48',
  '#B97F58', '#C99470', '#D9A883', '#E4B898', '#F0C9AD', '#F6DAC6',
];

export const HAIR_COLORS = ['#0E0A08', '#17110E', '#3A2318', '#5B3A22', '#7A4A28', '#A5713C', '#D0A763', '#8E3B22', '#8C8884', '#DAD6CF'];

export const EYE_COLORS = ['#2A1810', '#3B2414', '#6B4423', '#7A7038', '#4F7A5B', '#4C7396', '#7C8A94'];

export const HAIR_STYLES: { id: HairStyle; label: string }[] = [
  { id: 'short', label: 'Short' },
  { id: 'buzz', label: 'Buzz' },
  { id: 'afro', label: 'Afro' },
  { id: 'bob', label: 'Bob' },
  { id: 'long', label: 'Long' },
  { id: 'bun', label: 'Bun' },
  { id: 'bald', label: 'Bald' },
];

export const BODY_SLIDERS: { key: keyof AvatarShape; label: string; low: string; high: string; min: number; max: number }[] = [
  { key: 'build', label: 'Build', low: 'Curvier', high: 'Broader', min: 0, max: 1 },
  { key: 'weight', label: 'Size', low: 'Slimmer', high: 'Fuller', min: -1, max: 1 },
  { key: 'muscle', label: 'Muscle', low: 'Softer', high: 'Stronger', min: 0, max: 1 },
  { key: 'height', label: 'Height', low: 'Shorter', high: 'Taller', min: -1, max: 1 },
];

/** Fills gaps so older or partial settings always draw a whole person. */
export function resolveAvatar(saved?: Partial<AvatarConfig> | null): AvatarConfig {
  return {
    look: { ...DEFAULT_AVATAR.look, ...saved?.look },
    shape: { ...DEFAULT_AVATAR.shape, ...saved?.shape },
  };
}
