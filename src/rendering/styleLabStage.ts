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
 * Жива кінематографічна сцена нічної тусовки (Street Meet) на S-вигині біля Майстерні й Раменної:
 * Замість штучної шеренги під лінійку розставляє 5 легенд «Форсажу» у живу композицію —
 * Charger Торетто виїжджає з двору боксу, AE86 і Supra стоять під кутом біля вогнів раменної,
 * а Silvia S15 та Skyline R34 заходять у парний дрифт по апексу S-вигину!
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

    // Органічна композиція Street Meet + Tandem Drift на S-вигині!
    const poses: { x: number; z: number; yaw: number; steer: number }[] = [
      { x: -8.6, z: 10.2, yaw: Math.PI - 0.42, steer: 0.28 },  // Trueno AE86 — на вході у вигин
      { x: -1.8, z: 5.2, yaw: Math.PI - 0.76, steer: -0.32 },  // Silvia S15 Spec-R — у контр-рулінні дрифту!
      { x: -7.4, z: 4.2, yaw: Math.PI - 0.92, steer: 0.22 },   // 1970 Charger R/T — чисто перед боксом майстерні (без налізання на колону!)
      { x: 3.6, z: 0.2, yaw: Math.PI - 0.58, steer: 0.20 },    // Supra Mk4 RZ — на зовнішній дузі вигину
      { x: 5.8, z: -6.4, yaw: Math.PI - 0.72, steer: -0.30 },  // Skyline GT-R R34 — веде пару на апексі!
    ];

    for (let i = 0; i < CAR_CATALOG.length; i++) {
      const spec = CAR_CATALOG[i];
      const pose = poses[i];
      const tuning = createDefaultTuning(i);
      tuning.engineLevel = 4;
      tuning.aeroStage = i === 1 || i === 4 ? 3 : 2;

      const built = buildStyledCar(tuning, styleId);
      this.builtCars.push(built);

      const carWrap = new THREE.Group();
      for (const bm of built.bodyMeshes) carWrap.add(bm);
      built.wheelFL.rotation.y = pose.steer;
      built.wheelFR.rotation.y = pose.steer;
      carWrap.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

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
      carWrap.position.set(pose.x, 0.018, pose.z);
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
