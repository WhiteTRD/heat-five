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
 * Жива вітрина всіх 5 авто прямо на нашому мальованому S-вигині біля Майстерні, Раменної та Гольф-клубу!
 * Не дублює окремий штучний подіум — натомість виставляє всі 5 машин у красиву діагональну колону
 * просто посеред справжнього живого світу стилю №1.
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

    // Розставляємо 5 легендарних авто вздовж живого S-вигину біля Майстерні й Гольф-поля!
    const poses: { x: number; z: number; yaw: number; steer: number }[] = [
      { x: -8.6, z: 9.8, yaw: Math.PI - 0.56, steer: 0.22 },   // Hachi-Roku 86
      { x: -4.2, z: 5.2, yaw: Math.PI - 0.62, steer: 0.25 },   // Tokyo Silvia S15
      { x: 0.6, z: 1.0, yaw: Math.PI - 0.66, steer: 0.20 },    // Dom's Charger 70
      { x: 5.4, z: -3.2, yaw: Math.PI - 0.62, steer: -0.18 },  // Baja Raid 4x4
      { x: 9.8, z: -7.8, yaw: Math.PI - 0.52, steer: -0.22 },  // Skyline GT-34
    ];

    for (let i = 0; i < CAR_CATALOG.length; i++) {
      const spec = CAR_CATALOG[i];
      const pose = poses[i];
      const tuning = createDefaultTuning(i);
      tuning.engineLevel = i === 1 || i === 4 ? 4 : 3;
      tuning.aeroStage = i === 1 || i === 4 ? 3 : i === 0 || i === 2 ? 2 : 1;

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
        opacity: 0.82,
        depthWrite: false,
      });
      this.disposables.push(shGeo, shMat);
      const sh = new THREE.Mesh(shGeo, shMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.025;
      carWrap.add(sh);

      const baseYaw = pose.yaw;
      carWrap.position.set(pose.x, 0.038, pose.z);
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

  public animate(_elapsed: number): void {
    // Живий світ вже рендериться CityDistrictRenderer!
  }
}
