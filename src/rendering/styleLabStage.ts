import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CAR_CATALOG, NEON_PRESETS, TuningConfig } from '../vehicles/carCatalog';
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
 * Повномасштабний живий сет у дусі «The Fast and the Furious (2001) × Tokyo Drift (2006)»:
 * - Ліворуч/позаду: відкритий бокс тюнінг-майстерні «深夜工房 · HAN’S GARAGE» з двостійковим підйомником,
 *   червоними інструментальними шафами, вежами напівсліків, бочками Motul, люмінесцентними лампами під стелею
 *   та неоновими вивісками японських провулків.
 * - На задньому плані зверху: бетонна естакада швидкісного шосе Shuto Expressway з натрієвими ліхтарями,
 *   колонами у чорно-жовтій розмітці та токійські стовпи з провислими лініями електропередач.
 * - Праворуч: в'їзд до заміського Country Club гольф-поля з розлогими гіллястими деревами (без «конусних ялинок»!),
 *   піщаним бункером, прапорцем і гольф-каром.
 * - На передньому плані: 5 витягнутих низьких авто (2.55:1) на мокрому асфальті з розміткою «止まれ»,
 *   люком із парою, неоном днища й горизонтальними анаморфними бліками фар!
 */
export class StyleLabStage {
  public group = new THREE.Group();
  public slots: LineupCarSlot[] = [];

  private contentGroup = new THREE.Group();
  private carGroups: Array<{ group: THREE.Group; baseYaw: number }> = [];
  private showRearPose = false;

  private sodiumLights: THREE.PointLight[] = [];
  private garageBayLights: THREE.PointLight[] = [];
  private steamMeshes: THREE.Mesh[] = [];
  private disposables: Array<{ dispose: () => void }> = [];
  private currentStyle: ArtStyleId = 'tokyo_2003';

  constructor(initialStyle: ArtStyleId = 'tokyo_2003') {
    this.group.add(this.contentGroup);

    // Теплі натрієві ліхтарі вулиці та естакади (золотисто-бурштинове світло старого Форсажу!)
    for (const [lx, ly, lz] of [
      [-9.2, 4.4, -2.2],
      [0.6, 4.4, -2.2],
      [8.4, 4.4, -2.2],
    ]) {
      const pl = new THREE.PointLight(0xff9b30, 30, 22, 1.65);
      pl.position.set(lx, ly, lz);
      this.group.add(pl);
      this.sodiumLights.push(pl);
    }

    // Люмінесцентне бірюзово-зелене світло всередині відкритого тюнінг-гаража Ханна!
    for (const gx of [-8.4, -4.6]) {
      const gl = new THREE.PointLight(0x4efce0, 26, 15, 1.6);
      gl.position.set(gx, 3.05, -5.6);
      this.group.add(gl);
      this.garageBayLights.push(gl);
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
    this.steamMeshes = [];

    for (const pl of this.sodiumLights) {
      pl.color.setHex(preset.lanternHex);
      pl.intensity = preset.lanternIntensity;
    }
    for (const gl of this.garageBayLights) {
      gl.color.setHex(preset.garageFluorescentHex);
      gl.intensity = preset.garageFluorescentIntensity;
    }

    this.buildWetTokyoStreetAndSteam(styleId);
    this.buildOpenTuningGarageAndIzakaya(styleId);
    this.buildShutoOverpassAndPowerLines(styleId);
    this.buildCountryClubAndBranchingTrees(styleId);
    this.buildFiveCarLineup(styleId);
  }

  public animate(elapsed: number): void {
    for (let i = 0; i < this.steamMeshes.length; i++) {
      const m = this.steamMeshes[i];
      const phase = (elapsed * 0.42 + i * 0.33) % 1;
      m.position.y = 0.12 + phase * 1.45;
      m.position.x = -5.6 + Math.sin(elapsed * 1.1 + i) * 0.22 + phase * 0.35;
      const sc = 0.55 + phase * 1.35;
      m.scale.setScalar(sc);
      (m.material as THREE.MeshBasicMaterial).opacity = Math.sin(phase * Math.PI) * 0.16;
    }
  }

  public toggleCarFrontRearPose(): boolean {
    this.showRearPose = !this.showRearPose;
    for (const item of this.carGroups) {
      item.group.rotation.y = item.baseYaw + (this.showRearPose ? Math.PI : 0);
    }
    return this.showRearPose;
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private buildWetTokyoStreetAndSteam(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';

    // 1. Широке мокре полотно нічного асфальту з масляним блиском, слідами дрифту й написом «止まれ»!
    const roadTex = this.track(createTokyoWetAsphaltTexture(isVox));
    const roadRoughTex = this.track(createWetAsphaltRoughnessMap(isVox));
    const roadMat = this.track(
      new THREE.MeshStandardMaterial({
        map: roadTex,
        roughnessMap: roadRoughTex,
        roughness: 0.72,
        metalness: 0.28,
        envMapIntensity: styleId === 'tokyo_2003' ? 1.65 : 1.25,
      })
    );
    const roadMesh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(46, 24)), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, 3.5);
    roadMesh.receiveShadow = true;
    this.contentGroup.add(roadMesh);

    // Тротуар із темних бетонних плит, бордюрів і заїздного пандуса перед гаражем
    const walkTex = this.track(createSidewalkConcreteTexture(isVox));
    const walkMat = this.track(
      new THREE.MeshStandardMaterial({
        map: walkTex,
        roughness: 0.68,
        metalness: 0.12,
      })
    );
    const walkMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(46, 0.15, 8.6)), walkMat);
    walkMesh.position.set(0, 0.075, -6.8);
    walkMesh.receiveShadow = true;
    this.contentGroup.add(walkMesh);

    const curbGeos: THREE.BufferGeometry[] = [];
    for (let cx = -18; cx <= 18; cx += 1.05) {
      // Знижений бордюр-пандус навпроти воріт тюнінг-боксу (-9.5 .. -3.5)
      const isDriveway = cx > -9.6 && cx < -3.4;
      const ch = isDriveway ? 0.06 : 0.17;
      const block = new THREE.BoxGeometry(1.0, ch, 0.28);
      block.translate(cx, ch * 0.5, -2.42);
      curbGeos.push(block);
    }

    // Чавунний каналізаційний люк Токіо на передньому плані + клуби теплої пари!
    const manhole = new THREE.CylinderGeometry(0.44, 0.44, 0.025, isVox ? 10 : 20);
    manhole.translate(-5.6, 0.014, 3.55);
    curbGeos.push(manhole);

    const mergedCurb = this.track(mergeGeometries(curbGeos));
    for (const g of curbGeos) g.dispose();
    const curbMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x323844, roughness: 0.72, metalness: 0.24 })
    );
    const curbMesh = new THREE.Mesh(mergedCurb, curbMat);
    curbMesh.castShadow = true;
    curbMesh.receiveShadow = true;
    this.contentGroup.add(curbMesh);

    const steamTex = this.track(createRadialGlowTexture('#cbd5e1'));
    for (let s = 0; s < 3; s++) {
      const smMat = this.track(
        new THREE.MeshBasicMaterial({
          map: steamTex,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        })
      );
      const sm = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.6, 1.6)), smMat);
      sm.position.set(-5.6, 0.3 + s * 0.4, 3.55);
      this.contentGroup.add(sm);
      this.steamMeshes.push(sm);
    }
  }

  private buildOpenTuningGarageAndIzakaya(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';
    const preset = ART_STYLE_PRESETS[styleId];

    const darkWallGeos: THREE.BufferGeometry[] = [];
    const steelGeos: THREE.BufferGeometry[] = [];
    const redToolGeos: THREE.BufferGeometry[] = [];
    const blueLiftGeos: THREE.BufferGeometry[] = [];
    const tireRubberGeos: THREE.BufferGeometry[] = [];
    const fluorTubeGeos: THREE.BufferGeometry[] = [];
    const warmBulbGeos: THREE.BufferGeometry[] = [];

    const addB = (
      arr: THREE.BufferGeometry[],
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0
    ) => {
      const g = new THREE.BoxGeometry(sx, sy, sz);
      if (rx !== 0) g.rotateX(rx);
      if (ry !== 0) g.rotateY(ry);
      g.translate(x, y, z);
      arr.push(g);
    };

    // === 1. ВІДКРИТИЙ ДВОСЕКЦІЙНИЙ ТЮНІНГ-ГАРАЖ «深夜工房 · HAN’S MOTORWORKS» (X: -10.8 .. -3.0) ===
    // Задня й бічні стіни глибокого боксу + другий індустріальний поверх (щоб всередині був справжній 3D-простір!)
    addB(darkWallGeos, 8.2, 5.8, 0.35, -6.9, 3.05, -8.35); // задня стіна боксу
    addB(darkWallGeos, 0.42, 5.8, 4.6, -10.85, 3.05, -6.2); // ліва колона/стіна
    addB(darkWallGeos, 0.42, 5.8, 4.6, -2.95, 3.05, -6.2); // права колона/стіна
    addB(darkWallGeos, 0.36, 3.5, 0.45, -6.9, 1.9, -4.05); // центральний стовп між двома воротами
    // Другий поверх над відкритими воротами + карниз даху
    addB(darkWallGeos, 8.2, 2.35, 4.5, -6.9, 4.72, -6.15);
    addB(steelGeos, 8.5, 0.24, 4.8, -6.9, 5.95, -6.10);

    // Напівпідняті сталеві ролети воріт зверху отворів
    addB(steelGeos, 3.45, 0.52, 0.18, -8.85, 3.28, -4.02);
    addB(steelGeos, 3.45, 0.52, 0.18, -4.95, 3.28, -4.02);

    // Люмінесцентні трубки денного світла під стелею боксу!
    for (const fx of [-9.4, -8.2, -5.5, -4.3]) {
      addB(fluorTubeGeos, 0.12, 0.06, 2.6, fx, 3.42, -6.1);
    }

    // Двостійковий синій гідравлічний підйомник у лівому боксі!
    addB(blueLiftGeos, 0.22, 2.85, 0.24, -9.85, 1.58, -6.25);
    addB(blueLiftGeos, 0.22, 2.85, 0.24, -7.75, 1.58, -6.25);
    addB(blueLiftGeos, 2.32, 0.12, 0.16, -8.80, 2.96, -6.25);
    addB(steelGeos, 0.65, 0.08, 0.12, -9.45, 0.42, -5.95, 0, 0.35);
    addB(steelGeos, 0.65, 0.08, 0.12, -8.15, 0.42, -5.95, 0, -0.35);

    // Червоні інструментальні шафи механіка (Snap-on / KTC) + верстак у правому боксі!
    addB(redToolGeos, 1.35, 1.08, 0.58, -5.45, 0.69, -7.75);
    addB(steelGeos, 1.38, 0.06, 0.62, -5.45, 1.25, -7.75);
    addB(redToolGeos, 0.86, 1.48, 0.56, -4.15, 0.89, -7.75);

    // Вежі складених гоночних напівсліків біля входу в бокс!
    const addTireStack = (tx: number, tz: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const tg = new THREE.CylinderGeometry(0.34, 0.34, 0.25, isVox ? 10 : 18);
        tg.translate(tx + (i % 2) * 0.03, 0.28 + i * 0.255, tz);
        tireRubberGeos.push(tg);
      }
      // Ще одне колесо притулене під кутом!
      const lean = new THREE.CylinderGeometry(0.34, 0.34, 0.25, isVox ? 10 : 18);
      lean.rotateZ(1.18);
      lean.translate(tx + 0.46, 0.46, tz + 0.18);
      tireRubberGeos.push(lean);
    };
    addTireStack(-10.35, -3.75, 4);
    addTireStack(-6.85, -3.72, 3);

    // Бочки моторного масла у кутку боксу
    for (const [dx, dz] of [
      [-3.52, -4.45],
      [-3.42, -5.18],
    ]) {
      const drum = new THREE.CylinderGeometry(0.28, 0.28, 0.88, isVox ? 10 : 16);
      drum.translate(dx, 0.59, dz);
      blueLiftGeos.push(drum);
    }

    // Вікна другого поверху майстерні + кондиціонери й мідні магістралі!
    for (const wx of [-9.1, -6.9, -4.7]) {
      addB(warmBulbGeos, 1.45, 1.05, 0.08, wx, 4.65, -3.88);
      addB(steelGeos, 1.58, 0.08, 0.22, wx, 4.10, -3.82);
    }
    for (const ay of [3.95, 4.75]) {
      addB(steelGeos, 0.66, 0.46, 0.30, -3.35, ay, -3.76);
    }
    addB(steelGeos, 0.06, 5.4, 0.06, -3.05, 2.85, -3.84);

    // Жовто-чорні смуги небезпеки на центральному стовпі гаража!
    const hazardTex = this.track(createHazardStripeTexture(isVox));
    const hazardMat = this.track(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6 }));
    const hazardPillar = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.40, 1.35, 0.48)), hazardMat);
    hazardPillar.position.set(-6.9, 0.82, -4.05);
    this.contentGroup.add(hazardPillar);

    // === 2. КУТОВА НІЧНА РАМЕННА Й ІДЗАКАЯ «湾岸 深夜麺» (X: -2.6 .. +2.2) ===
    addB(darkWallGeos, 4.4, 4.8, 3.8, -0.2, 2.55, -5.85);
    addB(steelGeos, 4.65, 0.22, 4.05, -0.2, 5.02, -5.80);
    // Світла тепла ніша прилавка раменної + червоні штори Noren!
    addB(warmBulbGeos, 2.65, 1.65, 0.10, -0.55, 1.32, -3.92);
    for (let ni = -1.5; ni <= 1.5; ni += 1) {
      addB(redToolGeos, 0.56, 0.58, 0.04, -0.55 + ni * 0.64, 1.98, -3.72, -0.10);
    }
    // Підсвічений японський автомат з напоями Jihanki праворуч від раменної
    const vendTex = this.track(createJdmVendingTexture(styleId, isVox));
    const vendMat = this.track(
      new THREE.MeshStandardMaterial({
        map: vendTex,
        emissiveMap: vendTex,
        emissive: new THREE.Color(styleId === 'ashen_diorama' ? 0xffb36b : 0xffffff),
        emissiveIntensity: styleId === 'ashen_diorama' ? 0.38 : 0.72,
        roughness: 0.32,
      })
    );
    const vend = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.92, 1.88, 0.66)), vendMat);
    vend.position.set(1.42, 1.09, -3.62);
    vend.castShadow = true;
    this.contentGroup.add(vend);

    // Світлові неонові вивіски вулиці (як у Tokyo Drift!)
    const signGarageTex = this.track(
      createBannerSignTexture('深夜工房 · HAN’S GARAGE · TUNING & NOS', '#4efce0', '#0a141c', isVox)
    );
    const signGarage = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(5.6, 0.54, 0.16)),
      this.track(new THREE.MeshBasicMaterial({ map: signGarageTex }))
    );
    signGarage.position.set(-6.9, 3.68, -3.84);
    this.contentGroup.add(signGarage);

    const vertNeonTex = this.track(
      createVerticalSignTexture('湾岸最速', 'WANGAN', '#ff9d2e', '#17110d', isVox)
    );
    const vertNeon = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.66, 2.55, 0.22)),
      this.track(new THREE.MeshBasicMaterial({ map: vertNeonTex }))
    );
    vertNeon.position.set(-2.68, 4.15, -3.55);
    this.contentGroup.add(vertNeon);

    const ramenSignTex = this.track(
      createBannerSignTexture('深夜拉麺 · SHIBUYA NOODLES', '#fde68a', '#2b1414', isVox)
    );
    const ramenSign = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(2.85, 0.52, 0.16)),
      this.track(new THREE.MeshBasicMaterial({ map: ramenSignTex }))
    );
    ramenSign.position.set(-0.55, 2.58, -3.82);
    this.contentGroup.add(ramenSign);

    // Злиття геометрій гаража та ідзакаї
    const wallTex = this.track(createGrimyTokyoTileTexture(isVox));
    const wallMat = this.track(
      new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.78, metalness: 0.12 })
    );
    const steelMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.75 })
    );
    const redMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.48, metalness: 0.30 })
    );
    const blueMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.44, metalness: 0.45 })
    );
    const rubberMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.88 })
    );
    const fluorMat = this.track(new THREE.MeshBasicMaterial({ color: preset.garageFluorescentHex }));
    const warmWinTex = this.track(createWarmShopInteriorTexture(isVox));
    const warmMat = this.track(new THREE.MeshBasicMaterial({ map: warmWinTex }));

    const flush = (geos: THREE.BufferGeometry[], mat: THREE.Material, shadow = true) => {
      if (geos.length === 0) return;
      const mg = this.track(mergeGeometries(geos));
      for (const g of geos) g.dispose();
      const m = new THREE.Mesh(mg, mat);
      m.castShadow = shadow;
      m.receiveShadow = true;
      this.contentGroup.add(m);
    };

    flush(darkWallGeos, wallMat);
    flush(steelGeos, steelMat);
    flush(redToolGeos, redMat);
    flush(blueLiftGeos, blueMat);
    flush(tireRubberGeos, rubberMat);
    flush(fluorTubeGeos, fluorMat, false);
    flush(warmBulbGeos, warmMat, false);
  }

  private buildShutoOverpassAndPowerLines(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';
    const preset = ART_STYLE_PRESETS[styleId];

    const concGeos: THREE.BufferGeometry[] = [];
    const poleGeos: THREE.BufferGeometry[] = [];
    const wireGeos: THREE.BufferGeometry[] = [];
    const lampBulbGeos: THREE.BufferGeometry[] = [];

    // 1. Бетонна естакада швидкісної траси Shuto Expressway на дальньому плані (Z = -11.4, висота 6.2 м)
    const deck = new THREE.BoxGeometry(46, 0.88, 3.8);
    deck.translate(0, 6.25, -11.4);
    concGeos.push(deck);

    const parapet = new THREE.BoxGeometry(46, 0.56, 0.24);
    parapet.translate(0, 6.95, -9.62);
    concGeos.push(parapet);

    // Масивні бетонні бики-опори естакади
    for (const px of [-12.5, 2.8, 14.2]) {
      const pier = new THREE.BoxGeometry(1.35, 6.0, 1.35);
      pier.translate(px, 3.0, -11.2);
      concGeos.push(pier);
      const capBeam = new THREE.BoxGeometry(2.4, 0.65, 3.4);
      capBeam.translate(px, 5.75, -11.2);
      concGeos.push(capBeam);
    }

    // Вигнуті щогли вуличних натрієвих ліхтарів уздовж бордюру та естакади
    for (const lx of [-9.2, 0.6, 8.4]) {
      const pole = new THREE.CylinderGeometry(0.06, 0.10, 4.5, isVox ? 6 : 10);
      pole.translate(lx, 2.35, -2.55);
      poleGeos.push(pole);

      const arm = new THREE.BoxGeometry(0.07, 0.07, 1.05);
      arm.rotateX(0.18);
      arm.translate(lx, 4.55, -2.10);
      poleGeos.push(arm);

      const cobraHead = new THREE.BoxGeometry(0.28, 0.09, 0.44);
      cobraHead.translate(lx, 4.62, -1.62);
      poleGeos.push(cobraHead);

      const lens = new THREE.BoxGeometry(0.22, 0.05, 0.34);
      lens.translate(lx, 4.57, -1.62);
      lampBulbGeos.push(lens);
    }

    // 2. Дерев'яно-бетонні стовпи електромереж Токіо з трансформаторами та провислими дротами!
    const utilXs = [-11.6, 2.6, 13.8];
    for (const ux of utilXs) {
      const uPole = new THREE.CylinderGeometry(0.09, 0.14, 7.6, 8);
      uPole.translate(ux, 3.8, -3.15);
      poleGeos.push(uPole);

      // Дві траверси з ізоляторами + сірий бачок трансформатора
      for (const cy of [6.3, 7.1]) {
        const crossArm = new THREE.BoxGeometry(0.08, 0.08, 1.35);
        crossArm.translate(ux, cy, -3.15);
        poleGeos.push(crossArm);
      }
      const transformer = new THREE.CylinderGeometry(0.22, 0.22, 0.68, 10);
      transformer.translate(ux + 0.24, 5.45, -3.15);
      concGeos.push(transformer);
    }

    // Справжні провислі 3D-лінії електропередач (Catenary Curves) через нічне небо!
    for (let seg = 0; seg < utilXs.length - 1; seg++) {
      const x0 = utilXs[seg];
      const x1 = utilXs[seg + 1];
      for (const [wy, wz, sag] of [
        [7.12, -2.65, 0.42],
        [7.12, -3.62, 0.46],
        [6.32, -2.85, 0.55],
      ]) {
        const curvePts: THREE.Vector3[] = [];
        for (let s = 0; s <= 12; s++) {
          const t = s / 12;
          const xx = x0 + (x1 - x0) * t;
          const yy = wy - Math.sin(t * Math.PI) * sag;
          curvePts.push(new THREE.Vector3(xx, yy, wz));
        }
        const curve = new THREE.CatmullRomCurve3(curvePts);
        const tube = new THREE.TubeGeometry(curve, 12, 0.016, 4, false);
        wireGeos.push(tube);
      }
    }

    const concMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x282e3a, roughness: 0.85, metalness: 0.08 })
    );
    const poleMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x1c212b, roughness: 0.58, metalness: 0.65 })
    );
    const wireMat = this.track(new THREE.MeshBasicMaterial({ color: 0x07090e }));
    const bulbMat = this.track(new THREE.MeshBasicMaterial({ color: preset.lanternHex }));

    const flush = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true) => {
      if (geos.length === 0) return;
      const mg = this.track(mergeGeometries(geos));
      for (const g of geos) g.dispose();
      const m = new THREE.Mesh(mg, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      this.contentGroup.add(m);
    };

    flush(concGeos, concMat);
    flush(poleGeos, poleMat);
    flush(wireGeos, wireMat, false);
    flush(lampBulbGeos, bulbMat, false);
  }

  private buildCountryClubAndBranchingTrees(styleId: ArtStyleId): void {
    const isVox = styleId === 'micro_voxel';

    // 1. В'їзд до заміського Hakone Country Club праворуч (X: +3.0 .. +18.0, Z: -9.8 .. -2.7)
    const turfTex = this.track(createGolfFairwayStripes(isVox));
    const turfMat = this.track(
      new THREE.MeshStandardMaterial({ map: turfTex, roughness: 0.86, metalness: 0.02 })
    );
    const turf = new THREE.Mesh(this.track(new THREE.BoxGeometry(16, 0.22, 7.2)), turfMat);
    turf.position.set(10.8, 0.16, -6.2);
    turf.receiveShadow = true;
    this.contentGroup.add(turf);

    // Органічний піщаний бункер + грін із прапорцем №5
    const sandGeo = new THREE.CylinderGeometry(1.45, 1.6, 0.08, isVox ? 8 : 20);
    sandGeo.scale(1.25, 1, 0.68);
    const sandMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x9e8c6c, roughness: 0.92 })
    );
    const sand = new THREE.Mesh(this.track(sandGeo), sandMat);
    sand.position.set(6.2, 0.25, -4.85);
    sand.receiveShadow = true;
    this.contentGroup.add(sand);

    const greenGeo = new THREE.CylinderGeometry(1.9, 2.05, 0.10, isVox ? 10 : 24);
    greenGeo.scale(1.18, 1, 0.76);
    const greenMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x1e3f2d, roughness: 0.78 })
    );
    const green = new THREE.Mesh(this.track(greenGeo), greenMat);
    green.position.set(9.4, 0.26, -5.35);
    green.receiveShadow = true;
    this.contentGroup.add(green);

    // Білий дерев'яний паркан гольф-клубу з кам'яними тумбами й флагштоком
    const fenceGeos: THREE.BufferGeometry[] = [];
    const stoneGeos: THREE.BufferGeometry[] = [];

    for (const sx of [3.2, 14.8]) {
      const col = new THREE.BoxGeometry(0.58, 1.24, 0.58);
      col.translate(sx, 0.75, -2.85);
      stoneGeos.push(col);
    }
    for (let fx = 3.7; fx <= 14.3; fx += 1.5) {
      const p = new THREE.BoxGeometry(0.10, 0.80, 0.10);
      p.translate(fx, 0.54, -2.85);
      fenceGeos.push(p);
    }
    const r1 = new THREE.BoxGeometry(11.2, 0.075, 0.05);
    r1.translate(9.0, 0.80, -2.85);
    fenceGeos.push(r1);
    const r2 = new THREE.BoxGeometry(11.2, 0.075, 0.05);
    r2.translate(9.0, 0.48, -2.85);
    fenceGeos.push(r2);

    const flagPole = new THREE.CylinderGeometry(0.022, 0.022, 1.9, 8);
    flagPole.translate(9.5, 1.22, -5.35);
    fenceGeos.push(flagPole);

    const flag = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.48, 0.28, 0.025)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.6 }))
    );
    flag.position.set(9.75, 2.02, -5.35);
    this.contentGroup.add(flag);

    const stoneMat = this.track(new THREE.MeshStandardMaterial({ color: 0x333946, roughness: 0.84 }));
    const whiteFenceMat = this.track(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.62 }));

    const mStone = this.track(mergeGeometries(stoneGeos));
    for (const g of stoneGeos) g.dispose();
    this.contentGroup.add(new THREE.Mesh(mStone, stoneMat));

    const mFence = this.track(mergeGeometries(fenceGeos));
    for (const g of fenceGeos) g.dispose();
    const fMesh = new THREE.Mesh(mFence, whiteFenceMat);
    fMesh.castShadow = true;
    this.contentGroup.add(fMesh);

    // 2. СПРАВЖНІ РОЗЛОГІ ГІЛЛЯСТІ ДЕРЕВА (стовбур + розгалужені гілки + хмари листя — ЖОДНИХ примітивних конусів!)
    const barkGeos: THREE.BufferGeometry[] = [];
    const darkFoliageGeos: THREE.BufferGeometry[] = [];
    const crimsonMapleGeos: THREE.BufferGeometry[] = [];

    const addGnarledBranchTree = (
      tx: number,
      tz: number,
      scale: number,
      targetLeaves: THREE.BufferGeometry[]
    ) => {
      // Звивистий стовбур під природним нахилом
      const trunk = new THREE.CylinderGeometry(0.11 * scale, 0.21 * scale, 2.1 * scale, isVox ? 6 : 9);
      trunk.rotateZ(0.08);
      trunk.translate(tx, 1.05 * scale, tz);
      barkGeos.push(trunk);

      const branches: Array<[number, number, number, number, number, number]> = [
        [-0.55, 2.35, 0.22, 0.48, 0.15, 0.92],
        [0.62, 2.45, -0.24, -0.52, -0.18, 0.98],
        [0.08, 2.95, 0.35, 0.12, 0.38, 0.86],
        [-0.32, 3.15, -0.32, 0.28, -0.32, 0.82],
        [0.28, 3.45, 0.05, -0.20, 0.08, 0.78],
      ];

      for (const [bx, by, bz, rz, rx, rad] of branches) {
        const limb = new THREE.CylinderGeometry(0.045 * scale, 0.085 * scale, 1.25 * scale, 6);
        limb.rotateZ(rz);
        limb.rotateX(rx);
        limb.translate(tx + bx * 0.55 * scale, (by - 0.45) * scale, tz + bz * 0.55 * scale);
        barkGeos.push(limb);

        if (isVox) {
          const vLeaf = new THREE.BoxGeometry(rad * 1.45 * scale, rad * 0.82 * scale, rad * 1.45 * scale);
          vLeaf.translate(tx + bx * scale, by * scale, tz + bz * scale);
          targetLeaves.push(vLeaf);
        } else {
          const canopy = new THREE.IcosahedronGeometry(rad * scale, 1);
          canopy.scale(1.22, 0.68, 1.15); // природна горизонтальна подушка японської сосни / клена Бонсай!
          canopy.translate(tx + bx * scale, by * scale, tz + bz * scale);
          targetLeaves.push(canopy);
        }
      }
    };

    addGnarledBranchTree(4.6, -7.2, 1.25, darkFoliageGeos);
    addGnarledBranchTree(8.2, -7.8, 1.38, darkFoliageGeos);
    addGnarledBranchTree(12.0, -7.1, 1.20, darkFoliageGeos);
    addGnarledBranchTree(2.7, -4.3, 0.95, crimsonMapleGeos);
    addGnarledBranchTree(-11.8, -4.4, 1.02, crimsonMapleGeos);

    const barkMat = this.track(new THREE.MeshStandardMaterial({ color: 0x231a16, roughness: 0.92 }));
    const pineLeafMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x162b22, roughness: 0.84 })
    );
    const mapleLeafMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x7c2822, roughness: 0.80 })
    );

    for (const [geos, mat] of [
      [barkGeos, barkMat],
      [darkFoliageGeos, pineLeafMat],
      [crimsonMapleGeos, mapleLeafMat],
    ] as const) {
      if (geos.length === 0) continue;
      const mg = this.track(mergeGeometries(geos));
      for (const g of geos) g.dispose();
      const m = new THREE.Mesh(mg, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      this.contentGroup.add(m);
    }
  }

  private buildFiveCarLineup(styleId: ArtStyleId): void {
    this.slots = [];
    this.carGroups = [];
    const preset = ART_STYLE_PRESETS[styleId];

    // Просторе віялове шикування 5 довгих (4.3–5.1 м) авто у класичній позі нічної сходки (Daikoku PA Meet!)
    const configs: Array<{
      x: number;
      z: number;
      yaw: number;
      tuning: TuningConfig;
    }> = [
      {
        x: -7.9,
        z: 1.55,
        yaw: Math.PI - 0.58,
        tuning: {
          carIndex: 0, // Hachi-Roku 86
          engineLevel: 3,
          aeroStage: 1,
          suspension: 'stance',
          paintIndex: 3, // Panda White
          neonIndex: 0,
          rimIndex: 0, // Bronze Watanabe
          liveryIndex: 1,
        },
      },
      {
        x: -3.95,
        z: 0.92,
        yaw: Math.PI - 0.52,
        tuning: {
          carIndex: 1, // Tokyo Silvia S15
          engineLevel: 4,
          aeroStage: 3,
          suspension: 'stance',
          paintIndex: 0, // VeilSide Candy Orange
          neonIndex: 1, // Tokyo Cyan Underglow!
          rimIndex: 0,
          liveryIndex: 2, // VeilSide
        },
      },
      {
        x: 0.05,
        z: 0.58,
        yaw: Math.PI - 0.46,
        tuning: {
          carIndex: 2, // Dom's Charger 70
          engineLevel: 5,
          aeroStage: 1,
          suspension: 'street',
          paintIndex: 4, // Onyx Black
          neonIndex: 5, // Warm Amber
          rimIndex: 1, // Chrome Lip
          liveryIndex: 0, // Чистий чорний мускул-кар Домініка!
        },
      },
      {
        x: 4.15,
        z: 0.92,
        yaw: Math.PI - 0.40,
        tuning: {
          carIndex: 3, // Baja Raid 4x4
          engineLevel: 4,
          aeroStage: 2,
          suspension: 'rally',
          paintIndex: 7, // Millennium Jade
          neonIndex: 2, // F&F Lime
          rimIndex: 0,
          liveryIndex: 0,
        },
      },
      {
        x: 8.15,
        z: 1.55,
        yaw: Math.PI - 0.34,
        tuning: {
          carIndex: 4, // Skyline GT-34
          engineLevel: 5,
          aeroStage: 3,
          suspension: 'stance',
          paintIndex: 1, // Bayside Blue
          neonIndex: 1, // Cyan / Blue Underglow (як у Браяна в 2 Fast 2 Furious!)
          rimIndex: 1, // Chrome / Silver
          liveryIndex: 3, // Подвійні GT-смуги Браяна О'Коннера на R34!!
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
        color: styleId === 'ashen_diorama' ? 0xffe0a8 : 0xcffafe,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    const anamorphicTex = this.track(createAnamorphicStreakTexture());
    const underglowTex = this.track(createRadialGlowTexture('#ffffff'));

    for (const cfg of configs) {
      const spec = CAR_CATALOG[cfg.tuning.carIndex];
      const neon = NEON_PRESETS[cfg.tuning.neonIndex];
      const built = buildStyledCar(cfg.tuning, styleId);
      for (const d of built.disposables) {
        this.disposables.push(d);
      }

      const carGroup = new THREE.Group();
      for (const bm of built.bodyMeshes) {
        carGroup.add(bm);
      }
      built.wheelFL.rotation.y = 0.28;
      built.wheelFR.rotation.y = 0.28;
      carGroup.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

      const sh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.5, 5.2)), shadowMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.018;
      sh.scale.set(spec.width / 1.85, spec.length / 4.6, 1);
      carGroup.add(sh);

      // Неонова лампа під днищем у стилі старого Форсажу (відбивається на мокрому асфальті!)
      if (preset.showUnderglow && neon.intensity > 0.01) {
        const ugMat = this.track(
          new THREE.MeshBasicMaterial({
            map: underglowTex,
            color: neon.hex,
            transparent: true,
            opacity: 0.34,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        const ug = new THREE.Mesh(
          this.track(new THREE.PlaneGeometry(spec.width * 1.45, spec.length * 1.08)),
          ugMat
        );
        ug.rotation.x = -Math.PI / 2;
        ug.position.y = 0.024;
        carGroup.add(ug);
      }

      const beam = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.8, 9.6)), beamMat);
      beam.rotation.x = -Math.PI / 2;
      beam.position.set(0, 0.026, -spec.length * 0.5 - 4.4);
      carGroup.add(beam);

      // Горизонтальні кінематографічні анаморфні бліки лінз (Anamorphic Lens Streaks 35mm!) на фарах у стилі Форсажу!
      if (styleId === 'tokyo_2003') {
        const flareMat = this.track(
          new THREE.MeshBasicMaterial({
            map: anamorphicTex,
            color: spec.id === 'charger' || spec.id === 'ae86' ? 0xffd580 : 0x7dd3fc,
            transparent: true,
            opacity: 0.62,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        const flare = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.6, 0.22)), flareMat);
        flare.position.set(0, 0.34, -spec.length * 0.5 - 0.12);
        flare.rotation.y = Math.PI;
        carGroup.add(flare);
      }

      carGroup.position.set(cfg.x, 0, cfg.z);
      carGroup.rotation.y = cfg.yaw + (this.showRearPose ? Math.PI : 0);
      this.contentGroup.add(carGroup);
      this.carGroups.push({ group: carGroup, baseYaw: cfg.yaw });

      this.slots.push({
        carIndex: cfg.tuning.carIndex,
        name: spec.name,
        vibeTag: spec.vibeTag,
        worldPos: new THREE.Vector3(cfg.x - 0.35, 0.08, cfg.z + spec.length * 0.48),
      });
    }
  }

  public get activeStyle(): ArtStyleId {
    return this.currentStyle;
  }
}

/* ================= АВТОРСЬКІ ТЕКСТУРИ МІСТА, МОКРОГО АСФАЛЬТУ ТА АНАМОРФНИХ БЛІКІВ ================= */

function createTokyoWetAsphaltTexture(voxMode: boolean): THREE.CanvasTexture {
  const W = voxMode ? 256 : 512;
  const H = voxMode ? 256 : 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#0e1218';
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < (voxMode ? 3500 : 12000); i++) {
    const px = Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1) * W);
    const py = Math.floor(Math.abs(Math.sin(i * 78.233) * 19283.412 % 1) * H);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(148,163,184,0.045)' : 'rgba(0,0,0,0.22)';
    ctx.fillRect(px, py, 2, 2);
  }

  // Чорні дуги дрифтових слідів шин по перехрестю!
  ctx.strokeStyle = 'rgba(4, 6, 10, 0.55)';
  ctx.lineWidth = Math.max(3, W * 0.014);
  ctx.beginPath();
  ctx.arc(W * 0.25, H * 0.85, W * 0.48, -Math.PI * 0.42, -Math.PI * 0.08);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W * 0.25, H * 0.88, W * 0.44, -Math.PI * 0.42, -Math.PI * 0.08);
  ctx.stroke();

  // Жовта узбічна лінія Токіо + білі пунктири + дорожній напис «止まれ» (STOP)!
  ctx.fillStyle = 'rgba(234, 179, 8, 0.52)';
  ctx.fillRect(0, Math.floor(H * 0.24), W, Math.max(2, Math.floor(H * 0.010)));

  ctx.fillStyle = 'rgba(226, 232, 240, 0.44)';
  for (let dx = 16; dx < W; dx += Math.floor(W / 6)) {
    ctx.fillRect(dx, Math.floor(H * 0.62), Math.floor(W / 11), Math.max(3, Math.floor(H * 0.014)));
  }

  if (!voxMode) {
    ctx.save();
    ctx.translate(W * 0.16, H * 0.54);
    ctx.scale(1.0, 1.55);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.30)';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('止まれ', 0, 0);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createWetAsphaltRoughnessMap(voxMode: boolean): THREE.CanvasTexture {
  const S = voxMode ? 128 : 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  // Сірий = напіввологий асфальт (~0.48), темні плями = дзеркальні калюжі (~0.06)!
  ctx.fillStyle = '#787878';
  ctx.fillRect(0, 0, S, S);

  const puddles: Array<[number, number, number, number]> = [
    [0.32, 0.52, 0.26, 0.14],
    [0.64, 0.56, 0.28, 0.13],
    [0.48, 0.38, 0.22, 0.10],
  ];
  for (const [ux, uy, rx, ry] of puddles) {
    ctx.save();
    ctx.translate(ux * S, uy * S);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 4, 0, 0, rx * S);
    g.addColorStop(0, '#0d0d0d');
    g.addColorStop(0.75, '#1e1e1e');
    g.addColorStop(1, 'rgba(120,120,120,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createAnamorphicStreakTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 32;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const hGrad = ctx.createLinearGradient(0, 0, W, 0);
  hGrad.addColorStop(0, 'rgba(255,255,255,0)');
  hGrad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  hGrad.addColorStop(0.5, 'rgba(255,255,255,1)');
  hGrad.addColorStop(0.65, 'rgba(255,255,255,0.45)');
  hGrad.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 12, W, 8);

  const vGrad = ctx.createLinearGradient(0, 0, 0, H);
  vGrad.addColorStop(0, 'rgba(0,0,0,1)');
  vGrad.addColorStop(0.5, 'rgba(0,0,0,0)');
  vGrad.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSidewalkConcreteTexture(voxMode: boolean): THREE.CanvasTexture {
  const S = voxMode ? 128 : 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1f242e';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(8, 10, 15, 0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= S; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(S, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  tex.needsUpdate = true;
  return tex;
}

function createGrimyTokyoTileTexture(voxMode: boolean): THREE.CanvasTexture {
  const S = voxMode ? 128 : 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1f232c';
  ctx.fillRect(0, 0, S, S);

  ctx.fillStyle = '#181b22';
  for (let y = 0; y < S; y += 16) {
    ctx.fillRect(0, y, S, 2);
    for (let x = ((y / 16) % 2) * 16; x < S; x += 32) {
      ctx.fillRect(x, y, 2, 16);
    }
  }
  // Атмосферні патьоки дощу зверху вниз
  const grime = ctx.createLinearGradient(0, 0, 0, S);
  grime.addColorStop(0, 'rgba(0,0,0,0.35)');
  grime.addColorStop(0.5, 'rgba(0,0,0,0)');
  grime.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.needsUpdate = true;
  return tex;
}

function createHazardStripeTexture(voxMode: boolean): THREE.CanvasTexture {
  const S = voxMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d99b1e';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#14161c';
  for (let i = -S; i < S * 2; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 12, 0);
    ctx.lineTo(i - S + 12, S);
    ctx.lineTo(i - S, S);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGolfFairwayStripes(voxMode: boolean): THREE.CanvasTexture {
  const S = voxMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#182e23' : '#1d382a';
    ctx.fillRect((i * S) / 8, 0, S / 8, S);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.needsUpdate = true;
  return tex;
}

function createWarmShopInteriorTexture(voxMode: boolean): THREE.CanvasTexture {
  const S = voxMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0, '#ffcf80');
  grad.addColorStop(0.6, '#c86d28');
  grad.addColorStop(1, '#3b1c0e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  ctx.fillStyle = '#161210';
  ctx.fillRect(0, Math.floor(S * 0.66), S, Math.floor(S * 0.34));
  ctx.fillStyle = '#fffbeb';
  ctx.fillRect(Math.floor(S * 0.24), Math.floor(S * 0.16), Math.floor(S * 0.16), Math.floor(S * 0.10));
  ctx.fillRect(Math.floor(S * 0.62), Math.floor(S * 0.16), Math.floor(S * 0.16), Math.floor(S * 0.10));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createJdmVendingTexture(styleId: ArtStyleId, voxMode: boolean): THREE.CanvasTexture {
  const W = voxMode ? 32 : 64;
  const H = voxMode ? 64 : 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const dark = styleId === 'ashen_diorama';
  ctx.fillStyle = dark ? '#222630' : '#1e293b';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = dark ? '#ffdfa8' : '#e0f2fe';
  ctx.fillRect(Math.floor(W * 0.12), Math.floor(H * 0.08), Math.floor(W * 0.76), Math.floor(H * 0.48));

  const cols = ['#ef4444', '#38bdf8', '#4ade80', '#f59e0b'];
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = cols[(r + k) % 4];
      ctx.fillRect(Math.floor(W * (0.17 + k * 0.16)), Math.floor(H * (0.12 + r * 0.14)), 6, 10);
    }
  }
  ctx.fillStyle = '#090d16';
  ctx.fillRect(Math.floor(W * 0.16), Math.floor(H * 0.72), Math.floor(W * 0.68), Math.floor(H * 0.15));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createVerticalSignTexture(
  kanji: string,
  sub: string,
  fg: string,
  bg: string,
  voxMode: boolean
): THREE.CanvasTexture {
  const W = voxMode ? 64 : 128;
  const H = voxMode ? 192 : 384;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(W * 0.44)}px sans-serif`;
  Array.from(kanji).forEach((ch, idx) => {
    ctx.fillText(ch, W * 0.5, H * (0.16 + idx * 0.18));
  });
  ctx.font = `bold ${Math.floor(W * 0.18)}px sans-serif`;
  ctx.fillText(sub, W * 0.5, H * 0.90);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBannerSignTexture(
  text: string,
  fg: string,
  bg: string,
  voxMode: boolean
): THREE.CanvasTexture {
  const W = voxMode ? 256 : 512;
  const H = voxMode ? 32 : 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, W - 6, H - 6);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(H * 0.34)}px sans-serif`;
  ctx.fillText(text, W * 0.5, H * 0.53);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
