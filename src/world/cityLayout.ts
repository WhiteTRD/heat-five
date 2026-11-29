import * as THREE from 'three';
import { WeatherPreset } from './weatherPresets';

export type BuildingArchetype = 'workshop' | 'ramen' | 'shop' | 'townhouse' | 'clubhouse' | 'shack';

export interface OrientedBuilding {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  sidewalkPad: number;
  height: number;
  yaw: number;
  roofTint: number;
  wallTint: number;
  trimTint: number;
  archetype: BuildingArchetype;
  glbKind?: 'bld_brick_corner' | 'bld_warehouse' | 'bld_right_shop';
}

export interface ParkedVoxelCar {
  x: number;
  z: number;
  yaw: number;
  bodyColor: number;
  lightsOn: boolean;
  halfW: number;
  halfL: number;
}

export interface RoadSplineSpec {
  id: string;
  points: [number, number][];
  closed: boolean;
  width: number;
  kind: 'asphalt' | 'forest_dirt' | 'swamp_trail' | 'stone_lane';
}

export interface PuddlePatch {
  x: number;
  z: number;
  rx: number;
  rz: number;
  yaw: number;
  warmReflect: boolean;
}

export interface GolfBunkerPatch {
  x: number;
  z: number;
  rx: number;
  rz: number;
  yaw: number;
}

export interface GolfGreenPatch {
  x: number;
  z: number;
  rx: number;
  rz: number;
  yaw: number;
  flagX: number;
  flagZ: number;
}

export interface SwampMudPatch {
  x: number;
  z: number;
  rx: number;
  rz: number;
  yaw: number;
}

export interface PondPatch {
  x: number;
  z: number;
  rx: number;
  rz: number;
  yaw: number;
}

export interface RampZone {
  id: string;
  x: number;
  z: number;
  yaw: number;
  width: number;
  length: number;
  height: number;
}

export interface FenceSegmentSpawn {
  x: number;
  z: number;
  yaw: number;
  isGate?: boolean;
}

export interface TreeSpawn {
  x: number;
  z: number;
  kind: 'autumn' | 'pine' | 'willow';
  scale: number;
  tintHex: number;
  colliderRadius: number;
  snowLoad?: number;
}

export interface StreetLampSpawn {
  x: number;
  z: number;
  yaw: number;
}

export type DioramaPropKind = 'prop_hydrant' | 'prop_bollard' | 'prop_paybox' | 'prop_sign' | 'prop_trashbin';

export interface DioramaPropSpawn {
  kind: DioramaPropKind;
  x: number;
  z: number;
  yaw: number;
  radius: number;
}

export type SurfaceKind =
  | 'asphalt_dry'
  | 'asphalt_wet'
  | 'puddle'
  | 'black_ice'
  | 'sidewalk'
  | 'snow_verge'
  | 'golf_fairway'
  | 'sand_bunker'
  | 'forest_dirt'
  | 'swamp_mud';

export interface SurfaceSample {
  kind: SurfaceKind;
  puddleDepth: number;
  onSidewalk: boolean;
}

/**
 * Точна стартова композиція 1:1 з референсним кадром:
 * Кремовий седан '94 стоїть під характерним діагональним кутом (~42°) на мокрій прочищеній смузі якраз навпроти носа сірого фургона FERTALE!
 */
export const SPAWN_POSE = {
  x: -1.45,
  z: 1.85,
  yaw: -2.06,
};

export interface CityDistrictLayout {
  halfExtent: number;
  cellPitch: number;
  roadWidth: number;
  sidewalkWidth: number;
  buildings: OrientedBuilding[];
  parkedCars: ParkedVoxelCar[];
  roads: RoadSplineSpec[];
  puddles: PuddlePatch[];
  golfBunkers: GolfBunkerPatch[];
  golfGreens: GolfGreenPatch[];
  swampPools: SwampMudPatch[];
  ponds: PondPatch[];
  ramps: RampZone[];
  fenceSpawns: FenceSegmentSpawn[];
  trees: TreeSpawn[];
  lamps: StreetLampSpawn[];
  dioramaProps: DioramaPropSpawn[];
  gridRes: number;
  surfaceGrid: Uint8Array;
  puddleGrid: Uint8Array;
}

export function sampleSplinePoints(
  spec: RoadSplineSpec,
  samplesPerMeter = 0.55
): { x: number; z: number; tx: number; tz: number }[] {
  const vecs = spec.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecs, spec.closed, 'catmullrom', 0.25);
  const totalLen = curve.getLength();
  const count = Math.max(24, Math.ceil(totalLen * samplesPerMeter));
  const out: { x: number; z: number; tx: number; tz: number }[] = [];

  for (let i = 0; i <= count; i++) {
    if (spec.closed && i === count) break;
    const u = i / count;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const len = Math.hypot(t.x, t.z) || 1;
    out.push({ x: p.x, z: p.z, tx: t.x / len, tz: t.z / len });
  }
  return out;
}

export function createTestDistrictLayout(): CityDistrictLayout {
  const halfExtent = 95;

  // Затишний міський зимовий квартал-діорама (~260 м по колу):
  // 1) Західна вулиця (X = 0, Z = 36 .. -36): ЕТАЛОННА ВУЛИЦЯ З ФОТО (прочищений мокрий асфальт + засніжені тротуари й каша!)
  // 2) Північний провулок (Z = -44, X = 8 .. 54): НЕРОЗЧИЩЕНИЙ ГЛИБОКИЙ СНІГ (машина прорізає глибокі борозни у свіжому заметі!)
  // 3) Східний складський двір (X = 62, Z = -36 .. 36): РОЗТАЛЕ БОЛОТО Й СЛЬОТА ДЕПО (фізика в'язкої багнюки у цьому ж графічному стилі!)
  // 4) Південний бульвар (Z = 44, X = 54 .. 8): Швидкісна зимова пряма для заносу назад на головну вулицю!
  const loopPoints: [number, number][] = [
    [0, 32],
    [0, 12],
    [0, -12],
    [0, -34],
    [10, -45],
    [31, -46],
    [52, -45],
    [62, -34],
    [62, -10],
    [62, 14],
    [62, 34],
    [52, 45],
    [31, 46],
    [10, 45],
  ];

  const roads: RoadSplineSpec[] = [
    {
      id: 'diorama_winter_block',
      closed: true,
      width: 7.2,
      kind: 'asphalt',
      points: loopPoints,
    },
  ];

  // Архітектурні будівлі навколо стартової вулиці (1:1 композиція кадру!) та внутрішнього двору кварталу
  const buildings: OrientedBuilding[] = [
    // Лівий передній цегляний будинок із засніженим піддашком та теплим помаранчевим світлом у вітрині!
    {
      cx: -10.8,
      cz: 4.8,
      halfW: 4.6,
      halfD: 5.8,
      sidewalkPad: 0,
      height: 9.5,
      yaw: 0,
      roofTint: 0xb8d6c6,
      wallTint: 0x362423,
      trimTint: 0x241819,
      archetype: 'ramen',
      glbKind: 'bld_brick_corner',
    },
    // Лівий середній та верхній ступінчасті бетонні склади з парапетами й вентиляцією на даху (верхній лівий кут фото!)
    {
      cx: -10.7,
      cz: -8.6,
      halfW: 4.4,
      halfD: 7.0,
      sidewalkPad: 0,
      height: 5.8,
      yaw: 0,
      roofTint: 0xb8d6c6,
      wallTint: 0x7e9e94,
      trimTint: 0x5c7872,
      archetype: 'workshop',
      glbKind: 'bld_warehouse',
    },
    {
      cx: -10.7,
      cz: -23.5,
      halfW: 4.4,
      halfD: 7.0,
      sidewalkPad: 0,
      height: 5.8,
      yaw: 0,
      roofTint: 0xb8d6c6,
      wallTint: 0x7e9e94,
      trimTint: 0x5c7872,
      archetype: 'workshop',
      glbKind: 'bld_warehouse',
    },
    // Праві будівлі з широкими піддашками, відсунуті на cx = 14.4 м, щоб правий тротуар із ліхтарем, драбинкою та червоним знаком був повністю відкритий як на фото!
    {
      cx: 14.4,
      cz: -5.8,
      halfW: 4.6,
      halfD: 7.5,
      sidewalkPad: 0,
      height: 8.2,
      yaw: 0,
      roofTint: 0xb8d6c6,
      wallTint: 0x627768,
      trimTint: 0x241819,
      archetype: 'shop',
      glbKind: 'bld_right_shop',
    },
    {
      cx: 14.4,
      cz: 10.8,
      halfW: 4.6,
      halfD: 7.5,
      sidewalkPad: 0,
      height: 8.2,
      yaw: 0,
      roofTint: 0xb8d6c6,
      wallTint: 0x627768,
      trimTint: 0x241819,
      archetype: 'shop',
      glbKind: 'bld_right_shop',
    },
    // Внутрішні та зовнішні корпуси вздовж північної снігової та східної складської вулиць
    {
      cx: 31.0,
      cz: -18.0,
      halfW: 8.5,
      halfD: 6.5,
      sidewalkPad: 0,
      height: 5.8,
      yaw: Math.PI * 0.5,
      roofTint: 0xb8d6c6,
      wallTint: 0x7e9e94,
      trimTint: 0x5c7872,
      archetype: 'workshop',
      glbKind: 'bld_warehouse',
    },
    {
      cx: 31.0,
      cz: 18.0,
      halfW: 6.5,
      halfD: 5.5,
      sidewalkPad: 0,
      height: 9.5,
      yaw: -Math.PI * 0.5,
      roofTint: 0xb8d6c6,
      wallTint: 0x362423,
      trimTint: 0x241819,
      archetype: 'ramen',
      glbKind: 'bld_brick_corner',
    },
    {
      cx: 31.0,
      cz: -59.5,
      halfW: 7.0,
      halfD: 4.5,
      sidewalkPad: 0,
      height: 5.8,
      yaw: -Math.PI * 0.5,
      roofTint: 0xb8d6c6,
      wallTint: 0x7e9e94,
      trimTint: 0x5c7872,
      archetype: 'workshop',
      glbKind: 'bld_warehouse',
    },
    {
      cx: 76.5,
      cz: 0.0,
      halfW: 4.6,
      halfD: 7.5,
      sidewalkPad: 0,
      height: 8.2,
      yaw: 0,
      roofTint: 0xb8d6c6,
      wallTint: 0x627768,
      trimTint: 0x241819,
      archetype: 'shop',
      glbKind: 'bld_right_shop',
    },
  ];

  // Припарковані фургони доставки FERTALE (перший стоїть задньою віссю на засніженому в'їзді правого тротуару 1:1 як на фото — залишаючи вільний проїзд по смузі!)
  const parkedCars: ParkedVoxelCar[] = [
    {
      x: 3.05,
      z: -1.45,
      yaw: 1.95,
      bodyColor: 0x7a9989,
      lightsOn: false,
      halfW: 1.04,
      halfL: 2.64,
    },
    {
      x: 42.0,
      z: -48.5,
      yaw: 1.62,
      bodyColor: 0x7a9989,
      lightsOn: false,
      halfW: 1.06,
      halfL: 2.68,
    },
    {
      x: 66.2,
      z: 18.0,
      yaw: 0.12,
      bodyColor: 0x7a9989,
      lightsOn: false,
      halfW: 1.06,
      halfL: 2.68,
    },
  ];

  // Вигнуті вуличні ліхтарі (консоль у glTF дивиться в +Z, тому yaw = +PI/2 світить вправо +X, а -PI/2 — вліво -X!)
  const lamps: StreetLampSpawn[] = [
    { x: -4.25, z: -5.40, yaw: Math.PI * 0.5 },  // Лівий верхній ліхтар із тінню вліво-вниз!
    { x: 6.15, z: -4.20, yaw: -Math.PI * 0.5 },  // Правий ліхтар із драбинкою на відкритому тротуарі!
    { x: -4.25, z: 16.0, yaw: Math.PI * 0.5 },
    { x: 6.15, z: 18.5, yaw: -Math.PI * 0.5 },
    { x: 20.0, z: -50.8, yaw: 0 },
    { x: 46.0, z: -50.8, yaw: 0 },
    { x: 67.5, z: -12.0, yaw: -Math.PI * 0.5 },
    { x: 67.5, z: 14.0, yaw: -Math.PI * 0.5 },
    { x: 28.0, z: 50.8, yaw: Math.PI },
  ];

  // Фізичні збивані вуличні предмети (1:1 пожежний гідрант, стовпчик, паркомат, знак заборони повороту та бак для сміття з фото!)
  const dioramaProps: DioramaPropSpawn[] = [
    { kind: 'prop_hydrant', x: 4.15, z: 4.05, yaw: 0.20, radius: 0.36 },
    { kind: 'prop_bollard', x: 5.15, z: 6.20, yaw: 0.0, radius: 0.32 },
    { kind: 'prop_paybox', x: 2.25, z: 8.45, yaw: -0.22, radius: 0.38 },
    { kind: 'prop_sign', x: 5.65, z: 0.65, yaw: -0.18, radius: 0.34 },
    { kind: 'prop_hydrant', x: -4.15, z: 4.45, yaw: -0.35, radius: 0.36 },
    { kind: 'prop_trashbin', x: -4.85, z: -9.85, yaw: 0.4, radius: 0.38 },
    // Додаткові інтерактивні гідранти й знаки вздовж усього кварталу
    { kind: 'prop_hydrant', x: 14.5, z: -49.5, yaw: 1.57, radius: 0.36 },
    { kind: 'prop_sign', x: 54.0, z: -49.5, yaw: 0.0, radius: 0.34 },
    { kind: 'prop_bollard', x: 57.5, z: -6.0, yaw: 0.0, radius: 0.32 },
    { kind: 'prop_hydrant', x: 57.5, z: 12.0, yaw: -1.57, radius: 0.36 },
    { kind: 'prop_paybox', x: 38.0, z: 49.5, yaw: 0.0, radius: 0.38 },
    { kind: 'prop_sign', x: 16.0, z: 49.5, yaw: 0.0, radius: 0.34 },
  ];

  const gridRes = 64;
  return {
    halfExtent,
    cellPitch: (halfExtent * 2) / gridRes,
    roadWidth: 7.2,
    sidewalkWidth: 4.5,
    buildings,
    parkedCars,
    roads,
    puddles: [],
    golfBunkers: [],
    golfGreens: [],
    swampPools: [],
    ponds: [],
    ramps: [],
    fenceSpawns: [],
    trees: [],
    lamps,
    dioramaProps,
    gridRes,
    surfaceGrid: new Uint8Array(gridRes * gridRes),
    puddleGrid: new Uint8Array(gridRes * gridRes),
  };
}

export function sampleWorldSurface(
  _wx: number,
  _wz: number,
  _layout: CityDistrictLayout,
  weather: WeatherPreset
): SurfaceSample {
  return {
    kind: weather.isIceMode ? 'snow_verge' : 'asphalt_wet',
    puddleDepth: 0,
    onSidewalk: false,
  };
}
