import * as THREE from 'three';
import { SeededRNG } from '../core/rng';

export interface GouacheFoliageSprites {
  autumnTreeTex: THREE.CanvasTexture;
  pineTreeTex: THREE.CanvasTexture;
  willowTreeTex: THREE.CanvasTexture;
  bushTex: THREE.CanvasTexture;
}

/**
 * Створює високодеталізовані гуашеві ілюстрації дерев і кущів (512x512 із прозорістю alphaTest),
 * щоб замість грубих полігональних конусів і куль кожне дерево виглядало справжнім мальованим витвором
 * як осінні клени та темно-смарагдові сосни праворуч на ілюстрації №1!
 */
export function buildGouacheFoliageSprites(): GouacheFoliageSprites {
  return {
    autumnTreeTex: paintAutumnMapleTreeSprite(),
    pineTreeTex: paintLayeredForestPineSprite(),
    willowTreeTex: paintSwampWillowSprite(),
    bushTex: paintCozyCornerBushSprite(),
  };
}

function paintAutumnMapleTreeSprite(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(401);

  // 1. Стовбур і розлогі гілки з теплим освітленням ліворуч і темним контуром
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#241814';
  ctx.lineWidth = 34;
  ctx.beginPath();
  ctx.moveTo(256, 494);
  ctx.quadraticCurveTo(252, 390, 258, 295);
  ctx.stroke();

  ctx.strokeStyle = '#4a3124';
  ctx.lineWidth = 26;
  ctx.stroke();

  // Бічні гілки
  ctx.lineWidth = 15;
  ctx.strokeStyle = '#38241b';
  ctx.beginPath();
  ctx.moveTo(255, 365);
  ctx.quadraticCurveTo(205, 325, 175, 275);
  ctx.moveTo(258, 348);
  ctx.quadraticCurveTo(312, 310, 338, 260);
  ctx.stroke();

  // 2. Гуашева крона: від глибокої теракотової тіні внизу праворуч до яскравої вохри вгорі ліворуч!
  const puffs: [number, number, number, string][] = [
    // Нижній тіньовий контур-підкладка
    [256, 232, 148, '#2b1915'],
    [162, 252, 98, '#2b1915'],
    [348, 258, 96, '#2b1915'],
    [256, 138, 112, '#2b1915'],
    // Глибока осіння тінь (#8f3916)
    [282, 262, 118, '#8f3916'],
    [345, 258, 88, '#8c3715'],
    [182, 268, 86, '#9c4018'],
    // Основний теплий гарбузово-помаранчевий масив (#c9621e .. #db7626)
    [248, 224, 128, '#c9621e'],
    [162, 244, 88, '#d66f24'],
    [336, 242, 82, '#bd581b'],
    [256, 144, 104, '#da7627'],
    // Сонячні верхньо-ліві гуашеві мазки вохри (#eb8f34 .. #f5a947)
    [214, 176, 86, '#e88a31'],
    [152, 218, 62, '#eb9238'],
    [244, 116, 74, '#f09d3e'],
    [194, 132, 54, '#f5ab4b'],
  ];

  for (const [cx, cy, r, col] of puffs) {
    paintGouacheFoliageCluster(ctx, cx, cy, r, col, rng);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintLayeredForestPineSprite(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;

  // Стовбур сосни
  ctx.fillStyle = '#291c18';
  ctx.fillRect(240, 415, 32, 82);
  ctx.fillStyle = '#422d24';
  ctx.fillRect(244, 415, 14, 82);

  // Чотири мальовничі зубчасті яруси хвої (як високі темні ялини праворуч на ілюстрації №1!)
  const tiers: [number, number, number][] = [
    [360, 205, 165], // yBottom, halfWidth, height
    [285, 172, 152],
    [208, 136, 138],
    [135, 96, 118],
  ];

  for (const [yBot, hw, h] of tiers) {
    const yTop = yBot - h;

    // 1. Темний силуетний контур ярусу
    tracePineBoughPath(ctx, 256, yTop - 5, hw + 7, h + 10);
    ctx.fillStyle = '#14201b';
    ctx.fill();

    // 2. Базова глибока хвоя (#21362b -> #1a2b23)
    tracePineBoughPath(ctx, 256, yTop, hw, h);
    const grad = ctx.createLinearGradient(256 - hw, yTop, 256 + hw, yBot);
    grad.addColorStop(0, '#3e5c45'); // освітлений лівий схил!
    grad.addColorStop(0.48, '#294133');
    grad.addColorStop(1, '#1b2c24'); // глибока тінь справа!
    ctx.fillStyle = grad;
    ctx.fill();

    // 3. Світлі гуашеві мазки хвої на лівій сонячній грані
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#4e7052';
    ctx.globalAlpha = 0.58;
    ctx.beginPath();
    ctx.moveTo(256, yTop + 4);
    ctx.lineTo(256 - hw * 0.92, yBot - 8);
    ctx.lineTo(256 - hw * 0.18, yBot - 18);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintSwampWillowSprite(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(707);

  ctx.strokeStyle = '#2b241d';
  ctx.lineWidth = 30;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 494);
  ctx.quadraticCurveTo(236, 380, 262, 285);
  ctx.stroke();

  const puffs: [number, number, number, string][] = [
    [256, 236, 144, '#1d2922'],
    [168, 266, 96, '#1d2922'],
    [344, 268, 94, '#1d2922'],
    [276, 260, 118, '#324739'],
    [244, 216, 122, '#476149'],
    [168, 252, 86, '#526e50'],
    [336, 256, 82, '#3b5241'],
    [216, 174, 88, '#65825a'],
  ];
  for (const [cx, cy, r, col] of puffs) {
    paintGouacheFoliageCluster(ctx, cx, cy, r, col, rng);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintCozyCornerBushSprite(): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(909);

  // Мальовничі оливково-зелені кущі біля стін раменної та майстерні (як на ілюстрації №1!)
  const puffs: [number, number, number, string][] = [
    [128, 168, 78, '#233022'],
    [74, 182, 54, '#233022'],
    [182, 184, 52, '#233022'],
    [140, 176, 68, '#3e5434'],
    [76, 178, 48, '#4e693e'],
    [178, 180, 46, '#394f30'],
    [116, 152, 62, '#5d7a49'],
    [98, 138, 42, '#719158'],
  ];
  for (const [cx, cy, r, col] of puffs) {
    paintGouacheFoliageCluster(ctx, cx, cy, r, col, rng);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintGouacheFoliageCluster(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  rng: SeededRNG
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  const lobes = 14;
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const rad = radius * (0.86 + 0.18 * Math.sin(a * 3 + cx * 0.1) + (rng.next() - 0.5) * 0.08);
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad * 0.88;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function tracePineBoughPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  yTop: number,
  halfW: number,
  height: number
): void {
  const yBot = yTop + height;
  ctx.beginPath();
  ctx.moveTo(cx, yTop);
  // Лівий зубчастий край ялинової лапи
  ctx.quadraticCurveTo(cx - halfW * 0.42, yTop + height * 0.42, cx - halfW * 0.72, yTop + height * 0.56);
  ctx.lineTo(cx - halfW * 0.54, yTop + height * 0.58);
  ctx.quadraticCurveTo(cx - halfW * 0.82, yTop + height * 0.82, cx - halfW, yBot - 10);
  // Хвилястий нижній край ярусу з провислими лапами хвої
  ctx.quadraticCurveTo(cx - halfW * 0.55, yBot + 14, cx - halfW * 0.22, yBot - 4);
  ctx.quadraticCurveTo(cx, yBot + 18, cx + halfW * 0.24, yBot - 4);
  ctx.quadraticCurveTo(cx + halfW * 0.58, yBot + 14, cx + halfW, yBot - 10);
  // Правий зубчастий край
  ctx.quadraticCurveTo(cx + halfW * 0.82, yTop + height * 0.82, cx + halfW * 0.54, yTop + height * 0.58);
  ctx.lineTo(cx + halfW * 0.72, yTop + height * 0.56);
  ctx.quadraticCurveTo(cx + halfW * 0.42, yTop + height * 0.42, cx, yTop);
  ctx.closePath();
}
