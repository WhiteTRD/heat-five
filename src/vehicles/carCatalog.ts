export type CarId = 'ae86' | 's15' | 'charger' | 'supra' | 'r34';
export type SuspensionPreset = 'stance' | 'street' | 'rally';
export type AeroStage = 0 | 1 | 2 | 3;

export interface CarSpec {
  id: CarId;
  name: string;
  subtitle: string;
  vibeTag: string;
  specBadge: string;
  defaultPaintIdx: number;
  defaultNeonIdx: number;
  width: number;
  length: number;
  chassisHeight: number;
  cabinLength: number;
  cabinOffsetZ: number;
  groundClearance: number;
  wheelScale: number;
  massKg: number;
  baseMaxSpeedMs: number;
  baseAccel: number;
  turnAgility: number;
  driftStability: number;
  offroadRetention: number;
  ramPower: number;
  uiStats: {
    speed: number;
    drift: number;
    offroad: number;
    armor: number;
  };
}

export const CAR_CATALOG: CarSpec[] = [
  {
    id: 'ae86',
    name: 'Trueno AE86',
    subtitle: '4A-GE 20V · Легкий хетчбек гірських перевалів Touge',
    vibeTag: 'TOUGE LEGEND',
    specBadge: 'RWD · 960 KG · NA 16V',
    defaultPaintIdx: 3, // Panda White
    defaultNeonIdx: 0,
    width: 1.70,
    length: 4.24,
    chassisHeight: 0.46,
    cabinLength: 1.92,
    cabinOffsetZ: 0.18,
    groundClearance: 0.12,
    wheelScale: 0.94,
    massKg: 960,
    baseMaxSpeedMs: 26.2,
    baseAccel: 9.6,
    turnAgility: 4.15,
    driftStability: 1.22,
    offroadRetention: 0.72,
    ramPower: 0.78,
    uiStats: { speed: 6, drift: 9, offroad: 6, armor: 4 },
  },
  {
    id: 's15',
    name: 'Silvia S15 Spec-R',
    subtitle: 'SR20DET · Ікона токійського дрифту з ідеальним кутом',
    vibeTag: 'TOKYO DRIFT',
    specBadge: 'RWD · SR20 TURBO',
    defaultPaintIdx: 0, // VeilSide Sunset Orange
    defaultNeonIdx: 1, // Tokyo Cyan
    width: 1.79,
    length: 4.50,
    chassisHeight: 0.44,
    cabinLength: 1.88,
    cabinOffsetZ: 0.20,
    groundClearance: 0.10,
    wheelScale: 0.98,
    massKg: 1240,
    baseMaxSpeedMs: 29.5,
    baseAccel: 10.8,
    turnAgility: 3.90,
    driftStability: 1.40,
    offroadRetention: 0.64,
    ramPower: 0.92,
    uiStats: { speed: 8, drift: 10, offroad: 5, armor: 5 },
  },
  {
    id: 'charger',
    name: '1970 Charger R/T',
    subtitle: 'HEMI V8 Supercharged · Шалений момент і залізний таран',
    vibeTag: 'TORETTO V8',
    specBadge: 'RWD · BLOWN V8 · 900 HP',
    defaultPaintIdx: 4, // Onyx Black
    defaultNeonIdx: 0,
    width: 1.95,
    length: 5.08,
    chassisHeight: 0.50,
    cabinLength: 1.90,
    cabinOffsetZ: 0.34,
    groundClearance: 0.13,
    wheelScale: 1.04,
    massKg: 1680,
    baseMaxSpeedMs: 31.0,
    baseAccel: 12.8,
    turnAgility: 3.30,
    driftStability: 1.08,
    offroadRetention: 0.76,
    ramPower: 1.65,
    uiStats: { speed: 8, drift: 7, offroad: 7, armor: 10 },
  },
  {
    id: 'supra',
    name: 'Supra Mk4 RZ',
    subtitle: '2JZ-GTE Twin-Turbo · Королева нічних хайвеїв та стріт-драгу',
    vibeTag: '10-SECOND CAR',
    specBadge: 'RWD · 2JZ TWIN-TURBO',
    defaultPaintIdx: 5, // Electric Lime / Targa Orange
    defaultNeonIdx: 2, // F&F Lime
    width: 1.81,
    length: 4.52,
    chassisHeight: 0.45,
    cabinLength: 1.84,
    cabinOffsetZ: 0.24,
    groundClearance: 0.11,
    wheelScale: 1.00,
    massKg: 1410,
    baseMaxSpeedMs: 32.4,
    baseAccel: 12.1,
    turnAgility: 3.82,
    driftStability: 1.28,
    offroadRetention: 0.74,
    ramPower: 1.05,
    uiStats: { speed: 9, drift: 9, offroad: 6, armor: 6 },
  },
  {
    id: 'r34',
    name: 'Skyline GT-R R34',
    subtitle: 'RB26DETT ATTESA AWD · Повний привід для асфальту й зрізок',
    vibeTag: 'MIDNIGHT GODZILLA',
    specBadge: 'AWD · RB26 TWIN-TURBO',
    defaultPaintIdx: 1, // Bayside Blue
    defaultNeonIdx: 1, // Cyan
    width: 1.83,
    length: 4.64,
    chassisHeight: 0.48,
    cabinLength: 1.94,
    cabinOffsetZ: 0.18,
    groundClearance: 0.11,
    wheelScale: 1.01,
    massKg: 1460,
    baseMaxSpeedMs: 33.0,
    baseAccel: 12.2,
    turnAgility: 4.00,
    driftStability: 1.24,
    offroadRetention: 0.88, // Повний привід ATTESA впевнено тягне на ґрунті та траві!
    ramPower: 1.18,
    uiStats: { speed: 10, drift: 8, offroad: 8, armor: 7 },
  },
];

export interface PaintSwatch {
  name: string;
  bodyHex: number;
  roofHex: number;
  accentHex: number;
  roughness: number;
  metalness: number;
}

export const PAINT_SWATCHES: PaintSwatch[] = [
  { name: 'VeilSide Мандарин', bodyHex: 0xe86a17, roofHex: 0x161b29, accentHex: 0x161b29, roughness: 0.30, metalness: 0.18 },
  { name: 'Bayside Синій', bodyHex: 0x1d4ed8, roofHex: 0x2563eb, accentHex: 0xe2e8f0, roughness: 0.28, metalness: 0.22 },
  { name: 'Midnight Пурпур', bodyHex: 0x5b21b6, roofHex: 0x6d28d9, accentHex: 0xc084fc, roughness: 0.28, metalness: 0.24 },
  { name: 'Panda Trueno Білий', bodyHex: 0xf1f5f9, roofHex: 0xf8fafc, accentHex: 0x171c2b, roughness: 0.36, metalness: 0.08 },
  { name: 'Toretto Чорний Глянець', bodyHex: 0x171b26, roofHex: 0x1d2230, accentHex: 0xcbd5e1, roughness: 0.26, metalness: 0.28 },
  { name: 'Eclipse Лайм 2001', bodyHex: 0x65a30d, roofHex: 0x84cc16, accentHex: 0x171c2b, roughness: 0.28, metalness: 0.20 },
  { name: 'Shibuya Червоний', bodyHex: 0xdc2626, roofHex: 0xef4444, accentHex: 0xfef2f2, roughness: 0.28, metalness: 0.22 },
  { name: 'Top Secret Золотий', bodyHex: 0xd99b26, roofHex: 0xeab308, accentHex: 0x171c2b, roughness: 0.26, metalness: 0.30 },
];

export interface NeonPreset {
  name: string;
  hex: number;
  cssColor: string;
  intensity: number;
}

export const NEON_PRESETS: NeonPreset[] = [
  { name: 'Вимкнено', hex: 0x000000, cssColor: '#000000', intensity: 0.0 },
  { name: '2F2F Неон Циан', hex: 0x00e5ff, cssColor: '#00e5ff', intensity: 1.0 },
  { name: 'Eclipse Неон Лайм', hex: 0x39ff14, cssColor: '#39ff14', intensity: 1.0 },
  { name: 'Suki Неон Рожевий', hex: 0xff2a85, cssColor: '#ff2a85', intensity: 1.0 },
  { name: 'Ультрафіолет', hex: 0xa855f7, cssColor: '#c084fc', intensity: 1.0 },
  { name: 'Натрієвий Бурштин', hex: 0xff9f1c, cssColor: '#ff9f1c', intensity: 0.95 },
];

export interface RimStyle {
  name: string;
  hex: number;
}

export const RIM_STYLES: RimStyle[] = [
  { name: 'Volk TE37 Бронза', hex: 0xb87e3c },
  { name: 'Work Полірована Полка', hex: 0xe2e8f0 },
  { name: 'Advan Графіт', hex: 0x2d3648 },
];

export const AERO_STAGE_NAMES: Record<AeroStage, string> = {
  0: 'OEM Сток',
  1: 'Street Lip + Ducktail',
  2: 'C-West Drift Kit',
  3: 'VeilSide Widebody GT',
};

export const SUSPENSION_INFO: Record<
  SuspensionPreset,
  { name: string; rideDelta: number; tarmacBonus: number; offroadBonus: number; rollStiffness: number }
> = {
  stance: {
    name: 'Stance Coilovers (-4 см)',
    rideDelta: -0.04,
    tarmacBonus: 1.12,
    offroadBonus: 0.70,
    rollStiffness: 1.4,
  },
  street: {
    name: 'Street Spec (Баланс)',
    rideDelta: 0.0,
    tarmacBonus: 1.0,
    offroadBonus: 1.0,
    rollStiffness: 1.0,
  },
  rally: {
    name: 'Gravel / Touge Lift (+7 см)',
    rideDelta: 0.07,
    tarmacBonus: 0.94,
    offroadBonus: 1.42,
    rollStiffness: 0.80,
  },
};

export type LiveryId = 'clean' | 'carbon_hood' | 'tokyo_tear' | 'twin_stripes' | 'rising_drift';

export const LIVERY_NAMES: Record<LiveryId, string> = {
  clean: 'Чистий Глянець',
  carbon_hood: 'Карбон Капот',
  tokyo_tear: 'VeilSide Контраст',
  twin_stripes: 'Подвійні Смуги R/T',
  rising_drift: 'Street Spec Смуга',
};

export const LIVERY_LIST: LiveryId[] = ['clean', 'carbon_hood', 'tokyo_tear', 'twin_stripes', 'rising_drift'];

export interface TuningConfig {
  carIndex: number;
  engineLevel: number;
  aeroStage: AeroStage;
  suspension: SuspensionPreset;
  paintIndex: number;
  neonIndex: number;
  rimIndex: number;
  liveryIndex: number;
}

export function createDefaultTuning(carIndex = 1): TuningConfig {
  const spec = CAR_CATALOG[carIndex] ?? CAR_CATALOG[1];
  return {
    carIndex,
    engineLevel: 2,
    aeroStage: 2,
    suspension: 'street',
    paintIndex: spec.defaultPaintIdx,
    neonIndex: spec.defaultNeonIdx,
    rimIndex: spec.id === 'charger' || spec.id === 'r34' ? 1 : 0,
    liveryIndex:
      spec.id === 's15'
        ? 2
        : spec.id === 'ae86'
          ? 1
          : spec.id === 'charger'
            ? 3
            : spec.id === 'supra'
              ? 4
              : 0,
  };
}
