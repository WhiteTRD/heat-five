import * as THREE from 'three';
import { SeededRNG } from '../core/rng';
import { CityDistrictLayout, RoadSplineSpec } from '../world/cityLayout';

export interface GouacheGroundTextures {
  regionalMap: THREE.CanvasTexture;
  heroCloseMap: THREE.CanvasTexture;
  heroExtent: number; // півширина центрального 4096px полотна високої чіткості (напр. 58 м -> 116x116 м @ 2.8 см/піксель!)
}

/**
 * Справжній процедурний гуашевий художник землі, кривих доріг, тротуарів, калюж, гольф-бункерів і світла вікон!
 * Замість примітивних прямих смуг або грубих 3D-наклейок малює мазки пензля вздовж Catmull-Rom кривих:
 * - regionalMap (2048x2048): покриває весь відкритий світ 500x500 м (Місто, Ліс Touge, Гольф-клуб, Болото).
 * - heroCloseMap (4096x4096 або 2048x2048 на моб.): покриває стартову зону 116x116 м із різкістю 2.8 см/піксель —
 *   1-в-1 передаючи мазки, калюжі, осіннє листя, золоте світло вікон раменної та піщану лунку з ілюстрації №1!
 */
export function buildGouacheGroundTextures(
  layout: CityDistrictLayout,
  isMobile: boolean
): GouacheGroundTextures {
  const heroExtent = 58; // [-58..+58] м навколо S-вигину, Майстерні, Раменної та Гольф-лунки №1!

  const regRes = isMobile ? 1024 : 1536;
  const regCanvas = document.createElement('canvas');
  regCanvas.width = regRes;
  regCanvas.height = regRes;
  paintWorldRegionOnCanvas(regCanvas, layout, layout.halfExtent, false);

  const heroRes = isMobile ? 1536 : 2048;
  const heroCanvas = document.createElement('canvas');
  heroCanvas.width = heroRes;
  heroCanvas.height = heroRes;
  paintWorldRegionOnCanvas(heroCanvas, layout, heroExtent, true);

  const regionalMap = new THREE.CanvasTexture(regCanvas);
  regionalMap.colorSpace = THREE.SRGBColorSpace;
  regionalMap.anisotropy = 8;
  regionalMap.needsUpdate = true;

  const heroCloseMap = new THREE.CanvasTexture(heroCanvas);
  heroCloseMap.colorSpace = THREE.SRGBColorSpace;
  heroCloseMap.anisotropy = 8;
  heroCloseMap.needsUpdate = true;

  return { regionalMap, heroCloseMap, heroExtent };
}

function paintWorldRegionOnCanvas(
  canvas: HTMLCanvasElement,
  layout: CityDistrictLayout,
  viewHalfExtent: number,
  isHeroDetail: boolean
): void {
  const S = canvas.width;
  const ctx = canvas.getContext('2d')!;
  const span = viewHalfExtent * 2;
  const pxPerMeter = S / span;

  const toX = (wx: number) => ((wx + viewHalfExtent) / span) * S;
  const toY = (wz: number) => ((wz + viewHalfExtent) / span) * S;
  const m = (meters: number) => meters * pxPerMeter;

  const rng = new SeededRNG(isHeroDetail ? 8601 : 8602);

  // 1. ГУАШЕВИЙ БАЗОВИЙ ЛАНДШАФТ (глибока оливкова трава й лісова підстилка з м'якими мазками)
  ctx.fillStyle = '#475e35';
  ctx.fillRect(0, 0, S, S);

  // М'які плями біомів: Міський теплий камінь, Смарагдовий Гольф, Північний Ліс та Південне Болото
  ctx.save();
  // Північно-західна міська бруківка/земля
  const townGrad = ctx.createRadialGradient(toX(-85), toY(-35), m(15), toX(-85), toY(-35), m(135));
  townGrad.addColorStop(0, '#78736a');
  townGrad.addColorStop(0.75, '#5f6356');
  townGrad.addColorStop(1, 'rgba(71, 94, 53, 0)');
  ctx.fillStyle = townGrad;
  ctx.fillRect(0, 0, S, S);

  // Південна болотна низовина
  const swampGrad = ctx.createLinearGradient(0, toY(62), 0, toY(145));
  swampGrad.addColorStop(0, 'rgba(56, 78, 62, 0)');
  swampGrad.addColorStop(1, '#364b3e');
  ctx.fillStyle = swampGrad;
  ctx.fillRect(0, toY(58), S, S - toY(58));
  ctx.restore();

  // Гуашеві мазки по всій траві та ґрунту (жива мальована текстура, нуль сітки!)
  const grassStrokes = isHeroDetail ? 2200 : 1800;
  const grassPalette = ['#4e6739', '#415730', '#587240', '#3d522d', '#536b3c'];
  for (let i = 0; i < grassStrokes; i++) {
    const wx = rng.range(-viewHalfExtent - 8, viewHalfExtent + 8);
    const wz = rng.range(-viewHalfExtent - 8, viewHalfExtent + 8);
    ctx.fillStyle = grassPalette[rng.int(0, grassPalette.length - 1)];
    ctx.globalAlpha = 0.28 + rng.next() * 0.22;
    ctx.beginPath();
    ctx.ellipse(
      toX(wx),
      toY(wz),
      m(rng.range(1.6, 5.2)),
      m(rng.range(0.7, 2.2)),
      rng.range(-0.7, -0.2),
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 2. ДВОТОНОВІ СМАРАГДОВІ ФЕРВЕЇ ГОЛЬФ-КЛУБУ (як праворуч на ілюстрації №1!)
  paintGolfFairwaysAndBunkers(ctx, layout, toX, toY, m, rng, isHeroDetail);

  // 3. ПІВДЕННІ БОЛОТНІ ЗАПЛАВИ ТА СТАВОК ГОЛЬФ-КЛУБУ
  for (const sp of layout.swampPools) {
    if (Math.abs(sp.x) - sp.rx > viewHalfExtent + 10 || Math.abs(sp.z) - sp.rz > viewHalfExtent + 10) continue;
    paintOrganicBlob(ctx, toX(sp.x), toY(sp.z), m(sp.rx * 1.12), m(sp.rz * 1.12), sp.yaw, '#3b3728', 0.65);
    paintOrganicBlob(ctx, toX(sp.x), toY(sp.z), m(sp.rx), m(sp.rz), sp.yaw, '#473c29', 0.95);
    paintOrganicBlob(ctx, toX(sp.x - 1.5), toY(sp.z - 1.0), m(sp.rx * 0.62), m(sp.rz * 0.58), sp.yaw, '#31423b', 0.72);
  }

  for (const pd of layout.ponds) {
    if (Math.abs(pd.x) - pd.rx > viewHalfExtent + 10 || Math.abs(pd.z) - pd.rz > viewHalfExtent + 10) continue;
    paintOrganicBlob(ctx, toX(pd.x), toY(pd.z), m(pd.rx * 1.10), m(pd.rz * 1.10), pd.yaw, '#b8a586', 0.95);
    paintOrganicBlob(ctx, toX(pd.x), toY(pd.z), m(pd.rx), m(pd.rz), pd.yaw, '#2b4c6b', 1.0);
    paintOrganicBlob(ctx, toX(pd.x - 2), toY(pd.z - 1.5), m(pd.rx * 0.65), m(pd.rz * 0.60), pd.yaw, '#3a6285', 0.65);
  }

  // 4. ПЛАВНІ КАМ'ЯНІ ТРОТУАРИ, ЩО ІДЕАЛЬНО ОГИНАЮТЬ КРИВУ ДОРОГУ (нуль гострих кутів на дорозі!)
  paintCurvedTownSidewalks(ctx, layout, toX, toY, m, isHeroDetail);

  // 5. ГОЛОВНА ПРИКРАСА: КРИВІ ДОРОГИ ЗІ СПРАВЖНІМИ ГУАШЕВИМИ МАЗКАМИ ПЕНЗЛЯ!
  for (const rSpec of layout.roads) {
    if (rSpec.kind !== 'asphalt') {
      paintTrailSpline(ctx, rSpec, toX, toY, m, rng);
    }
  }
  for (const rSpec of layout.roads) {
    if (rSpec.kind === 'asphalt') {
      paintGouacheAsphaltRoad(ctx, rSpec, toX, toY, m, rng, viewHalfExtent, isHeroDetail);
    }
  }

  // 6. ТЕПЛЕ ЗОЛОТИСТЕ СВІТЛО З ВІКОН РАМЕННОЇ, МАЙСТЕРНІ ТА ЛІХТАРІВ НА ТРОТУАРІ Й ДОРОЗІ!
  paintWarmWindowAndLampLight(ctx, layout, toX, toY, m, viewHalfExtent);

  // 7. ІЛЮСТРАТИВНІ ІНДИГО-КАЛЮЖІ З ВІДБЛИСКАМИ ТА РОЗСИПАНИМ ОСІННІМ ЛИСТЯМ (1:1 кадр №1!)
  paintIllustrativePuddlesAndLeaves(ctx, layout, toX, toY, m, rng, viewHalfExtent, isHeroDetail);

  // 8. ДРАБИНЧАСТА ТІНЬ ВІД БІЛОГО ДЕРЕВ'ЯНОГО ШТАКЕТНИКА НА ТРАВІ УЗБІЧЧЯ (як на кадрі №1!)
  paintFenceLadderShadows(ctx, layout, toX, toY, m, viewHalfExtent);
  void applySoftEdgeFeatherAlpha;
}

function paintGolfFairwaysAndBunkers(
  ctx: CanvasRenderingContext2D,
  layout: CityDistrictLayout,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  rng: SeededRNG,
  isHeroDetail: boolean
): void {
  // Широка м'яка зона фервею Лунки №1 біля стартового S-вигину + основні поля Country Club
  const fairwayBlobs: [number, number, number, number, number][] = [
    [22, 5, 19, 13, -0.35], // Лунка №1 прямо за білим штакетником (1:1 референс №1!)
    [62, -14, 28, 18, 0.25],
    [108, 18, 38, 24, -0.2],
    [144, 28, 28, 22, 0.3],
    [68, 52, 26, 18, -0.15],
  ];

  for (const [fx, fz, rx, rz, yaw] of fairwayBlobs) {
    paintOrganicBlob(ctx, toX(fx), toY(fz), m(rx * 1.22), m(rz * 1.22), yaw, '#5b753d', 0.85);
    paintOrganicBlob(ctx, toX(fx), toY(fz), m(rx), m(rz), yaw, '#6d8849', 0.95);

    // Делікатні скошені смуги газону всередині фервею
    ctx.save();
    ctx.beginPath();
    traceKidneyOrOval(ctx, toX(fx), toY(fz), m(rx * 0.96), m(rz * 0.96), yaw, false);
    ctx.clip();
    ctx.strokeStyle = '#789452';
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = m(2.2);
    for (let s = -rx - 10; s <= rx + 10; s += 4.4) {
      ctx.beginPath();
      ctx.moveTo(toX(fx + s - 12), toY(fz - rz - 8));
      ctx.lineTo(toX(fx + s + 12), toY(fz + rz + 8));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Гладенькі світло-смарагдові гріни навколо лунок + тонка тінь від флагштока!
  for (const gg of layout.golfGreens) {
    paintOrganicBlob(ctx, toX(gg.x), toY(gg.z), m(gg.rx * 1.08), m(gg.rz * 1.08), gg.yaw, '#74914e', 0.9);
    paintOrganicBlob(ctx, toX(gg.x), toY(gg.z), m(gg.rx), m(gg.rz), gg.yaw, '#819f58', 0.98);

    // Чітка намальована тінь лунки й флагштока вліво-вниз як на ілюстрації №1!
    ctx.save();
    ctx.strokeStyle = 'rgba(34, 52, 28, 0.65)';
    ctx.lineWidth = Math.max(1.5, m(0.11));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(toX(gg.flagX), toY(gg.flagZ));
    ctx.lineTo(toX(gg.flagX - 3.2), toY(gg.flagZ + 0.65));
    ctx.stroke();
    // Тінь прапорця на кінчику
    ctx.fillStyle = 'rgba(34, 52, 28, 0.55)';
    ctx.beginPath();
    ctx.moveTo(toX(gg.flagX - 3.2), toY(gg.flagZ + 0.65));
    ctx.lineTo(toX(gg.flagX - 2.4), toY(gg.flagZ + 0.98));
    ctx.lineTo(toX(gg.flagX - 2.5), toY(gg.flagZ + 0.52));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ПІЩАНІ БУНКЕРИ-«КВАСОЛИНИ» З УВІГНУТИМ ТІНЬОВИМ БОРТИКОМ (1:1 референс №1!)
  for (const gb of layout.golfBunkers) {
    ctx.save();
    // 1. Зовнішній темно-трав'яний контур бровки
    ctx.beginPath();
    traceKidneyOrOval(ctx, toX(gb.x), toY(gb.z), m(gb.rx * 1.06), m(gb.rz * 1.10), gb.yaw, true);
    ctx.fillStyle = '#485e32';
    ctx.fill();

    // 2. Внутрішня заглиблена піщана яма (спочатку тіньова коричнево-охриста стінка зверху!)
    ctx.beginPath();
    traceKidneyOrOval(ctx, toX(gb.x), toY(gb.z), m(gb.rx), m(gb.rz), gb.yaw, true);
    ctx.fillStyle = '#b0865b';
    ctx.fill();
    ctx.clip();

    // 3. Сонячне кремово-піщане дно бункера зміщене трохи вниз-вліво, щоб зверху лишилась об'ємна сходинка бровки!
    const sandGrad = ctx.createLinearGradient(
      toX(gb.x - gb.rx * 0.5),
      toY(gb.z - gb.rz),
      toX(gb.x + gb.rx * 0.5),
      toY(gb.z + gb.rz)
    );
    sandGrad.addColorStop(0, '#d8b284');
    sandGrad.addColorStop(0.45, '#e7c99f');
    sandGrad.addColorStop(1, '#f0d6b2');

    ctx.beginPath();
    traceKidneyOrOval(ctx, toX(gb.x - 0.22), toY(gb.z + 0.34), m(gb.rx * 0.97), m(gb.rz * 0.94), gb.yaw, true);
    ctx.fillStyle = sandGrad;
    ctx.fill();

    // М'які мазки піску всередині бункера
    if (isHeroDetail) {
      ctx.strokeStyle = 'rgba(186, 142, 96, 0.26)';
      ctx.lineWidth = m(0.28);
      for (let k = -4; k <= 4; k++) {
        ctx.beginPath();
        ctx.arc(toX(gb.x), toY(gb.z + k * 0.55), m(gb.rx * 0.72), -0.4, 2.2);
        ctx.stroke();
      }
    }
    ctx.restore();
    void rng;
  }
}

function paintCurvedTownSidewalks(
  ctx: CanvasRenderingContext2D,
  layout: CityDistrictLayout,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  isHeroDetail: boolean
): void {
  // Замість гострих прямокутних плит, малюємо плавну кам'яну терасу вздовж внутрішньої сторони S-вигину та міських вулиць!
  ctx.save();
  for (const b of layout.buildings) {
    // Округлена підкладка під кожним будинком (щоб під стінами завжди був охайний кремовий камінь без гострих кутів на дорозі!)
    ctx.save();
    ctx.translate(toX(b.cx), toY(b.cz));
    ctx.rotate(-b.yaw);
    const w = m((b.halfW + 1.85) * 2);
    const d = m((b.halfD + 1.95) * 2);
    ctx.fillStyle = '#998e7e';
    roundRectPath(ctx, -w * 0.5 - m(0.22), -d * 0.5 - m(0.22), w + m(0.44), d + m(0.44), m(2.2));
    ctx.fill();
    ctx.fillStyle = '#cfc3b0';
    roundRectPath(ctx, -w * 0.5, -d * 0.5, w, d, m(2.0));
    ctx.fill();
    ctx.restore();
  }

  // Плавна стрічка кремового тротуару, що обіймає стартовий S-вигин і міські вулиці з боку будівель!
  const mainVecs = layout.roads[0].points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const mainCurve = new THREE.CatmullRomCurve3(mainVecs, true, 'catmullrom', 0.45);

  // Ділянка S-вигину та Старого Міста (u від 0.94 через 0 до 0.36)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const steps = 180;
  for (let i = 0; i <= steps; i++) {
    const u = (0.93 + (i / steps) * 0.44) % 1.0;
    const p = mainCurve.getPointAt(u);
    const t = mainCurve.getTangentAt(u);
    const len = Math.hypot(t.x, t.z) || 1;
    const nx = t.z / len;
    const nz = -t.x / len;
    // Ліва сторона S-вигину (+nx, +nz — де стоять Майстерня та Раменна, НЕ заїжджаючи на траву Гольф-поля праворуч!)
    const sx = p.x + nx * 7.8;
    const sz = p.z + nz * 7.8;
    if (i === 0) ctx.moveTo(toX(sx), toY(sz));
    else ctx.lineTo(toX(sx), toY(sz));
  }
  ctx.strokeStyle = '#9c907f';
  ctx.lineWidth = m(6.2);
  ctx.stroke();
  ctx.strokeStyle = '#d4c8b4';
  ctx.lineWidth = m(5.7);
  ctx.stroke();

  // Тонкі поперечні шви плит тротуару як на ілюстрації №1!
  if (isHeroDetail) {
    ctx.strokeStyle = 'rgba(130, 118, 102, 0.42)';
    ctx.lineWidth = Math.max(1, m(0.08));
    for (let i = 0; i <= 90; i++) {
      const u = (0.95 + (i / 90) * 0.22) % 1.0;
      const p = mainCurve.getPointAt(u);
      const t = mainCurve.getTangentAt(u);
      const len = Math.hypot(t.x, t.z) || 1;
      const nx = t.z / len;
      const nz = -t.x / len;
      ctx.beginPath();
      ctx.moveTo(toX(p.x + nx * 6.9), toY(p.z + nz * 6.9));
      ctx.lineTo(toX(p.x + nx * 10.5), toY(p.z + nz * 10.5));
      ctx.stroke();
    }
  }
  ctx.restore();
}

function paintTrailSpline(
  ctx: CanvasRenderingContext2D,
  spec: RoadSplineSpec,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  rng: SeededRNG
): void {
  const vecs = spec.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecs, spec.closed, 'catmullrom', 0.45);
  const steps = 140;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const p = curve.getPointAt(i / steps);
    if (i === 0) ctx.moveTo(toX(p.x), toY(p.z));
    else ctx.lineTo(toX(p.x), toY(p.z));
  }

  if (spec.kind === 'stone_lane') {
    ctx.strokeStyle = '#9e9079';
    ctx.lineWidth = m(spec.width + 0.6);
    ctx.stroke();
    ctx.strokeStyle = '#c8baa2';
    ctx.lineWidth = m(spec.width);
    ctx.stroke();
  } else {
    // Лісовий та болотний путівець з живими мазками глини й колій!
    ctx.strokeStyle = '#6e583f';
    ctx.lineWidth = m(spec.width);
    ctx.stroke();
    ctx.strokeStyle = '#8c6e4d';
    ctx.lineWidth = m(spec.width * 0.72);
    ctx.stroke();
    ctx.strokeStyle = '#5d6e41';
    ctx.lineWidth = m(spec.width * 0.22);
    ctx.stroke();
  }
  ctx.restore();
  void rng;
}

/**
 * СПРАВЖНЯ МАЛЬОВАНА ГУАШЕВА ДОРОГА (1-в-1 техніка референсу №1):
 * Малюється тисячами скінченних вигнутих мазків пензля вздовж кривої (довжиною 6–18 м із звуженими кінчиками),
 * а НЕ нескінченними прямими лініями!
 */
function paintGouacheAsphaltRoad(
  ctx: CanvasRenderingContext2D,
  spec: RoadSplineSpec,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  rng: SeededRNG,
  viewHalfExtent: number,
  isHeroDetail: boolean
): void {
  const vecs = spec.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecs, spec.closed, 'catmullrom', 0.45);
  const totalLen = curve.getLength();

  // Плавна лінійна інтерполяція по таблиці 2048 точок (ідеально гладкі дуги мазків і шин, НУЛЬ сходинок чи зигзагів!)
  const LUT_N = 2048;
  const lutX = new Float32Array(LUT_N);
  const lutZ = new Float32Array(LUT_N);
  const lutNx = new Float32Array(LUT_N);
  const lutNz = new Float32Array(LUT_N);
  for (let i = 0; i < LUT_N; i++) {
    const u = i / LUT_N;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const tLen = Math.hypot(t.x, t.z) || 1;
    lutX[i] = p.x;
    lutZ[i] = p.z;
    lutNx[i] = t.z / tLen;
    lutNz[i] = -t.x / tLen;
  }

  const evalLutSmooth = (uRaw: number, lateralOff: number): { wx: number; wz: number } => {
    const u = spec.closed ? ((uRaw % 1) + 1) % 1 : Math.max(0, Math.min(0.9999, uRaw));
    const f = u * LUT_N;
    const i0 = Math.min(LUT_N - 1, Math.floor(f));
    const i1 = spec.closed ? (i0 + 1) % LUT_N : Math.min(LUT_N - 1, i0 + 1);
    const t = f - i0;
    const px = lutX[i0] + (lutX[i1] - lutX[i0]) * t;
    const pz = lutZ[i0] + (lutZ[i1] - lutZ[i0]) * t;
    const nx = lutNx[i0] + (lutNx[i1] - lutNx[i0]) * t;
    const nz = lutNz[i0] + (lutNz[i1] - lutNz[i0]) * t;
    return { wx: px + nx * lateralOff, wz: pz + nz * lateralOff };
  };

  const traceCenter = () => {
    ctx.beginPath();
    const step = 4;
    for (let i = 0; i <= LUT_N; i += step) {
      const idx = spec.closed ? i % LUT_N : Math.min(LUT_N - 1, i);
      if (i === 0) ctx.moveTo(toX(lutX[idx]), toY(lutZ[idx]));
      else ctx.lineTo(toX(lutX[idx]), toY(lutZ[idx]));
    }
    if (spec.closed) ctx.closePath();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Зовнішній бордюрний кант
  traceCenter();
  ctx.strokeStyle = '#434f66';
  ctx.lineWidth = m(spec.width + 1.15);
  ctx.stroke();

  traceCenter();
  ctx.strokeStyle = '#c4b8a5';
  ctx.lineWidth = m(spec.width + 0.82);
  ctx.stroke();

  traceCenter();
  ctx.strokeStyle = '#53627f';
  ctx.lineWidth = m(spec.width + 0.14);
  ctx.stroke();

  // 2. Базове сланцево-блакитне гуашеве полотно дороги
  traceCenter();
  ctx.strokeStyle = '#6f7f9e';
  ctx.lineWidth = m(spec.width);
  ctx.stroke();

  // 3. СКІНЧЕННІ ВИГНУТІ ГУАШЕВІ МАЗКИ ПЕНЗЛЯ ВЗДОВЖ ДОРОГИ (плавні оксамитові переходи!)
  const brushColors = [
    '#647495',
    '#7989a9',
    '#8594b3',
    '#6b7998',
    '#5c6b89',
    '#8d99b4',
  ];

  const strokeCount = Math.ceil(totalLen * (isHeroDetail ? 3.8 : 1.8));
  const halfW = spec.width * 0.5 - 0.55;

  for (let s = 0; s < strokeCount; s++) {
    const uStart = rng.next();
    const mid = evalLutSmooth(uStart, 0);
    if (
      Math.abs(mid.wx) > viewHalfExtent + 24 ||
      Math.abs(mid.wz) > viewHalfExtent + 24
    ) {
      continue;
    }

    const strokeMeters = rng.range(7.0, 19.0);
    const du = strokeMeters / totalLen;
    if (!spec.closed && uStart + du > 0.995) continue;

    const lateralOff = rng.range(-halfW, halfW);
    const lateralDrift = rng.range(-0.35, 0.35);
    const widthM = rng.range(0.85, 2.25);

    ctx.beginPath();
    const subSegs = 12;
    for (let k = 0; k <= subSegs; k++) {
      const frac = k / subSegs;
      const off = lateralOff + lateralDrift * (frac - 0.5);
      const pt = evalLutSmooth(uStart + du * frac, off);
      if (k === 0) ctx.moveTo(toX(pt.wx), toY(pt.wz));
      else ctx.lineTo(toX(pt.wx), toY(pt.wz));
    }

    ctx.strokeStyle = brushColors[rng.int(0, brushColors.length - 1)];
    ctx.globalAlpha = rng.range(0.18, 0.36);
    ctx.lineWidth = m(widthM);
    ctx.stroke();
  }

  // 4. Делікатні плавні дуги гуми по траєкторії поворотів (без різких перехресть — точно як на ілюстрації №1!)
  const driftZones = Math.ceil(totalLen * 0.08);
  for (let a = 0; a < driftZones; a++) {
    const u0 = rng.next();
    const chk = evalLutSmooth(u0, 0);
    if (Math.abs(chk.wx) > viewHalfExtent + 24 || Math.abs(chk.wz) > viewHalfExtent + 24) continue;

    const arcLen = rng.range(20, 38);
    const du = arcLen / totalLen;
    if (!spec.closed && u0 + du > 0.99) continue;

    const apexSign = rng.next() > 0.5 ? 1 : -1;
    const swingAmp = rng.range(1.4, 2.8);
    for (const wheelSep of [-0.76, 0.76]) {
      ctx.beginPath();
      const arcSegs = 24;
      for (let k = 0; k <= arcSegs; k++) {
        const frac = k / arcSegs;
        const raceLineOff = apexSign * Math.cos(frac * Math.PI) * swingAmp + wheelSep;
        const clampedOff = Math.max(-halfW + 0.4, Math.min(halfW - 0.4, raceLineOff));
        const pt = evalLutSmooth(u0 + du * frac, clampedOff);
        if (k === 0) ctx.moveTo(toX(pt.wx), toY(pt.wz));
        else ctx.lineTo(toX(pt.wx), toY(pt.wz));
      }
      ctx.strokeStyle = '#475573';
      ctx.globalAlpha = rng.range(0.18, 0.28);
      ctx.lineWidth = m(0.30);
      ctx.stroke();
    }
  }

  // 5. Ледь потерта тепла бурштиново-кремова осьова розмітка Touge та чавунні люки на міських ділянках!
  ctx.save();
  ctx.setLineDash([m(3.4), m(4.6)]);
  traceCenter();
  ctx.strokeStyle = 'rgba(228, 182, 104, 0.32)';
  ctx.lineWidth = m(0.20);
  ctx.stroke();
  ctx.restore();

  if (isHeroDetail) {
    for (let mh = 0; mh < 10; mh++) {
      const u = (mh * 0.095 + 0.055) % 1.0;
      const p = curve.getPointAt(u);
      if (Math.abs(p.x) > viewHalfExtent || Math.abs(p.z) > viewHalfExtent) continue;
      ctx.beginPath();
      ctx.arc(toX(p.x - 2.2), toY(p.z + 1.2), m(0.28), 0, Math.PI * 2);
      ctx.fillStyle = '#4a5772';
      ctx.globalAlpha = 0.72;
      ctx.fill();
      ctx.strokeStyle = '#2d374d';
      ctx.lineWidth = Math.max(1, m(0.05));
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
  ctx.restore();
}

function paintWarmWindowAndLampLight(
  ctx: CanvasRenderingContext2D,
  layout: CityDistrictLayout,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  viewHalfExtent: number
): void {
  ctx.save();

  // Скісні золотисті прямокутники світла з вікон раменної та крамниць на тротуарі (1:1 кадр №1!)
  for (const b of layout.buildings) {
    if (Math.abs(b.cx) > viewHalfExtent + 18 || Math.abs(b.cz) > viewHalfExtent + 18) continue;

    ctx.save();
    ctx.translate(toX(b.cx), toY(b.cz));
    ctx.rotate(-b.yaw);

    if (b.archetype === 'ramen') {
      const paneOffsets = [-b.halfW * 0.62, 0, b.halfW * 0.62];
      for (const lx of paneOffsets) {
        const g = ctx.createLinearGradient(m(lx), m(b.halfD), m(lx + 0.8), m(b.halfD + 3.6));
        g.addColorStop(0, 'rgba(255, 214, 112, 0.78)');
        g.addColorStop(0.65, 'rgba(255, 198, 92, 0.36)');
        g.addColorStop(1, 'rgba(255, 190, 80, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(m(lx - 1.05), m(b.halfD + 0.05));
        ctx.lineTo(m(lx + 1.05), m(b.halfD + 0.05));
        ctx.lineTo(m(lx + 1.65), m(b.halfD + 3.4));
        ctx.lineTo(m(lx - 0.45), m(b.halfD + 3.4));
        ctx.closePath();
        ctx.fill();
      }
    } else if (b.archetype === 'workshop') {
      const g = ctx.createLinearGradient(0, m(b.halfD - 0.5), 0, m(b.halfD + 4.2));
      g.addColorStop(0, 'rgba(255, 216, 138, 0.48)');
      g.addColorStop(1, 'rgba(255, 200, 110, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(m(-b.halfW * 0.65), m(b.halfD - 0.2), m(b.halfW * 1.3), m(4.2));
    } else {
      const g = ctx.createLinearGradient(0, m(b.halfD), 0, m(b.halfD + 2.8));
      g.addColorStop(0, 'rgba(255, 210, 115, 0.52)');
      g.addColorStop(1, 'rgba(255, 196, 95, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(m(-b.halfW * 0.7), m(b.halfD), m(b.halfW * 1.4), m(2.8));
    }
    ctx.restore();
  }

  // М'які бурштинові кола світла під вигнутими вуличними ліхтарями
  for (const lm of layout.lamps) {
    if (Math.abs(lm.x) > viewHalfExtent + 16 || Math.abs(lm.z) > viewHalfExtent + 16) continue;
    const lx = lm.x + Math.sin(lm.yaw) * 1.3;
    const lz = lm.z + Math.cos(lm.yaw) * 1.3;
    const r = m(5.4);
    const rg = ctx.createRadialGradient(toX(lx), toY(lz), m(0.4), toX(lx), toY(lz), r);
    rg.addColorStop(0, 'rgba(255, 208, 112, 0.52)');
    rg.addColorStop(0.55, 'rgba(255, 192, 92, 0.18)');
    rg.addColorStop(1, 'rgba(255, 184, 80, 0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(toX(lx), toY(lz), r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function paintIllustrativePuddlesAndLeaves(
  ctx: CanvasRenderingContext2D,
  layout: CityDistrictLayout,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  rng: SeededRNG,
  viewHalfExtent: number,
  isHeroDetail: boolean
): void {
  for (let pi = 0; pi < layout.puddles.length; pi++) {
    const pu = layout.puddles[pi];
    if (Math.abs(pu.x) > viewHalfExtent + 12 || Math.abs(pu.z) > viewHalfExtent + 12) continue;

    ctx.save();
    // 1. Чітка фігурна індиго-основа калюжі без каламутного сірого ореолу (1:1 ілюстрація №1!)
    traceScallopedPuddle(ctx, toX(pu.x), toY(pu.z), m(pu.rx), m(pu.rz), pu.yaw, pi);
    ctx.fillStyle = '#243657';
    ctx.fill();

    // 3. Глибока ультрамариново-сланцева заливка з градієнтом неба всередині!
    ctx.save();
    ctx.clip();
    const pg = ctx.createLinearGradient(
      toX(pu.x - pu.rx),
      toY(pu.z - pu.rz),
      toX(pu.x + pu.rx),
      toY(pu.z + pu.rz)
    );
    pg.addColorStop(0, '#2c426b');
    pg.addColorStop(0.55, '#385280');
    pg.addColorStop(1, '#446194');
    ctx.fillStyle = pg;
    ctx.fillRect(toX(pu.x - pu.rx * 1.5), toY(pu.z - pu.rz * 1.5), m(pu.rx * 3), m(pu.rz * 3));

    // Якщо поруч теплі вікна раменної — малюємо вертикальні золоті відблиски вікон у воді (як біля раменної на кадрі №1!)
    if (pu.warmReflect) {
      const wg = ctx.createLinearGradient(toX(pu.x), toY(pu.z - pu.rz), toX(pu.x), toY(pu.z + pu.rz));
      wg.addColorStop(0, 'rgba(255, 212, 118, 0.82)');
      wg.addColorStop(0.7, 'rgba(235, 168, 76, 0.45)');
      wg.addColorStop(1, 'rgba(68, 97, 148, 0)');
      ctx.fillStyle = wg;
      ctx.fillRect(toX(pu.x - pu.rx * 0.45), toY(pu.z - pu.rz * 1.1), m(pu.rx * 0.38), m(pu.rz * 1.9));
      ctx.fillRect(toX(pu.x + pu.rx * 0.05), toY(pu.z - pu.rz * 1.1), m(pu.rx * 0.32), m(pu.rz * 1.6));
    }
    ctx.restore();

    // Тонкий темний обідок поверх краю калюжі
    traceScallopedPuddle(ctx, toX(pu.x), toY(pu.z), m(pu.rx), m(pu.rz), pu.yaw, pi);
    ctx.strokeStyle = '#1f2f4d';
    ctx.lineWidth = Math.max(1, m(0.09));
    ctx.stroke();

    // 4. Маленькі супутні краплі-калюжки поруч з основною калюжею (фірмова деталь кадру №1!)
    for (let d = 0; d < 3; d++) {
      const ang = pu.yaw + d * 2.1 + 0.4;
      const sx = pu.x + Math.cos(ang) * (pu.rx * 1.18 + 0.35);
      const sz = pu.z + Math.sin(ang) * (pu.rz * 1.18 + 0.35);
      ctx.beginPath();
      ctx.ellipse(toX(sx), toY(sz), m(0.42 - d * 0.08), m(0.26 - d * 0.04), ang, 0, Math.PI * 2);
      ctx.fillStyle = '#314973';
      ctx.fill();
      ctx.strokeStyle = '#203150';
      ctx.lineWidth = Math.max(0.8, m(0.06));
      ctx.stroke();
    }

    ctx.restore();
  }

  // 5. Маленькі мальовані осінні листочки (загострені овальні силуети, НЕ грубі квадрати!)
  if (isHeroDetail) {
    const leafColors = ['#df7b26', '#eb983b', '#c75c1a', '#f0ad48'];
    const mainVecs = layout.roads[0].points.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const mainCurve = new THREE.CatmullRomCurve3(mainVecs, true, 'catmullrom', 0.45);

    const drawLeaf = (wx: number, wz: number) => {
      if (Math.abs(wx) > viewHalfExtent || Math.abs(wz) > viewHalfExtent) return;
      const rot = rng.range(0, Math.PI * 2);
      const len = m(rng.range(0.18, 0.34));
      ctx.save();
      ctx.translate(toX(wx), toY(wz));
      ctx.rotate(rot);
      ctx.fillStyle = leafColors[rng.int(0, leafColors.length - 1)];
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -len * 0.65, len, 0);
      ctx.quadraticCurveTo(0, len * 0.65, -len, 0);
      ctx.fill();
      ctx.restore();
    };

    for (const pu of layout.puddles) {
      for (let k = 0; k < 7; k++) {
        drawLeaf(pu.x + rng.range(-pu.rx * 1.3, pu.rx * 1.3), pu.z + rng.range(-pu.rz * 1.3, pu.rz * 1.3));
      }
    }

    for (let i = 0; i < 190; i++) {
      const u = rng.next();
      const p = mainCurve.getPointAt(u);
      if (Math.abs(p.x) > viewHalfExtent || Math.abs(p.z) > viewHalfExtent) continue;
      const t = mainCurve.getTangentAt(u);
      const tLen = Math.hypot(t.x, t.z) || 1;
      const nx = t.z / tLen;
      const nz = -t.x / tLen;
      const side = rng.next() > 0.5 ? 1 : -1;
      const off = side * rng.range(4.2, 6.7);
      drawLeaf(p.x + nx * off, p.z + nz * off);
    }
  }
}

function paintFenceLadderShadows(
  ctx: CanvasRenderingContext2D,
  layout: CityDistrictLayout,
  toX: (wx: number) => number,
  toY: (wz: number) => number,
  m: (meters: number) => number,
  viewHalfExtent: number
): void {
  // Тінь-«драбинка» від білого штакетника на оливковому узбіччі (тонка деталь уздовж паркану на кадрі №1!)
  ctx.save();
  ctx.strokeStyle = 'rgba(34, 48, 26, 0.46)';
  ctx.lineWidth = Math.max(1, m(0.14));
  for (const fs of layout.fenceSpawns) {
    if (Math.abs(fs.x) > viewHalfExtent + 5 || Math.abs(fs.z) > viewHalfExtent + 5) continue;
    const c = Math.cos(fs.yaw);
    const s = Math.sin(fs.yaw);
    // Довга смужка тіні поперечини зміщена на захід (-X)
    ctx.beginPath();
    ctx.moveTo(toX(fs.x - s * 1.0 - 0.85), toY(fs.z - c * 1.0 + 0.25));
    ctx.lineTo(toX(fs.x + s * 1.0 - 0.85), toY(fs.z + c * 1.0 + 0.25));
    ctx.stroke();

    // Короткі зубчики тіней штахет
    for (const k of [-0.7, 0, 0.7]) {
      const px = fs.x + s * k;
      const pz = fs.z + c * k;
      ctx.beginPath();
      ctx.moveTo(toX(px), toY(pz));
      ctx.lineTo(toX(px - 0.95), toY(pz + 0.28));
      ctx.stroke();
    }
  }
  ctx.restore();
}

function traceScallopedPuddle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  yaw: number,
  seedIdx: number
): void {
  ctx.beginPath();
  const steps = 48;
  const phase = seedIdx * 1.63 + 0.4;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const lobe =
      1.0 +
      0.24 * Math.sin(a * 3 + phase) +
      0.16 * Math.cos(a * 5 - phase * 0.8) +
      0.09 * Math.sin(a * 7 + 1.3);
    const lx = Math.cos(a) * rx * lobe;
    const ly = Math.sin(a) * ry * lobe;
    const wx = cx + lx * Math.cos(-yaw) - ly * Math.sin(-yaw);
    const wy = cy + lx * Math.sin(-yaw) + ly * Math.cos(-yaw);
    if (i === 0) ctx.moveTo(wx, wy);
    else ctx.lineTo(wx, wy);
  }
  ctx.closePath();
}

function traceKidneyOrOval(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  yaw: number,
  kidney: boolean
): void {
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const lx = Math.cos(a) * rx;
    let ly = Math.sin(a) * ry;
    if (kidney) {
      ly += 0.26 * ry * (1.0 - (lx * lx) / Math.max(1, rx * rx));
    }
    const wx = cx + lx * Math.cos(-yaw) - ly * Math.sin(-yaw);
    const wy = cy + lx * Math.sin(-yaw) + ly * Math.cos(-yaw);
    if (i === 0) ctx.moveTo(wx, wy);
    else ctx.lineTo(wx, wy);
  }
  ctx.closePath();
}

function paintOrganicBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  yaw: number,
  color: string,
  alpha: number
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  traceKidneyOrOval(ctx, cx, cy, rx, ry, yaw, false);
  ctx.fill();
  ctx.restore();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function applySoftEdgeFeatherAlpha(ctx: CanvasRenderingContext2D, size: number, borderPx: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';

  // Горизонтальна маска прозорості країв
  const hGrad = ctx.createLinearGradient(0, 0, size, 0);
  const f = borderPx / size;
  hGrad.addColorStop(0, 'rgba(0,0,0,0)');
  hGrad.addColorStop(f, 'rgba(0,0,0,1)');
  hGrad.addColorStop(1 - f, 'rgba(0,0,0,1)');
  hGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, size, size);

  // Вертикальна маска прозорості країв
  const vGrad = ctx.createLinearGradient(0, 0, 0, size);
  vGrad.addColorStop(0, 'rgba(0,0,0,0)');
  vGrad.addColorStop(f, 'rgba(0,0,0,1)');
  vGrad.addColorStop(1 - f, 'rgba(0,0,0,1)');
  vGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, size, size);

  ctx.restore();
}
