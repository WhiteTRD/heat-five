import * as THREE from 'three';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CAR_CATALOG, NEON_PRESETS, TuningConfig } from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';
import { createRadialGlowTexture } from './cityRenderer';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

const SNOW_COAT_COLOR = new THREE.Color(0xdce8f8);
const MUD_COAT_COLOR = new THREE.Color(0x2e2115);

export class HeroCarRenderer {
  public root = new THREE.Group();
  private elevationGroup = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private dynamicModelGroup = new THREE.Group();
  private wheelContainer = new THREE.Group();

  private activeBuilt: BuiltStyledCar | null = null;
  private wheelSpinGroups: (THREE.Object3D | null)[] = [null, null, null, null];
  private baseWheelY = 0.285;
  private styleId: ArtStyleId = 'painterly_gouache';

  private shadowMesh: THREE.Mesh;
  private underglowMesh: THREE.Mesh;
  private underglowMat: THREE.MeshBasicMaterial;
  private brakeGlowMesh: THREE.Mesh;
  private nitroFlameL: THREE.Mesh;
  private nitroFlameR: THREE.Mesh;
  private backfireMesh: THREE.Mesh;
  private shiftRingMesh: THREE.Mesh;
  private shiftRingAge = 99;
  private shiftPopFlash: THREE.PointLight;

  // Дві реальні низькі фари (Ліва + Права) для косого рельєфного освітлення снігових і болотних колій (1:1 фото референсу!)
  public headSpotLight: THREE.SpotLight;
  public headSpotLightR: THREE.SpotLight;
  private headSpotTargetL = new THREE.Object3D();
  private headSpotTargetR = new THREE.Object3D();

  // Реальне рубіново-червоне світло стопів позаду авто, що заливає розритий сніг і воду в коліях (1:1 фото референсу!)
  public tailPointLight: THREE.PointLight;
  private roofSubtleLight: THREE.PointLight;

  public tailWorldL = new THREE.Vector3();
  public tailWorldR = new THREE.Vector3();
  private tailAnchorL = new THREE.Object3D();
  private tailAnchorR = new THREE.Object3D();
  private baseShadowScale = new THREE.Vector2(1, 1);
  private tmpCoatColor = new THREE.Color();

  constructor(initialTuning: TuningConfig, initialStyle: ArtStyleId = 'painterly_gouache') {
    this.styleId = initialStyle;
    this.root.add(this.elevationGroup);
    this.elevationGroup.add(this.bodyPivot);
    this.bodyPivot.add(this.dynamicModelGroup);
    this.bodyPivot.add(this.tailAnchorL, this.tailAnchorR);
    this.elevationGroup.add(this.wheelContainer);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 4.65),
      new THREE.MeshBasicMaterial({
        map: createCarContactShadowTexture(),
        transparent: true,
        depthWrite: false,
      })
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = 0.025;
    this.elevationGroup.add(this.shadowMesh);

    this.underglowMat = new THREE.MeshBasicMaterial({
      map: createUnderglowTexture(),
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 4.8), this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.032;
    this.elevationGroup.add(this.underglowMesh);

    this.brakeGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5.8, 6.2),
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ff1818'),
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.brakeGlowMesh.rotation.x = -Math.PI / 2;
    this.brakeGlowMesh.position.set(0, 0.035, 3.2);
    this.elevationGroup.add(this.brakeGlowMesh);

    // Подвійні галогеново-теплі фари з м'яким широким перекриттям спереду бампера (єдиний живий світловий клин на снігу, 1:1 фото!)
    this.headSpotLight = new THREE.SpotLight(0xffe3b0, 65, 64, 0.58, 0.82, 1.25);
    this.headSpotLightR = new THREE.SpotLight(0xffe3b0, 65, 64, 0.58, 0.82, 1.25);
    this.elevationGroup.add(this.headSpotLight, this.headSpotLightR, this.headSpotTargetL, this.headSpotTargetR);
    this.headSpotLight.target = this.headSpotTargetL;
    this.headSpotLightR.target = this.headSpotTargetR;

    // Реальне червоне фізичне світло стопів позаду корми (освітлює снігові валики й грудки бруду позаду авто!)
    this.tailPointLight = new THREE.PointLight(0xff1a1a, 11.5, 12.5, 1.45);
    this.elevationGroup.add(this.tailPointLight);

    // Делікатний відблиск на склі та капоті авто для читабельності силуету зверху в темному лісі (як на референсі!)
    this.roofSubtleLight = new THREE.PointLight(0xfff0d4, 2.2, 4.8, 1.6);
    this.elevationGroup.add(this.roofSubtleLight);

    const flameGeo = new THREE.ConeGeometry(0.11, 1.25, 8);
    flameGeo.rotateX(Math.PI * 0.5);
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
      new THREE.ConeGeometry(0.18, 0.95, 8).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xff9f1c,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.backfireMesh.visible = false;
    this.bodyPivot.add(this.backfireMesh);

    const ringGeo = new THREE.RingGeometry(0.30, 0.46, 18);
    ringGeo.rotateX(-Math.PI / 2);
    this.shiftRingMesh = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.shiftRingMesh.visible = false;
    this.elevationGroup.add(this.shiftRingMesh);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 9, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.5);
    this.elevationGroup.add(this.shiftPopFlash);

    this.rebuildCar(initialTuning, initialStyle);
  }

  public rebuildCar(tuning: TuningConfig, nextStyle?: ArtStyleId): void {
    if (nextStyle) this.styleId = nextStyle;

    while (this.dynamicModelGroup.children.length > 0) {
      this.dynamicModelGroup.remove(this.dynamicModelGroup.children[0]);
    }
    while (this.wheelContainer.children.length > 0) {
      this.wheelContainer.remove(this.wheelContainer.children[0]);
    }
    if (this.activeBuilt) {
      for (const d of this.activeBuilt.disposables) {
        d.dispose();
      }
      this.activeBuilt = null;
    }

    const built = buildStyledCar(tuning, this.styleId);
    this.activeBuilt = built;

    for (const bm of built.bodyMeshes) {
      this.dynamicModelGroup.add(bm);
    }
    const wheels = [built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR];
    for (let i = 0; i < 4; i++) {
      this.wheelContainer.add(wheels[i]);
      this.wheelSpinGroups[i] = wheels[i].getObjectByName('wheelSpin') ?? null;
    }

    const spec = CAR_CATALOG[tuning.carIndex] ?? CAR_CATALOG[1];
    const neon = NEON_PRESETS[tuning.neonIndex] ?? NEON_PRESETS[0];
    const W = spec.width;
    const L = spec.length;
    const H = spec.chassisHeight;
    const wideBonus = tuning.aeroStage === 3 ? 0.14 : tuning.aeroStage === 2 ? 0.06 : 0;
    const y0 = built.rideBaseY;
    this.baseWheelY = 0.285 * spec.wheelScale;

    this.baseShadowScale.set((W + wideBonus) / 2.1, L / 4.4);
    this.shadowMesh.scale.set(this.baseShadowScale.x, this.baseShadowScale.y, 1);
    this.underglowMesh.scale.set((W + wideBonus) / 1.95, L / 4.25, 1);

    // Неонова підсвітка вмикається тільки якщо гравець сам обрав не-нульовий неон у гаражі (за замовчуванням у лісі чисто!)
    if (neon.intensity > 0.01 && tuning.neonIndex > 0) {
      this.underglowMat.color.setHex(neon.hex);
      this.underglowMat.opacity = 0.42 * neon.intensity;
      this.underglowMesh.visible = true;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    // Дві низькі фари спереду авто: зливаються вже за 0.8 м перед носом у широкий цільний промінь без «роздвоєних іклів»!
    this.headSpotLight.position.set(-W * 0.24, y0 + H * 0.58, -L * 0.5 - 0.10);
    this.headSpotTargetL.position.set(-0.35, -0.34, -L * 0.5 - 26.0);

    this.headSpotLightR.position.set(W * 0.24, y0 + H * 0.58, -L * 0.5 - 0.10);
    this.headSpotTargetR.position.set(0.35, -0.34, -L * 0.5 - 26.0);

    this.tailPointLight.position.set(0, y0 + H * 0.62, L * 0.5 + 0.45);
    this.roofSubtleLight.position.set(0, y0 + H + 0.65, -0.35);

    this.tailAnchorL.position.set(-W * 0.31, y0 + H * 0.66, L * 0.5 + 0.05);
    this.tailAnchorR.position.set(W * 0.31, y0 + H * 0.66, L * 0.5 + 0.05);

    this.nitroFlameL.position.set(-W * 0.28, y0 + 0.08, L * 0.5 + 0.65);
    this.nitroFlameR.position.set(W * 0.28, y0 + 0.08, L * 0.5 + 0.65);
    this.backfireMesh.position.set(
      spec.id === 'charger' || spec.id === 'r34' ? -W * 0.28 : W * 0.27,
      y0 + 0.08,
      L * 0.5 + 0.52
    );
    this.shiftRingMesh.position.set(0, y0 + 0.14, L * 0.5 + 0.42);
    this.brakeGlowMesh.position.set(0, 0.032, L * 0.5 + 1.65);
  }

  sync(car: VehiclePhysics, ctrl: ControlState, headlightMult: number, dt: number): void {
    // car.y тепер містить реальну 3D-висоту деформованого ґрунту мінус занурення коліс у колію!
    this.root.position.set(car.x, 0, car.z);
    this.root.rotation.y = car.yaw;

    const elevY = car.y + Math.max(-0.06, car.bodyHeave);
    this.elevationGroup.position.y = elevY + 0.012;

    const airLift = Math.max(0, car.airClearance);
    const airShrink = 1.0 / (1.0 + airLift * 0.18);
    this.shadowMesh.scale.set(this.baseShadowScale.x * airShrink, this.baseShadowScale.y * airShrink, 1);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.25, 0.86 * airShrink);
    this.brakeGlowMesh.visible = airLift < 0.6;

    this.bodyPivot.rotation.z = car.bodyRoll;
    this.bodyPivot.rotation.x = car.bodyPitch;

    if (this.activeBuilt) {
      const wheelGroups = [
        this.activeBuilt.wheelFL,
        this.activeBuilt.wheelFR,
        this.activeBuilt.wheelRL,
        this.activeBuilt.wheelRR,
      ];
      this.activeBuilt.wheelFL.rotation.y = -car.steerAngle;
      this.activeBuilt.wheelFR.rotation.y = -car.steerAngle;

      let totalMud = 0;
      let totalSnow = 0;

      for (let i = 0; i < 4; i++) {
        const wt = car.wheels[i];
        const spinG = this.wheelSpinGroups[i];
        if (spinG) {
          spinG.rotation.x -= wt.wheelAngularVel * dt;
        }
        // Жива артикуляція кожного колеса в ямах і коліях відносно кузова!
        wheelGroups[i].position.y = this.baseWheelY + wt.suspOffset;

        // Накопичення шару снігу або грязюки прямо на шинах!
        const coatMat = this.activeBuilt.wheelCoatMats[i];
        const mud = wt.mudCoat;
        const snow = wt.snowCoat;
        totalMud += mud * 0.25;
        totalSnow += snow * 0.25;

        const totalCoat = Math.min(0.94, mud + snow);
        if (totalCoat > 0.02) {
          const mudRatio = mud / Math.max(0.001, mud + snow);
          this.tmpCoatColor.copy(SNOW_COAT_COLOR).lerp(MUD_COAT_COLOR, mudRatio);
          coatMat.color.copy(this.tmpCoatColor);
          coatMat.roughness = 0.88 - mudRatio * 0.48; // мокра глина блищить у світлі фар!
          coatMat.opacity = totalCoat;
        } else {
          coatMat.opacity = 0;
        }
      }

      // Налипання бризок снігу/болота на нижні пороги й арки кузова!
      const bodySplat = Math.min(0.76, (totalMud * 0.85 + totalSnow * 0.65) * 0.85);
      if (bodySplat > 0.03) {
        const mRatio = totalMud / Math.max(0.001, totalMud + totalSnow);
        this.tmpCoatColor.copy(SNOW_COAT_COLOR).lerp(MUD_COAT_COLOR, mRatio);
        this.activeBuilt.lowerSplatterMat.color.copy(this.tmpCoatColor);
        this.activeBuilt.lowerSplatterMat.opacity = bodySplat;
      } else {
        this.activeBuilt.lowerSplatterMat.opacity = 0;
      }
    }

    this.root.updateMatrixWorld(true);
    this.tailAnchorL.getWorldPosition(this.tailWorldL);
    this.tailAnchorR.getWorldPosition(this.tailWorldR);

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    if (this.activeBuilt) {
      this.activeBuilt.tailLightMat.color.setHex(isBraking ? 0xff4242 : 0xe01624);
    }
    (this.brakeGlowMesh.material as THREE.MeshBasicMaterial).opacity = isBraking ? 0.44 : 0.20;
    this.tailPointLight.intensity = isBraking ? 26.0 : 11.5;

    const beamPower = 66 * headlightMult;
    this.headSpotLight.intensity = beamPower;
    this.headSpotLightR.intensity = beamPower;

    const dualExhaust = car.spec.id === 'charger' || car.spec.id === 'r34' || car.tuning.engineLevel >= 4;
    this.nitroFlameL.visible = car.isBoosting && dualExhaust;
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
  }
}

export function createCarContactShadowTexture(): THREE.CanvasTexture {
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 64;
  shadowCanvas.height = 128;
  const sctx = shadowCanvas.getContext('2d')!;
  const sgrad = sctx.createRadialGradient(32, 64, 8, 32, 64, 30);
  sgrad.addColorStop(0, 'rgba(4, 8, 16, 0.92)');
  sgrad.addColorStop(0.72, 'rgba(4, 8, 16, 0.50)');
  sgrad.addColorStop(1, 'rgba(4, 8, 16, 0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(shadowCanvas);
  tex.needsUpdate = true;
  return tex;
}

function createUnderglowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 60);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.96)');
  grad.addColorStop(0.58, 'rgba(255,255,255,0.52)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
