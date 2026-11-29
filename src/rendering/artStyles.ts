export type ArtStyleId = 'gritty_35mm' | 'se7en_grunge' | 'street_graphic';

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
  railCrossingHex: number;
  railCrossingIntensity: number;
  exposure: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  paintSaturationMult: number;
  paintLightnessMult: number;
  showUnderglow: boolean;
}

export const ART_STYLE_LIST: ArtStyleId[] = [
  'gritty_35mm',
  'se7en_grunge',
  'street_graphic',
];

export const ART_STYLE_PRESETS: Record<ArtStyleId, ArtStylePreset> = {
  gritty_35mm: {
    id: 'gritty_35mm',
    shortLabel: '1 · 35мм Плівка Форсажу',
    title: '35mm Kodak Underground · Живий Форсаж',
    subtitle: 'Рельєфні тріщини, смола, іржа й потертості кузова під 35-мм кіноплівку',
    inspiration: 'The Fast and the Furious (2001) · Нічна промзона та Чайнатаун',
    description:
      'Чесна фактурна 3D-картинка з рельєфними Normal/Roughness картами: латаний бітумом асфальт, залізничний переїзд, підпільний бокс під естакадою, бірюзові лампи проти натрієвих ліхтарів і бойові потертості на кожній машині.',
    skyHex: 0x05080c,
    fogHex: 0x091016,
    fogDensity: 0.013,
    hemiSkyHex: 0x2c5260,
    hemiGroundHex: 0x0b0907,
    hemiIntensity: 0.90,
    keyLightHex: 0xffa43b,
    keyLightIntensity: 2.25,
    keyLightPos: [16, 21, 16],
    lanternHex: 0xff9828,
    lanternIntensity: 34,
    garageFluorescentHex: 0x52f7dc,
    garageFluorescentIntensity: 28,
    railCrossingHex: 0xff2626,
    railCrossingIntensity: 22,
    exposure: 1.18,
    bloomStrength: 0.38,
    bloomRadius: 0.56,
    bloomThreshold: 0.80,
    paintSaturationMult: 0.96,
    paintLightnessMult: 0.92,
    showUnderglow: true,
  },
  se7en_grunge: {
    id: 'se7en_grunge',
    shortLabel: '2 · Похмурий Гранж (Se7en / Dark Souls)',
    title: 'Bleach-Bypass Grunge · Суворий Кіно-Нуар',
    subtitle: 'Мінімум неону: мокрий бетон, іржа, важкий туман і тьмяне бурштинове світло',
    inspiration: 'Se7en · Dark Souls · Сирі доки та індустріальні нетрі',
    description:
      'Максимально сувора, приглушена й «брудна» естетика без кольорового неону днища: холодний оливково-попелястий туман, вибілені сріблясті відблиски на мокрому залізі, стара цегла в патьоках та важке кінозерно.',
    skyHex: 0x080908,
    fogHex: 0x0e1110,
    fogDensity: 0.018,
    hemiSkyHex: 0x424a46,
    hemiGroundHex: 0x100e0b,
    hemiIntensity: 0.84,
    keyLightHex: 0xaab4ad,
    keyLightIntensity: 1.90,
    keyLightPos: [-16, 24, 18],
    lanternHex: 0xe3943b,
    lanternIntensity: 30,
    garageFluorescentHex: 0xdbe6dc,
    garageFluorescentIntensity: 22,
    railCrossingHex: 0xc92a2a,
    railCrossingIntensity: 16,
    exposure: 1.15,
    bloomStrength: 0.26,
    bloomRadius: 0.52,
    bloomThreshold: 0.84,
    paintSaturationMult: 0.58,
    paintLightnessMult: 0.82,
    showUnderglow: false,
  },
  street_graphic: {
    id: 'street_graphic',
    shortLabel: '3 · Брудний Стріт-Арт 3D',
    title: 'Raw Street Ink · Графічний Вуличний Драйв',
    subtitle: 'Реалістичні потерті текстури + графічна різкість подряпин, тріщин і диму',
    inspiration: 'NFS Unbound · Disco Elysium · Графічний стріт-арт',
    description:
      'Ті самі грубі реалістичні текстури смоли, іржі й бойових шрамів на металі, підсилені вугільно-тушевою різкістю швів, експресивними мазками кіптяви та графічними спалахами світла й диму навколо коліс.',
    skyHex: 0x070812,
    fogHex: 0x0d101e,
    fogDensity: 0.012,
    hemiSkyHex: 0x465c78,
    hemiGroundHex: 0x120d14,
    hemiIntensity: 1.02,
    keyLightHex: 0xffb35c,
    keyLightIntensity: 2.35,
    keyLightPos: [14, 22, 18],
    lanternHex: 0xff9d32,
    lanternIntensity: 32,
    garageFluorescentHex: 0x38f8e2,
    garageFluorescentIntensity: 30,
    railCrossingHex: 0xff2e44,
    railCrossingIntensity: 24,
    exposure: 1.18,
    bloomStrength: 0.40,
    bloomRadius: 0.50,
    bloomThreshold: 0.78,
    paintSaturationMult: 1.08,
    paintLightnessMult: 0.94,
    showUnderglow: true,
  },
};
