import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type CameraMode = 'fixed' | 'chase';
export type StyleLabViewPreset = 'three_quarter' | 'game_angle';

/**
 * Кінематографічна перспективна камера для ілюстративного світу Стилю №1:
 * - У Заїзді (FOV 29°, косий мальовничий ракурс 2.5D як на референсі №1): дає ідеальний баланс між
 *   деталізацією авто/будівель/калюж і читабельністю кривих доріг попереду!
 * - У Вітрині 5 Авто [V] (FOV 27°): показує всю діагональну п'ятірку машин прямо на живому S-вигині!
 */
export class TactileCameraRig {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'fixed';
  public showcaseMode = false;
  public styleLabMode = false;
  public styleLabView: StyleLabViewPreset = 'three_quarter';

  private showcaseAngle = 0.45;
  private styleLabOrbitOffset = 0;
  private styleLabUserZoom = 1.0;

  private aspect: number;
  private currentZoom = 1.0;

  private lookTarget = new THREE.Vector3();
  private smoothLookAheadX = 0;
  private smoothLookAheadZ = 0;
  private smoothCarY = 0;
  private smoothChaseYaw = 0;
  private shakeTrauma = 0;
  private shakeTime = 0;

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(29, aspect, 1.2, 380);
    this.camera.position.set(0, 44, 22);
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
    this.styleLabOrbitOffset = Math.max(-0.75, Math.min(0.75, this.styleLabOrbitOffset + deltaYaw));
  }

  public addStyleLabZoom(delta: number): void {
    this.styleLabUserZoom = Math.max(0.75, Math.min(2.1, this.styleLabUserZoom + delta));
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
      const fovDeg = this.styleLabView === 'three_quarter' ? 27 : 29;
      if (this.camera.fov !== fovDeg) {
        this.camera.fov = fovDeg;
        this.camera.updateProjectionMatrix();
      }

      const halfTanV = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
      const halfTanH = halfTanV * this.aspect;
      const neededHalfW = 14.5;
      const baseDist = Math.max(32.5, neededHalfW / Math.max(0.18, halfTanH));
      const dist = baseDist / this.styleLabUserZoom;

      const elevRad =
        this.styleLabView === 'three_quarter'
          ? THREE.MathUtils.degToRad(24.0)
          : THREE.MathUtils.degToRad(58.0);

      const yaw = (this.styleLabView === 'three_quarter' ? 0.24 : 0.0) + this.styleLabOrbitOffset;

      const cy = Math.sin(elevRad) * dist;
      const ch = Math.cos(elevRad) * dist;

      const focusX = 0.6;
      const focusY = this.styleLabView === 'three_quarter' ? 1.15 : 0.35;
      const focusZ = 1.0;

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

    if (this.camera.fov !== 29) {
      this.camera.fov = 29;
      this.camera.updateProjectionMatrix();
    }

    this.shakeTime += dt * 40;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.8);
    const shakePow = this.shakeTrauma * this.shakeTrauma;
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.65;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.65;

    const speedRatio = Math.min(1.25, car.speedKmh / 115);
    const airZoomOut = car.isAirborne ? Math.min(0.12, car.y * 0.035) : 0;
    const targetZoom = this.showcaseMode
      ? 2.25
      : (car.isBoosting ? 0.87 : 1.0) - speedRatio * 0.14 - airZoomOut;
    this.currentZoom += (targetZoom - this.currentZoom) * Math.min(1, dt * 5.2);
    this.smoothCarY += (Math.max(0, car.y) * 0.45 - this.smoothCarY) * Math.min(1, dt * 8.0);

    if (this.showcaseMode) {
      this.showcaseAngle += dt * 0.38;
      const portraitMult = this.aspect < 0.85 ? 1.45 : 1.0;
      const orbitDist = 15.8 * portraitMult;
      const elev = THREE.MathUtils.degToRad(23);
      const sy = Math.sin(elev) * orbitDist;
      const sh = Math.cos(elev) * orbitDist;

      const offsetSide = this.aspect > 1.1 ? -1.45 : 0;
      const rightVecX = Math.cos(this.showcaseAngle);
      const rightVecZ = -Math.sin(this.showcaseAngle);
      const fx = car.x + rightVecX * offsetSide;
      const fz = car.z + rightVecZ * offsetSide + (this.aspect < 0.85 ? 2.2 : 0);

      this.camera.position.set(
        fx + Math.sin(this.showcaseAngle) * sh,
        sy + this.smoothCarY,
        fz + Math.cos(this.showcaseAngle) * sh
      );
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(fx, 0.55 + this.smoothCarY, fz);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    const portraitDistMult = this.aspect < 0.85 ? 0.85 / Math.max(0.4, this.aspect) : 1.0;
    const wideLandscapeBonus = this.aspect > 1.75 ? 1.0 + Math.min(0.24, (this.aspect - 1.75) * 0.20) : 1.0;
    // Камера 48 м дає точний масштаб ілюстрації №1: видно і салон/спойлер авто, і інструменти в майстерні, і гольф-лунку!
    const camDist = (48 * portraitDistMult * wideLandscapeBonus) / this.currentZoom;

    const pitchFromVert = THREE.MathUtils.degToRad(31);
    const camY = Math.cos(pitchFromVert) * camDist;
    const camHoriz = Math.sin(pitchFromVert) * camDist;
    const portraitShift = this.aspect < 0.85 ? 2.2 : 0;

    if (this.mode === 'fixed') {
      const lookMult = this.aspect > 1.75 ? 0.46 : 0.34;
      const targetLAX = car.vx * lookMult;
      const targetLAZ = car.vz * lookMult;
      this.smoothLookAheadX += (targetLAX - this.smoothLookAheadX) * Math.min(1, dt * 5.0);
      this.smoothLookAheadZ += (targetLAZ - this.smoothLookAheadZ) * Math.min(1, dt * 5.0);

      const focusX = car.x + this.smoothLookAheadX + shakeX;
      const focusZ = car.z + this.smoothLookAheadZ + portraitShift + shakeZ;

      this.camera.position.set(focusX, camY + this.smoothCarY, focusZ + camHoriz);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, this.smoothCarY, focusZ);
      this.camera.lookAt(this.lookTarget);
    } else {
      let angleDiff = car.yaw - this.smoothChaseYaw;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      this.smoothChaseYaw += angleDiff * Math.min(1, dt * 6.8);

      const fwdX = -Math.sin(this.smoothChaseYaw);
      const fwdZ = -Math.cos(this.smoothChaseYaw);
      const lookAhead = 4.6 + speedRatio * 5.2 - portraitShift * 0.5;

      const focusX = car.x + fwdX * lookAhead + shakeX;
      const focusZ = car.z + fwdZ * lookAhead + shakeZ;

      this.camera.position.set(focusX - fwdX * camHoriz, camY + this.smoothCarY, focusZ - fwdZ * camHoriz);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, this.smoothCarY, focusZ);
      this.camera.lookAt(this.lookTarget);
    }
  }
}
