import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import {
  CAR_CATALOG,
  NEON_PRESETS,
  PAINT_SWATCHES,
  RIM_STYLES,
  SUSPENSION_INFO,
  TuningConfig,
} from '../vehicles/carCatalog';
import { createRadialGlowTexture } from './cityRenderer';

/**
 * Мікро-воксельний конструктор 5 знакових авто у стилі MagicaVoxel / Tokyo Drift / Форсаж:
 * збирає скульптурний силует кожної моделі та всі встановлені елементи тюнінгу
 * (інтеркулер, компресор Blower крізь капот, розширення арок Widebody, спойлери, диски й неон під днищем),
 * зливаючи геометрію по матеріалах (~6 draw calls на все деталізоване авто!).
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
  private shiftPopFlash: THREE.PointLight;
  public headSpotLight: THREE.SpotLight;
  private headSpotTarget = new THREE.Object3D();
  private beamDecalMat: THREE.MeshBasicMaterial;
  private beamPlane: THREE.Mesh;

  private rideBaseY = 0;

  constructor(initialTuning: TuningConfig) {
    this.root.add(this.bodyPivot);
    this.bodyPivot.add(this.dynamicModelGroup);

    // М'яка овальна контактна тінь
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d')!;
    const sgrad = sctx.createRadialGradient(32, 64, 8, 32, 64, 30);
    sgrad.addColorStop(0, 'rgba(5, 8, 16, 0.88)');
    sgrad.addColorStop(0.75, 'rgba(5, 8, 16, 0.45)');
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

    // Неонове підсвічування днища (Underglow у дусі ранніх Форсажів та Underground!)
    this.underglowMat = new THREE.MeshBasicMaterial({
      map: createUnderglowTexture(),
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 4.9), this.underglowMat);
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
      opacity: 0.50,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beamPlane = new THREE.Mesh(new THREE.PlaneGeometry(14.5, 21.0), this.beamDecalMat);
    this.beamPlane.rotation.x = -Math.PI / 2;
    this.beamPlane.position.set(0, 0.036, -11.4);
    this.root.add(this.beamPlane);

    this.headSpotLight = new THREE.SpotLight(0xdceeff, 68, 42, Math.PI * 0.28, 0.65, 1.35);
    this.headSpotLight.position.set(0, 1.15, -1.5);
    this.headSpotTarget.position.set(0, 0.0, -16.5);
    this.root.add(this.headSpotLight);
    this.root.add(this.headSpotTarget);
    this.headSpotLight.target = this.headSpotTarget;

    // Подвійне полум'я Нітро та спалах анти-лагу (простріл турбіни!)
    const flameGeo = new THREE.BoxGeometry(0.18, 0.18, 1.15);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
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
      new THREE.BoxGeometry(0.42, 0.28, 0.85),
      new THREE.MeshBasicMaterial({
        color: 0xff9922,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.backfireMesh.visible = false;
    this.bodyPivot.add(this.backfireMesh);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 8, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.2);
    this.root.add(this.shiftPopFlash);

    this.root.add(this.wheelFL, this.wheelFR, this.wheelRL, this.wheelRR);

    this.rebuildCar(initialTuning);
  }

  public rebuildCar(tuning: TuningConfig): void {
    // Очищуємо попередні меші без витоку пам'яті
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

    const spec = CAR_CATALOG[tuning.carIndex];
    const paint = PAINT_SWATCHES[tuning.paintIndex];
    const neon = NEON_PRESETS[tuning.neonIndex];
    const rim = RIM_STYLES[tuning.rimIndex];
    const susp = SUSPENSION_INFO[tuning.suspension];

    const W = spec.width;
    const L = spec.length;
    const H = spec.chassisHeight;
    const wideBonus = tuning.aeroStage === 3 ? 0.18 : tuning.aeroStage === 2 ? 0.06 : 0;
    this.rideBaseY = Math.max(0.08, spec.groundClearance + susp.rideDelta);
    const y0 = this.rideBaseY;

    // Списки мікро-воксельних елементів по групах матеріалів
    const bodyGeos: THREE.BufferGeometry[] = [];
    const accentGeos: THREE.BufferGeometry[] = [];
    const darkTrimGeos: THREE.BufferGeometry[] = [];
    const glassGeos: THREE.BufferGeometry[] = [];
    const chromeGeos: THREE.BufferGeometry[] = [];
    const headLightGeos: THREE.BufferGeometry[] = [];
    const tailLightGeos: THREE.BufferGeometry[] = [];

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

    // 1. Скульптурне багатоступеневе шасі (плавний мікро-воксельний профіль носа, центру і корми!)
    const noseL = L * 0.30;
    const midL = L * 0.44;
    const rearL = L * 0.26;
    const noseZ = -L * 0.5 + noseL * 0.5;
    const midZ = noseZ + noseL * 0.5 + midL * 0.5;
    const rearZ = L * 0.5 - rearL * 0.5;

    // Центральна та задня секції кузова
    pushBox(bodyGeos, W, H, midL + 0.04, 0, y0 + H * 0.5, midZ);
    pushBox(bodyGeos, W * 0.98, H * 1.04, rearL, 0, y0 + H * 0.52, rearZ);

    // Клиноподібний капот із 2 ступенів (у дусі JDM купе — нижчий гострий ніс!)
    const noseHeight = spec.id === 'charger' || spec.id === 'raptor' ? H * 0.96 : H * 0.80;
    pushBox(bodyGeos, W * 0.96, noseHeight, noseL * 0.65, 0, y0 + noseHeight * 0.5, noseZ + noseL * 0.18);
    pushBox(
      bodyGeos,
      W * 0.92,
      noseHeight * 0.84,
      noseL * 0.42,
      0,
      y0 + noseHeight * 0.42,
      -L * 0.5 + noseL * 0.21
    );

    // Акцентна смуга (Panda борт для AE86, стрітрейсерська лінія капота для S15/Charger)
    if (spec.id === 'ae86') {
      pushBox(accentGeos, W + 0.03, H * 0.34, L * 0.98, 0, y0 + H * 0.17, 0);
    } else if (spec.id === 's15') {
      pushBox(accentGeos, W * 0.42, 0.03, noseL * 0.88, 0, y0 + noseHeight + 0.01, noseZ + 0.08);
      pushBox(accentGeos, W + 0.02, 0.10, midL * 0.85, 0, y0 + H * 0.42, midZ);
    } else if (spec.id === 'charger') {
      // Фірмова поперечна смуга R/T на кормі або капоті
      pushBox(accentGeos, W + 0.02, H * 0.9, 0.26, 0, y0 + H * 0.52, rearZ - 0.1);
    }

    // 2. Скульптурна кабіна (лобове скло під нахилом, бічні стійки, скошений фастбек та дзеркала!)
    const cabW = W * 0.84;
    const cabH = spec.id === 'raptor' ? 0.50 : 0.44;
    const cabL = spec.cabinLength;
    const cabZ = spec.cabinOffsetZ;
    const cabBaseY = y0 + H;

    // Нижній і верхній ярус скління для витонченого звуження даху догори
    pushBox(glassGeos, cabW, cabH * 0.58, cabL, 0, cabBaseY + cabH * 0.29, cabZ);
    pushBox(glassGeos, cabW * 0.90, cabH * 0.44, cabL * 0.78, 0, cabBaseY + cabH * 0.76, cabZ + 0.05);

    // Похилий фастбек для AE86 та S15
    if (spec.id === 'ae86' || spec.id === 's15') {
      pushBox(glassGeos, cabW * 0.86, cabH * 0.42, 0.48, 0, cabBaseY + cabH * 0.32, cabZ + cabL * 0.52, 0.35);
    }

    // Лакована панель даху зверху
    const roofTarget = paint.roofHex === paint.bodyHex ? bodyGeos : accentGeos;
    pushBox(roofTarget, cabW * 0.86, 0.09, cabL * 0.66, 0, cabBaseY + cabH + 0.02, cabZ + 0.06);

    // Бічні дзеркала заднього виду
    pushBox(bodyGeos, 0.18, 0.10, 0.14, -(W * 0.5 + 0.07), cabBaseY + 0.14, cabZ - cabL * 0.36);
    pushBox(bodyGeos, 0.18, 0.10, 0.14, W * 0.5 + 0.07, cabBaseY + 0.14, cabZ - cabL * 0.36);

    // 3. Індивідуальні деталі кожної з 5 легендарних моделей!
    if (spec.id === 'ae86') {
      // Легендарні відкриті «сліпі» фари (Pop-up headlights!)
      pushBox(darkTrimGeos, 0.34, 0.15, 0.22, -W * 0.32, y0 + noseHeight * 0.88, -L * 0.46);
      pushBox(darkTrimGeos, 0.34, 0.15, 0.22, W * 0.32, y0 + noseHeight * 0.88, -L * 0.46);
      pushBox(headLightGeos, 0.28, 0.11, 0.06, -W * 0.32, y0 + noseHeight * 0.88, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.28, 0.11, 0.06, W * 0.32, y0 + noseHeight * 0.88, -L * 0.5 + 0.02);
      // Горизонтальні ліхтарі Trueno ззаду
      pushBox(tailLightGeos, 0.52, 0.14, 0.08, -W * 0.28, y0 + H * 0.62, L * 0.5 + 0.01);
      pushBox(tailLightGeos, 0.52, 0.14, 0.08, W * 0.28, y0 + H * 0.62, L * 0.5 + 0.01);
    } else if (spec.id === 's15') {
      // Хижі розкосі ксенонові фари Silvia + вентиляційні зябра капота
      pushBox(darkTrimGeos, 0.68, 0.06, 0.46, 0, y0 + noseHeight + 0.01, -L * 0.26);
      pushBox(headLightGeos, 0.44, 0.11, 0.10, -W * 0.32, y0 + noseHeight * 0.66, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.44, 0.11, 0.10, W * 0.32, y0 + noseHeight * 0.66, -L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.58, 0.15, 0.08, -W * 0.30, y0 + H * 0.66, L * 0.5 + 0.01);
      pushBox(tailLightGeos, 0.58, 0.15, 0.08, W * 0.30, y0 + H * 0.66, L * 0.5 + 0.01);
    } else if (spec.id === 'charger') {
      // Хромована втоплена решітка радіатора 1970 Charger + суцільна смуга стопів!
      pushBox(chromeGeos, W * 0.88, noseHeight * 0.58, 0.10, 0, y0 + noseHeight * 0.48, -L * 0.5 + 0.01);
      pushBox(darkTrimGeos, W * 0.80, noseHeight * 0.42, 0.12, 0, y0 + noseHeight * 0.48, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.24, 0.14, 0.13, -W * 0.28, y0 + noseHeight * 0.48, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.24, 0.14, 0.13, W * 0.28, y0 + noseHeight * 0.48, -L * 0.5 + 0.02);
      pushBox(chromeGeos, W * 0.94, 0.16, 0.12, 0, y0 + 0.18, L * 0.5 + 0.02);
      pushBox(tailLightGeos, W * 0.84, 0.15, 0.09, 0, y0 + H * 0.62, L * 0.5 + 0.02);

      // ХРОМОВАНИЙ НАГНІТАЧ BLOWER КРІЗЬ КАПОТ (як у Домініка Торетто — з'являється з 2 рівня Двигуна!)
      if (tuning.engineLevel >= 2) {
        const blowerScale = tuning.engineLevel >= 4 ? 1.18 : 1.0;
        pushBox(chromeGeos, 0.52 * blowerScale, 0.24, 0.64 * blowerScale, 0, y0 + noseHeight + 0.10, -L * 0.22);
        pushBox(chromeGeos, 0.44 * blowerScale, 0.16, 0.48 * blowerScale, 0, y0 + noseHeight + 0.26, -L * 0.24);
        pushBox(tailLightGeos, 0.36 * blowerScale, 0.10, 0.06, 0, y0 + noseHeight + 0.27, -L * 0.24 - 0.24 * blowerScale); // червоні заслінки дроселя!
      }
    } else if (spec.id === 'raptor') {
      // Силовий кенгурятник спереду, люстра прожекторів на даху та каркас із запаскою у кузові!
      pushBox(darkTrimGeos, W * 0.72, 0.42, 0.18, 0, y0 + 0.24, -L * 0.5 - 0.07);
      pushBox(chromeGeos, W * 0.62, 0.12, 0.16, 0, y0 + 0.08, -L * 0.5 - 0.04); // сталевий захист картера
      pushBox(headLightGeos, 0.38, 0.24, 0.10, -W * 0.34, y0 + noseHeight * 0.62, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.38, 0.24, 0.10, W * 0.34, y0 + noseHeight * 0.62, -L * 0.5 + 0.02);

      // Експедиційна LED-балка на даху
      pushBox(darkTrimGeos, cabW * 0.80, 0.12, 0.16, 0, cabBaseY + cabH + 0.10, cabZ - cabL * 0.28);
      pushBox(headLightGeos, cabW * 0.74, 0.08, 0.06, 0, cabBaseY + cabH + 0.10, cabZ - cabL * 0.28 - 0.06);

      // Дуги каркаса та похиле запасне колесо в кузові пікапа
      pushBox(darkTrimGeos, 0.10, 0.42, 0.95, -W * 0.36, y0 + H + 0.16, L * 0.28, -0.38);
      pushBox(darkTrimGeos, 0.10, 0.42, 0.95, W * 0.36, y0 + H + 0.16, L * 0.28, -0.38);
      pushBox(darkTrimGeos, 0.78, 0.28, 0.78, 0, y0 + H + 0.12, L * 0.30, 0.32);

      pushBox(tailLightGeos, 0.22, 0.34, 0.09, -W * 0.44, y0 + H * 0.62, L * 0.5 + 0.01);
      pushBox(tailLightGeos, 0.22, 0.34, 0.09, W * 0.44, y0 + H * 0.62, L * 0.5 + 0.01);
    } else if (spec.id === 'r34') {
      // Культова оптика Skyline R34: агресивний перед і 4 КРУГЛІ (квадратно-воксельні) СТОПИ [O o  o O]!
      pushBox(darkTrimGeos, W * 0.52, 0.24, 0.10, 0, y0 + 0.24, -L * 0.5 + 0.01);
      pushBox(headLightGeos, 0.46, 0.13, 0.10, -W * 0.31, y0 + noseHeight * 0.68, -L * 0.5 + 0.02);
      pushBox(headLightGeos, 0.46, 0.13, 0.10, W * 0.31, y0 + noseHeight * 0.68, -L * 0.5 + 0.02);

      // Подвійні круглі ліхтарі GT-R з обох боків!
      pushBox(tailLightGeos, 0.22, 0.22, 0.09, -W * 0.36, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.16, 0.16, 0.09, -W * 0.20, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.16, 0.16, 0.09, W * 0.20, y0 + H * 0.66, L * 0.5 + 0.02);
      pushBox(tailLightGeos, 0.22, 0.22, 0.09, W * 0.36, y0 + H * 0.66, L * 0.5 + 0.02);
    }

    // 4. Візуальний тюнінг Двигуна / Турбо: Сріблястий фронтальний інтеркулер (FMIC) та титановий вихлоп!
    if (tuning.engineLevel >= 3 && spec.id !== 'charger') {
      pushBox(chromeGeos, W * 0.48, 0.20, 0.10, 0, y0 + 0.17, -L * 0.5 - 0.02);
    }
    if (tuning.engineLevel <= 2) {
      pushBox(chromeGeos, 0.16, 0.14, 0.28, W * 0.28, y0 + 0.08, L * 0.5 + 0.08);
    } else {
      // Подвійні широкі банки вихлопу на Lvl 3–5!
      pushBox(chromeGeos, 0.20, 0.16, 0.32, -W * 0.28, y0 + 0.08, L * 0.5 + 0.10);
      pushBox(chromeGeos, 0.20, 0.16, 0.32, W * 0.28, y0 + 0.08, L * 0.5 + 0.10);
    }

    // 5. Візуальний тюнінг Обвісів та Аеродинаміки (Stage 0 -> 3)!
    if (tuning.aeroStage >= 1) {
      // Передній карбоновий сплітер + задній дифузор
      const lipExt = tuning.aeroStage === 3 ? 0.16 : 0.08;
      pushBox(darkTrimGeos, W + wideBonus + 0.08, 0.08, L + lipExt * 2, 0, y0 + 0.04, 0);
    }
    if (tuning.aeroStage >= 2) {
      // Аеродинамічні пороги вздовж бортів
      pushBox(darkTrimGeos, W + wideBonus + 0.12, 0.11, midL * 1.15, 0, y0 + 0.07, midZ);
    }
    if (tuning.aeroStage === 3) {
      // Роздуті арки крил Widebody (VeilSide / Rocket Bunny стиль!)
      const archW = 0.15;
      const archH = H * 0.72;
      const archL = 0.88;
      const fAxleZ = -L * 0.31;
      const rAxleZ = L * 0.31;
      pushBox(bodyGeos, archW, archH, archL, -(W * 0.5 + archW * 0.42), y0 + archH * 0.48, fAxleZ);
      pushBox(bodyGeos, archW, archH, archL, W * 0.5 + archW * 0.42, y0 + archH * 0.48, fAxleZ);
      pushBox(bodyGeos, archW, archH, archL, -(W * 0.5 + archW * 0.42), y0 + archH * 0.48, rAxleZ);
      pushBox(bodyGeos, archW, archH, archL, W * 0.5 + archW * 0.42, y0 + archH * 0.48, rAxleZ);
    }

    // Спойлери за стадіями (для пікапа Raptor ставиться спортивна дуга-антикрило на даху кабіни)
    const wingZ = spec.id === 'raptor' ? cabZ + cabL * 0.44 : L * 0.5 - 0.14;
    const wingBaseY = spec.id === 'raptor' ? cabBaseY + cabH : y0 + H;

    if (tuning.aeroStage === 1 || (tuning.aeroStage === 0 && spec.id === 'r34')) {
      // Акуратний Ducktail / заводський спойлер
      pushBox(bodyGeos, W * 0.90, 0.12, 0.22, 0, wingBaseY + 0.06, wingZ + 0.04, -0.25);
    } else if (tuning.aeroStage === 2) {
      // Середнє дрифт-крило на стійках
      pushBox(darkTrimGeos, 0.08, 0.24, 0.20, -W * 0.32, wingBaseY + 0.12, wingZ);
      pushBox(darkTrimGeos, 0.08, 0.24, 0.20, W * 0.32, wingBaseY + 0.12, wingZ);
      pushBox(bodyGeos, W * 0.98, 0.07, 0.30, 0, wingBaseY + 0.25, wingZ + 0.04);
    } else if (tuning.aeroStage === 3) {
      // Широке карбонове GT-Wing з боковими пластинами (Time Attack / Tokyo Drift!)
      pushBox(darkTrimGeos, 0.08, 0.36, 0.24, -W * 0.28, wingBaseY + 0.18, wingZ);
      pushBox(darkTrimGeos, 0.08, 0.36, 0.24, W * 0.28, wingBaseY + 0.18, wingZ);
      pushBox(darkTrimGeos, W + wideBonus + 0.18, 0.07, 0.36, 0, wingBaseY + 0.37, wingZ + 0.06);
      pushBox(accentGeos, 0.06, 0.22, 0.42, -(W + wideBonus + 0.18) * 0.5, wingBaseY + 0.37, wingZ + 0.06);
      pushBox(accentGeos, 0.06, 0.22, 0.42, (W + wideBonus + 0.18) * 0.5, wingBaseY + 0.37, wingZ + 0.06);
    }

    // 6. Зливаємо геометрії в мінімальну кількість мешів із автомобільним глянцем!
    const paintMat = new THREE.MeshStandardMaterial({
      color: paint.bodyHex,
      roughness: paint.roughness,
      metalness: paint.metalness,
      envMapIntensity: 1.55,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: paint.accentHex,
      roughness: 0.42,
      metalness: 0.22,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x121622,
      roughness: 0.65,
      metalness: 0.2,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b101d,
      roughness: 0.16,
      metalness: 0.42,
      envMapIntensity: 0.72,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.16,
      metalness: 0.88,
      envMapIntensity: 2.0,
    });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xf4f9ff });

    const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos);
      for (const g of geos) g.dispose();
      const m = new THREE.Mesh(merged, mat);
      this.dynamicModelGroup.add(m);
    };

    addMerged(bodyGeos, paintMat);
    addMerged(accentGeos, accentMat);
    addMerged(darkTrimGeos, darkMat);
    addMerged(glassGeos, glassMat);
    addMerged(chromeGeos, chromeMat);
    addMerged(headLightGeos, headMat);
    addMerged(tailLightGeos, this.tailLightMat);

    // 7. Чотири колеса зі стилем дисків і вильотом під Widebody
    const ws = spec.wheelScale;
    const tireW = (tuning.aeroStage >= 2 ? 0.34 : 0.29) * ws;
    const tireR = 0.33 * ws;
    const tireGeo = new THREE.CylinderGeometry(tireR, tireR, tireW, 12);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(tireR * 0.64, tireR * 0.64, tireW + 0.02, 8);
    rimGeo.rotateZ(Math.PI / 2);

    const tireMat = new THREE.MeshStandardMaterial({ color: 0x10131c, roughness: 0.85 });
    const rimMat = new THREE.MeshStandardMaterial({
      color: rim.hex,
      roughness: 0.28,
      metalness: 0.72,
    });

    const trackHalfX = W * 0.5 + wideBonus * 0.45 - 0.02;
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

    // 8. Оновлюємо тінь, полум'я вихлопу та неон днища під габарити кузова!
    this.shadowMesh.scale.set((W + wideBonus) / 2.1, L / 3.3, 1);
    this.underglowMesh.scale.set((W + wideBonus) / 2.0, L / 3.2, 1);

    if (neon.intensity > 0.01) {
      this.underglowMat.color.setHex(neon.hex);
      this.underglowMat.opacity = 0.62 * neon.intensity;
      this.underglowMesh.visible = true;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    this.nitroFlameL.position.set(-W * 0.28, y0 + 0.10, L * 0.5 + 0.62);
    this.nitroFlameR.position.set(W * 0.28, y0 + 0.10, L * 0.5 + 0.62);
    this.backfireMesh.position.set(tuning.engineLevel <= 2 ? W * 0.28 : 0, y0 + 0.12, L * 0.5 + 0.45);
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

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    this.tailLightMat.color.setHex(isBraking ? 0xff4d82 : 0xd92654);
    (this.brakeGlowMesh.material as THREE.MeshBasicMaterial).opacity = isBraking ? 0.54 : 0.26;

    this.headSpotLight.intensity = 68 * headlightMult;
    this.beamDecalMat.opacity = Math.min(0.72, 0.44 * headlightMult);

    this.nitroFlameL.visible = car.isBoosting;
    this.nitroFlameR.visible = car.isBoosting;
    if (car.isBoosting) {
      const flicker = 0.75 + Math.random() * 0.6;
      this.nitroFlameL.scale.set(1, 1, flicker);
      this.nitroFlameR.scale.set(1, 1, flicker * 0.92);
    }

    // Спалах анти-лагу (вогняний простріл вихлопу!) при перемиканні передачі або скиданні газу на турбо-моторі
    if ((car.justShifted && car.speedKmh > 38) || car.backfireTimer > 0) {
      this.shiftPopFlash.intensity = 16;
      this.backfireMesh.visible = true;
      this.backfireMesh.scale.setScalar(0.75 + Math.random() * 0.55);
    } else {
      this.shiftPopFlash.intensity = Math.max(0, this.shiftPopFlash.intensity - dt * 110);
      this.backfireMesh.visible = false;
    }

    void this.rideBaseY;
  }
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
