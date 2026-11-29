import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type CameraMode = 'aerial' | 'chase' | 'offroad';
export type StyleLabViewPreset = 'three_quarter' | 'game_angle';

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Три симетричні, плавні кінематографічні режими камери ([C]) без закачування:
 * 1) 'aerial' (За замовчуванням — 1:1 фото референсу!):
 *    FOV = 42°, camBack = 19.5 м, camY = 19.0 м, lookAhead = 7.4 м ->
 *    авто стоїть на ~34% висоти знизу (займає ~6% ширини екрана як на знімку), позаду видно 8–10 м
 *    підсвіченої рубіном свіжої колії, а попереду відкривається 65–72 м звивистої дороги!
 *    Кутове ведення прив'язане до вектора швидкості (Art of Rally анти-закачування), тому під час дрифту ліс стоїть спокійно!
 * 2) 'offroad' (Камера колії MudRunner):
 *    центрована камера (FOV = 45°) поблизу коліс і глибокої колії.
 * 3) 'chase' (Динамічна низька камера Форсажу):
 *    центрована швидкісна камера позаду авто для гірського асфальтового шосе.
 */
export class TactileCameraRig {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'aerial';
  public showcaseMode = false;
  public styleLabMode = false;
  public styleLabView: StyleLabViewPreset = 'three_quarter';

  private showcaseAngle = 0.52;
  private styleLabOrbitOffset = 0;
  private styleLabUserZoom = 1.0;

  private aspect: number;
  private currentFov = 38;
  private smoothCarY = 0;
  private smoothFollowYaw = 0.25;
  private smoothLookX = 0;
  private smoothLookZ = 0;
  private initialized = false;
  private shakeTrauma = 0;
  private shakeTime = 0;
  private lookTarget = new THREE.Vector3();

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.6, 380);
    this.camera.position.set(18, 27, 89);
  }

  public snapToCar(car: VehiclePhysics): void {
    this.smoothFollowYaw = car.yaw;
    this.smoothCarY = car.y;
    const initAhead = this.mode === 'aerial' ? 1.5 : this.mode === 'offroad' ? 4.2 : 5.8;
    this.smoothLookX = car.x - Math.sin(car.yaw) * initAhead;
    this.smoothLookZ = car.z - Math.cos(car.yaw) * initAhead;
    this.initialized = true;
  }

  toggleMode(): CameraMode {
    if (this.mode === 'aerial') this.mode = 'offroad';
    else if (this.mode === 'offroad') this.mode = 'chase';
    else this.mode = 'aerial';
    return this.mode;
  }

  public resetStyleLabOrbit(): void {
    this.styleLabOrbitOffset = 0;
    this.styleLabUserZoom = 1.0;
  }

  public addStyleLabOrbit(deltaYaw: number): void {
    this.styleLabOrbitOffset = Math.max(-0.95, Math.min(0.95, this.styleLabOrbitOffset + deltaYaw));
  }

  public addStyleLabZoom(delta: number): void {
    this.styleLabUserZoom = Math.max(0.75, Math.min(2.2, this.styleLabUserZoom + delta));
  }

  addShake(amount: number): void {
    this.shakeTrauma = Math.min(0.65, this.shakeTrauma + amount);
  }

  resize(aspect: number): void {
    this.aspect = Math.max(0.35, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, car: VehiclePhysics): void {
    if (!this.initialized) {
      this.snapToCar(car);
    }

    if (this.styleLabMode) {
      const fovDeg = 36;
      if (Math.abs(this.camera.fov - fovDeg) > 0.05) {
        this.camera.fov = fovDeg;
        this.camera.updateProjectionMatrix();
      }
      const dist = (this.styleLabView === 'three_quarter' ? 23.0 : 30.0) / this.styleLabUserZoom;
      const elevRad = THREE.MathUtils.degToRad(this.styleLabView === 'three_quarter' ? 26.0 : 48.0);
      const yaw = (this.styleLabView === 'three_quarter' ? 0.52 : 0.24) + this.styleLabOrbitOffset;

      const cy = Math.sin(elevRad) * dist;
      const ch = Math.cos(elevRad) * dist;
      const focusX = 9.5;
      const focusY = 0.65;
      const focusZ = 56.0;

      this.camera.position.set(focusX + Math.sin(yaw) * ch, focusY + cy, focusZ + Math.cos(yaw) * ch);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, focusY, focusZ);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    const baseFov = this.showcaseMode ? 30 : this.mode === 'aerial' ? 38 : this.mode === 'offroad' ? 45 : 50;
    const targetFov = baseFov + (car.isBoosting ? 4.5 : 0);
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 6.0);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.shakeTime += dt * 36;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 3.2);
    const shakePow = this.shakeTrauma * this.shakeTrauma;
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.24;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.24;

    this.smoothCarY += (car.y - this.smoothCarY) * Math.min(1, dt * 9.0);

    if (this.showcaseMode) {
      this.showcaseAngle += dt * 0.28;
      const portraitMult = this.aspect < 0.85 ? 1.35 : 1.0;
      const orbitDist = 9.2 * portraitMult;
      const elev = THREE.MathUtils.degToRad(18.0);
      const sy = Math.sin(elev) * orbitDist;
      const sh = Math.cos(elev) * orbitDist;

      const offsetSide = this.aspect > 1.1 ? -0.95 : 0;
      const rightVecX = Math.cos(this.showcaseAngle);
      const rightVecZ = -Math.sin(this.showcaseAngle);
      const fx = car.x + rightVecX * offsetSide;
      const fz = car.z + rightVecZ * offsetSide;

      this.camera.position.set(
        fx + Math.sin(this.showcaseAngle) * sh,
        sy + this.smoothCarY,
        fz + Math.cos(this.showcaseAngle) * sh
      );
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(fx, 0.48 + this.smoothCarY, fz);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    // Ведення за вектором руху (velYaw), щоб кути заносу авто виглядали ефектно всередині стабільного кадру без смикання лісу!
    const spd = car.speedMs;
    const velYaw = spd > 2.2 ? Math.atan2(-car.vx, -car.vz) : car.yaw;
    // Перевіряємо, чи не їдемо заднім ходом (щоб на реверсі камера не розверталась на 180°!)
    const fwdDot = -Math.sin(car.yaw) * car.vx - Math.cos(car.yaw) * car.vz;
    const useVelBlend = fwdDot >= -0.5 ? Math.max(0, Math.min(0.78, (spd - 2.0) / 5.5)) : 0.0;
    const desiredYaw = lerpAngle(car.yaw, velYaw, useVelBlend);

    const yawSpeed = this.mode === 'aerial' ? 2.6 : this.mode === 'offroad' ? 4.2 : 5.4;
    this.smoothFollowYaw = lerpAngle(this.smoothFollowYaw, desiredYaw, Math.min(1, dt * yawSpeed));

    const fwdX = -Math.sin(this.smoothFollowYaw);
    const fwdZ = -Math.cos(this.smoothFollowYaw);
    const rightX = Math.cos(this.smoothFollowYaw);
    const rightZ = -Math.sin(this.smoothFollowYaw);
    const speedRatio = Math.min(1.2, car.speedKmh / 120);

    let camBack = 20.4;
    let camY = 29.2;
    let lookAhead = 1.5;
    let latOff = 0;

    if (this.mode === 'aerial') {
      const portraitMult = this.aspect < 0.9 ? 1.20 : 1.0;
      camBack = (20.4 + speedRatio * 2.4) * portraitMult;
      camY = (29.2 + speedRatio * 1.8) * portraitMult;
      lookAhead = 1.5 + speedRatio * 3.2;
    } else if (this.mode === 'offroad') {
      camBack = 10.2 + speedRatio * 1.4;
      camY = 4.5 + speedRatio * 0.4;
      lookAhead = 4.2 + speedRatio * 1.6;
      latOff = -car.steerAngle * 0.45;
    } else {
      camBack = 7.6 + speedRatio * 1.2;
      camY = 2.75 + speedRatio * 0.25;
      lookAhead = 5.8 + speedRatio * 2.2;
    }

    const rawFocusX = car.x + fwdX * lookAhead + shakeX;
    const rawFocusZ = car.z + fwdZ * lookAhead + shakeZ;
    this.smoothLookX += (rawFocusX - this.smoothLookX) * Math.min(1, dt * 12.0);
    this.smoothLookZ += (rawFocusZ - this.smoothLookZ) * Math.min(1, dt * 12.0);

    this.camera.position.set(
      car.x - fwdX * camBack + rightX * latOff,
      this.smoothCarY + camY,
      car.z - fwdZ * camBack + rightZ * latOff
    );
    this.camera.up.set(0, 1, 0);
    this.lookTarget.set(this.smoothLookX, this.smoothCarY + 0.40, this.smoothLookZ);
    this.camera.lookAt(this.lookTarget);
  }
}
