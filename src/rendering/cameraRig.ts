import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type CameraMode = 'fixed' | 'chase';
export type StyleLabViewPreset = 'three_quarter' | 'game_angle';

/**
 * Низька кінематографічна 2.5D-камера у пропорціях ілюстрації №1 та раннього «Форсажу»:
 * - Дистанція 25.5 м під кутом 36° над горизонтом (замість 48 м супутникового огляду!) — машина виглядає
 *   масивною й низькою, у кадрі чітко видно відкритий бокс майстерні, вивіску раменної, дроти на стовпах
 *   і гру натрієвого світла ліхтарів по лаку кузова!
 * - Під час Нітро плавно розширюється FOV (ефект втискання в крісло!), а в глибокому заносі камера ледь помітно
 *   нахиляється за апексом повороту.
 */
export class TactileCameraRig {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'fixed';
  public showcaseMode = false;
  public styleLabMode = false;
  public styleLabView: StyleLabViewPreset = 'three_quarter';

  private showcaseAngle = 0.52;
  private styleLabOrbitOffset = 0;
  private styleLabUserZoom = 1.0;

  private aspect: number;
  private currentZoom = 1.0;
  private currentFov = 25;
  private smoothDutchRoll = 0;

  private lookTarget = new THREE.Vector3();
  private smoothLookAheadX = 0;
  private smoothLookAheadZ = 0;
  private smoothCarY = 0;
  private smoothChaseYaw = 0;
  private shakeTrauma = 0;
  private shakeTime = 0;

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(25, aspect, 1.0, 440);
    this.camera.position.set(0, 32, 36);
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'fixed' ? 'chase' : 'fixed';
    return this.mode;
  }

  public resetStyleLabOrbit(): void {
    this.styleLabOrbitOffset = 0;
    this.styleLabUserZoom = 1.0;
  }

  public addStyleLabOrbit(deltaYaw: number): void {
    this.styleLabOrbitOffset = Math.max(-0.85, Math.min(0.85, this.styleLabOrbitOffset + deltaYaw));
  }

  public addStyleLabZoom(delta: number): void {
    this.styleLabUserZoom = Math.max(0.75, Math.min(2.2, this.styleLabUserZoom + delta));
  }

  addShake(amount: number): void {
    this.shakeTrauma = Math.min(1.0, this.shakeTrauma + amount);
  }

  resize(aspect: number): void {
    this.aspect = Math.max(0.35, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, car: VehiclePhysics): void {
    if (this.styleLabMode) {
      const fovDeg = this.styleLabView === 'three_quarter' ? 23 : 25;
      if (Math.abs(this.camera.fov - fovDeg) > 0.05) {
        this.camera.fov = fovDeg;
        this.camera.updateProjectionMatrix();
      }

      const halfTanV = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
      const halfTanH = halfTanV * this.aspect;
      // Панорамне кадрування 1:1 з ілюстрацією №1: ліворуч Бокс + Раменна, по центру 5 авто на S-вигині, праворуч Паркан + Бункер + Прапорець!
      const neededHalfW = 18.4;
      const baseDist = Math.max(45.5, neededHalfW / Math.max(0.20, halfTanH));
      const dist = baseDist / this.styleLabUserZoom;

      const elevRad =
        this.styleLabView === 'three_quarter'
          ? THREE.MathUtils.degToRad(34.5)
          : THREE.MathUtils.degToRad(38.0);

      const yaw = (this.styleLabView === 'three_quarter' ? -0.18 : -0.15) + this.styleLabOrbitOffset;

      const cy = Math.sin(elevRad) * dist;
      const ch = Math.cos(elevRad) * dist;

      const focusX = 0.6;
      const focusY = 0.55;
      const focusZ = 2.0;

      this.camera.position.set(
        focusX + Math.sin(yaw) * ch,
        focusY + cy,
        focusZ + Math.cos(yaw) * ch
      );
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, focusY, focusZ);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    // Живе розширення FOV під Нітро (відчуття прискорення Форсажу!)
    const targetFov = this.showcaseMode ? 23 : car.isBoosting ? 29.5 : 25.0;
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 6.5);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.shakeTime += dt * 40;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.8);
    const shakePow = this.shakeTrauma * this.shakeTrauma;
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.48;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.48;

    const speedRatio = Math.min(1.25, car.speedKmh / 115);
    const airZoomOut = car.isAirborne ? Math.min(0.14, car.y * 0.04) : 0;
    const targetZoom = this.showcaseMode
      ? 1.0
      : 1.0 - speedRatio * 0.14 - airZoomOut;
    this.currentZoom += (targetZoom - this.currentZoom) * Math.min(1, dt * 5.2);
    this.smoothCarY += (Math.max(0, car.y) * 0.55 - this.smoothCarY) * Math.min(1, dt * 8.5);

    if (this.showcaseMode) {
      // Камерний низький ракурс гаража: машина крупним планом у правій частині екрана!
      this.showcaseAngle += dt * 0.34;
      const portraitMult = this.aspect < 0.85 ? 1.42 : 1.0;
      const orbitDist = 10.6 * portraitMult;
      const elev = THREE.MathUtils.degToRad(17.5);
      const sy = Math.sin(elev) * orbitDist;
      const sh = Math.cos(elev) * orbitDist;

      const offsetSide = this.aspect > 1.1 ? -1.15 : 0;
      const rightVecX = Math.cos(this.showcaseAngle);
      const rightVecZ = -Math.sin(this.showcaseAngle);
      const fx = car.x + rightVecX * offsetSide;
      const fz = car.z + rightVecZ * offsetSide + (this.aspect < 0.85 ? 1.6 : 0);

      this.camera.position.set(
        fx + Math.sin(this.showcaseAngle) * sh,
        sy + this.smoothCarY,
        fz + Math.cos(this.showcaseAngle) * sh
      );
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(fx, 0.52 + this.smoothCarY, fz);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    // Панорамний ізометричний масштаб 1:1 з референсом №1 (~36 м ширина кадру, авто = 12.5% ширини екрана):
    // у кадрі одночасно читаються Відкритий Бокс, Раменна, весь S-вигин дороги, Білий Штакетник, Бункер і Прапорець Гольф-клубу!
    const halfTanV = Math.tan(THREE.MathUtils.degToRad(this.currentFov * 0.5));
    const halfTanH = halfTanV * Math.max(0.45, this.aspect);
    const neededPlayHalfW = 17.8;
    const basePlayDist = Math.max(44.5, neededPlayHalfW / halfTanH);
    const camDist = basePlayDist / this.currentZoom;

    const elevAboveHorizon = THREE.MathUtils.degToRad(36.5);
    const camY = Math.sin(elevAboveHorizon) * camDist;
    const camHoriz = Math.cos(elevAboveHorizon) * camDist;
    const portraitShift = this.aspect < 0.85 ? 1.8 : 0;

    // Легкий кінематографічний нахил горизонту в бік заносу (до 1.6°)
    const targetDutch = car.isDrifting ? Math.max(-0.028, Math.min(0.028, car.yawRate * 0.012)) : 0;
    this.smoothDutchRoll += (targetDutch - this.smoothDutchRoll) * Math.min(1, dt * 6.0);

    if (this.mode === 'fixed') {
      // Діагональний ізометричний азимут (-0.18 рад), щоб одночасно було видно фасади майстерні й раменної та гольф-поле!
      const isoAzimuth = -0.18;
      const lookMult = this.aspect > 1.75 ? 0.34 : 0.26;
      const targetLAX = car.vx * lookMult;
      const targetLAZ = car.vz * lookMult;
      this.smoothLookAheadX += (targetLAX - this.smoothLookAheadX) * Math.min(1, dt * 5.2);
      this.smoothLookAheadZ += (targetLAZ - this.smoothLookAheadZ) * Math.min(1, dt * 5.2);

      const focusX = car.x + 1.4 + this.smoothLookAheadX + shakeX;
      const focusZ = car.z - 2.4 + this.smoothLookAheadZ + portraitShift + shakeZ;

      this.camera.position.set(
        focusX + Math.sin(isoAzimuth) * camHoriz,
        camY + this.smoothCarY,
        focusZ + Math.cos(isoAzimuth) * camHoriz
      );
      this.camera.up.set(Math.sin(this.smoothDutchRoll), Math.cos(this.smoothDutchRoll), 0);
      this.lookTarget.set(focusX, 0.38 + this.smoothCarY, focusZ);
      this.camera.lookAt(this.lookTarget);
    } else {
      let angleDiff = car.yaw - this.smoothChaseYaw;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      this.smoothChaseYaw += angleDiff * Math.min(1, dt * 6.8);

      const fwdX = -Math.sin(this.smoothChaseYaw);
      const fwdZ = -Math.cos(this.smoothChaseYaw);
      const lookAhead = 3.8 + speedRatio * 4.2 - portraitShift * 0.4;

      const focusX = car.x + fwdX * lookAhead + shakeX;
      const focusZ = car.z + fwdZ * lookAhead + shakeZ;

      this.camera.position.set(focusX - fwdX * camHoriz, camY * 0.86 + this.smoothCarY, focusZ - fwdZ * camHoriz);
      this.camera.up.set(Math.sin(this.smoothDutchRoll), Math.cos(this.smoothDutchRoll), 0);
      this.lookTarget.set(focusX, 0.45 + this.smoothCarY, focusZ);
      this.camera.lookAt(this.lookTarget);
    }
  }
}
