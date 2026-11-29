import * as THREE from 'three';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CAR_CATALOG, NEON_PRESETS, PAINT_SWATCHES, SUSPENSION_INFO, TuningConfig } from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';
import {
  DioramaAssetBundle,
  instantiateDioramaVehicle,
  InstantiatedDioramaCar,
} from './dioramaLoader';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

const SNOW_COAT_COLOR = new THREE.Color(0xb8d6c6);
const MUD_COAT_COLOR = new THREE.Color(0x3a2e22);

export class HeroCarRenderer {
  public root = new THREE.Group();
  private elevationGroup = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private dynamicModelGroup = new THREE.Group();
  private wheelContainer = new THREE.Group();

  private dioramaBundle: DioramaAssetBundle | null = null;
  private currentTuning: TuningConfig;
  private activeDioramaCar: InstantiatedDioramaCar | null = null;

  private activeBuilt: BuiltStyledCar | null = null;
  private wheelSpinGroups: (THREE.Object3D | null)[] = [null, null, null, null];
  private baseWheelY = 0.285;
  private styleId: ArtStyleId = 'painterly_gouache';

  private shadowMesh: THREE.Mesh;
  private underglowMesh: THREE.Mesh;
  private underglowMat: THREE.MeshBasicMaterial;
  private nitroFlameL: THREE.Mesh;
  private nitroFlameR: THREE.Mesh;
  private backfireMesh: THREE.Mesh;
  private shiftPopFlash: THREE.PointLight;

  // Стримане тепле бурштинове світло фар на мокрому асфальті попереду бампера (як теплі іскри в калюжах на референсному фото!)
  private frontWarmBounce: THREE.PointLight;
  private rearBrakeBounce: THREE.PointLight;

  public tailWorldL = new THREE.Vector3();
  public tailWorldR = new THREE.Vector3();
  private tailAnchorL = new THREE.Object3D();
  private tailAnchorR = new THREE.Object3D();
  private baseShadowScale = new THREE.Vector2(1, 1);
  private tmpCoatColor = new THREE.Color();
  private basePaintColor = new THREE.Color(0xfaf3bf);

  constructor(initialTuning: TuningConfig, initialStyle: ArtStyleId = 'painterly_gouache') {
    this.currentTuning = { ...initialTuning };
    this.styleId = initialStyle;

    this.root.add(this.elevationGroup);
    this.elevationGroup.add(this.bodyPivot);
    this.bodyPivot.add(this.dynamicModelGroup);
    this.bodyPivot.add(this.tailAnchorL, this.tailAnchorR);
    this.elevationGroup.add(this.wheelContainer);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.36, 5.25),
      new THREE.MeshBasicMaterial({
        map: createCarContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = 0.048;
    this.shadowMesh.renderOrder = 2;
    this.shadowMesh.layers.set(1);
    this.elevationGroup.add(this.shadowMesh);

    this.underglowMat = new THREE.MeshBasicMaterial({
      map: createUnderglowTexture(),
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 4.7), this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.030;
    this.underglowMesh.layers.set(1);
    this.elevationGroup.add(this.underglowMesh);

    this.frontWarmBounce = new THREE.PointLight(0xffb454, 1.4, 4.8, 1.8);
    this.frontWarmBounce.position.set(0, 0.55, -2.65);
    this.elevationGroup.add(this.frontWarmBounce);

    this.rearBrakeBounce = new THREE.PointLight(0xe03a26, 0.6, 3.6, 1.8);
    this.rearBrakeBounce.position.set(0, 0.58, 2.55);
    this.elevationGroup.add(this.rearBrakeBounce);

    const flameGeo = new THREE.ConeGeometry(0.08, 0.92, 8);
    flameGeo.rotateX(Math.PI * 0.5);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.82,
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
      new THREE.ConeGeometry(0.12, 0.72, 8).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xffa94d,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.backfireMesh.visible = false;
    this.bodyPivot.add(this.backfireMesh);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 5.5, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.5);
    this.elevationGroup.add(this.shiftPopFlash);

    this.rebuildCar(initialTuning, initialStyle);
  }

  public attachDioramaBundle(bundle: DioramaAssetBundle): void {
    this.dioramaBundle = bundle;
    this.rebuildCar(this.currentTuning, this.styleId);
  }

  public rebuildCar(tuning: TuningConfig, nextStyle?: ArtStyleId): void {
    this.currentTuning = { ...tuning };
    if (nextStyle) this.styleId = nextStyle;

    while (this.dynamicModelGroup.children.length > 0) {
      this.dynamicModelGroup.remove(this.dynamicModelGroup.children[0]);
    }
    while (this.wheelContainer.children.length > 0) {
      this.wheelContainer.remove(this.wheelContainer.children[0]);
    }
    this.activeDioramaCar = null;
    if (this.activeBuilt) {
      for (const d of this.activeBuilt.disposables) {
        d.dispose();
      }
      this.activeBuilt = null;
    }

    const spec = CAR_CATALOG[tuning.carIndex] ?? CAR_CATALOG[4];
    const paint = PAINT_SWATCHES[tuning.paintIndex] ?? PAINT_SWATCHES[0];
    const susp = SUSPENSION_INFO[tuning.suspension];
    const neon = NEON_PRESETS[tuning.neonIndex] ?? NEON_PRESETS[0];

    let W = spec.width;
    let L = spec.length;
    this.basePaintColor.setHex(paint.bodyHex);

    if (this.dioramaBundle) {
      // Слот Charger використовує важкий фургон FERTALE Step-Van для фану, а всі седани/купе (зокрема дефолтний слот 4) — 1:1 кремовий седан '94 з люком!
      const useStepVan = spec.id === 'charger';
      const template = useStepVan ? this.dioramaBundle.stepVanScene : this.dioramaBundle.sedanScene;
      const inst = instantiateDioramaVehicle(template, paint.bodyHex, susp.rideDelta, true);
      this.activeDioramaCar = inst;
      this.dynamicModelGroup.add(inst.root);

      W = useStepVan ? 2.08 : 1.84;
      L = useStepVan ? 5.32 : 4.76;
    } else {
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
    }

    this.baseWheelY = 0.285 * spec.wheelScale;
    this.baseShadowScale.set(W / 1.88, L / 4.76);
    this.shadowMesh.scale.set(this.baseShadowScale.x, this.baseShadowScale.y, 1);
    this.underglowMesh.scale.set(W / 1.95, L / 4.25, 1);

    if (neon.intensity > 0.01 && tuning.neonIndex > 0) {
      this.underglowMat.color.setHex(neon.hex);
      this.underglowMat.opacity = 0.34 * neon.intensity;
      this.underglowMesh.visible = true;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    this.frontWarmBounce.position.set(0, 0.56, -L * 0.56);
    this.rearBrakeBounce.position.set(0, 0.60, L * 0.54);

    this.tailAnchorL.position.set(-W * 0.31, 0.32, L * 0.5 + 0.05);
    this.tailAnchorR.position.set(W * 0.31, 0.32, L * 0.5 + 0.05);

    this.nitroFlameL.position.set(-W * 0.28, 0.28, L * 0.5 + 0.55);
    this.nitroFlameR.position.set(W * 0.28, 0.28, L * 0.5 + 0.55);
    this.backfireMesh.position.set(-W * 0.28, 0.28, L * 0.5 + 0.48);
  }

  sync(car: VehiclePhysics, ctrl: ControlState, headlightMult: number, dt: number): void {
    this.root.position.set(car.x, 0, car.z);
    this.root.rotation.y = car.yaw;

    const elevY = car.y + Math.max(-0.06, car.bodyHeave);
    this.elevationGroup.position.y = elevY + 0.008;

    const airLift = Math.max(0, car.airClearance);
    const airShrink = 1.0 / (1.0 + airLift * 0.18);
    this.shadowMesh.scale.set(this.baseShadowScale.x * airShrink, this.baseShadowScale.y * airShrink, 1);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.28, 0.94 * airShrink);

    this.bodyPivot.rotation.z = car.bodyRoll;
    this.bodyPivot.rotation.x = car.bodyPitch;

    if (this.activeDioramaCar) {
      let totalMud = 0;
      let totalSnow = 0;

      for (let i = 0; i < 4; i++) {
        const wt = car.wheels[i];
        const pivot = this.activeDioramaCar.wheelPivots[i];
        const spin = this.activeDioramaCar.wheelSpinners[i];
        const baseY = this.activeDioramaCar.wheelBaseY[i];
        if (pivot) {
          if (i < 2) pivot.rotation.y = -car.steerAngle;
          pivot.position.y = baseY + wt.suspOffset;
        }
        if (spin) {
          spin.rotation.x += wt.wheelAngularVel * dt;
        }
        totalMud += wt.mudCoat * 0.25;
        totalSnow += wt.snowCoat * 0.25;
      }

      // Делікатне припорошення фарби кузова снігом або болотом після глибоких кучугур!
      const coat = Math.min(0.26, (totalMud * 0.75 + totalSnow * 0.40) * 0.42);
      if (this.activeDioramaCar.paintHolders.length > 0) {
        const mudRatio = totalMud / Math.max(0.001, totalMud + totalSnow);
        this.tmpCoatColor.copy(SNOW_COAT_COLOR).lerp(MUD_COAT_COLOR, mudRatio);
        for (const ph of this.activeDioramaCar.paintHolders) {
          ph.uPaintColor.value.copy(this.basePaintColor).lerp(this.tmpCoatColor, coat);
          if (ph.mirrorMat) ph.mirrorMat.color.copy(ph.uPaintColor.value);
        }
      }
    } else if (this.activeBuilt) {
      const wheelGroups = [
        this.activeBuilt.wheelFL,
        this.activeBuilt.wheelFR,
        this.activeBuilt.wheelRL,
        this.activeBuilt.wheelRR,
      ];
      this.activeBuilt.wheelFL.rotation.y = -car.steerAngle;
      this.activeBuilt.wheelFR.rotation.y = -car.steerAngle;

      for (let i = 0; i < 4; i++) {
        const wt = car.wheels[i];
        const spinG = this.wheelSpinGroups[i];
        if (spinG) spinG.rotation.x -= wt.wheelAngularVel * dt;
        wheelGroups[i].position.y = this.baseWheelY + wt.suspOffset;
      }
    }

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    this.frontWarmBounce.intensity = 1.45 * headlightMult;
    this.rearBrakeBounce.intensity = isBraking ? 2.2 : 0.55;

    if (this.activeDioramaCar) {
      for (const tm of this.activeDioramaCar.tailLightMats) {
        tm.emissiveIntensity = isBraking ? 4.2 : 1.6;
      }
    }

    this.root.updateMatrixWorld(true);
    this.tailAnchorL.getWorldPosition(this.tailWorldL);
    this.tailAnchorR.getWorldPosition(this.tailWorldR);

    const dualExhaust = car.spec.id === 'charger' || car.spec.id === 'r34' || car.tuning.engineLevel >= 4;
    this.nitroFlameL.visible = car.isBoosting && dualExhaust;
    this.nitroFlameR.visible = car.isBoosting;
    if (car.isBoosting) {
      const flicker = 0.78 + Math.random() * 0.62;
      this.nitroFlameL.scale.set(1, 1, flicker);
      this.nitroFlameR.scale.set(1, 1, flicker * 0.94);
    }

    if ((car.justShifted && car.speedKmh > 35) || car.backfireTimer > 0) {
      this.shiftPopFlash.intensity = 8;
      this.backfireMesh.visible = true;
      this.backfireMesh.scale.setScalar(0.8 + Math.random() * 0.5);
    } else {
      this.shiftPopFlash.intensity = Math.max(0, this.shiftPopFlash.intensity - dt * 90);
      this.backfireMesh.visible = false;
    }
  }
}

export function createCarContactShadowTexture(): THREE.CanvasTexture {
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 128;
  shadowCanvas.height = 256;
  const sctx = shadowCanvas.getContext('2d')!;
  sctx.clearRect(0, 0, 128, 256);

  // Глибока м'яка капсульна тінь під днищем і колесами авто (#071114 -> прозорість, 1:1 як у The Last Feather!)
  sctx.save();
  sctx.translate(64, 128);
  sctx.scale(1.0, 2.05);
  const sgrad = sctx.createRadialGradient(0, 0, 14, 0, 0, 58);
  sgrad.addColorStop(0.0, 'rgba(6, 15, 18, 0.96)');
  sgrad.addColorStop(0.55, 'rgba(9, 21, 25, 0.82)');
  sgrad.addColorStop(0.80, 'rgba(14, 30, 34, 0.36)');
  sgrad.addColorStop(1.0, 'rgba(14, 30, 34, 0.0)');
  sctx.fillStyle = sgrad;
  sctx.beginPath();
  sctx.arc(0, 0, 58, 0, Math.PI * 2);
  sctx.fill();
  sctx.restore();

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
