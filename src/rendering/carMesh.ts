import * as THREE from 'three';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { createRadialGlowTexture } from './cityRenderer';

/**
 * Харизматичний воксельний/блочний спорт-купе у точній пропорції @fuzzwaa (~2.1 x 3.2 м):
 * - Матово-сатинові воксельні грані (щоб VoxelPixelPass малював чисте 1px обведення по силуету!)
 * - Темний проріз повітрозабірника на капоті та контрастна смуга лобового скла
 * - Виразні кутові воксельні колеса, які чітко повертаються вліво/вправо
 * - М'яке холодно-біле світло фар попереду та фірмове рожево-малинове світіння стопів на мокрому асфальті!
 */
export class HeroCarRenderer {
  public root = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private wheelFL = new THREE.Group();
  private wheelFR = new THREE.Group();
  private tailLightMat: THREE.MeshBasicMaterial;
  private brakeGlowMesh: THREE.Mesh;
  private nitroFlameL: THREE.Mesh;
  private nitroFlameR: THREE.Mesh;
  private shiftPopFlash: THREE.PointLight;
  public headSpotLight: THREE.SpotLight;
  private headSpotTarget = new THREE.Object3D();
  private beamDecalMat: THREE.MeshBasicMaterial;

  constructor() {
    this.root.add(this.bodyPivot);

    // Чітка контактна тінь під воксельним авто (depthWrite: false)
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sctx = shadowCanvas.getContext('2d')!;
    sctx.fillStyle = 'rgba(8, 11, 20, 0.72)';
    sctx.fillRect(10, 6, 44, 52);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.magFilter = THREE.NearestFilter;
    shadowTex.minFilter = THREE.NearestFilter;
    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.45, 3.55),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      })
    );
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = 0.025;
    this.root.add(shadowMesh);

    const bodyGoldMat = new THREE.MeshStandardMaterial({
      color: 0xe8b948,
      emissive: 0x382705,
      roughness: 0.62,
      metalness: 0.05,
    });

    const roofGoldMat = new THREE.MeshStandardMaterial({
      color: 0xf4c95d,
      emissive: 0x3d2b06,
      roughness: 0.58,
      metalness: 0.04,
    });

    const darkSlotMat = new THREE.MeshStandardMaterial({
      color: 0x151926,
      roughness: 0.75,
      metalness: 0.1,
    });

    // Основний воксельний корпус (пропорція ~2.12 x 3.22 м як на референсі @fuzzwaa!)
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.68, 3.18), bodyGoldMat);
    chassis.position.set(0, 0.52, 0);
    chassis.castShadow = true;
    this.bodyPivot.add(chassis);

    // Нижній темний бампер по периметру
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.18, 3.26), darkSlotMat);
    bumper.position.set(0, 0.22, 0);
    this.bodyPivot.add(bumper);

    // Фірмовий темний повітрозабірник на капоті як у жовтого авто @fuzzwaa!
    const hoodSlot = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.10, 0.34), darkSlotMat);
    hoodSlot.position.set(0, 0.85, -0.96);
    this.bodyPivot.add(hoodSlot);

    // Воксельна кабіна з темним склінням спереду/ззаду і світлим жовтим дахом зверху
    const cabinBlock = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.52, 1.66), darkSlotMat);
    cabinBlock.position.set(0, 1.08, 0.16);
    cabinBlock.castShadow = true;
    this.bodyPivot.add(cabinBlock);

    const roofTop = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.14, 1.24), roofGoldMat);
    roofTop.position.set(0, 1.36, 0.20);
    this.bodyPivot.add(roofTop);

    // 4 воксельні прямокутні колеса, які трохи виступають з арок і наочно крутяться кермом!
    const wheelBoxGeo = new THREE.BoxGeometry(0.32, 0.52, 0.74);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111520, roughness: 0.85 });

    const makeVoxelWheel = () => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(wheelBoxGeo, wheelMat);
      m.castShadow = true;
      g.add(m);
      return g;
    };

    this.wheelFL = makeVoxelWheel();
    this.wheelFL.position.set(-1.02, 0.30, -0.98);
    this.root.add(this.wheelFL);

    this.wheelFR = makeVoxelWheel();
    this.wheelFR.position.set(1.02, 0.30, -0.98);
    this.root.add(this.wheelFR);

    const wheelRL = makeVoxelWheel();
    wheelRL.position.set(-1.02, 0.30, 1.00);
    this.root.add(wheelRL);

    const wheelRR = makeVoxelWheel();
    wheelRR.position.set(1.02, 0.30, 1.00);
    this.root.add(wheelRR);

    // Воксельні фари та рожево-червоні задні ліхтарі
    const headMat = new THREE.MeshBasicMaterial({ color: 0xf0f7ff });
    const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.10), headMat);
    hlL.position.set(-0.64, 0.56, -1.60);
    this.bodyPivot.add(hlL);

    const hlR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.10), headMat);
    hlR.position.set(0.64, 0.56, -1.60);
    this.bodyPivot.add(hlR);

    this.tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff3b6b });
    const tlL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.18, 0.10), this.tailLightMat);
    tlL.position.set(-0.62, 0.58, 1.60);
    this.bodyPivot.add(tlL);

    const tlR = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.18, 0.10), this.tailLightMat);
    tlR.position.set(0.62, 0.58, 1.60);
    this.bodyPivot.add(tlR);

    // Широке м'яке рожево-малинове світло стопів позаду авто (як на скріншоті @fuzzwaa!)
    this.brakeGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(8.5, 8.5),
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ff3d77'),
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.brakeGlowMesh.rotation.x = -Math.PI / 2;
    this.brakeGlowMesh.position.set(0, 0.032, 3.2);
    this.root.add(this.brakeGlowMesh);

    // М'який гаусовий конус передніх фар (depthWrite: false — без контурів!)
    const beamTex = createSoftVolumetricHeadlightTexture();
    this.beamDecalMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beamPlane = new THREE.Mesh(new THREE.PlaneGeometry(14.5, 20.0), this.beamDecalMat);
    beamPlane.rotation.x = -Math.PI / 2;
    beamPlane.position.set(0, 0.035, -11.0);
    this.root.add(beamPlane);

    this.headSpotLight = new THREE.SpotLight(0xd8ebff, 68, 40, Math.PI * 0.28, 0.65, 1.35);
    this.headSpotLight.position.set(0, 1.2, -1.5);
    this.headSpotTarget.position.set(0, 0.0, -16.0);
    this.root.add(this.headSpotLight);
    this.root.add(this.headSpotTarget);
    this.headSpotLight.target = this.headSpotTarget;

    const flameGeo = new THREE.BoxGeometry(0.24, 0.24, 1.15);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.nitroFlameL = new THREE.Mesh(flameGeo, flameMat);
    this.nitroFlameL.position.set(-0.52, 0.32, 2.25);
    this.nitroFlameL.visible = false;
    this.bodyPivot.add(this.nitroFlameL);

    this.nitroFlameR = new THREE.Mesh(flameGeo, flameMat);
    this.nitroFlameR.position.set(0.52, 0.32, 2.25);
    this.nitroFlameR.visible = false;
    this.bodyPivot.add(this.nitroFlameR);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 7, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.1);
    this.root.add(this.shiftPopFlash);
  }

  sync(car: VehiclePhysics, ctrl: ControlState, headlightMult: number, dt: number): void {
    this.root.position.set(car.x, Math.max(0, car.bodyHeave), car.z);
    this.root.rotation.y = car.yaw;

    this.bodyPivot.rotation.z = car.bodyRoll;
    this.bodyPivot.rotation.x = car.bodyPitch;

    this.wheelFL.rotation.y = -car.steerAngle;
    this.wheelFR.rotation.y = -car.steerAngle;

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    this.tailLightMat.color.setHex(isBraking ? 0xff4d82 : 0xe02e5e);
    (this.brakeGlowMesh.material as THREE.MeshBasicMaterial).opacity = isBraking ? 0.56 : 0.30;

    this.headSpotLight.intensity = 68 * headlightMult;
    this.beamDecalMat.opacity = Math.min(0.72, 0.44 * headlightMult);

    this.nitroFlameL.visible = car.isBoosting;
    this.nitroFlameR.visible = car.isBoosting;
    if (car.isBoosting) {
      const flicker = 0.75 + Math.random() * 0.6;
      this.nitroFlameL.scale.set(1, 1, flicker);
      this.nitroFlameR.scale.set(1, 1, flicker * 0.92);
    }

    if (car.justShifted && car.speedKmh > 45) {
      this.shiftPopFlash.intensity = 18;
    } else {
      this.shiftPopFlash.intensity = Math.max(0, this.shiftPopFlash.intensity - dt * 110);
    }
  }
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
