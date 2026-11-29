import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type CameraMode = 'fixed' | 'chase';

export class TactileCameraRig {
  public camera: THREE.OrthographicCamera;
  public mode: CameraMode = 'fixed';

  private aspect: number;
  private baseViewHeight = 34;
  private readonly minViewWidth = 26.5; // гарантує видимість обох тротуарів і вікон на вузькому екрані смартфона!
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
    // У портретній орієнтації смартфона автоматично розширюємо вертикальний огляд, щоб вулиця і будинки влазили по ширині
    const requiredHeightForWidth = this.minViewWidth / Math.max(0.35, this.aspect);
    const effectiveBaseHeight = Math.max(this.baseViewHeight, requiredHeightForWidth);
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
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.75;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.75;

    const speedRatio = Math.min(1.2, car.speedKmh / 185);
    const targetZoom = (car.isBoosting ? 0.84 : 1.0) - speedRatio * 0.16;
    if (Math.abs(this.currentZoom - targetZoom) > 0.002) {
      this.currentZoom += (targetZoom - this.currentZoom) * Math.min(1, dt * 4.2);
      this.applyFrustum();
    }

    const camDist = 64;
    const pitchRad = (22 * Math.PI) / 180;
    const camY = Math.cos(pitchRad) * camDist;
    const camHoriz = Math.sin(pitchRad) * camDist;

    // У вертикальному режимі смартфона трохи піднімаємо фокус над педалями/стіком
    const portraitShift = this.aspect < 0.85 ? 2.4 : 0;

    if (this.mode === 'fixed') {
      const targetLAX = car.vx * 0.28;
      const targetLAZ = car.vz * 0.28;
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
      const lookAhead = 4.5 + speedRatio * 5.0 - portraitShift * 0.6;

      const focusX = car.x + fwdX * lookAhead + shakeX;
      const focusZ = car.z + fwdZ * lookAhead + shakeZ;

      this.camera.position.set(focusX - fwdX * camHoriz, camY, focusZ - fwdZ * camHoriz);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, 0, focusZ);
      this.camera.lookAt(this.lookTarget);
    }
  }
}
