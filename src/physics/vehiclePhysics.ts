import { ControlState } from '../core/input';
import {
  CAR_CATALOG,
  CarSpec,
  createDefaultTuning,
  SUSPENSION_INFO,
  TuningConfig,
} from '../vehicles/carCatalog';
import {
  CityDistrictLayout,
  sampleWorldSurface,
  SPAWN_POSE,
  SurfaceKind,
} from '../world/cityLayout';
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

export class VehiclePhysics {
  public x = SPAWN_POSE.x;
  public y = 0;
  public z = SPAWN_POSE.z;
  public yaw = SPAWN_POSE.yaw;

  public vx = 0;
  public vy = 0;
  public vz = 0;
  public yawRate = 0;

  public isAirborne = false;
  public airTime = 0;
  public justLanded = false;
  public dominantBiome: SurfaceKind = 'asphalt_wet';

  public steerAngle = 0;
  public gear = 1;
  public rpm = 900;
  private shiftCooldown = 0;
  public justShifted = false;

  public turboBoost = 0;
  public justTriggeredFlutter = false;
  public backfireTimer = 0;
  private flutterCooldown = 0;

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

  public tuning: TuningConfig = createDefaultTuning(1);
  public spec: CarSpec = CAR_CATALOG[1];

  public wheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry] = [
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
    { wx: 0, wz: 0, surface: 'asphalt_wet', puddleDepth: 0, slipRatio: 0, waterSpray: 0 },
  ];

  public collisionEvents: CollisionEvent[] = [];

  constructor(initialTuning?: TuningConfig) {
    if (initialTuning) {
      this.applyTuning(initialTuning);
    }
  }

  public applyTuning(t: TuningConfig): void {
    this.tuning = { ...t };
    this.spec = CAR_CATALOG[t.carIndex] ?? CAR_CATALOG[0];
  }

  reset(x = SPAWN_POSE.x, z = SPAWN_POSE.z, yaw = SPAWN_POSE.yaw): void {
    this.x = x;
    this.y = 0;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yawRate = 0;
    this.isAirborne = false;
    this.airTime = 0;
    this.justLanded = false;
    this.steerAngle = 0;
    this.gear = 1;
    this.rpm = 900;
    this.turboBoost = 0;
    this.backfireTimer = 0;
    this.hydroplaneLevel = 0;
    this.rearTireHeat = 0;
    this.currentCombo = 0;
    this.comboMultiplier = 1.0;
    this.bodyRoll = 0;
    this.bodyPitch = 0;
    this.bodyHeave = 0;
    this.heaveVel = 0;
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
    this.justTriggeredFlutter = false;
    this.justLanded = false;
    if (this.backfireTimer > 0) this.backfireTimer = Math.max(0, this.backfireTimer - dt);
    if (this.flutterCooldown > 0) this.flutterCooldown = Math.max(0, this.flutterCooldown - dt);

    const spec = this.spec;
    const susp = SUSPENSION_INFO[this.tuning.suspension];
    const engineLvl = this.tuning.engineLevel;
    const aeroStage = this.tuning.aeroStage;

    const engineSpeedMult = 1.0 + (engineLvl - 1) * 0.122;
    const engineTorqueMult = 1.0 + (engineLvl - 1) * 0.155;
    const tireOffroadMult =
      tires.id === 'winter_stud' ? 1.16 : tires.id === 'wet_tread' ? 1.06 : tires.id === 'all_season' ? 1.02 : 0.88;
    const offroadFactor = Math.min(1.30, spec.offroadRetention * susp.offroadBonus * tireOffroadMult);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let vForward = this.vx * fwdX + this.vz * fwdZ;
    let vLateral = this.vx * rightX + this.vz * rightZ;
    const speed = Math.hypot(vForward, vLateral);

    const halfTrack = spec.width * 0.47;
    const halfWb = spec.length * 0.31;
    const wheelOffsets: [number, number][] = [
      [-halfTrack, halfWb],
      [halfTrack, halfWb],
      [-halfTrack, -halfWb],
      [halfTrack, -halfWb],
    ];

    let frontGripSum = 0;
    let rearGripSum = 0;
    let puddleSubmersion = 0;
    let leftWater = 0;
    let rightWater = 0;
    let curbBump = 0;
    let mudWheels = 0;
    let sandWheels = 0;
    let dirtWheels = 0;
    let grassWheels = 0;

    for (let i = 0; i < 4; i++) {
      const [ox, oz] = wheelOffsets[i];
      const wx = this.x + rightX * ox + fwdX * oz;
      const wz = this.z + rightZ * ox + fwdZ * oz;
      const prevOnSidewalk = this.wheels[i].surface === 'sidewalk' || this.wheels[i].surface === 'snow_verge';
      const sample = sampleWorldSurface(wx, wz, layout, weather);

      if (!this.isAirborne && sample.onSidewalk && !prevOnSidewalk && speed > 3.5) {
        curbBump = Math.max(curbBump, Math.min(1, speed / 22));
      }

      let wheelGrip = weather.baseGrip;
      if (sample.kind === 'asphalt_dry') {
        wheelGrip *= tires.dryGripMult * susp.tarmacBonus;
      } else if (sample.kind === 'asphalt_wet') {
        wheelGrip *= tires.wetGripMult * susp.tarmacBonus;
      } else if (sample.kind === 'puddle') {
        const mix = sample.puddleDepth;
        const puddleG = weather.puddleGrip * tires.wetGripMult * (0.85 + offroadFactor * 0.25);
        wheelGrip = wheelGrip * tires.wetGripMult * (1 - mix) + puddleG * mix;
        if (!this.isAirborne) {
          puddleSubmersion += mix * 0.25;
          if (i === 0 || i === 2) leftWater += mix * 0.5;
          else rightWater += mix * 0.5;
        }
      } else if (sample.kind === 'black_ice') {
        const mix = sample.puddleDepth;
        const iceG = weather.puddleGrip * tires.iceGripMult;
        wheelGrip = wheelGrip * (1 - mix) + iceG * mix;
        if (!this.isAirborne) puddleSubmersion += mix * 0.22;
      } else if (sample.kind === 'golf_fairway') {
        wheelGrip = 0.78 + offroadFactor * 0.19;
        grassWheels++;
      } else if (sample.kind === 'forest_dirt') {
        wheelGrip = 0.75 + offroadFactor * 0.24;
        dirtWheels++;
      } else if (sample.kind === 'sand_bunker') {
        wheelGrip = 0.56 + offroadFactor * 0.30;
        sandWheels++;
      } else if (sample.kind === 'swamp_mud') {
        wheelGrip = 0.48 + offroadFactor * 0.36;
        mudWheels++;
      } else if (sample.kind === 'snow_verge') {
        wheelGrip = (0.50 + offroadFactor * 0.28) * tires.iceGripMult;
      } else if (sample.kind === 'sidewalk') {
        wheelGrip = 0.82 + offroadFactor * 0.14;
      }

      if (i < 2) frontGripSum += wheelGrip * 0.5;
      else rearGripSum += wheelGrip * 0.5;

      this.wheels[i].wx = wx;
      this.wheels[i].wz = wz;
      this.wheels[i].surface = sample.kind;
      this.wheels[i].puddleDepth = sample.puddleDepth;
    }

    if (mudWheels >= 2 && !this.isAirborne) this.dominantBiome = 'swamp_mud';
    else if (sandWheels >= 2 && !this.isAirborne) this.dominantBiome = 'sand_bunker';
    else if (dirtWheels >= 2 && !this.isAirborne) this.dominantBiome = 'forest_dirt';
    else if (grassWheels >= 2 && !this.isAirborne) this.dominantBiome = 'golf_fairway';
    else this.dominantBiome = this.wheels[2].surface;

    const aeroDownforce = 1.0 + aeroStage * 0.055 * Math.min(1.5, speed / 26);
    frontGripSum *= aeroDownforce;
    rearGripSum *= aeroDownforce;

    if (curbBump > 0 && !this.isAirborne) {
      this.heaveVel += (curbBump * 1.6) / susp.rollStiffness;
    }

    const hydroResist = tires.hydroplaneResist * (0.85 + offroadFactor * 0.35);
    const hydroSpeedThreshold = 13.5 * hydroResist;
    let targetHydro = 0;
    if (!this.isAirborne && !weather.isIceMode && puddleSubmersion > 0.12 && speed > hydroSpeedThreshold) {
      const overSpeed = Math.min(1.3, (speed - hydroSpeedThreshold) / 13.0);
      targetHydro = Math.min(1, puddleSubmersion * overSpeed * weather.hydroplaneSeverity * 1.35);
    } else if (!this.isAirborne && weather.isIceMode && puddleSubmersion > 0.15 && speed > 7.5) {
      targetHydro = Math.min(1, (puddleSubmersion * 1.15) / Math.max(0.65, tires.iceGripMult));
    }

    const hydroLerp = targetHydro > this.hydroplaneLevel ? 10.5 : 4.5;
    this.hydroplaneLevel += (targetHydro - this.hydroplaneLevel) * Math.min(1, dt * hydroLerp);

    if (!this.isAirborne && !weather.isIceMode && speed > 10 && Math.abs(rightWater - leftWater) > 0.18) {
      const waterPull = ((rightWater - leftWater) * (speed / 26) * 1.1) / (spec.massKg / 1250);
      this.yawRate -= waterPull * dt;
    }

    const absSlipAngle = Math.atan2(Math.abs(vLateral), Math.max(1.8, Math.abs(vForward)));
    this.driftAngleDeg = (absSlipAngle * 180) / Math.PI;
    if (!this.isAirborne && weather.wetness < 0.15 && this.driftAngleDeg > 18 && speed > 9 && grassWheels === 0 && mudWheels === 0) {
      this.rearTireHeat = Math.min(1, this.rearTireHeat + dt * 0.12);
    } else {
      this.rearTireHeat = Math.max(0, this.rearTireHeat - dt * (weather.wetness > 0.4 || mudWheels > 0 ? 0.45 : 0.18));
    }
    rearGripSum *= 1.0 - this.rearTireHeat * 0.15;

    const topMaxMs = spec.baseMaxSpeedMs * engineSpeedMult;
    const gearRatios = [0.28, 0.47, 0.66, 0.84, 1.0];
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const absFwd = Math.abs(vForward);

    if (this.shiftCooldown <= 0 && !this.isAirborne) {
      const curGearMax = topMaxMs * gearRatios[this.gear - 1];
      const prevGearMax = this.gear > 1 ? topMaxMs * gearRatios[this.gear - 2] : 0;
      if (this.gear < 5 && absFwd > curGearMax * 0.91 && ctrl.throttle > 0.3) {
        this.gear++;
        this.shiftCooldown = 0.24;
        this.justShifted = true;
        if (engineLvl >= 3) this.backfireTimer = 0.08;
      } else if (this.gear > 1 && absFwd < prevGearMax * 0.73) {
        this.gear--;
        this.shiftCooldown = 0.18;
      }
    }

    const gearCap = topMaxMs * gearRatios[this.gear - 1];
    const targetRpm = 900 + Math.min(1.06, absFwd / Math.max(4, gearCap)) * 6200 + ctrl.throttle * (this.isAirborne ? 1100 : 420);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 13);

    if (engineLvl >= 2) {
      if (ctrl.throttle > 0.5 && absFwd > 6 && !ctrl.handbrake) {
        const boostRate = 0.55 + engineLvl * 0.18;
        this.turboBoost = Math.min(1, this.turboBoost + dt * boostRate);
      } else {
        if (this.turboBoost > 0.52 && this.flutterCooldown <= 0 && absFwd > 8) {
          this.justTriggeredFlutter = true;
          this.flutterCooldown = 0.65;
          if (engineLvl >= 3) this.backfireTimer = 0.095;
        }
        this.turboBoost = Math.max(0, this.turboBoost - dt * 2.4);
      }
    } else {
      this.turboBoost = 0;
    }

    this.isBoosting = ctrl.nitro && this.nitroCharge > 0.03 && ctrl.throttle > 0.1;
    if (this.isBoosting) {
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.27);
    } else if (absFwd > 10) {
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.02);
    }

    // Природне обмеження максималки на глибокому піску й у болоті (якщо авто не в польоті й не Ралі / 4x4!)
    let biomeTopCapMult = 1.0;
    if (!this.isAirborne) {
      if (mudWheels >= 2) {
        // Сламнутий стріт = ~52% швидкості в болоті; Ралі +7 см / Baja 4x4 = до 92%!
        biomeTopCapMult = Math.min(0.93, 0.36 + offroadFactor * 0.46);
      } else if (sandWheels >= 2) {
        biomeTopCapMult = Math.min(0.95, 0.48 + offroadFactor * 0.38);
      } else if (dirtWheels >= 2) {
        biomeTopCapMult = Math.min(1.0, 0.76 + offroadFactor * 0.22);
      } else if (grassWheels >= 2) {
        biomeTopCapMult = Math.min(1.0, 0.84 + offroadFactor * 0.16);
      }
    }

    const maxSpeedMs = (this.isBoosting ? topMaxMs * 1.22 : topMaxMs) * biomeTopCapMult;
    const tractionGrip = this.isAirborne
      ? 0.08
      : (frontGripSum * 0.35 + rearGripSum * 0.65) * (1 - this.hydroplaneLevel * 0.44);
    let longAccel = 0;

    if (!this.isAirborne) {
      if (ctrl.throttle > 0) {
        if (vForward >= -0.4) {
          const speedRatio = Math.max(0, Math.min(1.2, vForward / Math.max(4, maxSpeedMs)));
          const torqueFactor = Math.max(0.04, 1.0 - Math.pow(Math.min(1, speedRatio), 1.65) * 0.88);
          const turboKick = 1.0 + this.turboBoost * (engineLvl - 1) * 0.05;
          const boostBonus = this.isBoosting ? 7.2 : 0;
          longAccel +=
            (spec.baseAccel * engineTorqueMult * turboKick * torqueFactor * Math.min(1.15, tractionGrip) + boostBonus) *
            ctrl.throttle;
        } else {
          longAccel += 19.0 * ctrl.throttle;
        }
      }

      if (ctrl.brake > 0) {
        if (vForward > 0.9) {
          longAccel -= 19.5 * Math.min(1.12, frontGripSum) * (1 - this.hydroplaneLevel * 0.48) * ctrl.brake;
        } else {
          const revCap = 9.0;
          if (vForward > -revCap) {
            longAccel -= 7.2 * ctrl.brake;
          }
        }
      }

      if (ctrl.handbrake && Math.abs(vForward) > 0.6) {
        longAccel -= Math.sign(vForward) * 6.8 * rearGripSum;
      }
    }

    // Опір кочення в залежності від біома (болото й пісок відчутно в'язкі для низької підвіски!)
    const mudDrag = !this.isAirborne && mudWheels > 0 ? (mudWheels * 0.25) * 7.8 * Math.max(0.14, 1.38 - offroadFactor * 0.94) : 0;
    const sandDrag = !this.isAirborne && sandWheels > 0 ? (sandWheels * 0.25) * 5.2 * Math.max(0.18, 1.32 - offroadFactor * 0.86) : 0;
    const grassDirtDrag =
      !this.isAirborne && (grassWheels > 0 || dirtWheels > 0)
        ? ((grassWheels * 0.6 + dirtWheels * 0.9) * 0.25) * 1.45 * Math.max(0.22, 1.22 - offroadFactor * 0.72)
        : 0;

    const rollingDrag = this.isAirborne
      ? 0.12
      : 0.68 + mudDrag + sandDrag + grassDirtDrag + (puddleSubmersion > 0.3 && !weather.isIceMode ? 1.2 * (1.2 - offroadFactor * 0.5) : 0);
    const aeroDrag = 0.0050 * vForward * Math.abs(vForward);

    vForward += (longAccel - Math.sign(vForward) * rollingDrag - aeroDrag) * dt;
    if (!this.isAirborne && ctrl.throttle === 0 && ctrl.brake === 0 && Math.abs(vForward) < 0.14) {
      vForward = 0;
    }

    const realLongG = (vForward - this.prevForwardSpeed) / Math.max(dt, 0.001);
    this.prevForwardSpeed = vForward;
    const weightShiftForward = Math.max(-0.26, Math.min(0.30, -realLongG * 0.019));
    const frontLoad = 1.0 + weightShiftForward;
    const rearLoad = 1.0 - weightShiftForward;

    const speedSteerLimit = 1.0 / (1.0 + Math.abs(vForward) * 0.028);
    const maxSteerRad = 0.58 * (0.44 + 0.56 * speedSteerLimit);
    const targetSteer = ctrl.steer * maxSteerRad;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 12.5);

    const hydroSteerPenalty = weather.isIceMode
      ? 1.0 - this.hydroplaneLevel * 0.45
      : 1.0 - this.hydroplaneLevel * 0.62;

    const moveFactor = Math.min(1, Math.abs(vForward) / 2.6);
    const reverseSign = vForward >= -0.2 ? 1 : -1;
    const airSteerScale = this.isAirborne ? 0.18 : 1.0;

    const baseTurnRate =
      (-this.steerAngle * spec.turnAgility * susp.tarmacBonus * moveFactor * reverseSign * airSteerScale) *
      Math.min(1.25, frontGripSum * frontLoad) *
      hydroSteerPenalty;

    let driftYawBoost = 0;
    if (!this.isAirborne) {
      if (ctrl.handbrake && Math.abs(vForward) > 4.5 && Math.abs(ctrl.steer) > 0.05) {
        driftYawBoost = -ctrl.steer * 1.28 * spec.driftStability * reverseSign;
      } else if (ctrl.throttle > 0.5 && this.driftAngleDeg > 11 && Math.abs(ctrl.steer) > 0.05 && vForward > 5.5) {
        driftYawBoost = -ctrl.steer * 0.48 * spec.driftStability;
      }
    }

    const targetYawRate = baseTurnRate + driftYawBoost;
    const yawResponsiveness = this.isAirborne
      ? 2.2
      : ctrl.handbrake
        ? 7.4
        : 10.2 * Math.max(0.35, frontGripSum * hydroSteerPenalty);
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * yawResponsiveness);
    if (Math.abs(ctrl.steer) < 0.05 && !ctrl.handbrake) {
      this.yawRate *= Math.max(0, 1 - dt * (this.isAirborne ? 1.8 : 6.0));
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

    if (!this.isAirborne) {
      let lateralBite = (frontGripSum * frontLoad * 0.45 + rearGripSum * rearLoad * 0.55) * 19.0;
      if (ctrl.handbrake) {
        lateralBite *= 0.27;
      } else if (this.driftAngleDeg > 13 && ctrl.throttle > 0.4) {
        lateralBite *= spec.id === 's15' ? 0.52 : spec.id === 'charger' ? 0.56 : 0.64;
      }
      lateralBite *= 1.0 - this.hydroplaneLevel * 0.68;

      const maxLatCorrection = lateralBite * dt;
      if (Math.abs(newVLateral) <= maxLatCorrection) {
        newVLateral = 0;
      } else {
        newVLateral -= Math.sign(newVLateral) * maxLatCorrection;
      }
    }

    this.vx = nFwdX * newVForward + nRightX * newVLateral;
    this.vz = nFwdZ * newVForward + nRightZ * newVLateral;

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // 3D-ТРАМПЛІНИ ТА ПОЛІТ У ПОВІТРІ!
    let rampHeightUnderCar = 0;
    let rampSlopePitch = 0;
    for (let ri = 0; ri < layout.ramps.length; ri++) {
      const r = layout.ramps[ri];
      const rSin = Math.sin(r.yaw);
      const rCos = Math.cos(r.yaw);
      const rFwdX = -rSin;
      const rFwdZ = -rCos;
      const rRightX = rCos;
      const rRightZ = -rSin;

      const dx = this.x - r.x;
      const dz = this.z - r.z;
      const along = dx * rFwdX + dz * rFwdZ;
      const across = dx * rRightX + dz * rRightZ;

      if (Math.abs(across) <= r.width * 0.52 && Math.abs(along) <= r.length * 0.52) {
        if (r.id === 'golf_pond_bridge_jump') {
          // Двосторонній арковий міст-трамплін через ставок гольф-клубу!
          const u = Math.max(0, Math.min(1, (along + r.length * 0.5) / r.length));
          const h = Math.sin(u * Math.PI) * r.height;
          if (h > rampHeightUnderCar) {
            rampHeightUnderCar = h;
            const vAlong = this.vx * rFwdX + this.vz * rFwdZ;
            const dhDu = Math.cos(u * Math.PI) * Math.PI * (r.height / r.length);
            if (this.y <= h + 0.14 && Math.abs(vAlong) > 4.0) {
              const launchVy = vAlong * dhDu * 1.15;
              if (launchVy > this.vy) this.vy = launchVy;
            }
            rampSlopePitch = -dhDu * Math.sign(vAlong || 1) * 0.7;
          }
        } else {
          // Класичний клиноподібний трамплін
          const u = Math.max(0, Math.min(1, (along + r.length * 0.5) / r.length));
          const h = u * r.height;
          if (h > rampHeightUnderCar) {
            rampHeightUnderCar = h;
            const vAlong = this.vx * rFwdX + this.vz * rFwdZ;
            if (vAlong > 3.5 && this.y <= h + 0.15) {
              const slope = r.height / r.length;
              this.vy = Math.max(this.vy, vAlong * slope * 1.24);
              rampSlopePitch = -Math.atan2(r.height, r.length) * 0.85;
            }
          }
        }
      }
    }

    if (this.y > rampHeightUnderCar + 0.03 || this.vy > 0.35) {
      this.vy -= 20.5 * dt;
      this.y += this.vy * dt;
      if (this.y > rampHeightUnderCar + 0.06) {
        this.isAirborne = true;
        this.airTime += dt;
      } else {
        this.y = rampHeightUnderCar;
        if (this.isAirborne && this.airTime > 0.18) {
          this.justLanded = true;
          this.heaveVel = -Math.min(3.4, Math.abs(this.vy) * 0.32);
          this.currentCombo += Math.round(95 + this.airTime * 210);
          this.comboMultiplier = Math.min(5.0, this.comboMultiplier + 0.35);
          this.comboBankTimer = 2.4;
        }
        this.vy = 0;
        this.isAirborne = false;
        this.airTime = 0;
      }
    } else {
      this.y = rampHeightUnderCar;
      this.vy = 0;
      this.isAirborne = false;
      this.airTime = 0;
    }

    this.resolveWorldCollisions(layout);

    const curLatG = (newVLateral - this.prevLateralSpeed) / Math.max(dt, 0.001);
    this.prevLateralSpeed = newVLateral;

    this.isDrifting = !this.isAirborne && Math.abs(newVLateral) > 2.6 && Math.abs(newVForward) > 4.6;

    for (let i = 0; i < 4; i++) {
      const isRear = i >= 2;
      let slip = this.isAirborne ? 0 : Math.min(1.4, Math.abs(newVLateral) / 8.0);
      if (!this.isAirborne && isRear && ctrl.handbrake && speed > 3.5) slip = Math.max(slip, 1.0);
      if (!this.isAirborne && isRear && ctrl.throttle > 0.7 && (mudWheels > 0 || sandWheels > 0)) {
        slip = Math.max(slip, 0.72);
      }
      if (!this.isAirborne && isRear && ctrl.throttle > 0.8 && absFwd < 6.5) {
        slip = Math.max(slip, 0.55 * engineTorqueMult * 0.8);
      }
      this.wheels[i].slipRatio = slip;

      const inWater = !this.isAirborne && this.wheels[i].surface === 'puddle' && !weather.isIceMode;
      this.wheels[i].waterSpray = inWater ? Math.min(1, (speed / 15) * this.wheels[i].puddleDepth * 1.35) : 0;
    }

    if (this.isAirborne && speed > 7) {
      this.currentCombo += (55 + speed * 2.5) * dt;
      this.comboBankTimer = 2.4;
    } else if (this.isDrifting) {
      const s15Bonus = spec.id === 's15' ? 1.25 : 1.0;
      const driftRate = (Math.abs(newVLateral) * 22 + speed * 4.5) * weather.driftMultiplier * s15Bonus;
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

    const rollScale = 1.0 / susp.rollStiffness;
    const targetRoll = this.isAirborne
      ? this.bodyRoll * 0.96
      : Math.max(-0.11, Math.min(0.11, (-newVLateral * 0.010 - curLatG * 0.0014) * rollScale));
    const airPitch = this.isAirborne ? Math.max(-0.24, Math.min(0.24, -this.vy * 0.022)) : rampSlopePitch;
    const targetPitch = this.isAirborne
      ? airPitch
      : rampSlopePitch !== 0
        ? rampSlopePitch
        : Math.max(-0.075, Math.min(0.075, realLongG * 0.0028 * rollScale));

    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 11);
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, dt * 11);

    const springForce = -this.bodyHeave * 95.0 - this.heaveVel * 12.5;
    this.heaveVel += springForce * dt;
    this.bodyHeave += this.heaveVel * dt;

    if (
      !Number.isFinite(this.x) ||
      !Number.isFinite(this.y) ||
      !Number.isFinite(this.z) ||
      !Number.isFinite(this.vx) ||
      !Number.isFinite(this.vz) ||
      !Number.isFinite(this.yaw) ||
      !Number.isFinite(this.rpm)
    ) {
      this.reset();
    }
  }

  private resolveWorldCollisions(layout: CityDistrictLayout): void {
    const carRadius = Math.max(1.25, this.spec.width * 0.64);
    const armorRetain = Math.min(0.97, 0.90 + this.spec.ramPower * 0.035);

    // 1. Орієнтовані будівлі (OBB колізія без застрягань!)
    for (let i = 0; i < layout.buildings.length; i++) {
      const b = layout.buildings[i];
      const dx = this.x - b.cx;
      const dz = this.z - b.cz;
      const maxCheck = b.halfW + b.halfD + carRadius + 2;
      if (Math.abs(dx) > maxCheck || Math.abs(dz) > maxCheck) continue;

      const c = Math.cos(-b.yaw);
      const s = Math.sin(-b.yaw);
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;

      const clX = Math.max(-b.halfW, Math.min(lx, b.halfW));
      const clZ = Math.max(-b.halfD, Math.min(lz, b.halfD));
      const ldx = lx - clX;
      const ldz = lz - clZ;
      const distSq = ldx * ldx + ldz * ldz;

      if (distSq < carRadius * carRadius) {
        let lnx = 0;
        let lnz = 1;
        let penetration = 0;

        if (distSq > 0.00001) {
          const dist = Math.sqrt(distSq);
          lnx = ldx / dist;
          lnz = ldz / dist;
          penetration = carRadius - dist;
        } else {
          // Якщо центр авто опинився глибше межі — виштовхуємо до найближчої грані
          const penX = b.halfW - Math.abs(lx);
          const penZ = b.halfD - Math.abs(lz);
          if (penX < penZ) {
            lnx = lx >= 0 ? 1 : -1;
            lnz = 0;
            penetration = penX + carRadius;
          } else {
            lnx = 0;
            lnz = lz >= 0 ? 1 : -1;
            penetration = penZ + carRadius;
          }
        }

        const wc = Math.cos(b.yaw);
        const ws = Math.sin(b.yaw);
        const nx = lnx * wc + lnz * ws;
        const nz = -lnx * ws + lnz * wc;
        const hitX = b.cx + clX * wc + clZ * ws;
        const hitZ = b.cz - clX * ws + clZ * wc;

        this.x += nx * penetration;
        this.z += nz * penetration;

        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          this.vx -= nx * vn * 1.22;
          this.vz -= nz * vn * 1.22;
          this.vx *= armorRetain;
          this.vz *= armorRetain;

          const cross = nx * this.vz - nz * this.vx;
          this.yawRate += Math.max(-2.8, Math.min(2.8, cross * 0.055));

          if (impactSpeed > 8.0) {
            this.currentCombo = 0;
            this.comboMultiplier = 1.0;
          }

          this.collisionEvents.push({
            wx: hitX,
            wz: hitZ,
            nx,
            nz,
            impactSpeed,
            isScrape: impactSpeed < 5.5 && this.speedMs > 4.0,
          });
        }
      }
    }

    // 2. Стовбури великих сосен та осінніх дерев (м'яке ковзне відштовхування!)
    if (this.y < 1.8) {
      for (let i = 0; i < layout.trees.length; i++) {
        const tr = layout.trees[i];
        const dx = this.x - tr.x;
        const dz = this.z - tr.z;
        const minDist = carRadius + tr.colliderRadius;
        if (Math.abs(dx) > minDist || Math.abs(dz) > minDist) continue;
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
            this.vx -= nx * vn * 1.28;
            this.vz -= nz * vn * 1.28;
            this.vx *= armorRetain;
            this.vz *= armorRetain;
            this.collisionEvents.push({
              wx: tr.x + nx * tr.colliderRadius,
              wz: tr.z + nz * tr.colliderRadius,
              nx,
              nz,
              impactSpeed,
              isScrape: impactSpeed < 5.0,
            });
          }
        }
      }
    }

    // 3. Припарковані авто
    for (let i = 0; i < layout.parkedCars.length; i++) {
      const pc = layout.parkedCars[i];
      const dx = this.x - pc.x;
      const dz = this.z - pc.z;
      const minDist = carRadius + 1.35;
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
          const bounce = 1.38 / Math.max(0.85, this.spec.ramPower * 0.8);
          this.vx -= nx * vn * bounce;
          this.vz -= nz * vn * bounce;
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

    // 4. Межа регіону
    const bound = layout.halfExtent - carRadius - 2;
    if (Math.abs(this.x) > bound) {
      const sign = Math.sign(this.x);
      const impactSpeed = Math.abs(this.vx);
      this.x = sign * bound;
      if (this.vx * sign > 0) {
        this.vx *= -0.35;
        this.vz *= armorRetain;
        this.collisionEvents.push({
          wx: sign * bound,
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
        this.vx *= armorRetain;
        this.collisionEvents.push({
          wx: this.x,
          wz: sign * bound,
          nx: 0,
          nz: -sign,
          impactSpeed,
          isScrape: impactSpeed < 5.5 && this.speedMs > 4.0,
        });
      }
    }
  }
}
