export type ArtStyleId = 'tokyo_2003' | 'ashen_diorama' | 'micro_voxel' | 'anime_cel';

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

export const ART_STYLE_LIST: ArtStyleId[] = [
  'tokyo_2003',
  'ashen_diorama',
  'micro_voxel',
  'anime_cel',
];

export const ART_STYLE_PRESETS: Record<ArtStyleId, ArtStylePreset> = {
  tokyo_2003: {
    id: 'tokyo_2003',
    shortLabel: '1 · Душа Форсажу ’03',
    title: 'Underground ’03 · 35мм Плівка Старого Форсажу',
    subtitle: 'Натрієве золото естакад × Бірюзові лампи тюнінг-боксу × Мокрий асфальт',
    inspiration: 'The Fast and the Furious (2001) · Tokyo Drift (2006) · NFS Underground',
    description:
      'Справжні витягнуті пропорції (2.55:1), обтічні 3D-крила з салонним каркасом і лінзованими фарами під склом. Смарагдово-чорні тіні 35-мм кіноплівки, холодне люмінесцентне світло відкритого гаража, гаряче золото ліхтарів шосе та анаморфні бліки лінз.',
    skyHex: 0x05090e,
    fogHex: 0x081118,
    fogDensity: 0.012,
    hemiSkyHex: 0x2c5868,
    hemiGroundHex: 0x0a0906,
    hemiIntensity: 0.88,
    keyLightHex: 0xffa642,
    keyLightIntensity: 2.15,
    keyLightPos: [16, 22, 16],
    lanternHex: 0xff9b30,
    lanternIntensity: 32,
    garageFluorescentHex: 0x4efce0,
    garageFluorescentIntensity: 28,
    exposure: 1.18,
    bloomStrength: 0.44,
    bloomRadius: 0.62,
    bloomThreshold: 0.76,
    paintSaturationMult: 1.06,
    paintLightnessMult: 0.96,
    showUnderglow: true,
  },
  ashen_diorama: {
    id: 'ashen_diorama',
    shortLabel: '2 · Dark Souls Ноктюрн',
    title: 'Ashen Nocturne · Стримана Нічна Атмосфера',
    subtitle: 'Без яскравого неону: холодний камінь, мокрий метал і теплі вогнища ліхтарів',
    inspiration: 'Dark Souls · Wangan Midnight · Кінематографічний Нуар',
    description:
      'Ті самі дорослі обтічні кузови й деталізований світ, але без кольорового неону днища: шляхетна приглушена фарба, сріблястий місячний контр-відблиск, мокра бруківка та теплі бурштинові вогні у густому нічному тумані.',
    skyHex: 0x090b10,
    fogHex: 0x0e1118,
    fogDensity: 0.015,
    hemiSkyHex: 0x46546e,
    hemiGroundHex: 0x14100d,
    hemiIntensity: 0.85,
    keyLightHex: 0x9db4d6,
    keyLightIntensity: 1.85,
    keyLightPos: [-16, 26, 20],
    lanternHex: 0xff8c2e,
    lanternIntensity: 30,
    garageFluorescentHex: 0xffb86c,
    garageFluorescentIntensity: 20,
    exposure: 1.14,
    bloomStrength: 0.32,
    bloomRadius: 0.55,
    bloomThreshold: 0.82,
    paintSaturationMult: 0.68,
    paintLightnessMult: 0.86,
    showUnderglow: false,
  },
  micro_voxel: {
    id: 'micro_voxel',
    shortLabel: '3 · Дорослий 3D Воксель',
    title: 'Teardown Craft · Реалістичні Воксельні Пропорції',
    subtitle: 'Довгі низькі силуети 2.55:1 з 5.5-см вокселів із затіненням стиків (AO)',
    inspiration: 'Teardown · Cloudpunk · @fuzzwaa',
    description:
      'Більше ніяких «сплюснутих кубиків»: кожна машина має справжню витягнуту довжину ~80 вокселів, глибокі колісні арки, об’ємне затінення Ambient Occlusion у швах та живий індустріальний гараж на фоні.',
    skyHex: 0x0b1220,
    fogHex: 0x10192b,
    fogDensity: 0.011,
    hemiSkyHex: 0x5674a2,
    hemiGroundHex: 0x121622,
    hemiIntensity: 1.05,
    keyLightHex: 0xffb86c,
    keyLightIntensity: 1.95,
    keyLightPos: [14, 24, 18],
    lanternHex: 0xffa43c,
    lanternIntensity: 26,
    garageFluorescentHex: 0x5efce4,
    garageFluorescentIntensity: 22,
    exposure: 1.16,
    bloomStrength: 0.34,
    bloomRadius: 0.48,
    bloomThreshold: 0.82,
    paintSaturationMult: 0.92,
    paintLightnessMult: 0.95,
    showUnderglow: true,
  },
  anime_cel: {
    id: 'anime_cel',
    shortLabel: '4 · JDM Аніме / Manga',
    title: 'Shuto Manga · Графічний Дрифт-Стиль',
    subtitle: 'Тушевий контур, ступінчасті бліки лаку й експресія японської манґи 90-х',
    inspiration: 'Initial D · Auto Modellista · Wangan Anime',
    description:
      'Виразний японський графічний стиль на дорослих пропорціях кузова: контрастні світлові смуги на крилах, тонкий чорнильний контур силуетів і соковита палітра нічного аніме про вуличні перегони.',
    skyHex: 0x0d0b1c,
    fogHex: 0x141028,
    fogDensity: 0.010,
    hemiSkyHex: 0x7268b8,
    hemiGroundHex: 0x161022,
    hemiIntensity: 1.08,
    keyLightHex: 0xffe0a8,
    keyLightIntensity: 2.10,
    keyLightPos: [-16, 24, 20],
    lanternHex: 0xff9e3d,
    lanternIntensity: 26,
    garageFluorescentHex: 0x4dfce0,
    garageFluorescentIntensity: 24,
    exposure: 1.16,
    bloomStrength: 0.38,
    bloomRadius: 0.52,
    bloomThreshold: 0.80,
    paintSaturationMult: 1.12,
    paintLightnessMult: 0.98,
    showUnderglow: true,
  },
};
