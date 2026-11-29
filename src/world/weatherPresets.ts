export type WeatherKind = 'night_rain' | 'fog_docks' | 'winter_ice' | 'dry_dusk';

export interface WeatherPreset {
  id: WeatherKind;
  name: string;
  subtitle: string;
  skyColor: number;
  fogColor: number;
  fogDensity: number;
  ambientColor: number;
  ambientIntensity: number;
  moonColor: number;
  moonIntensity: number;
  streetLampIntensity: number;
  headlightIntensity: number;
  asphaltDryColor: [number, number, number];
  asphaltWetColor: [number, number, number];
  sidewalkColor: number;
  puddleCoverage: number;
  wetness: number;
  isIceMode: boolean;
  precipitation: 'rain' | 'snow' | 'mist' | 'none';
  baseGrip: number;
  puddleGrip: number;
  hydroplaneSeverity: number;
  driftMultiplier: number;
}

export const WEATHER_PRESETS: WeatherPreset[] = [
  {
    id: 'night_rain',
    name: 'Зимовий День (Еталон)',
    subtitle: 'М’ятно-бірюзовий сніг · Тепле зимове сонце · Мокрий асфальт і снігова каша 1:1 з фото',
    skyColor: 0x89aca0,
    fogColor: 0x89aca0,
    fogDensity: 0.0022,
    ambientColor: 0x98bdb0,
    ambientIntensity: 0.90,
    moonColor: 0xfff2cc,
    moonIntensity: 2.95,
    streetLampIntensity: 0.4,
    headlightIntensity: 1.0,
    asphaltDryColor: [0.24, 0.33, 0.32],
    asphaltWetColor: [0.19, 0.27, 0.26],
    sidewalkColor: 0x9fc4b2,
    puddleCoverage: 0.42,
    wetness: 0.55,
    isIceMode: false,
    precipitation: 'none',
    baseGrip: 0.96,
    puddleGrip: 0.58,
    hydroplaneSeverity: 0.55,
    driftMultiplier: 1.25,
  },
  {
    id: 'winter_ice',
    name: 'Снігопад та Ожеледь',
    subtitle: 'Тихий лапатий сніг у кварталі · Слизька каша й глибокі замети · Дрифт ×1.45',
    skyColor: 0x84a69c,
    fogColor: 0x84a69c,
    fogDensity: 0.0034,
    ambientColor: 0x9ec2b6,
    ambientIntensity: 1.50,
    moonColor: 0xf7ecd0,
    moonIntensity: 1.65,
    streetLampIntensity: 0.6,
    headlightIntensity: 1.05,
    asphaltDryColor: [0.25, 0.34, 0.33],
    asphaltWetColor: [0.21, 0.29, 0.28],
    sidewalkColor: 0xa6cab9,
    puddleCoverage: 0.52,
    wetness: 0.62,
    isIceMode: true,
    precipitation: 'snow',
    baseGrip: 0.82,
    puddleGrip: 0.40,
    hydroplaneSeverity: 0.72,
    driftMultiplier: 1.45,
  },
  {
    id: 'fog_docks',
    name: 'Відлига й Туман',
    subtitle: 'Густий серпанок над талим снігом і болотом депо · Слизька колія ×1.35',
    skyColor: 0x7b9c93,
    fogColor: 0x7b9c93,
    fogDensity: 0.0046,
    ambientColor: 0x93b5ab,
    ambientIntensity: 1.45,
    moonColor: 0xffe8c2,
    moonIntensity: 1.35,
    streetLampIntensity: 0.9,
    headlightIntensity: 1.15,
    asphaltDryColor: [0.21, 0.30, 0.29],
    asphaltWetColor: [0.16, 0.24, 0.23],
    sidewalkColor: 0x92b5a6,
    puddleCoverage: 0.62,
    wetness: 0.84,
    isIceMode: false,
    precipitation: 'mist',
    baseGrip: 0.88,
    puddleGrip: 0.48,
    hydroplaneSeverity: 0.85,
    driftMultiplier: 1.35,
  },
  {
    id: 'dry_dusk',
    name: 'Вечірнє Сонце',
    subtitle: 'Низькі довгі тіні перед заходом · Теплі вітрини крамниць · Чистий зачіп ×1.05',
    skyColor: 0x77938c,
    fogColor: 0x77938c,
    fogDensity: 0.0025,
    ambientColor: 0x8db0a8,
    ambientIntensity: 1.22,
    moonColor: 0xffcf96,
    moonIntensity: 2.15,
    streetLampIntensity: 1.4,
    headlightIntensity: 1.15,
    asphaltDryColor: [0.24, 0.32, 0.31],
    asphaltWetColor: [0.18, 0.25, 0.25],
    sidewalkColor: 0x95b8a8,
    puddleCoverage: 0.25,
    wetness: 0.32,
    isIceMode: false,
    precipitation: 'none',
    baseGrip: 1.05,
    puddleGrip: 0.85,
    hydroplaneSeverity: 0.2,
    driftMultiplier: 1.05,
  },
];

export type TireCompoundId = 'all_season' | 'wet_tread' | 'slick' | 'winter_stud';

export interface TireCompound {
  id: TireCompoundId;
  name: string;
  shortDesc: string;
  dryGripMult: number;
  wetGripMult: number;
  hydroplaneResist: number;
  iceGripMult: number;
}

export const TIRE_COMPOUNDS: TireCompound[] = [
  {
    id: 'winter_stud',
    name: 'Зимовий Шип / Протектор',
    shortDesc: 'Глибокі ламелі й шипи: впевнено гребе в нерозчищеному снігу та розмоклій каші депо',
    dryGripMult: 0.92,
    wetGripMult: 1.06,
    hydroplaneResist: 1.35,
    iceGripMult: 1.65,
  },
  {
    id: 'all_season',
    name: 'Міська Всесезонка ’94',
    shortDesc: 'Живий класичний баланс між прочищеним мокрим асфальтом, кашею на узбіччі та дрифтом',
    dryGripMult: 1.0,
    wetGripMult: 1.04,
    hydroplaneResist: 1.18,
    iceGripMult: 1.20,
  },
  {
    id: 'wet_tread',
    name: 'Дощовий Протектор',
    shortDesc: 'Чудово тримає мокру смугу асфальту, але сильніше буксує у глибокому заметі',
    dryGripMult: 1.05,
    wetGripMult: 1.16,
    hydroplaneResist: 1.45,
    iceGripMult: 0.88,
  },
  {
    id: 'slick',
    name: 'Літній Напівслік',
    shortDesc: 'Різкий зачіп на сухому, але миттєво зривається в занос і грузне на сніговій вулиці!',
    dryGripMult: 1.18,
    wetGripMult: 0.78,
    hydroplaneResist: 0.58,
    iceGripMult: 0.48,
  },
];
