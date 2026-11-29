export type ArtStyleId = 'painterly_gouache';

export interface ArtStylePreset {
  id: ArtStyleId;
  shortLabel: string;
  title: string;
  subtitle: string;
  inspiration: string;
  description: string;
  skyHex: number;
  fogHex: number;
  fogDensity: number;
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  keyLightHex: number;
  keyLightIntensity: number;
  keyLightPos: [number, number, number];
  lanternHex: number;
  lanternIntensity: number;
  garageFluorescentHex: number;
  garageFluorescentIntensity: number;
  exposure: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  paintSaturationMult: number;
  paintLightnessMult: number;
  showUnderglow: boolean;
}

export const ART_STYLE_LIST: ArtStyleId[] = ['painterly_gouache'];

export const ART_STYLE_PRESETS: Record<ArtStyleId, ArtStylePreset> = {
  painterly_gouache: {
    id: 'painterly_gouache',
    shortLabel: 'MIDNIGHT MEET',
    title: 'MIDNIGHT GARAGE · TOKYO & LA UNDERGROUND',
    subtitle: 'Сланцево-індигові сутінки проти гарячого натрієвого золота ліхтарів і тюнінг-боксів',
    inspiration: 'Fast & Furious (2001) · Tokyo Drift · Гуашева ілюстрація',
    description:
      'Висококонтрастна світлотінь нічного стріт-рейсингу в авторській мальованій подачі: глибокі індиго-тіні, гаряче бурштинове світло майстерні й ліхтарів на лаку кузовів, дроти над вулицею та відкритий регіон.',
    skyHex: 0x232f47,
    fogHex: 0x283652,
    fogDensity: 0.0046,
    hemiSkyHex: 0x7b93bd,
    hemiGroundHex: 0x262e42,
    hemiIntensity: 0.68, // Глибокі насичені сутінкові тіні замість плаского «сірого молока»!
    keyLightHex: 0xffd296,
    keyLightIntensity: 1.55,
    keyLightPos: [-26, 36, 22],
    lanternHex: 0xffa028,
    lanternIntensity: 32,
    garageFluorescentHex: 0xffbe55,
    garageFluorescentIntensity: 28,
    exposure: 1.08,
    bloomStrength: 0.24,
    bloomRadius: 0.48,
    bloomThreshold: 0.82,
    paintSaturationMult: 1.0,
    paintLightnessMult: 1.0,
    showUnderglow: true,
  },
};
