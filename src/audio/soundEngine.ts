import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';

/**
 * Процедурний звуковий рушій на Web Audio API (без зовнішніх MP3-залежностей):
 * - Багатошаровий синтезатор двигуна (RPM + навантаження дроселя + простріли КПП + свист Нітро)
 * - Вереск сухих шин у дрифті
 * - Характерне водяне шипіння («шини пливуть») при вльоті в калюжі
 * - Звуки ударів кузова та розльоту дорожніх конусів
 */
export class ProceduralSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private waterSprayGain: GainNode | null = null;
  private nitroWhineOsc: OscillatorNode | null = null;
  private nitroGain: GainNode | null = null;

  public muted = false;
  private initialized = false;

  ensureStarted(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.34;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 1. Синтезатор двигуна (Sawtooth + Sub Triangle через Waveshaper і резонансний фільтр)
    const oscMain = ctx.createOscillator();
    oscMain.type = 'sawtooth';
    oscMain.frequency.value = 58;

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 29;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDistortionCurve(28);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 2.8;

    const engGain = ctx.createGain();
    engGain.gain.value = 0.24;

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

    // 2. Буфер білого шуму для шин і калюж
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Вереск шин у дрифті
    const screechSrc = ctx.createBufferSource();
    screechSrc.buffer = noiseBuf;
    screechSrc.loop = true;

    const screechFilter = ctx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1050;
    screechFilter.Q.value = 6.5;

    const screechGain = ctx.createGain();
    screechGain.gain.value = 0;

    screechSrc.connect(screechFilter);
    screechFilter.connect(screechGain);
    screechGain.connect(master);
    screechSrc.start();

    this.screechFilter = screechFilter;
    this.screechGain = screechGain;

    // Шипіння води та аквапланування на калюжах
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

    // Свист турбіни / Нітро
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
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.34, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  update(car: VehiclePhysics, ctrl: ControlState, coneHits: number): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Оберти та тембр двигуна
    const baseFreq = 36 + (car.rpm / 7500) * 145;
    this.engineOscMain?.frequency.setTargetAtTime(baseFreq, now, 0.03);
    this.engineOscSub?.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.03);

    const cutoff = 240 + (car.rpm / 7500) * 1450 + ctrl.throttle * 650;
    this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.04);
    this.engineGain?.gain.setTargetAtTime(0.18 + ctrl.throttle * 0.14, now, 0.05);

    // Вереск шин залежить від сліпу та сухості покриття
    const maxSlip = Math.max(car.wheels[2].slipRatio, car.wheels[3].slipRatio);
    const totalSpray =
      (car.wheels[0].waterSpray + car.wheels[1].waterSpray + car.wheels[2].waterSpray + car.wheels[3].waterSpray) *
      0.25;

    const screechTarget =
      maxSlip > 0.42 && car.speedKmh > 18
        ? Math.min(0.24, (maxSlip - 0.38) * 0.28 * (1 - totalSpray * 0.65))
        : 0;
    this.screechGain?.gain.setTargetAtTime(screechTarget, now, 0.04);
    this.screechFilter?.frequency.setTargetAtTime(920 + Math.min(500, car.speedKmh * 2.4), now, 0.05);

    // Водяний шурхіт калюж / аквапланування
    const sprayTarget = Math.min(0.32, totalSpray * 0.38 + car.hydroplaneLevel * 0.14);
    this.waterSprayGain?.gain.setTargetAtTime(sprayTarget, now, 0.03);

    // Свист Нітро
    this.nitroGain?.gain.setTargetAtTime(car.isBoosting ? 0.09 : 0, now, 0.05);
    this.nitroWhineOsc?.frequency.setTargetAtTime(720 + car.speedKmh * 4.5, now, 0.06);

    // Простріл вихлопу при перемиканні передачі
    if (car.justShifted && car.speedKmh > 40) {
      this.playImpulse(130, 0.07, 0.18);
    }

    // Удари об стіни
    for (const ev of car.collisionEvents) {
      if (!ev.isScrape && ev.impactSpeed > 3.5) {
        this.playImpulse(85, 0.14, Math.min(0.45, ev.impactSpeed * 0.03));
      }
    }

    // Стукіт збитих дорожніх конусів
    if (coneHits > 0) {
      this.playImpulse(390 + Math.random() * 160, 0.06, Math.min(0.22, coneHits * 0.08));
    }
  }

  private playImpulse(freq: number, duration: number, volume: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(28, this.ctx.currentTime + duration);

    g.gain.setValueAtTime(volume, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start();
    osc.stop(this.ctx.currentTime + duration + 0.01);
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
