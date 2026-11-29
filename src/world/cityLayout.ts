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

// Старт на засніженій лісовій просіці — дивиться прямо вздовж звивистої лісової колії (1:1 фото референсу!)
export const SPAWN_POSE = {
  x: 4.0,
  z: 28.0,
  yaw: 0.29,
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
  gridRes: number;
  surfaceGrid: Uint8Array;
  puddleGrid: Uint8Array;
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

/**
 * ЕТАП 1 (ПОСТУПОВА РОЗРОБКА):
 * Концентрований нічний лісовий і гірський маршрут 156x156 м із густим засніженим хвойним лісом:
 * 1) Засніжений лісовий шлях (як на референсному фото) ->
 * 2) Розтала лісова багнюка та торф'яне болото ->
 * 3) Чисте швидкісне гірське асфальтове шосе!
 */
export function createTestDistrictLayout(): CityDistrictLayout {
  const halfExtent = 78;
  const rng = new SeededRNG(77421);

  const mainLoopPoints: [number, number][] = [
    [8, 48],
    [4, 28],
    [-2, 8],
    [3, -14],
    [-4, -36],
    [-22, -52],
    [-44, -42],
    [-54, -18],
    [-48, 12],
    [-36, 38],
    [-14, 54],
  ];

  const roads: RoadSplineSpec[] = [
    {
      id: 'stage1_forest_loop',
      closed: true,
      width: 7.6,
      kind: 'asphalt',
      points: mainLoopPoints,
    },
  ];

  const sampledLoop = sampleSplinePoints(roads[0], 1.2);
  const trees: TreeSpawn[] = [];

  // 1. ЩІЛЬНІ СТІНИ ВИСОКИХ ЗАСНІЖЕНИХ ЯЛИН УЗДОВЖ САМОЇ КРОМКИ ЛІСОВОЇ ДОРОГИ (1:1 коридор із фото референсу!)
  for (let i = 0; i < sampledLoop.length; i += 2) {
    const p = sampledLoop[i];
    const u = i / sampledLoop.length;
    const nx = -p.tz;
    const nz = p.tx;

    // На асфальтовому шосе коридор трохи ширший (7.5 м), а на засніженій лісовій стежці гілки нависають близько (5.1 м)!
    const isHighway = u > 0.68;
    const isBog = u > 0.36 && u <= 0.68;
    const minClear = isHighway ? 7.2 : isBog ? 6.2 : 5.0;

    for (const side of [-1, 1]) {
      // Перший ряд ялин біля самої дороги
      const off1 = minClear + rng.range(0.2, 2.2);
      const tx1 = p.x + nx * side * off1 + rng.range(-0.6, 0.6);
      const tz1 = p.z + nz * side * off1 + rng.range(-0.6, 0.6);

      if (!isTooCloseToRoad(tx1, tz1, sampledLoop, minClear - 0.35)) {
        trees.push({
          x: tx1,
          z: tz1,
          kind: 'pine',
          scale: rng.range(0.92, 1.48),
          tintHex: 0x162638,
          colliderRadius: 0.55,
          snowLoad: isBog ? rng.range(0.18, 0.48) : rng.range(0.68, 1.0),
        });
      }

      // Другий щільний ешелон лісу позаду першого ряду (глибока північна хаща без пустот!)
      const off2 = minClear + rng.range(3.2, 7.5);
      const tx2 = p.x + nx * side * off2 + rng.range(-1.2, 1.2);
      const tz2 = p.z + nz * side * off2 + rng.range(-1.2, 1.2);
      if (!isTooCloseToRoad(tx2, tz2, sampledLoop, minClear + 1.2)) {
        trees.push({
          x: tx2,
          z: tz2,
          kind: 'pine',
          scale: rng.range(1.05, 1.68),
          tintHex: 0x111f30,
          colliderRadius: 0.62,
          snowLoad: isBog ? rng.range(0.25, 0.55) : rng.range(0.72, 1.0),
        });
      }
    }
  }

  // 2. ЗАПОВНЕННЯ ДАЛЬНЬОГО ЛІСОВОГО МАСИВУ НАВКОЛО МАРШРУТУ (щоб у кожному кутку кадру стояв густий темний бір!)
  let attempts = 0;
  while (trees.length < 980 && attempts < 5500) {
    attempts++;
    const tx = rng.range(-halfExtent + 3, halfExtent - 3);
    const tz = rng.range(-halfExtent + 3, halfExtent - 3);

    if (isTooCloseToRoad(tx, tz, sampledLoop, 6.8)) continue;

    let tooCloseTree = false;
    for (let k = Math.max(0, trees.length - 120); k < trees.length; k++) {
      const ex = trees[k];
      if ((tx - ex.x) * (tx - ex.x) + (tz - ex.z) * (tz - ex.z) < 5.2) {
        tooCloseTree = true;
        break;
      }
    }
    if (tooCloseTree) continue;

    const inBogWest = tx < -16 && tz < -8;
    trees.push({
      x: tx,
      z: tz,
      kind: 'pine',
      scale: rng.range(0.88, 1.72),
      tintHex: 0x101d2e,
      colliderRadius: 0.58,
      snowLoad: inBogWest ? rng.range(0.25, 0.60) : rng.range(0.65, 1.0),
    });
  }

  const gridRes = 64;
  return {
    halfExtent,
    cellPitch: (halfExtent * 2) / gridRes,
    roadWidth: 7.6,
    sidewalkWidth: 0,
    buildings: [],
    parkedCars: [],
    roads,
    puddles: [],
    golfBunkers: [],
    golfGreens: [],
    swampPools: [],
    ponds: [],
    ramps: [],
    fenceSpawns: [],
    trees,
    lamps: [],
    gridRes,
    surfaceGrid: new Uint8Array(gridRes * gridRes),
    puddleGrid: new Uint8Array(gridRes * gridRes),
  };
}

function isTooCloseToRoad(
  wx: number,
  wz: number,
  pts: { x: number; z: number }[],
  minDist: number
): boolean {
  const minSq = minDist * minDist;
  for (let i = 0; i < pts.length; i++) {
    const dx = wx - pts[i].x;
    const dz = wz - pts[i].z;
    if (dx * dx + dz * dz < minSq) return true;
  }
  return false;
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
