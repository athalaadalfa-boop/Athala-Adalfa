export type SkinToneId =
  | 'porcelain'
  | 'warm-sand'
  | 'golden-tan'
  | 'caramel'
  | 'rich-umber'
  | 'deep-espresso';

export type FaceArchetypeId = 'atl-star' | '90s-legend' | 'trap-king' | 'west-lyricist';

export type HairStyleId =
  | 'freeform-twists'
  | 'atlanta-dreads'
  | 'high-top-fade'
  | 'cornrows'
  | 'buzzcut'
  | 'bald';

export type HairColorId =
  | 'jet-black'
  | 'warm-brown'
  | 'auburn'
  | 'honey-blonde'
  | 'frosted-tips'
  | 'platinum';

export type StreetwearStyleId = 'oversized-puffer' | 'vintage-bomber' | 'track-jacket';

export type UpperStyleId = 'atlanta-hoodie' | 'graphic-tee' | StreetwearStyleId;

export type UpperColorId =
  | 'faded-navy'
  | 'heather-gray'
  | 'crimson'
  | 'forest-green'
  | 'obsidian-black';

export type LowerStyleId = 'baggy-jeans' | 'cargo-pants' | 'stacked-joggers';

export type LowerColorId = 'light-wash' | 'faded-indigo' | 'olive-drab' | 'vintage-black';

export type FootwearStyleId = 'combat-boots' | 'retro-high-tops' | 'chunky-runners';

export type BraceletOption = 'none' | 'left' | 'both' | 'watch-and-ice';

export type RingsOption = 'none' | 'accent' | 'iced-out';

export type NecklaceOption = 'none' | 'iced-choker' | 'double-iced' | 'gold-cuban';

export type EyewearId = 'none' | 'tinted-rimless' | 'dark-shades';

export type CameraViewMode = 'pov' | 'customize';

export type CustomizerFocusPreset = 'full' | 'closeup' | 'back';

export interface CharacterCustomization {
  skinTone: SkinToneId;
  faceArchetype: FaceArchetypeId;
  hairStyle: HairStyleId;
  hairColor: HairColorId;
  upperStyle: UpperStyleId;
  upperColor: UpperColorId;
  lowerStyle: LowerStyleId;
  lowerColor: LowerColorId;
  footwearStyle: FootwearStyleId;
  bracelets: BraceletOption;
  rings: RingsOption;
  necklace: NecklaceOption;
  eyewear: EyewearId;
}

export interface ColorPreset<T extends string> {
  id: T;
  label: string;
  hex: string;
  secondaryHex?: string;
}

export const SKIN_TONE_PRESETS: readonly ColorPreset<SkinToneId>[] = [
  { id: 'porcelain', label: 'Warm Ivory', hex: '#f0c4a2' },
  { id: 'warm-sand', label: 'Warm Sand', hex: '#dda981' },
  { id: 'golden-tan', label: 'Golden Tan', hex: '#c4865b' },
  { id: 'caramel', label: 'Caramel', hex: '#9e623d' },
  { id: 'rich-umber', label: 'Rich Umber', hex: '#764329' },
  { id: 'deep-espresso', label: 'Deep Melanin', hex: '#4c2a1b' },
] as const;

export const FACE_ARCHETYPE_PRESETS: readonly {
  id: FaceArchetypeId;
  label: string;
  subtitle: string;
}[] = [
  { id: 'atl-star', label: 'ATL Star', subtitle: 'Sharp brows · Clean goatee' },
  { id: '90s-legend', label: "'90s Icon", subtitle: 'Chiseled jaw · Classic stache' },
  { id: 'trap-king', label: 'Trap Icon', subtitle: 'Trimmed beard · Cheek ink' },
  { id: 'west-lyricist', label: 'Lyricist', subtitle: 'Warm grin · Light stubble' },
] as const;

export const HAIR_STYLE_PRESETS: readonly { id: HairStyleId; label: string }[] = [
  { id: 'freeform-twists', label: 'Freeform Crown Twists' },
  { id: 'atlanta-dreads', label: 'Atlanta Long Dreads' },
  { id: 'high-top-fade', label: 'High-Top Fade' },
  { id: 'cornrows', label: 'Cornrow Braids' },
  { id: 'buzzcut', label: 'Taper Buzzcut' },
  { id: 'bald', label: 'Bald / Clean Shave' },
] as const;

export const HAIR_COLOR_PRESETS: readonly ColorPreset<HairColorId>[] = [
  { id: 'jet-black', label: 'Jet Black', hex: '#191615' },
  { id: 'warm-brown', label: 'Warm Brown', hex: '#4a3121' },
  { id: 'auburn', label: 'Auburn', hex: '#7c3422' },
  { id: 'honey-blonde', label: 'Honey Blonde', hex: '#c89e5a' },
  { id: 'frosted-tips', label: 'Frosted Tips', hex: '#1c1816', secondaryHex: '#cfa86b' },
  { id: 'platinum', label: 'Platinum', hex: '#ddd6c7' },
] as const;

export const STREETWEAR_STYLE_PRESETS: readonly {
  id: StreetwearStyleId;
  label: string;
  subtitle: string;
}[] = [
  { id: 'oversized-puffer', label: 'Oversized Puffer', subtitle: 'Quilted down · High collar' },
  { id: 'vintage-bomber', label: 'Vintage Bomber', subtitle: 'Bloused MA-1 · Sleeve pocket' },
  { id: 'track-jacket', label: 'Track Jacket', subtitle: 'Chevron yoke · Twin stripes' },
] as const;

export const CLASSIC_TOP_PRESETS: readonly {
  id: Exclude<UpperStyleId, StreetwearStyleId>;
  label: string;
  subtitle: string;
}[] = [
  { id: 'atlanta-hoodie', label: 'Atlanta Hoodie', subtitle: 'Baggy fleece · Vintage script' },
  { id: 'graphic-tee', label: 'Boxy Street Tee', subtitle: 'Heavy cotton · Bare forearms' },
] as const;

export const UPPER_STYLE_PRESETS: readonly { id: UpperStyleId; label: string }[] = [
  { id: 'atlanta-hoodie', label: 'Atlanta Hoodie' },
  { id: 'oversized-puffer', label: 'Oversized Puffer' },
  { id: 'vintage-bomber', label: 'Vintage Bomber' },
  { id: 'track-jacket', label: 'Track Jacket' },
  { id: 'graphic-tee', label: 'Boxy Street Tee' },
] as const;

export const UPPER_COLOR_PRESETS: readonly ColorPreset<UpperColorId>[] = [
  { id: 'faded-navy', label: 'Faded Navy', hex: '#38485e', secondaryHex: '#eadec8' },
  { id: 'heather-gray', label: 'Heather Gray', hex: '#8f8d88', secondaryHex: '#25211e' },
  { id: 'crimson', label: 'Crimson', hex: '#8c3130', secondaryHex: '#f5ead6' },
  { id: 'forest-green', label: 'Forest Pine', hex: '#2e4c3d', secondaryHex: '#efe2c7' },
  { id: 'obsidian-black', label: 'Obsidian', hex: '#272629', secondaryHex: '#e8d7b8' },
] as const;

export const LOWER_STYLE_PRESETS: readonly { id: LowerStyleId; label: string }[] = [
  { id: 'baggy-jeans', label: "'90s Baggy Jeans" },
  { id: 'cargo-pants', label: 'Tactical Cargos' },
  { id: 'stacked-joggers', label: 'Stacked Sweats' },
] as const;

export const LOWER_COLOR_PRESETS: readonly ColorPreset<LowerColorId>[] = [
  { id: 'light-wash', label: 'Light Wash', hex: '#8ba4be' },
  { id: 'faded-indigo', label: 'Faded Indigo', hex: '#4c637e' },
  { id: 'olive-drab', label: 'Olive Tactical', hex: '#5c644b' },
  { id: 'vintage-black', label: 'Vintage Black', hex: '#323236' },
] as const;

export const FOOTWEAR_STYLE_PRESETS: readonly { id: FootwearStyleId; label: string }[] = [
  { id: 'combat-boots', label: 'Laced Work Boots' },
  { id: 'retro-high-tops', label: 'Retro High-Tops' },
  { id: 'chunky-runners', label: 'Street Runners' },
] as const;

export const BRACELET_PRESETS: readonly { id: BraceletOption; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'left', label: 'Left' },
  { id: 'both', label: 'Both' },
  { id: 'watch-and-ice', label: 'Watch + Ice' },
] as const;

export const RINGS_PRESETS: readonly { id: RingsOption; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'accent', label: 'Subtle Pair' },
  { id: 'iced-out', label: 'Iced Pavé' },
] as const;

export const NECKLACE_PRESETS: readonly { id: NecklaceOption; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'iced-choker', label: 'Iced Choker' },
  { id: 'double-iced', label: 'Double + Pendant' },
  { id: 'gold-cuban', label: 'Gold Cuban' },
] as const;

export const EYEWEAR_PRESETS: readonly { id: EyewearId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'tinted-rimless', label: 'Amber Tint' },
  { id: 'dark-shades', label: 'Dark Shades' },
] as const;

export const DEFAULT_CUSTOMIZATION: CharacterCustomization = {
  skinTone: 'caramel',
  faceArchetype: 'atl-star',
  hairStyle: 'freeform-twists',
  hairColor: 'frosted-tips',
  upperStyle: 'atlanta-hoodie',
  upperColor: 'faded-navy',
  lowerStyle: 'baggy-jeans',
  lowerColor: 'light-wash',
  footwearStyle: 'combat-boots',
  bracelets: 'watch-and-ice',
  rings: 'iced-out',
  necklace: 'iced-choker',
  eyewear: 'none',
};

const STORAGE_KEY = 'sunlit_range_character_customization_v2';

function isOneOf<T extends string>(val: unknown, list: readonly { id: T }[]): val is T {
  return typeof val === 'string' && list.some((item) => item.id === val);
}

export function sanitizeCustomization(raw: unknown): CharacterCustomization {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CUSTOMIZATION };
  }
  const obj = raw as Record<string, unknown>;
  // Migrate legacy v2 IDs seamlessly so saved outfits never break
  const rawUpper =
    obj.upperStyle === 'puffer-vest'
      ? 'oversized-puffer'
      : obj.upperStyle === 'varsity-jacket'
        ? 'vintage-bomber'
        : obj.upperStyle;

  return {
    skinTone: isOneOf(obj.skinTone, SKIN_TONE_PRESETS)
      ? obj.skinTone
      : DEFAULT_CUSTOMIZATION.skinTone,
    faceArchetype: isOneOf(obj.faceArchetype, FACE_ARCHETYPE_PRESETS)
      ? obj.faceArchetype
      : DEFAULT_CUSTOMIZATION.faceArchetype,
    hairStyle: isOneOf(obj.hairStyle, HAIR_STYLE_PRESETS)
      ? obj.hairStyle
      : DEFAULT_CUSTOMIZATION.hairStyle,
    hairColor: isOneOf(obj.hairColor, HAIR_COLOR_PRESETS)
      ? obj.hairColor
      : DEFAULT_CUSTOMIZATION.hairColor,
    upperStyle: isOneOf(rawUpper, UPPER_STYLE_PRESETS)
      ? rawUpper
      : DEFAULT_CUSTOMIZATION.upperStyle,
    upperColor: isOneOf(obj.upperColor, UPPER_COLOR_PRESETS)
      ? obj.upperColor
      : DEFAULT_CUSTOMIZATION.upperColor,
    lowerStyle: isOneOf(obj.lowerStyle, LOWER_STYLE_PRESETS)
      ? obj.lowerStyle
      : DEFAULT_CUSTOMIZATION.lowerStyle,
    lowerColor: isOneOf(obj.lowerColor, LOWER_COLOR_PRESETS)
      ? obj.lowerColor
      : DEFAULT_CUSTOMIZATION.lowerColor,
    footwearStyle: isOneOf(obj.footwearStyle, FOOTWEAR_STYLE_PRESETS)
      ? obj.footwearStyle
      : DEFAULT_CUSTOMIZATION.footwearStyle,
    bracelets: isOneOf(obj.bracelets, BRACELET_PRESETS)
      ? obj.bracelets
      : DEFAULT_CUSTOMIZATION.bracelets,
    rings: isOneOf(obj.rings, RINGS_PRESETS) ? obj.rings : DEFAULT_CUSTOMIZATION.rings,
    necklace: isOneOf(obj.necklace, NECKLACE_PRESETS)
      ? obj.necklace
      : DEFAULT_CUSTOMIZATION.necklace,
    eyewear: isOneOf(obj.eyewear, EYEWEAR_PRESETS) ? obj.eyewear : DEFAULT_CUSTOMIZATION.eyewear,
  };
}

export function loadCustomization(): CharacterCustomization {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CUSTOMIZATION };
    return sanitizeCustomization(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CUSTOMIZATION };
  }
}

export function saveCustomization(config: CharacterCustomization): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

export function getSkinPreset(id: SkinToneId): ColorPreset<SkinToneId> {
  return SKIN_TONE_PRESETS.find((p) => p.id === id) ?? SKIN_TONE_PRESETS[3];
}

export function getHairColorPreset(id: HairColorId): ColorPreset<HairColorId> {
  return HAIR_COLOR_PRESETS.find((p) => p.id === id) ?? HAIR_COLOR_PRESETS[4];
}

export function getUpperColorPreset(id: UpperColorId): ColorPreset<UpperColorId> {
  return UPPER_COLOR_PRESETS.find((p) => p.id === id) ?? UPPER_COLOR_PRESETS[0];
}

export function getLowerColorPreset(id: LowerColorId): ColorPreset<LowerColorId> {
  return LOWER_COLOR_PRESETS.find((p) => p.id === id) ?? LOWER_COLOR_PRESETS[0];
}

export interface PovLimbPose {
  leftArmSwingY: number;
  rightArmSwingY: number;
  leftArmSwingZ: number;
  rightArmSwingZ: number;
  leftArmPitch: number;
  rightArmPitch: number;
  leftElbowFlex: number;
  rightElbowFlex: number;
  leftHandRoll: number;
  rightHandRoll: number;
  armSwayX: number;
  armPitchLean: number;
  leftLegSwingX: number;
  rightLegSwingX: number;
  torsoForwardLean: number;
}

/**
 * Pure zero-GC procedural multi-joint limb animation helper retained for compatibility/testing.
 */
export function computePovLimbPose(
  bobPhase: number,
  bobAmount: number,
  isSprinting: boolean,
  isCrouching: boolean,
  isGrounded: boolean,
  elapsedTime: number,
  landingDip: number,
  out: PovLimbPose,
): void {
  const breatheY = Math.sin(elapsedTime * 1.85) * 0.011;
  const breatheRoll = Math.sin(elapsedTime * 1.45 + 0.6) * 0.032;

  const moveScale = isGrounded ? bobAmount : 0.16;
  const sprintBoost = isSprinting ? 1.55 : isCrouching ? 0.62 : 1.0;

  const strideSin = Math.sin(bobPhase);
  const strideCos = Math.cos(bobPhase);
  const doubleStep = Math.sin(bobPhase * 2);

  const airLift = isGrounded ? 0 : 0.045;
  out.leftArmSwingY =
    breatheY +
    airLift +
    (strideSin * 0.036 + Math.abs(strideSin) * 0.022 + doubleStep * 0.01) * moveScale * sprintBoost -
    landingDip * 0.45;
  out.rightArmSwingY =
    breatheY +
    airLift +
    (-strideSin * 0.036 + Math.abs(strideCos) * 0.022 - doubleStep * 0.01) * moveScale * sprintBoost -
    landingDip * 0.45;

  out.leftArmSwingZ = strideSin * 0.105 * moveScale * sprintBoost;
  out.rightArmSwingZ = -strideSin * 0.105 * moveScale * sprintBoost;
  out.leftArmPitch = strideSin * 0.28 * moveScale * sprintBoost;
  out.rightArmPitch = -strideSin * 0.28 * moveScale * sprintBoost;

  const baseElbow = isSprinting ? 0.42 : isCrouching ? 0.28 : 0.2;
  out.leftElbowFlex =
    baseElbow * moveScale + Math.max(0, strideSin) * 0.24 * moveScale * sprintBoost;
  out.rightElbowFlex =
    baseElbow * moveScale + Math.max(0, -strideSin) * 0.24 * moveScale * sprintBoost;

  out.leftHandRoll = breatheRoll + strideCos * 0.11 * moveScale * sprintBoost;
  out.rightHandRoll = -breatheRoll - strideCos * 0.11 * moveScale * sprintBoost;
  out.armSwayX = strideCos * 0.034 * moveScale * (isSprinting ? 1.35 : 1.0);
  out.armPitchLean = isSprinting
    ? -0.18 * moveScale
    : !isGrounded
      ? 0.11
      : isCrouching
        ? -0.06
        : 0;

  const legAmp = isGrounded ? (isSprinting ? 0.62 : isCrouching ? 0.28 : 0.44) * moveScale : 0.16;
  out.leftLegSwingX = strideSin * legAmp;
  out.rightLegSwingX = -strideSin * legAmp;
  out.torsoForwardLean = isSprinting ? 0.09 * moveScale : isCrouching ? 0.14 : 0;
}
