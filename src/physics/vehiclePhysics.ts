import { ControlState } from '../core/input';
import {
  CAR_CATALOG,
  CarSpec,
  createDefaultTuning,
  SUSPENSION_INFO,
  TuningConfig,
} from '../vehicles/carCatalog';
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

  // Турбонаддув і простріли вихлопу (Tokyo Drift / F&F відчуття!)
  public turboBoost = 0; // 0..1 тиск турбіни
  public justTriggeredFlutter = false; // сигнал для звуку stu-tu-tu при скиданні газу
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
    this.turboBoost = 0;
    this.backfireTimer = 0;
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
    this.justTriggeredFlutter = false;
    if (this.backfireTimer > 0) this.backfireTimer = Math.max(0, this.backfireTimer - dt);
    if (this.flutterCooldown > 0) this.flutterCooldown = Math.max(0, this.flutterCooldown - dt);

    const spec = this.spec;
    const susp = SUSPENSION_INFO[this.tuning.suspension];
    const engineLvl = this.tuning.engineLevel; // 1..5
    const aeroStage = this.tuning.aeroStage; // 0..3

    // Множники прокачки двигуна (кожен рівень дає чітко відчутний приріст тяги й максималки!)
    const engineSpeedMult = 1.0 + (engineLvl - 1) * 0.122; // Lvl 1 = 1.0x, Lvl 5 = +49% максималки!
    const engineTorqueMult = 1.0 + (engineLvl - 1) * 0.155; // Lvl 5 = +62% прискорення!
    const offroadFactor = Math.min(1.15, spec.offroadRetention * susp.offroadBonus);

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

    for (let i = 0; i < 4; i++) {
      const [ox, oz] = wheelOffsets[i];
      const wx = this.x + rightX * ox + fwdX * oz;
      const wz = this.z + rightZ * ox + fwdZ * oz;
      const prevOnSidewalk = this.wheels[i].surface === 'sidewalk' || this.wheels[i].surface === 'snow_verge';
      const sample = sampleWorldSurface(wx, wz, layout, weather);

      if (sample.onSidewalk && !prevOnSidewalk && speed > 3.5) {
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
        puddleSubmersion += mix * 0.25;
        if (i === 0 || i === 2) leftWater += mix * 0.5;
        else rightWater += mix * 0.5;
      } else if (sample.kind === 'black_ice') {
        const mix = sample.puddleDepth;
        const iceG = weather.puddleGrip * tires.iceGripMult;
        wheelGrip = wheelGrip * (1 - mix) + iceG * mix;
        puddleSubmersion += mix * 0.22;
      } else if (sample.kind === 'snow_verge') {
        wheelGrip = (0.48 + offroadFactor * 0.28) * tires.iceGripMult;
      } else if (sample.kind === 'sidewalk') {
        wheelGrip = 0.80 + offroadFactor * 0.14;
      }

      if (i < 2) frontGripSum += wheelGrip * 0.5;
      else rearGripSum += wheelGrip * 0.5;

      this.wheels[i].wx = wx;
      this.wheels[i].wz = wz;
      this.wheels[i].surface = sample.kind;
      this.wheels[i].puddleDepth = sample.puddleDepth;
    }

    // Аеродинамічний притиск від обвісу й спойлера на високих швидкостях!
    const aeroDownforce = 1.0 + aeroStage * 0.055 * Math.min(1.5, speed / 26);
    frontGripSum *= aeroDownforce;
    rearGripSum *= aeroDownforce;

    if (curbBump > 0) {
      this.heaveVel += (curbBump * 1.6) / susp.rollStiffness;
    }

    // Аквапланування (важкий Raid 4x4 з високим кліренсом значно стійкіший у глибокій воді!)
    const hydroResist = tires.hydroplaneResist * (0.85 + offroadFactor * 0.35);
    const hydroSpeedThreshold = 13.5 * hydroResist;
    let targetHydro = 0;
    if (!weather.isIceMode && puddleSubmersion > 0.12 && speed > hydroSpeedThreshold) {
      const overSpeed = Math.min(1.3, (speed - hydroSpeedThreshold) / 13.0);
      targetHydro = Math.min(1, puddleSubmersion * overSpeed * weather.hydroplaneSeverity * 1.35);
    } else if (weather.isIceMode && puddleSubmersion > 0.15 && speed > 7.5) {
      targetHydro = Math.min(1, (puddleSubmersion * 1.15) / Math.max(0.65, tires.iceGripMult));
    }

    const hydroLerp = targetHydro > this.hydroplaneLevel ? 10.5 : 4.5;
    this.hydroplaneLevel += (targetHydro - this.hydroplaneLevel) * Math.min(1, dt * hydroLerp);

    if (!weather.isIceMode && speed > 10 && Math.abs(rightWater - leftWater) > 0.18) {
      const waterPull = ((rightWater - leftWater) * (speed / 26) * 1.1) / (spec.massKg / 1250);
      this.yawRate -= waterPull * dt;
    }

    const absSlipAngle = Math.atan2(Math.abs(vLateral), Math.max(1.8, Math.abs(vForward)));
    this.driftAngleDeg = (absSlipAngle * 180) / Math.PI;
    if (weather.wetness < 0.15 && this.driftAngleDeg > 18 && speed > 9) {
      this.rearTireHeat = Math.min(1, this.rearTireHeat + dt * 0.12);
    } else {
      this.rearTireHeat = Math.max(0, this.rearTireHeat - dt * (weather.wetness > 0.4 ? 0.45 : 0.18));
    }
    rearGripSum *= 1.0 - this.rearTireHeat * 0.15;

    // 5-ступенева КПП адаптована під максималку конкретного авто і рівень Двигуна!
    const topMaxMs = spec.baseMaxSpeedMs * engineSpeedMult;
    const gearRatios = [0.28, 0.47, 0.66, 0.84, 1.0];
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const absFwd = Math.abs(vForward);

    if (this.shiftCooldown <= 0) {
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
    const targetRpm = 900 + Math.min(1.06, absFwd / Math.max(4, gearCap)) * 6200 + ctrl.throttle * 420;
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 13);

    // Турбонаддув та фірмовий клапан скидання тиску (stu-tu-tu при вході в дрифт або скиданні газу!)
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

    // Нітро
    this.isBoosting = ctrl.nitro && this.nitroCharge > 0.03 && ctrl.throttle > 0.1;
    if (this.isBoosting) {
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.27);
    } else if (absFwd > 10) {
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.02);
    }

    const maxSpeedMs = this.isBoosting ? topMaxMs * 1.22 : topMaxMs;
    const tractionGrip = (frontGripSum * 0.35 + rearGripSum * 0.65) * (1 - this.hydroplaneLevel * 0.44);
    let longAccel = 0;

    if (ctrl.throttle > 0) {
      if (vForward >= -0.4) {
        const speedRatio = Math.max(0, Math.min(1, vForward / maxSpeedMs));
        const torqueFactor = Math.max(0.05, 1.0 - Math.pow(speedRatio, 1.65) * 0.88);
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

    const onSnowVerge =
      this.wheels[0].surface === 'snow_verge' ||
      this.wheels[1].surface === 'snow_verge' ||
      this.wheels[2].surface === 'snow_verge' ||
      this.wheels[3].surface === 'snow_verge';
    const vergePenalty = onSnowVerge ? 3.8 * (1.25 - offroadFactor * 0.65) : 0;
    const rollingDrag = 0.70 + vergePenalty + (puddleSubmersion > 0.3 && !weather.isIceMode ? 1.3 * (1.2 - offroadFactor * 0.5) : 0);
    const aeroDrag = 0.0052 * vForward * Math.abs(vForward);
    vForward += (longAccel - Math.sign(vForward) * rollingDrag - aeroDrag) * dt;
    if (ctrl.throttle === 0 && ctrl.brake === 0 && Math.abs(vForward) < 0.14) {
      vForward = 0;
    }

    const realLongG = (vForward - this.prevForwardSpeed) / Math.max(dt, 0.001);
    this.prevForwardSpeed = vForward;
    const weightShiftForward = Math.max(-0.26, Math.min(0.30, -realLongG * 0.019));
    const frontLoad = 1.0 + weightShiftForward;
    const rearLoad = 1.0 - weightShiftForward;

    // Гострота керма й стабільність у заносі залежать від класу авто (AE86 гострий, S15 тримає широкий дрифт, Charger важкий!)
    const speedSteerLimit = 1.0 / (1.0 + Math.abs(vForward) * 0.028);
    const maxSteerRad = 0.58 * (0.44 + 0.56 * speedSteerLimit);
    const targetSteer = ctrl.steer * maxSteerRad;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 12.5);

    const hydroSteerPenalty = weather.isIceMode
      ? 1.0 - this.hydroplaneLevel * 0.45
      : 1.0 - this.hydroplaneLevel * 0.62;

    const moveFactor = Math.min(1, Math.abs(vForward) / 2.6);
    const reverseSign = vForward >= -0.2 ? 1 : -1;

    const baseTurnRate =
      (-this.steerAngle * spec.turnAgility * susp.tarmacBonus * moveFactor * reverseSign) *
      Math.min(1.25, frontGripSum * frontLoad) *
      hydroSteerPenalty;

    let driftYawBoost = 0;
    if (ctrl.handbrake && Math.abs(vForward) > 4.5 && Math.abs(ctrl.steer) > 0.05) {
      driftYawBoost = -ctrl.steer * 1.28 * spec.driftStability * reverseSign;
    } else if (ctrl.throttle > 0.5 && this.driftAngleDeg > 11 && Math.abs(ctrl.steer) > 0.05 && vForward > 5.5) {
      driftYawBoost = -ctrl.steer * 0.48 * spec.driftStability;
    }

    const targetYawRate = baseTurnRate + driftYawBoost;
    const yawResponsiveness = ctrl.handbrake ? 7.4 : 10.2 * Math.max(0.35, frontGripSum * hydroSteerPenalty);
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

    // Дрифт-кар S15 плавніше утримує занос під газом, а GT-R R34 швидше вирівнюється повним приводом!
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
      let slip = Math.min(1.4, Math.abs(newVLateral) / 8.0);
      if (isRear && ctrl.handbrake && speed > 3.5) slip = Math.max(slip, 1.0);
      if (isRear && ctrl.throttle > 0.8 && absFwd < 6.5) slip = Math.max(slip, 0.55 * engineTorqueMult * 0.8);
      this.wheels[i].slipRatio = slip;

      const inWater = this.wheels[i].surface === 'puddle' && !weather.isIceMode;
      this.wheels[i].waterSpray = inWater ? Math.min(1, (speed / 15) * this.wheels[i].puddleDepth * 1.35) : 0;
    }

    if (this.isDrifting) {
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
    const targetRoll = Math.max(-0.11, Math.min(0.11, (-newVLateral * 0.010 - curLatG * 0.0014) * rollScale));
    const targetPitch = Math.max(-0.075, Math.min(0.075, realLongG * 0.0028 * rollScale));
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 11);
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, dt * 11);

    const springForce = -this.bodyHeave * 95.0 - this.heaveVel * 12.5;
    this.heaveVel += springForce * dt;
    this.bodyHeave += this.heaveVel * dt;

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
    const carRadius = Math.max(1.25, this.spec.width * 0.64);
    // Важкі маслкари й позашляховики втрачають менше швидкості при контакті
    const armorRetain = Math.min(0.97, 0.90 + this.spec.ramPower * 0.035);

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
          this.vx -= nx * vn * 1.24;
          this.vz -= nz * vn * 1.24;
          this.vx *= armorRetain;
          this.vz *= armorRetain;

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
          const bounce = 1.42 / Math.max(0.85, this.spec.ramPower * 0.8);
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

    const bound = layout.halfExtent - carRadius;
    if (Math.abs(this.x) > bound) {
      const sign = Math.sign(this.x);
      const impactSpeed = Math.abs(this.vx);
      this.x = sign * bound;
      if (this.vx * sign > 0) {
        this.vx *= -0.35;
        this.vz *= armorRetain;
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
        this.vx *= armorRetain;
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
