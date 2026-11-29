import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type CameraMode = 'chase' | 'fixed';
export type StyleLabViewPreset = 'three_quarter' | 'game_angle';

/**
 * Кінематографічна нічна аерокамера (1:1 ракурс референсного фото в засніженому лісі!):
 * - Режим 'chase' (за замовчуванням — DRONE NIGHT): висота 52° над горизонтом, дистанція 27.5 м позаду авто,
 *   фокус винесено на 6.8 м ВПЕРЕД уздовж дороги — машина стоїть у нижній третині кадру, попереду стелиться
 *   довгий галогеновий промінь по прорізаній колії між темними ялинами, а позаду горить рубінове світло стопів!
 * - Режим 'fixed' ([C] — LOW MUD CAM): низька камера 21° зблизька позаду коліс, щоб роздивлятися
 *   глибину колії, налипання багнюки/снігу на протектор і грудки бруду з-під шин!
 */
export class TactileCameraRig {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'chase';
  public showcaseMode = false;
  public styleLabMode = false;
  public styleLabView: StyleLabViewPreset = 'three_quarter';

  private showcaseAngle = 0.52;
  private styleLabOrbitOffset = 0;
  private styleLabUserZoom = 1.0;

  private aspect: number;
  private currentZoom = 1.0;
  private currentFov = 32;
  private smoothDutchRoll = 0;

  private lookTarget = new THREE.Vector3();
  private smoothCarY = 0;
  private smoothChaseYaw = 0.29;
  private initializedYaw = false;
  private shakeTrauma = 0;
  private shakeTime = 0;

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(32, aspect, 0.6, 260);
    this.camera.position.set(8, 22, 46);
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'chase' ? 'fixed' : 'chase';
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
    this.shakeTrauma = Math.min(1.0, this.shakeTrauma + amount);
  }

  resize(aspect: number): void {
    this.aspect = Math.max(0.35, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, car: VehiclePhysics): void {
    if (!this.initializedYaw) {
      this.smoothChaseYaw = car.yaw;
      this.smoothCarY = car.y;
      this.initializedYaw = true;
    }

    if (this.styleLabMode) {
      // Ракурс нічної колони 5 авто Форсажу на засніженій лісовій дорозі!
      const fovDeg = 30;
      if (Math.abs(this.camera.fov - fovDeg) > 0.05) {
        this.camera.fov = fovDeg;
        this.camera.updateProjectionMatrix();
      }
      const dist = (this.styleLabView === 'three_quarter' ? 25.5 : 32.0) / this.styleLabUserZoom;
      const elevRad = THREE.MathUtils.degToRad(this.styleLabView === 'three_quarter' ? 28.0 : 48.0);
      const yaw = (this.styleLabView === 'three_quarter' ? 0.42 : 0.18) + this.styleLabOrbitOffset;

      const cy = Math.sin(elevRad) * dist;
      const ch = Math.cos(elevRad) * dist;
      const focusX = 0.8;
      const focusY = 0.65;
      const focusZ = 14.5;

      this.camera.position.set(focusX + Math.sin(yaw) * ch, focusY + cy, focusZ + Math.cos(yaw) * ch);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, focusY, focusZ);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    const targetFov = this.showcaseMode ? 26 : car.isBoosting ? 37.5 : this.mode === 'chase' ? 33.0 : 35.0;
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 6.5);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.shakeTime += dt * 40;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.8);
    const shakePow = this.shakeTrauma * this.shakeTrauma;
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.35;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.35;

    this.smoothCarY += (car.y - this.smoothCarY) * Math.min(1, dt * 10.0);

    if (this.showcaseMode) {
      this.showcaseAngle += dt * 0.32;
      const portraitMult = this.aspect < 0.85 ? 1.38 : 1.0;
      const orbitDist = 9.8 * portraitMult;
      const elev = THREE.MathUtils.degToRad(18.5);
      const sy = Math.sin(elev) * orbitDist;
      const sh = Math.cos(elev) * orbitDist;

      const offsetSide = this.aspect > 1.1 ? -1.05 : 0;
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
      this.lookTarget.set(fx, 0.50 + this.smoothCarY, fz);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    // Плавне слідування за курсом авто (без різкого смикання у заносі!)
    let angleDiff = car.yaw - this.smoothChaseYaw;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
    this.smoothChaseYaw += angleDiff * Math.min(1, dt * 4.2);

    const fwdX = -Math.sin(this.smoothChaseYaw);
    const fwdZ = -Math.cos(this.smoothChaseYaw);

    const targetDutch = car.isDrifting ? Math.max(-0.025, Math.min(0.025, car.yawRate * 0.01)) : 0;
    this.smoothDutchRoll += (targetDutch - this.smoothDutchRoll) * Math.min(1, dt * 5.5);

    const speedRatio = Math.min(1.2, car.speedKmh / 115);

    if (this.mode === 'chase') {
      // 1:1 КАДР ІЗ ФОТО РЕФЕРЕНСУ (DRONE NIGHT):
      // висота 54° над горизонтом, дистанція 35.5 м — масштаб авто серед величного темного лісу й довгий промінь фар попереду 1:1 як на знімку!
      const portraitMult = this.aspect < 0.9 ? 1.24 : 1.0;
      const dist = (35.5 + speedRatio * 3.0) * portraitMult / this.currentZoom;
      const elev = THREE.MathUtils.degToRad(54.0);
      const camY = Math.sin(elev) * dist;
      const camBack = Math.cos(elev) * dist;

      const lookAhead = 8.4 + speedRatio * 2.6;
      const focusX = car.x + fwdX * lookAhead + shakeX;
      const focusZ = car.z + fwdZ * lookAhead + shakeZ;

      this.camera.position.set(
        car.x - fwdX * (camBack - lookAhead * 0.65),
        this.smoothCarY + camY,
        car.z - fwdZ * (camBack - lookAhead * 0.65)
      );
      this.camera.up.set(Math.sin(this.smoothDutchRoll), Math.cos(this.smoothDutchRoll), 0);
      this.lookTarget.set(focusX, this.smoothCarY + 0.35, focusZ);
      this.camera.lookAt(this.lookTarget);
    } else {
      // НИЗЬКА КАМЕРА БЕЗДОРІЖЖЯ (LOW MUD CAM): крупний план коліс, 3D-колії та летючих грудок багнюки!
      const dist = 12.2 + speedRatio * 1.6;
      const elev = THREE.MathUtils.degToRad(20.5);
      const camY = Math.sin(elev) * dist;
      const camBack = Math.cos(elev) * dist;

      const focusX = car.x + fwdX * 3.2 + shakeX;
      const focusZ = car.z + fwdZ * 3.2 + shakeZ;

      this.camera.position.set(
        car.x - fwdX * camBack + Math.cos(this.smoothChaseYaw) * 1.35,
        this.smoothCarY + camY,
        car.z - fwdZ * camBack - Math.sin(this.smoothChaseYaw) * 1.35
      );
      this.camera.up.set(Math.sin(this.smoothDutchRoll), Math.cos(this.smoothDutchRoll), 0);
      this.lookTarget.set(focusX, this.smoothCarY + 0.48, focusZ);
      this.camera.lookAt(this.lookTarget);
    }
  }
}
