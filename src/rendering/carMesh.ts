import * as THREE from 'three';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CAR_CATALOG, NEON_PRESETS, TuningConfig } from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';
import { createRadialGlowTexture } from './cityRenderer';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

export class HeroCarRenderer {
  public root = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private dynamicModelGroup = new THREE.Group();
  private wheelContainer = new THREE.Group();

  private activeBuilt: BuiltStyledCar | null = null;
  private styleId: ArtStyleId = 'gritty_35mm';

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
  private beamDecalMat: THREE.MeshBasicMaterial;
  private beamPlane: THREE.Mesh;

  public tailWorldL = new THREE.Vector3();
  public tailWorldR = new THREE.Vector3();
  private tailAnchorL = new THREE.Object3D();
  private tailAnchorR = new THREE.Object3D();

  constructor(initialTuning: TuningConfig, initialStyle: ArtStyleId = 'gritty_35mm') {
    this.styleId = initialStyle;
    this.root.add(this.bodyPivot);
    this.bodyPivot.add(this.dynamicModelGroup);
    this.bodyPivot.add(this.tailAnchorL, this.tailAnchorR);
    this.root.add(this.wheelContainer);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 3.9),
      new THREE.MeshBasicMaterial({
        map: createCarContactShadowTexture(),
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

    this.brakeGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 7.2),
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ff3366'),
        transparent: true,
        opacity: 0.24,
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
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beamPlane = new THREE.Mesh(new THREE.PlaneGeometry(14.5, 21.0), this.beamDecalMat);
    this.beamPlane.rotation.x = -Math.PI / 2;
    this.beamPlane.position.set(0, 0.036, -11.4);
    this.root.add(this.beamPlane);

    this.headSpotLight = new THREE.SpotLight(0xffe7c2, 62, 42, Math.PI * 0.28, 0.68, 1.35);
    this.headSpotLight.position.set(0, 1.15, -1.5);
    this.headSpotTarget.position.set(0, 0.0, -16.5);
    this.root.add(this.headSpotLight);
    this.root.add(this.headSpotTarget);
    this.headSpotLight.target = this.headSpotTarget;

    const flameGeo = new THREE.BoxGeometry(0.18, 0.18, 1.25);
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
      new THREE.BoxGeometry(0.42, 0.28, 0.90),
      new THREE.MeshBasicMaterial({
        color: 0xffaa33,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.backfireMesh.visible = false;
    this.bodyPivot.add(this.backfireMesh);

    const ringGeo = new THREE.RingGeometry(0.32, 0.48, 16);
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
    this.shiftRingMesh.visible = false;
    this.root.add(this.shiftRingMesh);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 8, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.2);
    this.root.add(this.shiftPopFlash);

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

    const spec = CAR_CATALOG[tuning.carIndex];
    const neon = NEON_PRESETS[tuning.neonIndex];
    const W = spec.width;
    const L = spec.length;
    const H = spec.chassisHeight;
    const wideBonus = tuning.aeroStage === 3 ? 0.20 : tuning.aeroStage === 2 ? 0.08 : 0;
    const y0 = built.rideBaseY;

    this.shadowMesh.scale.set((W + wideBonus) / 2.05, L / 3.25, 1);
    this.underglowMesh.scale.set((W + wideBonus) / 2.0, L / 3.2, 1);

    if (neon.intensity > 0.01) {
      this.underglowMat.color.setHex(neon.hex);
      const styleNeonScale = this.styleId === 'se7en_grunge' ? 0.0 : 0.56;
      this.underglowMat.opacity = styleNeonScale * neon.intensity;
      this.underglowMesh.visible = styleNeonScale > 0;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    this.headSpotLight.color.setHex(this.styleId === 'se7en_grunge' ? 0xffdfa8 : 0xdceeff);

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

    if (this.activeBuilt) {
      this.activeBuilt.wheelFL.rotation.y = -car.steerAngle;
      this.activeBuilt.wheelFR.rotation.y = -car.steerAngle;
    }

    this.root.updateMatrixWorld(true);
    this.tailAnchorL.getWorldPosition(this.tailWorldL);
    this.tailAnchorR.getWorldPosition(this.tailWorldR);

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    if (this.activeBuilt) {
      this.activeBuilt.tailLightMat.color.setHex(isBraking ? 0xff4d82 : 0xe02858);
    }
    (this.brakeGlowMesh.material as THREE.MeshBasicMaterial).opacity = isBraking ? 0.52 : 0.22;

    this.headSpotLight.intensity = 62 * headlightMult;
    this.beamDecalMat.opacity = Math.min(0.68, 0.40 * headlightMult);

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
  }
}

export function createCarContactShadowTexture(): THREE.CanvasTexture {
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 64;
  shadowCanvas.height = 128;
  const sctx = shadowCanvas.getContext('2d')!;
  const sgrad = sctx.createRadialGradient(32, 64, 8, 32, 64, 30);
  sgrad.addColorStop(0, 'rgba(4, 6, 12, 0.92)');
  sgrad.addColorStop(0.72, 'rgba(4, 6, 12, 0.50)');
  sgrad.addColorStop(1, 'rgba(4, 6, 12, 0)');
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
      data[idx + 0] = 225;
      data[idx + 1] = 232;
      data[idx + 2] = 250;
      data[idx + 3] = Math.round(intensity * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
