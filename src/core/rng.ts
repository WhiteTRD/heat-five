// Детермінований PRNG (Mulberry32) + піксельно-квантований 2D-шум без sin(), ідентичний між CPU та GLSL шейдером

export class SeededRNG {
  private state: number;

  constructor(seed = 1337420) {
    this.state = seed >>> 0;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }
}

function fract(x: number): number {
  return x - Math.floor(x);
}

export function hash12(px: number, py: number): number {
  let p3x = fract(px * 0.1031);
  let p3y = fract(py * 0.103);
  let p3z = fract(px * 0.0973);
  const dot = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += dot;
  p3y += dot;
  p3z += dot;
  return fract((p3x + p3y) * p3z);
}

export function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);

  const a = hash12(ix, iy);
  const b = hash12(ix + 1.0, iy);
  const c = hash12(ix, iy + 1.0);
  const d = hash12(ix + 1.0, iy + 1.0);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbmPuddleNoise(wx: number, wz: number): number {
  // Квантуємо світові координати до піксельної сітки 25 см (4 текселі на метр), як у @fuzzwaa!
  const qx = Math.floor(wx * 4.0) / 4.0;
  const qz = Math.floor(wz * 4.0) / 4.0;

  let v = 0.0;
  v += 0.50 * valueNoise2D(qx * 0.11, qz * 0.11);
  v += 0.27 * valueNoise2D(qx * 0.29 + 17.3, qz * 0.29 - 9.1);
  v += 0.14 * valueNoise2D(qx * 0.72 - 5.7, qz * 0.72 + 23.4);
  v += 0.09 * valueNoise2D(qx * 1.65 + 3.1, qz * 1.65 - 14.2);
  return v;
}

/**
 * Повертає східчасту піксельну маску калюжі / чорного льоду {0 або 1} + глибину в центрі.
 */
export function samplePuddleMask(wx: number, wz: number, coverage: number): number {
  if (coverage <= 0.01) return 0;
  const n = fbmPuddleNoise(wx, wz);
  const threshold = 0.70 - coverage * 0.34;
  if (n < threshold) return 0;
  return Math.min(1.0, 0.45 + (n - threshold) * 3.2);
}
