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
    shortLabel: 'Мальований Стиль',
    title: 'Painterly Touge · Ілюстративний Гуаш-Світ',
    subtitle: 'М’які мазки пензля, чисті силуети, тепле світло вікон і фігурні калюжі',
    inspiration: '@fuzzwaa · Art of Rally · Гуашева ілюстрація',
    description:
      'Затишний ілюстративний світ без фотореалістичного шуму: плавні мазки на сланцево-синьому асфальті, глибокі індиго-калюжі з осіннім листям, будинки з двосхилими дахами й теплими вікнами, білий штакетник гольф-клубу, ліс і болота.',
    skyHex: 0x4b5b75,
    fogHex: 0x52637d,
    fogDensity: 0.0042,
    hemiSkyHex: 0xbacbe6,
    hemiGroundHex: 0x6b6856,
    hemiIntensity: 1.52,
    keyLightHex: 0xffe6bd,
    keyLightIntensity: 1.65,
    keyLightPos: [-28, 42, 24],
    lanternHex: 0xffc864,
    lanternIntensity: 18,
    garageFluorescentHex: 0xffd584,
    garageFluorescentIntensity: 16,
    exposure: 1.06,
    bloomStrength: 0.16,
    bloomRadius: 0.42,
    bloomThreshold: 0.88,
    paintSaturationMult: 0.94,
    paintLightnessMult: 1.02,
    showUnderglow: false,
  },
};
