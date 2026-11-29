export type CarId = 'ae86' | 's15' | 'charger' | 'raptor' | 'r34';
export type SuspensionPreset = 'stance' | 'street' | 'rally';
export type AeroStage = 0 | 1 | 2 | 3;

export interface CarSpec {
  id: CarId;
  name: string;
  subtitle: string;
  vibeTag: string;
  defaultPaintIdx: number;
  defaultNeonIdx: number;
  // Геометричні пропорції базового шасі
  width: number;
  length: number;
  chassisHeight: number;
  cabinLength: number;
  cabinOffsetZ: number;
  groundClearance: number;
  wheelScale: number;
  // Фізична ДНК кузова
  massKg: number;
  baseMaxSpeedMs: number; // стокова максималка на Lvl 1 Двигуна
  baseAccel: number;
  turnAgility: number;
  driftStability: number; // наскільки легко і стабільно тримає кут заносу
  offroadRetention: number; // збереження ходу на траві гольф-поля, у лісі та болоті (Крок Б)
  ramPower: number;
  // Візуальні рейтинги 1..10 для гаража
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
    name: 'Hachi-Roku 86',
    subtitle: 'Легкий ліфтбек гірських перевалів',
    vibeTag: 'TOUGE INITIAL',
    defaultPaintIdx: 3, // Panda White
    defaultNeonIdx: 0,
    width: 1.88,
    length: 3.08,
    chassisHeight: 0.56,
    cabinLength: 1.56,
    cabinOffsetZ: 0.18,
    groundClearance: 0.16,
    wheelScale: 0.94,
    massKg: 960,
    baseMaxSpeedMs: 25.5, // ~92 км/год сток -> ~136 км/год на Lvl 5
    baseAccel: 9.2,
    turnAgility: 4.05,
    driftStability: 1.18,
    offroadRetention: 0.62,
    ramPower: 0.75,
    uiStats: { speed: 5, drift: 8, offroad: 4, armor: 4 },
  },
  {
    id: 's15',
    name: 'Tokyo Silvia S15',
    subtitle: 'Ікона неонового дрифту з ідеальним балансом',
    vibeTag: 'TOKYO DRIFT',
    defaultPaintIdx: 0, // VeilSide Sunset Orange
    defaultNeonIdx: 1, // Tokyo Cyan
    width: 2.02,
    length: 3.36,
    chassisHeight: 0.52,
    cabinLength: 1.52,
    cabinOffsetZ: 0.22,
    groundClearance: 0.14,
    wheelScale: 1.0,
    massKg: 1240,
    baseMaxSpeedMs: 29.2, // ~105 км/год сток -> ~156 км/год на Lvl 5
    baseAccel: 10.6,
    turnAgility: 3.85,
    driftStability: 1.38,
    offroadRetention: 0.56,
    ramPower: 0.9,
    uiStats: { speed: 7, drift: 10, offroad: 3, armor: 5 },
  },
  {
    id: 'charger',
    name: 'Dom’s Charger 70',
    subtitle: 'Американський V8 з шаленим моментом і тараном',
    vibeTag: 'FAST CLASSIC',
    defaultPaintIdx: 4, // Matte Onyx Black
    defaultNeonIdx: 5, // Warm Amber
    width: 2.14,
    length: 3.68,
    chassisHeight: 0.60,
    cabinLength: 1.50,
    cabinOffsetZ: 0.28,
    groundClearance: 0.18,
    wheelScale: 1.08,
    massKg: 1660,
    baseMaxSpeedMs: 30.5, // ~110 км/год сток -> ~162 км/год на Lvl 5
    baseAccel: 12.4,
    turnAgility: 3.25,
    driftStability: 1.05,
    offroadRetention: 0.68,
    ramPower: 1.55,
    uiStats: { speed: 8, drift: 7, offroad: 5, armor: 9 },
  },
  {
    id: 'raptor',
    name: 'Baja Raid 4×4',
    subtitle: 'Високий кліренс для гольф-полів, лісу, боліт і трамплінів',
    vibeTag: 'OFF-ROAD SPEC',
    defaultPaintIdx: 7, // Millennium Jade / Tactical Olive
    defaultNeonIdx: 2, // Lime
    width: 2.24,
    length: 3.52,
    chassisHeight: 0.68,
    cabinLength: 1.48,
    cabinOffsetZ: -0.05,
    groundClearance: 0.34,
    wheelScale: 1.28,
    massKg: 1880,
    baseMaxSpeedMs: 27.5, // ~99 км/год сток -> ~146 км/год на Lvl 5
    baseAccel: 10.2,
    turnAgility: 3.15,
    driftStability: 0.96,
    offroadRetention: 0.95,
    ramPower: 1.75,
    uiStats: { speed: 6, drift: 5, offroad: 10, armor: 10 },
  },
  {
    id: 'r34',
    name: 'Skyline GT-34',
    subtitle: 'Легенда нічного Wangan: повний привід і максималка',
    vibeTag: 'MIDNIGHT GT',
    defaultPaintIdx: 1, // Bayside Blue
    defaultNeonIdx: 3, // Shibuya Magenta
    width: 2.08,
    length: 3.46,
    chassisHeight: 0.55,
    cabinLength: 1.58,
    cabinOffsetZ: 0.16,
    groundClearance: 0.14,
    wheelScale: 1.04,
    massKg: 1430,
    baseMaxSpeedMs: 32.8, // ~118 км/год сток -> ~176 км/год на Lvl 5 (~202 з Нітро!)
    baseAccel: 11.8,
    turnAgility: 3.95,
    driftStability: 1.22,
    offroadRetention: 0.58,
    ramPower: 1.1,
    uiStats: { speed: 10, drift: 8, offroad: 4, armor: 7 },
  },
];

export interface PaintSwatch {
  name: string;
  bodyHex: number;
  roofHex: number;
  accentHex: number; // смуга / декор у стилі Tokyo Drift / F&F
  roughness: number;
  metalness: number;
}

export const PAINT_SWATCHES: PaintSwatch[] = [
  { name: 'VeilSide Мандарин', bodyHex: 0xf97316, roofHex: 0x141824, accentHex: 0x111520, roughness: 0.26, metalness: 0.28 },
  { name: 'Bayside Синій', bodyHex: 0x2563eb, roofHex: 0x3b82f6, accentHex: 0xe2e8f0, roughness: 0.22, metalness: 0.38 },
  { name: 'Midnight Пурпур', bodyHex: 0x581c87, roofHex: 0x7e22ce, accentHex: 0xc084fc, roughness: 0.20, metalness: 0.44 },
  { name: 'Panda Trueno Білий', bodyHex: 0xf1f5f9, roofHex: 0xf8fafc, accentHex: 0x111520, roughness: 0.34, metalness: 0.12 },
  { name: 'Dom’s Матовий Чорний', bodyHex: 0x181c26, roofHex: 0x1f2432, accentHex: 0x94a3b8, roughness: 0.62, metalness: 0.18 },
  { name: 'Underground Лайм', bodyHex: 0x65a30d, roofHex: 0x84cc16, accentHex: 0x141824, roughness: 0.24, metalness: 0.30 },
  { name: 'Shibuya Вишневий', bodyHex: 0xdc2626, roofHex: 0xef4444, accentHex: 0xfef2f2, roughness: 0.22, metalness: 0.36 },
  { name: 'Millennium Нефрит', bodyHex: 0x4d6b5c, roofHex: 0x5f8270, accentHex: 0xd6d3d1, roughness: 0.28, metalness: 0.34 },
];

export interface NeonPreset {
  name: string;
  hex: number;
  cssColor: string;
  intensity: number;
}

export const NEON_PRESETS: NeonPreset[] = [
  { name: 'Вимкнено', hex: 0x000000, cssColor: '#000000', intensity: 0.0 },
  { name: 'Tokyo Бірюза', hex: 0x06b6d4, cssColor: '#22d3ee', intensity: 1.0 },
  { name: 'F&F Неон Лайм', hex: 0x4ade80, cssColor: '#4ade80', intensity: 1.0 },
  { name: 'Shibuya Рожевий', hex: 0xf43f5e, cssColor: '#fb7185', intensity: 1.0 },
  { name: 'Нічний Ультрафіолет', hex: 0xa855f7, cssColor: '#c084fc', intensity: 1.0 },
  { name: 'Золотий Бурштин', hex: 0xf59e0b, cssColor: '#fbbf24', intensity: 0.95 },
];

export interface RimStyle {
  name: string;
  hex: number;
}

export const RIM_STYLES: RimStyle[] = [
  { name: 'Rays Бронза', hex: 0xb47b38 },
  { name: 'Хром Полка', hex: 0xe2e8f0 },
  { name: 'Графіт Спорт', hex: 0x334155 },
];

export const AERO_STAGE_NAMES: Record<AeroStage, string> = {
  0: 'Сток (Чистий кузов)',
  1: 'Street (Губа + Ducktail)',
  2: 'Drift (Пороги + Крило)',
  3: 'Widebody GT (Арки + Антикрило)',
};

export const SUSPENSION_INFO: Record<
  SuspensionPreset,
  { name: string; rideDelta: number; tarmacBonus: number; offroadBonus: number; rollStiffness: number }
> = {
  stance: {
    name: 'Stance / Трек (-4 см)',
    rideDelta: -0.05,
    tarmacBonus: 1.12,
    offroadBonus: 0.72,
    rollStiffness: 1.4,
  },
  street: {
    name: 'Вулиця (Баланс)',
    rideDelta: 0.0,
    tarmacBonus: 1.0,
    offroadBonus: 1.0,
    rollStiffness: 1.0,
  },
  rally: {
    name: 'Ралі / Ліфт (+7 см)',
    rideDelta: 0.08,
    tarmacBonus: 0.93,
    offroadBonus: 1.32,
    rollStiffness: 0.78,
  },
};

export type LiveryId = 'clean' | 'carbon_hood' | 'tokyo_tear' | 'twin_stripes' | 'rising_drift';

export const LIVERY_NAMES: Record<LiveryId, string> = {
  clean: 'Чистий Перламутр',
  carbon_hood: 'Чорний Карбон Капот',
  tokyo_tear: 'VeilSide Токіо Вініл',
  twin_stripes: 'Подвійні Смуги GT',
  rising_drift: 'JDM Drift Графіка',
};

export const LIVERY_LIST: LiveryId[] = ['clean', 'carbon_hood', 'tokyo_tear', 'twin_stripes', 'rising_drift'];

export interface TuningConfig {
  carIndex: number;
  engineLevel: number; // 1..5
  aeroStage: AeroStage; // 0..3
  suspension: SuspensionPreset;
  paintIndex: number;
  neonIndex: number;
  rimIndex: number;
  liveryIndex: number;
}

export function createDefaultTuning(carIndex = 1): TuningConfig {
  const spec = CAR_CATALOG[carIndex];
  return {
    carIndex,
    engineLevel: 2,
    aeroStage: 2,
    suspension: spec.id === 'raptor' ? 'rally' : 'street',
    paintIndex: spec.defaultPaintIdx,
    neonIndex: spec.defaultNeonIdx,
    rimIndex: 0,
    liveryIndex: spec.id === 's15' ? 2 : spec.id === 'ae86' ? 1 : spec.id === 'charger' ? 3 : 0,
  };
}
