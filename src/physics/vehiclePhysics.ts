import { ControlState } from '../core/input';
import { CityDistrictLayout, sampleWorldSurface, SurfaceKind } from '../world/cityLayout';
import { TireCompound, WeatherPreset } from '../world/weatherPresets';

export interface WheelTelemetry {
  wx: number;
  wz: number;
  surface: SurfaceKind;
  puddleDepth: number;
  slipRatio: number;
  waterSpray: number;
}

export interface CollisionEvent {
  wx: number;
  wz: number;
  nx: number;
  nz: number;
  impactSpeed: number;
  isScrape: boolean;
}

/**
 * Збалансована фізика стартового вуличного купе (Stock Lvl 1):
 * - Чесна міська максималка ~96 км/год (~118 км/год на Нітро), щоб у вузьких кварталах
 *   був комфортний час реакції (особливо зі смартфона) і відчутний простір для майбутнього тюнінгу в Гаражі.
 * - Плавний набір швидкості через 5 передач, м'яке кермо у нульовій зоні та контрольований дрифт.
 */
export class VehiclePhysics {
  public x = 0.6;
  public z = -2.5;
  public yaw = 0;

  public vx = 0;
  public vz = 0;
  public yawRate = 0;

  public steerAngle = 0;
  public gear = 1;
  public rpm = 900;
  private shiftCooldown = 0;
  public justShifted = false;

  public nitroCharge = 0.85;
  public isBoosting = false;
  public driftAngleDeg = 0;
  public isDrifting = false;
  public hydroplaneLevel = 0;
  public rearTireHeat = 0;

  public totalScore = 0;
  public currentCombo = 0;
  public comboMultiplier = 1.0;
  private comboBankTimer = 0;

  public bodyRoll = 0;
  public bodyPitch = 0;
  public bodyHeave = 0;
  private heaveVel = 0;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;

  public readonly halfWidth = 0.96;
  public readonly halfLength = 1.62;
  public readonly wheelbase = 2.05;

  public wheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry] = [
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
  ];

  public collisionEvents: CollisionEvent[] = [];

  reset(x = 0.6, z = -2.5, yaw = 0): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.gear = 1;
    this.rpm = 900;
    this.hydroplaneLevel = 0;
    this.rearTireHeat = 0;
    this.currentCombo = 0;
    this.comboMultiplier = 1.0;
    this.bodyRoll = 0;
    this.bodyPitch = 0;
    this.bodyHeave = 0;
  }

  get speedMs(): number {
    return Math.hypot(this.vx, this.vz);
  }

  get speedKmh(): number {
    return this.speedMs * 3.6;
  }

  step(
    dt: number,
    ctrl: ControlState,
    layout: CityDistrictLayout,
    weather: WeatherPreset,
    tires: TireCompound
  ): void {
    this.collisionEvents.length = 0;
    this.justShifted = false;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let vForward = this.vx * fwdX + this.vz * fwdZ;
    let vLateral = this.vx * rightX + this.vz * rightZ;
    const speed = Math.hypot(vForward, vLateral);

    // Координати 4 коліс під воксельний корпус
    const wheelOffsets: [number, number][] = [
      [-0.95, 1.0],
      [0.95, 1.0],
      [-0.95, -1.0],
      [0.95, -1.0],
    ];

    let frontGripSum = 0;
    let rearGripSum = 0;
    let puddleSubmersion = 0;
    let leftWater = 0;
    let rightWater = 0;
    let curbBump = 0;

    for (let i = 0; i < 4; i++) {
      const [ox, oz] = wheelOffsets[i];
      const wx = this.x + rightX * ox + fwdX * oz;
      const wz = this.z + rightZ * ox + fwdZ * oz;
      const prevOnSidewalk = this.wheels[i].surface === 'sidewalk' || this.wheels[i].surface === 'snow_verge';
      const sample = sampleWorldSurface(wx, wz, layout, weather);

      if (sample.onSidewalk && !prevOnSidewalk && speed > 3.5) {
        curbBump = Math.max(curbBump, Math.min(1, speed / 20));
      }

      let wheelGrip = weather.baseGrip;
      if (sample.kind === 'asphalt_dry') {
        wheelGrip *= tires.dryGripMult;
      } else if (sample.kind === 'asphalt_wet') {
        wheelGrip *= tires.wetGripMult;
      } else if (sample.kind === 'puddle') {
        const mix = sample.puddleDepth;
        const puddleG = weather.puddleGrip * tires.wetGripMult;
        wheelGrip = wheelGrip * tires.wetGripMult * (1 - mix) + puddleG * mix;
        puddleSubmersion += mix * 0.25;
        if (i === 0 || i === 2) leftWater += mix * 0.5;
        else rightWater += mix * 0.5;
      } else if (sample.kind === 'black_ice') {
        const mix = sample.puddleDepth;
        const iceG = weather.puddleGrip * tires.iceGripMult;
        wheelGrip = wheelGrip * (1 - mix) + iceG * mix;
        puddleSubmersion += mix * 0.22;
      } else if (sample.kind === 'snow_verge') {
        wheelGrip = 0.52 * tires.iceGripMult;
      } else if (sample.kind === 'sidewalk') {
        wheelGrip = 0.82;
      }

      if (i < 2) frontGripSum += wheelGrip * 0.5;
      else rearGripSum += wheelGrip * 0.5;

      this.wheels[i].wx = wx;
      this.wheels[i].wz = wz;
      this.wheels[i].surface = sample.kind;
      this.wheels[i].puddleDepth = sample.puddleDepth;
    }

    if (curbBump > 0) {
      this.heaveVel += curbBump * 1.8;
    }

    // Поріг аквапланування під нову шкалу швидкості стартового авто (~48 км/год на універсалі, ~28 км/год на сліках)
    const hydroSpeedThreshold = 13.2 * tires.hydroplaneResist;
    let targetHydro = 0;
    if (!weather.isIceMode && puddleSubmersion > 0.12 && speed > hydroSpeedThreshold) {
      const overSpeed = Math.min(1.3, (speed - hydroSpeedThreshold) / 11.5);
      targetHydro = Math.min(1, puddleSubmersion * overSpeed * weather.hydroplaneSeverity * 1.45);
    } else if (weather.isIceMode && puddleSubmersion > 0.15 && speed > 7.5) {
      targetHydro = Math.min(1, (puddleSubmersion * 1.15) / Math.max(0.65, tires.iceGripMult));
    }

    const hydroLerp = targetHydro > this.hydroplaneLevel ? 10.5 : 4.5;
    this.hydroplaneLevel += (targetHydro - this.hydroplaneLevel) * Math.min(1, dt * hydroLerp);

    if (!weather.isIceMode && speed > 10 && Math.abs(rightWater - leftWater) > 0.18) {
      const waterPull = (rightWater - leftWater) * (speed / 24) * 1.15;
      this.yawRate -= waterPull * dt;
    }

    const absSlipAngle = Math.atan2(Math.abs(vLateral), Math.max(1.8, Math.abs(vForward)));
    this.driftAngleDeg = (absSlipAngle * 180) / Math.PI;
    if (weather.wetness < 0.15 && this.driftAngleDeg > 18 && speed > 9) {
      this.rearTireHeat = Math.min(1, this.rearTireHeat + dt * 0.12);
    } else {
      this.rearTireHeat = Math.max(0, this.rearTireHeat - dt * (weather.wetness > 0.4 ? 0.45 : 0.18));
    }
    rearGripSum *= 1.0 - this.rearTireHeat * 0.16;

    // 5 передач для стокового хетчбека/купе (~96 км/год без Нітро)
    const gearMaxSpeeds = [7.2, 12.2, 17.2, 22.0, 26.8];
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const absFwd = Math.abs(vForward);
    if (this.shiftCooldown <= 0) {
      if (this.gear < 5 && absFwd > gearMaxSpeeds[this.gear - 1] * 0.91 && ctrl.throttle > 0.3) {
        this.gear++;
        this.shiftCooldown = 0.25;
        this.justShifted = true;
      } else if (this.gear > 1 && absFwd < gearMaxSpeeds[this.gear - 2] * 0.73) {
        this.gear--;
        this.shiftCooldown = 0.2;
      }
    }
    const gearCap = gearMaxSpeeds[this.gear - 1];
    const targetRpm = 900 + Math.min(1.05, absFwd / gearCap) * 6000 + ctrl.throttle * 400;
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 13);

    // Нітро
    this.isBoosting = ctrl.nitro && this.nitroCharge > 0.03 && ctrl.throttle > 0.1;
    if (this.isBoosting) {
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.28);
    } else if (absFwd > 10) {
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.02);
    }

    // Помірний, приємний розгін стартового авто (~96 км/год база, ~119 км/год з Нітро)
    const maxSpeedMs = this.isBoosting ? 33.2 : 26.8;
    const tractionGrip = (frontGripSum * 0.35 + rearGripSum * 0.65) * (1 - this.hydroplaneLevel * 0.45);
    let longAccel = 0;

    if (ctrl.throttle > 0) {
      if (vForward >= -0.4) {
        // ВАЖЛИВО: при пружному відскоку від стіни vForward може бути в діапазоні [-0.4 .. 0),
        // тому обов'язково обмежуємо знизу нулем, інакше Math.pow(від'ємне, 1.65) дає NaN і вішає Web Audio / сцену!
        const speedRatio = Math.max(0, Math.min(1, vForward / maxSpeedMs));
        const torqueFactor = Math.max(0.05, 1.0 - Math.pow(speedRatio, 1.65) * 0.88);
        const boostBonus = this.isBoosting ? 6.4 : 0;
        longAccel += (9.4 * torqueFactor * Math.min(1.12, tractionGrip) + boostBonus) * ctrl.throttle;
      } else {
        longAccel += 18.0 * ctrl.throttle;
      }
    }

    if (ctrl.brake > 0) {
      if (vForward > 0.9) {
        longAccel -= 18.5 * Math.min(1.1, frontGripSum) * (1 - this.hydroplaneLevel * 0.5) * ctrl.brake;
      } else {
        const revCap = 8.5; // ~30 км/год задній хід
        if (vForward > -revCap) {
          longAccel -= 6.8 * ctrl.brake;
        }
      }
    }

    if (ctrl.handbrake && Math.abs(vForward) > 0.6) {
      longAccel -= Math.sign(vForward) * 7.2 * rearGripSum;
    }

    const onSnowVerge =
      this.wheels[0].surface === 'snow_verge' ||
      this.wheels[1].surface === 'snow_verge' ||
      this.wheels[2].surface === 'snow_verge' ||
      this.wheels[3].surface === 'snow_verge';
    const rollingDrag = onSnowVerge ? 3.4 : puddleSubmersion > 0.3 && !weather.isIceMode ? 1.45 : 0.72;
    const aeroDrag = 0.0075 * vForward * Math.abs(vForward);
    vForward += (longAccel - Math.sign(vForward) * rollingDrag - aeroDrag) * dt;
    if (ctrl.throttle === 0 && ctrl.brake === 0 && Math.abs(vForward) < 0.14) {
      vForward = 0;
    }

    // Перенос ваги між осями
    const realLongG = (vForward - this.prevForwardSpeed) / Math.max(dt, 0.001);
    this.prevForwardSpeed = vForward;
    const weightShiftForward = Math.max(-0.26, Math.min(0.30, -realLongG * 0.02));
    const frontLoad = 1.0 + weightShiftForward;
    const rearLoad = 1.0 - weightShiftForward;

    // Кермо зі спокійним центром та контрольованим входом у поворот
    const speedSteerLimit = 1.0 / (1.0 + Math.abs(vForward) * 0.032);
    const maxSteerRad = 0.58 * (0.44 + 0.56 * speedSteerLimit);
    const targetSteer = ctrl.steer * maxSteerRad;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 12.0);

    const hydroSteerPenalty = weather.isIceMode
      ? 1.0 - this.hydroplaneLevel * 0.45
      : 1.0 - this.hydroplaneLevel * 0.62;

    const moveFactor = Math.min(1, Math.abs(vForward) / 2.6);
    const reverseSign = vForward >= -0.2 ? 1 : -1;

    const baseTurnRate =
      (-this.steerAngle * 3.65 * moveFactor * reverseSign) *
      Math.min(1.2, frontGripSum * frontLoad) *
      hydroSteerPenalty;

    let driftYawBoost = 0;
    if (ctrl.handbrake && Math.abs(vForward) > 4.5 && Math.abs(ctrl.steer) > 0.05) {
      driftYawBoost = -ctrl.steer * 1.25 * reverseSign;
    } else if (ctrl.throttle > 0.5 && this.driftAngleDeg > 12 && Math.abs(ctrl.steer) > 0.05 && vForward > 5.5) {
      driftYawBoost = -ctrl.steer * 0.45;
    }

    const targetYawRate = baseTurnRate + driftYawBoost;
    const yawResponsiveness = ctrl.handbrake ? 7.2 : 9.8 * Math.max(0.35, frontGripSum * hydroSteerPenalty);
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * yawResponsiveness);
    if (Math.abs(ctrl.steer) < 0.05 && !ctrl.handbrake) {
      this.yawRate *= Math.max(0, 1 - dt * 6.0);
    }

    this.yaw += this.yawRate * dt;

    const nSin = Math.sin(this.yaw);
    const nCos = Math.cos(this.yaw);
    const nFwdX = -nSin;
    const nFwdZ = -nCos;
    const nRightX = nCos;
    const nRightZ = -nSin;

    const prevWorldVx = fwdX * vForward + rightX * vLateral;
    const prevWorldVz = fwdZ * vForward + rightZ * vLateral;
    let newVForward = prevWorldVx * nFwdX + prevWorldVz * nFwdZ;
    let newVLateral = prevWorldVx * nRightX + prevWorldVz * nRightZ;

    let lateralBite = (frontGripSum * frontLoad * 0.45 + rearGripSum * rearLoad * 0.55) * 18.5;
    if (ctrl.handbrake) {
      lateralBite *= 0.28;
    } else if (this.driftAngleDeg > 14 && ctrl.throttle > 0.4) {
      lateralBite *= 0.60;
    }
    lateralBite *= 1.0 - this.hydroplaneLevel * 0.68;

    const maxLatCorrection = lateralBite * dt;
    if (Math.abs(newVLateral) <= maxLatCorrection) {
      newVLateral = 0;
    } else {
      newVLateral -= Math.sign(newVLateral) * maxLatCorrection;
    }

    this.vx = nFwdX * newVForward + nRightX * newVLateral;
    this.vz = nFwdZ * newVForward + nRightZ * newVLateral;

    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.resolveWorldCollisions(layout);

    const curLatG = (newVLateral - this.prevLateralSpeed) / Math.max(dt, 0.001);
    this.prevLateralSpeed = newVLateral;

    this.isDrifting = Math.abs(newVLateral) > 2.6 && Math.abs(newVForward) > 4.8;

    for (let i = 0; i < 4; i++) {
      const isRear = i >= 2;
      let slip = Math.min(1.4, Math.abs(newVLateral) / 8.2);
      if (isRear && ctrl.handbrake && speed > 3.5) slip = Math.max(slip, 1.0);
      if (isRear && ctrl.throttle > 0.8 && absFwd < 6.5) slip = Math.max(slip, 0.55);
      this.wheels[i].slipRatio = slip;

      const inWater = this.wheels[i].surface === 'puddle' && !weather.isIceMode;
      this.wheels[i].waterSpray = inWater ? Math.min(1, (speed / 15) * this.wheels[i].puddleDepth * 1.35) : 0;
    }

    if (this.isDrifting) {
      const driftRate = (Math.abs(newVLateral) * 22 + speed * 4.5) * weather.driftMultiplier;
      this.currentCombo += driftRate * dt;
      this.comboMultiplier = Math.min(5.0, this.comboMultiplier + dt * 0.20 * weather.driftMultiplier);
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.095);
      this.comboBankTimer = 2.2;
    } else if (this.currentCombo > 0) {
      this.comboBankTimer -= dt;
      if (this.comboBankTimer <= 0) {
        this.totalScore += Math.round(this.currentCombo * this.comboMultiplier);
        this.currentCombo = 0;
        this.comboMultiplier = 1.0;
      }
    }

    const targetRoll = Math.max(-0.10, Math.min(0.10, -newVLateral * 0.011 - curLatG * 0.0015));
    const targetPitch = Math.max(-0.07, Math.min(0.07, realLongG * 0.003));
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 11);
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, dt * 11);

    const springForce = -this.bodyHeave * 95.0 - this.heaveVel * 12.5;
    this.heaveVel += springForce * dt;
    this.bodyHeave += this.heaveVel * dt;

    // Залізний запобіжник проти будь-яких нескінченностей або NaN при подвійних затисканнях у кутах
    if (
      !Number.isFinite(this.x) ||
      !Number.isFinite(this.z) ||
      !Number.isFinite(this.vx) ||
      !Number.isFinite(this.vz) ||
      !Number.isFinite(this.yaw) ||
      !Number.isFinite(this.rpm)
    ) {
      this.reset(0.6, -2.5, 0);
    }
  }

  private resolveWorldCollisions(layout: CityDistrictLayout): void {
    const carRadius = 1.34;

    for (let i = 0; i < layout.buildings.length; i++) {
      const b = layout.buildings[i];
      const closestX = Math.max(b.minX, Math.min(this.x, b.maxX));
      const closestZ = Math.max(b.minZ, Math.min(this.z, b.maxZ));
      const dx = this.x - closestX;
      const dz = this.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < carRadius * carRadius) {
        const dist = Math.sqrt(distSq) || 0.0001;
        const nx = dx / dist;
        const nz = dz / dist;
        const penetration = carRadius - dist;

        this.x += nx * penetration;
        this.z += nz * penetration;

        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          this.vx -= nx * vn * 1.25;
          this.vz -= nz * vn * 1.25;
          this.vx *= 0.93;
          this.vz *= 0.93;

          const cross = nx * this.vz - nz * this.vx;
          this.yawRate += Math.max(-3.0, Math.min(3.0, cross * 0.06));

          if (impactSpeed > 7.5) {
            this.currentCombo = 0;
            this.comboMultiplier = 1.0;
          }

          this.collisionEvents.push({
            wx: closestX,
            wz: closestZ,
            nx,
            nz,
            impactSpeed,
            isScrape: impactSpeed < 5.5 && this.speedMs > 4.0,
          });
        }
      }
    }

    for (let i = 0; i < layout.parkedCars.length; i++) {
      const pc = layout.parkedCars[i];
      const dx = this.x - pc.x;
      const dz = this.z - pc.z;
      const minDist = carRadius + 1.28;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.001;
        const nx = dx / dist;
        const nz = dz / dist;
        this.x += nx * (minDist - dist);
        this.z += nz * (minDist - dist);
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          this.vx -= nx * vn * 1.38;
          this.vz -= nz * vn * 1.38;
          this.collisionEvents.push({
            wx: pc.x + nx * 1.2,
            wz: pc.z + nz * 1.2,
            nx,
            nz,
            impactSpeed,
            isScrape: impactSpeed < 5.0,
          });
        }
      }
    }

    const bound = layout.halfExtent - carRadius;
    if (Math.abs(this.x) > bound) {
      const sign = Math.sign(this.x);
      const impactSpeed = Math.abs(this.vx);
      this.x = sign * bound;
      if (this.vx * sign > 0) {
        this.vx *= -0.35;
        this.vz *= 0.92;
        this.collisionEvents.push({
          wx: sign * layout.halfExtent,
          wz: this.z,
          nx: -sign,
          nz: 0,
          impactSpeed,
          isScrape: impactSpeed < 5.5 && this.speedMs > 4.0,
        });
      }
    }
    if (Math.abs(this.z) > bound) {
      const sign = Math.sign(this.z);
      const impactSpeed = Math.abs(this.vz);
      this.z = sign * bound;
      if (this.vz * sign > 0) {
        this.vz *= -0.35;
        this.vx *= 0.92;
        this.collisionEvents.push({
          wx: this.x,
          wz: sign * layout.halfExtent,
          nx: 0,
          nz: -sign,
          impactSpeed,
          isScrape: impactSpeed < 5.5 && this.speedMs > 4.0,
        });
      }
    }
  }
}
