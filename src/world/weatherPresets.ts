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
    name: 'Нічна Злива',
    subtitle: 'Осінь · Аквапланування на калюжах · Дрифт ×1.35',
    skyColor: 0x161c2e,
    fogColor: 0x1e253d,
    fogDensity: 0.0028,
    ambientColor: 0x7e8fb8,
    ambientIntensity: 1.55,
    moonColor: 0xa5bcf0,
    moonIntensity: 1.15,
    streetLampIntensity: 2.8,
    headlightIntensity: 1.35,
    asphaltDryColor: [0.43, 0.48, 0.60], // світліший сланцево-лавандовий сухий асфальт як у @fuzzwaa
    asphaltWetColor: [0.08, 0.11, 0.18], // контрастно-темні глибокі піксельні калюжі!
    sidewalkColor: 0x5c6682,
    puddleCoverage: 0.54,
    wetness: 0.72,
    isIceMode: false,
    precipitation: 'rain',
    baseGrip: 0.86,
    puddleGrip: 0.44,
    hydroplaneSeverity: 1.0,
    driftMultiplier: 1.35,
  },
  {
    id: 'fog_docks',
    name: 'Нічний Туман',
    subtitle: 'Густа імла · Обмежена видимість · Вологий асфальт ×1.25',
    skyColor: 0x0e141d,
    fogColor: 0x182330,
    fogDensity: 0.0085,
    ambientColor: 0x4c6680,
    ambientIntensity: 0.85,
    moonColor: 0x678ca8,
    moonIntensity: 0.55,
    streetLampIntensity: 3.1,
    headlightIntensity: 1.65,
    asphaltDryColor: [0.26, 0.30, 0.38],
    asphaltWetColor: [0.10, 0.13, 0.19],
    sidewalkColor: 0x434d5e,
    puddleCoverage: 0.38,
    wetness: 0.62,
    isIceMode: false,
    precipitation: 'mist',
    baseGrip: 0.82,
    puddleGrip: 0.48,
    hydroplaneSeverity: 0.72,
    driftMultiplier: 1.25,
  },
  {
    id: 'winter_ice',
    name: 'Зимова Ожеледиця',
    subtitle: 'Сніг на узбіччях · Чорний лід (Black Ice) · Дрифт ×1.50',
    skyColor: 0x1b263b,
    fogColor: 0x263552,
    fogDensity: 0.0038,
    ambientColor: 0x9bb8e8,
    ambientIntensity: 1.48,
    moonColor: 0xcbe0ff,
    moonIntensity: 1.15,
    streetLampIntensity: 2.3,
    headlightIntensity: 1.2,
    asphaltDryColor: [0.42, 0.48, 0.59],
    asphaltWetColor: [0.54, 0.68, 0.86],
    sidewalkColor: 0xbdd0e6,
    puddleCoverage: 0.52,
    wetness: 0.55,
    isIceMode: true,
    precipitation: 'snow',
    baseGrip: 0.74,
    puddleGrip: 0.28,
    hydroplaneSeverity: 0.85,
    driftMultiplier: 1.5,
  },
  {
    id: 'dry_dusk',
    name: 'Сухі Сутінки',
    subtitle: 'Високий зачіп · Розігрів сліків для рекордів швидкості ×1.00',
    skyColor: 0x281e32,
    fogColor: 0x382742,
    fogDensity: 0.0025,
    ambientColor: 0xb08cba,
    ambientIntensity: 1.5,
    moonColor: 0xffb380,
    moonIntensity: 1.35,
    streetLampIntensity: 1.8,
    headlightIntensity: 1.0,
    asphaltDryColor: [0.36, 0.37, 0.45],
    asphaltWetColor: [0.26, 0.27, 0.34],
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
    id: 'wet_tread',
    name: 'Дощовий Дренаж',
    shortDesc: 'Відводить воду в калюжах, стабільний дрифт у зливу',
    dryGripMult: 0.96,
    wetGripMult: 1.14,
    hydroplaneResist: 1.45,
    iceGripMult: 0.88,
  },
  {
    id: 'all_season',
    name: 'Вуличний Універсал',
    shortDesc: 'Збалансована гума для міського асфальту',
    dryGripMult: 1.0,
    wetGripMult: 1.0,
    hydroplaneResist: 1.0,
    iceGripMult: 0.95,
  },
  {
    id: 'slick',
    name: 'Гоночний Слік',
    shortDesc: 'Максимальний зачіп на сухому, але сильне аквапланування у воді',
    dryGripMult: 1.16,
    wetGripMult: 0.78,
    hydroplaneResist: 0.58,
    iceGripMult: 0.52,
  },
  {
    id: 'winter_stud',
    name: 'Зимовий Шип',
    shortDesc: 'Вгризається у сніг і чорний лід, м’якший на сухому',
    dryGripMult: 0.88,
    wetGripMult: 0.95,
    hydroplaneResist: 1.12,
    iceGripMult: 1.65,
  },
];
