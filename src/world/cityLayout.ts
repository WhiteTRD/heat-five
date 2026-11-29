import * as THREE from 'three';
import { SeededRNG } from '../core/rng';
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
  yaw: number; // напрямок розгону: fwd = (-sin(yaw), -cos(yaw))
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
}

export interface StreetLampSpawn {
  x: number;
  z: number;
  yaw: number;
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

export const SPAWN_POSE = {
  x: -1.4,
  z: 4.8,
  yaw: -0.62,
};

// Коди клітинок швидкої 512x512 карти поверхонь (O(1) читання для всіх 4 коліс!)
const CELL_ROUGH_GRASS = 0;
const CELL_ASPHALT = 1;
const CELL_PUDDLE = 2;
const CELL_SIDEWALK = 3;
const CELL_GOLF_FAIRWAY = 4;
const CELL_SAND_BUNKER = 5;
const CELL_FOREST_DIRT = 6;
const CELL_SWAMP_MUD = 7;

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
  gridRes: number;
  surfaceGrid: Uint8Array;
  puddleGrid: Uint8Array;
}

interface SampledPolyline {
  spec: RoadSplineSpec;
  pts: { x: number; z: number; tx: number; tz: number }[];
}

export function sampleSplinePoints(
  spec: RoadSplineSpec,
  samplesPerMeter = 0.55
): { x: number; z: number; tx: number; tz: number }[] {
  const vecs = spec.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecs, spec.closed, 'catmullrom', 0.45);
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

function minDistSqToPolylines(
  wx: number,
  wz: number,
  polylines: SampledPolyline[],
  includeSideLanes = true
): { dist: number; roadKind: RoadSplineSpec['kind']; halfW: number } {
  let bestDist = 1e9;
  let bestKind: RoadSplineSpec['kind'] = 'asphalt';
  let bestHalfW = 6.5;

  for (const pl of polylines) {
    if (!includeSideLanes && pl.spec.kind !== 'asphalt') continue;
    const halfW = pl.spec.width * 0.5;
    const pts = pl.pts;
    for (let i = 0; i < pts.length; i++) {
      const dx = wx - pts[i].x;
      const dz = wz - pts[i].z;
      const d = Math.hypot(dx, dz) - halfW;
      if (d < bestDist) {
        bestDist = d;
        bestKind = pl.spec.kind;
        bestHalfW = halfW;
      }
    }
  }
  return { dist: bestDist, roadKind: bestKind, halfW: bestHalfW };
}

function pointInKidney(wx: number, wz: number, cx: number, cz: number, rx: number, rz: number, yaw: number): boolean {
  const dx = wx - cx;
  const dz = wz - cz;
  const c = Math.cos(-yaw);
  const s = Math.sin(-yaw);
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  // Легкий вигин «квасолини» як у справжніх гольф-бункерах на ілюстрації №1!
  const bendZ = lz - 0.24 * rz * (1.0 - (lx * lx) / Math.max(0.5, rx * rx));
  const norm = (lx * lx) / (rx * rx) + (bendZ * bendZ) / (rz * rz);
  return norm <= 1.0;
}

function pointInEllipse(wx: number, wz: number, cx: number, cz: number, rx: number, rz: number, yaw: number): boolean {
  const dx = wx - cx;
  const dz = wz - cz;
  const c = Math.cos(-yaw);
  const s = Math.sin(-yaw);
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  return (lx * lx) / (rx * rx) + (lz * lz) / (rz * rz) <= 1.0;
}

export function createTestDistrictLayout(): CityDistrictLayout {
  const halfExtent = 250;
  const roadWidth = 13.8;
  const sidewalkWidth = 2.8;
  const rng = new SeededRNG(42086);

  // 1. ВІДКРИТА МЕРЕЖА ПЛАВНИХ КРИВИХ ДОРІГ РЕГІОНУ
  // Включає стартовий S-вигин з тюнінг-майстернею, раменною і білим парканом гольф-клубу (1:1 референс №1!)
  const roads: RoadSplineSpec[] = [
    {
      id: 'main_region_loop',
      closed: true,
      width: 13.8,
      kind: 'asphalt',
      points: [
        [-14, 28],
        [-7.5, 12],
        [2.2, -1.2], // Стартовий S-вигин біля Майстерні й Гольф-лунки №1
        [11.5, -14.8],
        [3.8, -29.5],
        [-19, -46],
        [-58, -56], // Старе місто
        [-106, -72],
        [-156, -110], // Західний порт і квартали
        [-142, -166],
        [-78, -184], // Вхід у лісовий серпантин Touge
        [-20, -158],
        [36, -194],
        [94, -152],
        [156, -174],
        [186, -116], // Спуск із лісу до Гольф-клубу
        [174, -46],
        [182, 28],
        [144, 96], // Перехід до південних боліт
        [82, 146],
        [12, 172],
        [-66, 164],
        [-136, 126],
        [-162, 56],
        [-120, 16],
        [-60, 34],
      ],
    },
    {
      id: 'town_market_cross',
      closed: false,
      width: 11.8,
      kind: 'asphalt',
      points: [
        [-58, -56],
        [-84, -28],
        [-102, -4],
        [-120, 16],
      ],
    },
    {
      id: 'town_harbor_cross',
      closed: false,
      width: 11.4,
      kind: 'asphalt',
      points: [
        [-106, -72],
        [-136, -38],
        [-152, 8],
        [-162, 56],
      ],
    },
    {
      id: 'touge_forest_shortcut',
      closed: false,
      width: 9.2,
      kind: 'forest_dirt',
      points: [
        [-19, -46],
        [18, -74],
        [52, -104],
        [76, -128],
        [94, -152],
      ],
    },
    {
      id: 'golf_club_lane',
      closed: false,
      width: 8.6,
      kind: 'stone_lane',
      points: [
        [3.8, -29.5],
        [48, -38],
        [92, -26],
        [92, 22], // Дерев'яний міст-трамплін через ставок гольф-клубу!
        [112, 64],
        [144, 96],
      ],
    },
    {
      id: 'swamp_mud_shortcut',
      closed: false,
      width: 10.5,
      kind: 'swamp_trail',
      points: [
        [-60, 34],
        [-34, 78],
        [4, 108],
        [44, 122],
        [82, 146],
      ],
    },
  ];

  const polylines: SampledPolyline[] = roads.map((spec) => ({
    spec,
    pts: sampleSplinePoints(spec, 0.55),
  }));

  // 2. БУДИНКИ З ДВОСХИЛИМИ ДАХАМИ:
  // Перші 3 — точна композиція зі стартового кадру №1 (Тюнінг-майстерня + Раменна + кутовий дім зліва внизу!)
  const buildings: OrientedBuilding[] = [
    {
      cx: -16.8,
      cz: 2.2,
      halfW: 5.5,
      halfD: 4.5,
      sidewalkPad: 2.9,
      height: 4.4,
      yaw: 0.58,
      roofTint: 0x3b4861,
      wallTint: 0xdfd3c0,
      trimTint: 0x5c6a84,
      archetype: 'workshop',
    },
    {
      cx: -8.2,
      cz: -10.4,
      halfW: 5.6,
      halfD: 4.4,
      sidewalkPad: 2.9,
      height: 5.8,
      yaw: 0.58,
      roofTint: 0x37445c,
      wallTint: 0x996d47,
      trimTint: 0xccb698,
      archetype: 'ramen',
    },
    {
      cx: -23.8,
      cz: 16.8,
      halfW: 5.0,
      halfD: 4.3,
      sidewalkPad: 2.5,
      height: 4.9,
      yaw: 0.45,
      roofTint: 0x414f69,
      wallTint: 0xd6cab6,
      trimTint: 0x675342,
      archetype: 'townhouse',
    },
    // Затишний заміський Клубний Дім на пагорбі Гольф-поля
    {
      cx: 118,
      cz: -36,
      halfW: 9.2,
      halfD: 6.2,
      sidewalkPad: 3.2,
      height: 5.6,
      yaw: -0.25,
      roofTint: 0x384861,
      wallTint: 0xe6dccb,
      trimTint: 0x6f8260,
      archetype: 'clubhouse',
    },
    // Дерев'яна хатинка човняра посеред південних боліт
    {
      cx: -24,
      cz: 142,
      halfW: 4.6,
      halfD: 3.8,
      sidewalkPad: 1.6,
      height: 4.0,
      yaw: 0.22,
      roofTint: 0x475248,
      wallTint: 0x7c5e42,
      trimTint: 0x4d3a2a,
      archetype: 'shack',
    },
  ];

  // Розставляємо живі квартали Старого Міста вздовж міських вулиць (без налізання на жодну дорогу!)
  const townRoofs = [0x3b4861, 0x354259, 0x44516b, 0x4f4350, 0x384d59];
  const townWalls = [0xdfd3c0, 0xd4c3aa, 0x9c704b, 0xc8d0dc, 0xe3d6be, 0x8d6343];
  const townTrims = [0x5c6a84, 0x6b5341, 0x4a576e, 0x7a5c43];

  const candidateAnchors: { x: number; z: number; yaw: number; arch: BuildingArchetype }[] = [];
  for (const pl of polylines) {
    const isTownZone = (x: number, z: number) => x < -22 && z > -165 && z < 65;
    for (let i = 3; i < pl.pts.length - 3; i += 14) {
      const p = pl.pts[i];
      if (!isTownZone(p.x, p.z)) continue;
      const roadYaw = Math.atan2(p.tx, p.tz);
      const nx = p.tz;
      const nz = -p.tx;
      for (const side of [-1, 1]) {
        const offset = pl.spec.width * 0.5 + 8.6;
        const bx = p.x + nx * side * offset;
        const bz = p.z + nz * side * offset;
        const faceYaw = side > 0 ? roadYaw - Math.PI * 0.5 : roadYaw + Math.PI * 0.5;
        const archRoll = rng.next();
        const arch: BuildingArchetype =
          archRoll < 0.28 ? 'ramen' : archRoll < 0.62 ? 'shop' : 'townhouse';
        candidateAnchors.push({ x: bx, z: bz, yaw: faceYaw, arch });
      }
    }
  }

  for (const cand of candidateAnchors) {
    const halfW = rng.range(4.8, 6.4);
    const halfD = rng.range(4.2, 5.4);
    const bRadius = Math.hypot(halfW + 2.4, halfD + 2.4);

    // Перевіряємо відстань до всіх доріг
    const nearestRoad = minDistSqToPolylines(cand.x, cand.z, polylines, true);
    if (nearestRoad.dist < bRadius + 0.8) continue;

    // Перевіряємо відстань до вже поставлених будівель
    let overlaps = false;
    for (const eb of buildings) {
      const minSep = Math.hypot(eb.halfW, eb.halfD) + bRadius + 1.8;
      if (Math.hypot(cand.x - eb.cx, cand.z - eb.cz) < minSep) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    buildings.push({
      cx: cand.x,
      cz: cand.z,
      halfW,
      halfD,
      sidewalkPad: 2.5,
      height: rng.range(4.6, 6.6),
      yaw: cand.yaw,
      roofTint: townRoofs[rng.int(0, townRoofs.length - 1)],
      wallTint: townWalls[rng.int(0, townWalls.length - 1)],
      trimTint: townTrims[rng.int(0, townTrims.length - 1)],
      archetype: cand.arch,
    });
  }

  // 3. ГОЛЬФ-КЛУБ: ФІГУРНІ ПІЩАНІ БУНКЕРИ ТА ГРІНИ З ЧЕРВОНИМИ ПРАПОРЦЯМИ
  // Лунка №1 лежить прямо праворуч від стартового S-вигину за білим штакетником (1:1 референс №1!)
  const golfBunkers: GolfBunkerPatch[] = [
    { x: 11.6, z: 7.4, rx: 5.2, rz: 2.10, yaw: -0.64 }, // Головний бункер поруч із білим штакетником (1:1 кадр №1!)
    { x: 54, z: -12, rx: 8.5, rz: 3.6, yaw: 0.42 },
    { x: 78, z: 38, rx: 9.2, rz: 3.8, yaw: -0.35 },
    { x: 134, z: -10, rx: 10.0, rz: 4.1, yaw: 0.65 },
    { x: 146, z: 46, rx: 8.8, rz: 3.5, yaw: -0.52 },
    { x: 56, z: 64, rx: 7.8, rz: 3.3, yaw: 0.25 },
  ];

  const golfGreens: GolfGreenPatch[] = [
    { x: 17.2, z: 6.8, rx: 5.8, rz: 4.4, yaw: -0.25, flagX: 17.6, flagZ: 6.2 }, // Грін з червоним прапорцем прямо у стартовому кадрі!
    { x: 66, z: -18, rx: 9.5, rz: 7.0, yaw: 0.3, flagX: 68.5, flagZ: -19.2 },
    { x: 122, z: 16, rx: 10.5, rz: 7.8, yaw: -0.4, flagX: 125.0, flagZ: 14.5 },
    { x: 152, z: 26, rx: 9.0, rz: 6.8, yaw: 0.2, flagX: 154.2, flagZ: 27.0 },
    { x: 68, z: 54, rx: 8.8, rz: 6.5, yaw: -0.15, flagX: 70.0, flagZ: 52.8 },
  ];

  const ponds: PondPatch[] = [
    { x: 92, z: 22, rx: 16.5, rz: 10.5, yaw: 0.08 }, // Ставок Гольф-клубу під дерев'яним мостом-трампліном
  ];

  // 4. БОЛОТНІ ЗАПЛАВИ НА ПІВДНІ (де низькі авто в'язнуть, а Ралі +7 см і Baja 4x4 пролітають!)
  const swampPools: SwampMudPatch[] = [
    { x: -34, z: 78, rx: 18, rz: 12, yaw: 0.35 },
    { x: 6, z: 108, rx: 22, rz: 14, yaw: -0.22 },
    { x: 48, z: 124, rx: 20, rz: 13, yaw: 0.40 },
    { x: -86, z: 138, rx: 24, rz: 15, yaw: -0.3 },
    { x: 22, z: 152, rx: 19, rz: 11, yaw: 0.12 },
    { x: 96, z: 126, rx: 17, rz: 12, yaw: -0.45 },
  ];

  // 5. ФІГУРНІ ІНДИГО-КАЛЮЖІ НА АСФАЛЬТІ (перші 4 — точні плями зі стартового S-вигину кадру №1!)
  const puddles: PuddlePatch[] = [
    { x: -12.6, z: 16.5, rx: 3.1, rz: 2.1, yaw: 0.45, warmReflect: false },
    { x: -6.2, z: -1.8, rx: 2.8, rz: 1.5, yaw: 0.62, warmReflect: true }, // Із золотим відблиском вікна раменної!
    { x: 13.8, z: -7.5, rx: 3.4, rz: 1.9, yaw: -0.48, warmReflect: false },
    { x: 0.8, z: 22.5, rx: 2.5, rz: 1.5, yaw: 0.25, warmReflect: false },
    { x: 5.5, z: -23.5, rx: 2.6, rz: 1.6, yaw: -0.3, warmReflect: true },
  ];

  // Додаємо мальовничі калюжі вздовж основної траси та міста
  const mainPts = polylines[0].pts;
  for (let i = 28; i < mainPts.length - 12; i += 22) {
    const p = mainPts[i];
    const nx = p.tz;
    const nz = -p.tx;
    const sideOff = (rng.next() > 0.5 ? 1 : -1) * rng.range(2.2, 4.4);
    puddles.push({
      x: p.x + nx * sideOff,
      z: p.z + nz * sideOff,
      rx: rng.range(2.4, 3.8),
      rz: rng.range(1.4, 2.3),
      yaw: Math.atan2(p.tx, p.tz) + rng.range(-0.3, 0.3),
      warmReflect: p.x < -20 && p.z < 40,
    });
  }

  // 6. ШІСТЬ 3D-ТРАМПЛІНІВ ДЛЯ СТРИБКІВ ЧЕРЕЗ ВОДУ, БОЛОТА ТА ВУЛИЦІ!
  const ramps: RampZone[] = [
    {
      id: 'golf_pond_bridge_jump',
      x: 92,
      z: 16.5,
      yaw: Math.PI, // розгін на південь через ставок (або навпаки)
      width: 6.4,
      length: 10.5,
      height: 1.55,
    },
    {
      id: 'golf_fairway_hill_jump',
      x: 42,
      z: 14,
      yaw: -1.35, // стрибок із стартового гольф-поля вглиб Country Club!
      width: 5.8,
      length: 9.0,
      height: 1.35,
    },
    {
      id: 'town_plaza_shortcut_ramp',
      x: -74,
      z: -42,
      yaw: 0.78,
      width: 5.4,
      length: 8.8,
      height: 1.38,
    },
    {
      id: 'touge_ridge_jump',
      x: 52,
      z: -104,
      yaw: -0.78, // дерев'яний трамплін на лісовій зрізці Touge!
      width: 5.6,
      length: 9.4,
      height: 1.48,
    },
    {
      id: 'swamp_boardwalk_jump_1',
      x: 4,
      z: 108,
      yaw: -1.18, // стрибок над глибокою трясовиною!
      width: 6.0,
      length: 10.0,
      height: 1.52,
    },
    {
      id: 'swamp_causeway_jump_2',
      x: -26,
      z: 168,
      yaw: 1.48,
      width: 6.0,
      length: 9.6,
      height: 1.42,
    },
  ];

  // 7. БІЛИЙ ДЕРЕВ'ЯНИЙ ШТАКЕТНИК УЗДОВЖ ГОЛЬФ-КЛУБУ (пробивний фізичний паркан з кадру №1!)
  const fenceSpawns: FenceSegmentSpawn[] = [];
  const heroFenceCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(7.5, 0, 27.5),
    new THREE.Vector3(1.5, 0, 14.5),
    new THREE.Vector3(8.6, 0, 2.5),
    new THREE.Vector3(18.6, 0, -11.5),
    new THREE.Vector3(15.2, 0, -25.5),
    new THREE.Vector3(28.0, 0, -34.0),
  ]);
  const heroFenceLen = heroFenceCurve.getLength();
  const heroSegCount = Math.floor(heroFenceLen / 2.05);
  for (let i = 0; i <= heroSegCount; i++) {
    const u = i / heroSegCount;
    const p = heroFenceCurve.getPointAt(u);
    const t = heroFenceCurve.getTangentAt(u);
    fenceSpawns.push({
      x: p.x,
      z: p.z,
      yaw: Math.atan2(t.x, t.z),
      isGate: i === Math.floor(heroSegCount * 0.42),
    });
  }

  // Друга лінія білого паркану вздовж східного бульвару Country Club
  const eastFenceCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(166, 0, -82),
    new THREE.Vector3(164, 0, -44),
    new THREE.Vector3(171, 0, 18),
    new THREE.Vector3(152, 0, 68),
  ]);
  const eastFenceLen = eastFenceCurve.getLength();
  const eastSegCount = Math.floor(eastFenceLen / 2.4);
  for (let i = 0; i <= eastSegCount; i++) {
    // Залишаємо 2 широкі проїзди у паркан
    if ((i > 14 && i < 19) || (i > 40 && i < 45)) continue;
    const u = i / eastSegCount;
    const p = eastFenceCurve.getPointAt(u);
    const t = eastFenceCurve.getTangentAt(u);
    fenceSpawns.push({
      x: p.x,
      z: p.z,
      yaw: Math.atan2(t.x, t.z),
    });
  }

  // 8. АВТОРСЬКІ ОСІННІ ДЕРЕВА ТА СОСНИ НА СТАРТОВОМУ S-ВИГИНІ + ЛІС TOUGE, ГОЛЬФ І БОЛОТО
  const autumnPalette = [0xd97c2a, 0xc9641e, 0xe3943b, 0xb8531c];
  const pinePalette = [0x2b4234, 0x23382b, 0x324d3c];
  const willowPalette = [0x4c6648, 0x58704c, 0x3f5740];

  const trees: TreeSpawn[] = [
    // Точні дерева праворуч угорі та внизу зі стартового кадру №1!
    { x: 23.5, z: -8.2, kind: 'autumn', scale: 1.32, tintHex: 0xd97c2a, colliderRadius: 0.75 },
    { x: 27.4, z: -4.2, kind: 'autumn', scale: 0.92, tintHex: 0xe3943b, colliderRadius: 0.55 },
    { x: 20.8, z: -13.2, kind: 'autumn', scale: 0.85, tintHex: 0xc9641e, colliderRadius: 0.55 },
    { x: 30.2, z: -12.8, kind: 'pine', scale: 1.42, tintHex: 0x263b2f, colliderRadius: 0.85 },
    { x: 33.8, z: -7.2, kind: 'pine', scale: 1.28, tintHex: 0x2e4638, colliderRadius: 0.80 },
    { x: 26.8, z: -18.5, kind: 'pine', scale: 1.18, tintHex: 0x23382b, colliderRadius: 0.75 },
    { x: 25.2, z: 14.2, kind: 'pine', scale: 1.38, tintHex: 0x263b2f, colliderRadius: 0.85 },
    { x: 29.4, z: 10.6, kind: 'pine', scale: 1.25, tintHex: 0x2e4638, colliderRadius: 0.80 },
    { x: -1.5, z: -18.2, kind: 'autumn', scale: 0.88, tintHex: 0xd97c2a, colliderRadius: 0.55 },
  ];

  for (let t = 0; t < 340; t++) {
    const tx = rng.range(-halfExtent + 14, halfExtent - 14);
    const tz = rng.range(-halfExtent + 14, halfExtent - 14);

    // Не ставимо випадкові дерева на стартовий кадр (він вже вибудуваний вручну!)
    if (tx > -30 && tx < 42 && tz > -26 && tz < 28) continue;

    const roadCheck = minDistSqToPolylines(tx, tz, polylines, true);
    if (roadCheck.dist < 4.2) continue;

    // Не ставимо дерева всередину будівель, бункерів, грінів або ставка
    let blocked = false;
    for (const b of buildings) {
      if (Math.hypot(tx - b.cx, tz - b.cz) < Math.hypot(b.halfW, b.halfD) + 3.5) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const gg of golfGreens) {
      if (pointInEllipse(tx, tz, gg.x, gg.z, gg.rx + 4, gg.rz + 4, gg.yaw)) {
        blocked = true;
        break;
      }
    }
    for (const gb of golfBunkers) {
      if (pointInEllipse(tx, tz, gb.x, gb.z, gb.rx + 3.5, gb.rz + 3.5, gb.yaw)) {
        blocked = true;
        break;
      }
    }
    for (const pd of ponds) {
      if (pointInEllipse(tx, tz, pd.x, pd.z, pd.rx + 3.5, pd.rz + 3.5, pd.yaw)) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    // У гольф-зоні залишаємо широкі чисті фервеї (дерева лише рідкими мальовничими острівцями!)
    const inGolf = tx > 12 && tx < 168 && tz > -42 && tz < 90;
    if (inGolf && rng.next() < 0.80) continue;

    // У лісі Touge (північ та північний схід) — густий сосново-осінній бір!
    const inSwamp = tz > 78;
    let kind: TreeSpawn['kind'] = 'pine';
    let tintHex = pinePalette[rng.int(0, pinePalette.length - 1)];

    if (inSwamp) {
      kind = rng.next() < 0.68 ? 'willow' : 'pine';
      tintHex =
        kind === 'willow'
          ? willowPalette[rng.int(0, willowPalette.length - 1)]
          : pinePalette[rng.int(0, pinePalette.length - 1)];
    } else if (tx < -25 && tz < 55 && tz > -130) {
      // Міські вулиці — теплі осінні клени!
      if (rng.next() < 0.55) continue;
      kind = 'autumn';
      tintHex = autumnPalette[rng.int(0, autumnPalette.length - 1)];
    } else {
      kind = rng.next() < 0.38 ? 'autumn' : 'pine';
      tintHex =
        kind === 'autumn'
          ? autumnPalette[rng.int(0, autumnPalette.length - 1)]
          : pinePalette[rng.int(0, pinePalette.length - 1)];
    }

    trees.push({
      x: tx,
      z: tz,
      kind,
      scale: rng.range(0.88, 1.48),
      tintHex,
      colliderRadius: 0.72,
    });
  }

  // 8.5. АВТОРСЬКА ГРУПА ОСІННІХ КЛЕНІВ І ТЕМНИХ ЯЛИН ПРАВОРУЧ ВІД S-ВИГИНУ ТА ГОЛЬФ-ЛУНКИ №1 (1:1 композиція кадру №1!)
  trees.push(
    { x: 18.6, z: -4.2, kind: 'autumn', scale: 1.38, tintHex: 0xdf7b26, colliderRadius: 0.72 },
    { x: 22.8, z: -8.6, kind: 'pine', scale: 1.48, tintHex: 0x243b2c, colliderRadius: 0.72 },
    { x: 24.4, z: -1.6, kind: 'pine', scale: 1.42, tintHex: 0x284030, colliderRadius: 0.72 },
    { x: 20.8, z: 13.6, kind: 'pine', scale: 1.40, tintHex: 0x223829, colliderRadius: 0.72 },
    { x: 24.2, z: 10.2, kind: 'pine', scale: 1.50, tintHex: 0x1e3325, colliderRadius: 0.72 },
    { x: -1.8, z: -18.8, kind: 'autumn', scale: 1.18, tintHex: 0xe3842b, colliderRadius: 0.72 }
  );

  // 9. ВИГНУТІ ВУЛИЧНІ ЛІХТАРІ З ТЕПЛИМ БУРШТИНОВИМ СВІТЛОМ (перші 2 — біля майстерні та раменної з кадру №1, без стовпів посеред переднього плану!)
  const lamps: StreetLampSpawn[] = [
    { x: -19.2, z: 8.8, yaw: 2.15 },
    { x: -12.6, z: -3.6, yaw: 2.15 },
  ];
  for (let i = 36; i < mainPts.length - 16; i += 26) {
    const p = mainPts[i];
    if (p.z < -130 && p.x > 10) continue;
    const nx = p.tz;
    const nz = -p.tx;
    const lx = p.x + nx * 8.2;
    const lz = p.z + nz * 8.2;
    lamps.push({ x: lx, z: lz, yaw: Math.atan2(-nx, -nz) });
  }

  // Припарковані стилізовані авто в міських кишенях (не на стартовому S-вигині, щоб дорога була простора!)
  const parkedCars: ParkedVoxelCar[] = [
    { x: -64, z: -49.5, yaw: 1.35, bodyColor: 0x455f8c, lightsOn: true, halfW: 0.92, halfL: 2.15 },
    { x: -112, z: -65.2, yaw: 1.25, bodyColor: 0xb85d28, lightsOn: true, halfW: 0.92, halfL: 2.15 },
    { x: 108, z: -29.5, yaw: -0.25, bodyColor: 0x365947, lightsOn: true, halfW: 0.92, halfL: 2.15 },
  ];

  // 10. ЗАПІКАЄМО 512x512 КАРТУ ПОВЕРХОНЬ ДЛЯ МИТТЄВОЇ ФІЗИКИ 4 КОЛІС ТА МІНІ-КАРТИ!
  const gridRes = 512;
  const surfaceGrid = new Uint8Array(gridRes * gridRes);
  const puddleGrid = new Uint8Array(gridRes * gridRes);
  const worldSpan = halfExtent * 2;

  // Спочатку заповнюємо великі біоми (Гольф-поле vs Болото vs Звичайне узбіччя)
  for (let gz = 0; gz < gridRes; gz++) {
    const wz = ((gz + 0.5) / gridRes - 0.5) * worldSpan;
    for (let gx = 0; gx < gridRes; gx++) {
      const wx = ((gx + 0.5) / gridRes - 0.5) * worldSpan;
      const idx = gz * gridRes + gx;

      if (wx > 4 && wx < 176 && wz > -48 && wz < 98) {
        surfaceGrid[idx] = CELL_GOLF_FAIRWAY;
      } else {
        surfaceGrid[idx] = CELL_ROUGH_GRASS;
      }
    }
  }

  // Болотні грязьові заплави
  for (const sp of swampPools) {
    stampPatchToGrid(surfaceGrid, puddleGrid, gridRes, halfExtent, sp.x, sp.z, sp.rx, sp.rz, sp.yaw, CELL_SWAMP_MUD, false, 180);
  }

  // Піщані гольф-бункери («квасолини»)
  for (const gb of golfBunkers) {
    stampPatchToGrid(surfaceGrid, puddleGrid, gridRes, halfExtent, gb.x, gb.z, gb.rx, gb.rz, gb.yaw, CELL_SAND_BUNKER, true, 0);
  }

  // Ставок гольф-клубу (мілководна перешкода біля країв — позначаємо як глибоку воду/болото якщо не на мосту)
  for (const pd of ponds) {
    stampPatchToGrid(surfaceGrid, puddleGrid, gridRes, halfExtent, pd.x, pd.z, pd.rx, pd.rz, pd.yaw, CELL_SWAMP_MUD, false, 220);
  }

  // Растеризуємо всі сплайнові дороги (асфальт, лісовий ґрунт, кам'яна алея, болотна дамба)
  for (const pl of polylines) {
    const halfW = pl.spec.width * 0.5;
    const cellCode =
      pl.spec.kind === 'forest_dirt'
        ? CELL_FOREST_DIRT
        : pl.spec.kind === 'swamp_trail'
          ? CELL_FOREST_DIRT
          : CELL_ASPHALT;

    for (const pt of pl.pts) {
      const minGx = Math.max(0, Math.floor(((pt.x - halfW - 1 + halfExtent) / worldSpan) * gridRes));
      const maxGx = Math.min(gridRes - 1, Math.ceil(((pt.x + halfW + 1 + halfExtent) / worldSpan) * gridRes));
      const minGz = Math.max(0, Math.floor(((pt.z - halfW - 1 + halfExtent) / worldSpan) * gridRes));
      const maxGz = Math.min(gridRes - 1, Math.ceil(((pt.z + halfW + 1 + halfExtent) / worldSpan) * gridRes));

      for (let gz = minGz; gz <= maxGz; gz++) {
        const wz = ((gz + 0.5) / gridRes - 0.5) * worldSpan;
        for (let gx = minGx; gx <= maxGx; gx++) {
          const wx = ((gx + 0.5) / gridRes - 0.5) * worldSpan;
          const d = Math.hypot(wx - pt.x, wz - pt.z);
          if (d <= halfW) {
            surfaceGrid[gz * gridRes + gx] = cellCode;
            puddleGrid[gz * gridRes + gx] = 0;
          }
        }
      }
    }
  }

  // Фігурні індиго-калюжі поверх асфальту
  for (const pu of puddles) {
    const pad = Math.max(pu.rx, pu.rz) + 1;
    const minGx = Math.max(0, Math.floor(((pu.x - pad + halfExtent) / worldSpan) * gridRes));
    const maxGx = Math.min(gridRes - 1, Math.ceil(((pu.x + pad + halfExtent) / worldSpan) * gridRes));
    const minGz = Math.max(0, Math.floor(((pu.z - pad + halfExtent) / worldSpan) * gridRes));
    const maxGz = Math.min(gridRes - 1, Math.ceil(((pu.z + pad + halfExtent) / worldSpan) * gridRes));

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = ((gz + 0.5) / gridRes - 0.5) * worldSpan;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = ((gx + 0.5) / gridRes - 0.5) * worldSpan;
        const idx = gz * gridRes + gx;
        if (surfaceGrid[idx] !== CELL_ASPHALT) continue;
        if (pointInKidney(wx, wz, pu.x, pu.z, pu.rx, pu.rz, pu.yaw)) {
          surfaceGrid[idx] = CELL_PUDDLE;
          puddleGrid[idx] = 215;
        }
      }
    }
  }

  // Тротуари навколо орієнтованих будівель
  for (const b of buildings) {
    const swW = b.halfW + b.sidewalkPad;
    const swD = b.halfD + b.sidewalkPad;
    const rad = Math.hypot(swW, swD) + 1;
    const minGx = Math.max(0, Math.floor(((b.cx - rad + halfExtent) / worldSpan) * gridRes));
    const maxGx = Math.min(gridRes - 1, Math.ceil(((b.cx + rad + halfExtent) / worldSpan) * gridRes));
    const minGz = Math.max(0, Math.floor(((b.cz - rad + halfExtent) / worldSpan) * gridRes));
    const maxGz = Math.min(gridRes - 1, Math.ceil(((b.cz + rad + halfExtent) / worldSpan) * gridRes));
    const c = Math.cos(-b.yaw);
    const s = Math.sin(-b.yaw);

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = ((gz + 0.5) / gridRes - 0.5) * worldSpan;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = ((gx + 0.5) / gridRes - 0.5) * worldSpan;
        const dx = wx - b.cx;
        const dz = wz - b.cz;
        const lx = dx * c + dz * s;
        const lz = -dx * s + dz * c;
        if (Math.abs(lx) <= swW && Math.abs(lz) <= swD) {
          const idx = gz * gridRes + gx;
          if (surfaceGrid[idx] !== CELL_ASPHALT && surfaceGrid[idx] !== CELL_PUDDLE) {
            surfaceGrid[idx] = CELL_SIDEWALK;
            puddleGrid[idx] = 0;
          }
        }
      }
    }
  }

  return {
    halfExtent,
    cellPitch: 40,
    roadWidth,
    sidewalkWidth,
    buildings,
    parkedCars,
    roads,
    puddles,
    golfBunkers,
    golfGreens,
    swampPools,
    ponds,
    ramps,
    fenceSpawns,
    trees,
    lamps,
    gridRes,
    surfaceGrid,
    puddleGrid,
  };
}

function stampPatchToGrid(
  surfaceGrid: Uint8Array,
  puddleGrid: Uint8Array,
  gridRes: number,
  halfExtent: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  yaw: number,
  cellCode: number,
  kidneyShape: boolean,
  puddleVal: number
): void {
  const worldSpan = halfExtent * 2;
  const pad = Math.max(rx, rz) + 1.5;
  const minGx = Math.max(0, Math.floor(((cx - pad + halfExtent) / worldSpan) * gridRes));
  const maxGx = Math.min(gridRes - 1, Math.ceil(((cx + pad + halfExtent) / worldSpan) * gridRes));
  const minGz = Math.max(0, Math.floor(((cz - pad + halfExtent) / worldSpan) * gridRes));
  const maxGz = Math.min(gridRes - 1, Math.ceil(((cz + pad + halfExtent) / worldSpan) * gridRes));

  for (let gz = minGz; gz <= maxGz; gz++) {
    const wz = ((gz + 0.5) / gridRes - 0.5) * worldSpan;
    for (let gx = minGx; gx <= maxGx; gx++) {
      const wx = ((gx + 0.5) / gridRes - 0.5) * worldSpan;
      const inside = kidneyShape
        ? pointInKidney(wx, wz, cx, cz, rx, rz, yaw)
        : pointInEllipse(wx, wz, cx, cz, rx, rz, yaw);
      if (inside) {
        const idx = gz * gridRes + gx;
        surfaceGrid[idx] = cellCode;
        puddleGrid[idx] = puddleVal;
      }
    }
  }
}

export function sampleWorldSurface(
  wx: number,
  wz: number,
  layout: CityDistrictLayout,
  weather: WeatherPreset
): SurfaceSample {
  const span = layout.halfExtent * 2;
  const gx = Math.max(0, Math.min(layout.gridRes - 1, Math.floor(((wx + layout.halfExtent) / span) * layout.gridRes)));
  const gz = Math.max(0, Math.min(layout.gridRes - 1, Math.floor(((wz + layout.halfExtent) / span) * layout.gridRes)));
  const idx = gz * layout.gridRes + gx;
  const code = layout.surfaceGrid[idx];
  const pDepth = layout.puddleGrid[idx] / 255;

  if (code === CELL_SIDEWALK) {
    return {
      kind: weather.isIceMode ? 'snow_verge' : 'sidewalk',
      puddleDepth: 0,
      onSidewalk: true,
    };
  }
  if (code === CELL_PUDDLE && weather.puddleCoverage > 0.05) {
    return {
      kind: weather.isIceMode ? 'black_ice' : 'puddle',
      puddleDepth: Math.max(0.55, pDepth),
      onSidewalk: false,
    };
  }
  if (code === CELL_SAND_BUNKER) {
    return { kind: 'sand_bunker', puddleDepth: 0, onSidewalk: false };
  }
  if (code === CELL_SWAMP_MUD) {
    return { kind: 'swamp_mud', puddleDepth: 0.7, onSidewalk: false };
  }
  if (code === CELL_FOREST_DIRT) {
    return { kind: 'forest_dirt', puddleDepth: 0, onSidewalk: false };
  }
  if (code === CELL_GOLF_FAIRWAY || code === CELL_ROUGH_GRASS) {
    return {
      kind: weather.isIceMode ? 'snow_verge' : 'golf_fairway',
      puddleDepth: 0,
      onSidewalk: false,
    };
  }

  return {
    kind: weather.wetness > 0.3 ? 'asphalt_wet' : 'asphalt_dry',
    puddleDepth: 0,
    onSidewalk: false,
  };
}
