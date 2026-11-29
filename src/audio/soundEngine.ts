import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';

/**
 * Тактильний звуковий рушій із роздільним звучанням покриттів:
 * - СУВОРО приглушено вереск сухого асфальту на снігу та в болоті!
 * - Додано м'який хрускіт пухкого снігу під колесами (Snow Crunch) та густе чавкання мокрої глини/води в болоті (Mud Churn)!
 * - Глибокий оксамитовий буркотливий бас вихлопу в нічному лісі без різкого високочастотного дзижчання.
 */
export class ProceduralSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private turboSpoolOsc: OscillatorNode | null = null;
  private turboSpoolGain: GainNode | null = null;

  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private snowCrunchGain: GainNode | null = null;
  private snowCrunchFilter: BiquadFilterNode | null = null;
  private mudChurnGain: GainNode | null = null;
  private mudChurnFilter: BiquadFilterNode | null = null;
  private waterSprayGain: GainNode | null = null;
  private nitroWhineOsc: OscillatorNode | null = null;
  private nitroGain: GainNode | null = null;
  private sharedNoiseBuffer: AudioBuffer | null = null;

  public muted = false;
  private initialized = false;
  private lastImpulseTime = 0;

  ensureStarted(): void {
    try {
      if (this.initialized) {
        if (this.ctx && this.ctx.state === 'suspended') {
          void this.ctx.resume();
        }
        return;
      }

      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.28;
      master.connect(ctx.destination);
      this.masterGain = master;

      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      oscMain.frequency.value = 54;

      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 27;

      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(13);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      filter.Q.value = 1.8;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.14;

      oscMain.connect(shaper);
      oscSub.connect(shaper);
      shaper.connect(filter);
      filter.connect(engGain);
      engGain.connect(master);

      oscMain.start();
      oscSub.start();

      this.engineOscMain = oscMain;
      this.engineOscSub = oscSub;
      this.engineFilter = filter;
      this.engineGain = engGain;

      const spoolOsc = ctx.createOscillator();
      spoolOsc.type = 'sine';
      spoolOsc.frequency.value = 1350;
      const spoolGain = ctx.createGain();
      spoolGain.gain.value = 0;
      spoolOsc.connect(spoolGain);
      spoolGain.connect(master);
      spoolOsc.start();
      this.turboSpoolOsc = spoolOsc;
      this.turboSpoolGain = spoolGain;

      const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.sharedNoiseBuffer = noiseBuf;

      // 1. Звук шин ТІЛЬКИ для чистого асфальту (м'якший Q = 3.0)
      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 880;
      screechFilter.Q.value = 3.0;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;

      // 2. Оксамитовий хрускіт і шурхіт пухкого лісового снігу під протектором!
      const snowSrc = ctx.createBufferSource();
      snowSrc.buffer = noiseBuf;
      snowSrc.loop = true;
      const snowFilter = ctx.createBiquadFilter();
      snowFilter.type = 'bandpass';
      snowFilter.frequency.value = 440;
      snowFilter.Q.value = 0.85;
      const snowGain = ctx.createGain();
      snowGain.gain.value = 0;
      snowSrc.connect(snowFilter);
      snowFilter.connect(snowGain);
      snowGain.connect(master);
      snowSrc.start();
      this.snowCrunchFilter = snowFilter;
      this.snowCrunchGain = snowGain;

      // 3. Густе низькочастотне місіння та чавкання болотної глини!
      const mudSrc = ctx.createBufferSource();
      mudSrc.buffer = noiseBuf;
      mudSrc.loop = true;
      const mudFilter = ctx.createBiquadFilter();
      mudFilter.type = 'lowpass';
      mudFilter.frequency.value = 310;
      mudFilter.Q.value = 1.9;
      const mudGain = ctx.createGain();
      mudGain.gain.value = 0;
      mudSrc.connect(mudFilter);
      mudFilter.connect(mudGain);
      mudGain.connect(master);
      mudSrc.start();
      this.mudChurnFilter = mudFilter;
      this.mudChurnGain = mudGain;

      // 4. Водні бризки калюж у колії
      const waterSrc = ctx.createBufferSource();
      waterSrc.buffer = noiseBuf;
      waterSrc.loop = true;
      const waterFilter = ctx.createBiquadFilter();
      waterFilter.type = 'bandpass';
      waterFilter.frequency.value = 1850;
      waterFilter.Q.value = 1.0;
      const waterGain = ctx.createGain();
      waterGain.gain.value = 0;
      waterSrc.connect(waterFilter);
      waterFilter.connect(waterGain);
      waterGain.connect(master);
      waterSrc.start();
      this.waterSprayGain = waterGain;

      const nitroOsc = ctx.createOscillator();
      nitroOsc.type = 'sine';
      nitroOsc.frequency.value = 640;
      const nitroGain = ctx.createGain();
      nitroGain.gain.value = 0;
      nitroOsc.connect(nitroGain);
      nitroGain.connect(master);
      nitroOsc.start();
      this.nitroWhineOsc = nitroOsc;
      this.nitroGain = nitroGain;

      this.initialized = true;
    } catch {
      // ignore restricted audio environments
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.safeSetTarget(this.masterGain.gain, this.muted ? 0 : 0.28, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  private safeSetTarget(param: AudioParam | undefined | null, val: number, now: number, tc: number): void {
    if (!param || !Number.isFinite(val) || !Number.isFinite(now)) return;
    param.setTargetAtTime(val, now, tc);
  }

  update(car: VehiclePhysics, ctrl: ControlState, coneHits: number): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;

    try {
      const now = this.ctx.currentTime;
      const safeRpm = Number.isFinite(car.rpm) ? Math.max(600, Math.min(9000, car.rpm)) : 900;
      const safeKmh = Number.isFinite(car.speedKmh) ? Math.max(0, Math.min(300, car.speedKmh)) : 0;

      const id = car.spec.id;
      const pitchMult = id === 'charger' ? 0.72 : id === 'supra' ? 0.94 : id === 'ae86' ? 1.12 : 0.98;
      const baseFreq = (32 + (safeRpm / 7500) * 136) * pitchMult;

      this.safeSetTarget(this.engineOscMain?.frequency, baseFreq, now, 0.035);
      this.safeSetTarget(this.engineOscSub?.frequency, baseFreq * (id === 'charger' ? 0.48 : 0.5), now, 0.035);

      const cutoff = 175 + (safeRpm / 7500) * 1150 + ctrl.throttle * 540;
      this.safeSetTarget(this.engineFilter?.frequency, cutoff, now, 0.045);
      this.safeSetTarget(this.engineGain?.gain, 0.11 + ctrl.throttle * 0.14, now, 0.05);

      const engLvl = car.tuning.engineLevel;
      const spoolVol = engLvl >= 2 ? car.turboBoost * (0.012 + (engLvl - 1) * 0.009) : 0;
      const spoolFreq = id === 'charger' ? 920 + car.turboBoost * 1050 : 1480 + car.turboBoost * 1450;
      this.safeSetTarget(this.turboSpoolGain?.gain, spoolVol, now, 0.04);
      this.safeSetTarget(this.turboSpoolOsc?.frequency, spoolFreq, now, 0.04);

      if (car.justTriggeredFlutter && engLvl >= 2 && id !== 'charger') {
        this.playTurboFlutter(engLvl);
      }

      const maxSlip = Math.max(car.wheels[2].slipRatio || 0, car.wheels[3].slipRatio || 0);
      const avgWheelLin =
        ((Math.abs(car.wheels[0].wheelAngularVel) +
          Math.abs(car.wheels[1].wheelAngularVel) +
          Math.abs(car.wheels[2].wheelAngularVel) +
          Math.abs(car.wheels[3].wheelAngularVel)) *
          0.25) *
        0.29;
      const totalSpray =
        ((car.wheels[0].waterSpray || 0) +
          (car.wheels[1].waterSpray || 0) +
          (car.wheels[2].waterSpray || 0) +
          (car.wheels[3].waterSpray || 0)) *
        0.25;

      const isAsphalt = car.dominantBiome === 'asphalt_dry' || car.dominantBiome === 'asphalt_wet';
      const isSnow = car.dominantBiome === 'snow_verge';
      const isMud = car.dominantBiome === 'swamp_mud';

      // Вереск гуми — СТРОГО тільки на асфальті!
      const screechTarget =
        isAsphalt && maxSlip > 0.48 && safeKmh > 22 ? Math.min(0.16, (maxSlip - 0.45) * 0.22) : 0;
      this.safeSetTarget(this.screechGain?.gain, screechTarget, now, 0.05);
      this.safeSetTarget(this.screechFilter?.frequency, 820 + Math.min(420, safeKmh * 2.0), now, 0.05);

      // Хрускіт і шурхіт снігу під шинами!
      const snowTarget =
        isSnow && avgWheelLin > 0.8 ? Math.min(0.24, avgWheelLin * 0.008 + maxSlip * 0.09) : 0;
      this.safeSetTarget(this.snowCrunchGain?.gain, snowTarget, now, 0.04);
      this.safeSetTarget(this.snowCrunchFilter?.frequency, 380 + Math.min(420, avgWheelLin * 11), now, 0.05);

      // Густе чавкання та гребля болотної жижі!
      const mudTarget =
        isMud && avgWheelLin > 0.6 ? Math.min(0.30, avgWheelLin * 0.010 + maxSlip * 0.14) : 0;
      this.safeSetTarget(this.mudChurnGain?.gain, mudTarget, now, 0.04);
      this.safeSetTarget(this.mudChurnFilter?.frequency, 240 + maxSlip * 210, now, 0.05);

      const sprayTarget = Math.min(0.22, totalSpray * 0.28);
      this.safeSetTarget(this.waterSprayGain?.gain, sprayTarget, now, 0.04);

      this.safeSetTarget(this.nitroGain?.gain, car.isBoosting ? 0.06 : 0, now, 0.05);
      this.safeSetTarget(this.nitroWhineOsc?.frequency, 660 + safeKmh * 3.8, now, 0.06);

      if (car.justShifted && safeKmh > 32) {
        this.playImpulse(engLvl >= 3 ? 140 : 115, 0.07, 0.14);
      }

      for (const ev of car.collisionEvents) {
        if (!ev.isScrape && ev.impactSpeed > 4.0) {
          this.playImpulse(78, 0.12, Math.min(0.32, ev.impactSpeed * 0.028));
          break;
        }
      }

      if (coneHits > 0) {
        this.playImpulse(340 + Math.random() * 120, 0.05, Math.min(0.16, coneHits * 0.06));
      }
      if (car.suspensionThump > 0.16) {
        this.playImpulse(76 + Math.random() * 22, 0.085, Math.min(0.20, car.suspensionThump * 0.18));
        car.suspensionThump = 0;
      }
    } catch {
      // safe fallback
    }
  }

  private playTurboFlutter(engineLvl: number): void {
    if (!this.ctx || !this.masterGain || !this.sharedNoiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const pulses = Math.min(4, 1 + engineLvl);

    const src = this.ctx.createBufferSource();
    src.buffer = this.sharedNoiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400, now);
    bp.frequency.exponentialRampToValueAtTime(1350, now + pulses * 0.058);
    bp.Q.value = 4.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);

    const baseVol = 0.045 + (engineLvl - 2) * 0.024;
    for (let i = 0; i < pulses; i++) {
      const t0 = now + i * 0.055;
      const peak = baseVol * Math.pow(0.74, i);
      g.gain.setValueAtTime(0.002, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.016);
      g.gain.exponentialRampToValueAtTime(0.002, t0 + 0.050);
    }

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      g.disconnect();
    };
    src.start(now);
    src.stop(now + pulses * 0.06 + 0.02);
  }

  private playImpulse(freq: number, duration: number, volume: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpulseTime < 0.05) return;
    const safeVol = Math.max(0.002, Math.min(0.4, volume));
    if (!Number.isFinite(freq) || !Number.isFinite(safeVol)) return;

    this.lastImpulseTime = now;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + duration);

    g.gain.setValueAtTime(safeVol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}
