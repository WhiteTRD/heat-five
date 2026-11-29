import { samplePuddleMask } from '../core/rng';
import { WeatherPreset } from './weatherPresets';

export interface BuildingFootprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  sidewalkMinX: number;
  sidewalkMaxX: number;
  sidewalkMinZ: number;
  sidewalkMaxZ: number;
  height: number;
  roofTint: number;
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

export interface CityDistrictLayout {
  halfExtent: number;
  cellPitch: number;
  roadWidth: number;
  sidewalkWidth: number;
  buildings: BuildingFootprint[];
  parkedCars: ParkedVoxelCar[];
}

export function createTestDistrictLayout(): CityDistrictLayout {
  const gridCount = 4;
  const cellPitch = 40; // щільніша затишна міська пропорція як у @fuzzwaa!
  const roadWidth = 13.5;
  const sidewalkWidth = 3.0;
  const halfExtent = gridCount * cellPitch * 0.5 + roadWidth * 0.5;

  const buildings: BuildingFootprint[] = [];
  const roofPalette = [0x3b445c, 0x353e54, 0x414a63, 0x384158];

  for (let gx = 0; gx < gridCount; gx++) {
    for (let gz = 0; gz < gridCount; gz++) {
      const centerX = (gx - (gridCount - 1) * 0.5) * cellPitch;
      const centerZ = (gz - (gridCount - 1) * 0.5) * cellPitch;

      const swHalf = (cellPitch - roadWidth) * 0.5;
      const bHalf = swHalf - sidewalkWidth;

      const hash = ((gx * 73856093) ^ (gz * 19349663)) >>> 0;
      const height = 4.8 + (hash % 3) * 0.9; // акуратна висота фасадів у 2–3 ряди піксельних вікон
      const roofTint = roofPalette[hash % roofPalette.length];

      buildings.push({
        minX: centerX - bHalf,
        maxX: centerX + bHalf,
        minZ: centerZ - bHalf,
        maxZ: centerZ + bHalf,
        sidewalkMinX: centerX - swHalf,
        sidewalkMaxX: centerX + swHalf,
        sidewalkMinZ: centerZ - swHalf,
        sidewalkMaxZ: centerZ + swHalf,
        height,
        roofTint,
      });
    }
  }

  // Припарковані біля бордюрів воксельні авто зі світлом фар і рожево-червоними габаритами (як угорі кадру @fuzzwaa!)
  const parkedCars: ParkedVoxelCar[] = [
    { x: -4.2, z: -13.5, yaw: 0, bodyColor: 0x4b6694, lightsOn: true, halfW: 1.05, halfL: 1.62 },
    { x: 1.6, z: -19.5, yaw: 0, bodyColor: 0x374c75, lightsOn: true, halfW: 1.05, halfL: 1.62 },
    { x: -44.2, z: 12.0, yaw: 0, bodyColor: 0x7c3a4d, lightsOn: true, halfW: 1.05, halfL: 1.62 },
    { x: 44.2, z: -16.0, yaw: Math.PI, bodyColor: 0x455d87, lightsOn: true, halfW: 1.05, halfL: 1.62 },
    { x: 14.5, z: -44.2, yaw: Math.PI * 0.5, bodyColor: 0x3f547a, lightsOn: true, halfW: 1.05, halfL: 1.62 },
    { x: -15.5, z: 35.8, yaw: -Math.PI * 0.5, bodyColor: 0x6b3b52, lightsOn: true, halfW: 1.05, halfL: 1.62 },
  ];

  return {
    halfExtent,
    cellPitch,
    roadWidth,
    sidewalkWidth,
    buildings,
    parkedCars,
  };
}

export type SurfaceKind = 'asphalt_dry' | 'asphalt_wet' | 'puddle' | 'black_ice' | 'sidewalk' | 'snow_verge';

export interface SurfaceSample {
  kind: SurfaceKind;
  puddleDepth: number;
  onSidewalk: boolean;
}

export function sampleWorldSurface(
  wx: number,
  wz: number,
  layout: CityDistrictLayout,
  weather: WeatherPreset
): SurfaceSample {
  for (let i = 0; i < layout.buildings.length; i++) {
    const b = layout.buildings[i];
    if (
      wx > b.sidewalkMinX &&
      wx < b.sidewalkMaxX &&
      wz > b.sidewalkMinZ &&
      wz < b.sidewalkMaxZ
    ) {
      return {
        kind: weather.isIceMode ? 'snow_verge' : 'sidewalk',
        puddleDepth: 0,
        onSidewalk: true,
      };
    }
  }

  const puddleDepth = samplePuddleMask(wx, wz, weather.puddleCoverage);
  if (puddleDepth > 0.25) {
    return {
      kind: weather.isIceMode ? 'black_ice' : 'puddle',
      puddleDepth,
      onSidewalk: false,
    };
  }

  return {
    kind: weather.wetness > 0.3 ? 'asphalt_wet' : 'asphalt_dry',
    puddleDepth,
    onSidewalk: false,
  };
}
