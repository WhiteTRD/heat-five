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
    shortLabel: 'WINTER DIORAMA',
    title: 'WINTER STREET DIORAMA · TACTILE DRIVING',
    subtitle: 'Графічна зимова діорама 1:1 з референсом: телефото-оптика 18°, 1px контур і жива колія снігу',
    inspiration: 'The Last Feather Diorama · Art of Rally · MudRunner Tactile Snow',
    description:
      'Чиста матова архітектурна діорама з м’ятно-шавлієвим снігом, різкою трафаретною сніговою кашею вздовж бордюрів, тонким чорнильним контуром фасок і живою деформацією заметів.',
    skyHex: 0x89aca0,
    fogHex: 0x89aca0,
    fogDensity: 0.0022,
    hemiSkyHex: 0x98bdb0,
    hemiGroundHex: 0x334b47,
    hemiIntensity: 0.90,
    keyLightHex: 0xfff2cc,
    keyLightIntensity: 2.95,
    keyLightPos: [14, 32, -26],
    lanternHex: 0xffa84c,
    lanternIntensity: 3.0,
    garageFluorescentHex: 0xfff0d4,
    garageFluorescentIntensity: 12,
    exposure: 1.02,
    bloomStrength: 0.08,
    bloomRadius: 0.35,
    bloomThreshold: 0.92,
    paintSaturationMult: 1.0,
    paintLightnessMult: 1.0,
    showUnderglow: false,
  },
};
