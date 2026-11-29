import * as THREE from 'three';

/**
 * Перетворює 2D карту висот (Float32Array 0..1) на справжню Tangent-Space NormalMap для Three.js,
 * щоб кожна тріщина асфальту, шов цегли, хвиля шиферу й подряпина на кузові ловила світло фар у 3D!
 */
export function heightFieldToNormalTexture(
  heights: Float32Array,
  w: number,
  h: number,
  strength: number,
  repeatX = 1,
  repeatY = 1
): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  const sample = (x: number, y: number) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return heights[wy * w + wx];
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const hL = sample(x - 1, y);
      const hR = sample(x + 1, y);
      const hD = sample(x, y - 1);
      const hU = sample(x, y + 1);

      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const i = (y * w + x) * 4;
      data[i] = Math.round(((dx * invLen) * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round(((dy * invLen) * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return val;
}

export interface PatchedAsphaltMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Генерує справжній «невилизаний» асфальт промзони й азійського кварталу:
 * - кам'яна крихта у 3D NormalMap
 * - світлі бетонні латки після ремонту комунікацій
 * - чорні блискучі бітумні змійки (tar snakes) вздовж тріщин
 * - плями відпрацьованого моторного мастила, пісок і гравій біля узбіччя, сліди гуми!
 */
export function buildGrittyPatchedAsphaltMaps(): PatchedAsphaltMaps {
  const S = 512;
  const cMap = document.createElement('canvas');
  cMap.width = S;
  cMap.height = S;
  const ctx = cMap.getContext('2d')!;

  const cRough = document.createElement('canvas');
  cRough.width = S;
  cRough.height = S;
  const rctx = cRough.getContext('2d')!;

  const heights = new Float32Array(S * S);
  const img = ctx.createImageData(S, S);
  const rImg = rctx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = x / S;
      const ny = y / S;

      const macro = fbm2(nx * 6.5, ny * 6.5, 4);
      const grit = hash2(x * 0.9, y * 0.9);
      const finePebble = valueNoise(x * 0.45, y * 0.45);

      // Калюжі дощу й мастила (низька шорсткість = дзеркальний блиск!)
      const puddleField = fbm2(nx * 4.2 + 7.1, ny * 4.8 + 3.4, 4);
      const isWetPuddle = puddleField > 0.60;
      const isDamp = puddleField > 0.48;

      let h = finePebble * 0.55 + grit * 0.35 + macro * 0.3;
      let baseLuma = 20 + macro * 18 + (grit - 0.5) * 14;
      let r = baseLuma;
      let g = baseLuma * 1.02;
      let b = baseLuma * 1.08;
      let rough = 208 - macro * 32;

      // Світліша бетонна ремонтна латка на дорозі (як після розриття труб у реальних містах!)
      if (nx > 0.58 && nx < 0.86 && ny > 0.18 && ny < 0.44) {
        const edgeNoise = (fbm2(nx * 24, ny * 24, 2) - 0.5) * 0.03;
        if (nx + edgeNoise > 0.60 && nx + edgeNoise < 0.84) {
          r = 42 + grit * 14;
          g = 43 + grit * 14;
          b = 45 + grit * 15;
          rough = 225;
          h += 0.22;
        }
      }

      // Пісок, пил і рудий бруд біля верхнього бордюру (ny < 0.24)
      if (ny < 0.25) {
        const curbDust = Math.pow(1 - ny / 0.25, 1.7) * (0.5 + macro * 0.7);
        r += curbDust * 26;
        g += curbDust * 21;
        b += curbDust * 14;
        rough = Math.min(248, rough + curbDust * 40);
      }

      if (isWetPuddle) {
        r *= 0.56;
        g *= 0.58;
        b *= 0.64;
        rough = 16; // дзеркальна чорна вода!
        h = 0.45; // вода вирівнює мікрорельєф!
      } else if (isDamp) {
        r *= 0.78;
        g *= 0.80;
        b *= 0.84;
        rough = 85;
      }

      heights[y * S + x] = h;
      const idx = (y * S + x) * 4;
      img.data[idx] = Math.max(0, Math.min(255, r));
      img.data[idx + 1] = Math.max(0, Math.min(255, g));
      img.data[idx + 2] = Math.max(0, Math.min(255, b));
      img.data[idx + 3] = 255;

      const rv = Math.max(8, Math.min(250, rough));
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  // 2. Звивисті тріщини та залиті чорною блискучою смолою шви (Tar Snakes!)
  const drawTarCrack = (pts: Array<[number, number]>, width: number) => {
    ctx.save();
    ctx.strokeStyle = '#07080b';
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach(([px, py], i) => {
      const jx = px + (hash2(px, py) - 0.5) * 14;
      const jy = py + (hash2(py, px) - 0.5) * 14;
      if (i === 0) ctx.moveTo(jx, jy);
      else ctx.lineTo(jx, jy);
    });
    ctx.stroke();
    ctx.restore();

    // Смола має глянцевий відблиск у RoughnessMap!
    rctx.save();
    rctx.strokeStyle = '#242424';
    rctx.lineWidth = width + 2;
    rctx.beginPath();
    pts.forEach(([px, py], i) => {
      if (i === 0) rctx.moveTo(px, py);
      else rctx.lineTo(px, py);
    });
    rctx.stroke();
    rctx.restore();
  };

  drawTarCrack(
    [
      [20, 290],
      [110, 274],
      [215, 305],
      [330, 288],
      [450, 316],
      [505, 302],
    ],
    4.5
  );
  drawTarCrack(
    [
      [180, 140],
      [205, 220],
      [215, 305],
      [198, 410],
      [226, 495],
    ],
    3.5
  );
  drawTarCrack(
    [
      [304, 92],
      [432, 92],
      [432, 224],
      [304, 224],
      [304, 92],
    ],
    4.0
  );

  // 3. Обідрана, потріскана дорожня розмітка (подекуди стерта шинами!) + сліди пробуксовки й мастила
  ctx.fillStyle = 'rgba(217, 158, 43, 0.48)';
  for (let x = 0; x < S; x += 6) {
    if (hash2(x, 12) > 0.18) {
      ctx.fillRect(x, 118, 5, 5);
    }
  }
  ctx.fillStyle = 'rgba(203, 213, 225, 0.38)';
  for (let dx = 24; dx < S; dx += 88) {
    for (let sx = 0; sx < 46; sx += 4) {
      if (hash2(dx + sx, 310) > 0.24) {
        ctx.fillRect(dx + sx, 336, 3, 7);
      }
    }
  }

  // Чорні подвійні сліди гуми від дрифту й бернауту!
  ctx.strokeStyle = 'rgba(5, 6, 9, 0.68)';
  ctx.lineWidth = 8;
  for (const offset of [0, 22]) {
    ctx.beginPath();
    ctx.moveTo(40, 430 + offset);
    ctx.bezierCurveTo(190, 370 + offset, 330, 390 + offset, 495, 290 + offset);
    ctx.stroke();
  }

  // Плями моторного мастила на асфальті
  for (const [ox, oy, rad] of [
    [152, 255, 24],
    [276, 265, 19],
  ]) {
    const og = ctx.createRadialGradient(ox, oy, 2, ox, oy, rad);
    og.addColorStop(0, 'rgba(6, 10, 14, 0.85)');
    og.addColorStop(0.6, 'rgba(18, 28, 34, 0.45)');
    og.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = og;
    ctx.beginPath();
    ctx.arc(ox, oy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const map = new THREE.CanvasTexture(cMap);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2.2, 1.3);
  map.anisotropy = 8;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(cRough);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2.2, 1.3);
  roughnessMap.needsUpdate = true;

  const normalMap = heightFieldToNormalTexture(heights, S, S, 3.2, 2.2, 1.3);

  return { map, normalMap, roughnessMap };
}

/**
 * Пошарпана стіна старих східноазійських / промзонівських будівель:
 * облуплена штукатурка з оголеною цеглою, патьоки іржі й дощу під кондиціонерами та NormalMap швів!
 */
export function buildWeatheredWallMaps(
  baseHex: string,
  brickExposeAmount = 0.45
): { map: THREE.CanvasTexture; normalMap: THREE.DataTexture; roughnessMap: THREE.CanvasTexture } {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  const rC = document.createElement('canvas');
  rC.width = S;
  rC.height = S;
  const rctx = rC.getContext('2d')!;

  const baseCol = new THREE.Color(baseHex);
  const heights = new Float32Array(S * S);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#d8d8d8';
  rctx.fillRect(0, 0, S, S);

  const img = ctx.getImageData(0, 0, S, S);
  for (let y = 0; y < S; y++) {
    const brickRow = Math.floor(y / 10);
    const isMortarY = y % 10 === 0;
    for (let x = 0; x < S; x++) {
      const shift = (brickRow % 2) * 11;
      const isMortarX = (x + shift) % 22 === 0;
      const nx = x / S;
      const ny = y / S;

      const peelNoise = fbm2(nx * 7.5 + 2.1, ny * 7.5 + 5.4, 4);
      const grimeNoise = fbm2(nx * 14.0, ny * 4.0, 3);
      const grain = (hash2(x, y) - 0.5) * 0.12;

      let cr = baseCol.r * 255 * (0.85 + grimeNoise * 0.3 + grain);
      let cg = baseCol.g * 255 * (0.85 + grimeNoise * 0.3 + grain);
      let cb = baseCol.b * 255 * (0.85 + grimeNoise * 0.3 + grain);
      let h = 0.65 + grain * 0.5;

      // Місцями облуплена штукатурка оголює стару темно-теракотову цеглу!
      if (peelNoise < brickExposeAmount) {
        if (isMortarX || isMortarY) {
          cr = 26;
          cg = 25;
          cb = 24;
          h = 0.18;
        } else {
          const bVar = hash2(brickRow, Math.floor((x + shift) / 22)) * 18;
          cr = 68 + bVar;
          cg = 36 + bVar * 0.5;
          cb = 29 + bVar * 0.4;
          h = 0.42 + grain * 0.4;
        }
      } else {
        // Тонка сітка кахлю/бетонної опалубки
        if (y % 16 === 0 || x % 32 === 0) {
          cr *= 0.72;
          cg *= 0.72;
          cb *= 0.72;
          h -= 0.18;
        }
      }

      // Вертикальні патьоки іржі та вологи з даху й вікон
      const streak = Math.pow(valueNoise(x * 0.18, 1.5), 3.0) * (1 - ny * 0.65);
      cr = cr * (1 - streak * 0.35) + streak * 52;
      cg = cg * (1 - streak * 0.45) + streak * 28;
      cb = cb * (1 - streak * 0.55) + streak * 16;

      // Зеленуватий мох і вогкість біля самого фундаменту (внизу текстури)
      if (ny > 0.78) {
        const damp = (ny - 0.78) / 0.22;
        cr *= 1 - damp * 0.45;
        cg *= 1 - damp * 0.32;
        cb *= 1 - damp * 0.48;
      }

      heights[y * S + x] = h;
      const i = (y * S + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, cr));
      img.data[i + 1] = Math.max(0, Math.min(255, cg));
      img.data[i + 2] = Math.max(0, Math.min(255, cb));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2.5, 2.0);
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(rC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2.5, 2.0);
  roughnessMap.needsUpdate = true;

  const normalMap = heightFieldToNormalTexture(heights, S, S, 2.8, 2.5, 2.0);
  return { map, normalMap, roughnessMap };
}

/**
 * Іржавий гофрований метал морських контейнерів та ангарів промзони!
 */
export function buildCorrugatedRustMaps(
  paintHex: string
): { map: THREE.CanvasTexture; normalMap: THREE.DataTexture } {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const base = new THREE.Color(paintHex);
  const heights = new Float32Array(S * S);
  const img = ctx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Вертикальна або горизонтальна хвиля профнастилу контейнера
      const rib = Math.sin((x / S) * Math.PI * 28);
      const rustMask = fbm2((x / S) * 9.0, (y / S) * 9.0, 4);
      const isRust = rustMask > 0.56 || (y > S * 0.82 && rustMask > 0.42);

      const shade = 0.82 + rib * 0.18;
      let r = base.r * 255 * shade;
      let g = base.g * 255 * shade;
      let b = base.b * 255 * shade;

      if (isRust) {
        const rf = Math.min(1, (rustMask - 0.42) * 2.8);
        r = r * (1 - rf) + 98 * rf;
        g = g * (1 - rf) + 42 * rf;
        b = b * (1 - rf) + 22 * rf;
      }

      heights[y * S + x] = rib * 0.5 + 0.5 + (isRust ? (hash2(x, y) - 0.5) * 0.25 : 0);
      const i = (y * S + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, r));
      img.data[i + 1] = Math.max(0, Math.min(255, g));
      img.data[i + 2] = Math.max(0, Math.min(255, b));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Білі трафаретні коди вантажного контейнера
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.font = 'bold 18px monospace';
  ctx.fillText('HKG-40928', 24, 42);
  ctx.font = 'bold 12px monospace';
  ctx.fillText('TARE 3780 KG', 24, 60);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const normalMap = heightFieldToNormalTexture(heights, S, S, 3.4, 1, 1);
  return { map, normalMap };
}
