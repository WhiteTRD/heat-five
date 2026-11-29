import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';

/**
 * Звуковий рушій на Web Audio API із характером під кожне авто та рівень прокачки:
 * - Різний тембр мотора: басовитий V8 для Dom's Charger 70, високообертовий JDM 4-цил. для AE86/S15,
 *   оксамитова рядна «шістка» RB26 для Skyline GT-34!
 * - На рівнях Двигуна 2–5 додається свист турбіни/компресора під газом та легендарний
 *   клапан перепуску «stu-tu-tu» (turbo flutter) при скиданні газу і вході в дрифт!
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
      master.gain.value = this.muted ? 0 : 0.32;
      master.connect(ctx.destination);
      this.masterGain = master;

      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      oscMain.frequency.value = 58;

      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 29;

      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(26);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      filter.Q.value = 2.6;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.22;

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

      // Тонкий свист турбіни / механічного нагнітача при розгоні на прокачаних моторах
      const spoolOsc = ctx.createOscillator();
      spoolOsc.type = 'sine';
      spoolOsc.frequency.value = 1400;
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

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;

      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1050;
      screechFilter.Q.value = 6.0;

      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;

      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();

      this.screechFilter = screechFilter;
      this.screechGain = screechGain;

      const waterSrc = ctx.createBufferSource();
      waterSrc.buffer = noiseBuf;
      waterSrc.loop = true;

      const waterFilter = ctx.createBiquadFilter();
      waterFilter.type = 'bandpass';
      waterFilter.frequency.value = 2450;
      waterFilter.Q.value = 1.1;

      const waterGain = ctx.createGain();
      waterGain.gain.value = 0;

      waterSrc.connect(waterFilter);
      waterFilter.connect(waterGain);
      waterGain.connect(master);
      waterSrc.start();

      this.waterSprayGain = waterGain;

      const nitroOsc = ctx.createOscillator();
      nitroOsc.type = 'sine';
      nitroOsc.frequency.value = 680;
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
      this.safeSetTarget(this.masterGain.gain, this.muted ? 0 : 0.32, this.ctx.currentTime, 0.04);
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

      // Індивідуальний тембр двигуна під клас авто
      const id = car.spec.id;
      const pitchMult = id === 'charger' ? 0.74 : id === 'raptor' ? 0.82 : id === 'ae86' ? 1.12 : 1.0;
      const baseFreq = (34 + (safeRpm / 7500) * 144) * pitchMult;

      this.safeSetTarget(this.engineOscMain?.frequency, baseFreq, now, 0.03);
      this.safeSetTarget(this.engineOscSub?.frequency, baseFreq * (id === 'charger' ? 0.48 : 0.5), now, 0.03);

      const cutoff = 230 + (safeRpm / 7500) * 1450 + ctrl.throttle * 620;
      this.safeSetTarget(this.engineFilter?.frequency, cutoff, now, 0.04);
      this.safeSetTarget(this.engineGain?.gain, 0.17 + ctrl.throttle * 0.13, now, 0.05);

      // Свист турбіни / компресора Blower пропорційно тиску наддуву та рівню двигуна!
      const engLvl = car.tuning.engineLevel;
      const spoolVol = engLvl >= 2 ? car.turboBoost * (0.015 + (engLvl - 1) * 0.012) : 0;
      const spoolFreq = id === 'charger' ? 950 + car.turboBoost * 1150 : 1550 + car.turboBoost * 1650;
      this.safeSetTarget(this.turboSpoolGain?.gain, spoolVol, now, 0.04);
      this.safeSetTarget(this.turboSpoolOsc?.frequency, spoolFreq, now, 0.04);

      if (car.justTriggeredFlutter && engLvl >= 2 && id !== 'charger') {
        this.playTurboFlutter(engLvl);
      }

      const maxSlip = Math.max(car.wheels[2].slipRatio || 0, car.wheels[3].slipRatio || 0);
      const totalSpray =
        ((car.wheels[0].waterSpray || 0) +
          (car.wheels[1].waterSpray || 0) +
          (car.wheels[2].waterSpray || 0) +
          (car.wheels[3].waterSpray || 0)) *
        0.25;

      const screechTarget =
        maxSlip > 0.42 && safeKmh > 15
          ? Math.min(0.22, (maxSlip - 0.38) * 0.26 * Math.max(0, 1 - totalSpray * 0.65))
          : 0;
      this.safeSetTarget(this.screechGain?.gain, screechTarget, now, 0.04);
      this.safeSetTarget(this.screechFilter?.frequency, 920 + Math.min(500, safeKmh * 2.4), now, 0.05);

      const sprayTarget = Math.min(0.30, totalSpray * 0.36 + (car.hydroplaneLevel || 0) * 0.14);
      this.safeSetTarget(this.waterSprayGain?.gain, sprayTarget, now, 0.03);

      this.safeSetTarget(this.nitroGain?.gain, car.isBoosting ? 0.08 : 0, now, 0.05);
      this.safeSetTarget(this.nitroWhineOsc?.frequency, 700 + safeKmh * 4.2, now, 0.06);

      if (car.justShifted && safeKmh > 30) {
        this.playImpulse(engLvl >= 3 ? 155 : 125, 0.075, engLvl >= 3 ? 0.22 : 0.14);
      }

      for (const ev of car.collisionEvents) {
        if (!ev.isScrape && ev.impactSpeed > 3.2) {
          this.playImpulse(85, 0.13, Math.min(0.42, ev.impactSpeed * 0.032));
          break;
        }
      }

      if (coneHits > 0) {
        this.playImpulse(390 + Math.random() * 140, 0.055, Math.min(0.20, coneHits * 0.07));
      }
    } catch {
      // safe fallback
    }
  }

  /**
   * Синтезує фірмовий JDM перепускний звук турбіни «stu-tu-tu-tu» при скиданні газу!
   */
  private playTurboFlutter(engineLvl: number): void {
    if (!this.ctx || !this.masterGain || !this.sharedNoiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const pulses = Math.min(4, 1 + engineLvl);

    const src = this.ctx.createBufferSource();
    src.buffer = this.sharedNoiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2600, now);
    bp.frequency.exponentialRampToValueAtTime(1450, now + pulses * 0.058);
    bp.Q.value = 5.5;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);

    const baseVol = 0.06 + (engineLvl - 2) * 0.032;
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
    if (now - this.lastImpulseTime < 0.045) return;
    const safeVol = Math.max(0.002, Math.min(0.5, volume));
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
    osc.stop(now + duration + 0.01);
  }
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const nSamples = 256;
  const curve = new Float32Array(new ArrayBuffer(nSamples * 4));
  for (let i = 0; i < nSamples; i++) {
    const x = (i * 2) / nSamples - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}
