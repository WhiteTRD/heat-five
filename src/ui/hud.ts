import * as THREE from 'three';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { ART_STYLE_LIST, ART_STYLE_PRESETS, ArtStyleId } from '../rendering/artStyles';
import { CameraMode, StyleLabViewPreset } from '../rendering/cameraRig';
import { LineupCarSlot } from '../rendering/styleLabStage';
import {
  AERO_STAGE_NAMES,
  AeroStage,
  CAR_CATALOG,
  LIVERY_LIST,
  LIVERY_NAMES,
  NEON_PRESETS,
  PAINT_SWATCHES,
  RIM_STYLES,
  SUSPENSION_INFO,
  SuspensionPreset,
  TuningConfig,
} from '../vehicles/carCatalog';
import { CityDistrictLayout, sampleSplinePoints } from '../world/cityLayout';
import { TIRE_COMPOUNDS, TireCompound, WEATHER_PRESETS, WeatherPreset } from '../world/weatherPresets';
import { ScreenRotationMode } from './touchControls';

export interface HudCallbacks {
  onSelectWeather: (index: number) => void;
  onCycleTires: () => void;
  onToggleDiffLock?: () => void;
  onToggleLowGear?: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onResetCar: () => void;
  onCycleRotation: () => void;
  onToggleFullscreen: () => void;
  onTuningChange: (next: TuningConfig) => void;
  onGarageOpenChange: (open: boolean) => void;
  onSelectArtStyle: (styleId: ArtStyleId) => void;
  onStyleLabOpenChange: (open: boolean) => void;
  onSelectStyleLabView: (view: StyleLabViewPreset) => void;
  onFlipLineupCars: () => boolean;
}

/**
 * Автентичний автомобільний інтерфейс 2000-х (Defi / Apexi / NFS Underground / Tokyo Drift):
 * - ЖОДНИХ системних емодзі чи шаблонних SaaS-карток Tailwind!
 * - Справжній круглий аналоговий тахометр (0..9 x1000 RPM) зі стрілкою, червоною зоною відсічки,
 *   яскравою лампою SHIFT LIGHT, сателітним манометром тиску турбіни BOOST (BAR) та неоновою дугою N2O!
 * - Чистий екран під час їзди: компактна скошена смужка зверху не перекриває дахи майстерні й раменної.
 */
export class GameHud {
  private root: HTMLElement;
  private envPanelEl!: HTMLElement;
  private garageModalEl!: HTMLElement;
  private garageBtnEl!: HTMLButtonElement;
  private diffLockBtnEl!: HTMLButtonElement;
  private lowGearBtnEl!: HTMLButtonElement;
  private terrainReadoutEl!: HTMLElement;
  private drawerToggleBtn!: HTMLButtonElement;
  private rotateBtnEl!: HTMLButtonElement;
  private fsBtnEl!: HTMLButtonElement;
  private iosTipEl!: HTMLElement;
  private scoreEl!: HTMLElement;
  private comboBoxEl!: HTMLElement;
  private comboValEl!: HTMLElement;
  private comboMultEl!: HTMLElement;
  private surfaceBannerEl!: HTMLElement;
  private cameraBtnEl!: HTMLButtonElement;
  private muteBtnEl!: HTMLButtonElement;
  private tireBtnEl!: HTMLButtonElement;
  private tireGarageBtnEl!: HTMLButtonElement;
  private weatherBtns: HTMLButtonElement[] = [];

  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private minimapStaticCanvas!: HTMLCanvasElement;
  private regionHalfExtent = 250;

  private tachCanvas!: HTMLCanvasElement;
  private tachCtx!: CanvasRenderingContext2D;
  private tachStaticCanvas!: HTMLCanvasElement;
  private smoothNeedleRpm = 900;
  private smoothNeedleBoost = 0;

  private envDrawerOpen = false;
  public isGarageOpen = false;
  public isStyleLabOpen = false;
  private activeArtStyle: ArtStyleId = 'painterly_gouache';
  private activeLabView: StyleLabViewPreset = 'three_quarter';
  private lineupTagEls: HTMLElement[] = [];
  private projVec = new THREE.Vector3();
  private iosTipTimer: number | null = null;
  private currentTuning!: TuningConfig;
  private callbacks: HudCallbacks;

  constructor(
    mount: HTMLElement,
    initialTuning: TuningConfig,
    initialStyle: ArtStyleId,
    layout: CityDistrictLayout,
    cb: HudCallbacks
  ) {
    this.currentTuning = { ...initialTuning };
    this.activeArtStyle = initialStyle;
    this.regionHalfExtent = layout.halfExtent;
    this.callbacks = cb;

    this.root = document.createElement('div');
    this.root.className = 'hf-hud';
    this.root.innerHTML = `
      <div class="hf-top-bar">
        <div class="hf-env-wrap" id="hf-env-panel">
          <div class="hf-tuner-strip">
            <span class="hf-badge">HEAT<em>FIVE</em></span>
            <button class="hf-skew-btn accent" id="hf-garage-btn" type="button"><span>GARAGE [G]</span></button>
            <button class="hf-skew-btn" id="hf-diff-btn" type="button" title="Блокування диференціала [Q]"><span>DIFF [Q]</span></button>
            <button class="hf-skew-btn" id="hf-low-btn" type="button" title="Понижена передача [E]"><span>LOW [E]</span></button>
            <button class="hf-skew-btn" id="hf-stylelab-btn" type="button"><span>CONVOY [V]</span></button>
            <button class="hf-skew-btn" id="hf-drawer-toggle" type="button"><span>SETUP</span></button>
            <button class="hf-skew-btn mob-only" id="hf-fs-btn" type="button" title="Повний екран"><span>FULL</span></button>
            <button class="hf-skew-btn mob-only" id="hf-rotate-btn" type="button" title="Орієнтація"><span>ROT</span></button>
          </div>
          <div class="hf-terrain-readout" id="hf-terrain-readout">СНІГ · КОЛІЯ 5 СМ</div>

          <div class="hf-setup-dropdown" id="hf-drawer-body">
            <div class="hf-setup-label">ПОГОДА ТА ПОКРИТТЯ [1–4]</div>
            <div class="hf-weather-tabs" id="hf-weather-tabs"></div>
            <div class="hf-setup-row">
              <button class="hf-chip-btn" id="hf-tire-btn" type="button"></button>
              <button class="hf-small-btn" id="hf-cam-btn" type="button">[C] КАМЕРА</button>
              <button class="hf-small-btn" id="hf-mute-btn" type="button">[M] ЗВУК</button>
              <button class="hf-small-btn" id="hf-reset-btn" type="button">[R] СТАРТ</button>
            </div>
          </div>
        </div>

        <div class="hf-right-hud-stack">
          <div class="hf-score-and-map-row">
            <div class="hf-drift-hud">
              <div class="hf-score-inline-wrap">
                <span class="hf-score-label">STREET PTS</span>
                <span class="hf-score-value" id="hf-score-val">0</span>
              </div>
              <div class="hf-combo-slash" id="hf-combo-box">
                <span class="hf-combo-tag">DRIFT</span>
                <span class="hf-combo-pts" id="hf-combo-val">+0</span>
                <span class="hf-combo-mult" id="hf-combo-mult">x1.0</span>
              </div>
            </div>

            <div class="hf-minimap-frame" title="Радар регіону">
              <canvas id="hf-minimap" width="112" height="112"></canvas>
            </div>
          </div>
        </div>
      </div>

      <!-- КРУГЛИЙ АНАЛОГОВИЙ ТАХОМЕТР DEFI / APEXI + МАНОМЕТР BOOST + ДУГА NOS -->
      <div class="hf-tach-cluster">
        <canvas id="hf-tach-canvas" width="420" height="360"></canvas>
      </div>

      <!-- ШОУРУМ ТЮНІНГ-БОКСУ (STREET SPEC GARAGE) -->
      <div class="hf-garage-sheet" id="hf-garage-sheet">
        <div class="hf-garage-header">
          <div>
            <div class="hf-garage-kicker-row">
              <span class="hf-tier-badge" id="hf-g-tier">B · STREET</span>
              <span class="hf-garage-kicker" id="hf-g-vibe">TOKYO DRIFT</span>
            </div>
            <div class="hf-garage-car-title" id="hf-g-title">Silvia S15 Spec-R</div>
            <div class="hf-garage-car-sub" id="hf-g-sub"></div>
          </div>
          <button class="hf-garage-drive-btn" id="hf-g-close" type="button"><span>НА ТРАСУ [G]</span></button>
        </div>

        <div class="hf-garage-cars-row" id="hf-g-cars"></div>

        <div class="hf-garage-stats" id="hf-g-stats"></div>

        <div class="hf-garage-section">
          <div class="hf-g-sec-head">
            <span>STAGE ДВИГУНА І ТУРБО</span>
            <span class="hf-g-highlight" id="hf-g-eng-info"></span>
          </div>
          <div class="hf-g-pills" id="hf-g-engine"></div>
        </div>

        <div class="hf-garage-section">
          <div class="hf-g-sec-head">
            <span>АЕРО-ОБВІС ТА КРИЛО</span>
            <span class="hf-g-highlight" id="hf-g-aero-info"></span>
          </div>
          <div class="hf-g-pills" id="hf-g-aero"></div>
        </div>

        <div class="hf-garage-section">
          <div class="hf-g-sec-head">
            <span>КОЙЛОВЕРИ Й КЛІРЕНС</span>
          </div>
          <div class="hf-g-pills" id="hf-g-susp"></div>
        </div>

        <div class="hf-garage-section hf-g-split-row">
          <div>
            <div class="hf-g-sec-head"><span>КОЛІР КУЗОВА</span></div>
            <div class="hf-swatches" id="hf-g-paints"></div>
          </div>
          <div>
            <div class="hf-g-sec-head"><span>НЕОН ДНИЩА</span></div>
            <div class="hf-swatches" id="hf-g-neons"></div>
          </div>
        </div>

        <div class="hf-garage-section hf-g-bottom-opts">
          <button class="hf-chip-btn" id="hf-g-livery-btn" type="button"></button>
          <button class="hf-chip-btn" id="hf-g-rim-btn" type="button"></button>
          <button class="hf-chip-btn" id="hf-g-tire-btn" type="button"></button>
        </div>
      </div>

      <div class="hf-ios-tip" id="hf-ios-tip">
        Щоб грати на 100% екрана iPhone без рамок Safari: натисни <b>Поділитися</b> &rarr; <b>На початковий екран</b>.
      </div>

      <div class="hf-surface-alert" id="hf-surface-alert"></div>

      <!-- НІЧНА ТУСОВКА ВСІХ 5 ЛЕГЕНД [V] -->
      <div class="hf-stylelab-overlay" id="hf-stylelab-overlay">
        <div class="hf-stylelab-topbar">
          <div class="hf-sl-heading">MIDNIGHT STREET MEET · ОБЕРИ МАШИНУ</div>
          <div class="hf-stylelab-actions">
            <button class="hf-sl-view-btn" id="hf-sl-flip-btn" type="button">РАКУРС: ПЕРЕД</button>
            <button class="hf-sl-view-btn active" id="hf-sl-view-34" type="button">КАМЕРА 3/4</button>
            <button class="hf-sl-view-btn" id="hf-sl-view-game" type="button">КАМЕРА ГРИ</button>
            <button class="hf-garage-drive-btn" id="hf-sl-drive-btn" type="button"><span>У ЗАЇЗД [V]</span></button>
          </div>
        </div>

        <div class="hf-lineup-tags" id="hf-lineup-tags"></div>
      </div>

      <div class="hf-bottom-keys hf-desktop-only">
        <span><kbd>WASD</kbd> DRIVE</span>
        <span><kbd>Q</kbd> DIFF LOCK</span>
        <span><kbd>E</kbd> LOW GEAR</span>
        <span><kbd>T</kbd> ШИНИ</span>
        <span><kbd>G</kbd> GARAGE</span>
        <span><kbd>C</kbd> CAM</span>
      </div>
    `;

    mount.appendChild(this.root);

    this.envPanelEl = this.root.querySelector('#hf-env-panel')!;
    this.garageModalEl = this.root.querySelector('#hf-garage-sheet')!;
    this.garageBtnEl = this.root.querySelector('#hf-garage-btn') as HTMLButtonElement;
    this.diffLockBtnEl = this.root.querySelector('#hf-diff-btn') as HTMLButtonElement;
    this.lowGearBtnEl = this.root.querySelector('#hf-low-btn') as HTMLButtonElement;
    this.terrainReadoutEl = this.root.querySelector('#hf-terrain-readout')!;
    this.drawerToggleBtn = this.root.querySelector('#hf-drawer-toggle') as HTMLButtonElement;
    this.rotateBtnEl = this.root.querySelector('#hf-rotate-btn') as HTMLButtonElement;
    this.fsBtnEl = this.root.querySelector('#hf-fs-btn') as HTMLButtonElement;
    this.iosTipEl = this.root.querySelector('#hf-ios-tip')!;

    this.minimapCanvas = this.root.querySelector('#hf-minimap') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.bakeStaticMinimap(layout);

    this.tachCanvas = this.root.querySelector('#hf-tach-canvas') as HTMLCanvasElement;
    this.tachCtx = this.tachCanvas.getContext('2d')!;
    this.bakeStaticTachometerFace();

    this.garageBtnEl.addEventListener('click', () => this.toggleGarage());
    this.diffLockBtnEl.addEventListener('click', () => cb.onToggleDiffLock?.());
    this.lowGearBtnEl.addEventListener('click', () => cb.onToggleLowGear?.());
    this.root.querySelector('#hf-g-close')!.addEventListener('click', () => this.toggleGarage(false));
    this.rotateBtnEl.addEventListener('click', () => cb.onCycleRotation());
    this.fsBtnEl.addEventListener('click', () => cb.onToggleFullscreen());
    this.iosTipEl.addEventListener('click', () => this.iosTipEl.classList.remove('show'));

    this.drawerToggleBtn.addEventListener('click', () => {
      this.envDrawerOpen = !this.envDrawerOpen;
      this.envPanelEl.classList.toggle('drawer-open', this.envDrawerOpen);
      this.drawerToggleBtn.classList.toggle('active', this.envDrawerOpen);
    });

    const tabsEl = this.root.querySelector('#hf-weather-tabs')!;
    WEATHER_PRESETS.forEach((wp, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-weather-btn';
      btn.textContent = `${idx + 1} · ${wp.name}`;
      btn.addEventListener('click', () => cb.onSelectWeather(idx));
      tabsEl.appendChild(btn);
      this.weatherBtns.push(btn);
    });

    this.scoreEl = this.root.querySelector('#hf-score-val')!;
    this.comboBoxEl = this.root.querySelector('#hf-combo-box')!;
    this.comboValEl = this.root.querySelector('#hf-combo-val')!;
    this.comboMultEl = this.root.querySelector('#hf-combo-mult')!;
    this.surfaceBannerEl = this.root.querySelector('#hf-surface-alert')!;
    this.cameraBtnEl = this.root.querySelector('#hf-cam-btn') as HTMLButtonElement;
    this.muteBtnEl = this.root.querySelector('#hf-mute-btn') as HTMLButtonElement;
    this.tireBtnEl = this.root.querySelector('#hf-tire-btn') as HTMLButtonElement;
    this.tireGarageBtnEl = this.root.querySelector('#hf-g-tire-btn') as HTMLButtonElement;

    this.tireBtnEl.addEventListener('click', () => cb.onCycleTires());
    this.tireGarageBtnEl.addEventListener('click', () => cb.onCycleTires());
    this.cameraBtnEl.addEventListener('click', () => cb.onToggleCamera());
    this.muteBtnEl.addEventListener('click', () => cb.onToggleMute());
    this.root.querySelector('#hf-reset-btn')!.addEventListener('click', () => cb.onResetCar());

    this.buildGarageControls();
    this.buildStyleLabControls();
    this.renderGarageState();
    void ART_STYLE_LIST;
    void ART_STYLE_PRESETS;
    void this.activeArtStyle;
  }

  /**
   * Запікає нерухомі корпуси, шкали та цифри тахометра й манометра турбіни ОДИН РАЗ при старті!
   * У циклі кадру малюються лише стрілки й цифри швидкості БЕЗ жодного ctx.shadowBlur (0.04 мс на кадр!).
   */
  private bakeStaticTachometerFace(): void {
    const W = 420;
    const H = 360;
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const ctx = off.getContext('2d')!;

    const cx = 276;
    const cy = 204;
    const R = 118;
    const bx = 104;
    const by = 236;
    const bR = 62;

    // 1. Корпус будильника BOOST
    const bBg = ctx.createRadialGradient(bx, by, 8, bx, by, bR);
    bBg.addColorStop(0, '#141b2d');
    bBg.addColorStop(0.88, '#0b101d');
    bBg.addColorStop(1, '#29354f');
    ctx.fillStyle = bBg;
    ctx.beginPath();
    ctx.arc(bx, by, bR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#475569';
    ctx.stroke();

    const bStart = Math.PI * 0.78;
    const bEnd = Math.PI * 2.22;
    for (let i = 0; i <= 10; i++) {
      const frac = i / 10;
      const a = bStart + (bEnd - bStart) * frac;
      const inner = i % 5 === 0 ? bR - 14 : bR - 9;
      ctx.strokeStyle = frac > 0.7 ? '#ff4d2a' : '#94a3b8';
      ctx.lineWidth = i % 5 === 0 ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(bx + Math.cos(a) * inner, by + Math.sin(a) * inner);
      ctx.lineTo(bx + Math.cos(a) * (bR - 4), by + Math.sin(a) * (bR - 4));
      ctx.stroke();
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'italic 700 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BOOST', bx, by + 26);

    // 2. Фонова доріжка дуги N2O
    const nosStart = Math.PI * 0.36;
    const nosEnd = -Math.PI * 0.42;
    const nosR = R + 16;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(cx, cy, nosR, nosEnd, nosStart, false);
    ctx.stroke();
    ctx.fillStyle = '#00e5ff';
    ctx.font = 'italic 800 13px sans-serif';
    ctx.fillText('N2O', cx + Math.cos(nosStart + 0.16) * (nosR - 2), cy + Math.sin(nosStart + 0.16) * (nosR - 2));
    ctx.restore();

    // 3. Головний корпус тахометра 0..9 x1000 RPM
    const dialGrad = ctx.createRadialGradient(cx - 18, cy - 22, 12, cx, cy, R);
    dialGrad.addColorStop(0, '#172036');
    dialGrad.addColorStop(0.82, '#0c1221');
    dialGrad.addColorStop(0.95, '#1e293b');
    dialGrad.addColorStop(1, '#64748b');
    ctx.fillStyle = dialGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#334155';
    ctx.stroke();

    const tStart = Math.PI * 0.76;
    const tSpan = Math.PI * 1.48;
    const redStart = tStart + tSpan * (7 / 9);
    const redEnd = tStart + tSpan;
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.88)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 11, redStart, redEnd);
    ctx.stroke();

    for (let step = 0; step <= 45; step++) {
      const frac = step / 45;
      const ang = tStart + tSpan * frac;
      const isMajor = step % 5 === 0;
      const num = step / 5;
      const inRed = num >= 7;

      const rOuter = R - 7;
      const rInner = isMajor ? R - 23 : R - 15;
      ctx.strokeStyle = inRed ? '#ff3b3b' : isMajor ? '#f8fafc' : '#94a3b8';
      ctx.lineWidth = isMajor ? 3.0 : 1.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * rInner, cy + Math.sin(ang) * rInner);
      ctx.lineTo(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter);
      ctx.stroke();

      if (isMajor) {
        const tx = cx + Math.cos(ang) * (R - 38);
        const ty = cy + Math.sin(ang) * (R - 38) + 6;
        ctx.fillStyle = inRed ? '#ff4d4d' : '#e2e8f0';
        ctx.font = 'italic 800 18px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(num), tx, ty);
      }
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'italic 700 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('x1000 RPM', cx, cy - 36);

    ctx.fillStyle = 'rgba(8, 12, 22, 0.94)';
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - 56, cy + 28, 112, 54, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '700 10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('KM/H', cx + 48, cy + 76);

    this.tachStaticCanvas = off;
  }

  private drawAnalogTachometer(car: VehiclePhysics): void {
    const ctx = this.tachCtx;
    ctx.clearRect(0, 0, 420, 360);
    ctx.drawImage(this.tachStaticCanvas, 0, 0);

    const flutter = car.rpm > 6850 ? (Math.random() - 0.5) * 140 : 0;
    this.smoothNeedleRpm += (car.rpm + flutter - this.smoothNeedleRpm) * 0.28;
    this.smoothNeedleBoost += (car.turboBoost - this.smoothNeedleBoost) * 0.26;

    const cx = 276;
    const cy = 204;
    const R = 118;
    const bx = 104;
    const by = 236;
    const bR = 62;
    const bStart = Math.PI * 0.78;
    const bEnd = Math.PI * 2.22;

    // 1. Жива стрілка та показник BOOST (без важкого shadowBlur!)
    ctx.font = '700 10px sans-serif';
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'center';
    ctx.fillText(`${(this.smoothNeedleBoost * 1.8).toFixed(1)} BAR`, bx, by + 40);

    const boostFrac = Math.max(0, Math.min(1, 0.22 + this.smoothNeedleBoost * 0.78));
    const bAng = bStart + (bEnd - bStart) * boostFrac;
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.26)';
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(bx - Math.cos(bAng) * 10, by - Math.sin(bAng) * 10);
    ctx.lineTo(bx + Math.cos(bAng) * (bR - 10), by + Math.sin(bAng) * (bR - 10));
    ctx.stroke();

    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 3.0;
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(bx, by, 6, 0, Math.PI * 2);
    ctx.fill();

    // 2. Живе заповнення дуги N2O
    const nosStart = Math.PI * 0.36;
    const nosEnd = -Math.PI * 0.42;
    const nosR = R + 16;
    const nosFrac = Math.max(0.02, Math.min(1, car.nitroCharge));
    const nosActiveTop = nosStart - (nosStart - nosEnd) * nosFrac;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.24)';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(cx, cy, nosR, nosActiveTop, nosStart, false);
    ctx.stroke();

    ctx.strokeStyle = car.isBoosting ? '#ffffff' : '#00e5ff';
    ctx.lineWidth = 6.0;
    ctx.stroke();
    ctx.restore();

    // 3. Цифри передачі та швидкості (L — коли ввімкнено Понижену передачу Low Gear!)
    const isRev = car.vx * -Math.sin(car.yaw) + car.vz * -Math.cos(car.yaw) < -1.0;
    const gearStr = isRev ? 'R' : car.lowGear ? 'L' : String(car.gear);
    const speedStr = String(Math.round(car.speedKmh));

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'italic 800 30px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(gearStr, cx - 46, cy + 65);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'italic 800 34px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(speedStr, cx + 48, cy + 63);

    // 4. Лампа перемикання передачі SHIFT LIGHT
    const shiftHot = this.smoothNeedleRpm > 6650 || car.justShifted;
    const slX = cx - 76;
    const slY = cy - 88;
    if (shiftHot) {
      ctx.fillStyle = 'rgba(255, 183, 3, 0.35)';
      ctx.beginPath();
      ctx.arc(slX, slY, 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(slX, slY, 11, 0, Math.PI * 2);
    ctx.fillStyle = shiftHot ? '#ff9f1c' : '#261c18';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    // 5. Стрілка обертів RPM
    const tStart = Math.PI * 0.76;
    const tSpan = Math.PI * 1.48;
    const rpmClamped = Math.max(0, Math.min(9000, this.smoothNeedleRpm));
    const needleAng = tStart + tSpan * (rpmClamped / 9000);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(needleAng);
    ctx.fillStyle = 'rgba(255, 59, 31, 0.28)';
    ctx.beginPath();
    ctx.moveTo(-22, -7);
    ctx.lineTo(R - 12, -3.5);
    ctx.lineTo(R - 12, 3.5);
    ctx.lineTo(-22, 7);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ff4726';
    ctx.beginPath();
    ctx.moveTo(-22, -3.5);
    ctx.lineTo(R - 14, -1.4);
    ctx.lineTo(R - 14, 1.4);
    ctx.lineTo(-22, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  private bakeStaticMinimap(layout: CityDistrictLayout): void {
    const S = 112;
    const off = document.createElement('canvas');
    off.width = S;
    off.height = S;
    const ctx = off.getContext('2d')!;
    const span = layout.halfExtent * 2;
    const toPx = (wx: number) => ((wx + layout.halfExtent) / span) * S;
    const toPz = (wz: number) => ((wz + layout.halfExtent) / span) * S;

    ctx.fillStyle = '#09111f';
    ctx.fillRect(0, 0, S, S);

    // Кольорове кодування 3 зон маршруту Етапу 1: Сніг (світло-блакитний), Болото (торф'яно-бурштиновий), Гірський Асфальт (графітовий)!
    for (const r of layout.roads) {
      const pts = sampleSplinePoints(r, 0.65);
      for (let i = 0; i < pts.length; i++) {
        const p0 = pts[i];
        const p1 = pts[(i + 1) % pts.length];
        const u = i / pts.length;
        ctx.beginPath();
        ctx.moveTo(toPx(p0.x), toPz(p0.z));
        ctx.lineTo(toPx(p1.x), toPz(p1.z));
        ctx.lineCap = 'round';
        ctx.lineWidth = 4.2;
        ctx.strokeStyle = u < 0.37 ? '#cde2ff' : u < 0.69 ? '#c27c3e' : '#6b82a6';
        ctx.stroke();
      }
    }

    this.minimapStaticCanvas = off;
  }

  private drawMinimapLive(car: VehiclePhysics): void {
    const S = 112;
    const ctx = this.minimapCtx;
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(this.minimapStaticCanvas, 0, 0);

    const span = this.regionHalfExtent * 2;
    const px = Math.max(4, Math.min(S - 4, ((car.x + this.regionHalfExtent) / span) * S));
    const pz = Math.max(4, Math.min(S - 4, ((car.z + this.regionHalfExtent) / span) * S));

    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(-car.yaw);

    ctx.fillStyle = '#ff9f1c';
    ctx.strokeStyle = '#090d16';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -5.5);
    ctx.lineTo(4.0, 4.0);
    ctx.lineTo(0, 2.0);
    ctx.lineTo(-4.0, 4.0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private buildStyleLabControls(): void {
    const openBtn = this.root.querySelector('#hf-stylelab-btn') as HTMLButtonElement;
    openBtn.addEventListener('click', () => this.toggleStyleLab());

    const driveBtn = this.root.querySelector('#hf-sl-drive-btn') as HTMLButtonElement;
    driveBtn.addEventListener('click', () => this.toggleStyleLab(false));

    const flipBtn = this.root.querySelector('#hf-sl-flip-btn') as HTMLButtonElement;
    flipBtn.addEventListener('click', () => {
      const rear = this.callbacks.onFlipLineupCars();
      flipBtn.textContent = rear ? 'РАКУРС: ЗАД' : 'РАКУРС: ПЕРЕД';
    });

    const v34Btn = this.root.querySelector('#hf-sl-view-34') as HTMLButtonElement;
    const vGameBtn = this.root.querySelector('#hf-sl-view-game') as HTMLButtonElement;
    v34Btn.addEventListener('click', () => {
      this.activeLabView = 'three_quarter';
      v34Btn.classList.add('active');
      vGameBtn.classList.remove('active');
      this.callbacks.onSelectStyleLabView('three_quarter');
    });
    vGameBtn.addEventListener('click', () => {
      this.activeLabView = 'game_angle';
      vGameBtn.classList.add('active');
      v34Btn.classList.remove('active');
      this.callbacks.onSelectStyleLabView('game_angle');
    });

    const tagsWrap = this.root.querySelector('#hf-lineup-tags')!;
    CAR_CATALOG.forEach((car, idx) => {
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = 'hf-car-nameplate';
      tag.innerHTML = `<span class="hf-cn-name">${car.name}</span><span class="hf-cn-vibe">${car.specBadge} &middot; ЗА КЕРМО</span>`;
      tag.addEventListener('click', () => {
        this.currentTuning = {
          ...this.currentTuning,
          carIndex: idx,
          paintIndex: car.defaultPaintIdx,
          neonIndex: car.defaultNeonIdx,
          suspension: 'street',
          liveryIndex:
            car.id === 's15'
              ? 2
              : car.id === 'ae86'
                ? 1
                : car.id === 'charger'
                  ? 3
                  : car.id === 'supra'
                    ? 4
                    : 0,
        };
        this.emitTuning();
        this.toggleStyleLab(false);
      });
      tagsWrap.appendChild(tag);
      this.lineupTagEls.push(tag);
    });
    void this.activeLabView;
  }

  public toggleStyleLab(force?: boolean): void {
    const next = force !== undefined ? force : !this.isStyleLabOpen;
    if (next && this.isGarageOpen) {
      this.toggleGarage(false);
    }
    this.isStyleLabOpen = next;
    const overlay = this.root.querySelector('#hf-stylelab-overlay')!;
    overlay.classList.toggle('open', this.isStyleLabOpen);
    this.callbacks.onStyleLabOpenChange(this.isStyleLabOpen);
  }

  public selectArtStyleExternal(sid: ArtStyleId): void {
    this.activeArtStyle = sid;
  }

  public updateLineupLabels(
    camera: THREE.Camera,
    slots: LineupCarSlot[],
    vpW: number,
    vpH: number
  ): void {
    if (!this.isStyleLabOpen) return;
    for (let i = 0; i < this.lineupTagEls.length; i++) {
      const el = this.lineupTagEls[i];
      const slot = slots[i];
      if (!slot) {
        el.style.display = 'none';
        continue;
      }
      this.projVec.copy(slot.worldPos).project(camera);
      const sx = (this.projVec.x * 0.5 + 0.5) * vpW;
      const sy = (-this.projVec.y * 0.5 + 0.5) * vpH;
      if (this.projVec.z > 1 || sx < -40 || sx > vpW + 40 || sy < 30 || sy > vpH - 40) {
        el.style.display = 'none';
      } else {
        el.style.display = 'flex';
        el.style.left = `${Math.round(sx)}px`;
        el.style.top = `${Math.round(sy - 20)}px`;
      }
    }
  }

  public toggleGarage(force?: boolean): void {
    const next = force !== undefined ? force : !this.isGarageOpen;
    if (next && this.isStyleLabOpen) {
      this.toggleStyleLab(false);
    }
    this.isGarageOpen = next;
    this.root.classList.toggle('garage-open', this.isGarageOpen);
    this.garageModalEl.classList.toggle('open', this.isGarageOpen);
    this.garageBtnEl.classList.toggle('active', this.isGarageOpen);
    if (this.isGarageOpen) {
      this.envDrawerOpen = false;
      this.envPanelEl.classList.remove('drawer-open');
      this.drawerToggleBtn.classList.remove('active');
    }
    this.callbacks.onGarageOpenChange(this.isGarageOpen);
  }

  private buildGarageControls(): void {
    const carsRow = this.root.querySelector('#hf-g-cars')!;
    CAR_CATALOG.forEach((c, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-car-pill';
      btn.textContent = c.name;
      btn.addEventListener('click', () => {
        this.currentTuning = {
          ...this.currentTuning,
          carIndex: idx,
          paintIndex: c.defaultPaintIdx,
          neonIndex: c.defaultNeonIdx,
          suspension: 'street',
          liveryIndex:
            c.id === 's15'
              ? 2
              : c.id === 'ae86'
                ? 1
                : c.id === 'charger'
                  ? 3
                  : c.id === 'supra'
                    ? 4
                    : 0,
        };
        this.emitTuning();
      });
      carsRow.appendChild(btn);
    });

    const engRow = this.root.querySelector('#hf-g-engine')!;
    for (let lvl = 1; lvl <= 5; lvl++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-opt-pill';
      btn.textContent = lvl === 1 ? 'STG 1 OEM' : lvl <= 3 ? `STG ${lvl} STREET` : `STG ${lvl} RACE`;
      btn.addEventListener('click', () => {
        this.currentTuning = { ...this.currentTuning, engineLevel: lvl };
        this.emitTuning();
      });
      engRow.appendChild(btn);
    }

    const aeroRow = this.root.querySelector('#hf-g-aero')!;
    ([0, 1, 2, 3] as AeroStage[]).forEach((st) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-opt-pill';
      btn.textContent = st === 0 ? 'OEM' : st === 1 ? 'STREET LIP' : st === 2 ? 'DRIFT KIT' : 'WIDEBODY GT';
      btn.addEventListener('click', () => {
        this.currentTuning = { ...this.currentTuning, aeroStage: st };
        this.emitTuning();
      });
      aeroRow.appendChild(btn);
    });

    const suspRow = this.root.querySelector('#hf-g-susp')!;
    (['stance', 'street', 'rally'] as SuspensionPreset[]).forEach((sp) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-opt-pill';
      btn.textContent = SUSPENSION_INFO[sp].name;
      btn.addEventListener('click', () => {
        this.currentTuning = { ...this.currentTuning, suspension: sp };
        this.emitTuning();
      });
      suspRow.appendChild(btn);
    });

    const paintRow = this.root.querySelector('#hf-g-paints')!;
    PAINT_SWATCHES.forEach((sw, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-swatch-dot';
      btn.title = sw.name;
      btn.style.background = `#${sw.bodyHex.toString(16).padStart(6, '0')}`;
      btn.addEventListener('click', () => {
        this.currentTuning = { ...this.currentTuning, paintIndex: idx };
        this.emitTuning();
      });
      paintRow.appendChild(btn);
    });

    const neonRow = this.root.querySelector('#hf-g-neons')!;
    NEON_PRESETS.forEach((np, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-swatch-dot neon';
      btn.title = np.name;
      btn.style.background = idx === 0 ? '#111827' : np.cssColor;
      if (idx === 0) btn.textContent = 'OFF';
      btn.addEventListener('click', () => {
        this.currentTuning = { ...this.currentTuning, neonIndex: idx };
        this.emitTuning();
      });
      neonRow.appendChild(btn);
    });

    const liveryBtn = this.root.querySelector('#hf-g-livery-btn') as HTMLButtonElement;
    liveryBtn.addEventListener('click', () => {
      this.currentTuning = {
        ...this.currentTuning,
        liveryIndex: ((this.currentTuning.liveryIndex ?? 0) + 1) % LIVERY_LIST.length,
      };
      this.emitTuning();
    });

    const rimBtn = this.root.querySelector('#hf-g-rim-btn') as HTMLButtonElement;
    rimBtn.addEventListener('click', () => {
      this.currentTuning = {
        ...this.currentTuning,
        rimIndex: (this.currentTuning.rimIndex + 1) % RIM_STYLES.length,
      };
      this.emitTuning();
    });
  }

  private emitTuning(): void {
    this.renderGarageState();
    this.callbacks.onTuningChange({ ...this.currentTuning });
  }

  private renderGarageState(): void {
    const t = this.currentTuning;
    const spec = CAR_CATALOG[t.carIndex] ?? CAR_CATALOG[1];
    const topKmh = Math.round(spec.baseMaxSpeedMs * (1 + (t.engineLevel - 1) * 0.122) * 3.6);

    this.root.querySelector('#hf-g-vibe')!.textContent = spec.specBadge;
    this.root.querySelector('#hf-g-title')!.textContent = spec.name;
    this.root.querySelector('#hf-g-sub')!.textContent = spec.subtitle;

    const turboNote =
      t.engineLevel >= 3
        ? spec.id === 'charger'
          ? `BLOWER V8 · ${topKmh} KM/H`
          : `FMIC + BOV · ${topKmh} KM/H`
        : `${topKmh} KM/H MAX`;
    this.root.querySelector('#hf-g-eng-info')!.textContent = turboNote;
    this.root.querySelector('#hf-g-aero-info')!.textContent = AERO_STAGE_NAMES[t.aeroStage];

    this.root.querySelector('#hf-g-rim-btn')!.textContent = `ДИСКИ: ${RIM_STYLES[t.rimIndex].name}`;
    const livKey = LIVERY_LIST[t.liveryIndex ?? 0] ?? 'clean';
    this.root.querySelector('#hf-g-livery-btn')!.textContent = `ЛІВРЕЯ: ${LIVERY_NAMES[livKey]}`;

    const buildPower = spec.uiStats.speed * 0.6 + t.engineLevel * 1.6 + t.aeroStage * 1.1;
    const tierEl = this.root.querySelector('#hf-g-tier') as HTMLElement;
    if (buildPower >= 14.5) {
      tierEl.textContent = 'CLASS S · 10-SEC';
      tierEl.className = 'hf-tier-badge tier-s';
    } else if (buildPower >= 11.5) {
      tierEl.textContent = 'CLASS A · WANGAN';
      tierEl.className = 'hf-tier-badge tier-a';
    } else if (buildPower >= 8.5) {
      tierEl.textContent = 'CLASS B · STREET';
      tierEl.className = 'hf-tier-badge tier-b';
    } else {
      tierEl.textContent = 'CLASS C · OEM';
      tierEl.className = 'hf-tier-badge tier-c';
    }

    const spdStat = Math.min(10, spec.uiStats.speed + (t.engineLevel - 1) * 0.9);
    const drfStat = Math.min(10, spec.uiStats.drift + t.aeroStage * 0.35);
    const offStat = Math.min(
      10,
      spec.uiStats.offroad + (t.suspension === 'rally' ? 2.6 : t.suspension === 'stance' ? -1.2 : 0)
    );
    const armStat = spec.uiStats.armor;

    const statsEl = this.root.querySelector('#hf-g-stats')!;
    const barHtml = (label: string, val: number, col: string) => `
      <div class="hf-stat-item">
        <span>${label}</span>
        <div class="hf-stat-track"><div class="hf-stat-fill" style="width:${Math.max(10, val * 10)}%;background:${col}"></div></div>
      </div>
    `;
    statsEl.innerHTML =
      barHtml('TOP SPEED', spdStat, '#00e5ff') +
      barHtml('DRIFT ANGLE', drfStat, '#ff9f1c') +
      barHtml('GRAVEL / ЗРІЗКИ', offStat, '#39ff14') +
      barHtml('CHASSIS MASS', armStat, '#ff2a85');

    this.root.querySelectorAll('#hf-g-cars .hf-car-pill').forEach((el, i) => el.classList.toggle('active', i === t.carIndex));
    this.root.querySelectorAll('#hf-g-engine .hf-opt-pill').forEach((el, i) => el.classList.toggle('active', i + 1 === t.engineLevel));
    this.root.querySelectorAll('#hf-g-aero .hf-opt-pill').forEach((el, i) => el.classList.toggle('active', i === t.aeroStage));
    const suspKeys: SuspensionPreset[] = ['stance', 'street', 'rally'];
    this.root.querySelectorAll('#hf-g-susp .hf-opt-pill').forEach((el, i) => el.classList.toggle('active', suspKeys[i] === t.suspension));
    this.root.querySelectorAll('#hf-g-paints .hf-swatch-dot').forEach((el, i) => el.classList.toggle('active', i === t.paintIndex));
    this.root.querySelectorAll('#hf-g-neons .hf-swatch-dot').forEach((el, i) => el.classList.toggle('active', i === t.neonIndex));
  }

  showIosFullscreenTip(): void {
    this.iosTipEl.classList.add('show');
    if (this.iosTipTimer !== null) window.clearTimeout(this.iosTipTimer);
    this.iosTipTimer = window.setTimeout(() => {
      this.iosTipEl.classList.remove('show');
    }, 6500);
  }

  syncSettings(
    weatherIdx: number,
    _weather: WeatherPreset,
    tires: TireCompound,
    camMode: CameraMode,
    muted: boolean,
    rotMode: ScreenRotationMode = 'auto'
  ): void {
    this.weatherBtns.forEach((b, i) => b.classList.toggle('active', i === weatherIdx));
    this.tireBtnEl.textContent = `ШИНИ: ${tires.name}`;
    this.tireGarageBtnEl.textContent = `ШИНИ: ${tires.name}`;

    this.cameraBtnEl.textContent = camMode === 'chase' ? '[C] КАМЕРА: НІЧНИЙ ДРОН' : '[C] КАМЕРА: КОЛЕСА/КОЛІЯ';
    this.muteBtnEl.textContent = muted ? '[M] ЗВУК: ВИМК' : '[M] ЗВУК: УВІМК';
    this.rotateBtnEl.classList.toggle('active', rotMode !== 'auto');
    void TIRE_COMPOUNDS;
  }

  update(car: VehiclePhysics, _weather: WeatherPreset): void {
    this.drawMinimapLive(car);
    this.drawAnalogTachometer(car);

    this.diffLockBtnEl.classList.toggle('active', car.diffLock);
    this.lowGearBtnEl.classList.toggle('active', car.lowGear);

    const rutCm = Math.round(car.avgSinkDepth * 100);
    const mudPct = Math.round(
      ((car.wheels[0].mudCoat + car.wheels[1].mudCoat + car.wheels[2].mudCoat + car.wheels[3].mudCoat) * 0.25) * 100
    );
    const snowPct = Math.round(
      ((car.wheels[0].snowCoat + car.wheels[1].snowCoat + car.wheels[2].snowCoat + car.wheels[3].snowCoat) * 0.25) * 100
    );

    if (car.dominantBiome === 'swamp_mud') {
      this.terrainReadoutEl.textContent = `БОЛОТО · КОЛІЯ ${rutCm} СМ · ГЛИНА НА ШИНАХ ${mudPct}%`;
    } else if (car.dominantBiome === 'snow_verge') {
      this.terrainReadoutEl.textContent = `СНІГ · КОЛІЯ ${rutCm} СМ · СНІГ НА ШИНАХ ${snowPct}%`;
    } else {
      this.terrainReadoutEl.textContent =
        mudPct > 8 || snowPct > 8
          ? `АСФАЛЬТ · ОЧИЩЕННЯ ПРОТЕКТОРА (${Math.max(mudPct, snowPct)}%)`
          : 'ГІРСЬКИЙ АСФАЛЬТ · ЧИСТИЙ ЗАЧІП';
    }

    this.scoreEl.textContent = car.totalScore.toLocaleString('uk-UA');
    if (car.currentCombo > 10) {
      this.comboBoxEl.classList.add('visible');
      this.comboValEl.textContent = `+${Math.round(car.currentCombo)}`;
      this.comboMultEl.textContent = `x${car.comboMultiplier.toFixed(1)}`;
    } else {
      this.comboBoxEl.classList.remove('visible');
    }

    if (car.bellyScrape > 0.35 && car.speedKmh < 18) {
      this.surfaceBannerEl.textContent =
        car.diffLock && car.lowGear
          ? 'ДНИЩЕ ЧЕРКАЄ КОЛІЮ · ПРАЦЮЙ КЕРМОМ АБО ПІДНІМИ КЛІРЕНС [G]'
          : 'СІВ НА ДНИЩЕ В КОЛІЇ · УВІМКНИ DIFF LOCK [Q] ТА LOW GEAR [E]!';
      this.surfaceBannerEl.className = 'hf-surface-alert show heat';
    } else if (car.dominantBiome === 'swamp_mud' && car.wheels[2].slipRatio > 0.85 && !car.lowGear) {
      this.surfaceBannerEl.textContent = 'СИЛЬНА ПРОБУКСОВКА ЗАРИВАЄ КОЛЕСА · СПРОБУЙ LOW [E] АБО БОЛОТЯНІ ШИНИ [T]';
      this.surfaceBannerEl.className = 'hf-surface-alert show hydro';
    } else {
      this.surfaceBannerEl.className = 'hf-surface-alert';
    }
  }
}
