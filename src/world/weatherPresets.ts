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
    name: 'Північний Ліс',
    subtitle: 'Глибока північна ніч · Галогенове світло фар між сніговими буртами · Як на фото',
    skyColor: 0x0e151f,
    fogColor: 0x101924,
    fogDensity: 0.0044,
    ambientColor: 0x45678f,
    ambientIntensity: 0.34,
    moonColor: 0x678fb8,
    moonIntensity: 0.18,
    streetLampIntensity: 2.0,
    headlightIntensity: 1.12,
    asphaltDryColor: [0.024, 0.029, 0.038],
    asphaltWetColor: [0.015, 0.020, 0.028],
    sidewalkColor: 0x6c7a91,
    puddleCoverage: 0.42,
    wetness: 0.45,
    isIceMode: false,
    precipitation: 'snow',
    baseGrip: 0.96,
    puddleGrip: 0.54,
    hydroplaneSeverity: 0.65,
    driftMultiplier: 1.25,
  },
  {
    id: 'fog_docks',
    name: 'Густий Туман і Дощ',
    subtitle: 'Сильна мряка в болоті · Слизька глина та калюжі · Дрифт ×1.40',
    skyColor: 0x121a24,
    fogColor: 0x16212e,
    fogDensity: 0.0062,
    ambientColor: 0x425c7a,
    ambientIntensity: 0.40,
    moonColor: 0x607fa1,
    moonIntensity: 0.18,
    streetLampIntensity: 2.4,
    headlightIntensity: 1.18,
    asphaltDryColor: [0.020, 0.025, 0.034],
    asphaltWetColor: [0.012, 0.016, 0.024],
    sidewalkColor: 0x454f66,
    puddleCoverage: 0.58,
    wetness: 0.82,
    isIceMode: false,
    precipitation: 'rain',
    baseGrip: 0.88,
    puddleGrip: 0.46,
    hydroplaneSeverity: 0.95,
    driftMultiplier: 1.4,
  },
  {
    id: 'winter_ice',
    name: 'Морозний Місяць',
    subtitle: 'Ясна місячна ніч над снігом · Ожеледь і далека видимість · Дрифт ×1.50',
    skyColor: 0x172333,
    fogColor: 0x1a283b,
    fogDensity: 0.0030,
    ambientColor: 0x587ca6,
    ambientIntensity: 0.58,
    moonColor: 0x8bb2db,
    moonIntensity: 0.36,
    streetLampIntensity: 2.0,
    headlightIntensity: 1.0,
    asphaltDryColor: [0.030, 0.038, 0.050],
    asphaltWetColor: [0.042, 0.056, 0.075],
    sidewalkColor: 0xbdd0e6,
    puddleCoverage: 0.52,
    wetness: 0.55,
    isIceMode: true,
    precipitation: 'snow',
    baseGrip: 0.80,
    puddleGrip: 0.36,
    hydroplaneSeverity: 0.75,
    driftMultiplier: 1.5,
  },
  {
    id: 'dry_dusk',
    name: 'Передсвітанкові Сутінки',
    subtitle: 'Висока видимість лісу та гірського шосе · Чистий зачіп ×1.00',
    skyColor: 0x1e2a3b,
    fogColor: 0x223044,
    fogDensity: 0.0028,
    ambientColor: 0x6e8cb0,
    ambientIntensity: 0.72,
    moonColor: 0xffcfa3,
    moonIntensity: 0.42,
    streetLampIntensity: 1.6,
    headlightIntensity: 0.92,
    asphaltDryColor: [0.034, 0.038, 0.048],
    asphaltWetColor: [0.022, 0.026, 0.036],
    sidewalkColor: 0x626173,
    puddleCoverage: 0.0,
    wetness: 0.04,
    isIceMode: false,
    precipitation: 'none',
    baseGrip: 1.06,
    puddleGrip: 1.0,
    hydroplaneSeverity: 0.0,
    driftMultiplier: 1.0,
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
    name: 'Болотяно-Сніговий Протектор',
    shortDesc: 'Глибокі ґрунтозачепи та шип: вигрібає зі снігу й трясовини, м’якший на асфальті',
    dryGripMult: 0.88,
    wetGripMult: 1.04,
    hydroplaneResist: 1.35,
    iceGripMult: 1.68,
  },
  {
    id: 'all_season',
    name: 'Ралі Гравій / All-Terrain',
    shortDesc: 'Універсальний баланс між асфальтовим шосе, снігом і лісовим ґрунтом',
    dryGripMult: 0.98,
    wetGripMult: 1.06,
    hydroplaneResist: 1.18,
    iceGripMult: 1.22,
  },
  {
    id: 'wet_tread',
    name: 'Дощовий Спорт',
    shortDesc: 'Тримає мокрий асфальт і калюжі, але швидше замилюється в густому болоті',
    dryGripMult: 1.04,
    wetGripMult: 1.16,
    hydroplaneResist: 1.45,
    iceGripMult: 0.86,
  },
  {
    id: 'slick',
    name: 'Вуличний Напівслік',
    shortDesc: 'Шалений зачіп на чистому асфальті, але миттєво буксує й заривається в снігу та грязюці!',
    dryGripMult: 1.18,
    wetGripMult: 0.78,
    hydroplaneResist: 0.58,
    iceGripMult: 0.48,
  },
];
