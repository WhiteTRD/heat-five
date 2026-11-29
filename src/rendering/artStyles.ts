export type ArtStyleId = 'ashen_diorama' | 'micro_voxel' | 'hd2d_noir' | 'satin_touge';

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
  exposure: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  paintSaturationMult: number;
  paintLightnessMult: number;
}

export const ART_STYLE_LIST: ArtStyleId[] = [
  'ashen_diorama',
  'micro_voxel',
  'hd2d_noir',
  'satin_touge',
];

export const ART_STYLE_PRESETS: Record<ArtStyleId, ArtStylePreset> = {
  ashen_diorama: {
    id: 'ashen_diorama',
    shortLabel: '1 · Dark Souls Діорама',
    title: 'Ashen Nocturne · Похмура Діорама',
    subtitle: 'Атмосферний реалізм у настрої Dark Souls × Нічний Wangan',
    inspiration: 'Dark Souls · Wangan Midnight · Кінематографічний PBR',
    description:
      'Плавні скульптурні кузови з глибоким лаком, вирізаними арками й спицями дисків. Стриманий попелястий камінь, волога бруківка та теплі бурштинові вогнища ліхтарів у легкому тумані — без пікселізації.',
    skyHex: 0x0b0d13,
    fogHex: 0x10131b,
    fogDensity: 0.013,
    hemiSkyHex: 0x485670,
    hemiGroundHex: 0x171310,
    hemiIntensity: 0.96,
    keyLightHex: 0x9bb2d4,
    keyLightIntensity: 1.75,
    keyLightPos: [-16, 28, 24],
    lanternHex: 0xff9436,
    lanternIntensity: 28,
    exposure: 1.16,
    bloomStrength: 0.36,
    bloomRadius: 0.58,
    bloomThreshold: 0.80,
    paintSaturationMult: 0.72,
    paintLightnessMult: 0.88,
  },
  micro_voxel: {
    id: 'micro_voxel',
    shortLabel: '2 · 3D Мікро-Воксель',
    title: 'Micro-Voxel Craft · Справжній 3D Воксель',
    subtitle: 'Усі авто, магазини й дерева зібрані з 6-см 3D-вокселів із затіненням стиків',
    inspiration: 'Teardown · Cloudpunk · @fuzzwaa',
    description:
      'Чесна об’ємна 3D-воксельна скульптура у високій нативній чіткості (без розмиття екрана): східчасті крила, воксельні фари й нагнітач V8, м’яке затінення Ambient Occlusion у кожному стику та дощові відблиски.',
    skyHex: 0x141c2e,
    fogHex: 0x182238,
    fogDensity: 0.009,
    hemiSkyHex: 0x6a84b8,
    hemiGroundHex: 0x181e2c,
    hemiIntensity: 1.15,
    keyLightHex: 0xc2d6f8,
    keyLightIntensity: 1.80,
    keyLightPos: [-18, 34, 24],
    lanternHex: 0xffaa48,
    lanternIntensity: 23,
    exposure: 1.18,
    bloomStrength: 0.30,
    bloomRadius: 0.45,
    bloomThreshold: 0.84,
    paintSaturationMult: 0.90,
    paintLightnessMult: 0.96,
  },
  hd2d_noir: {
    id: 'hd2d_noir',
    shortLabel: '3 · HD-2D Піксель-Кіно',
    title: 'HD-2D Neo-Tokyo · Піксель-Діорама',
    subtitle: 'Ручний піксель-арт із дизерингом + м’яке боке та золоте кіно-світло',
    inspiration: 'Octopath Traveler · Eastward · Японське Ретро',
    description:
      'Делікатна піксельна сітка поєднана з об’ємним 3D-світлом, дизеринговими текстурами цегли й фарби, теплим ореолом вітрин та ефектом мініатюрної глибини різкості (tilt-shift боке зверху і знизу).',
    skyHex: 0x131124,
    fogHex: 0x1a1630,
    fogDensity: 0.011,
    hemiSkyHex: 0x766eb2,
    hemiGroundHex: 0x1e1522,
    hemiIntensity: 1.05,
    keyLightHex: 0xd8b4fe,
    keyLightIntensity: 1.55,
    keyLightPos: [-15, 30, 22],
    lanternHex: 0xffb340,
    lanternIntensity: 28,
    exposure: 1.18,
    bloomStrength: 0.46,
    bloomRadius: 0.65,
    bloomThreshold: 0.74,
    paintSaturationMult: 0.96,
    paintLightnessMult: 0.96,
  },
  satin_touge: {
    id: 'satin_touge',
    shortLabel: '4 · Золотий Захід (Сатин)',
    title: 'Golden Touge · Колекційна Мініатюра',
    subtitle: 'Тепле вечірнє сонце, довгі тіні сосен та чиста сатинова емаль',
    inspiration: 'Art of Rally · Forza Horizon Hakone · Die-Cast',
    description:
      'Світла й дуже приємна для ока альтернатива нічному місту: низьке золоте передзахідне сонце заливає вулицю, гольф-клуб і грановані сатинові кузови теплим світлом із глибокими індиго-тінями.',
    skyHex: 0x3b334a,
    fogHex: 0x4d3d52,
    fogDensity: 0.006,
    hemiSkyHex: 0xffcfa3,
    hemiGroundHex: 0x2c3042,
    hemiIntensity: 1.28,
    keyLightHex: 0xffb26b,
    keyLightIntensity: 2.85,
    keyLightPos: [-28, 19, 18],
    lanternHex: 0xffc478,
    lanternIntensity: 10,
    exposure: 1.14,
    bloomStrength: 0.24,
    bloomRadius: 0.44,
    bloomThreshold: 0.88,
    paintSaturationMult: 0.86,
    paintLightnessMult: 1.02,
  },
};
