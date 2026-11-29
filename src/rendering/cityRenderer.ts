import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRNG } from '../core/rng';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { CityDistrictLayout, TreeSpawn } from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { DeformableTerrainSystem } from './deformableTerrain';

function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv') && pos) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  return g;
}

function makeMergedMesh(
  geos: THREE.BufferGeometry[],
  mat: THREE.Material,
  castShadow = false,
  receiveShadow = false
): THREE.Mesh | null {
  if (geos.length === 0) return null;
  const normalized = geos.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of geos) g.dispose();
  for (const ng of normalized) ng.dispose();
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/**
 * Пористий, пухнастий 3D скандинавський ліс (НУЛЬ суцільних конусів-парасольок і НУЛЬ світящих кубиків!):
 * - Кожна смерека складається з 22 вигнутих ажурних гілок-лап із фрактальною текстурою хвої та інею (alphaTest),
 *   крізь які м'яко проглядає сніг та імла!
 * - Між смереками вплетені ажурні засніжені крони зимових беріз і модрин (як у нижньому лівому кутку фото референсу!).
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  public meetCarsGroup = new THREE.Group();
  public readonly terrain = new DeformableTerrainSystem();

  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, _propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    this.group.add(this.terrain.group);
    this.buildFeatheryNordicForest(layout);
    this.buildSubtleHighwayGuardrails();
    this.group.add(this.meetCarsGroup);
    this.applyWeather(initialWeather);
  }

  private buildFeatheryNordicForest(layout: CityDistrictLayout): void {
    const pines: TreeSpawn[] = [];
    const twigs: TreeSpawn[] = [];
    for (const tr of layout.trees) {
      if (tr.kind === 'willow') twigs.push(tr);
      else pines.push(tr);
    }

    const spruceTex = createFeatherySpruceBoughTexture();
    const twigTex = createFrostedWinterTwigTexture();

    const makeFoliageMat = (tex: THREE.CanvasTexture) => {
      // Використовуємо м'яку ізотропну нічну модель освітлення крони без різкого однобічного затінення плоских карток
      // (щоб кожна смерека читалась як пухнаста об'ємна снігова розетка #141e2b -> #364f6e 1:1 як на фото!)
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        vertexColors: true,
        alphaTest: 0.34,
        side: THREE.DoubleSide,
        fog: true,
      });

      const u = this.terrain.shaderUniforms;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCarPos = u.uCarPos;
        shader.uniforms.uCarFwd = u.uCarFwd;
        shader.uniforms.uCarRight = u.uCarRight;
        shader.uniforms.uHeadlightPower = u.uHeadlightPower;
        shader.uniforms.uBrakePower = u.uBrakePower;

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vTreeWorldPos;`
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            vec4 twp = vec4( transformed, 1.0 );
            #ifdef USE_INSTANCING
              twp = instanceMatrix * twp;
            #endif
            twp = modelMatrix * twp;
            vTreeWorldPos = twp.xyz;`
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform vec3 uCarPos;
            uniform vec2 uCarFwd;
            uniform vec2 uCarRight;
            uniform float uHeadlightPower;
            uniform float uBrakePower;
            varying vec3 vTreeWorldPos;`
          )
          .replace(
            '#include <dithering_fragment>',
            `
            vec2 relT = vTreeWorldPos.xz - uCarPos.xz;
            float alongT = dot(relT, uCarFwd);
            float acrossT = abs(dot(relT, uCarRight));
            // Делікатний золотистий відблиск фар ЛИШЕ на перших придорожніх лапах ялин біля самої снігової бровки (як на фото!)
            if (alongT > 2.0 && alongT < 36.0 && vTreeWorldPos.y < uCarPos.y + 3.4) {
              float edgeMask = exp(-pow(acrossT / (2.75 + alongT * 0.09), 3.4) * 2.1);
              float distMask = exp(-alongT * 0.065) * smoothstep(2.0, 7.0, alongT);
              float heightMask = 1.0 - smoothstep(0.4, 3.2, vTreeWorldPos.y - uCarPos.y);
              gl_FragColor.rgb += vec3(0.32, 0.21, 0.11) * edgeMask * distMask * heightMask * uHeadlightPower;
            }
            #include <dithering_fragment>`
          );
      };
      return mat;
    };

    const rng = new SeededRNG(31415);
    const colTint = new THREE.Color();

    if (pines.length > 0) {
      const spruceGeo = buildFeathery3DSpruceGeometry();
      const spruceMat = makeFoliageMat(spruceTex);
      const spruceInst = new THREE.InstancedMesh(spruceGeo, spruceMat, pines.length);
      spruceInst.frustumCulled = false;

      for (let i = 0; i < pines.length; i++) {
        const tr = pines[i];
        const groundH = this.terrain.sampleAt(tr.x, tr.z).baseHeight;
        const wScale = tr.scale * rng.range(0.88, 1.14);
        const hScale = tr.scale * rng.range(0.94, 1.26);

        this.dummy.position.set(tr.x, groundH - 0.12, tr.z);
        this.dummy.rotation.set(rng.range(-0.03, 0.03), rng.range(0, Math.PI * 2), rng.range(-0.03, 0.03));
        this.dummy.scale.set(wScale, hScale, wScale);
        this.dummy.updateMatrix();
        spruceInst.setMatrixAt(i, this.dummy.matrix);

        const shade = rng.range(0.36, 0.68);
        colTint.setRGB(shade * 0.86, shade * 0.96, shade * 1.08);
        spruceInst.setColorAt(i, colTint);
      }
      spruceInst.instanceMatrix.needsUpdate = true;
      if (spruceInst.instanceColor) spruceInst.instanceColor.needsUpdate = true;
      this.group.add(spruceInst);
    }

    if (twigs.length > 0) {
      const twigGeo = buildFrostedBirchCrownGeometry();
      const twigMat = makeFoliageMat(twigTex);
      const twigInst = new THREE.InstancedMesh(twigGeo, twigMat, twigs.length);
      twigInst.frustumCulled = false;

      for (let i = 0; i < twigs.length; i++) {
        const tr = twigs[i];
        const groundH = this.terrain.sampleAt(tr.x, tr.z).baseHeight;
        const sc = tr.scale * rng.range(0.90, 1.22);

        this.dummy.position.set(tr.x, groundH - 0.10, tr.z);
        this.dummy.rotation.set(rng.range(-0.05, 0.05), rng.range(0, Math.PI * 2), rng.range(-0.05, 0.05));
        this.dummy.scale.setScalar(sc);
        this.dummy.updateMatrix();
        twigInst.setMatrixAt(i, this.dummy.matrix);

        const shade = rng.range(0.38, 0.66);
        colTint.setRGB(shade * 0.90, shade * 0.98, shade * 1.08);
        twigInst.setColorAt(i, colTint);
      }
      twigInst.instanceMatrix.needsUpdate = true;
      if (twigInst.instanceColor) twigInst.instanceColor.needsUpdate = true;
      this.group.add(twigInst);
    }
  }

  private buildSubtleHighwayGuardrails(): void {
    const steelGeos: THREE.BufferGeometry[] = [];
    const pts = this.terrain.loopSamples;

    for (let i = 0; i < pts.length; i += 14) {
      const p = pts[i];
      const pNext = pts[(i + 14) % pts.length];
      const nx = -p.tz;
      const nz = p.tx;

      // Стриманий сталевий відбійник тільки на зовнішній дузі швидкісного асфальтового шосе
      if (p.asphaltWeight > 0.65) {
        const side = -1;
        const off = p.halfWidth + 0.55;
        const gx1 = p.x + nx * side * off;
        const gz1 = p.z + nz * side * off;
        const nx2 = -pNext.tz;
        const nz2 = pNext.tx;
        const gx2 = pNext.x + nx2 * side * off;
        const gz2 = pNext.z + nz2 * side * off;
        const segLen = Math.hypot(gx2 - gx1, gz2 - gz1);

        if (segLen > 0.05 && segLen < 12) {
          const gh = this.terrain.sampleAt((gx1 + gx2) * 0.5, (gz1 + gz2) * 0.5).baseHeight;
          const yaw = Math.atan2(gx2 - gx1, gz2 - gz1);
          const beam = new THREE.BoxGeometry(0.10, 0.28, segLen + 0.14);
          beam.rotateY(yaw);
          beam.translate((gx1 + gx2) * 0.5, gh + 0.52, (gz1 + gz2) * 0.5);
          steelGeos.push(beam);

          const post = new THREE.BoxGeometry(0.08, 0.64, 0.08);
          post.translate(gx1, gh + 0.32, gz1);
          steelGeos.push(post);
        }
      }
    }

    const mSteel = makeMergedMesh(steelGeos, new THREE.MeshStandardMaterial({ color: 0x3b4959, roughness: 0.52, metalness: 0.45 }));
    if (mSteel) this.group.add(mSteel);
  }

  applyWeather(_weather: WeatherPreset): void {}

  syncProps(_propsSystem: PropsPhysicsSystem): void {}

  updateTimeAndCar(
    _elapsed: number,
    _carX: number,
    _carZ: number,
    _carYaw: number,
    _neonHex = 0x000000,
    _neonStrength = 0,
    _camera?: THREE.Camera
  ): void {}
}

/**
 * Будує пористу 3D ялину з 22 вигнутих гілок-лап (PlaneGeometry картки, розгорнуті віялом у 6 ярусів + хрестова верхівка):
 * зверху під 52° і збоку під 20° виглядає як пухнаста ажурна жива хвоя, а НЕ суцільний пластиковий конус!
 */
function buildFeathery3DSpruceGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = new SeededRNG(5051);

  const tagColors = (geo: THREE.BufferGeometry, innerShade: number, outerShade: number) => {
    const g = normalizeForMerge(geo);
    geo.dispose();
    const uv = g.getAttribute('uv');
    const cols = new Float32Array(uv.count * 3);
    for (let i = 0; i < uv.count; i++) {
      const v = Math.max(0, Math.min(1, uv.getY(i))); // 0 = глибина біля стовбура, 1 = засніжений кінчик лапи!
      const s = innerShade + (outerShade - innerShade) * Math.pow(v, 0.85);
      cols[i * 3] = s * 0.88;
      cols[i * 3 + 1] = s * 0.96;
      cols[i * 3 + 2] = s * 1.08;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return g;
  };

  // Прихований темний стовбур усередині густої хвої (гілки починаються від самого снігу y=0.38 м — нуль «голих ніжок»!)
  const trunk = new THREE.CylinderGeometry(0.04, 0.13, 8.6, 6);
  trunk.translate(0, 4.3, 0);
  const tNorm = normalizeForMerge(trunk);
  trunk.dispose();
  const tPos = tNorm.getAttribute('position');
  const tCols = new Float32Array(tPos.count * 3);
  for (let i = 0; i < tPos.count; i++) {
    tCols[i * 3] = 0.05;
    tCols[i * 3 + 1] = 0.07;
    tCols[i * 3 + 2] = 0.10;
  }
  tNorm.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
  parts.push(tNorm);

  // 9 щільних конічних ярусів від самого снігу до гострої верхівки (стрункий бореальний силует як на фото референсу!)
  const whorls = [
    { y: 0.42, len: 1.62, wid: 1.38, count: 6, droop: 0.28 },
    { y: 1.32, len: 1.56, wid: 1.32, count: 6, droop: 0.27 },
    { y: 2.25, len: 1.44, wid: 1.24, count: 6, droop: 0.25 },
    { y: 3.20, len: 1.30, wid: 1.14, count: 5, droop: 0.23 },
    { y: 4.18, len: 1.15, wid: 1.02, count: 5, droop: 0.21 },
    { y: 5.15, len: 0.98, wid: 0.90, count: 5, droop: 0.18 },
    { y: 6.12, len: 0.80, wid: 0.76, count: 4, droop: 0.16 },
    { y: 7.08, len: 0.62, wid: 0.60, count: 4, droop: 0.13 },
    { y: 8.02, len: 0.42, wid: 0.44, count: 3, droop: 0.10 },
  ];

  for (let wi = 0; wi < whorls.length; wi++) {
    const w = whorls[wi];
    const heightLight = 0.62 + (wi / (whorls.length - 1)) * 0.42;
    const baseRot = wi * 0.83;

    for (let bi = 0; bi < w.count; bi++) {
      const yaw = baseRot + (bi / w.count) * Math.PI * 2 + rng.range(-0.20, 0.20);
      const bLen = w.len * rng.range(0.88, 1.14);
      const bWid = w.wid * rng.range(0.88, 1.12);

      const card = new THREE.PlaneGeometry(bWid, bLen, 2, 2);
      const pos = card.getAttribute('position');
      for (let k = 0; k < pos.count; k++) {
        const px = pos.getX(k);
        const py = pos.getY(k);
        // Жорсткий clamp [0..1] гарантує 0.0% шансів NaN у Math.pow на межі IEEE-754!
        const v = Math.max(0, Math.min(1, (py + bLen * 0.5) / Math.max(0.001, bLen)));
        const archZ = -Math.pow(v, 1.65) * bLen * w.droop - (px * px) * 0.12;
        pos.setXYZ(k, px, v * bLen, archZ);
      }
      card.computeVertexNormals();
      // Природний спадаючий кут засніжених ялинових лап (~58° від вертикалі) перекриває всі яруси черепицею без «драбинки»!
      card.rotateX(Math.PI * 0.34 + rng.range(-0.05, 0.05));
      card.rotateY(yaw);
      card.translate(0, w.y + rng.range(-0.28, 0.28), 0);

      parts.push(tagColors(card, 0.20 * heightLight, 0.88 * heightLight));
    }
  }

  const merged = mergeGeometries(parts, false)!;
  merged.computeBoundingSphere();
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Ажурна засніжена крона зимової берези / модрини (перехрещені гіллясті віяла тонких засніжених гілочок, як у лівому нижньому кутку фото!)
 */
function buildFrostedBirchCrownGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = new SeededRNG(8123);

  for (let i = 0; i < 7; i++) {
    const yaw = (i / 7) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const card = new THREE.PlaneGeometry(2.6, 3.2, 1, 2);
    card.translate(0, 1.6, 0);
    card.rotateX(0.38 + rng.range(-0.1, 0.12));
    card.rotateY(yaw);
    card.translate(0, 1.4 + (i % 3) * 0.95, 0);

    const g = normalizeForMerge(card);
    card.dispose();
    const uv = g.getAttribute('uv');
    const cols = new Float32Array(uv.count * 3);
    for (let k = 0; k < uv.count; k++) {
      const v = uv.getY(k);
      const s = 0.60 + v * 0.45;
      cols[k * 3] = s;
      cols[k * 3 + 1] = s;
      cols[k * 3 + 2] = s;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(g);
  }

  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Процедурна 256x256 фрактальна текстура пухнастої засніженої ялинової лапи (сотні тонких хвоїнок і грудочок інею в палітрі #1b2838..#425b78!)
 */
function createFeatherySpruceBoughTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(2026);

  ctx.clearRect(0, 0, 256, 256);
  ctx.lineCap = 'round';

  // Малюємо центральну вісь гілки та розгалужені бічні пагони з густими хвоїнками (y=250 біля стовбура -> y=16 кінчик лапи!)
  const drawNeedleCluster = (cx: number, cy: number, len: number, baseAng: number, frostMix: number) => {
    for (let n = 0; n < 10; n++) {
      const a = baseAng + rng.range(-0.66, 0.66);
      const l = len * rng.range(0.62, 1.15);
      // Глибока темно-сланцева хвоя біля основи (#131c28) -> припилений снігово-синій іній на кінчиках (#2d435c..#3f5a78)
      const r = Math.round(18 + frostMix * 32 + rng.range(-3, 5));
      const g = Math.round(28 + frostMix * 46 + rng.range(-3, 6));
      const b = Math.round(40 + frostMix * 62 + rng.range(-3, 8));
      ctx.strokeStyle = `rgba(${r},${g},${b},0.96)`;
      ctx.lineWidth = rng.range(2.2, 3.8);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
      ctx.stroke();
    }
  };

  // Головні віялоподібні пагони лапи
  const shoots = [-0.52, -0.26, 0.0, 0.26, 0.52];
  for (const shAng of shoots) {
    const startX = 128 + shAng * 32;
    const startY = 248;
    const shootLen = shAng === 0 ? 218 : Math.abs(shAng) < 0.3 ? 195 : 162;
    const dir = -Math.PI * 0.5 + shAng * 0.85;

    for (let step = 0; step <= 18; step++) {
      const t = step / 18;
      const px = startX + Math.cos(dir) * (t * shootLen);
      const py = startY + Math.sin(dir) * (t * shootLen);
      const frost = Math.pow(t, 0.80);
      drawNeedleCluster(px, py, (1.0 - t * 0.42) * 30, dir + 0.55, frost * 0.92);
      drawNeedleCluster(px, py, (1.0 - t * 0.42) * 30, dir - 0.55, frost * 0.92);
    }
  }

  // Пухнасті шапки нічного снігу на ялинових лапах (#2f4661 -> #4b688a — точна палітра снігу на кронах із референсу!)
  for (let p = 0; p < 110; p++) {
    const t = rng.range(0.22, 0.95);
    const spread = (1.0 - Math.abs(t - 0.50) * 1.12) * 90;
    const fx = 128 + rng.range(-spread, spread);
    const fy = 244 - t * 214;
    const rad = rng.range(4.0, 10.5);
    ctx.fillStyle = `rgba(${Math.round(44 + t * 30)}, ${Math.round(64 + t * 40)}, ${Math.round(88 + t * 50)}, ${rng.range(0.50, 0.88)})`;
    ctx.beginPath();
    ctx.arc(fx, fy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Процедурна 256x256 текстура тонких розгалужених засніжених гілочок зимового листяного підліску (1:1 кути фото!)
 */
function createFrostedWinterTwigTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(731);

  ctx.clearRect(0, 0, 256, 256);
  ctx.lineCap = 'round';

  const branch = (x: number, y: number, len: number, ang: number, depth: number) => {
    if (depth <= 0 || len < 6) return;
    const nx = x + Math.cos(ang) * len;
    const ny = y + Math.sin(ang) * len;
    const frost = (5 - depth) / 4;
    ctx.strokeStyle = `rgba(${Math.round(46 + frost * 38)}, ${Math.round(64 + frost * 46)}, ${Math.round(86 + frost * 56)}, 0.92)`;
    ctx.lineWidth = Math.max(1.6, depth * 1.35);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(nx, ny);
    ctx.stroke();

    branch(nx, ny, len * rng.range(0.66, 0.80), ang - rng.range(0.24, 0.48), depth - 1);
    branch(nx, ny, len * rng.range(0.66, 0.80), ang + rng.range(0.24, 0.48), depth - 1);
  };

  branch(128, 250, 56, -Math.PI * 0.5 - 0.12, 5);
  branch(128, 250, 52, -Math.PI * 0.5 + 0.18, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createRadialGlowTexture(hexColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, hexColor);
  grad.addColorStop(0.38, hexColor + '55');
  grad.addColorStop(1, '#00000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
