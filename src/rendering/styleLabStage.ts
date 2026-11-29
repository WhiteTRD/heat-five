import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CAR_CATALOG, TuningConfig } from '../vehicles/carCatalog';
import { ART_STYLE_PRESETS, ArtStyleId } from './artStyles';
import {
  createCarContactShadowTexture,
  createSoftVolumetricHeadlightTexture,
} from './carMesh';
import { createRadialGlowTexture } from './cityRenderer';
import { buildStyledCar } from './styledCarBuilder';

export interface LineupCarSlot {
  carIndex: number;
  name: string;
  vibeTag: string;
  worldPos: THREE.Vector3;
}

/**
 * Сцена-вітрина для порівняння візуальних стилів:
 * - Лінійка ВСІХ 5 наявних машин пліч-о-пліч у фірмових комплектаціях
 * - Створений з нуля живий зріз світу позаду них:
 *   1) Міський квартал (японська раменна + майстерня з тканинними шторами noren, маркізою,
 *      кондиціонерами, трубами, автоматом із напоями jihanki, ліхтарями й неоновими вивісками)
 *   2) Заміський Гольф-клуб та Ліс (кам'яні стовпчики, білий паркан Country Club, стрижений газон,
 *      піщаний бункер, лунка з прапорцем №5, гольф-кар та багатоярусні сосни і клени)
 */
export class StyleLabStage {
  public group = new THREE.Group();
  public slots: LineupCarSlot[] = [];

  private contentGroup = new THREE.Group();
  private carGroups: Array<{ group: THREE.Group; baseYaw: number }> = [];
  private showRearPose = false;
  private lanternLights: THREE.PointLight[] = [];
  private disposables: Array<{ dispose: () => void }> = [];
  private currentStyle: ArtStyleId = 'ashen_diorama';

  constructor(initialStyle: ArtStyleId = 'ashen_diorama') {
    this.group.add(this.contentGroup);

    // 3 реальні точкові теплі ліхтарі вздовж тротуару (дають «багаття у темряві» як у Dark Souls!)
    const lampXs = [-8.6, -0.8, 6.8];
    for (const lx of lampXs) {
      const pl = new THREE.PointLight(0xff9d42, 22, 16, 1.75);
      pl.position.set(lx, 3.35, -2.05);
      this.group.add(pl);
      this.lanternLights.push(pl);
    }

    this.rebuild(initialStyle);
  }

  public rebuild(styleId: ArtStyleId): void {
    this.currentStyle = styleId;
    const preset = ART_STYLE_PRESETS[styleId];

    while (this.contentGroup.children.length > 0) {
      this.contentGroup.remove(this.contentGroup.children[0]);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];

    for (const pl of this.lanternLights) {
      pl.color.setHex(preset.lanternHex);
      pl.intensity = preset.lanternIntensity;
    }

    this.buildStreetAndGolfGround(styleId);
    this.buildHandcraftedStorefronts(styleId);
    this.buildCountryClubGolfAndTrees(styleId);
    this.buildStreetLanterns(styleId);
    this.buildFiveCarLineup(styleId);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private buildStreetAndGolfGround(styleId: ArtStyleId): void {
    const isPixelTex = styleId === 'hd2d_noir' || styleId === 'micro_voxel';

    // 1. Основне полотно вологої вулиці (темний базальт/асфальт із мікрозерном і розміткою)
    const roadTex = this.track(createRoadSurfaceTexture(styleId, isPixelTex));
    const roadMat = this.track(
      new THREE.MeshStandardMaterial({
        map: roadTex,
        roughness: styleId === 'satin_touge' ? 0.68 : 0.36,
        metalness: styleId === 'ashen_diorama' ? 0.22 : 0.12,
        envMapIntensity: styleId === 'ashen_diorama' ? 1.15 : 0.85,
      })
    );
    const roadMesh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(36, 16.5)), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, 3.2);
    roadMesh.receiveShadow = true;
    this.contentGroup.add(roadMesh);

    // Дзеркальна дощова калюжа на передньому плані перед авто
    if (styleId !== 'satin_touge') {
      const puddleTex = this.track(createPuddleMaskTexture(isPixelTex));
      const puddleMat = this.track(
        new THREE.MeshStandardMaterial({
          color: styleId === 'ashen_diorama' ? 0x161b26 : 0x1e2940,
          alphaMap: puddleTex,
          transparent: true,
          roughness: 0.05,
          metalness: 0.78,
          envMapIntensity: 1.85,
          depthWrite: false,
        })
      );
      const puddle = new THREE.Mesh(this.track(new THREE.PlaneGeometry(21, 4.4)), puddleMat);
      puddle.rotation.x = -Math.PI / 2;
      puddle.position.set(-0.5, 0.012, 3.95);
      this.contentGroup.add(puddle);
    }

    // 2. Тротуар із кам'яних плит + гранітний бордюр з окремих блоків!
    const walkTex = this.track(createSidewalkStoneTexture(styleId, isPixelTex));
    const walkMat = this.track(
      new THREE.MeshStandardMaterial({
        map: walkTex,
        roughness: 0.72,
        metalness: 0.08,
      })
    );
    const walkMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(36, 0.16, 6.6)), walkMat);
    walkMesh.position.set(0, 0.08, -5.55);
    walkMesh.receiveShadow = true;
    this.contentGroup.add(walkMesh);

    const curbGeos: THREE.BufferGeometry[] = [];
    for (let cx = -15.5; cx <= 15.5; cx += 0.96) {
      const block = new THREE.BoxGeometry(0.91, 0.19, 0.28);
      block.translate(cx, 0.095, -2.18);
      curbGeos.push(block);
    }
    // Чавунна зливова решітка біля бордюру
    for (const gx of [-5.6, 2.2]) {
      for (let bar = -3; bar <= 3; bar++) {
        const slotBar = new THREE.BoxGeometry(0.04, 0.03, 0.42);
        slotBar.translate(gx + bar * 0.075, 0.015, -1.82);
        curbGeos.push(slotBar);
      }
    }
    const mergedCurb = this.track(mergeGeometries(curbGeos));
    for (const g of curbGeos) g.dispose();
    const curbMat = this.track(
      new THREE.MeshStandardMaterial({
        color: styleId === 'ashen_diorama' ? 0x363b46 : 0x4b5568,
        roughness: 0.78,
        metalness: 0.12,
      })
    );
    const curbMesh = new THREE.Mesh(mergedCurb, curbMat);
    curbMesh.castShadow = true;
    curbMesh.receiveShadow = true;
    this.contentGroup.add(curbMesh);
  }

  private buildHandcraftedStorefronts(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';
    const isPx = styleId === 'hd2d_noir' || isVox;

    const brickGeos: THREE.BufferGeometry[] = [];
    const darkWoodGeos: THREE.BufferGeometry[] = [];
    const concreteGeos: THREE.BufferGeometry[] = [];
    const metalGeos: THREE.BufferGeometry[] = [];
    const awningRedGeos: THREE.BufferGeometry[] = [];
    const awningCreamGeos: THREE.BufferGeometry[] = [];
    const warmWindowGeos: THREE.BufferGeometry[] = [];

    const addBox = (
      arr: THREE.BufferGeometry[],
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
      rx = 0
    ) => {
      const g = new THREE.BoxGeometry(sx, sy, sz);
      if (rx !== 0) g.rotateX(rx);
      g.translate(x, y, z);
      arr.push(g);
    };

    // === БУДІВЛЯ 1 (X: -11.4 .. -5.0): Японська Раменна та Майстерня Тюнінгу «深夜麺 · GARAGE» ===
    const b1X = -8.2;
    const b1Z = -5.45;
    // Основний фасад із темної обпаленої деревини й цегли (2 поверхи)
    addBox(brickGeos, 6.2, 5.1, 3.6, b1X, 2.71, b1Z);
    // Карниз між 1 і 2 поверхом + черепичний дашок
    addBox(darkWoodGeos, 6.45, 0.22, 3.9, b1X, 2.68, b1Z + 0.08);
    addBox(darkWoodGeos, 6.55, 0.28, 4.0, b1X, 5.32, b1Z + 0.10);
    // Ребристий парапет даху
    for (let rx = -11.1; rx <= -5.3; rx += 0.36) {
      addBox(darkWoodGeos, 0.16, 0.14, 0.55, rx, 2.82, b1Z + 1.88, 0.28);
    }

    // Світле тепле вікно раменної на 1 поверсі + дерев'яні грати shoji
    addBox(warmWindowGeos, 2.6, 1.55, 0.12, b1X - 1.25, 1.38, b1Z + 1.78);
    for (let gx = -10.6; gx <= -8.3; gx += 0.46) {
      addBox(darkWoodGeos, 0.05, 1.60, 0.16, gx, 1.38, b1Z + 1.80);
    }
    // Вхідні двері праворуч + 3 традиційні тканинні штори Noren (暖簾) над входом!
    addBox(warmWindowGeos, 1.45, 1.95, 0.10, b1X + 1.55, 1.18, b1Z + 1.76);
    addBox(darkWoodGeos, 1.65, 2.05, 0.16, b1X + 1.55, 1.20, b1Z + 1.72);
    for (let ni = -1; ni <= 1; ni++) {
      addBox(
        awningRedGeos,
        0.48,
        0.62,
        isVox ? 0.10 : 0.05,
        b1X + 1.55 + ni * 0.54,
        1.92,
        b1Z + 2.02,
        isVox ? 0 : -0.08
      );
    }

    // Смугаста об'ємна тканинна маркіза (Awning) над вітриною!
    const stripeCount = 9;
    const awnStart = b1X - 2.95;
    const awnStep = 3.5 / stripeCount;
    for (let s = 0; s < stripeCount; s++) {
      addBox(
        s % 2 === 0 ? awningRedGeos : awningCreamGeos,
        awnStep * 0.98,
        0.10,
        0.95,
        awnStart + (s + 0.5) * awnStep,
        2.32,
        b1Z + 2.15,
        0.36
      );
    }

    // Вікна 2 поверху з кованими балкончиками + 2 зовнішні блоки кондиціонерів і труби!
    for (const wx of [b1X - 1.5, b1X + 1.35]) {
      addBox(warmWindowGeos, 1.35, 1.25, 0.10, wx, 3.95, b1Z + 1.78);
      addBox(darkWoodGeos, 1.52, 0.10, 0.24, wx, 3.30, b1Z + 1.86);
      for (let rail = -0.6; rail <= 0.61; rail += 0.24) {
        addBox(metalGeos, 0.035, 0.42, 0.035, wx + rail, 3.52, b1Z + 1.94);
      }
      addBox(metalGeos, 1.48, 0.04, 0.04, wx, 3.74, b1Z + 1.94);
    }
    // Зовнішні кондиціонери (AC compressors) + вентиляційні труби
    for (const ay of [3.15, 4.10]) {
      addBox(awningCreamGeos, 0.68, 0.48, 0.32, b1X - 0.05, ay, b1Z + 1.92);
      addBox(metalGeos, 0.34, 0.34, 0.35, b1X - 0.16, ay, b1Z + 1.93);
    }
    addBox(metalGeos, 0.07, 4.9, 0.07, b1X + 2.86, 2.65, b1Z + 1.84);

    // Вулична складана табличка меню (A-frame sign) та ящики біля входу
    addBox(darkWoodGeos, 0.46, 0.68, 0.06, -5.65, 0.48, -3.15, -0.18);
    addBox(darkWoodGeos, 0.46, 0.68, 0.06, -5.65, 0.48, -3.02, 0.18);
    addBox(awningRedGeos, 0.48, 0.36, 0.38, -10.85, 0.34, -3.38);
    addBox(awningRedGeos, 0.44, 0.34, 0.36, -10.82, 0.68, -3.40);

    // === БУДІВЛЯ 2 (X: -4.4 .. +0.5): Кутова кав'ярня та вініловий магазин «TOUGE COFFEE» ===
    const b2X = -1.95;
    const b2Z = -5.35;
    addBox(concreteGeos, 4.7, 4.35, 3.4, b2X, 2.33, b2Z);
    addBox(darkWoodGeos, 4.9, 0.22, 3.6, b2X, 4.56, b2Z + 0.06);
    // Велика кутова тепла вітрина кав'ярні
    addBox(warmWindowGeos, 2.75, 1.75, 0.12, b2X - 0.55, 1.32, b2Z + 1.68);
    addBox(darkWoodGeos, 2.95, 0.16, 0.32, b2X - 0.55, 2.26, b2Z + 1.76);
    // Огородження на даху + водонапірна бочка на сталевих опорах!
    for (let gx = -4.1; gx <= 0.2; gx += 0.55) {
      addBox(metalGeos, 0.04, 0.52, 0.04, gx, 4.92, b2Z + 1.66);
    }
    addBox(metalGeos, 4.4, 0.045, 0.045, b2X, 5.18, b2Z + 1.66);
    const tankCyl = new THREE.CylinderGeometry(0.56, 0.56, 1.15, isVox ? 8 : 16);
    tankCyl.translate(b2X + 1.1, 5.45, b2Z - 0.4);
    metalGeos.push(tankCyl);
    addBox(metalGeos, 0.9, 0.45, 0.9, b2X + 1.1, 4.82, b2Z - 0.4);

    // Японський вуличний автомат із напоями (Jihanki) — у Dark Souls похмурий кований корпус, у решті класичний!
    const vendTex = this.track(createVendingMachineTexture(styleId, isPx));
    const vendMat = this.track(
      new THREE.MeshStandardMaterial({
        map: vendTex,
        emissiveMap: vendTex,
        emissive: new THREE.Color(styleId === 'ashen_diorama' ? 0xffb36b : 0xffffff),
        emissiveIntensity: styleId === 'ashen_diorama' ? 0.42 : 0.62,
        roughness: 0.42,
      })
    );
    const vendMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.96, 1.86, 0.68)), vendMat);
    vendMesh.position.set(-0.22, 1.09, -3.42);
    vendMesh.castShadow = true;
    this.contentGroup.add(vendMesh);

    // Світлові вивіски з авторськими японськими написами (вертикальна + горизонтальна без розтягування!)
    const sign1Tex = this.track(createShopSignTexture('深夜麺', 'GARAGE', '#f59e0b', '#161922', isPx));
    const sign1Mat = this.track(
      new THREE.MeshBasicMaterial({
        map: sign1Tex,
      })
    );
    const sign1 = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.68, 2.15, 0.22)), sign1Mat);
    sign1.position.set(-4.82, 3.65, -3.22);
    this.contentGroup.add(sign1);
    addBox(metalGeos, 0.36, 0.07, 0.07, -5.02, 4.35, -3.45);
    addBox(metalGeos, 0.36, 0.07, 0.07, -5.02, 2.95, -3.45);

    const sign2Tex = this.track(createHorizontalSignTexture('珈琲館 · TOUGE', '#fed7aa', '#241a16', isPx));
    const sign2Mat = this.track(new THREE.MeshBasicMaterial({ map: sign2Tex }));
    const sign2 = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.35, 0.56, 0.16)), sign2Mat);
    sign2.position.set(b2X - 0.55, 2.75, b2Z + 1.80);
    this.contentGroup.add(sign2);

    // Підвісний паперовий ліхтарик Chochin біля входу в раменну
    const chochinGeo = isVox
      ? new THREE.BoxGeometry(0.32, 0.46, 0.32)
      : new THREE.CylinderGeometry(0.16, 0.14, 0.46, 12);
    const chochinMat = this.track(new THREE.MeshBasicMaterial({ color: 0xff7b38 }));
    const chochin = new THREE.Mesh(this.track(chochinGeo), chochinMat);
    chochin.position.set(b1X + 2.52, 1.96, b1Z + 2.08);
    this.contentGroup.add(chochin);

    // Злиття геометрій будівель по матеріалах
    const brickTex = this.track(createFacadeWallTexture('#2b2628', '#1f1b1d', isPx));
    const brickMat = this.track(
      new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.85, metalness: 0.05 })
    );
    const woodMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x1d1816, roughness: 0.78, metalness: 0.08 })
    );
    const concTex = this.track(createFacadeWallTexture('#3c424f', '#313744', isPx));
    const concMat = this.track(
      new THREE.MeshStandardMaterial({ map: concTex, roughness: 0.76, metalness: 0.08 })
    );
    const metalMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x647084, roughness: 0.42, metalness: 0.68 })
    );
    const awnRedMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x8f2d28, roughness: 0.82 })
    );
    const awnCreamMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.76 })
    );
    const warmWinTex = this.track(createWarmInteriorWindowTexture(isPx));
    const warmWinMat = this.track(
      new THREE.MeshBasicMaterial({
        map: warmWinTex,
      })
    );

    const addBatch = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true) => {
      if (geos.length === 0) return;
      const mg = this.track(mergeGeometries(geos));
      for (const g of geos) g.dispose();
      const mesh = new THREE.Mesh(mg, mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      this.contentGroup.add(mesh);
    };

    addBatch(brickGeos, brickMat);
    addBatch(darkWoodGeos, woodMat);
    addBatch(concreteGeos, concMat);
    addBatch(metalGeos, metalMat);
    addBatch(awningRedGeos, awnRedMat);
    addBatch(awningCreamGeos, awnCreamMat);
    addBatch(warmWindowGeos, warmWinMat, false);
  }

  private buildCountryClubGolfAndTrees(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';
    const isPx = styleId === 'hd2d_noir' || isVox;

    // 1. Смугастий газон гольф-поля (Fairway) праворуч позаду машин (X: +1.0 .. +16.0, Z: -8.8 .. -2.5)
    const turfTex = this.track(createGolfFairwayTexture(styleId, isPx));
    const turfMat = this.track(
      new THREE.MeshStandardMaterial({
        map: turfTex,
        roughness: 0.86,
        metalness: 0.02,
      })
    );
    const turfMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(15.2, 0.22, 6.4)), turfMat);
    turfMesh.position.set(8.6, 0.17, -5.65);
    turfMesh.receiveShadow = true;
    this.contentGroup.add(turfMesh);

    // 2. Світлий піщаний бункер (Sand Trap) та оксамитовий паттінг-грін з лункою і прапорцем №5!
    const sandGeo = isVox
      ? new THREE.BoxGeometry(2.6, 0.10, 1.65)
      : new THREE.CylinderGeometry(1.35, 1.45, 0.10, 18);
    if (!isVox) sandGeo.scale(1.15, 1, 0.72);
    const sandMat = this.track(
      new THREE.MeshStandardMaterial({
        color: styleId === 'ashen_diorama' ? 0xb5a484 : 0xdccaa2,
        roughness: 0.92,
      })
    );
    const sandMesh = new THREE.Mesh(this.track(sandGeo), sandMat);
    sandMesh.position.set(4.35, 0.26, -4.45);
    sandMesh.receiveShadow = true;
    this.contentGroup.add(sandMesh);

    const greenGeo = isVox
      ? new THREE.BoxGeometry(3.4, 0.12, 2.3)
      : new THREE.CylinderGeometry(1.75, 1.9, 0.12, 22);
    if (!isVox) greenGeo.scale(1.1, 1, 0.78);
    const greenMat = this.track(
      new THREE.MeshStandardMaterial({
        color: styleId === 'ashen_diorama' ? 0x2d4a38 : 0x3b6e4c,
        roughness: 0.78,
      })
    );
    const greenMesh = new THREE.Mesh(this.track(greenGeo), greenMat);
    greenMesh.position.set(7.35, 0.27, -4.95);
    greenMesh.receiveShadow = true;
    this.contentGroup.add(greenMesh);

    // Лунка + білий флагшток + червоний прапорець гольф-клубу
    const poleGeo = this.track(new THREE.CylinderGeometry(0.026, 0.026, 1.85, 8));
    const whiteMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.55 })
    );
    const poleMesh = new THREE.Mesh(poleGeo, whiteMat);
    poleMesh.position.set(7.45, 1.20, -4.95);
    poleMesh.castShadow = true;
    this.contentGroup.add(poleMesh);

    const pennantGeo = this.track(new THREE.BoxGeometry(0.52, 0.30, 0.03));
    const pennantMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0xc83232, roughness: 0.65 })
    );
    const pennant = new THREE.Mesh(pennantGeo, pennantMat);
    pennant.position.set(7.72, 1.96, -4.95);
    pennant.castShadow = true;
    this.contentGroup.add(pennant);

    // 3. Кам'яні стовпчики в'їзду Country Club + білий дерев'яний паркан (який у грі можна проламувати!)
    const stoneGeos: THREE.BufferGeometry[] = [];
    const fenceGeos: THREE.BufferGeometry[] = [];

    for (const px of [1.35, 12.8]) {
      const pillar = new THREE.BoxGeometry(0.56, 1.18, 0.56);
      pillar.translate(px, 0.74, -2.68);
      stoneGeos.push(pillar);
      const cap = new THREE.BoxGeometry(0.66, 0.12, 0.66);
      cap.translate(px, 1.36, -2.68);
      stoneGeos.push(cap);
    }

    for (let fx = 1.85; fx <= 12.3; fx += 1.45) {
      const post = new THREE.BoxGeometry(0.11, 0.82, 0.11);
      post.translate(fx, 0.56, -2.68);
      fenceGeos.push(post);
    }
    // Дві горизонтальні поперечини білого паркану гольф-клубу
    const railTop = new THREE.BoxGeometry(11.1, 0.08, 0.06);
    railTop.translate(7.1, 0.82, -2.68);
    fenceGeos.push(railTop);
    const railBot = new THREE.BoxGeometry(11.1, 0.08, 0.06);
    railBot.translate(7.1, 0.50, -2.68);
    fenceGeos.push(railBot);

    // 4. Деталізований мініатюрний Гольф-Карт (Golf Cart) на доріжці клубу!
    const cartX = 10.35;
    const cartZ = -4.55;
    const cartGeos: THREE.BufferGeometry[] = [];
    const cartBase = new THREE.BoxGeometry(1.18, 0.36, 1.95);
    cartBase.translate(0, 0.36, 0);
    cartGeos.push(cartBase);
    const cartNose = new THREE.BoxGeometry(1.12, 0.34, 0.58);
    cartNose.rotateX(0.28);
    cartNose.translate(0, 0.44, 0.72);
    cartGeos.push(cartNose);
    // Світлий тент гольф-кару на 4 тонких стійках
    const canopy = new THREE.BoxGeometry(1.24, 0.08, 1.62);
    canopy.translate(0, 1.48, -0.10);
    fenceGeos.push(this.transformTemp(canopy, cartX, cartZ, -0.45));
    for (const sx of [-0.52, 0.52]) {
      for (const sz of [-0.76, 0.56]) {
        const strut = new THREE.BoxGeometry(0.045, 0.92, 0.045);
        strut.translate(sx, 1.0, sz);
        stoneGeos.push(this.transformTemp(strut, cartX, cartZ, -0.45));
      }
      for (const wz of [-0.66, 0.66]) {
        const cw = new THREE.CylinderGeometry(0.20, 0.20, 0.16, isVox ? 8 : 14);
        cw.rotateZ(Math.PI / 2);
        cw.translate(sx, 0.20, wz);
        stoneGeos.push(this.transformTemp(cw, cartX, cartZ, -0.45));
      }
    }
    const cartMerged = this.track(mergeGeometries(cartGeos));
    for (const g of cartGeos) g.dispose();
    cartMerged.rotateY(-0.45);
    cartMerged.translate(cartX, 0.18, cartZ);
    const cartBodyMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x203a2d, roughness: 0.42, metalness: 0.25 })
    );
    const cartMesh = new THREE.Mesh(cartMerged, cartBodyMat);
    cartMesh.castShadow = true;
    this.contentGroup.add(cartMesh);

    const mergedStone = this.track(mergeGeometries(stoneGeos));
    for (const g of stoneGeos) g.dispose();
    const stoneMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x3b404c, roughness: 0.82 })
    );
    const stoneMesh = new THREE.Mesh(mergedStone, stoneMat);
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    this.contentGroup.add(stoneMesh);

    const mergedFence = this.track(mergeGeometries(fenceGeos));
    for (const g of fenceGeos) g.dispose();
    const fenceMesh = new THREE.Mesh(mergedFence, whiteMat);
    fenceMesh.castShadow = true;
    fenceMesh.receiveShadow = true;
    this.contentGroup.add(fenceMesh);

    // 5. Багатоярусні дерева ручної роботи (Японські чорні сосни + осінній червоний клен біля вулиці!)
    const trunkGeos: THREE.BufferGeometry[] = [];
    const pineNeedleGeos: THREE.BufferGeometry[] = [];
    const mapleLeafGeos: THREE.BufferGeometry[] = [];

    const addPineTree = (tx: number, tz: number, scale: number) => {
      const trunk = isVox
        ? new THREE.BoxGeometry(0.28 * scale, 2.2 * scale, 0.28 * scale)
        : new THREE.CylinderGeometry(0.11 * scale, 0.20 * scale, 2.2 * scale, 8);
      trunk.translate(tx, 1.1 * scale, tz);
      trunkGeos.push(trunk);

      // 4 асиметричні яруси хвої
      for (let tier = 0; tier < 4; tier++) {
        const r = (1.38 - tier * 0.25) * scale;
        const h = (0.95 - tier * 0.10) * scale;
        const y = (1.55 + tier * 0.68) * scale;
        const ox = Math.sin(tier * 2.1 + tx) * 0.08;
        if (isVox) {
          // Справжня східчаста воксельна піраміда хвої!
          for (let step = 0; step < 3; step++) {
            const sr = r * (1 - step * 0.26) * 1.45;
            const b = new THREE.BoxGeometry(sr, h * 0.36, sr);
            b.translate(tx + ox, y + step * h * 0.30, tz);
            pineNeedleGeos.push(b);
          }
        } else {
          const cone = new THREE.ConeGeometry(r, h, styleId === 'satin_touge' ? 7 : 12);
          cone.translate(tx + ox, y, tz);
          pineNeedleGeos.push(cone);
        }
      }
    };

    const addAutumnMaple = (tx: number, tz: number, scale: number) => {
      const trunk = isVox
        ? new THREE.BoxGeometry(0.24 * scale, 1.85 * scale, 0.24 * scale)
        : new THREE.CylinderGeometry(0.09 * scale, 0.16 * scale, 1.85 * scale, 8);
      trunk.translate(tx, 0.95 * scale, tz);
      trunkGeos.push(trunk);

      const puffs: Array<[number, number, number, number]> = [
        [0, 2.25, 0, 0.92],
        [-0.55, 1.95, 0.25, 0.72],
        [0.58, 2.05, -0.20, 0.76],
        [0.12, 2.68, 0.10, 0.68],
      ];
      for (const [ox, oy, oz, pr] of puffs) {
        const leaf = isVox
          ? new THREE.BoxGeometry(pr * 1.55 * scale, pr * 1.15 * scale, pr * 1.55 * scale)
          : new THREE.DodecahedronGeometry(pr * scale, styleId === 'satin_touge' ? 0 : 1);
        leaf.translate(tx + ox * scale, oy * scale, tz + oz * scale);
        mapleLeafGeos.push(leaf);
      }
    };

    addPineTree(2.8, -6.5, 1.12);
    addPineTree(6.0, -7.2, 1.28);
    addPineTree(9.4, -7.0, 1.18);
    addPineTree(12.2, -6.2, 1.05);
    // Акцентні осінні клени на межі міста та гольф-клубу (теплий контраст багряного листя!)
    addAutumnMaple(0.95, -4.15, 0.92);
    addAutumnMaple(-12.1, -3.85, 0.96);

    const trunkMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x2c201b, roughness: 0.92 })
    );
    const pineMat = this.track(
      new THREE.MeshStandardMaterial({
        color: styleId === 'ashen_diorama' ? 0x1e3329 : 0x254736,
        roughness: 0.82,
        flatShading: styleId === 'satin_touge',
      })
    );
    const mapleMat = this.track(
      new THREE.MeshStandardMaterial({
        color: styleId === 'ashen_diorama' ? 0x8f3926 : 0xb8462a,
        roughness: 0.78,
        flatShading: styleId === 'satin_touge',
      })
    );

    const addTreeBatch = (geos: THREE.BufferGeometry[], mat: THREE.Material) => {
      if (geos.length === 0) return;
      const mg = this.track(mergeGeometries(geos));
      for (const g of geos) g.dispose();
      const m = new THREE.Mesh(mg, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      this.contentGroup.add(m);
    };

    addTreeBatch(trunkGeos, trunkMat);
    addTreeBatch(pineNeedleGeos, pineMat);
    addTreeBatch(mapleLeafGeos, mapleMat);
  }

  private transformTemp(
    geo: THREE.BufferGeometry,
    tx: number,
    tz: number,
    rotY: number
  ): THREE.BufferGeometry {
    geo.rotateY(rotY);
    geo.translate(tx, 0.18, tz);
    return geo;
  }

  private buildStreetLanterns(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';
    const preset = ART_STYLE_PRESETS[styleId];
    const ironGeos: THREE.BufferGeometry[] = [];
    const bulbGeos: THREE.BufferGeometry[] = [];

    const lampXs = [-8.6, -0.8, 6.8];
    const glowTex = this.track(createRadialGlowTexture('#ffaa44'));
    const haloMat = this.track(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    for (const lx of lampXs) {
      const base = isVox
        ? new THREE.BoxGeometry(0.28, 0.48, 0.28)
        : new THREE.CylinderGeometry(0.11, 0.16, 0.48, 10);
      base.translate(lx, 0.40, -2.42);
      ironGeos.push(base);

      const post = isVox
        ? new THREE.BoxGeometry(0.12, 3.05, 0.12)
        : new THREE.CylinderGeometry(0.05, 0.075, 3.05, 10);
      post.translate(lx, 2.12, -2.42);
      ironGeos.push(post);

      const arm = new THREE.BoxGeometry(0.08, 0.08, 0.56);
      arm.rotateX(0.22);
      arm.translate(lx, 3.58, -2.18);
      ironGeos.push(arm);

      const hood = isVox
        ? new THREE.BoxGeometry(0.32, 0.10, 0.32)
        : new THREE.ConeGeometry(0.22, 0.14, 6);
      hood.translate(lx, 3.55, -1.96);
      ironGeos.push(hood);

      const lanternGlass = isVox
        ? new THREE.BoxGeometry(0.20, 0.24, 0.20)
        : new THREE.CylinderGeometry(0.12, 0.09, 0.24, 6);
      lanternGlass.translate(lx, 3.38, -1.96);
      bulbGeos.push(lanternGlass);

      // М'який ореол тепла на тротуарі й асфальті під ліхтарем
      const groundPool = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.6, 5.6)), haloMat);
      groundPool.rotation.x = -Math.PI / 2;
      groundPool.position.set(lx, 0.022, -1.65);
      this.contentGroup.add(groundPool);
    }

    const ironMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 0.48, metalness: 0.72 })
    );
    const bulbMat = this.track(new THREE.MeshBasicMaterial({ color: preset.lanternHex }));

    const mergedIron = this.track(mergeGeometries(ironGeos));
    for (const g of ironGeos) g.dispose();
    const ironMesh = new THREE.Mesh(mergedIron, ironMat);
    ironMesh.castShadow = true;
    this.contentGroup.add(ironMesh);

    const mergedBulb = this.track(mergeGeometries(bulbGeos));
    for (const g of bulbGeos) g.dispose();
    this.contentGroup.add(new THREE.Mesh(mergedBulb, bulbMat));
  }

  public toggleCarFrontRearPose(): boolean {
    this.showRearPose = !this.showRearPose;
    for (const item of this.carGroups) {
      item.group.rotation.y = item.baseYaw + (this.showRearPose ? Math.PI : 0);
    }
    return this.showRearPose;
  }

  private buildFiveCarLineup(styleId: ArtStyleId): void {
    this.slots = [];
    this.carGroups = [];

    // Класичний журнальний ракурс 3/4 СПЕРЕДУ (видно фари, похилий капот, інтеркулер, нагнітач V8, арки та диски!)
    const configs: Array<{
      x: number;
      z: number;
      yaw: number;
      tuning: TuningConfig;
    }> = [
      {
        x: -7.55,
        z: 1.05,
        yaw: Math.PI - 0.56,
        tuning: {
          carIndex: 0, // Hachi-Roku 86
          engineLevel: 3,
          aeroStage: 1,
          suspension: 'street',
          paintIndex: 3, // Panda White
          neonIndex: 0,
          rimIndex: 0, // Bronze Watanabe
          liveryIndex: 1, // Carbon Hood
        },
      },
      {
        x: -3.78,
        z: 0.72,
        yaw: Math.PI - 0.52,
        tuning: {
          carIndex: 1, // Tokyo Silvia S15
          engineLevel: 4,
          aeroStage: 3,
          suspension: 'stance',
          paintIndex: 0, // VeilSide Orange/Copper
          neonIndex: 1,
          rimIndex: 0,
          liveryIndex: 2, // VeilSide
        },
      },
      {
        x: 0.0,
        z: 0.52,
        yaw: Math.PI - 0.48,
        tuning: {
          carIndex: 2, // Dom's Charger 70
          engineLevel: 5,
          aeroStage: 1,
          suspension: 'street',
          paintIndex: 4, // Matte Onyx
          neonIndex: 5,
          rimIndex: 1, // Chrome Lip
          liveryIndex: 3, // Twin Stripes
        },
      },
      {
        x: 3.82,
        z: 0.72,
        yaw: Math.PI - 0.44,
        tuning: {
          carIndex: 3, // Baja Raid 4x4
          engineLevel: 4,
          aeroStage: 2,
          suspension: 'rally',
          paintIndex: 7, // Tactical Olive/Jade
          neonIndex: 0,
          rimIndex: 0,
          liveryIndex: 0,
        },
      },
      {
        x: 7.62,
        z: 1.05,
        yaw: Math.PI - 0.40,
        tuning: {
          carIndex: 4, // Skyline GT-34
          engineLevel: 5,
          aeroStage: 3,
          suspension: 'stance',
          paintIndex: 1, // Bayside Blue
          neonIndex: 1,
          rimIndex: 1,
          liveryIndex: 0,
        },
      },
    ];

    const shadowTex = this.track(createCarContactShadowTexture());
    const shadowMat = this.track(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      })
    );

    const beamTex = this.track(createSoftVolumetricHeadlightTexture());
    const beamMat = this.track(
      new THREE.MeshBasicMaterial({
        map: beamTex,
        color: styleId === 'ashen_diorama' ? 0xffe0a8 : 0xdceeff,
        transparent: true,
        opacity: styleId === 'satin_touge' ? 0.18 : 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    for (const cfg of configs) {
      const spec = CAR_CATALOG[cfg.tuning.carIndex];
      const built = buildStyledCar(cfg.tuning, styleId);
      for (const d of built.disposables) {
        this.disposables.push(d);
      }

      const carGroup = new THREE.Group();
      for (const bm of built.bodyMeshes) {
        carGroup.add(bm);
      }
      // Легкий шоурумний поворот передніх коліс для динаміки пози!
      built.wheelFL.rotation.y = 0.24;
      built.wheelFR.rotation.y = 0.24;
      carGroup.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

      const sh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.6, 4.0)), shadowMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.022;
      sh.scale.set(spec.width / 2.0, spec.length / 3.3, 1);
      carGroup.add(sh);

      const beam = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.6, 8.8)), beamMat);
      beam.rotation.x = -Math.PI / 2;
      beam.position.set(0, 0.028, -spec.length * 0.5 - 3.9);
      carGroup.add(beam);

      carGroup.position.set(cfg.x, 0, cfg.z);
      carGroup.rotation.y = cfg.yaw + (this.showRearPose ? Math.PI : 0);
      this.contentGroup.add(carGroup);
      this.carGroups.push({ group: carGroup, baseYaw: cfg.yaw });

      this.slots.push({
        carIndex: cfg.tuning.carIndex,
        name: spec.name,
        vibeTag: spec.vibeTag,
        worldPos: new THREE.Vector3(cfg.x, 0.12, cfg.z + spec.length * 0.56),
      });
    }
  }

  public get activeStyle(): ArtStyleId {
    return this.currentStyle;
  }
}

/* ================= ПРОЦЕДУРНІ ТЕКСТУРИ СВІТУ З НУЛЯ ================= */

function createRoadSurfaceTexture(styleId: ArtStyleId, pixelMode: boolean): THREE.CanvasTexture {
  const W = pixelMode ? 256 : 512;
  const H = pixelMode ? 128 : 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const baseHex =
    styleId === 'ashen_diorama'
      ? '#1b1e26'
      : styleId === 'satin_touge'
        ? '#28303e'
        : '#1e2536';
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, W, H);

  // Природне зерно асфальту / кам'яної крихти
  for (let i = 0; i < (pixelMode ? 2200 : 7000); i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const y = (Math.sin(i * 78.233) * 29432.123) % 1;
    const px = Math.floor(Math.abs(x) * W);
    const py = Math.floor(Math.abs(y) * H);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(px, py, pixelMode ? 1 : 2, pixelMode ? 1 : 2);
  }

  // Потерта дорожня розмітка (подвійна жовто-бурштинова чи біла пунктирна лінія + зебра зліва)
  ctx.fillStyle = styleId === 'ashen_diorama' ? 'rgba(214, 168, 96, 0.42)' : 'rgba(226, 232, 240, 0.46)';
  const dashY = Math.floor(H * 0.56);
  for (let dx = 12; dx < W; dx += Math.floor(W / 7)) {
    ctx.fillRect(dx, dashY, Math.floor(W / 13), Math.max(2, Math.floor(H * 0.018)));
  }

  // Пішохідний перехід ліворуч біля раменної
  ctx.fillStyle = 'rgba(226, 232, 240, 0.34)';
  for (let zy = Math.floor(H * 0.14); zy < Math.floor(H * 0.48); zy += Math.floor(H * 0.075)) {
    ctx.fillRect(Math.floor(W * 0.08), zy, Math.floor(W * 0.07), Math.max(3, Math.floor(H * 0.04)));
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  } else {
    tex.anisotropy = 4;
  }
  tex.needsUpdate = true;
  return tex;
}

function createPuddleMaskTexture(pixelMode: boolean): THREE.CanvasTexture {
  const S = pixelMode ? 96 : 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, S, S);

  const grad = ctx.createRadialGradient(S * 0.5, S * 0.5, S * 0.08, S * 0.5, S * 0.5, S * 0.48);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.68, '#b8b8b8');
  grad.addColorStop(1, '#000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(c);
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}

function createSidewalkStoneTexture(styleId: ArtStyleId, pixelMode: boolean): THREE.CanvasTexture {
  const W = pixelMode ? 128 : 256;
  const H = pixelMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = styleId === 'ashen_diorama' ? '#262932' : '#323948';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(10, 12, 18, 0.45)';
  ctx.lineWidth = 1;
  const step = pixelMode ? 16 : 32;
  for (let x = 0; x <= W; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1.5);
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}

function createGolfFairwayTexture(styleId: ArtStyleId, pixelMode: boolean): THREE.CanvasTexture {
  const S = pixelMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  const c1 = styleId === 'ashen_diorama' ? '#20362a' : '#2a4d38';
  const c2 = styleId === 'ashen_diorama' ? '#253e30' : '#315941';
  const stripeW = S / 8;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? c1 : c2;
    ctx.fillRect(i * stripeW, 0, stripeW, S);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}

function createFacadeWallTexture(
  colA: string,
  colB: string,
  pixelMode: boolean
): THREE.CanvasTexture {
  const S = pixelMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = colA;
  ctx.fillRect(0, 0, S, S);

  const rowH = pixelMode ? 8 : 16;
  const brickW = pixelMode ? 16 : 32;
  ctx.fillStyle = colB;
  for (let y = 0; y < S; y += rowH) {
    const shift = ((y / rowH) % 2) * (brickW * 0.5);
    ctx.fillRect(0, y, S, 1);
    for (let x = shift; x < S; x += brickW) {
      ctx.fillRect(x, y, 1, rowH);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}

function createWarmInteriorWindowTexture(pixelMode: boolean): THREE.CanvasTexture {
  const S = pixelMode ? 48 : 96;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0, '#ffcf86');
  grad.addColorStop(0.55, '#d98238');
  grad.addColorStop(1, '#592e16');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Силует барної стійки та підвісних ламп всередині магазину!
  ctx.fillStyle = 'rgba(24, 16, 14, 0.72)';
  ctx.fillRect(0, Math.floor(S * 0.68), S, Math.floor(S * 0.32));
  ctx.fillStyle = '#fff3c4';
  ctx.fillRect(Math.floor(S * 0.25), Math.floor(S * 0.18), Math.floor(S * 0.14), Math.floor(S * 0.12));
  ctx.fillRect(Math.floor(S * 0.62), Math.floor(S * 0.18), Math.floor(S * 0.14), Math.floor(S * 0.12));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}

function createVendingMachineTexture(styleId: ArtStyleId, pixelMode: boolean): THREE.CanvasTexture {
  const W = pixelMode ? 32 : 64;
  const H = pixelMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const isDark = styleId === 'ashen_diorama';
  ctx.fillStyle = isDark ? '#262b36' : '#dce4f0';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = isDark ? '#181c24' : '#1e3a5f';
  ctx.fillRect(0, Math.floor(H * 0.62), W, Math.floor(H * 0.38));

  // Світла вітрина з кольоровими рядами баночок напоїв
  ctx.fillStyle = isDark ? '#ffdfa8' : '#f8fafc';
  ctx.fillRect(Math.floor(W * 0.12), Math.floor(H * 0.08), Math.floor(W * 0.76), Math.floor(H * 0.46));

  const canColors = isDark
    ? ['#99332b', '#3a5a78', '#3c6648', '#b87a28']
    : ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b'];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = canColors[(row + col) % canColors.length];
      ctx.fillRect(
        Math.floor(W * (0.18 + col * 0.16)),
        Math.floor(H * (0.13 + row * 0.14)),
        Math.max(2, Math.floor(W * 0.11)),
        Math.max(4, Math.floor(H * 0.09))
      );
    }
  }
  // Віконце видачі внизу
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(Math.floor(W * 0.18), Math.floor(H * 0.74), Math.floor(W * 0.64), Math.floor(H * 0.14));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}

function createShopSignTexture(
  kanji: string,
  sub: string,
  fg: string,
  bg: string,
  pixelMode: boolean
): THREE.CanvasTexture {
  const W = pixelMode ? 64 : 128;
  const H = pixelMode ? 128 : 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg;
  ctx.lineWidth = pixelMode ? 3 : 6;
  ctx.strokeRect(4, 4, W - 8, H - 8);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(W * 0.44)}px sans-serif`;
  const chars = Array.from(kanji);
  chars.forEach((ch, idx) => {
    ctx.fillText(ch, W * 0.5, H * (0.20 + idx * 0.22));
  });
  ctx.font = `bold ${Math.floor(W * 0.18)}px sans-serif`;
  ctx.fillText(sub, W * 0.5, H * 0.86);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}


function createHorizontalSignTexture(
  label: string,
  fg: string,
  bg: string,
  pixelMode: boolean
): THREE.CanvasTexture {
  const W = pixelMode ? 128 : 256;
  const H = pixelMode ? 32 : 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg;
  ctx.lineWidth = pixelMode ? 2 : 4;
  ctx.strokeRect(3, 3, W - 6, H - 6);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(H * 0.46)}px sans-serif`;
  ctx.fillText(label, W * 0.5, H * 0.54);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (pixelMode) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  return tex;
}
