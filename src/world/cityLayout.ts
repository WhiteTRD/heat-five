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

// Старт на плавній S-дузі засніженого лісу (попереду 75+ м відкритого коридору й м'якого лівого-правого вигину 1:1 як на фото!)
export const SPAWN_POSE = {
  x: 13.5,
  z: 70.0,
  yaw: 0.25,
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

export function createTestDistrictLayout(): CityDistrictLayout {
  const halfExtent = 150;
  const rng = new SeededRNG(77421);

  const mainLoopPoints: [number, number][] = [
    [22, 108],
    [14, 72],
    [3, 30],
    [10, -16],
    [-4, -64],
    [-42, -104],
    [-92, -92],
    [-114, -42],
    [-104, 22],
    [-78, 84],
    [-26, 116],
  ];

  const roads: RoadSplineSpec[] = [
    {
      id: 'stage1_forest_loop',
      closed: true,
      width: 9.2,
      kind: 'asphalt',
      points: mainLoopPoints,
    },
  ];

  const sampledLoop = sampleSplinePoints(roads[0], 0.85);
  const trees: TreeSpawn[] = [];

  // 1. ЩІЛЬНІ КОЛОНИ ЗАСНІЖЕНИХ СКАНДИНАВСЬКИХ ЯЛИН УЗДОВЖ БРОВОК (1:1 пропорції референсного фото!):
  // Вузькі конічні крони (радіус ~1.5 м) стоять густо одразу за сніговими буртами (від 4.7 м від осі снігової дороги),
  // не нависаючи над самою машиною в аеро-камері й не блокуючи огляд!
  for (let i = 0; i < sampledLoop.length; i += 1) {
    const p = sampledLoop[i];
    const u = i / sampledLoop.length;
    const nx = -p.tz;
    const nz = p.tx;

    const isHighway = u > 0.67;
    const isBog = u > 0.36 && u <= 0.67;
    const minTrunkClear = isHighway ? 7.6 : isBog ? 7.5 : 4.75;

    for (const side of [-1, 1]) {
      const off1 = minTrunkClear + rng.range(0.15, 2.35);
      const tx1 = p.x + nx * side * off1 + rng.range(-0.65, 0.65);
      const tz1 = p.z + nz * side * off1 + rng.range(-0.65, 0.65);

      if (!isTooCloseToRoad(tx1, tz1, sampledLoop, minTrunkClear - 0.15)) {
        const isBareTwig = rng.next() < 0.16;
        trees.push({
          x: tx1,
          z: tz1,
          kind: isBareTwig ? 'willow' : 'pine',
          scale: rng.range(0.86, 1.24),
          tintHex: 0x223347,
          colliderRadius: 0.36,
          snowLoad: isBog ? rng.range(0.45, 0.75) : rng.range(0.80, 1.0),
        });
      }

      const off2 = minTrunkClear + rng.range(2.8, 6.8);
      const tx2 = p.x + nx * side * off2 + rng.range(-1.2, 1.2);
      const tz2 = p.z + nz * side * off2 + rng.range(-1.2, 1.2);
      if (!isTooCloseToRoad(tx2, tz2, sampledLoop, minTrunkClear + 1.8)) {
        trees.push({
          x: tx2,
          z: tz2,
          kind: rng.next() < 0.14 ? 'willow' : 'pine',
          scale: rng.range(0.92, 1.38),
          tintHex: 0x1e2e40,
          colliderRadius: 0.38,
          snowLoad: isBog ? rng.range(0.45, 0.75) : rng.range(0.80, 1.0),
        });
      }
    }
  }

  // 2. БЕЗКРАЄ ГУСТЕ МОРЕ СКАНДИНАВСЬКОЇ ТАЙГИ ПО ВСІЙ ПЛОЩІ 300x300 М (~3850 дерев в 2 інстанс-викликах!)
  let attempts = 0;
  while (trees.length < 3850 && attempts < 18000) {
    attempts++;
    const tx = rng.range(-halfExtent + 3, halfExtent - 3);
    const tz = rng.range(-halfExtent + 3, halfExtent - 3);

    if (isTooCloseToRoad(tx, tz, sampledLoop, 7.8)) continue;

    let tooCloseTree = false;
    for (let k = Math.max(0, trees.length - 140); k < trees.length; k++) {
      const ex = trees[k];
      if ((tx - ex.x) * (tx - ex.x) + (tz - ex.z) * (tz - ex.z) < 5.2) {
        tooCloseTree = true;
        break;
      }
    }
    if (tooCloseTree) continue;

    trees.push({
      x: tx,
      z: tz,
      kind: rng.next() < 0.14 ? 'willow' : 'pine',
      scale: rng.range(0.88, 1.44),
      tintHex: 0x1d2d3f,
      colliderRadius: 0.38,
      snowLoad: rng.range(0.70, 1.0),
    });
  }

  const gridRes = 64;
  return {
    halfExtent,
    cellPitch: (halfExtent * 2) / gridRes,
    roadWidth: 9.2,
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
