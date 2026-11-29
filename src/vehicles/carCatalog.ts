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
    name: '’94 Crown Sedan V8',
    subtitle: '4.6L Modular V8 · Важкий класичний седан на м’якій гідропідвісці (Еталон)',
    vibeTag: 'WINTER CRUISER ’94',
    specBadge: 'RWD/AWD · 1540 KG · V8',
    defaultPaintIdx: 0, // Вершковий Кремовий ’94
    defaultNeonIdx: 0,
    width: 1.84,
    length: 4.76,
    chassisHeight: 0.48,
    cabinLength: 1.94,
    cabinOffsetZ: 0.18,
    groundClearance: 0.13,
    wheelScale: 1.01,
    massKg: 1540,
    baseMaxSpeedMs: 24.5, // ~88 км/год комфортна й вагома зимова швидкість у місті!
    baseAccel: 8.6,
    turnAgility: 3.72,
    driftStability: 1.38,
    offroadRetention: 0.86,
    ramPower: 1.25,
    uiStats: { speed: 8, drift: 9, offroad: 8, armor: 8 },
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
  { name: 'Вершковий Кремовий ’94', bodyHex: 0xfaf3bf, roofHex: 0xfaf3bf, accentHex: 0x1a282c, roughness: 0.76, metalness: 0.04 },
  { name: 'Полин Фургона FERTALE', bodyHex: 0x7a9989, roofHex: 0x8aa899, accentHex: 0x5e1f1a, roughness: 0.82, metalness: 0.05 },
  { name: 'Теракотовий Гідрант', bodyHex: 0xa63c22, roofHex: 0xa63c22, accentHex: 0x1a282c, roughness: 0.76, metalness: 0.06 },
  { name: 'Зимовий Молочний', bodyHex: 0xe4eadf, roofHex: 0xe4eadf, accentHex: 0x1a282c, roughness: 0.78, metalness: 0.04 },
  { name: 'Нічний Петролевий', bodyHex: 0x1f363b, roofHex: 0x1f363b, accentHex: 0xcbd5e1, roughness: 0.74, metalness: 0.08 },
  { name: 'Теплий Гірчичний', bodyHex: 0xd99b38, roofHex: 0xd99b38, accentHex: 0x1a282c, roughness: 0.76, metalness: 0.05 },
  { name: 'Бордовий Цегляний', bodyHex: 0x6e2624, roofHex: 0x6e2624, accentHex: 0xfaf3bf, roughness: 0.76, metalness: 0.05 },
  { name: 'Холодний Блакитний Лід', bodyHex: 0x688f99, roofHex: 0x688f99, accentHex: 0x1a282c, roughness: 0.76, metalness: 0.06 },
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

export function createDefaultTuning(carIndex = 4): TuningConfig {
  const spec = CAR_CATALOG[carIndex] ?? CAR_CATALOG[4];
  return {
    carIndex,
    engineLevel: 2,
    aeroStage: 1,
    suspension: 'street',
    paintIndex: spec.id === 'r34' ? 0 : spec.defaultPaintIdx, // Вершковий Кремовий #faf3bf за замовчуванням — 1:1 референсне фото!
    neonIndex: 0,
    rimIndex: spec.id === 'charger' || spec.id === 'r34' ? 1 : 0,
    liveryIndex: 0,
  };
}
