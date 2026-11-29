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
 * Три кінематографічні режими камери ([C]):
 * 1) 'aerial' (За замовчуванням — 1:1 Телефото-Діорама референсного кадру The Last Feather!):
 *    - Вузькокутний телефото-об'єктив FOV = 18.2° з висоти 34 м (ефект тактильної архітектурної мініатюри без перспективних викривлень!).
 *    - Фіксований ракурс діорами (+5.3, +34.0, +26.8): головна вулиця нахилена на +13.6° вправо-вгору 1:1 як на фото,
 *      а під час поворотів і дрифту будівлі залишаються абсолютно стабільними без найменшого закачування!
 * 2) 'offroad' (Камера колії MudRunner): низький фокус на колесах, пробуксовці та 3D-борознах у снігу/болоті.
 * 3) 'chase' (Динамічна низька камера позаду авто).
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
  private currentFov = 18.2;
  private smoothCarY = 0;
  private smoothFollowYaw = 0;
  private smoothLookX = 0.1;
  private smoothLookZ = 0.0;
  private initialized = false;
  private shakeTrauma = 0;
  private shakeTime = 0;
  private lookTarget = new THREE.Vector3();

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(18.2, aspect, 3.5, 195);
    this.camera.position.set(5.4, 34.5, 26.8);
  }

  public snapToCar(car: VehiclePhysics): void {
    this.smoothFollowYaw = car.yaw;
    this.smoothCarY = car.y;
    if (this.mode === 'aerial') {
      // На старті (-1.25, +1.55) фокус лягає точно в центр перестрілки седана й фургона FERTALE (+0.10, 0.00)!
      this.smoothLookX = car.x + 1.35;
      this.smoothLookZ = car.z - 1.55;
    } else {
      const initAhead = this.mode === 'offroad' ? 4.0 : 5.4;
      this.smoothLookX = car.x - Math.sin(car.yaw) * initAhead;
      this.smoothLookZ = car.z - Math.cos(car.yaw) * initAhead;
    }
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
    this.shakeTrauma = Math.min(0.55, this.shakeTrauma + amount);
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
      const fovDeg = 28;
      if (Math.abs(this.camera.fov - fovDeg) > 0.05 || this.camera.near !== 0.8) {
        this.camera.fov = fovDeg;
        this.camera.near = 0.8;
        this.camera.far = 220;
        this.camera.updateProjectionMatrix();
      }
      const dist = (this.styleLabView === 'three_quarter' ? 23.0 : 30.0) / this.styleLabUserZoom;
      const elevRad = THREE.MathUtils.degToRad(this.styleLabView === 'three_quarter' ? 26.0 : 48.0);
      const yaw = (this.styleLabView === 'three_quarter' ? 0.52 : 0.24) + this.styleLabOrbitOffset;

      const cy = Math.sin(elevRad) * dist;
      const ch = Math.cos(elevRad) * dist;
      const focusX = 0.0;
      const focusY = 0.65;
      const focusZ = 0.0;

      this.camera.position.set(focusX + Math.sin(yaw) * ch, focusY + cy, focusZ + Math.cos(yaw) * ch);
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(focusX, focusY, focusZ);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    const isDiorama = !this.showcaseMode && this.mode === 'aerial';
    const desiredNear = isDiorama ? 3.5 : 0.6;
    const desiredFar = isDiorama ? 195 : 260;

    const baseFov = this.showcaseMode ? 24 : this.mode === 'aerial' ? 18.2 : this.mode === 'offroad' ? 38 : 44;
    const targetFov = baseFov + (car.isBoosting ? (isDiorama ? 1.4 : 4.0) : 0);
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 6.0);
    if (
      Math.abs(this.camera.fov - this.currentFov) > 0.02 ||
      Math.abs(this.camera.near - desiredNear) > 0.05
    ) {
      this.camera.fov = this.currentFov;
      this.camera.near = desiredNear;
      this.camera.far = desiredFar;
      this.camera.updateProjectionMatrix();
    }

    this.shakeTime += dt * 34;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 3.4);
    const shakePow = this.shakeTrauma * this.shakeTrauma;
    const shakeX = Math.sin(this.shakeTime * 1.7) * shakePow * 0.16;
    const shakeZ = Math.cos(this.shakeTime * 2.3) * shakePow * 0.16;

    this.smoothCarY += (car.y - this.smoothCarY) * Math.min(1, dt * 9.0);

    if (this.showcaseMode) {
      this.showcaseAngle += dt * 0.28;
      const portraitMult = this.aspect < 0.85 ? 1.35 : 1.0;
      const orbitDist = 11.2 * portraitMult;
      const elev = THREE.MathUtils.degToRad(20.0);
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
      this.lookTarget.set(fx, 0.52 + this.smoothCarY, fz);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    if (this.mode === 'aerial') {
      // 1:1 ТЕЛЕФОТО-ДІОРАМА: фіксований світовий азимут (+13.6° нахил вулиці вправо-вгору) + плавне випередження за ходом руху!
      const portraitMult = this.aspect < 0.9 ? 1.28 : 1.0;
      const moveLead = Math.min(1.0, car.speedMs / 6.0);
      const leadX = (1.0 - moveLead) * 1.35 + moveLead * (car.vx * 0.22);
      const leadZ = (1.0 - moveLead) * -1.55 + moveLead * (car.vz * 0.22);

      const targetLookX = car.x + leadX + shakeX;
      const targetLookZ = car.z + leadZ + shakeZ;
      this.smoothLookX += (targetLookX - this.smoothLookX) * Math.min(1, dt * 7.5);
      this.smoothLookZ += (targetLookZ - this.smoothLookZ) * Math.min(1, dt * 7.5);

      const zoomOut = 1.0 + Math.min(0.18, car.speedKmh / 240);
      const scaleDist = portraitMult * zoomOut;

      this.camera.position.set(
        this.smoothLookX + 5.3 * scaleDist,
        this.smoothCarY + 0.55 + 34.0 * scaleDist,
        this.smoothLookZ + 26.8 * scaleDist
      );
      this.camera.up.set(0, 1, 0);
      this.lookTarget.set(this.smoothLookX, this.smoothCarY + 0.55, this.smoothLookZ);
      this.camera.lookAt(this.lookTarget);
      return;
    }

    // Режими 'offroad' та 'chase' позаду авто
    const spd = car.speedMs;
    const velYaw = spd > 2.2 ? Math.atan2(-car.vx, -car.vz) : car.yaw;
    const fwdDot = -Math.sin(car.yaw) * car.vx - Math.cos(car.yaw) * car.vz;
    const useVelBlend = fwdDot >= -0.5 ? Math.max(0, Math.min(0.78, (spd - 2.0) / 5.5)) : 0.0;
    const desiredYaw = lerpAngle(car.yaw, velYaw, useVelBlend);

    const yawSpeed = this.mode === 'offroad' ? 4.2 : 5.4;
    this.smoothFollowYaw = lerpAngle(this.smoothFollowYaw, desiredYaw, Math.min(1, dt * yawSpeed));

    const fwdX = -Math.sin(this.smoothFollowYaw);
    const fwdZ = -Math.cos(this.smoothFollowYaw);
    const rightX = Math.cos(this.smoothFollowYaw);
    const rightZ = -Math.sin(this.smoothFollowYaw);
    const speedRatio = Math.min(1.2, car.speedKmh / 120);

    const camBack = this.mode === 'offroad' ? 9.6 + speedRatio * 1.3 : 7.4 + speedRatio * 1.1;
    const camY = this.mode === 'offroad' ? 4.2 + speedRatio * 0.35 : 2.65 + speedRatio * 0.25;
    const lookAhead = this.mode === 'offroad' ? 3.8 + speedRatio * 1.4 : 5.4 + speedRatio * 2.0;
    const latOff = this.mode === 'offroad' ? -car.steerAngle * 0.42 : 0;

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
    this.lookTarget.set(this.smoothLookX, this.smoothCarY + 0.45, this.smoothLookZ);
    this.camera.lookAt(this.lookTarget);
  }
}
