import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRNG } from '../core/rng';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { createDefaultTuning } from '../vehicles/carCatalog';
import {
  CityDistrictLayout,
  OrientedBuilding,
  sampleSplinePoints,
  TreeSpawn,
} from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { buildGouacheFoliageSprites } from './gouacheFoliage';
import { createGouacheMaterial, SHARED_WARM_LIGHTS_UNIFORM } from './gouacheShader';
import { buildGouacheGroundTextures } from './gouacheWorldCanvas';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv') && pos) {
    const uvs = new Float32Array(pos.count * 2);
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  if (g.getAttribute('color')) {
    g.deleteAttribute('color');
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

interface WarmLightAnchor {
  x: number;
  y: number;
  z: number;
  color: number;
  intensity: number;
}

interface BillboardTreeInstance {
  x: number;
  z: number;
  scale: number;
}

/**
 * Повністю перероблений рендерер світу у гуашевому стилі №1 із душею «Форсажу» та Tokyo Drift:
 * - Дворівневе мальоване гуашеве полотно землі й кривих доріг (4096x4096 Hero + 2048x2048 Region) — НУЛЬ прямих ліній-штрихкодів,
 *   НУЛЬ гострих кутів тротуарів поверх дороги, органічні індиго-калюжі з контекстним відбиттям вікон!
 * - Чотири динамічні гарячі натрієво-бурштинові PointLight ліхтарів і гаража, що реально освітлюють лак машини під час проїзду!
 * - Жива вулична автокультура: відкритий бокс майстерні з підйомником, банерами HKS/ADVAN/NOS, вендинговими автоматами,
 *   припаркованими машинами тусовки з неоном, бетонними стовпами Denchū з павутинням дротів, сталевими відбійниками Touge та дзеркалами поворотів!
 * - Мальовані гуашеві крони осінніх дерев, ялин і кущів замість полігональних конусів і кульок!
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  public meetCarsGroup = new THREE.Group();

  private regionalGroundMat: THREE.MeshLambertMaterial;
  private heroGroundMat: THREE.MeshLambertMaterial;
  private coneInstanced: THREE.InstancedMesh;
  private barrierInstanced: THREE.InstancedMesh;
  private fenceInstanced: THREE.InstancedMesh;

  // Мальовані 2.5D дерева й кущі (плавно орієнтуються до азимуту камери!)
  private autumnTreeInst: THREE.InstancedMesh | null = null;
  private pineTreeInst: THREE.InstancedMesh | null = null;
  private willowTreeInst: THREE.InstancedMesh | null = null;
  private bushInst: THREE.InstancedMesh | null = null;
  private autumnTreeList: BillboardTreeInstance[] = [];
  private pineTreeList: BillboardTreeInstance[] = [];
  private willowTreeList: BillboardTreeInstance[] = [];
  private bushList: BillboardTreeInstance[] = [];
  private lastBillboardYaw = -999;

  private warmLightAnchors: WarmLightAnchor[] = [];

  private meetCarsBuilt: BuiltStyledCar[] = [];
  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    const isMobile =
      window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;

    // 1. ГУАШЕВЕ ПОЛОТНО ЗЕМЛІ Й КРИВИХ ДОРІГ В ОДИН НЕПРОЗОРИЙ ПРОХІД (НУЛЬ OVERDRAW!):
    const { regionalMap, heroCloseMap, heroExtent } = buildGouacheGroundTextures(layout, isMobile);

    const outerSkirt = new THREE.Mesh(
      new THREE.PlaneGeometry(1100, 1100).rotateX(-Math.PI / 2),
      createGouacheMaterial({ color: 0x30422b })
    );
    outerSkirt.position.y = -0.05;
    this.group.add(outerSkirt);

    this.regionalGroundMat = createGouacheMaterial({ map: regionalMap });
    const regRingGeo = buildOuterRingGroundGeo(layout.halfExtent, heroExtent);
    const regMesh = new THREE.Mesh(regRingGeo, this.regionalGroundMat);
    regMesh.receiveShadow = true;
    this.group.add(regMesh);

    const heroSpan = heroExtent * 2;
    this.heroGroundMat = createGouacheMaterial({ map: heroCloseMap });
    const heroMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(heroSpan, heroSpan).rotateX(-Math.PI / 2),
      this.heroGroundMat
    );
    heroMesh.receiveShadow = true;
    this.group.add(heroMesh);

    // 2. АРХІТЕКТУРА ТЮНІНГ-ХАБУ ХАНА/ТОРЕТТО, РАМЕННОЇ, МІСТА + АВТОМАТИ З НАПОЯМИ ТА СТОПКИ КОЛІС
    this.buildGouacheArchitectureAndWorkshop(layout);

    // 3. ІНФРАСТРУКТУРА ЯПОНСЬКОГО TOUGE & STREET MEET
    this.buildTougeInfrastructureAndRamps(layout);

    // 4. ЖИВА ТУСОВКА СТИЛІЗОВАНИХ МАШИН З УВІМКНЕНИМ НЕОНОМ ТА ГАБАРИТАМИ БІЛЯ МАЙСТЕРНІ Й У МІСТІ!
    this.buildStreetMeetCars(layout);

    // 5. МАЛЬОВАНІ ГУАШЕВІ КРОНИ ДЕРЕВ І КУЩІВ
    this.buildGouacheTreesAndBushes(layout);

    // 7. ІНТЕРАКТИВНІ ФІЗИЧНІ ПРОПСИ: ПРОБИВНИЙ ПАРКАН ГОЛЬФ-КЛУБУ, КОНУСИ ТА БАР'ЄРИ
    const coneCount = propsSystem.props.filter((p) => p.kind === 'cone').length;
    const barrierCount = propsSystem.props.filter((p) => p.kind === 'barrier').length;
    const fenceCount = propsSystem.props.filter((p) => p.kind === 'picket_fence').length;

    const coneGeo = buildTrafficConeGeo();
    this.coneInstanced = new THREE.InstancedMesh(
      coneGeo,
      createGouacheMaterial({ color: 0xf05a24, roughness: 0.58 }),
      Math.max(1, coneCount)
    );
    this.coneInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coneInstanced.castShadow = true;
    this.group.add(this.coneInstanced);

    const barGeo = new THREE.BoxGeometry(1.5, 0.68, 0.38);
    barGeo.translate(0, 0.34, 0);
    this.barrierInstanced = new THREE.InstancedMesh(
      barGeo,
      createGouacheMaterial({ color: 0xe07422, roughness: 0.68 }),
      Math.max(1, barrierCount)
    );
    this.barrierInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barrierInstanced.castShadow = true;
    this.group.add(this.barrierInstanced);

    const fenceGeo = buildBoldPicketFenceGeo();
    this.fenceInstanced = new THREE.InstancedMesh(
      fenceGeo,
      createGouacheMaterial({ color: 0xf1f5f9, roughness: 0.70, heightAo: true }),
      Math.max(1, fenceCount)
    );
    this.fenceInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fenceInstanced.castShadow = true;
    this.fenceInstanced.receiveShadow = true;
    this.group.add(this.fenceInstanced);

    this.applyWeather(initialWeather);
    propsSystem.dirtyMatrices = true;
    this.syncProps(propsSystem);
    this.syncBillboardYaw(0);
  }

  private buildGouacheArchitectureAndWorkshop(layout: CityDistrictLayout): void {
    const plasterWallGeos: THREE.BufferGeometry[] = [];
    const cedarWallGeos: THREE.BufferGeometry[] = [];
    const wainscotSlateGeos: THREE.BufferGeometry[] = [];
    const roofSlateGeos: THREE.BufferGeometry[] = [];
    const creamTrimGeos: THREE.BufferGeometry[] = [];
    const darkMetalGeos: THREE.BufferGeometry[] = [];
    const chromeRimGeos: THREE.BufferGeometry[] = [];
    const warmWindowGeos: THREE.BufferGeometry[] = [];
    const ramenSignGeos: THREE.BufferGeometry[] = [];
    const tunerBannerGeos: THREE.BufferGeometry[] = [];
    const norenIndigoGeos: THREE.BufferGeometry[] = [];
    const redToolGeos: THREE.BufferGeometry[] = [];
    const blueToolGeos: THREE.BufferGeometry[] = [];
    const vendingCyanGeos: THREE.BufferGeometry[] = [];
    const lanternBulbGeos: THREE.BufferGeometry[] = [];
    const outlineHullGeos: THREE.BufferGeometry[] = [];

    const m4 = new THREE.Matrix4();
    const rotM = new THREE.Matrix4();

    const pushLocal = (
      list: THREE.BufferGeometry[],
      geo: THREE.BufferGeometry,
      b: OrientedBuilding,
      lx: number,
      ly: number,
      lz: number,
      extraYaw = 0
    ) => {
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      const wx = b.cx + lx * c + lz * s;
      const wz = b.cz - lx * s + lz * c;
      rotM.makeRotationY(b.yaw + extraYaw);
      m4.copy(rotM).setPosition(wx, ly, wz);
      geo.applyMatrix4(m4);
      list.push(geo);
    };

    const toWorldPos = (b: OrientedBuilding, lx: number, lz: number) => {
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      return {
        x: b.cx + lx * c + lz * s,
        z: b.cz - lx * s + lz * c,
      };
    };

    for (const b of layout.buildings) {
      const W = b.halfW * 2;
      const D = b.halfD * 2;
      const H = b.height;
      const baseY = 0.08;

      if (b.archetype === 'workshop') {
        // ВІДКРИТИЙ ТЮНІНГ-ГАРАЖ ТОРЕТТО / ХАНА:
        // Справжня порожнина боксу, двостійковий червоний підйомник, візки Snap-on, банери HKS/ADVAN/NOS,
        // підняті секційні ролети, вентиляційні жалюзі фронтону, стопки коліс на дисках та світні автомати з напоями!
        const wallT = 0.48;
        const bayW = W * 0.74;
        const pillarW = (W - bayW) * 0.5;
        const bayH = H * 0.82;

        // Внутрішні затінені стіни порожнини боксу (глибокий сланець, щоб червоні й сині візки Snap-on чітко світилися на їхньому тлі!)
        pushLocal(wainscotSlateGeos, new THREE.BoxGeometry(W - 0.1, H, wallT), b, 0, baseY + H * 0.5, -b.halfD + wallT * 0.5);
        pushLocal(plasterWallGeos, new THREE.BoxGeometry(wallT, H, D), b, -b.halfW + wallT * 0.5, baseY + H * 0.5, 0);
        pushLocal(plasterWallGeos, new THREE.BoxGeometry(wallT, H, D), b, b.halfW - wallT * 0.5, baseY + H * 0.5, 0);

        pushLocal(plasterWallGeos, new THREE.BoxGeometry(pillarW, H, wallT), b, -b.halfW + pillarW * 0.5, baseY + H * 0.5, b.halfD - wallT * 0.5);
        pushLocal(plasterWallGeos, new THREE.BoxGeometry(pillarW, H, wallT), b, b.halfW - pillarW * 0.5, baseY + H * 0.5, b.halfD - wallT * 0.5);
        pushLocal(plasterWallGeos, new THREE.BoxGeometry(bayW, H - bayH, wallT), b, 0, baseY + bayH + (H - bayH) * 0.5, b.halfD - wallT * 0.5);

        // Сланцевий цоколь пілонів + металева ролета воріт зверху прорізу
        pushLocal(wainscotSlateGeos, new THREE.BoxGeometry(pillarW + 0.06, 0.92, wallT + 0.06), b, -b.halfW + pillarW * 0.5, baseY + 0.46, b.halfD - wallT * 0.5);
        pushLocal(wainscotSlateGeos, new THREE.BoxGeometry(pillarW + 0.06, 0.92, wallT + 0.06), b, b.halfW - pillarW * 0.5, baseY + 0.46, b.halfD - wallT * 0.5);
        pushLocal(wainscotSlateGeos, new THREE.BoxGeometry(bayW - 0.08, 0.28, 0.28), b, 0, baseY + bayH - 0.12, b.halfD - 0.25);

        // Електрощиток на лівому пілоні (деталь із референсу №1!)
        pushLocal(creamTrimGeos, new THREE.BoxGeometry(0.12, 0.68, 0.46), b, -b.halfW - 0.04, baseY + 1.85, b.halfD - 1.3);

        // Сіро-блакитна бетонна підлога всередині боксу (як у відкритому гаражі на ілюстрації №1!)
        pushLocal(wainscotSlateGeos, new THREE.BoxGeometry(W - 0.35, 0.08, D + 0.4), b, 0, baseY + 0.04, 0.15);

        // Червоний двостійковий автопідйомник у глибині гаража
        pushLocal(redToolGeos, new THREE.BoxGeometry(0.28, 2.95, 0.28), b, -2.35, baseY + 1.50, 0.65);
        pushLocal(redToolGeos, new THREE.BoxGeometry(0.28, 2.95, 0.28), b, 2.35, baseY + 1.50, 0.65);

        // Червоний і синій інструментальні візки Snap-on зі сріблястими ручками шухляд ПРЯМО В ОСВІТЛЕНОМУ ПРОРІЗІ БОКСУ (1:1 кадр №1!)
        pushLocal(redToolGeos, new THREE.BoxGeometry(1.55, 1.42, 0.86), b, -0.55, baseY + 0.75, 2.05);
        pushLocal(blueToolGeos, new THREE.BoxGeometry(1.68, 1.48, 0.86), b, 1.35, baseY + 0.78, 2.25);
        for (let dr = 0; dr < 4; dr++) {
          pushLocal(chromeRimGeos, new THREE.BoxGeometry(1.30, 0.055, 0.06), b, -0.55, baseY + 0.38 + dr * 0.27, 2.50);
          pushLocal(chromeRimGeos, new THREE.BoxGeometry(1.42, 0.055, 0.06), b, 1.35, baseY + 0.38 + dr * 0.27, 2.70);
        }

        // Пневмошланг компресора на бетонній підлозі перед візками (деталь з кадру №1!)
        const hose = new THREE.TorusGeometry(0.62, 0.035, 6, 16, Math.PI * 1.35);
        hose.rotateX(Math.PI * 0.5);
        pushLocal(darkMetalGeos, hose, b, 0.85, baseY + 0.10, 3.25, 0.4);

        // Банери тюнінг-брендів (HKS / ADVAN / NOS) на задній стіні боксу та над воротами!
        pushLocal(tunerBannerGeos, new THREE.BoxGeometry(4.2, 1.05, 0.06), b, 0, baseY + 2.55, -b.halfD + 0.62);
        pushLocal(tunerBannerGeos, new THREE.BoxGeometry(3.4, 0.62, 0.08), b, 0, baseY + bayH + 0.48, b.halfD + 0.03);

        // Тепла лампа під стелею боксу + реєструємо реальний якір теплого світла боксу!
        pushLocal(lanternBulbGeos, new THREE.BoxGeometry(3.2, 0.14, 0.55), b, 0, baseY + bayH - 0.08, 0.4);
        const bayLightPos = toWorldPos(b, 0, b.halfD - 0.2);
        this.warmLightAnchors.push({
          x: bayLightPos.x,
          y: 3.1,
          z: bayLightPos.z,
          color: 0xffb347,
          intensity: 34,
        });

        // Стопки гоночних коліс із промальованими сріблястими дисками біля входу!
        for (let st = 0; st < 3; st++) {
          const tCyl = new THREE.CylinderGeometry(0.42, 0.42, 0.28, 14);
          pushLocal(darkMetalGeos, tCyl, b, -b.halfW - 0.52, baseY + 0.15 + st * 0.29, b.halfD + 0.25);
          const rCyl = new THREE.CylinderGeometry(0.26, 0.26, 0.30, 12);
          pushLocal(chromeRimGeos, rCyl, b, -b.halfW - 0.52, baseY + 0.15 + st * 0.29, b.halfD + 0.25);
        }
        const leanT = new THREE.CylinderGeometry(0.44, 0.44, 0.28, 14);
        leanT.rotateZ(Math.PI * 0.40);
        pushLocal(darkMetalGeos, leanT, b, b.halfW - 0.18, baseY + 0.44, b.halfD + 0.42);
        const leanR = new THREE.CylinderGeometry(0.28, 0.28, 0.30, 12);
        leanR.rotateZ(Math.PI * 0.40);
        pushLocal(chromeRimGeos, leanR, b, b.halfW - 0.18, baseY + 0.44, b.halfD + 0.42);

        // Японський кластер світящих вендингових автоматів (Jidōhanbaiki) збоку від гаража!
        pushLocal(creamTrimGeos, new THREE.BoxGeometry(1.15, 2.05, 0.78), b, b.halfW + 0.72, baseY + 1.02, -0.8);
        pushLocal(vendingCyanGeos, new THREE.BoxGeometry(0.92, 1.18, 0.08), b, b.halfW + 0.72, baseY + 1.28, -0.39);
        pushLocal(redToolGeos, new THREE.BoxGeometry(1.05, 2.05, 0.78), b, b.halfW + 0.72, baseY + 1.02, -1.95);
        pushLocal(vendingCyanGeos, new THREE.BoxGeometry(0.84, 1.18, 0.08), b, b.halfW + 0.72, baseY + 1.28, -1.54);
      } else if (b.archetype === 'ramen') {
        // ДВОПОВЕРХОВА РАМЕННА / ІДЗАКАЯ З КАДРУ №1:
        pushLocal(cedarWallGeos, new THREE.BoxGeometry(W, H, D), b, 0, baseY + H * 0.5, 0);
        // Карниз першого поверху (міні-дах над вітриною як на ілюстрації №1!)
        const eaveRoof = new THREE.BoxGeometry(W + 0.75, 0.22, 1.15);
        eaveRoof.rotateX(0.20);
        pushLocal(roofSlateGeos, eaveRoof, b, 0, baseY + 3.08, b.halfD + 0.42);

        // Вивіска раменної з піктограмою миски й паличок
        pushLocal(ramenSignGeos, new THREE.BoxGeometry(W * 0.50, 0.92, 0.16), b, 0, baseY + H * 0.77, b.halfD + 0.10);

        // Тонкі тканинні стулки індиго-штори «норен» злегка під кутом (НЕ товсті цеглини!)
        for (const nxOff of [-0.66, 0, 0.66]) {
          const cloth = new THREE.BoxGeometry(0.56, 0.86, 0.03);
          cloth.rotateX(-0.08);
          pushLocal(norenIndigoGeos, cloth, b, nxOff, baseY + 2.18, b.halfD + 0.22);
        }

        // Світящі вікна «сьодзі» першого й другого поверху
        pushLocal(warmWindowGeos, new THREE.BoxGeometry(2.15, 1.55, 0.08), b, -W * 0.31, baseY + 1.48, b.halfD + 0.03);
        pushLocal(warmWindowGeos, new THREE.BoxGeometry(2.15, 1.55, 0.08), b, W * 0.31, baseY + 1.48, b.halfD + 0.03);
        pushLocal(warmWindowGeos, new THREE.BoxGeometry(1.75, 1.45, 0.08), b, 0, baseY + 1.32, b.halfD + 0.03);
        pushLocal(warmWindowGeos, new THREE.BoxGeometry(1.55, 1.08, 0.08), b, -b.halfW - 0.03, baseY + H * 0.76, 0.85);

        // Зовнішній блок кондиціонера з трубою на лівій стіні (як на ілюстрації №1!)
        pushLocal(creamTrimGeos, new THREE.BoxGeometry(0.36, 0.65, 0.88), b, -b.halfW - 0.18, baseY + 2.05, 1.35);

        // Справжній розкладний дерев'яний А-подібний штендер меню (два схилені щити, а не бетонна урна!)
        const boardL = new THREE.BoxGeometry(0.52, 0.88, 0.04);
        boardL.rotateX(-0.22);
        pushLocal(cedarWallGeos, boardL, b, 2.05, baseY + 0.42, b.halfD + 0.86, 0.18);
        const boardR = new THREE.BoxGeometry(0.52, 0.88, 0.04);
        boardR.rotateX(0.22);
        pushLocal(cedarWallGeos, boardR, b, 2.05, baseY + 0.42, b.halfD + 0.68, 0.18);

        const ramenLight = toWorldPos(b, 0, b.halfD + 1.6);
        this.warmLightAnchors.push({
          x: ramenLight.x,
          y: 2.4,
          z: ramenLight.z,
          color: 0xffab38,
          intensity: 28,
        });
      } else {
        // Міські будівлі, крамниці та Клубний дім Country Club
        const bodyBox = new THREE.BoxGeometry(W, H, D);
        const isWood = b.archetype === 'shack' || (b.wallTint & 0xff) < 0x90;
        pushLocal(isWood ? cedarWallGeos : plasterWallGeos, bodyBox, b, 0, baseY + H * 0.5, 0);
        pushLocal(wainscotSlateGeos, new THREE.BoxGeometry(W + 0.08, 0.78, D + 0.08), b, 0, baseY + 0.39, 0);

        if (b.archetype === 'shop' || b.archetype === 'clubhouse') {
          const awning = new THREE.BoxGeometry(W * 0.68, 0.14, 1.25);
          awning.rotateX(0.22);
          pushLocal(norenIndigoGeos, awning, b, 0, baseY + 2.48, b.halfD + 0.55);
          if (Math.hypot(b.cx, b.cz) < 150) {
            pushLocal(tunerBannerGeos, new THREE.BoxGeometry(W * 0.42, 0.72, 0.08), b, 0, baseY + 3.45, b.halfD + 0.05);
          }
        }

        const winCols = Math.max(2, Math.floor((W - 1.6) / 2.6));
        for (let c = 0; c < winCols; c++) {
          const wxOff = -((winCols - 1) * 2.5) * 0.5 + c * 2.5;
          pushLocal(warmWindowGeos, new THREE.BoxGeometry(1.55, 1.38, 0.08), b, wxOff, baseY + 1.48, b.halfD + 0.04);
          if (H > 5.0) {
            pushLocal(warmWindowGeos, new THREE.BoxGeometry(1.38, 1.05, 0.08), b, wxOff, baseY + 3.68, b.halfD + 0.04);
          }
        }
      }

      // ДВОСХИЛИЙ ФАЛЬЦЕВИЙ ДАХ ІЗ ТЕКСТУРОЮ ШВІВ ТА ВЕНТИЛЯЦІЙНИМИ ЖАЛЮЗІ НА ФРОНТОНІ!
      const roofPeakH = Math.min(2.35, W * 0.21);
      const overW = b.halfW + 0.52;
      const overD = b.archetype === 'workshop' ? b.halfD + 0.28 : b.halfD + 0.56;
      const gableRoof = buildTexturedGableRoofGeo(overW * 2, roofPeakH, overD * 2);
      pushLocal(roofSlateGeos, gableRoof, b, 0, baseY + H, 0);

      // Кремові вітрові дошки вздовж трикутника фронтону + вентиляційна решітка під коником (1:1 кадр №1!)
      const slopeLen = Math.hypot(overW, roofPeakH);
      const slopeAng = Math.atan2(roofPeakH, overW);
      for (const zFace of [-overD, overD]) {
        const bargeL = new THREE.BoxGeometry(slopeLen + 0.08, 0.16, 0.12);
        bargeL.rotateZ(slopeAng);
        pushLocal(creamTrimGeos, bargeL, b, -overW * 0.5, baseY + H + roofPeakH * 0.5, zFace);

        const bargeR = new THREE.BoxGeometry(slopeLen + 0.08, 0.16, 0.12);
        bargeR.rotateZ(-slopeAng);
        pushLocal(creamTrimGeos, bargeR, b, overW * 0.5, baseY + H + roofPeakH * 0.5, zFace);
      }
      // Фронтонний трикутник зі світлої штукатурки + дерев'яна решітка жалюзі
      const gableWall = buildGableTriangleWallGeo(W, roofPeakH * 0.88, D);
      pushLocal(plasterWallGeos, gableWall, b, 0, baseY + H, 0);
      pushLocal(cedarWallGeos, new THREE.BoxGeometry(1.15, 0.42, 0.10), b, 0, baseY + H + roofPeakH * 0.40, b.halfD + 0.03);

      // Тонкий темний силуетний інк-контур даху й стін (BackSide — тільки для закритих корпусів, щоб не перекривати порожнину відкритого гаража!)
      if (b.archetype !== 'workshop') {
        const hullBox = new THREE.BoxGeometry(W + 0.08, H + 0.06, D + 0.08);
        pushLocal(outlineHullGeos, hullBox, b, 0, baseY + H * 0.5, 0);
      }
    }

    // ВИТОНЧЕНІ ДУГОПОДІБНІ РЕТРО-ЛІХТАРІ (Плавна зігнута шия TubeGeometry замість грубої труби 90°!)
    for (const lm of layout.lamps) {
      const pole = new THREE.CylinderGeometry(0.08, 0.12, 3.85, 8);
      pole.translate(lm.x, 1.92, lm.z);
      darkMetalGeos.push(pole);

      const armSin = Math.sin(lm.yaw);
      const armCos = Math.cos(lm.yaw);
      const neckCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(lm.x, 3.82, lm.z),
        new THREE.Vector3(lm.x + armSin * 0.65, 4.58, lm.z + armCos * 0.65),
        new THREE.Vector3(lm.x + armSin * 1.28, 4.18, lm.z + armCos * 1.28)
      );
      const neckGeo = new THREE.TubeGeometry(neckCurve, 8, 0.048, 6, false);
      darkMetalGeos.push(neckGeo);

      const shade = new THREE.ConeGeometry(0.36, 0.22, 10);
      shade.translate(lm.x + armSin * 1.28, 4.16, lm.z + armCos * 1.28);
      darkMetalGeos.push(shade);

      const bulb = new THREE.SphereGeometry(0.19, 8, 6);
      bulb.translate(lm.x + armSin * 1.28, 4.04, lm.z + armCos * 1.28);
      lanternBulbGeos.push(bulb);

      this.warmLightAnchors.push({
        x: lm.x + armSin * 1.4,
        y: 3.9,
        z: lm.z + armCos * 1.4,
        color: 0xffa028,
        intensity: 26,
      });
    }

    const cedarTex = createCedarSlatTexture();
    cedarTex.wrapS = THREE.RepeatWrapping;
    cedarTex.wrapT = THREE.RepeatWrapping;
    cedarTex.repeat.set(3, 1);

    const roofSeamTex = createStandingSeamRoofTexture();
    roofSeamTex.wrapS = THREE.RepeatWrapping;
    roofSeamTex.wrapT = THREE.RepeatWrapping;
    roofSeamTex.repeat.set(4, 1);

    const plasterTex = createMottledPlasterTexture();
    plasterTex.wrapS = THREE.RepeatWrapping;
    plasterTex.wrapT = THREE.RepeatWrapping;
    plasterTex.repeat.set(2, 1);

    const addArch = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, recv = true) => {
      const m = makeMergedMesh(geos, mat, cast, recv);
      if (m) this.group.add(m);
    };

    // Текстури plasterTex, cedarTex, roofSeamTex вже пофарбовані в авторські гуашеві тони — color = 0xffffff зберігає їхні фальці й теплоту без подвійного затемнення!
    addArch(plasterWallGeos, createGouacheMaterial({ color: 0xffffff, map: plasterTex, roughness: 0.84, heightAo: true }));
    addArch(cedarWallGeos, createGouacheMaterial({ color: 0xffffff, map: cedarTex, roughness: 0.82, heightAo: true }));
    addArch(wainscotSlateGeos, createGouacheMaterial({ color: 0x4b5870, roughness: 0.78, heightAo: true }));
    addArch(roofSlateGeos, createGouacheMaterial({ color: 0xffffff, map: roofSeamTex, roughness: 0.68, metalness: 0.08 }));
    addArch(creamTrimGeos, createGouacheMaterial({ color: 0xd8cbb6, roughness: 0.80 }));
    addArch(darkMetalGeos, createGouacheMaterial({ color: 0x202737, roughness: 0.75 }));
    addArch(chromeRimGeos, createGouacheMaterial({ color: 0xdbe4f0, roughness: 0.28, metalness: 0.62 }));
    addArch(ramenSignGeos, createGouacheMaterial({ map: createRamenSignTexture(), roughness: 0.76 }));
    addArch(tunerBannerGeos, createGouacheMaterial({ map: createTunerShopBannerTexture(), roughness: 0.65 }));
    addArch(norenIndigoGeos, createGouacheMaterial({ color: 0x384069, roughness: 0.88 }));
    addArch(redToolGeos, createGouacheMaterial({ color: 0xc9302c, roughness: 0.48, metalness: 0.18 }));
    addArch(blueToolGeos, createGouacheMaterial({ color: 0x2b4c8c, roughness: 0.48, metalness: 0.18 }));
    addArch(warmWindowGeos, new THREE.MeshBasicMaterial({ map: createMullionWindowTexture() }), false, false);
    addArch(vendingCyanGeos, new THREE.MeshBasicMaterial({ color: 0xc8f4ff }), false, false);
    addArch(lanternBulbGeos, new THREE.MeshBasicMaterial({ color: 0xffcf6b }), false, false);
    addArch(
      outlineHullGeos,
      new THREE.MeshBasicMaterial({ color: 0x161d2e, side: THREE.BackSide }),
      false,
      false
    );
  }

  private buildTougeInfrastructureAndRamps(layout: CityDistrictLayout): void {
    const concretePoleGeos: THREE.BufferGeometry[] = [];
    const darkFixtureGeos: THREE.BufferGeometry[] = [];
    const guardrailBeamGeos: THREE.BufferGeometry[] = [];
    const reflectorOrangeGeos: THREE.BufferGeometry[] = [];
    const mirrorGlassGeos: THREE.BufferGeometry[] = [];
    const flagPoleGeos: THREE.BufferGeometry[] = [];
    const redFlagGeos: THREE.BufferGeometry[] = [];
    const rampWoodGeos: THREE.BufferGeometry[] = [];
    const rampChevronGeos: THREE.BufferGeometry[] = [];
    const cablePositions: number[] = [];

    // 1. БЕТОННІ ЕЛЕКТРООПОРИ (DENCHŪ) З ТРАНСФОРМАТОРАМИ ТА ПРОвиСЛИМИ ДРОТАМИ В НЕБІ ТОКІО!
    const mainPts = sampleSplinePoints(layout.roads[0], 0.35);
    const poleCoords: { x: number; yTop: number; z: number }[] = [];

    // Перші опори проходять вздовж лівого краю S-вигину й вулиць міста та серпантину Touge!
    for (let i = 0; i < mainPts.length; i += 22) {
      const p = mainPts[i];
      // Не ставимо стовпи на східному відкритому гольф-полі чи посеред болота
      if (p.x > 35 && p.z > -45 && p.z < 95) continue;
      if (p.z > 105) continue;

      const nx = p.tz;
      const nz = -p.tx;
      const px = p.x - nx * 8.6;
      const pz = p.z - nz * 8.6;

      // Перевіряємо, щоб опора не потрапила всередину будівлі
      let insideB = false;
      for (const b of layout.buildings) {
        if (Math.hypot(px - b.cx, pz - b.cz) < Math.hypot(b.halfW, b.halfD) + 1.0) {
          insideB = true;
          break;
        }
      }
      if (insideB) continue;

      const poleH = 8.4;
      const pole = new THREE.CylinderGeometry(0.11, 0.19, poleH, 8);
      pole.translate(px, poleH * 0.5, pz);
      concretePoleGeos.push(pole);

      const crossArm = new THREE.BoxGeometry(1.65, 0.10, 0.10);
      crossArm.rotateY(Math.atan2(nx, nz));
      crossArm.translate(px, poleH - 0.55, pz);
      darkFixtureGeos.push(crossArm);

      if (poleCoords.length % 2 === 0) {
        const trans = new THREE.CylinderGeometry(0.24, 0.24, 0.72, 8);
        trans.translate(px + 0.22, poleH - 1.65, pz);
        darkFixtureGeos.push(trans);
      }

      poleCoords.push({ x: px, yTop: poleH - 0.52, z: pz });
    }

    // Натягуємо 2 паралельні лінії чорних провислих дротів між сусідніми стовпами!
    for (let i = 0; i < poleCoords.length - 1; i++) {
      const a = poleCoords[i];
      const b = poleCoords[i + 1];
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      if (dist > 62) continue;

      for (const wireOff of [-0.55, 0.55]) {
        const segs = 8;
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const sag0 = Math.sin(t0 * Math.PI) * Math.min(1.15, dist * 0.024);
          const sag1 = Math.sin(t1 * Math.PI) * Math.min(1.15, dist * 0.024);

          cablePositions.push(
            a.x + (b.x - a.x) * t0 + wireOff * 0.3,
            a.yTop - sag0,
            a.z + (b.z - a.z) * t0,
            a.x + (b.x - a.x) * t1 + wireOff * 0.3,
            a.yTop - sag1,
            a.z + (b.z - a.z) * t1
          );
        }
      }
    }

    if (cablePositions.length > 0) {
      const cableGeo = new THREE.BufferGeometry();
      cableGeo.setAttribute('position', new THREE.Float32BufferAttribute(cablePositions, 3));
      const cableLines = new THREE.LineSegments(
        cableGeo,
        new THREE.LineBasicMaterial({ color: 0x121826, transparent: true, opacity: 0.78 })
      );
      this.group.add(cableLines);
    }

    // 2. ХВИЛЯСТІ СТАЛЕВІ ВІДБІЙНИКИ TOUGE (W-BEAM GUARDRAILS) + ОПУКЛІ ПОМАРАНЧЕВІ ДЗЕРКАЛА ПОВОРОТІВ (KAGAMIMARU)!
    // Ставимо виключно на гірсько-лісових шпильках Touge (не на тротуарі біля Раменної!)
    for (let i = 7; i < mainPts.length - 4; i++) {
      const p = mainPts[i];
      const pNext = mainPts[i + 1];
      const inTouge = p.z < -88;
      if (!inTouge) continue;
      if (i % 2 !== 0) continue;

      const nx = p.tz;
      const nz = -p.tx;
      const side = p.z < -168 ? -1 : 1;
      const gx = p.x + nx * side * 7.55;
      const gz = p.z + nz * side * 7.55;
      const gx2 = pNext.x + nx * side * 7.55;
      const gz2 = pNext.z + nz * side * 7.55;
      const segLen = Math.hypot(gx2 - gx, gz2 - gz);
      if (segLen > 8) continue;

      const yaw = Math.atan2(gx2 - gx, gz2 - gz);
      const beam = new THREE.BoxGeometry(0.12, 0.34, segLen + 0.12);
      beam.rotateY(yaw);
      beam.translate((gx + gx2) * 0.5, 0.58, (gz + gz2) * 0.5);
      guardrailBeamGeos.push(beam);

      const post = new THREE.BoxGeometry(0.10, 0.72, 0.10);
      post.translate(gx, 0.36, gz);
      darkFixtureGeos.push(post);

      if (i % 4 === 0) {
        const refl = new THREE.BoxGeometry(0.15, 0.10, 0.14);
        refl.rotateY(yaw);
        refl.translate(gx, 0.62, gz);
        reflectorOrangeGeos.push(refl);
      }
    }

    // Культові японські помаранчеві опуклі дзеркала поворотів (Kagamimaru): одне прямо на верхній дузі S-вигину!
    const mirrorSpots: [number, number, number][] = [
      [17.8, -16.2, -0.75], // Прямо на виході зі стартового S-вигину — миттєвий маркер Tokyo Touge!
      [-18, -152, 0.4],
      [38, -188, -0.3],
      [96, -146, 0.5],
    ];
    for (const [mx, mz, myaw] of mirrorSpots) {
      const mPost = new THREE.CylinderGeometry(0.065, 0.075, 2.95, 8);
      mPost.translate(mx, 1.48, mz);
      reflectorOrangeGeos.push(mPost);

      const hoodRim = new THREE.CylinderGeometry(0.46, 0.46, 0.10, 16);
      hoodRim.rotateX(Math.PI * 0.5);
      hoodRim.rotateY(myaw);
      hoodRim.translate(mx, 2.78, mz);
      reflectorOrangeGeos.push(hoodRim);

      const glass = new THREE.SphereGeometry(0.38, 12, 8);
      glass.scale(1, 1, 0.32);
      glass.rotateY(myaw);
      glass.translate(mx, 2.78, mz);
      mirrorGlassGeos.push(glass);
    }

    // 3. ЧЕРВОНІ ПРАПОРЦІ ГОЛЬФ-ЛУНОК COUNTRY CLUB
    for (const gg of layout.golfGreens) {
      const pole = new THREE.CylinderGeometry(0.04, 0.04, 2.35, 6);
      pole.translate(gg.flagX, 1.18, gg.flagZ);
      flagPoleGeos.push(pole);

      const flagShape = new THREE.Shape();
      flagShape.moveTo(0, 0);
      flagShape.lineTo(0.88, -0.22);
      flagShape.lineTo(0, -0.48);
      flagShape.closePath();
      const fg = new THREE.ExtrudeGeometry(flagShape, { depth: 0.03, bevelEnabled: false });
      fg.translate(gg.flagX + 0.03, 2.32, gg.flagZ - 0.015);
      redFlagGeos.push(fg);
    }

    // 4. ДЕРЕВ'ЯНІ 3D-ТРАМПЛІНИ ТА АРКОВИЙ МІСТ ГОЛЬФ-СТАВКА
    const m4 = new THREE.Matrix4();
    const rotM = new THREE.Matrix4();
    for (const r of layout.ramps) {
      rotM.makeRotationY(r.yaw);
      if (r.id === 'golf_pond_bridge_jump') {
        const segs = 12;
        for (let si = 0; si < segs; si++) {
          const u0 = si / segs;
          const u1 = (si + 1) / segs;
          const uMid = (u0 + u1) * 0.5;
          const zLocal = -(uMid - 0.5) * r.length;
          const hMid = Math.sin(uMid * Math.PI) * r.height;
          const dh = (Math.sin(u1 * Math.PI) - Math.sin(u0 * Math.PI)) * r.height;
          const dz = r.length / segs;
          const pitch = Math.atan2(dh, dz);

          const plank = new THREE.BoxGeometry(r.width, 0.24, Math.hypot(dz, dh) + 0.06);
          plank.rotateX(pitch);
          plank.translate(0, hMid, zLocal);
          m4.copy(rotM).setPosition(r.x, 0, r.z);
          plank.applyMatrix4(m4);
          rampWoodGeos.push(plank);
        }
      } else {
        const wedgeShape = new THREE.Shape();
        wedgeShape.moveTo(-r.length * 0.5, 0);
        wedgeShape.lineTo(r.length * 0.5, 0);
        wedgeShape.lineTo(r.length * 0.5, r.height);
        wedgeShape.closePath();

        const wedge = new THREE.ExtrudeGeometry(wedgeShape, { depth: r.width, bevelEnabled: false });
        wedge.translate(0, 0, -r.width * 0.5);
        wedge.rotateY(Math.PI * 0.5);
        m4.copy(rotM).setPosition(r.x, 0.02, r.z);
        wedge.applyMatrix4(m4);
        rampWoodGeos.push(wedge);

        const lip = new THREE.BoxGeometry(r.width * 0.92, 0.08, 0.55);
        const pitch = Math.atan2(r.height, r.length);
        lip.rotateX(pitch);
        lip.translate(0, r.height * 0.92 + 0.05, -r.length * 0.42);
        lip.applyMatrix4(m4);
        rampChevronGeos.push(lip);
      }
    }

    const addInfra = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, recv = true) => {
      const m = makeMergedMesh(geos, mat, cast, recv);
      if (m) this.group.add(m);
    };

    addInfra(concretePoleGeos, createGouacheMaterial({ color: 0x8d95a6, roughness: 0.85, heightAo: true }));
    addInfra(darkFixtureGeos, createGouacheMaterial({ color: 0x242c3d, roughness: 0.78 }));
    addInfra(guardrailBeamGeos, createGouacheMaterial({ color: 0xcbd5e1, roughness: 0.48, metalness: 0.35, heightAo: true }));
    addInfra(reflectorOrangeGeos, createGouacheMaterial({ color: 0xf97316, emissive: 0x451a03, roughness: 0.45 }));
    addInfra(mirrorGlassGeos, createGouacheMaterial({ color: 0x93c5fd, roughness: 0.12, metalness: 0.85 }), false, false);
    addInfra(flagPoleGeos, createGouacheMaterial({ color: 0xf8fafc, roughness: 0.5 }), true, false);
    addInfra(redFlagGeos, createGouacheMaterial({ color: 0xd93829, emissive: 0x3b0c08, roughness: 0.65 }), true, false);
    addInfra(rampWoodGeos, createGouacheMaterial({ color: 0x855e3b, roughness: 0.84 }));
    addInfra(rampChevronGeos, new THREE.MeshBasicMaterial({ color: 0xfbbf24 }), false, false);
  }

  /**
   * Живі машини стріт-рейсерської тусовки біля тюнінг-майстерні та в місті (справжні скульптурні моделі з неоном!)
   */
  private buildStreetMeetCars(layout: CityDistrictLayout): void {
    // Атмосферні тюнінг-авто на узбіччі S-вигину (AE86 та R34 на асфальті як у референсі №1, НЕ перекриваючи тротуар Раменної!)
    const meetSpots: { x: number; z: number; yaw: number; carIdx: number; neonHex: number }[] = [
      { x: -10.8, z: 13.8, yaw: -0.58, carIdx: 4, neonHex: 0x00e5ff }, // Bayside Blue R34 на нижній дузі S-вигину!
      { x: 5.4, z: -6.8, yaw: -0.72, carIdx: 0, neonHex: 0xff9f1c },   // Panda AE86 попереду на S-вигині!
    ];

    for (let i = 0; i < layout.parkedCars.length; i++) {
      const pc = layout.parkedCars[i];
      meetSpots.push({
        x: pc.x,
        z: pc.z,
        yaw: pc.yaw,
        carIdx: (i + 2) % 5,
        neonHex: i % 2 === 0 ? 0x39ff14 : 0xff2a85,
      });
    }

    for (const ms of meetSpots) {
      const t = createDefaultTuning(ms.carIdx);
      t.aeroStage = 2;
      t.engineLevel = 3;
      const built = buildStyledCar(t, 'painterly_gouache');
      this.meetCarsBuilt.push(built);

      const wrap = new THREE.Group();
      for (const bm of built.bodyMeshes) wrap.add(bm);
      built.wheelFL.rotation.y = 0.24;
      built.wheelFR.rotation.y = 0.24;
      wrap.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

      // М'яке неонове світіння під припаркованою машиною тусовки!
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(3.0, 4.6).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          map: createRadialGlowTexture(`#${ms.neonHex.toString(16).padStart(6, '0')}`),
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      glow.position.y = 0.032;
      wrap.add(glow);

      wrap.position.set(ms.x, 0.018, ms.z);
      wrap.rotation.y = ms.yaw;
      this.meetCarsGroup.add(wrap);
    }
    this.group.add(this.meetCarsGroup);
  }

  private buildGouacheTreesAndBushes(layout: CityDistrictLayout): void {
    const sprites = buildGouacheFoliageSprites();
    const shadowGeos: THREE.BufferGeometry[] = [];

    for (const tr of layout.trees) {
      const item: BillboardTreeInstance = { x: tr.x, z: tr.z, scale: tr.scale };
      if (tr.kind === 'autumn') this.autumnTreeList.push(item);
      else if (tr.kind === 'pine') this.pineTreeList.push(item);
      else this.willowTreeList.push(item);

      const sh = new THREE.CircleGeometry(1.95 * tr.scale, 14);
      sh.rotateX(-Math.PI / 2);
      sh.translate(tr.x + 0.45, 0.018, tr.z + 0.25);
      shadowGeos.push(sh);
    }

    // Затишні оливкові кущі по кутах майстерні, раменної та будівель міста (як у референсі №1!)
    const rng = new SeededRNG(616);
    for (const b of layout.buildings) {
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      for (const side of [-1, 1]) {
        if (b.archetype !== 'ramen' && b.archetype !== 'workshop' && rng.next() > 0.55) continue;
        const lx = side * (b.halfW + 0.65);
        const lz = b.halfD - 0.35;
        this.bushList.push({
          x: b.cx + lx * c + lz * s,
          z: b.cz - lx * s + lz * c,
          scale: rng.range(0.85, 1.18),
        });
      }
    }

    const shMesh = makeMergedMesh(
      shadowGeos,
      new THREE.MeshBasicMaterial({ color: 0x16201c, transparent: true, opacity: 0.38, depthWrite: false }),
      false,
      false
    );
    if (shMesh) this.group.add(shMesh);

    const makeCardInst = (
      list: BillboardTreeInstance[],
      tex: THREE.CanvasTexture,
      baseW: number,
      baseH: number
    ): THREE.InstancedMesh | null => {
      if (list.length === 0) return null;
      const geo = new THREE.PlaneGeometry(baseW, baseH);
      // Нижній край картки лежить рівно в y = 0 (корінь стовбура в землі!)
      geo.translate(0, baseH * 0.48, 0);
      const mat = createGouacheMaterial({
        map: tex,
        roughness: 0.88,
        alphaTest: 0.42,
        side: THREE.DoubleSide,
      });
      const inst = new THREE.InstancedMesh(geo, mat, list.length);
      inst.castShadow = false; // М'які круглі тіні вже запечені в shMesh — нуль зайвих alphaTest проходів тіней!
      inst.frustumCulled = false; // Гарантує видимість дерев у будь-якій точці 500x500 м карти!
      this.group.add(inst);
      return inst;
    };

    this.autumnTreeInst = makeCardInst(this.autumnTreeList, sprites.autumnTreeTex, 5.4, 5.6);
    this.pineTreeInst = makeCardInst(this.pineTreeList, sprites.pineTreeTex, 5.2, 6.8);
    this.willowTreeInst = makeCardInst(this.willowTreeList, sprites.willowTreeTex, 5.4, 5.6);
    this.bushInst = makeCardInst(this.bushList, sprites.bushTex, 2.3, 1.85);
    void (0 as unknown as TreeSpawn);
  }

  private syncBillboardYaw(camAzimuth: number): void {
    if (Math.abs(camAzimuth - this.lastBillboardYaw) < 0.025) return;
    this.lastBillboardYaw = camAzimuth;

    const updateSet = (inst: THREE.InstancedMesh | null, list: BillboardTreeInstance[], tiltBack: number) => {
      if (!inst) return;
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        this.dummy.position.set(it.x, 0, it.z);
        this.dummy.rotation.set(0, camAzimuth, 0);
        this.dummy.rotateX(tiltBack);
        this.dummy.scale.setScalar(it.scale);
        this.dummy.updateMatrix();
        inst.setMatrixAt(i, this.dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    };

    // Легкий ізометричний нахил -0.18 рад назад, щоб з ракурсу 2.5D крона завжди виглядала соковитою й об'ємною!
    updateSet(this.autumnTreeInst, this.autumnTreeList, -0.18);
    updateSet(this.pineTreeInst, this.pineTreeList, -0.16);
    updateSet(this.willowTreeInst, this.willowTreeList, -0.18);
    updateSet(this.bushInst, this.bushList, -0.22);
    this.dummy.scale.set(1, 1, 1);
  }

  applyWeather(weather: WeatherPreset): void {
    if (weather.isIceMode) {
      this.regionalGroundMat.color.setHex(0xcbd5e1);
      this.heroGroundMat.color.setHex(0xcbd5e1);
    } else if (weather.wetness < 0.2) {
      this.regionalGroundMat.color.setHex(0xfff8eb);
      this.heroGroundMat.color.setHex(0xfff8eb);
    } else {
      this.regionalGroundMat.color.setHex(0xffffff);
      this.heroGroundMat.color.setHex(0xffffff);
    }
  }

  syncProps(propsSystem: PropsPhysicsSystem): void {
    if (!propsSystem.dirtyMatrices) return;
    propsSystem.dirtyMatrices = false;

    let ci = 0;
    let bi = 0;
    let fi = 0;
    for (let i = 0; i < propsSystem.props.length; i++) {
      const p = propsSystem.props[i];
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rx, p.ry, p.rz);
      this.dummy.updateMatrix();

      if (p.kind === 'cone') {
        this.coneInstanced.setMatrixAt(ci++, this.dummy.matrix);
      } else if (p.kind === 'barrier') {
        this.barrierInstanced.setMatrixAt(bi++, this.dummy.matrix);
      } else {
        this.fenceInstanced.setMatrixAt(fi++, this.dummy.matrix);
      }
    }
    this.coneInstanced.instanceMatrix.needsUpdate = true;
    this.barrierInstanced.instanceMatrix.needsUpdate = true;
    this.fenceInstanced.instanceMatrix.needsUpdate = true;
  }

  updateTimeAndCar(
    _elapsed: number,
    carX: number,
    carZ: number,
    _carYaw: number,
    _neonHex = 0x000000,
    _neonStrength = 0,
    camera?: THREE.Camera
  ): void {
    if (camera) {
      const dx = camera.position.x - carX;
      const dz = camera.position.z - carZ;
      this.syncBillboardYaw(Math.atan2(dx, dz));
    }

    // Прив'язуємо 4 реальні гарячі натрієві PointLight до найближчих ліхтарів / боксу майстерні біля авто!
    if (this.warmLightAnchors.length > 0) {
      let best0 = 0, best1 = 0, best2 = 0, best3 = 0;
      let d0 = 1e9, d1 = 1e9, d2 = 1e9, d3 = 1e9;

      for (let i = 0; i < this.warmLightAnchors.length; i++) {
        const a = this.warmLightAnchors[i];
        const dSq = (a.x - carX) * (a.x - carX) + (a.z - carZ) * (a.z - carZ);
        if (dSq < d0) {
          d3 = d2; best3 = best2;
          d2 = d1; best2 = best1;
          d1 = d0; best1 = best0;
          d0 = dSq; best0 = i;
        } else if (dSq < d1) {
          d3 = d2; best3 = best2;
          d2 = d1; best2 = best1;
          d1 = dSq; best1 = i;
        } else if (dSq < d2) {
          d3 = d2; best3 = best2;
          d2 = dSq; best2 = i;
        } else if (dSq < d3) {
          d3 = dSq; best3 = i;
        }
      }

      const indices = [best0, best1, best2, best3];
      for (let k = 0; k < 4; k++) {
        const anchor = this.warmLightAnchors[indices[k]];
        const uVec = SHARED_WARM_LIGHTS_UNIFORM.value[k];
        if (anchor && uVec) {
          uVec.set(anchor.x, anchor.y, anchor.z, anchor.intensity / 28.0);
        }
      }
    }
  }
}

function buildOuterRingGroundGeo(outerHalf: number, innerHalf: number): THREE.BufferGeometry {
  // Будує 4 трапеції навколо центрального квадрата [-innerHalf..+innerHalf] з ідеально суміщеними UV [0..1] для regionalMap!
  const span = outerHalf * 2;
  const toU = (wx: number) => (wx + outerHalf) / span;
  const toV = (wz: number) => 1.0 - (wz + outerHalf) / span;

  const pos: number[] = [];
  const uvs: number[] = [];
  const norms: number[] = [];

  const addRect = (x0: number, z0: number, x1: number, z1: number) => {
    const u0 = toU(x0), u1 = toU(x1);
    const v0 = toV(z0), v1 = toV(z1);
    pos.push(x0, 0, z0, x0, 0, z1, x1, 0, z1);
    uvs.push(u0, v0, u0, v1, u1, v1);
    pos.push(x0, 0, z0, x1, 0, z1, x1, 0, z0);
    uvs.push(u0, v0, u1, v1, u1, v0);
    for (let k = 0; k < 6; k++) norms.push(0, 1, 0);
  };

  addRect(-outerHalf, -outerHalf, outerHalf, -innerHalf); // Північна смуга
  addRect(-outerHalf, innerHalf, outerHalf, outerHalf);   // Південна смуга
  addRect(-outerHalf, -innerHalf, -innerHalf, innerHalf); // Західна смуга
  addRect(innerHalf, -innerHalf, outerHalf, innerHalf);   // Східна смуга

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

function buildTexturedGableRoofGeo(width: number, peakH: number, depth: number): THREE.BufferGeometry {
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const pos: number[] = [];
  const uvs: number[] = [];

  const pushQuad = (
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
    dx: number, dy: number, dz: number, du: number, dv: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvs.push(au, av, bu, bv, cu, cv);
    pos.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
    uvs.push(au, av, cu, cv, du, dv);
  };

  // Лівий та правий схили даху (u йде вздовж довжини гребеня Z -> фальцеві шви лягають ідеально впоперек схилу!)
  pushQuad(
    -halfW, 0, halfD, 0, 0,
    0, peakH, halfD, 0, 1,
    0, peakH, -halfD, 1, 1,
    -halfW, 0, -halfD, 1, 0
  );
  pushQuad(
    0, peakH, halfD, 0, 1,
    halfW, 0, halfD, 0, 0,
    halfW, 0, -halfD, 1, 0,
    0, peakH, -halfD, 1, 1
  );

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

function buildGableTriangleWallGeo(width: number, peakH: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-width * 0.5, 0);
  shape.lineTo(width * 0.5, 0);
  shape.lineTo(0, peakH);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

function buildBoldPicketFenceGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Виразні білі штахетини та міцний стовпчик на стику секції (1:1 читабельність ілюстрації №1!)
  const post = new THREE.BoxGeometry(0.16, 1.18, 0.16);
  post.translate(0, 0.59, -1.0);
  parts.push(post);

  const rail1 = new THREE.BoxGeometry(0.09, 0.10, 2.08);
  rail1.translate(0, 0.34, 0);
  parts.push(rail1);

  const rail2 = new THREE.BoxGeometry(0.09, 0.10, 2.08);
  rail2.translate(0, 0.80, 0);
  parts.push(rail2);

  const count = 6;
  for (let i = 0; i < count; i++) {
    const zOff = -0.78 + (i / (count - 1)) * 1.65;
    const picket = new THREE.BoxGeometry(0.08, 1.04, 0.16);
    picket.translate(0, 0.52, zOff);
    parts.push(picket);

    const tip = new THREE.ConeGeometry(0.11, 0.18, 4);
    tip.rotateY(Math.PI * 0.25);
    tip.translate(0, 1.13, zOff);
    parts.push(tip);
  }

  const normalized = parts.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false)!;
  for (const p of parts) p.dispose();
  for (const np of normalized) np.dispose();
  return merged;
}

function buildTrafficConeGeo(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(0.46, 0.06, 0.46);
  base.translate(0, 0.03, 0);
  const cone = new THREE.ConeGeometry(0.20, 0.68, 8);
  cone.translate(0, 0.37, 0);
  const n = [normalizeForMerge(base), normalizeForMerge(cone)];
  const m = mergeGeometries(n, false)!;
  base.dispose();
  cone.dispose();
  for (const g of n) g.dispose();
  return m;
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

function createStandingSeamRoofTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#4f6282'); // світліший коник даху під небом
  g.addColorStop(1, '#2b364d'); // глибша тінь біля ринви
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Ребра фальцевої покрівлі
  for (let x = 0; x < 256; x += 32) {
    ctx.fillStyle = 'rgba(20, 27, 42, 0.72)';
    ctx.fillRect(x, 0, 4, 256);
    ctx.fillStyle = 'rgba(156, 178, 214, 0.24)';
    ctx.fillRect(x + 4, 0, 3, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createMottledPlasterTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(104);

  ctx.fillStyle = '#e3d8c6';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(206, 192, 172, 0.35)' : 'rgba(245, 238, 226, 0.35)';
    ctx.beginPath();
    ctx.ellipse(rng.next() * 256, rng.next() * 256, 28, 14, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createMullionWindowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#ff9e26');
  grad.addColorStop(0.5, '#ffca5c');
  grad.addColorStop(1, '#ffe89e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = '#4f311a';
  ctx.fillRect(0, 0, 256, 14);
  ctx.fillRect(0, 242, 256, 14);
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(242, 0, 14, 256);
  for (const x of [85, 170]) ctx.fillRect(x - 5, 0, 10, 256);
  for (const y of [85, 170]) ctx.fillRect(0, y - 5, 256, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRamenSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dec7a4';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#634328';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 120);

  ctx.fillStyle = '#4f331c';
  ctx.beginPath();
  ctx.arc(128, 70, 30, 0, Math.PI, false);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(112, 98, 32, 7);

  ctx.strokeStyle = '#4f331c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(118, 68);
  ctx.lineTo(158, 28);
  ctx.moveTo(128, 70);
  ctx.lineTo(168, 36);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createTunerShopBannerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Три культові банери тюнінг-майстерні епохи 2001-2006 (чорно-червоний ADVAN / бірюзовий GReddy / синьо-помаранчевий NOS)
  ctx.fillStyle = '#141926';
  ctx.fillRect(0, 0, 512, 128);

  // Червоний клин ADVAN ліворуч
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(12, 14);
  ctx.lineTo(156, 14);
  ctx.lineTo(136, 114);
  ctx.lineTo(12, 114);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'italic 900 34px sans-serif';
  ctx.fillText('ADVAN', 20, 76);

  // Центральний блок HKS / SPEED SHOP
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(168, 18, 176, 92);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'italic 900 32px sans-serif';
  ctx.fillText('SPEED LAB', 178, 76);

  // Правий блок NITROUS / NOS
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(358, 14, 142, 100);
  ctx.fillStyle = '#fb923c';
  ctx.font = 'italic 900 40px sans-serif';
  ctx.fillText('NOS', 386, 80);

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 122);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCedarSlatTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(505);
  ctx.fillStyle = '#9e724b';
  ctx.fillRect(0, 0, 256, 256);

  // Живі дошки різної ширини й теплоти (НЕ однаковий машинний штрихкод!)
  let x = 0;
  while (x < 256) {
    const w = rng.int(16, 28);
    const tone = rng.int(0, 2);
    ctx.fillStyle = tone === 0 ? '#936741' : tone === 1 ? '#a67952' : '#9c6f48';
    ctx.fillRect(x, 0, w - 2, 256);
    ctx.fillStyle = '#5e3f26';
    ctx.fillRect(x + w - 2, 0, 2, 256);
    x += w;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
