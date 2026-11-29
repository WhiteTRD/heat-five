import { ControlState } from '../core/input';
import { CityDistrictLayout, sampleWorldSurface, SurfaceKind } from '../world/cityLayout';
import { TireCompound, WeatherPreset } from '../world/weatherPresets';

export interface WheelTelemetry {
  wx: number;
  wz: number;
  surface: SurfaceKind;
  puddleDepth: number;
  slipRatio: number; // 0..1+ для слідів шин та диму
  waterSpray: number; // 0..1 інтенсивність бризок
}

export interface CollisionEvent {
  wx: number;
  wz: number;
  nx: number;
  nz: number;
  impactSpeed: number; // м/с
  isScrape: boolean;
}

export class VehiclePhysics {
  // Позиція і орієнтація (yaw = 0 означає рух уздовж -Z, тобто «вгору» екрана як у референсі!)
  public x = 0.6;
  public z = -2.5;
  public yaw = 0;

  // Лінійна і кутова швидкості у світових координатах
  public vx = 0;
  public vz = 0;
  public yawRate = 0;

  // Кермо та трансмісія
  public steerAngle = 0;
  public gear = 1;
  public rpm = 950;
  private shiftCooldown = 0;
  public justShifted = false;

  // Нітро та комбо дрифту
  public nitroCharge = 0.85; // 0..1
  public isBoosting = false;
  public driftAngleDeg = 0;
  public isDrifting = false;
  public hydroplaneLevel = 0; // 0..1 «шини пливуть»
  public rearTireHeat = 0; // 0..1 для сухого асфальту

  // Очки стилю у тестовій пісочниці Фази 1
  public totalScore = 0;
  public currentCombo = 0;
  public comboMultiplier = 1.0;
  private comboBankTimer = 0;

  // Візуальна пружинна підвіска кузова (радіани / метри)
  public bodyRoll = 0;
  public bodyPitch = 0;
  public bodyHeave = 0;
  private heaveVel = 0;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;

  // Габарити кузова
  public readonly halfWidth = 0.96;
  public readonly halfLength = 2.12;
  public readonly wheelbase = 2.64;

  // Телеметрія 4 коліс: [FL, FR, RL, RR]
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
    this.rpm = 950;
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

    // Вектори авто (yaw = 0 -> forward = (0, -1), right = (1, 0))
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    // Проєкції швидкості у локальні осі авто
    let vForward = this.vx * fwdX + this.vz * fwdZ;
    let vLateral = this.vx * rightX + this.vz * rightZ;
    const speed = Math.hypot(vForward, vLateral);

    // Оновлюємо координати 4 коліс та семплимо покриття під кожним колесом!
    const wheelOffsets: [number, number][] = [
      [-0.84, 1.30], // FL
      [0.84, 1.30], // FR
      [-0.86, -1.32], // RL
      [0.86, -1.32], // RR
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

      if (sample.onSidewalk && !prevOnSidewalk && speed > 4) {
        curbBump = Math.max(curbBump, Math.min(1, speed / 28));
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
      this.heaveVel += curbBump * 2.1;
    }

    // Розрахунок аквапланування («шини пливуть» при вльоті у воду на швидкості)
    const hydroSpeedThreshold = 17.5 * tires.hydroplaneResist; // ~63 км/год на універсалі, ~37 км/год на сліках!
    let targetHydro = 0;
    if (!weather.isIceMode && puddleSubmersion > 0.12 && speed > hydroSpeedThreshold) {
      const overSpeed = Math.min(1.3, (speed - hydroSpeedThreshold) / 18.0);
      targetHydro = Math.min(1, puddleSubmersion * overSpeed * weather.hydroplaneSeverity * 1.45);
    } else if (weather.isIceMode && puddleSubmersion > 0.15 && speed > 10) {
      // Індикатор ковзання на чорному льоду
      targetHydro = Math.min(1, (puddleSubmersion * 1.15) / Math.max(0.65, tires.iceGripMult));
    }

    const hydroLerp = targetHydro > this.hydroplaneLevel ? 11.0 : 4.5;
    this.hydroplaneLevel += (targetHydro - this.hydroplaneLevel) * Math.min(1, dt * hydroLerp);

    // Асиметричний водяний опір (якщо лише праві колеса влетіли в калюжу — авто тягне вправо, якщо ліві — вліво!)
    if (!weather.isIceMode && speed > 14 && Math.abs(rightWater - leftWater) > 0.18) {
      const waterPull = (rightWater - leftWater) * (speed / 35) * 1.35;
      this.yawRate -= waterPull * dt;
    }

    // Розігрів задніх шин у затяжному сухому дрифті
    const absSlipAngle = Math.atan2(Math.abs(vLateral), Math.max(2.0, Math.abs(vForward)));
    this.driftAngleDeg = (absSlipAngle * 180) / Math.PI;
    if (weather.wetness < 0.15 && this.driftAngleDeg > 18 && speed > 12) {
      this.rearTireHeat = Math.min(1, this.rearTireHeat + dt * 0.12);
    } else {
      this.rearTireHeat = Math.max(0, this.rearTireHeat - dt * (weather.wetness > 0.4 ? 0.45 : 0.18));
    }
    rearGripSum *= 1.0 - this.rearTireHeat * 0.16;

    // 5-ступенева КПП та оберти двигуна
    const gearMaxSpeeds = [13.5, 22.5, 32.5, 43.0, 55.5]; // м/с (~200 км/год макс без нітро)
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const absFwd = Math.abs(vForward);
    if (this.shiftCooldown <= 0) {
      if (this.gear < 5 && absFwd > gearMaxSpeeds[this.gear - 1] * 0.92 && ctrl.throttle > 0.3) {
        this.gear++;
        this.shiftCooldown = 0.22;
        this.justShifted = true;
      } else if (this.gear > 1 && absFwd < gearMaxSpeeds[this.gear - 2] * 0.74) {
        this.gear--;
        this.shiftCooldown = 0.18;
      }
    }
    const gearCap = gearMaxSpeeds[this.gear - 1];
    const targetRpm = 950 + Math.min(1.06, absFwd / gearCap) * 6200 + ctrl.throttle * 450;
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 14);

    // Нітро
    this.isBoosting = ctrl.nitro && this.nitroCharge > 0.03 && ctrl.throttle > 0.1;
    if (this.isBoosting) {
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.28);
    } else if (absFwd > 15) {
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.022);
    }

    // Поздовжні сили (газ, гальмо, задній хід, опір повітря та снігу)
    const maxSpeedMs = this.isBoosting ? 64.0 : 54.0; // ~195–230 км/год
    const tractionGrip = (frontGripSum * 0.35 + rearGripSum * 0.65) * (1 - this.hydroplaneLevel * 0.45);
    let longAccel = 0;

    if (ctrl.throttle > 0) {
      if (vForward >= -0.5) {
        const speedRatio = Math.min(1, vForward / maxSpeedMs);
        const torqueFactor = 1.0 - speedRatio * speedRatio * 0.78;
        const boostBonus = this.isBoosting ? 13.5 : 0;
        longAccel += (19.5 * torqueFactor * Math.min(1.12, tractionGrip) + boostBonus) * ctrl.throttle;
      } else {
        // Гальмування газом із заднього ходу
        longAccel += 28.0 * ctrl.throttle;
      }
    }

    if (ctrl.brake > 0) {
      if (vForward > 1.2) {
        longAccel -= 27.5 * Math.min(1.1, frontGripSum) * (1 - this.hydroplaneLevel * 0.5) * ctrl.brake;
      } else {
        // Задній хід
        const revCap = 15.0;
        if (vForward > -revCap) {
          longAccel -= 11.5 * ctrl.brake;
        }
      }
    }

    if (ctrl.handbrake && Math.abs(vForward) > 0.8) {
      longAccel -= Math.sign(vForward) * 11.0 * rearGripSum;
    }

    // Опір кочення, аеродинаміка, снігові замети на узбіччі та калюжі
    const onSnowVerge =
      this.wheels[0].surface === 'snow_verge' ||
      this.wheels[1].surface === 'snow_verge' ||
      this.wheels[2].surface === 'snow_verge' ||
      this.wheels[3].surface === 'snow_verge';
    const rollingDrag = onSnowVerge ? 4.8 : puddleSubmersion > 0.3 && !weather.isIceMode ? 2.1 : 0.95;
    const aeroDrag = 0.0042 * vForward * Math.abs(vForward);
    vForward += (longAccel - Math.sign(vForward) * rollingDrag - aeroDrag) * dt;
    if (ctrl.throttle === 0 && ctrl.brake === 0 && Math.abs(vForward) < 0.18) {
      vForward = 0;
    }

    // Перенос ваги між осями (ключ до приємного входу в дрифт під гальмуванням!)
    const realLongG = (vForward - this.prevForwardSpeed) / Math.max(dt, 0.001);
    this.prevForwardSpeed = vForward;
    const weightShiftForward = Math.max(-0.28, Math.min(0.32, -realLongG * 0.014));
    const frontLoad = 1.0 + weightShiftForward;
    const rearLoad = 1.0 - weightShiftForward;

    // Кермо зі швидкісним згладжуванням та контр-рулінням
    const speedSteerLimit = 1.0 / (1.0 + Math.abs(vForward) * 0.022);
    const maxSteerRad = 0.62 * (0.42 + 0.58 * speedSteerLimit);
    const targetSteer = ctrl.steer * maxSteerRad;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 13.5);

    // Аквапланування знижує реакцію передніх коліс («кермо пустіє, машина пливе»)
    const hydroSteerPenalty = weather.isIceMode
      ? 1.0 - this.hydroplaneLevel * 0.45
      : 1.0 - this.hydroplaneLevel * 0.62;

    const moveFactor = Math.min(1, Math.abs(vForward) / 3.2);
    const reverseSign = vForward >= -0.2 ? 1 : -1;

    // Обертальний момент керма + силовий занос під газом / ручником
    // У правій системі координат Three.js (+Y вгору): поворот ВЛІВО (steer < 0) збільшує yaw (+yawRate), ВПРАВО (steer > 0) зменшує yaw (-yawRate)
    const baseTurnRate =
      (-this.steerAngle * 4.4 * moveFactor * reverseSign) *
      Math.min(1.2, frontGripSum * frontLoad) *
      hydroSteerPenalty;

    let driftYawBoost = 0;
    if (ctrl.handbrake && Math.abs(vForward) > 6 && Math.abs(ctrl.steer) > 0.05) {
      driftYawBoost = -ctrl.steer * 1.45 * reverseSign;
    } else if (ctrl.throttle > 0.5 && this.driftAngleDeg > 12 && Math.abs(ctrl.steer) > 0.05 && vForward > 8) {
      driftYawBoost = -ctrl.steer * 0.55;
    }

    // Плавний асист стабілізації, щоб на клавіатурі занос тримався соковито без неконтрольованих «дзиґ»
    const targetYawRate = baseTurnRate + driftYawBoost;
    const yawResponsiveness = ctrl.handbrake ? 7.5 : 10.5 * Math.max(0.35, frontGripSum * hydroSteerPenalty);
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * yawResponsiveness);
    if (Math.abs(ctrl.steer) < 0.05 && !ctrl.handbrake) {
      this.yawRate *= Math.max(0, 1 - dt * 5.5);
    }

    this.yaw += this.yawRate * dt;

    // Оновлюємо вектори після повороту кузова, переводимо швидкість і гасимо поперечне ковзання за рівнем зачепу!
    const nSin = Math.sin(this.yaw);
    const nCos = Math.cos(this.yaw);
    const nFwdX = -nSin;
    const nFwdZ = -nCos;
    const nRightX = nCos;
    const nRightZ = -nSin;

    // Перерахунок у нову систему координат кузова (щоб при повороті з'являвся чесний боковий імпульс інерції!)
    const prevWorldVx = fwdX * vForward + rightX * vLateral;
    const prevWorldVz = fwdZ * vForward + rightZ * vLateral;
    let newVForward = prevWorldVx * nFwdX + prevWorldVz * nFwdZ;
    let newVLateral = prevWorldVx * nRightX + prevWorldVz * nRightZ;

    // Скільки бокової швидкості шини здатні «з'їсти» за цей тік:
    // на сухому сліку — високе бокове тертя (різкий поворот), на ручнику/калюжі/льоду — глибокий дрифт!
    let lateralBite = (frontGripSum * frontLoad * 0.45 + rearGripSum * rearLoad * 0.55) * 24.0;
    if (ctrl.handbrake) {
      lateralBite *= 0.30;
    } else if (this.driftAngleDeg > 15 && ctrl.throttle > 0.4) {
      lateralBite *= 0.62; // підтримання заносу газом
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

    // Переміщення авто та перевірка колізій із будівлями й периметром району
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.resolveWorldCollisions(layout);

    // Оновлюємо телеметрію сліпу коліс та бризок калюж
    const curLatG = (newVLateral - this.prevLateralSpeed) / Math.max(dt, 0.001);
    this.prevLateralSpeed = newVLateral;

    this.isDrifting = Math.abs(newVLateral) > 3.6 && Math.abs(newVForward) > 6.5;

    for (let i = 0; i < 4; i++) {
      const isRear = i >= 2;
      let slip = Math.min(1.4, Math.abs(newVLateral) / 11.5);
      if (isRear && ctrl.handbrake && speed > 4) slip = Math.max(slip, 1.0);
      if (isRear && ctrl.throttle > 0.8 && absFwd < 9) slip = Math.max(slip, 0.65); // пробуксовка зі старту
      this.wheels[i].slipRatio = slip;

      const inWater = this.wheels[i].surface === 'puddle' && !weather.isIceMode;
      this.wheels[i].waterSpray = inWater ? Math.min(1, (speed / 22) * this.wheels[i].puddleDepth * 1.4) : 0;
    }

    // Скоринг дрифту й зарядка Нітро від стильної їзди
    if (this.isDrifting) {
      const driftRate = (Math.abs(newVLateral) * 18 + speed * 3.5) * weather.driftMultiplier;
      this.currentCombo += driftRate * dt;
      this.comboMultiplier = Math.min(5.0, this.comboMultiplier + dt * 0.18 * weather.driftMultiplier);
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

    // Пружини візуального кузова (крен у дрифті, клювок при гальмуванні)
    const targetRoll = Math.max(-0.11, Math.min(0.11, -newVLateral * 0.0085 - curLatG * 0.0012));
    const targetPitch = Math.max(-0.075, Math.min(0.075, realLongG * 0.0022));
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 11);
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, dt * 11);

    // Вертикальна пружина на бордюрах
    const springForce = -this.bodyHeave * 95.0 - this.heaveVel * 12.5;
    this.heaveVel += springForce * dt;
    this.bodyHeave += this.heaveVel * dt;
  }

  private resolveWorldCollisions(layout: CityDistrictLayout): void {
    const carRadius = 1.38;

    // 1. Стіни будівель (округлене коло-в-AABB для м'якого ковзання вздовж стін з іскрами!)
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
          // Відскок нормальної складової + легке тертя вздовж стіни
          this.vx -= nx * vn * 1.28;
          this.vz -= nz * vn * 1.28;
          this.vx *= 0.94;
          this.vz *= 0.94;

          // Доворот кузова вздовж стіни
          const cross = nx * this.vz - nz * this.vx;
          this.yawRate += Math.max(-3.5, Math.min(3.5, cross * 0.06));

          if (impactSpeed > 9.5) {
            // Жорсткий удар скидає поточне незафіксоване комбо
            this.currentCombo = 0;
            this.comboMultiplier = 1.0;
          }

          this.collisionEvents.push({
            wx: closestX,
            wz: closestZ,
            nx,
            nz,
            impactSpeed,
            isScrape: impactSpeed < 7.5 && this.speedMs > 5.0,
          });
        }
      }
    }

    // 2. Колізії з припаркованими воксельними авто (пружний удар з іскрами!)
    for (let i = 0; i < layout.parkedCars.length; i++) {
      const pc = layout.parkedCars[i];
      const dx = this.x - pc.x;
      const dz = this.z - pc.z;
      const minDist = carRadius + 1.32;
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
          this.vx -= nx * vn * 1.42;
          this.vz -= nz * vn * 1.42;
          this.collisionEvents.push({
            wx: pc.x + nx * 1.2,
            wz: pc.z + nz * 1.2,
            nx,
            nz,
            impactSpeed,
            isScrape: impactSpeed < 6.5,
          });
        }
      }
    }

    // 3. Зовнішній периметр тестового району (відбійники)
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
          isScrape: impactSpeed < 7.5 && this.speedMs > 5.0,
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
          isScrape: impactSpeed < 7.5 && this.speedMs > 5.0,
        });
      }
    }
  }
}
