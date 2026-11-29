import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import {
  CAR_CATALOG,
  CarSpec,
  LIVERY_LIST,
  LiveryId,
  NEON_PRESETS,
  PAINT_SWATCHES,
  PaintSwatch,
  RIM_STYLES,
  SUSPENSION_INFO,
  TuningConfig,
} from '../vehicles/carCatalog';
import { createRadialGlowTexture } from './cityRenderer';

/**
 * Поєднує скульптурний 3D-силует з авторською піксель-арт текстурою кузова та скла (як у Dead Cells!):
 * - Ступінчасті градієнти фарби + 1px лінії стиків капота/дверей + яскраві бліки на ребрах крил
 * - Плетіння чорного карбону на капоті, вініли VeilSide / JDM та гоночні смуги
 * - Діагональні аніме/піксель-арт відблиски на темному тонованому склі
 */
export class HeroCarRenderer {
  public root = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private dynamicModelGroup = new THREE.Group();
  private wheelFL = new THREE.Group();
  private wheelFR = new THREE.Group();
  private wheelRL = new THREE.Group();
  private wheelRR = new THREE.Group();

  private shadowMesh: THREE.Mesh;
  private underglowMesh: THREE.Mesh;
  private underglowMat: THREE.MeshBasicMaterial;
  private tailLightMat: THREE.MeshBasicMaterial;
  private brakeGlowMesh: THREE.Mesh;
  private nitroFlameL: THREE.Mesh;
  private nitroFlameR: THREE.Mesh;
  private backfireMesh: THREE.Mesh;
  private shiftRingMesh: THREE.Mesh;
  private shiftRingAge = 99;
  private shiftPopFlash: THREE.PointLight;
  public headSpotLight: THREE.SpotLight;
  private headSpotTarget = new THREE.Object3D();
  private beamDecalMat: THREE.MeshBasicMaterial;
  private beamPlane: THREE.Mesh;

  private activeBodyTex: THREE.CanvasTexture | null = null;
  private activeGlassTex: THREE.CanvasTexture | null = null;
  private rideBaseY = 0;

  // Світові координати лівого та правого задніх ліхтарів для світлових шлейфів дрифту (Initial D / Dead Cells trails!)
  public tailWorldL = new THREE.Vector3();
  public tailWorldR = new THREE.Vector3();
  private tailAnchorL = new THREE.Object3D();
  private tailAnchorR = new THREE.Object3D();

  constructor(initialTuning: TuningConfig) {
    this.root.add(this.bodyPivot);
    this.bodyPivot.add(this.dynamicModelGroup);
    this.bodyPivot.add(this.tailAnchorL, this.tailAnchorR);

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d')!;
    const sgrad = sctx.createRadialGradient(32, 64, 8, 32, 64, 30);
    sgrad.addColorStop(0, 'rgba(5, 8, 16, 0.90)');
    sgrad.addColorStop(0.75, 'rgba(5, 8, 16, 0.48)');
    sgrad.addColorStop(1, 'rgba(5, 8, 16, 0)');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 64, 128);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 3.9),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(shadowCanvas),
        transparent: true,
        depthWrite: false,
      })
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = 0.024;
    this.root.add(this.shadowMesh);

    this.underglowMat = new THREE.MeshBasicMaterial({
      map: createUnderglowTexture(),
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.7, 5.0), this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.030;
    this.root.add(this.underglowMesh);

    this.tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff2a5f });

    this.brakeGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(7.8, 7.8),
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ff3366'),
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.brakeGlowMesh.rotation.x = -Math.PI / 2;
    this.brakeGlowMesh.position.set(0, 0.032, 3.1);
    this.root.add(this.brakeGlowMesh);

    const beamTex = createSoftVolumetricHeadlightTexture();
    this.beamDecalMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beamPlane = new THREE.Mesh(new THREE.PlaneGeometry(14.5, 21.0), this.beamDecalMat);
    this.beamPlane.rotation.x = -Math.PI / 2;
    this.beamPlane.position.set(0, 0.036, -11.4);
    this.root.add(this.beamPlane);

    this.headSpotLight = new THREE.SpotLight(0xdceeff, 70, 42, Math.PI * 0.28, 0.65, 1.35);
    this.headSpotLight.position.set(0, 1.15, -1.5);
    this.headSpotTarget.position.set(0, 0.0, -16.5);
    this.root.add(this.headSpotLight);
    this.root.add(this.headSpotTarget);
    this.headSpotLight.target = this.headSpotTarget;

    const flameGeo = new THREE.BoxGeometry(0.20, 0.20, 1.25);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.nitroFlameL = new THREE.Mesh(flameGeo, flameMat);
    this.nitroFlameL.visible = false;
    this.bodyPivot.add(this.nitroFlameL);

    this.nitroFlameR = new THREE.Mesh(flameGeo, flameMat);
    this.nitroFlameR.visible = false;
    this.bodyPivot.add(this.nitroFlameR);

    this.backfireMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.30, 0.95),
      new THREE.MeshBasicMaterial({
        color: 0xffaa33,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.backfireMesh.visible = false;
    this.bodyPivot.add(this.backfireMesh);

    // Ударне кільце повітря при перемиканні передачі на високих обертах (Dead Cells crit-juice!)
    const ringGeo = new THREE.RingGeometry(0.32, 0.50, 12);
    ringGeo.rotateX(-Math.PI / 2);
    this.shiftRingMesh = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.shiftRingMesh.position.set(0, 0.24, 2.1);
    this.shiftRingMesh.visible = false;
    this.root.add(this.shiftRingMesh);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 8, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.2);
    this.root.add(this.shiftPopFlash);

    this.root.add(this.wheelFL, this.wheelFR, this.wheelRL, this.wheelRR);

    this.rebuildCar(initialTuning);
  }

  public rebuildCar(tuning: TuningConfig): void {
    while (this.dynamicModelGroup.children.length > 0) {
      const ch = this.dynamicModelGroup.children.pop() as THREE.Mesh;
      ch.geometry?.dispose();
    }
    for (const wg of [this.wheelFL, this.wheelFR, this.wheelRL, this.wheelRR]) {
      while (wg.children.length > 0) {
        const wc = wg.children.pop() as THREE.Mesh;
        wc.geometry?.dispose();
      }
    }
    this.activeBodyTex?.dispose();
    this.activeGlassTex?.dispose();

    const spec = CAR_CATALOG[tuning.carIndex];
    const paint = PAINT_SWATCHES[tuning.paintIndex];
    const livery = LIVERY_LIST[tuning.liveryIndex ?? 0] ?? 'clean';
    const neon = NEON_PRESETS[tuning.neonIndex];
    const rim = RIM_STYLES[tuning.rimIndex];
    const susp = SUSPENSION_INFO[tuning.suspension];

    const W = spec.width;
    const L = spec.length;
    const H = spec.chassisHeight;
    const wideBonus = tuning.aeroStage === 3 ? 0.20 : tuning.aeroStage === 2 ? 0.07 : 0;
    this.rideBaseY = Math.max(0.08, spec.groundClearance + susp.rideDelta);
    const y0 = this.rideBaseY;

    // Генеруємо авторську піксель-арт текстуру кузова (з вінілом, карбоном, бліками крил і зазорами капота!)
    this.activeBodyTex = buildPixelCarDeckTexture(spec, paint, livery, tuning);
    this.activeGlassTex = buildPixelSmokedGlassTexture();

    const bodyGeos: THREE.BufferGeometry[] = [];
    const darkTrimGeos: THREE.BufferGeometry[] = [];
    const glassGeos: THREE.BufferGeometry[] = [];
    const chromeGeos: THREE.BufferGeometry[] = [];
    const goldHotGeos: THREE.BufferGeometry[] = [];
    const headLightGeos: THREE.BufferGeometry[] = [];
    const tailLightGeos: THREE.BufferGeometry[] = [];

    // Проєктує світові XZ-координати кожної грані кузова прямо на піксель-арт скін авто!
    const pushSkinnedBox = (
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

      const pos = g.attributes.position;
      const uv = g.attributes.uv;
      const fullW = W + wideBonus + 0.06;
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const pz = pos.getZ(i);
        const u = Math.max(0.02, Math.min(0.98, px / fullW + 0.5));
        const v = Math.max(0.02, Math.min(0.98, 1.0 - (pz / L + 0.5)));
        uv.setXY(i, u, v);
      }
      uv.needsUpdate = true;
      bodyGeos.push(g);
    };

    const pushBox = (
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

    const noseL = L * 0.31;
    const midL = L * 0.43;
    const rearL = L * 0.26;
    const noseZ = -L * 0.5 + noseL * 0.5;
    const midZ = noseZ + noseL * 0.5 + midL * 0.5;
    const rearZ = L * 0.5 - rearL * 0.5;

    // Скульптурний корпус із мускулистими крилами (бічні понтони трохи вищі за центр капота — як у справжніх купе!)
    pushSkinnedBox(W, H, midL + 0.04, 0, y0 + H * 0.5, midZ);
    pushSkinnedBox(W * 0.99, H * 1.05, rearL, 0, y0 + H * 0.52, rearZ);

    const noseHeight = spec.id === 'charger' || spec.id === 'raptor' ? H * 0.96 : H * 0.80;
    pushSkinnedBox(W * 0.96, noseHeight, noseL * 0.66, 0, y0 + noseHeight * 0.5, noseZ + noseL * 0.18);
    pushSkinnedBox(W * 0.91, noseHeight * 0.84, noseL * 0.42, 0, y0 + noseHeight * 0.42, -L * 0.5 + noseL * 0.21);

    // Рельєфні гребені передніх і задніх крил (дають крутий 1px піксельний rim-блік у DeadCellsPixelPass!)
    pushSkinnedBox(0.24, 0.07, noseL * 0.78, -W * 0.36, y0 + noseHeight + 0.02, noseZ + 0.08);
    pushSkinnedBox(0.24, 0.07, noseL * 0.78, W * 0.36, y0 + noseHeight + 0.02, noseZ + 0.08);
    pushSkinnedBox(0.24, 0.07, rearL * 0.85, -W * 0.37, y0 + H * 1.04 + 0.02, rearZ);
    pushSkinnedBox(0.24, 0.07, rearL * 0.85, W * 0.37, y0 + H * 1.04 + 0.02, rearZ);

    // Кабіна з піксель-арт діагональними бліками скла!
    const cabW = W * 0.83;
    const cabH = spec.id === 'raptor' ? 0.50 : 0.44;
    const cabL = spec.cabinLength;
    const cabZ = spec.cabinOffsetZ;
    const cabBaseY = y0 + H;

    pushBox(glassGeos, cabW, cabH * 0.60, cabL, 0, cabBaseY + cabH * 0.30, cabZ);
    pushBox(glassGeos, cabW * 0.90, cabH * 0.42, cabL * 0.78, 0, cabBaseY + cabH * 0.76, cabZ + 0.05);

    if (spec.id === 'ae86' || spec.id === 's15') {
      pushBox(glassGeos, cabW * 0.85, cabH * 0.42, 0.48, 0, cabBaseY + cabH * 0.32, cabZ + cabL * 0.52, 0.35);
    }

    // Скінована панель даху з люком/вінілом!
    pushSkinnedBox(cabW * 0.85, 0.09, cabL * 0.66, 0, cabBaseY + cabH + 0.02, cabZ + 0.06);

    // Бічні дзеркала
    pushSkinnedBox(0.20, 0.10, 0.14, -(W * 0.5 + 0.08), cabBaseY + 0.14, cabZ - cabL * 0.36);
    pushSkinnedBox(0.20, 0.10, 0.14, W * 0.5 + 0.08, cabBaseY + 0.14, cabZ - cabL * 0.36);

    // Унікальні колекційні деталі кожної моделі
    if (spec.id === 'ae86') {
      pushBox(darkTrimGeos, 0.36, 0.16, 0.24, -W * 0.32, y0 + noseHeight * 0.88, -L * 0.46);
      pushBox(darkTrimGeos, 0.36, 0.16, 0.24, W * 0.32, y0 + noseHeight * 0.88, -L * 0.46);
      pushBox(headLightGeos, 0.30, 0.12, 0.06, -W * 0.32, y0 + noseHeight * 0.88, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.30, 0.12, 0.06, W * 0.32, y0 + noseHeight * 0.88, -L * 0.5 + 0.02);
      // Жалюзі заднього скла ліфтбека!
      pushBox(darkTrimGeos, cabW * 0.78, 0.06, 0.12, 0, cabBaseY + cabH * 0.62, cabZ + cabL * 0.48);
      pushBox(tailLightGeos, 0.54, 0.15, 0.09, -W * 0.28, y0 + H * 0.62, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.54, 0.15, 0.09, W * 0.28, y0 + H * 0.62, L * 0.5 + 0.02);
    } else if (spec.id === 's15') {
      pushBox(headLightGeos, 0.46, 0.12, 0.10, -W * 0.31, y0 + noseHeight * 0.68, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.46, 0.12, 0.10, W * 0.31, y0 + noseHeight * 0.68, -L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.60, 0.16, 0.09, -W * 0.30, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.60, 0.16, 0.09, W * 0.30, y0 + H * 0.66, L * 0.5 + 0.02);
    } else if (spec.id === 'charger') {
      pushBox(chromeGeos, W * 0.88, noseHeight * 0.58, 0.10, 0, y0 + noseHeight * 0.48, -L * 0.5 + 0.01);
      pushBox(darkTrimGeos, W * 0.80, noseHeight * 0.42, 0.12, 0, y0 + noseHeight * 0.48, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.24, 0.14, 0.13, -W * 0.28, y0 + noseHeight * 0.48, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.24, 0.14, 0.13, W * 0.28, y0 + noseHeight * 0.48, -L * 0.5 + 0.02);
      pushBox(chromeGeos, W * 0.94, 0.16, 0.12, 0, y0 + 0.18, L * 0.5 + 0.02);
      pushBox(tailLightGeos, W * 0.84, 0.16, 0.09, 0, y0 + H * 0.62, L * 0.5 + 0.02);

      if (tuning.engineLevel >= 2) {
        const bs = tuning.engineLevel >= 4 ? 1.22 : 1.04;
        pushBox(chromeGeos, 0.56 * bs, 0.26, 0.68 * bs, 0, y0 + noseHeight + 0.12, -L * 0.22);
        pushBox(goldHotGeos, 0.46 * bs, 0.18, 0.50 * bs, 0, y0 + noseHeight + 0.30, -L * 0.24);
        pushBox(tailLightGeos, 0.38 * bs, 0.11, 0.07, 0, y0 + noseHeight + 0.31, -L * 0.24 - 0.25 * bs);
      }
    } else if (spec.id === 'raptor') {
      pushBox(darkTrimGeos, W * 0.74, 0.44, 0.20, 0, y0 + 0.24, -L * 0.5 - 0.08);
      pushBox(chromeGeos, W * 0.64, 0.14, 0.16, 0, y0 + 0.08, -L * 0.5 - 0.04);
      pushBox(headLightGeos, 0.40, 0.24, 0.10, -W * 0.34, y0 + noseHeight * 0.62, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.40, 0.24, 0.10, W * 0.34, y0 + noseHeight * 0.62, -L * 0.5 + 0.02);

      // Золотисто-біла ралійна люстра прожекторів на даху!
      pushBox(darkTrimGeos, cabW * 0.82, 0.13, 0.18, 0, cabBaseY + cabH + 0.10, cabZ - cabL * 0.28);
      pushBox(goldHotGeos, cabW * 0.76, 0.09, 0.07, 0, cabBaseY + cabH + 0.10, cabZ - cabL * 0.28 - 0.07);

      pushBox(darkTrimGeos, 0.12, 0.44, 0.98, -W * 0.36, y0 + H + 0.16, L * 0.28, -0.38);
      pushBox(darkTrimGeos, 0.12, 0.44, 0.98, W * 0.36, y0 + H + 0.16, L * 0.28, -0.38);
      pushBox(darkTrimGeos, 0.82, 0.30, 0.82, 0, y0 + H + 0.14, L * 0.30, 0.32);

      pushBox(tailLightGeos, 0.24, 0.36, 0.09, -W * 0.44, y0 + H * 0.62, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.24, 0.36, 0.09, W * 0.44, y0 + H * 0.62, L * 0.5 + 0.02);
    } else if (spec.id === 'r34') {
      pushBox(darkTrimGeos, W * 0.54, 0.24, 0.10, 0, y0 + 0.24, -L * 0.5 + 0.01);
      pushBox(headLightGeos, 0.48, 0.13, 0.10, -W * 0.31, y0 + noseHeight * 0.68, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.48, 0.13, 0.10, W * 0.31, y0 + noseHeight * 0.68, -L * 0.5 + 0.02);

      pushBox(tailLightGeos, 0.24, 0.24, 0.10, -W * 0.36, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.17, 0.17, 0.10, -W * 0.20, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.17, 0.17, 0.10, W * 0.20, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.24, 0.24, 0.10, W * 0.36, y0 + H * 0.66, L * 0.5 + 0.02);
    }

    // Фронтальний інтеркулер із золотими/титановими патрубками на високих рівнях Турбо!
    if (tuning.engineLevel >= 3 && spec.id !== 'charger') {
      pushBox(chromeGeos, W * 0.50, 0.22, 0.12, 0, y0 + 0.18, -L * 0.5 - 0.03);
      if (tuning.engineLevel >= 4) {
        pushBox(goldHotGeos, 0.14, 0.14, 0.14, -W * 0.29, y0 + 0.18, -L * 0.5 - 0.02);
        pushBox(goldHotGeos, 0.14, 0.14, 0.14, W * 0.29, y0 + 0.18, -L * 0.5 - 0.02);
      }
    }
    if (tuning.engineLevel <= 2) {
      pushBox(chromeGeos, 0.17, 0.15, 0.30, W * 0.28, y0 + 0.09, L * 0.5 + 0.09);
    } else {
      const exTarget = tuning.engineLevel >= 4 ? goldHotGeos : chromeGeos;
      pushBox(exTarget, 0.22, 0.17, 0.34, -W * 0.28, y0 + 0.09, L * 0.5 + 0.11);
      pushBox(exTarget, 0.22, 0.17, 0.34, W * 0.28, y0 + 0.09, L * 0.5 + 0.11);
    }

    // Обвіси та Аеродинаміка (Stage 0 -> 3)
    if (tuning.aeroStage >= 1) {
      const lipExt = tuning.aeroStage === 3 ? 0.18 : 0.09;
      pushBox(darkTrimGeos, W + wideBonus + 0.10, 0.09, L + lipExt * 2, 0, y0 + 0.04, 0);
    }
    if (tuning.aeroStage >= 2) {
      pushBox(darkTrimGeos, W + wideBonus + 0.14, 0.12, midL * 1.16, 0, y0 + 0.07, midZ);
    }
    if (tuning.aeroStage === 3) {
      const archW = 0.17;
      const archH = H * 0.78;
      const archL = 0.92;
      const fAxleZ = -L * 0.31;
      const rAxleZ = L * 0.31;
      pushSkinnedBox(archW, archH, archL, -(W * 0.5 + archW * 0.42), y0 + archH * 0.48, fAxleZ);
      pushSkinnedBox(archW, archH, archL, W * 0.5 + archW * 0.42, y0 + archH * 0.48, fAxleZ);
      pushSkinnedBox(archW, archH, archL, -(W * 0.5 + archW * 0.42), y0 + archH * 0.48, rAxleZ);
      pushSkinnedBox(archW, archH, archL, W * 0.5 + archW * 0.42, y0 + archH * 0.48, rAxleZ);
    }

    const wingZ = spec.id === 'raptor' ? cabZ + cabL * 0.44 : L * 0.5 - 0.14;
    const wingBaseY = spec.id === 'raptor' ? cabBaseY + cabH : y0 + H;

    if (tuning.aeroStage === 1 || (tuning.aeroStage === 0 && spec.id === 'r34')) {
      pushSkinnedBox(W * 0.92, 0.13, 0.24, 0, wingBaseY + 0.06, wingZ + 0.04, -0.25);
    } else if (tuning.aeroStage === 2) {
      pushBox(darkTrimGeos, 0.09, 0.26, 0.22, -W * 0.32, wingBaseY + 0.13, wingZ);
      pushBox(darkTrimGeos, 0.09, 0.26, 0.22, W * 0.32, wingBaseY + 0.13, wingZ);
      pushSkinnedBox(W * 1.0, 0.08, 0.32, 0, wingBaseY + 0.26, wingZ + 0.04);
    } else if (tuning.aeroStage === 3) {
      pushBox(darkTrimGeos, 0.09, 0.38, 0.25, -W * 0.28, wingBaseY + 0.19, wingZ);
      pushBox(darkTrimGeos, 0.09, 0.38, 0.25, W * 0.28, wingBaseY + 0.19, wingZ);
      pushBox(darkTrimGeos, W + wideBonus + 0.22, 0.08, 0.40, 0, wingBaseY + 0.39, wingZ + 0.06);
      // Яскраві бічні пластини антикрила (Endplates як у Dead Cells акцентах!)
      pushBox(goldHotGeos, 0.07, 0.25, 0.46, -(W + wideBonus + 0.22) * 0.5, wingBaseY + 0.39, wingZ + 0.06);
      pushBox(goldHotGeos, 0.07, 0.25, 0.46, (W + wideBonus + 0.22) * 0.5, wingBaseY + 0.39, wingZ + 0.06);
    }

    // Матеріали з авторськими NearestFilter піксель-арт скінами!
    const paintMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.activeBodyTex,
      roughness: Math.max(0.28, paint.roughness),
      metalness: Math.min(0.25, paint.metalness),
      envMapIntensity: 0.95,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x121624,
      roughness: 0.65,
      metalness: 0.2,
    });
    const glassMat = new THREE.MeshBasicMaterial({
      map: this.activeGlassTex,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x1e293b,
      roughness: 0.20,
      metalness: 0.80,
    });
    const goldHotMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24, // яскравий золотий/титановий акцент легендарного грейду!
    });
    const headMat = new THREE.MeshBasicMaterial({
      color: tuning.engineLevel >= 3 ? 0xdbeafe : 0xfef3c7, // сток = теплий галоген, тюнінг = холодний ксенон!
    });

    const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos);
      for (const g of geos) g.dispose();
      this.dynamicModelGroup.add(new THREE.Mesh(merged, mat));
    };

    addMerged(bodyGeos, paintMat);
    addMerged(darkTrimGeos, darkMat);
    addMerged(glassGeos, glassMat);
    addMerged(chromeGeos, chromeMat);
    addMerged(goldHotGeos, goldHotMat);
    addMerged(headLightGeos, headMat);
    addMerged(tailLightGeos, this.tailLightMat);

    // Колеса
    const ws = spec.wheelScale;
    const tireW = (tuning.aeroStage >= 2 ? 0.35 : 0.30) * ws;
    const tireR = 0.33 * ws;
    const tireGeo = new THREE.CylinderGeometry(tireR, tireR, tireW, 12);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(tireR * 0.65, tireR * 0.65, tireW + 0.03, 8);
    rimGeo.rotateZ(Math.PI / 2);

    const tireMat = new THREE.MeshStandardMaterial({ color: 0x0f131d, roughness: 0.88 });
    const rimMat = new THREE.MeshBasicMaterial({ color: rim.hex });

    const trackHalfX = W * 0.5 + wideBonus * 0.45 - 0.01;
    const frontAxleZ = -L * 0.31;
    const rearAxleZ = L * 0.31;

    const populateWheel = (wg: THREE.Group, x: number, z: number) => {
      wg.add(new THREE.Mesh(tireGeo.clone(), tireMat));
      wg.add(new THREE.Mesh(rimGeo.clone(), rimMat));
      wg.position.set(x, tireR, z);
    };

    populateWheel(this.wheelFL, -trackHalfX, frontAxleZ);
    populateWheel(this.wheelFR, trackHalfX, frontAxleZ);
    populateWheel(this.wheelRL, -trackHalfX, rearAxleZ);
    populateWheel(this.wheelRR, trackHalfX, rearAxleZ);
    tireGeo.dispose();
    rimGeo.dispose();

    this.shadowMesh.scale.set((W + wideBonus) / 2.1, L / 3.3, 1);
    this.underglowMesh.scale.set((W + wideBonus) / 2.0, L / 3.2, 1);

    if (neon.intensity > 0.01) {
      this.underglowMat.color.setHex(neon.hex);
      this.underglowMat.opacity = 0.68 * neon.intensity;
      this.underglowMesh.visible = true;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    this.tailAnchorL.position.set(-W * 0.33, y0 + H * 0.65, L * 0.5 + 0.06);
    this.tailAnchorR.position.set(W * 0.33, y0 + H * 0.65, L * 0.5 + 0.06);

    this.nitroFlameL.position.set(-W * 0.28, y0 + 0.10, L * 0.5 + 0.65);
    this.nitroFlameR.position.set(W * 0.28, y0 + 0.10, L * 0.5 + 0.65);
    this.backfireMesh.position.set(tuning.engineLevel <= 2 ? W * 0.28 : 0, y0 + 0.12, L * 0.5 + 0.48);
    this.shiftRingMesh.position.set(0, y0 + 0.15, L * 0.5 + 0.42);
    this.beamPlane.position.set(0, 0.036, -L * 0.5 - 9.8);
    this.brakeGlowMesh.position.set(0, 0.032, L * 0.5 + 1.6);
  }

  sync(car: VehiclePhysics, ctrl: ControlState, headlightMult: number, dt: number): void {
    this.root.position.set(car.x, Math.max(0, car.bodyHeave), car.z);
    this.root.rotation.y = car.yaw;

    this.bodyPivot.rotation.z = car.bodyRoll;
    this.bodyPivot.rotation.x = car.bodyPitch;

    this.wheelFL.rotation.y = -car.steerAngle;
    this.wheelFR.rotation.y = -car.steerAngle;

    this.root.updateMatrixWorld(true);
    this.tailAnchorL.getWorldPosition(this.tailWorldL);
    this.tailAnchorR.getWorldPosition(this.tailWorldR);

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    this.tailLightMat.color.setHex(isBraking ? 0xff4d82 : 0xe02858);
    (this.brakeGlowMesh.material as THREE.MeshBasicMaterial).opacity = isBraking ? 0.56 : 0.28;

    this.headSpotLight.intensity = 70 * headlightMult;
    this.beamDecalMat.opacity = Math.min(0.74, 0.45 * headlightMult);

    this.nitroFlameL.visible = car.isBoosting;
    this.nitroFlameR.visible = car.isBoosting;
    if (car.isBoosting) {
      const flicker = 0.78 + Math.random() * 0.62;
      this.nitroFlameL.scale.set(1, 1, flicker);
      this.nitroFlameR.scale.set(1, 1, flicker * 0.94);
    }

    if (car.justShifted && car.speedKmh > 35) {
      this.shiftRingAge = 0;
    }
    if (this.shiftRingAge < 0.24) {
      this.shiftRingAge += dt;
      const t = this.shiftRingAge / 0.24;
      this.shiftRingMesh.visible = true;
      this.shiftRingMesh.scale.setScalar(0.6 + t * 2.8);
      (this.shiftRingMesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
    } else {
      this.shiftRingMesh.visible = false;
    }

    if ((car.justShifted && car.speedKmh > 35) || car.backfireTimer > 0) {
      this.shiftPopFlash.intensity = 18;
      this.backfireMesh.visible = true;
      this.backfireMesh.scale.setScalar(0.8 + Math.random() * 0.6);
    } else {
      this.shiftPopFlash.intensity = Math.max(0, this.shiftPopFlash.intensity - dt * 110);
      this.backfireMesh.visible = false;
    }

    void this.rideBaseY;
  }
}

/**
 * Малює справжній піксель-арт спрайт кузова (64x112 px, NearestFilter):
 * - 5-ступеневий піксельний перехід світла по крилах та капоту (як на зброї/броні в Dead Cells!)
 * - 1px темні зазори капота, багажника та вентиляційних зябер
 * - 1px яскраві металеві бліки на ребрах крил + замки капота (hood pins)
 * - Авторські вініли (Чорний плетений карбон, VeilSide полум'я/ікла, Подвійні GT-смуги, JDM діагональ)!
 */
function buildPixelCarDeckTexture(
  spec: CarSpec,
  paint: PaintSwatch,
  livery: LiveryId,
  tuning: TuningConfig
): THREE.CanvasTexture {
  const W = 64;
  const H = 112;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const baseCol = new THREE.Color(paint.bodyHex);
  const accentCol = new THREE.Color(paint.accentHex);
  const shadeHex = (mult: number, boostSat = 0) => {
    const c = baseCol.clone();
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    c.setHSL(hsl.h, Math.min(1, hsl.s + boostSat), Math.max(0.05, Math.min(0.95, hsl.l * mult)));
    return `#${c.getHexString()}`;
  };

  // 1. Ступінчаста піксель-арт заливка кузова (темніші боки -> соковитий основний тон -> світлі гребені крил!)
  ctx.fillStyle = shadeHex(0.76, 0.08);
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = shadeHex(1.0, 0.04);
  ctx.fillRect(5, 3, W - 10, H - 6);

  // Широкі світлі гребені лівого і правого крил
  ctx.fillStyle = shadeHex(1.22);
  ctx.fillRect(7, 6, 7, H - 12);
  ctx.fillRect(W - 14, 6, 7, H - 12);

  // Іскристий 1px піксельний блік вздовж лівого крила (фірмовий прийом Dead Cells!)
  ctx.fillStyle = shadeHex(1.55);
  ctx.fillRect(9, 8, 2, 30);
  ctx.fillRect(9, 74, 2, 26);

  // 2. Вініли та Карбон (y = 0..36 — капот, y = 37..78 — дах, y = 79..112 — багажник)
  const accStyle = `#${accentCol.getHexString()}`;

  if (livery === 'carbon_hood' || spec.id === 'ae86') {
    // Справжній шаховий піксельний карбон на капоті!
    for (let y = 4; y < 35; y++) {
      for (let x = 11; x < W - 11; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#161b28' : '#242c3f';
        ctx.fillRect(x, y, 1, 1);
      }
    }
    // Діагональний глянцевий блік по карбону
    ctx.fillStyle = '#38445e';
    for (let i = 0; i < 18; i++) {
      ctx.fillRect(15 + i, 8 + i, 3, 1);
    }
  }

  if (livery === 'twin_stripes') {
    ctx.fillStyle = accStyle;
    ctx.fillRect(23, 2, 6, H - 4);
    ctx.fillRect(35, 2, 6, H - 4);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(23, 2, 1, H - 4);
    ctx.fillRect(40, 2, 1, H - 4);
  } else if (livery === 'tokyo_tear') {
    // Культовий чорно-контрастний вініл VeilSide (ікла з капота на борти й дах!)
    ctx.fillStyle = '#111522';
    ctx.fillRect(18, 2, 28, 28);
    for (let y = 10; y < 95; y++) {
      const wave = Math.floor(Math.sin(y * 0.14) * 5);
      ctx.fillRect(4, y, 10 + wave, 1);
      ctx.fillRect(W - 14 - wave, y, 10 + wave, 1);
    }
    // Яскравий золотий/бірюзовий 1px контур вінілу!
    ctx.fillStyle = '#fbbf24';
    for (let y = 10; y < 95; y++) {
      const wave = Math.floor(Math.sin(y * 0.14) * 5);
      ctx.fillRect(14 + wave, y, 1, 1);
      ctx.fillRect(W - 15 - wave, y, 1, 1);
    }
  } else if (livery === 'rising_drift') {
    // Асиметрична діагональна JDM графіка + гоночний номерний щиток на капоті!
    ctx.fillStyle = accStyle;
    for (let y = 4; y < H - 4; y++) {
      const sx = Math.floor(12 + y * 0.32);
      ctx.fillRect(sx % (W - 16), y, 8, 1);
    }
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(34, 12, 14, 14);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(37, 15, 2, 8);
    ctx.fillRect(42, 15, 3, 8);
  }

  // 3. Чіткі 1px лінії розшивки кузова (капот, зябра охолодження, люк даху, багажник, замки капота)
  ctx.fillStyle = shadeHex(0.42, 0.1);
  // Контур кришки капота
  ctx.fillRect(11, 4, W - 22, 1);
  ctx.fillRect(11, 34, W - 22, 1);
  ctx.fillRect(11, 4, 1, 31);
  ctx.fillRect(W - 12, 4, 1, 31);

  // Парні вентиляційні зябра на капоті (для турбо-моторів Lvl 2+)
  if (tuning.engineLevel >= 2) {
    ctx.fillStyle = '#0d111c';
    for (let r = 0; r < 3; r++) {
      ctx.fillRect(17, 14 + r * 4, 9, 2);
      ctx.fillRect(W - 26, 14 + r * 4, 9, 2);
    }
  }

  // Спортивні металеві замки капота (Hood Pins!)
  if (tuning.aeroStage >= 1 || tuning.engineLevel >= 3) {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(14, 6, 2, 2);
    ctx.fillRect(W - 16, 6, 2, 2);
  }

  // Тонований скляний люк на даху з діагональним бліком (окрім кабріолетів/пікапів)
  if (spec.id !== 'charger') {
    ctx.fillStyle = '#0e1526';
    ctx.fillRect(18, 46, 28, 13);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(21, 48, 8, 2);
    ctx.fillRect(25, 51, 9, 1);
  }

  // Зазор багажника ззаду
  ctx.fillStyle = shadeHex(0.42, 0.1);
  ctx.fillRect(12, 84, W - 24, 1);
  ctx.fillRect(12, 84, 1, 22);
  ctx.fillRect(W - 13, 84, 1, 22);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Піксель-арт текстура темного тонованого скла з чіткими діагональними аніме-відблисками!
 */
function buildPixelSmokedGlassTexture(): THREE.CanvasTexture {
  const S = 32;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c1222';
  ctx.fillRect(0, 0, S, S);

  ctx.fillStyle = '#16213b';
  ctx.fillRect(2, 2, S - 4, S - 4);

  // Два яскраві діагональні піксельні бліки по склу
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(4 + i, 24 - i, 3, 2);
    ctx.fillStyle = '#bae6fd';
    ctx.fillRect(11 + i, 26 - i, 1, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createUnderglowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 60);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.48)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createSoftVolumetricHeadlightTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = 1.0 - y / (size - 1);
    const startFade = Math.min(1.0, v / 0.09);
    const distFade = Math.pow(Math.max(0, 1.0 - v), 1.45);

    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2.0 - 1.0;
      const spread = 0.12 + v * 0.50;

      const cLeft = -0.11 * (1.0 - v * 0.45);
      const cRight = 0.11 * (1.0 - v * 0.45);

      const gL = Math.exp(-Math.pow((u - cLeft) / spread, 2.0) * 2.2);
      const gR = Math.exp(-Math.pow((u - cRight) / spread, 2.0) * 2.2);
      const edgeGuard = Math.max(0, 1.0 - Math.pow(Math.abs(u), 3.0));

      const intensity = Math.min(1.0, (gL + gR) * 0.56 * startFade * distFade * edgeGuard);

      const idx = (y * size + x) * 4;
      data[idx + 0] = 205;
      data[idx + 1] = 226;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(intensity * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
