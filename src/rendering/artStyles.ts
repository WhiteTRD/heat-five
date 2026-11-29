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
    shortLabel: 'NORDIC NIGHT',
    title: 'NIGHT FOREST & OFF-ROAD · TACTILE TERRAIN',
    subtitle: 'Глибока північна ніч, косе галогенове світло фар по живій колії та червоний відблиск стопів',
    inspiration: 'Нічний лісовий дрон-кадр · Spintires / MudRunner / SnowRunner · Fast & Furious',
    description:
      'Концентроване нічне світло фар і стопів автомобіля серед густого засніженого лісу: чесна 3D-деформація снігу й болота під кожним колесом, глибокі тіні в борознах та живий контраст із чистим гірським асфальтом.',
    skyHex: 0x070e1b,
    fogHex: 0x091324,
    fogDensity: 0.0108,
    hemiSkyHex: 0x355382,
    hemiGroundHex: 0x0a111d,
    hemiIntensity: 0.52,
    keyLightHex: 0x5c82ba,
    keyLightIntensity: 0.42,
    keyLightPos: [-28, 46, 22],
    lanternHex: 0xffa838,
    lanternIntensity: 26,
    garageFluorescentHex: 0xffbe55,
    garageFluorescentIntensity: 24,
    exposure: 1.12,
    bloomStrength: 0.34,
    bloomRadius: 0.55,
    bloomThreshold: 0.78,
    paintSaturationMult: 1.0,
    paintLightnessMult: 1.0,
    showUnderglow: false,
  },
};
