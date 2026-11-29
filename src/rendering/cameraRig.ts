import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type CameraMode = 'fixed' | 'chase';

export class TactileCameraRig {
  public camera: THREE.OrthographicCamera;
  public mode: CameraMode = 'fixed';
  public showcaseMode = false;
  private showcaseAngle = 0.45;

  private aspect: number;
  private baseViewHeight = 35;
  private readonly minViewWidth = 26.5;
  private currentZoom = 1.0;

  private lookTarget = new THREE.Vector3();
  private smoothLookAheadX = 0;
  private smoothLookAheadZ = 0;
  private smoothChaseYaw = 0;
  private shakeTrauma = 0;
  private shakeTime = 0;

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 15, 135);
    this.applyFrustum();
    this.camera.position.set(0, 56, 22);
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'fixed' ? 'chase' : 'fixed';
    return this.mode;
  }

  addShake(amount: number): void {
    this.shakeTrauma = Math.min(1.0, this.shakeTrauma + amount);
  }

  resize(aspect: number): void {
    this.aspect = aspect;
    this.applyFrustum();
  }

  private applyFrustum(): void {
    // 1) У портретному режимі гарантуємо достатню ширину вулиці (minViewWidth)
    const requiredHeightForPortrait = this.minViewWidth / Math.max(0.35, this.aspect);

    // 2) У вузькому по висоті iPhone Safari Landscape (aspect 2.1..3.2, де панель адреси з'їдає висоту!)
    // плавно віддаляємо камеру по вертикалі (до 45 м), щоб не було ефекту «вузької щілини»!
    let wideBonusHeight = 0;
    if (this.aspect > 1.75) {
      wideBonusHeight = Math.min(11.0, (this.aspect - 1.75) * 8.5);
    }

    const effectiveBaseHeight = Math.max(this.baseViewHeight + wideBonusHeight, requiredHeightForPortrait);
    const halfH = (effectiveBaseHeight / this.currentZoom) * 0.5;
    const halfW = halfH * this.aspect;

    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, car: VehiclePhysics): void {
    this.shakeTime += dt * 40;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.8);
    const shakePow = this.shakeTrauma * this.shakeTrauma;
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.7;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.7;

    const speedRatio = Math.min(1.2, car.speedKmh / 110);
    const targetZoom = this.showcaseMode
      ? 2.15
      : (car.isBoosting ? 0.86 : 1.0) - speedRatio * 0.14;
    if (Math.abs(this.currentZoom - targetZoom) > 0.002) {
      this.currentZoom += (targetZoom - this.currentZoom) * Math.min(1, dt * 5.2);
      this.applyFrustum();
    }

    if (this.showcaseMode) {
      // Плавний низький шоурум-обліт навколо машини в режимі Гаража, щоб роздивитися обвіс, спойлер і неон!
      this.showcaseAngle += dt * 0.42;
      const orbitDist = 42;
      const pitchShow = (46 * Math.PI) / 180; // нижчий кут (46°), щоб було видно профіль капота, диски та інтеркулер!
      const sy = Math.cos(pitchShow) * orbitDist;
      const sh = Math.sin(pitchShow) * orbitDist;

      // Центруємо авто точно у вільній правій частині екрана поруч із панеллю Гаража!
      const offsetSide = this.aspect > 1.1 ? -1.05 : 0;
      const rightVecX = Math.cos(this.showcaseAngle);
      const rightVecZ = -Math.sin(this.showcaseAngle);
      const fx = car.x + rightVecX * offsetSide;
      const fz = car.z + rightVecZ * offsetSide + (this.aspect < 0.85 ? 2.6 : 0);

      this.camera.position.set(
        fx + Math.sin(this.showcaseAngle) * sh,
        sy,
        fz + Math.cos(this.showcaseAngle) * sh
      );
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(fx, 0.55, fz);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    const camDist = 64;
    const pitchRad = (22 * Math.PI) / 180;
    const camY = Math.cos(pitchRad) * camDist;
    const camHoriz = Math.sin(pitchRad) * camDist;

    const portraitShift = this.aspect < 0.85 ? 2.4 : 0;

    if (this.mode === 'fixed') {
      // Сильніший Look-Ahead у горизонтальному мобільному режимі, щоб завжди бачити перехрестя попереду!
      const lookMult = this.aspect > 1.75 ? 0.52 : 0.38;
      const targetLAX = car.vx * lookMult;
      const targetLAZ = car.vz * lookMult;
      this.smoothLookAheadX += (targetLAX - this.smoothLookAheadX) * Math.min(1, dt * 5.0);
      this.smoothLookAheadZ += (targetLAZ - this.smoothLookAheadZ) * Math.min(1, dt * 5.0);

      const texelStep = 0.06;
      const focusX = Math.round((car.x + this.smoothLookAheadX) / texelStep) * texelStep + shakeX;
      const focusZ = Math.round((car.z + this.smoothLookAheadZ + portraitShift) / texelStep) * texelStep + shakeZ;

      this.camera.position.set(focusX, camY, focusZ + camHoriz);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, 0, focusZ);
      this.camera.lookAt(this.lookTarget);
    } else {
      let angleDiff = car.yaw - this.smoothChaseYaw;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      this.smoothChaseYaw += angleDiff * Math.min(1, dt * 6.8);

      const fwdX = -Math.sin(this.smoothChaseYaw);
      const fwdZ = -Math.cos(this.smoothChaseYaw);
      const lookAhead = 5.0 + speedRatio * 5.5 - portraitShift * 0.5;

      const focusX = car.x + fwdX * lookAhead + shakeX;
      const focusZ = car.z + fwdZ * lookAhead + shakeZ;

      this.camera.position.set(focusX - fwdX * camHoriz, camY, focusZ - fwdZ * camHoriz);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, 0, focusZ);
      this.camera.lookAt(this.lookTarget);
    }
  }
}
