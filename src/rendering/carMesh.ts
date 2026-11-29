import * as THREE from 'three';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CAR_CATALOG, NEON_PRESETS, TuningConfig } from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';
import { createRadialGlowTexture } from './cityRenderer';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

export class HeroCarRenderer {
  public root = new THREE.Group();
  private elevationGroup = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private dynamicModelGroup = new THREE.Group();
  private wheelContainer = new THREE.Group();

  private activeBuilt: BuiltStyledCar | null = null;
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
  public headSpotLight: THREE.SpotLight;
  private headSpotTarget = new THREE.Object3D();

  public tailWorldL = new THREE.Vector3();
  public tailWorldR = new THREE.Vector3();
  private tailAnchorL = new THREE.Object3D();
  private tailAnchorR = new THREE.Object3D();
  private baseShadowScale = new THREE.Vector2(1, 1);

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
    this.shadowMesh.position.y = 0.032;
    this.root.add(this.shadowMesh);

    this.underglowMat = new THREE.MeshBasicMaterial({
      map: createUnderglowTexture(),
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 4.9), this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.036;
    this.root.add(this.underglowMesh);

    this.brakeGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5.2, 5.2),
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ff1e42'),
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.brakeGlowMesh.rotation.x = -Math.PI / 2;
    this.brakeGlowMesh.position.set(0, 0.038, 3.0);
    this.root.add(this.brakeGlowMesh);

    // Теплий бурштиновий прожектор фар винесений ПЕРЕД бампер (м'яко підсвічує гуашевий асфальт без різкої білої плями!)
    this.headSpotLight = new THREE.SpotLight(0xffcf78, 16, 28, Math.PI * 0.25, 0.78, 1.45);
    this.headSpotLight.position.set(0, 0.48, -2.45);
    this.headSpotTarget.position.set(0, 0.0, -16.5);
    this.elevationGroup.add(this.headSpotLight);
    this.elevationGroup.add(this.headSpotTarget);
    this.headSpotLight.target = this.headSpotTarget;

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
    this.wheelContainer.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

    const spec = CAR_CATALOG[tuning.carIndex] ?? CAR_CATALOG[1];
    const neon = NEON_PRESETS[tuning.neonIndex] ?? NEON_PRESETS[0];
    const W = spec.width;
    const L = spec.length;
    const H = spec.chassisHeight;
    const wideBonus = tuning.aeroStage === 3 ? 0.14 : tuning.aeroStage === 2 ? 0.06 : 0;
    const y0 = built.rideBaseY;

    this.baseShadowScale.set((W + wideBonus) / 2.1, L / 4.4);
    this.shadowMesh.scale.set(this.baseShadowScale.x, this.baseShadowScale.y, 1);
    this.underglowMesh.scale.set((W + wideBonus) / 1.95, L / 4.25, 1);

    if (neon.intensity > 0.01) {
      this.underglowMat.color.setHex(neon.hex);
      this.underglowMat.opacity = 0.56 * neon.intensity;
      this.underglowMesh.visible = true;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    // Позиціонуємо джерело світла фар точно перед бампером конкретного кузова!
    this.headSpotLight.position.set(0, y0 + H * 0.65, -L * 0.5 - 0.16);
    this.headSpotTarget.position.set(0, 0.0, -L * 0.5 - 18.0);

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
    this.brakeGlowMesh.position.set(0, 0.038, L * 0.5 + 1.45);
  }

  sync(car: VehiclePhysics, ctrl: ControlState, headlightMult: number, dt: number): void {
    this.root.position.set(car.x, 0, car.z);
    this.root.rotation.y = car.yaw;

    const elevY = Math.max(0, car.y) + Math.max(-0.04, car.bodyHeave);
    this.elevationGroup.position.y = elevY + 0.015;

    const airShrink = 1.0 / (1.0 + Math.max(0, car.y) * 0.18);
    this.shadowMesh.scale.set(this.baseShadowScale.x * airShrink, this.baseShadowScale.y * airShrink, 1);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.28, 0.88 * airShrink);
    this.brakeGlowMesh.visible = car.y < 0.6;
    if (this.underglowMat.opacity > 0.01) {
      this.underglowMesh.visible = car.y < 0.55;
    }

    this.bodyPivot.rotation.z = car.bodyRoll;
    this.bodyPivot.rotation.x = car.bodyPitch;

    if (this.activeBuilt) {
      this.activeBuilt.wheelFL.rotation.y = -car.steerAngle;
      this.activeBuilt.wheelFR.rotation.y = -car.steerAngle;
    }

    this.root.updateMatrixWorld(true);
    this.tailAnchorL.getWorldPosition(this.tailWorldL);
    this.tailAnchorR.getWorldPosition(this.tailWorldR);

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    if (this.activeBuilt) {
      this.activeBuilt.tailLightMat.color.setHex(isBraking ? 0xff3b5c : 0xd91e41);
    }
    (this.brakeGlowMesh.material as THREE.MeshBasicMaterial).opacity = isBraking ? 0.46 : 0.16;

    this.headSpotLight.intensity = 46 * headlightMult;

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
  sgrad.addColorStop(0, 'rgba(12, 18, 34, 0.90)');
  sgrad.addColorStop(0.72, 'rgba(12, 18, 34, 0.48)');
  sgrad.addColorStop(1, 'rgba(12, 18, 34, 0)');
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

export function createSoftVolumetricHeadlightTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}
