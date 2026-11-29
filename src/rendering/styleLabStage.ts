import * as THREE from 'three';
import { CAR_CATALOG, createDefaultTuning } from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';
import { createCarContactShadowTexture } from './carMesh';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

export interface LineupCarSlot {
  carIndex: number;
  name: string;
  vibeTag: string;
  worldPos: THREE.Vector3;
}

/**
 * Нічна лісова колона 5 культових машин «Форсажу» ([V] CONVOY) прямо на засніженому лісовому шляху:
 * Кожна машина підсвічує засніжену колію спереду власним променем фар і червоним відблиском стопів позаду!
 */
export class StyleLabStage {
  public group = new THREE.Group();
  public slots: LineupCarSlot[] = [];

  private builtCars: BuiltStyledCar[] = [];
  private carPivots: { group: THREE.Group; baseYaw: number }[] = [];
  private disposables: { dispose: () => void }[] = [];
  private rearViewActive = false;

  constructor(initialStyle: ArtStyleId = 'painterly_gouache') {
    this.rebuild(initialStyle);
  }

  public rebuild(styleId: ArtStyleId = 'painterly_gouache'): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const bc of this.builtCars) {
      for (const d of bc.disposables) d.dispose();
    }
    for (const d of this.disposables) d.dispose();
    this.builtCars = [];
    this.carPivots = [];
    this.disposables = [];
    this.slots = [];

    const shadowTex = createCarContactShadowTexture();
    this.disposables.push(shadowTex);

    const poses: { x: number; z: number; yaw: number; steer: number; snowCoat: number }[] = [
      { x: 5.2, z: 26.5, yaw: 0.30, steer: 0.18, snowCoat: 0.45 },   // Trueno AE86
      { x: 2.0, z: 20.8, yaw: 0.34, steer: -0.22, snowCoat: 0.38 },  // Silvia S15 Spec-R
      { x: 0.4, z: 14.8, yaw: 0.24, steer: 0.15, snowCoat: 0.52 },   // 1970 Charger R/T
      { x: -1.6, z: 8.8, yaw: 0.08, steer: -0.18, snowCoat: 0.42 },  // Supra Mk4 RZ
      { x: -0.8, z: 2.6, yaw: -0.16, steer: 0.24, snowCoat: 0.62 },  // Skyline GT-R R34 AWD
    ];

    for (let i = 0; i < CAR_CATALOG.length; i++) {
      const spec = CAR_CATALOG[i];
      const pose = poses[i];
      const tuning = createDefaultTuning(i);
      tuning.engineLevel = 4;
      tuning.aeroStage = 2;
      if (i === 4 || i === 2) tuning.suspension = 'rally';

      const built = buildStyledCar(tuning, styleId);
      this.builtCars.push(built);

      for (const cm of built.wheelCoatMats) {
        cm.color.setHex(0xdce8f8);
        cm.opacity = pose.snowCoat;
      }
      built.lowerSplatterMat.color.setHex(0xdce8f8);
      built.lowerSplatterMat.opacity = pose.snowCoat * 0.55;

      const carWrap = new THREE.Group();
      for (const bm of built.bodyMeshes) carWrap.add(bm);
      built.wheelFL.rotation.y = pose.steer;
      built.wheelFR.rotation.y = pose.steer;
      carWrap.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

      // Компактне світло фар і стопів на снігу для кожної машини в колоні!
      const headLight = new THREE.SpotLight(0xffe4b5, 28, 22, 0.45, 0.65, 1.4);
      headLight.position.set(0, 0.52, -spec.length * 0.5 - 0.1);
      const headTarget = new THREE.Object3D();
      headTarget.position.set(0, -0.3, -spec.length * 0.5 - 12);
      carWrap.add(headLight, headTarget);
      headLight.target = headTarget;

      const tailLight = new THREE.PointLight(0xff1a1a, 5.5, 6.5, 1.5);
      tailLight.position.set(0, 0.5, spec.length * 0.5 + 0.35);
      carWrap.add(tailLight);

      const shGeo = new THREE.PlaneGeometry(spec.width * 1.15, spec.length * 1.06);
      const shMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      this.disposables.push(shGeo, shMat);
      const sh = new THREE.Mesh(shGeo, shMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.025;
      carWrap.add(sh);

      const baseYaw = pose.yaw;
      carWrap.position.set(pose.x, 0.015, pose.z);
      carWrap.rotation.y = this.rearViewActive ? baseYaw + Math.PI : baseYaw;
      this.group.add(carWrap);
      this.carPivots.push({ group: carWrap, baseYaw });

      this.slots.push({
        carIndex: i,
        name: spec.name,
        vibeTag: spec.vibeTag,
        worldPos: new THREE.Vector3(pose.x, 1.55, pose.z),
      });
    }
  }

  public toggleCarFrontRearPose(): boolean {
    this.rearViewActive = !this.rearViewActive;
    for (const cp of this.carPivots) {
      cp.group.rotation.y = this.rearViewActive ? cp.baseYaw + Math.PI : cp.baseYaw;
    }
    return this.rearViewActive;
  }

  public animate(_elapsed: number): void {}
}
