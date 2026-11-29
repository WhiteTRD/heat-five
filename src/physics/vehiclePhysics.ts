import { ControlState } from '../core/input';
import { DeformableTerrainSystem } from '../rendering/deformableTerrain';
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
  worldY: number;
  surface: SurfaceKind;
  puddleDepth: number;
  sinkDepth: number;
  suspOffset: number;
  slipRatio: number;
  wheelAngularVel: number;
  mudCoat: number;
  snowCoat: number;
  shedRate: number;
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

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Вагома, маслянисто-плавна фізика поєднання Art of Rally та Spintires / MudRunner:
 * - НУЛЬ штучних ривків crawlMin, НУЛЬ 120-герцового трясіння churnJitter, НУЛЬ фризів hit-stop!
 * - Природне самовирівнювання в заносі (self-aligning slip physics), пауза 0.22с між гальмуванням до 0 та заднім ходом,
 *   чесна крива тяги пробуксовки та фірмовий прийом MudRunner — «розхитування кермом у колії» (+25% зачепу бортами шин)!
 */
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
  public airClearance = 0;
  public airTime = 0;
  public justLanded = false;
  public dominantBiome: SurfaceKind = 'snow_verge';

  public diffLock = false;
  public lowGear = false;
  public bellyScrape = 0;
  public avgSinkDepth = 0;
  public boggedTimer = 0;

  public steerAngle = 0;
  public gear = 1;
  public rpm = 900;
  private shiftCooldown = 0;
  private reverseLatchTimer = 0;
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
  public suspensionThump = 0;
  private rollVel = 0;
  private pitchVel = 0;
  private heaveVel = 0;
  private prevCornerY: [number, number, number, number] = [0, 0, 0, 0];
  private cornersInitialized = false;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;

  public tuning: TuningConfig = createDefaultTuning(4);
  public spec: CarSpec = CAR_CATALOG[4];

  public wheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry] = [
    this.makeEmptyWheel(),
    this.makeEmptyWheel(),
    this.makeEmptyWheel(),
    this.makeEmptyWheel(),
  ];

  public collisionEvents: CollisionEvent[] = [];

  constructor(initialTuning?: TuningConfig) {
    if (initialTuning) {
      this.applyTuning(initialTuning);
    }
  }

  private makeEmptyWheel(): WheelTelemetry {
    return {
      wx: 0,
      wz: 0,
      worldY: 0,
      surface: 'snow_verge',
      puddleDepth: 0,
      sinkDepth: 0,
      suspOffset: 0,
      slipRatio: 0,
      wheelAngularVel: 0,
      mudCoat: 0,
      snowCoat: 0.22,
      shedRate: 0,
      waterSpray: 0,
    };
  }

  public applyTuning(t: TuningConfig): void {
    this.tuning = { ...t };
    this.spec = CAR_CATALOG[t.carIndex] ?? CAR_CATALOG[4];
  }

  public toggleDiffLock(): boolean {
    this.diffLock = !this.diffLock;
    return this.diffLock;
  }

  public toggleLowGear(): boolean {
    this.lowGear = !this.lowGear;
    if (this.lowGear) this.gear = 1;
    return this.lowGear;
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
    this.airClearance = 0;
    this.airTime = 0;
    this.justLanded = false;
    this.bellyScrape = 0;
    this.avgSinkDepth = 0;
    this.boggedTimer = 0;
    this.reverseLatchTimer = 0;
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
    this.suspensionThump = 0;
    this.rollVel = 0;
    this.pitchVel = 0;
    this.heaveVel = 0;
    this.cornersInitialized = false;
    for (let i = 0; i < 4; i++) {
      this.wheels[i].sinkDepth = 0.03;
      this.wheels[i].mudCoat = 0;
      this.wheels[i].snowCoat = 0.20;
      this.wheels[i].wheelAngularVel = 0;
    }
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
    tires: TireCompound,
    terrain?: DeformableTerrainSystem
  ): void {
    this.collisionEvents.length = 0;
    this.justShifted = false;
    this.justTriggeredFlutter = false;
    this.justLanded = false;
    this.suspensionThump = Math.max(0, this.suspensionThump - dt * 6.0);
    if (this.backfireTimer > 0) this.backfireTimer = Math.max(0, this.backfireTimer - dt);
    if (this.flutterCooldown > 0) this.flutterCooldown = Math.max(0, this.flutterCooldown - dt);

    const spec = this.spec;
    const susp = SUSPENSION_INFO[this.tuning.suspension];
    const engineLvl = this.tuning.engineLevel;
    const aeroStage = this.tuning.aeroStage;

    const engineSpeedMult = 1.0 + (engineLvl - 1) * 0.11;
    const engineTorqueMult = 1.0 + (engineLvl - 1) * 0.14;

    const tireMudBite =
      tires.id === 'winter_stud'
        ? 1.40
        : tires.id === 'all_season'
          ? 1.12
          : tires.id === 'wet_tread'
            ? 0.94
            : 0.58;
    const isAwdCar = spec.id === 'r34' || this.tuning.suspension === 'rally';
    const effectiveClearance = Math.max(0.09, spec.groundClearance + susp.rideDelta + 0.035);
    const wheelRadius = 0.285 * spec.wheelScale;
    const wheelHalfWidth = 0.125 * spec.wheelScale + (aeroStage >= 2 ? 0.015 : 0);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let vForward = this.vx * fwdX + this.vz * fwdZ;
    const vLateral = this.vx * rightX + this.vz * rightZ;
    const speed = Math.hypot(vForward, vLateral);

    const halfTrack = spec.width * 0.465;
    const halfWb = spec.length * 0.295;
    const wheelOffsets: [number, number][] = [
      [-halfTrack, halfWb],
      [halfTrack, halfWb],
      [-halfTrack, -halfWb],
      [halfTrack, -halfWb],
    ];

    let frontGripSum = 0;
    let rearGripSum = 0;
    let leftBulldoze = 0;
    let rightBulldoze = 0;
    let sinkSum = 0;
    let mudWheels = 0;
    let snowWheels = 0;
    let waterSubmersion = 0;

    for (let i = 0; i < 4; i++) {
      const [ox, oz] = wheelOffsets[i];
      const wx = this.x + rightX * ox + fwdX * oz;
      const wz = this.z + rightZ * ox + fwdZ * oz;
      const w = this.wheels[i];
      w.wx = wx;
      w.wz = wz;

      if (terrain) {
        const ts = terrain.sampleAt(wx, wz);
        w.worldY = ts.worldHeight;

        if (ts.zone === 'mud') {
          w.surface = 'swamp_mud';
          mudWheels++;
        } else if (ts.zone === 'snow') {
          w.surface = 'snow_verge';
          snowWheels++;
        } else {
          w.surface = weather.wetness > 0.35 ? 'asphalt_wet' : 'asphalt_dry';
        }
        w.puddleDepth = ts.waterLevel;
        waterSubmersion += ts.waterLevel * 0.25;

        if (!this.isAirborne && ts.softness > 0.06) {
          // Легкий AE86 (960 кг) помітно менше провалюється в наст, ніж важкий Charger V8 (1680 кг)!
          const massLoad = Math.pow(spec.massKg / 1280, 0.85);
          const flotation = tireMudBite * 0.60 + susp.offroadBonus * 0.40;
          let targetSink = ts.softness * (ts.zone === 'mud' ? 0.22 : 0.14) * (massLoad / Math.max(0.68, flotation));

          const isDrivenWheel = isAwdCar || this.diffLock || i >= 2;
          if (isDrivenWheel && w.slipRatio > 0.45 && ctrl.throttle > 0.25) {
            const digMult = this.lowGear ? 0.18 : 0.85;
            targetSink += (w.slipRatio - 0.45) * ts.softness * 0.095 * digMult;
          }
          targetSink = Math.min(0.29, targetSink);
          w.sinkDepth += (targetSink - w.sinkDepth) * Math.min(1, dt * 6.5);
        } else {
          w.sinkDepth += (0 - w.sinkDepth) * Math.min(1, dt * 10.0);
        }

        const cloggedPenalty = w.mudCoat * (tires.id === 'slick' ? 0.36 : tires.id === 'winter_stud' ? 0.06 : 0.18);
        let wheelGrip = 1.0;
        if (ts.zone === 'asphalt') {
          wheelGrip = (weather.wetness > 0.35 ? tires.wetGripMult : tires.dryGripMult) * susp.tarmacBonus * (1.0 - cloggedPenalty * 0.5);
        } else if (ts.zone === 'snow') {
          const bottomBite = 1.0 + ts.rutWear * 0.20;
          wheelGrip = (0.50 + 0.38 * tireMudBite) * bottomBite * (this.diffLock ? 1.14 : 1.0);
        } else {
          const waterSlip = 1.0 - ts.waterLevel * (tires.id === 'winter_stud' ? 0.12 : 0.26);
          wheelGrip = (0.38 + 0.44 * tireMudBite) * waterSlip * (1.0 - cloggedPenalty) * (this.diffLock ? 1.22 : 1.0);
        }

        if (i < 2) frontGripSum += wheelGrip * 0.5;
        else rearGripSum += wheelGrip * 0.5;

        const bulldoze = !this.isAirborne ? w.sinkDepth * w.sinkDepth * 18.0 + w.sinkDepth * ts.softness * 1.6 : 0;
        if (i === 0 || i === 2) leftBulldoze += bulldoze;
        else rightBulldoze += bulldoze;

        const wheelLinearSpeed = Math.abs(w.wheelAngularVel) * wheelRadius;
        w.shedRate = 0;
        if (!this.isAirborne) {
          if (ts.zone === 'mud') {
            w.mudCoat = Math.min(0.94, w.mudCoat + dt * (0.32 + w.slipRatio * 1.2 + speed * 0.05) * ts.mudAmount);
            w.snowCoat = Math.max(0, w.snowCoat - dt * 1.3);
          } else if (ts.zone === 'snow') {
            w.snowCoat = Math.min(0.88, w.snowCoat + dt * (0.26 + w.slipRatio * 0.95 + speed * 0.04) * ts.snowAmount);
            w.mudCoat = Math.max(0, w.mudCoat - dt * 0.65);
          } else {
            const centrifugal = Math.max(0.08, (wheelLinearSpeed - 3.5) * 0.09);
            const prevTotal = w.mudCoat + w.snowCoat;
            w.mudCoat = Math.max(0, w.mudCoat - dt * centrifugal);
            w.snowCoat = Math.max(0, w.snowCoat - dt * centrifugal * 1.35);
            const lost = Math.max(0, prevTotal - (w.mudCoat + w.snowCoat));
            w.shedRate = Math.min(1, (lost / Math.max(0.001, dt)) * 1.8);
          }
        }
      } else {
        const sample = sampleWorldSurface(wx, wz, layout, weather);
        w.worldY = 0;
        w.surface = sample.kind;
        w.puddleDepth = sample.puddleDepth;
        w.sinkDepth = 0;
        frontGripSum += 0.5;
        rearGripSum += 0.5;
      }

      sinkSum += w.sinkDepth * 0.25;
    }

    this.avgSinkDepth = sinkSum;
    if (mudWheels >= 2) this.dominantBiome = 'swamp_mud';
    else if (snowWheels >= 2) this.dominantBiome = 'snow_verge';
    else this.dominantBiome = weather.wetness > 0.35 ? 'asphalt_wet' : 'asphalt_dry';

    if (!this.isAirborne && terrain) {
      const centerSample = terrain.sampleAt(this.x, this.z);
      const wheelAvgGroundY =
        (this.wheels[0].worldY + this.wheels[1].worldY + this.wheels[2].worldY + this.wheels[3].worldY) * 0.25 -
        this.avgSinkDepth * 0.45;
      const crownProtrusion = Math.max(0, centerSample.worldHeight - wheelAvgGroundY);
      const clearanceDeficit = Math.max(0, this.avgSinkDepth * 0.80 + crownProtrusion * 0.55 - effectiveClearance);
      this.bellyScrape = Math.min(1.0, clearanceDeficit / 0.12);
    } else {
      this.bellyScrape = 0;
    }

    if (mudWheels >= 2 && speed < 4.5 && ctrl.throttle > 0.5) {
      this.boggedTimer += dt;
    } else {
      this.boggedTimer = Math.max(0, this.boggedTimer - dt * 2.0);
    }

    const aeroDownforce = 1.0 + aeroStage * 0.05 * Math.min(1.5, speed / 26);
    frontGripSum *= aeroDownforce;
    rearGripSum *= aeroDownforce;

    // ТРАНСМІСІЯ З ГІСТЕРЕЗИСОМ 0.35с (НУЛЬ смикання передач 2<->3 у багнюці!)
    const topMaxMs = spec.baseMaxSpeedMs * engineSpeedMult;
    const gearRatios = [0.28, 0.47, 0.66, 0.84, 1.0];
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const absFwd = Math.abs(vForward);

    if (this.lowGear) {
      this.gear = 1;
    } else if (this.shiftCooldown <= 0 && !this.isAirborne) {
      const curGearMax = topMaxMs * gearRatios[this.gear - 1];
      const prevGearMax = this.gear > 1 ? topMaxMs * gearRatios[this.gear - 2] : 0;
      if (this.gear < 5 && absFwd > curGearMax * 0.92 && ctrl.throttle > 0.35) {
        this.gear++;
        this.shiftCooldown = 0.36;
        this.justShifted = true;
        if (engineLvl >= 3) this.backfireTimer = 0.08;
      } else if (this.gear > 1 && absFwd < prevGearMax * 0.62) {
        this.gear--;
        this.shiftCooldown = 0.32;
      }
    }

    const lowGearCapMs = 9.8; // ~35 км/год впевнена тягова понижена передача L!
    const gearCap = this.lowGear ? lowGearCapMs : topMaxMs * gearRatios[this.gear - 1];
    const avgSlip = (this.wheels[2].slipRatio + this.wheels[3].slipRatio) * 0.5;
    const slipRpmAdd = !this.isAirborne ? Math.min(2700, avgSlip * 1850 * ctrl.throttle) : 0;
    const targetRpm =
      900 +
      Math.min(1.06, absFwd / Math.max(3.5, gearCap)) * 6000 +
      slipRpmAdd +
      ctrl.throttle * (this.isAirborne ? 1300 : 380);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 12);

    if (engineLvl >= 2) {
      if (ctrl.throttle > 0.5 && (absFwd > 5 || avgSlip > 0.45) && !ctrl.handbrake) {
        this.turboBoost = Math.min(1, this.turboBoost + dt * (0.55 + engineLvl * 0.18));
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

    this.isBoosting = ctrl.nitro && this.nitroCharge > 0.03 && ctrl.throttle > 0.1 && !this.lowGear;
    if (this.isBoosting) {
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.25);
    } else if (absFwd > 8) {
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.024);
    }

    // ПОВНА ПОТУЖНІСТЬ ДВИГУНА + КРИВА ОПТИМАЛЬНОЇ ПРОБУКСОВКИ ТА «WIGGLE BITE» ( MudRunner )!
    const maxSpeedMs = this.lowGear ? lowGearCapMs : this.isBoosting ? topMaxMs * 1.20 : topMaxMs;
    const driveGrip = this.isAirborne
      ? 0.06
      : isAwdCar || this.diffLock
        ? frontGripSum * 0.48 + rearGripSum * 0.52
        : frontGripSum * 0.22 + rearGripSum * 0.78;

    // Якщо колеса шалено шліфують у високій передачі (slip > 0.55) в болоті — частина моменту йде в пил; на Low Gear [E] протектор тягне на 100%!
    const slipEfficiency =
      mudWheels >= 2 || snowWheels >= 2 ? 1.0 - 0.30 * smoothstep(0.50, 1.45, avgSlip) * (this.lowGear ? 0.2 : 1.0) : 1.0;

    // Фірмова фішка MudRunner: робота кермом вліво-вправо у колії чіпляє неторкані стінки борозни (+25% тяги вигрібання)!
    const steerWiggleBonus =
      (mudWheels >= 2 || snowWheels >= 2) && speed < 7.5 && Math.abs(this.steerAngle) > 0.16 ? 1.25 : 1.0;

    let longAccel = 0;
    if (!this.isAirborne) {
      if (ctrl.throttle > 0) {
        this.reverseLatchTimer = 0;
        if (vForward >= -0.35) {
          const speedRatio = Math.max(0, Math.min(1.15, vForward / Math.max(3.5, maxSpeedMs)));
          const torqueFactor = Math.max(0.08, 1.0 - Math.pow(Math.min(1, speedRatio), 1.65) * 0.86);
          const lowGearTorque = this.lowGear ? 1.38 : 1.0;
          const turboKick = 1.0 + this.turboBoost * (engineLvl - 1) * 0.05;
          const boostBonus = this.isBoosting ? 6.8 : 0;

          longAccel +=
            (spec.baseAccel *
              engineTorqueMult *
              lowGearTorque *
              turboKick *
              torqueFactor *
              Math.min(1.24, driveGrip) *
              slipEfficiency *
              steerWiggleBonus +
              boostBonus) *
            ctrl.throttle;
        } else {
          // Гальмування газом із заднього ходу
          longAccel += 18.5 * ctrl.throttle;
        }
      }

      if (ctrl.brake > 0) {
        if (vForward > 0.35) {
          this.reverseLatchTimer = 0;
          longAccel -= 19.5 * Math.min(1.15, frontGripSum + 0.1) * ctrl.brake;
        } else if (vForward >= -0.25 && this.reverseLatchTimer < 0.22) {
          // Природна пауза 0.22с у повній зупинці перед увімкненням задньої передачі R!
          vForward = 0;
          this.reverseLatchTimer += dt;
        } else {
          const revCap = this.lowGear ? 6.5 : 9.5;
          if (vForward > -revCap) {
            longAccel -= 8.4 * Math.min(1.15, driveGrip + 0.2) * steerWiggleBonus * ctrl.brake;
          }
        }
      } else if (vForward >= -0.25) {
        this.reverseLatchTimer = 0;
      }

      if (ctrl.handbrake && Math.abs(vForward) > 0.4) {
        longAccel -= Math.sign(vForward) * 7.2 * rearGripSum;
      }
    }

    // Збалансований опір ґрунту: низький стріт відчутно в'язне до 14–22 км/год у глибокій трясовині, а Ралі +7 см / AWD летить 45–65 км/год!
    const rawBulldoze = (leftBulldoze + rightBulldoze) * 0.26;
    const maxBulldozeCap = mudWheels >= 2 ? 3.4 : 2.1;
    const totalBulldozeDrag = Math.min(maxBulldozeCap, rawBulldoze);
    const bellyViscousDrag = Math.min(2.1, this.bellyScrape * (this.lowGear ? 1.3 : 2.1));
    const waterDrag = waterSubmersion * 0.9;

    const rollingDrag = this.isAirborne ? 0.12 : 0.55 + totalBulldozeDrag + bellyViscousDrag + waterDrag;
    const aeroDrag = 0.0046 * vForward * Math.abs(vForward);

    const netDrag = Math.sign(vForward) * rollingDrag + aeroDrag;
    if (!this.isAirborne && ctrl.throttle === 0 && ctrl.brake === 0 && Math.abs(vForward) < rollingDrag * dt * 1.2) {
      vForward = 0;
    } else {
      vForward += (longAccel - netDrag) * dt;
    }

    const realLongG = (vForward - this.prevForwardSpeed) / Math.max(dt, 0.001);
    this.prevForwardSpeed = vForward;
    const weightShiftForward = Math.max(-0.24, Math.min(0.28, -realLongG * 0.018));
    const frontLoad = 1.0 + weightShiftForward;
    const rearLoad = 1.0 - weightShiftForward;

    // МАСЛЯНИСТО-ПЛАВНЕ КЕРУВАННЯ З ПРИРОДНИМ САМОВИРІВНЮВАННЯМ У ДРИФТІ (Art of Rally feel!)
    const speedSteerLimit = 1.0 / (1.0 + Math.abs(vForward) * 0.032);
    const diffSteerMult = this.diffLock && mudWheels === 0 && snowWheels === 0 ? 0.88 : 1.0;
    const maxSteerRad = 0.52 * (0.46 + 0.54 * speedSteerLimit) * diffSteerMult;

    const slipAngleSigned = vForward > 2.2 ? Math.atan2(vLateral, Math.max(2.8, vForward)) : 0;
    this.driftAngleDeg = (Math.abs(slipAngleSigned) * 180) / Math.PI;

    // Природний self-aligning момент передніх коліс допомагає м'яко тримати й ловити кут заносу!
    const counterSteerAssist =
      !this.isAirborne && vForward > 3.5 && Math.abs(slipAngleSigned) > 0.08
        ? Math.max(-0.28, Math.min(0.28, -slipAngleSigned * 0.48)) * (1.0 - Math.abs(ctrl.steer) * 0.45)
        : 0;

    const targetSteer = Math.max(-0.56, Math.min(0.56, ctrl.steer * maxSteerRad + counterSteerAssist));
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 11.5);

    // Легкий тактильний відгук нерівної колії (на 70% делікатніший, без виривання керма на прямій!)
    if (!this.isAirborne && Math.abs(vForward) > 1.8) {
      const rutYawPull = ((leftBulldoze - rightBulldoze) * 0.014 * Math.sign(vForward)) / (spec.massKg / 1280);
      this.yawRate += Math.max(-0.26, Math.min(0.26, rutYawPull)) * dt;
    }

    const moveFactor = Math.min(1, Math.abs(vForward) / 2.4);
    const reverseSign = vForward >= -0.15 ? 1 : -1;
    const airSteerScale = this.isAirborne ? 0.18 : 1.0;

    const baseTurnRate =
      (-this.steerAngle * spec.turnAgility * 0.88 * susp.tarmacBonus * moveFactor * reverseSign * airSteerScale) *
      Math.min(1.22, frontGripSum * frontLoad);

    let driftYawBoost = 0;
    if (!this.isAirborne) {
      if (ctrl.handbrake && Math.abs(vForward) > 4.0 && Math.abs(ctrl.steer) > 0.05) {
        driftYawBoost = -ctrl.steer * 1.05 * spec.driftStability * reverseSign;
      } else if (ctrl.throttle > 0.5 && this.driftAngleDeg > 12 && Math.abs(ctrl.steer) > 0.05 && vForward > 5.0) {
        driftYawBoost = -ctrl.steer * 0.36 * spec.driftStability;
      }
    }

    const targetYawRate = baseTurnRate + driftYawBoost;
    const yawResponsiveness = this.isAirborne ? 2.2 : ctrl.handbrake ? 6.5 : 8.2 * Math.max(0.40, frontGripSum);
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * yawResponsiveness);
    if (Math.abs(ctrl.steer) < 0.04 && !ctrl.handbrake) {
      this.yawRate *= Math.exp(-dt * (this.isAirborne ? 1.6 : 4.8));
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
    const newVForward = prevWorldVx * nFwdX + prevWorldVz * nFwdZ;
    let newVLateral = prevWorldVx * nRightX + prevWorldVz * nRightZ;

    // Експоненційне бічне зчеплення замість різкого лінійного нуля — плавний вихід із заносу без смикання!
    if (!this.isAirborne) {
      const rutWallHold = 1.0 + this.avgSinkDepth * 1.1;
      let latStiffness = (frontGripSum * frontLoad * 0.46 + rearGripSum * rearLoad * 0.54) * 5.2 * rutWallHold;
      if (ctrl.handbrake) {
        latStiffness *= 0.34;
      } else if (this.driftAngleDeg > 13 && ctrl.throttle > 0.4) {
        latStiffness *= spec.id === 's15' ? 0.58 : spec.id === 'charger' ? 0.62 : 0.68;
      }
      newVLateral *= Math.exp(-dt * latStiffness);
      if (Math.abs(newVLateral) < 0.03) newVLateral = 0;
    }

    this.vx = nFwdX * newVForward + nRightX * newVLateral;
    this.vz = nFwdZ * newVForward + nRightZ * newVLateral;

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // 3D РЕЛЬЄФ ПІД КОЛЕСАМИ ТА ПЛАВНА РОБОТА ПІДВІСКИ (без 120Hz шуму!)
    let groundHeightUnderCar = 0;
    let terrainSlopePitch = 0;
    let terrainSlopeRoll = 0;

    if (terrain) {
      const fl = terrain.sampleAt(this.x - nRightX * halfTrack + nFwdX * halfWb, this.z - nRightZ * halfTrack + nFwdZ * halfWb);
      const fr = terrain.sampleAt(this.x + nRightX * halfTrack + nFwdX * halfWb, this.z + nRightZ * halfTrack + nFwdZ * halfWb);
      const rl = terrain.sampleAt(this.x - nRightX * halfTrack - nFwdX * halfWb, this.z - nRightZ * halfTrack - nFwdZ * halfWb);
      const rr = terrain.sampleAt(this.x + nRightX * halfTrack - nFwdX * halfWb, this.z + nRightZ * halfTrack - nFwdZ * halfWb);

      const hFL = fl.worldHeight - this.wheels[0].sinkDepth * 0.48;
      const hFR = fr.worldHeight - this.wheels[1].sinkDepth * 0.48;
      const hRL = rl.worldHeight - this.wheels[2].sinkDepth * 0.48;
      const hRR = rr.worldHeight - this.wheels[3].sinkDepth * 0.48;

      groundHeightUnderCar = (hFL + hFR + hRL + hRR) * 0.25;
      terrainSlopePitch = Math.atan2((hFL + hFR) * 0.5 - (hRL + hRR) * 0.5, halfWb * 2.0);
      terrainSlopeRoll = Math.atan2((hFL + hRL) * 0.5 - (hFR + hRR) * 0.5, halfTrack * 2.0);

      const cornerHeights = [hFL, hFR, hRL, hRR];
      if (!this.cornersInitialized) {
        for (let i = 0; i < 4; i++) this.prevCornerY[i] = cornerHeights[i];
        this.cornersInitialized = true;
      }

      // Справжній 4-точковий гідро-відбій: коли ОДНЕ колесо заскакує на 11-см бетонний бордюр чи у колію,
      // кузов отримує живий асиметричний імпульс у крен, тангаж та вертикальне гойдання + м'який звук «тук»!
      for (let i = 0; i < 4; i++) {
        const targetOff = Math.max(-0.085, Math.min(0.085, cornerHeights[i] - groundHeightUnderCar));
        this.wheels[i].suspOffset += (targetOff - this.wheels[i].suspOffset) * Math.min(1, dt * 16);

        const dy = cornerHeights[i] - this.prevCornerY[i];
        this.prevCornerY[i] = cornerHeights[i];
        if (!this.isAirborne && Math.abs(dy) > 0.012 && speed > 0.6) {
          const bump = Math.max(-0.08, Math.min(0.08, dy));
          const sideSign = i === 1 || i === 3 ? 1.0 : -1.0; // Праве підскочило -> +roll, ліве -> -roll
          const endSign = i < 2 ? 1.0 : -1.0;               // Переднє підскочило -> +pitch (ніс вгору)
          this.heaveVel += bump * 3.8;
          this.rollVel += sideSign * bump * 4.6;
          this.pitchVel += endSign * bump * 3.6;
          this.suspensionThump = Math.max(this.suspensionThump, Math.min(1.0, Math.abs(bump) * 14.0));
        }
      }
    }

    if (this.y > groundHeightUnderCar + 0.05 || this.vy > 0.5) {
      this.vy -= 20.5 * dt;
      this.y += this.vy * dt;
      if (this.y > groundHeightUnderCar + 0.08) {
        this.isAirborne = true;
        this.airTime += dt;
      } else {
        this.y = groundHeightUnderCar;
        if (this.isAirborne && this.airTime > 0.20) {
          this.justLanded = true;
          this.heaveVel = -Math.min(2.4, Math.abs(this.vy) * 0.25);
        }
        this.vy = 0;
        this.isAirborne = false;
        this.airTime = 0;
      }
    } else {
      this.y += (groundHeightUnderCar - this.y) * Math.min(1, dt * 18);
      this.vy = 0;
      this.isAirborne = false;
      this.airTime = 0;
    }
    this.airClearance = Math.max(0, this.y - groundHeightUnderCar);

    this.resolveWorldCollisions(layout, terrain);

    const curLatG = (newVLateral - this.prevLateralSpeed) / Math.max(dt, 0.001);
    this.prevLateralSpeed = newVLateral;
    this.isDrifting = !this.isAirborne && Math.abs(newVLateral) > 2.3 && Math.abs(newVForward) > 4.2;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const isRear = i >= 2;
      const isDriven = isAwdCar || this.diffLock || isRear;

      let slip = this.isAirborne ? 0 : Math.min(1.35, Math.abs(newVLateral) / 7.8);
      if (!this.isAirborne && isRear && ctrl.handbrake && speed > 2.5) slip = Math.max(slip, 1.0);

      let spinLinearSpeed = newVForward;
      if (!this.isAirborne && isDriven && (ctrl.throttle > 0.15 || ctrl.brake > 0.15)) {
        const pedal = ctrl.throttle > 0.15 ? ctrl.throttle : vForward < -0.1 ? -ctrl.brake * 0.7 : 0;
        const softFactor = w.surface === 'swamp_mud' ? 1.25 : w.surface === 'snow_verge' ? 0.85 : 0.14;
        const bogResistance = softFactor * (1.20 - Math.min(0.82, tireMudBite * 0.46)) + this.bellyScrape * 0.75;
        const wheelOverSpeed = pedal * (this.lowGear ? 3.8 : 11.5) * Math.max(0, bogResistance);

        if (Math.abs(newVForward + wheelOverSpeed) > Math.abs(newVForward) + 0.6) {
          spinLinearSpeed = newVForward + wheelOverSpeed;
          slip = Math.max(slip, Math.min(1.65, Math.abs(wheelOverSpeed) / 7.5));
        }
      }

      if (isRear && ctrl.handbrake) spinLinearSpeed = 0;

      w.slipRatio = slip;
      w.wheelAngularVel = spinLinearSpeed / Math.max(0.18, wheelRadius);
      w.waterSpray =
        !this.isAirborne && w.puddleDepth > 0.15
          ? Math.min(1, ((Math.abs(spinLinearSpeed) + speed) / 14.0) * w.puddleDepth * 1.2)
          : 0;

      if (terrain && !this.isAirborne && (speed > 0.12 || Math.abs(spinLinearSpeed) > 0.5)) {
        terrain.stampWheelRut(
          w.wx,
          w.wz,
          wheelHalfWidth,
          w.sinkDepth,
          w.slipRatio,
          w.mudCoat,
          w.snowCoat,
          dt
        );
      }
    }

    if (this.isDrifting || (mudWheels >= 2 && speed > 4.0)) {
      const rate = this.isDrifting ? Math.abs(newVLateral) * 18 + speed * 4.0 : speed * 6.0;
      this.currentCombo += rate * dt;
      this.comboMultiplier = Math.min(5.0, this.comboMultiplier + dt * 0.18);
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.08);
      this.comboBankTimer = 2.2;
    } else if (this.currentCombo > 0) {
      this.comboBankTimer -= dt;
      if (this.comboBankTimer <= 0) {
        this.totalScore += Math.round(this.currentCombo * this.comboMultiplier);
        this.currentCombo = 0;
        this.comboMultiplier = 1.0;
      }
    }

    // СПРАВЖНЯ ДВОХПОРЯДКОВА ПРУЖИННА ПІДВІСКА СЕДАНА '94 (виразне присідання на газу, клювок при гальмуванні та крен у заносі!)
    const rollScale = 1.0 / susp.rollStiffness;
    const centripetalG = newVForward * this.yawRate;
    const dynRoll = Math.max(
      -0.135,
      Math.min(0.135, (-centripetalG * 0.0085 - newVLateral * 0.012 - curLatG * 0.0018) * rollScale)
    );
    const dynPitch = Math.max(-0.095, Math.min(0.085, realLongG * 0.0058 * rollScale));

    const targetRoll = this.isAirborne ? 0 : terrainSlopeRoll * 0.85 + dynRoll;
    const targetPitch = this.isAirborne
      ? Math.max(-0.22, Math.min(0.22, -this.vy * 0.02))
      : -terrainSlopePitch * 0.85 + dynPitch;

    // Пружне коливання (omega ~ 8.6 rad/s, помірне демпфування -> живий погойд кузова після перекладки керма й зупинки!)
    const rollSpring = (targetRoll - this.bodyRoll) * 74.0 - this.rollVel * 8.4;
    this.rollVel += rollSpring * dt;
    this.bodyRoll = Math.max(-0.18, Math.min(0.18, this.bodyRoll + this.rollVel * dt));

    const pitchSpring = (targetPitch - this.bodyPitch) * 68.0 - this.pitchVel * 8.2;
    this.pitchVel += pitchSpring * dt;
    this.bodyPitch = Math.max(-0.14, Math.min(0.14, this.bodyPitch + this.pitchVel * dt));

    const springForce = -this.bodyHeave * 78.0 - this.heaveVel * 9.8;
    this.heaveVel += springForce * dt;
    this.bodyHeave = Math.max(-0.09, Math.min(0.12, this.bodyHeave + this.heaveVel * dt));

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

  private resolveWorldCollisions(layout: CityDistrictLayout, terrain?: DeformableTerrainSystem): void {
    const carRadius = Math.max(0.93, this.spec.width * 0.50);
    const bumperOff = Math.max(1.25, this.spec.length * 0.5 - carRadius);
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);

    // 3-сферна капсула кузова (передній бампер, центр, задній бампер) проти OBB будівель та фургонів FERTALE:
    const resolveObb = (cx: number, cz: number, halfW: number, halfD: number, yaw: number, bounce = 0.20) => {
      const c = Math.cos(-yaw);
      const s = Math.sin(-yaw);
      const cInv = Math.cos(yaw);
      const sInv = Math.sin(yaw);

      for (const along of [bumperOff, 0, -bumperOff]) {
        const sx = this.x + fwdX * along;
        const sz = this.z + fwdZ * along;
        const dx = sx - cx;
        const dz = sz - cz;
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;

        const clampedX = Math.max(-halfW, Math.min(halfW, lx));
        const clampedZ = Math.max(-halfD, Math.min(halfD, lz));
        const penX = lx - clampedX;
        const penZ = lz - clampedZ;
        const distSq = penX * penX + penZ * penZ;
        if (distSq < carRadius * carRadius) {
          let lnx = 0;
          let lnz = 0;
          let pen = 0;
          if (distSq > 1e-6) {
            const d = Math.sqrt(distSq);
            lnx = penX / d;
            lnz = penZ / d;
            pen = carRadius - d;
          } else {
            const px = halfW - Math.abs(lx);
            const pz = halfD - Math.abs(lz);
            if (px < pz) {
              lnx = lx >= 0 ? 1 : -1;
              pen = px + carRadius;
            } else {
              lnz = lz >= 0 ? 1 : -1;
              pen = pz + carRadius;
            }
          }
          const nx = lnx * cInv - lnz * sInv;
          const nz = lnx * sInv + lnz * cInv;

          this.x += nx * pen;
          this.z += nz * pen;
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            const impactSpeed = -vn;
            this.vx -= nx * vn * (1.0 + bounce);
            this.vz -= nz * vn * (1.0 + bounce);
            this.vx *= 0.90;
            this.vz *= 0.90;
            // При косому торканні кутом бампера м'яко довертаємо ніс авто вздовж стіни!
            if (along !== 0) {
              const torqueCross = fwdX * along * nz - fwdZ * along * nx;
              this.yawRate -= Math.max(-1.8, Math.min(1.8, torqueCross * impactSpeed * 0.08));
            }
            this.collisionEvents.push({
              wx: sx - nx * carRadius,
              wz: sz - nz * carRadius,
              nx,
              nz,
              impactSpeed,
              isScrape: impactSpeed < 5.5,
            });
          }
        }
      }
    };

    if (this.airClearance < 1.8) {
      for (let i = 0; i < layout.buildings.length; i++) {
        const b = layout.buildings[i];
        resolveObb(b.cx, b.cz, b.halfW, b.halfD, b.yaw, 0.16);
      }
      for (let i = 0; i < layout.parkedCars.length; i++) {
        const pc = layout.parkedCars[i];
        resolveObb(pc.x, pc.z, pc.halfW, pc.halfL, pc.yaw, 0.28);
      }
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
            this.vx -= nx * vn * 1.12;
            this.vz -= nz * vn * 1.12;
            this.vx *= 0.88;
            this.vz *= 0.88;
            this.collisionEvents.push({
              wx: tr.x + nx * tr.colliderRadius,
              wz: tr.z + nz * tr.colliderRadius,
              nx,
              nz,
              impactSpeed,
              isScrape: impactSpeed < 6.0,
            });
          }
        }
      }
    }

    const halfExt = terrain ? terrain.halfExtent : layout.halfExtent;
    const bound = halfExt - carRadius - 3.0;
    if (Math.abs(this.x) > bound) {
      const sign = Math.sign(this.x);
      this.x = sign * bound;
      if (this.vx * sign > 0) this.vx *= -0.3;
    }
    if (Math.abs(this.z) > bound) {
      const sign = Math.sign(this.z);
      this.z = sign * bound;
      if (this.vz * sign > 0) this.vz *= -0.3;
    }
  }
}
