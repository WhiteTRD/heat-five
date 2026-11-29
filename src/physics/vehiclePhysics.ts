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
  sinkDepth: number;       // м (глибина занурення шини в сніг або болото)
  suspOffset: number;      // м (хід колеса у підвісці на купинах/коліях)
  slipRatio: number;       // інтенсивність пробуксовки
  wheelAngularVel: number; // рад/с (реальна швидкість обертання колеса)
  mudCoat: number;         // 0..1 налиплий шар болотної глини на протекторі
  snowCoat: number;        // 0..1 налиплий шар снігу на протекторі
  shedRate: number;        // 0..1 інтенсивність злітання грудок бруду/снігу на швидкості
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
  public airClearance = 0;
  public airTime = 0;
  public justLanded = false;
  public dominantBiome: SurfaceKind = 'snow_verge';

  // Позашляхові режими трансмісії у дусі MudRunner / SnowRunner!
  public diffLock = false;
  public lowGear = false;
  public bellyScrape = 0;  // 0..1 чи сіло авто днищем на гребінь колії!
  public avgSinkDepth = 0; // м (середня глибина колії під колесами)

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
      snowCoat: 0.25,
      shedRate: 0,
      waterSpray: 0,
    };
  }

  public applyTuning(t: TuningConfig): void {
    this.tuning = { ...t };
    this.spec = CAR_CATALOG[t.carIndex] ?? CAR_CATALOG[0];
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
    for (let i = 0; i < 4; i++) {
      this.wheels[i].sinkDepth = 0.04;
      this.wheels[i].mudCoat = 0;
      this.wheels[i].snowCoat = 0.22;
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
    if (this.backfireTimer > 0) this.backfireTimer = Math.max(0, this.backfireTimer - dt);
    if (this.flutterCooldown > 0) this.flutterCooldown = Math.max(0, this.flutterCooldown - dt);

    const spec = this.spec;
    const susp = SUSPENSION_INFO[this.tuning.suspension];
    const engineLvl = this.tuning.engineLevel;
    const aeroStage = this.tuning.aeroStage;

    const engineSpeedMult = 1.0 + (engineLvl - 1) * 0.12;
    const engineTorqueMult = 1.0 + (engineLvl - 1) * 0.15;

    // Флотація та зачіп шини в глибокому снігу й болоті!
    const tireMudBite =
      tires.id === 'winter_stud'
        ? 1.42
        : tires.id === 'all_season'
          ? 1.12
          : tires.id === 'wet_tread'
            ? 0.92
            : 0.56; // Сліки безпорадно миляться в болоті й снігу!
    const isAwdCar = spec.id === 'r34' || this.tuning.suspension === 'rally';
    const diffBonus = this.diffLock ? 1.28 : isAwdCar ? 1.14 : 1.0;
    const offroadCapability = spec.offroadRetention * susp.offroadBonus * tireMudBite * diffBonus;

    // Реальний кліренс під днищем (від 9.5 см на Stance до 23 см на Ралі +7 см!)
    const effectiveClearance = Math.max(0.085, spec.groundClearance + susp.rideDelta + 0.03);
    const wheelRadius = 0.285 * spec.wheelScale;
    const wheelHalfWidth = 0.12 * spec.wheelScale + (aeroStage >= 2 ? 0.018 : 0);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let vForward = this.vx * fwdX + this.vz * fwdZ;
    let vLateral = this.vx * rightX + this.vz * rightZ;
    const speed = Math.hypot(vForward, vLateral);

    const halfTrack = spec.width * 0.465;
    const halfWb = spec.length * 0.295;
    const wheelOffsets: [number, number][] = [
      [-halfTrack, halfWb],  // 0: FL
      [halfTrack, halfWb],   // 1: FR
      [-halfTrack, -halfWb], // 2: RL
      [halfTrack, -halfWb],  // 3: RR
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

        // 1. ЧЕСНЕ ЗАНУРЕННЯ КОЛЕСА В ҐРУНТ (Spintires / MudRunner terramechanics!)
        if (!this.isAirborne && ts.softness > 0.06) {
          const massLoad = spec.massKg / 1320;
          const flotation = (tireMudBite * 0.65 + susp.offroadBonus * 0.35);
          // Базова рівноважна глибина колії під вагою авто
          let targetSink = ts.softness * (ts.zone === 'mud' ? 0.25 : 0.17) * (massLoad / Math.max(0.65, flotation));

          // Якщо гравець газує «в підлогу» з великою пробуксовкою без пониженої передачі — колеса ЗАРИВАЮТЬСЯ глибше!
          const isDrivenWheel = isAwdCar || this.diffLock || i >= 2;
          if (isDrivenWheel && w.slipRatio > 0.35 && Math.abs(ctrl.throttle) > 0.25) {
            const digMult = this.lowGear ? 0.22 : 1.0;
            targetSink += w.slipRatio * ts.softness * 0.13 * digMult;
          }
          targetSink = Math.min(0.33, targetSink);
          w.sinkDepth += (targetSink - w.sinkDepth) * Math.min(1, dt * 7.5);
        } else {
          w.sinkDepth += (0 - w.sinkDepth) * Math.min(1, dt * 11.0);
        }

        // 2. ЗЧЕПЛЕННЯ ШИНИ З УРАХУВАННЯМ НАЛИПЛОЇ БАГНЮКИ (замилювання протектора на сліках!)
        const cloggedPenalty = w.mudCoat * (tires.id === 'slick' ? 0.42 : tires.id === 'winter_stud' ? 0.08 : 0.22);
        let wheelGrip = 1.0;
        if (ts.zone === 'asphalt') {
          wheelGrip = (weather.wetness > 0.35 ? tires.wetGripMult : tires.dryGripMult) * susp.tarmacBonus * (1.0 - cloggedPenalty * 0.55);
        } else if (ts.zone === 'snow') {
          // Коли шина прорізала сніг до мерзлої землі (rutWear > 0.5), зчеплення зростає!
          const bottomBite = 1.0 + ts.rutWear * 0.22;
          wheelGrip = (0.42 + 0.38 * tireMudBite) * bottomBite * (this.diffLock ? 1.15 : 1.0);
        } else {
          // У болоті вирішують ґрунтозачепи, повний привід та блокування диференціала!
          const waterSlip = 1.0 - ts.waterLevel * (tires.id === 'winter_stud' ? 0.14 : 0.32);
          wheelGrip = (0.30 + 0.44 * tireMudBite) * waterSlip * (1.0 - cloggedPenalty) * (this.diffLock ? 1.24 : 1.0);
        }

        if (i < 2) frontGripSum += wheelGrip * 0.5;
        else rearGripSum += wheelGrip * 0.5;

        // 3. БУЛЬДОЗЕРНИЙ ОПІР КОЛІЇ (лівий vs правий борт — машину реально тягне в глибший замет чи колію!)
        const bulldoze = !this.isAirborne ? (w.sinkDepth * w.sinkDepth * 28.0 + w.sinkDepth * ts.softness * 2.2) : 0;
        if (i === 0 || i === 2) leftBulldoze += bulldoze;
        else rightBulldoze += bulldoze;

        // 4. НАКОПИЧЕННЯ СНІГУ ТА БАГНЮКИ НА КОЛЕСАХ + САМООЧИЩЕННЯ НА АСФАЛЬТІ!
        const wheelLinearSpeed = Math.abs(w.wheelAngularVel) * wheelRadius;
        w.shedRate = 0;
        if (!this.isAirborne) {
          if (ts.zone === 'mud') {
            const buildRate = (0.35 + w.slipRatio * 1.45 + speed * 0.06) * ts.mudAmount;
            w.mudCoat = Math.min(0.95, w.mudCoat + dt * buildRate);
            w.snowCoat = Math.max(0, w.snowCoat - dt * 1.4); // болото змиває білий сніг
          } else if (ts.zone === 'snow') {
            const buildRate = (0.30 + w.slipRatio * 1.15 + speed * 0.05) * ts.snowAmount;
            w.snowCoat = Math.min(0.90, w.snowCoat + dt * buildRate);
            w.mudCoat = Math.max(0, w.mudCoat - dt * 0.65);
          } else {
            // На чистому асфальті на швидкості грудки бруду й снігу відцентрово злітають з коліс!
            const centrifugal = Math.max(0.08, (wheelLinearSpeed - 3.0) * 0.085);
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
        frontGripSum += 0.48;
        rearGripSum += 0.48;
      }

      sinkSum += w.sinkDepth * 0.25;
    }

    this.avgSinkDepth = sinkSum;
    if (mudWheels >= 2) this.dominantBiome = 'swamp_mud';
    else if (snowWheels >= 2) this.dominantBiome = 'snow_verge';
    else this.dominantBiome = weather.wetness > 0.35 ? 'asphalt_wet' : 'asphalt_dry';

    // ПЕРЕВІРКА ПОСАДКИ НА ДНИЩЕ («СІВ НА ПУЗО» В КОЛІЇ — класика MudRunner!)
    if (!this.isAirborne && terrain) {
      const centerSample = terrain.sampleAt(this.x, this.z);
      const wheelAvgGroundY =
        (this.wheels[0].worldY + this.wheels[1].worldY + this.wheels[2].worldY + this.wheels[3].worldY) * 0.25 -
        this.avgSinkDepth * 0.45;
      const crownProtrusion = Math.max(0, centerSample.worldHeight - wheelAvgGroundY);
      const clearanceDeficit = Math.max(0, this.avgSinkDepth * 0.85 + crownProtrusion * 0.65 - effectiveClearance);
      this.bellyScrape = Math.min(1.0, clearanceDeficit / 0.11);
    } else {
      this.bellyScrape = 0;
    }

    const aeroDownforce = 1.0 + aeroStage * 0.05 * Math.min(1.5, speed / 26);
    frontGripSum *= aeroDownforce;
    rearGripSum *= aeroDownforce;

    // КОРОБКА ПЕРЕДАЧ (з підтримкою ПОНИЖЕНОЇ ПЕРЕДАЧІ LOW GEAR [E]!)
    const topMaxMs = spec.baseMaxSpeedMs * engineSpeedMult;
    const gearRatios = [0.27, 0.46, 0.65, 0.84, 1.0];
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const absFwd = Math.abs(vForward);

    if (this.lowGear) {
      this.gear = 1;
    } else if (this.shiftCooldown <= 0 && !this.isAirborne) {
      const curGearMax = topMaxMs * gearRatios[this.gear - 1];
      const prevGearMax = this.gear > 1 ? topMaxMs * gearRatios[this.gear - 2] : 0;
      if (this.gear < 5 && absFwd > curGearMax * 0.90 && ctrl.throttle > 0.3 && mudWheels < 3) {
        this.gear++;
        this.shiftCooldown = 0.24;
        this.justShifted = true;
        if (engineLvl >= 3) this.backfireTimer = 0.08;
      } else if (this.gear > 1 && (absFwd < prevGearMax * 0.74 || (mudWheels >= 3 && absFwd < 12))) {
        this.gear--;
        this.shiftCooldown = 0.18;
      }
    }

    const lowGearCapMs = 7.2; // ~26 км/год тяговий режим повзучої передачі L!
    const gearCap = this.lowGear ? lowGearCapMs : topMaxMs * gearRatios[this.gear - 1];

    // Якщо колеса буксують у багнюці чи снігу — оберти двигуна злітають вище швидкості кузова!
    const avgSlip = (this.wheels[2].slipRatio + this.wheels[3].slipRatio) * 0.5;
    const slipRpmAdd = !this.isAirborne ? Math.min(2800, avgSlip * 1950 * ctrl.throttle) : 0;
    const targetRpm =
      900 +
      Math.min(1.06, absFwd / Math.max(3.5, gearCap)) * 6000 +
      slipRpmAdd +
      ctrl.throttle * (this.isAirborne ? 1300 : 380);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 13);

    if (engineLvl >= 2) {
      if (ctrl.throttle > 0.5 && (absFwd > 5 || avgSlip > 0.45) && !ctrl.handbrake) {
        const boostRate = 0.55 + engineLvl * 0.18;
        this.turboBoost = Math.min(1, this.turboBoost + dt * boostRate);
      } else {
        if (this.turboBoost > 0.52 && this.flutterCooldown <= 0 && absFwd > 7) {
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
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.26);
    } else if (absFwd > 8) {
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.022);
    }

    // ПОЗДОВЖНЯ ТЯГА ПРОТИ ОПОРУ СНІГУ, БОЛОТА ТА ТЕРТЯ ДНИЩА!
    let biomeSpeedCapMult = 1.0;
    if (this.lowGear) {
      biomeSpeedCapMult = lowGearCapMs / Math.max(10, topMaxMs);
    } else if (!this.isAirborne) {
      if (mudWheels >= 2) {
        biomeSpeedCapMult = Math.min(0.86, 0.22 + offroadCapability * 0.36);
      } else if (snowWheels >= 2) {
        biomeSpeedCapMult = Math.min(0.92, 0.38 + offroadCapability * 0.34);
      }
    }

    const maxSpeedMs = (this.isBoosting ? topMaxMs * 1.20 : topMaxMs) * biomeSpeedCapMult;
    const driveGrip = this.isAirborne
      ? 0.06
      : isAwdCar || this.diffLock
        ? frontGripSum * 0.48 + rearGripSum * 0.52
        : frontGripSum * 0.20 + rearGripSum * 0.80;

    let longAccel = 0;
    if (!this.isAirborne) {
      if (ctrl.throttle > 0) {
        if (vForward >= -0.5) {
          const speedRatio = Math.max(0, Math.min(1.2, vForward / Math.max(3.2, maxSpeedMs)));
          const torqueFactor = Math.max(0.06, 1.0 - Math.pow(Math.min(1, speedRatio), 1.65) * 0.88);
          const lowGearTorque = this.lowGear ? 1.58 : 1.0;
          const turboKick = 1.0 + this.turboBoost * (engineLvl - 1) * 0.05;
          const boostBonus = this.isBoosting ? 7.0 : 0;
          longAccel +=
            (spec.baseAccel * engineTorqueMult * lowGearTorque * turboKick * torqueFactor * Math.min(1.22, driveGrip) +
              boostBonus) *
            ctrl.throttle;
        } else {
          longAccel += 18.0 * ctrl.throttle;
        }
      }

      if (ctrl.brake > 0) {
        if (vForward > 0.7) {
          longAccel -= 19.0 * Math.min(1.12, frontGripSum) * ctrl.brake;
        } else {
          const revCap = this.lowGear ? 5.5 : 9.2;
          if (vForward > -revCap) {
            const revTorque = (this.lowGear ? 9.5 : 7.4) * Math.min(1.15, driveGrip + 0.18);
            longAccel -= revTorque * ctrl.brake;
          }
        }
      }

      if (ctrl.handbrake && Math.abs(vForward) > 0.5) {
        longAccel -= Math.sign(vForward) * 6.8 * rearGripSum;
      }
    }

    // Сумарний опір: вдавлювання колії 4 колесами + в'язке тертя днища об гребінь болота/снігу!
    const totalBulldozeDrag = (leftBulldoze + rightBulldoze) * 0.24;
    const bellyViscousDrag = this.bellyScrape * (this.lowGear ? 2.6 : 4.8) * (0.35 + Math.min(1.2, Math.abs(vForward) * 0.25));
    const waterDrag = waterSubmersion * 1.6;

    const rollingDrag = this.isAirborne ? 0.12 : 0.62 + totalBulldozeDrag + bellyViscousDrag + waterDrag;
    const aeroDrag = 0.005 * vForward * Math.abs(vForward);

    const netDrag = Math.sign(vForward) * rollingDrag + aeroDrag;
    if (!this.isAirborne && ctrl.throttle === 0 && ctrl.brake === 0 && Math.abs(vForward) < rollingDrag * dt * 1.15) {
      vForward = 0;
    } else {
      vForward += (longAccel - netDrag) * dt;
    }

    // Захист від «мертвого зависання»: на пониженій + блокуванні диференціала авто повільно вигрібає навіть із глибокої ями!
    if (!this.isAirborne && (ctrl.throttle > 0.4 || ctrl.brake > 0.4) && Math.abs(vForward) < 0.85) {
      const crawlSign = ctrl.throttle >= ctrl.brake ? 1 : -1;
      const crawlMin = this.lowGear || this.diffLock ? 2.15 : tireMudBite > 1.0 ? 1.25 : 0.55;
      if (Math.abs(vForward) < crawlMin) {
        vForward += (crawlSign * crawlMin - vForward) * Math.min(1, dt * 3.5);
      }
    }

    const realLongG = (vForward - this.prevForwardSpeed) / Math.max(dt, 0.001);
    this.prevForwardSpeed = vForward;
    const weightShiftForward = Math.max(-0.26, Math.min(0.30, -realLongG * 0.019));
    const frontLoad = 1.0 + weightShiftForward;
    const rearLoad = 1.0 - weightShiftForward;

    // КЕРОВАНІСТЬ + ТЯГНУЧИЙ МОМЕНТ НЕРІВНОЇ КОЛІЇ (асиметрія лівого і правого бортів!)
    const speedSteerLimit = 1.0 / (1.0 + Math.abs(vForward) * 0.028);
    // Із заблокованим диференціалом на сухому асфальті радіус розвороту трохи більший (реалізм!)
    const diffSteerMult = this.diffLock && mudWheels === 0 && snowWheels === 0 ? 0.84 : 1.0;
    const maxSteerRad = 0.58 * (0.44 + 0.56 * speedSteerLimit) * diffSteerMult;
    const targetSteer = ctrl.steer * maxSteerRad;
    // У глибокому болоті кермо крутиться трохи в'язкіше
    const steerSpeed = 12.5 * (1.0 - Math.min(0.45, this.avgSinkDepth * 1.6));
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * steerSpeed);

    if (!this.isAirborne && Math.abs(vForward) > 1.2) {
      const rutYawPull = ((leftBulldoze - rightBulldoze) * 0.045 * Math.sign(vForward)) / (spec.massKg / 1280);
      this.yawRate += Math.max(-0.85, Math.min(0.85, rutYawPull)) * dt;
    }

    const moveFactor = Math.min(1, Math.abs(vForward) / 2.2);
    const reverseSign = vForward >= -0.2 ? 1 : -1;
    const airSteerScale = this.isAirborne ? 0.18 : 1.0;

    const baseTurnRate =
      (-this.steerAngle * spec.turnAgility * susp.tarmacBonus * moveFactor * reverseSign * airSteerScale) *
      Math.min(1.25, frontGripSum * frontLoad);

    let driftYawBoost = 0;
    const absSlipAngle = Math.atan2(Math.abs(vLateral), Math.max(1.6, Math.abs(vForward)));
    this.driftAngleDeg = (absSlipAngle * 180) / Math.PI;

    if (!this.isAirborne) {
      if (ctrl.handbrake && Math.abs(vForward) > 4.0 && Math.abs(ctrl.steer) > 0.05) {
        driftYawBoost = -ctrl.steer * 1.25 * spec.driftStability * reverseSign;
      } else if (ctrl.throttle > 0.5 && this.driftAngleDeg > 11 && Math.abs(ctrl.steer) > 0.05 && vForward > 4.5) {
        driftYawBoost = -ctrl.steer * 0.46 * spec.driftStability;
      }
    }

    const targetYawRate = baseTurnRate + driftYawBoost;
    const yawResponsiveness = this.isAirborne ? 2.2 : ctrl.handbrake ? 7.4 : 9.8 * Math.max(0.35, frontGripSum);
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
    const newVForward = prevWorldVx * nFwdX + prevWorldVz * nFwdZ;
    let newVLateral = prevWorldVx * nRightX + prevWorldVz * nRightZ;

    if (!this.isAirborne) {
      // Бічні стінки прорізаної колії трохи утримують машину всередині жолоба, але у заносі зад зносить м'яко!
      const rutWallHold = 1.0 + this.avgSinkDepth * 1.4;
      let lateralBite = (frontGripSum * frontLoad * 0.46 + rearGripSum * rearLoad * 0.54) * 18.5 * rutWallHold;
      if (ctrl.handbrake) {
        lateralBite *= 0.28;
      } else if (this.driftAngleDeg > 13 && ctrl.throttle > 0.4) {
        lateralBite *= spec.id === 's15' ? 0.54 : spec.id === 'charger' ? 0.58 : 0.65;
      }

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

    // 3D ВИСОТА КУЗОВА НА ДЕФОРМОВАНОМУ РЕЛЬЄФІ + ВІДТИСК КОЛІЇ!
    let groundHeightUnderCar = 0;
    let terrainSlopePitch = 0;
    let terrainSlopeRoll = 0;

    if (terrain) {
      const fl = terrain.sampleAt(this.x - nRightX * halfTrack + nFwdX * halfWb, this.z - nRightZ * halfTrack + nFwdZ * halfWb);
      const fr = terrain.sampleAt(this.x + nRightX * halfTrack + nFwdX * halfWb, this.z + nRightZ * halfTrack + nFwdZ * halfWb);
      const rl = terrain.sampleAt(this.x - nRightX * halfTrack - nFwdX * halfWb, this.z - nRightZ * halfTrack - nFwdZ * halfWb);
      const rr = terrain.sampleAt(this.x + nRightX * halfTrack - nFwdX * halfWb, this.z + nRightZ * halfTrack - nFwdZ * halfWb);

      const hFL = fl.worldHeight - this.wheels[0].sinkDepth * 0.52;
      const hFR = fr.worldHeight - this.wheels[1].sinkDepth * 0.52;
      const hRL = rl.worldHeight - this.wheels[2].sinkDepth * 0.52;
      const hRR = rr.worldHeight - this.wheels[3].sinkDepth * 0.52;

      groundHeightUnderCar = (hFL + hFR + hRL + hRR) * 0.25;
      const frontAvg = (hFL + hFR) * 0.5;
      const rearAvg = (hRL + hRR) * 0.5;
      const leftAvg = (hFL + hRL) * 0.5;
      const rightAvg = (hFR + hRR) * 0.5;

      terrainSlopePitch = Math.atan2(frontAvg - rearAvg, halfWb * 2.0);
      terrainSlopeRoll = Math.atan2(leftAvg - rightAvg, halfTrack * 2.0);

      // Індивідуальний хід кожного колеса по купинах!
      const cornerHeights = [hFL, hFR, hRL, hRR];
      for (let i = 0; i < 4; i++) {
        const targetOff = Math.max(-0.075, Math.min(0.075, cornerHeights[i] - groundHeightUnderCar));
        this.wheels[i].suspOffset += (targetOff - this.wheels[i].suspOffset) * Math.min(1, dt * 16);
      }
    }

    if (this.y > groundHeightUnderCar + 0.04 || this.vy > 0.45) {
      this.vy -= 20.5 * dt;
      this.y += this.vy * dt;
      if (this.y > groundHeightUnderCar + 0.07) {
        this.isAirborne = true;
        this.airTime += dt;
      } else {
        this.y = groundHeightUnderCar;
        if (this.isAirborne && this.airTime > 0.18) {
          this.justLanded = true;
          this.heaveVel = -Math.min(3.0, Math.abs(this.vy) * 0.30);
        }
        this.vy = 0;
        this.isAirborne = false;
        this.airTime = 0;
      }
    } else {
      this.y += (groundHeightUnderCar - this.y) * Math.min(1, dt * 22);
      this.vy = 0;
      this.isAirborne = false;
      this.airTime = 0;
    }
    this.airClearance = Math.max(0, this.y - groundHeightUnderCar);

    this.resolveWorldCollisions(layout, terrain);

    const curLatG = (newVLateral - this.prevLateralSpeed) / Math.max(dt, 0.001);
    this.prevLateralSpeed = newVLateral;

    this.isDrifting = !this.isAirborne && Math.abs(newVLateral) > 2.4 && Math.abs(newVForward) > 4.2;

    // ОБЕРТАННЯ КОЛІС, ПРОБУКСОВКА ТА ЖИВЕ ПРОДАВЛЮВАННЯ 3D-КОЛІЇ!
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const isRear = i >= 2;
      const isDriven = isAwdCar || this.diffLock || isRear;

      let slip = this.isAirborne ? 0 : Math.min(1.4, Math.abs(newVLateral) / 7.5);
      if (!this.isAirborne && isRear && ctrl.handbrake && speed > 2.5) {
        slip = Math.max(slip, 1.0);
      }

      // Коли машина гребе в снігу або болоті — ведучі колеса крутяться значно швидше за рух кузова!
      let spinLinearSpeed = newVForward;
      if (!this.isAirborne && isDriven && (ctrl.throttle > 0.15 || ctrl.brake > 0.15)) {
        const pedal = ctrl.throttle > 0.15 ? ctrl.throttle : -ctrl.brake * 0.7;
        const softFactor = w.surface === 'swamp_mud' ? 1.35 : w.surface === 'snow_verge' ? 0.95 : 0.18;
        const bogResistance = softFactor * (1.25 - Math.min(0.85, tireMudBite * 0.48)) + this.bellyScrape * 0.85;
        const wheelOverSpeed = pedal * (this.lowGear ? 5.2 : 13.5) * Math.max(0, bogResistance);

        if (Math.abs(newVForward + wheelOverSpeed) > Math.abs(newVForward) + 0.8) {
          spinLinearSpeed = newVForward + wheelOverSpeed;
          const spinSlip = Math.min(1.85, Math.abs(wheelOverSpeed) / 7.5);
          slip = Math.max(slip, spinSlip);
        }
      }

      if (isRear && ctrl.handbrake) {
        spinLinearSpeed = 0;
      }

      w.slipRatio = slip;
      w.wheelAngularVel = spinLinearSpeed / Math.max(0.18, wheelRadius);
      w.waterSpray =
        !this.isAirborne && w.puddleDepth > 0.15
          ? Math.min(1, ((Math.abs(spinLinearSpeed) + speed) / 14.0) * w.puddleDepth * 1.25)
          : 0;

      // Відбиваємо реальну 3D-колію з боковими брустверами під кожним колесом!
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

    if (terrain) {
      terrain.commitFrameUpdates();
    }

    if (this.isDrifting || (mudWheels >= 2 && speed > 3.5)) {
      const rate = this.isDrifting ? Math.abs(newVLateral) * 18 + speed * 4.0 : speed * 6.5;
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

    // Мікровібрація кузова, коли протектор риє грудки мерзлої землі чи болота!
    if (!this.isAirborne && (this.avgSinkDepth > 0.06 || this.bellyScrape > 0.1) && (speed > 1.2 || avgSlip > 0.45)) {
      const churnJitter = (Math.random() - 0.5) * 0.28 * (this.avgSinkDepth * 3.5 + avgSlip * 0.3);
      this.heaveVel += churnJitter;
    }

    const rollScale = 1.0 / susp.rollStiffness;
    const dynRoll = Math.max(-0.11, Math.min(0.11, (-newVLateral * 0.010 - curLatG * 0.0014) * rollScale));
    const dynPitch = Math.max(-0.075, Math.min(0.075, realLongG * 0.0028 * rollScale));

    const targetRoll = this.isAirborne ? this.bodyRoll * 0.96 : terrainSlopeRoll * 0.85 + dynRoll;
    const targetPitch = this.isAirborne
      ? Math.max(-0.24, Math.min(0.24, -this.vy * 0.022))
      : -terrainSlopePitch * 0.85 + dynPitch;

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

  private resolveWorldCollisions(layout: CityDistrictLayout, terrain?: DeformableTerrainSystem): void {
    const carRadius = Math.max(1.18, this.spec.width * 0.60);
    const armorRetain = Math.min(0.97, 0.90 + this.spec.ramPower * 0.035);

    // Стовбури засніжених ялин уздовж лісової дороги
    if (this.airClearance < 1.8) {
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
            this.vx -= nx * vn * 1.25;
            this.vz -= nz * vn * 1.25;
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

    const halfExt = terrain ? terrain.halfExtent : layout.halfExtent;
    const bound = halfExt - carRadius - 2.5;
    if (Math.abs(this.x) > bound) {
      const sign = Math.sign(this.x);
      this.x = sign * bound;
      if (this.vx * sign > 0) this.vx *= -0.35;
    }
    if (Math.abs(this.z) > bound) {
      const sign = Math.sign(this.z);
      this.z = sign * bound;
      if (this.vz * sign > 0) this.vz *= -0.35;
    }
  }
}
