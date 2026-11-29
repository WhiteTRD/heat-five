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

export class GameHud {
  private root: HTMLElement;
  private envPanelEl!: HTMLElement;
  private garageModalEl!: HTMLElement;
  private garageBtnEl!: HTMLButtonElement;
  private drawerToggleBtn!: HTMLButtonElement;
  private rotateBtnEl!: HTMLButtonElement;
  private fsBtnEl!: HTMLButtonElement;
  private iosTipEl!: HTMLElement;
  private speedEl!: HTMLElement;
  private gearEl!: HTMLElement;
  private rpmBarEl!: HTMLElement;
  private nitroBarEl!: HTMLElement;
  private scoreEl!: HTMLElement;
  private comboBoxEl!: HTMLElement;
  private comboValEl!: HTMLElement;
  private comboMultEl!: HTMLElement;
  private surfaceBannerEl!: HTMLElement;
  private cameraBtnEl!: HTMLButtonElement;
  private muteBtnEl!: HTMLButtonElement;
  private tireBtnEl!: HTMLButtonElement;
  private tireGarageBtnEl!: HTMLButtonElement;
  private weatherSubtitleEl!: HTMLElement;
  private weatherBtns: HTMLButtonElement[] = [];
  private wheelDots: HTMLElement[] = [];

  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private minimapStaticCanvas!: HTMLCanvasElement;
  private regionHalfExtent = 250;

  private mobileDrawerOpen = false;
  public isGarageOpen = false;
  public isStyleLabOpen = false;
  private activeArtStyle: ArtStyleId = 'painterly_gouache';
  private activeLabView: StyleLabViewPreset = 'three_quarter';
  private styleTabBtns = new Map<ArtStyleId, HTMLButtonElement>();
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
        <div class="hf-panel hf-env-panel" id="hf-env-panel">
          <div class="hf-brand-row">
            <span class="hf-badge">HEAT FIVE</span>
            <button class="hf-stylelab-trigger" id="hf-stylelab-btn" type="button">🚗 5 Авто [V]</button>
            <button class="hf-garage-trigger" id="hf-garage-btn" type="button">🔧 Тюнінг [G]</button>
            <button class="hf-fs-btn" id="hf-fs-btn" type="button" title="На весь екран">⛶</button>
            <button class="hf-rotate-btn" id="hf-rotate-btn" type="button" title="Повернути екран">↻</button>
            <button class="hf-drawer-toggle" id="hf-drawer-toggle" type="button">⚙</button>
          </div>

          <div class="hf-drawer-body" id="hf-drawer-body">
            <div class="hf-weather-tabs" id="hf-weather-tabs"></div>
            <div class="hf-weather-sub" id="hf-weather-sub"></div>
            <div class="hf-tire-row">
              <button class="hf-chip-btn" id="hf-tire-btn" type="button"></button>
            </div>
            <div class="hf-mobile-quick-actions">
              <button class="hf-small-btn" id="hf-cam-btn-mob" type="button">Камера</button>
              <button class="hf-small-btn" id="hf-mute-btn-mob" type="button">Звук</button>
              <button class="hf-small-btn" id="hf-reset-btn-mob" type="button">Скидання</button>
            </div>
          </div>
        </div>

        <div class="hf-right-hud-stack">
          <div class="hf-score-and-map-row">
            <div class="hf-panel hf-minimap-panel" title="Карта регіону: Місто · Ліс Touge · Гольф-клуб · Болото · Трампліни">
              <canvas id="hf-minimap" width="120" height="120"></canvas>
              <div class="hf-minimap-legend">МІСТО · ЛІС · ГОЛЬФ · БОЛОТО</div>
            </div>

            <div class="hf-panel hf-score-panel">
              <div class="hf-score-top-line">
                <div class="hf-score-inline-wrap">
                  <span class="hf-score-label">ОЧКИ</span>
                  <span class="hf-score-value" id="hf-score-val">0</span>
                </div>
                <div class="hf-combo-box" id="hf-combo-box">
                  <span class="hf-combo-pts" id="hf-combo-val">+0</span>
                  <span class="hf-combo-mult" id="hf-combo-mult">×1.0</span>
                </div>
              </div>
              <div class="hf-action-row hf-desktop-actions">
                <button class="hf-small-btn" id="hf-cam-btn" type="button">[C] Камера: Фікс</button>
                <button class="hf-small-btn" id="hf-mute-btn" type="button">[M] Звук: Увімк</button>
                <button class="hf-small-btn" id="hf-reset-btn" type="button">[R] Скидання</button>
              </div>
            </div>
          </div>

          <div class="hf-panel hf-telemetry-panel hf-telemetry-compact-mobile">
            <div class="hf-tires-widget" title="Телеметрія 4 коліс">
              <div class="hf-chassis-outline">
                <div class="hf-wheel-dot fl" id="hf-w-0"></div>
                <div class="hf-wheel-dot fr" id="hf-w-1"></div>
                <div class="hf-wheel-dot rl" id="hf-w-2"></div>
                <div class="hf-wheel-dot rr" id="hf-w-3"></div>
              </div>
              <div class="hf-tires-caption">4× ШИНИ</div>
            </div>

            <div class="hf-speed-cluster">
              <div class="hf-speed-row">
                <span class="hf-speed-num" id="hf-speed-num">0</span>
                <div class="hf-speed-meta">
                  <span class="hf-unit">КМ/Г</span>
                  <span class="hf-gear" id="hf-gear">1</span>
                </div>
              </div>
              <div class="hf-bars-wrap">
                <div class="hf-bar-group">
                  <span class="hf-bar-label">RPM</span>
                  <div class="hf-bar-track"><div class="hf-bar-fill rpm" id="hf-rpm-bar"></div></div>
                </div>
                <div class="hf-bar-group">
                  <span class="hf-bar-label">NOS</span>
                  <div class="hf-bar-track"><div class="hf-bar-fill nitro" id="hf-nitro-bar"></div></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- ІНТЕРАКТИВНИЙ ШОУРУМ ГАРАЖ / ТЮНІНГ -->
      <div class="hf-garage-sheet" id="hf-garage-sheet">
        <div class="hf-garage-header">
          <div>
            <div class="hf-garage-kicker-row">
              <span class="hf-tier-badge" id="hf-g-tier">B · TUNER</span>
              <span class="hf-garage-kicker" id="hf-g-vibe">TOKYO DRIFT</span>
            </div>
            <div class="hf-garage-car-title" id="hf-g-title">Tokyo Silvia S15</div>
            <div class="hf-garage-car-sub" id="hf-g-sub"></div>
          </div>
          <button class="hf-garage-drive-btn" id="hf-g-close" type="button">▶ У ЗАЇЗД</button>
        </div>

        <div class="hf-garage-cars-row" id="hf-g-cars"></div>

        <div class="hf-garage-stats" id="hf-g-stats"></div>

        <div class="hf-garage-section">
          <div class="hf-g-sec-head">
            <span>ДВИГУН І ТУРБО</span>
            <span class="hf-g-highlight" id="hf-g-eng-info"></span>
          </div>
          <div class="hf-g-pills" id="hf-g-engine"></div>
        </div>

        <div class="hf-garage-section">
          <div class="hf-g-sec-head">
            <span>ОБВІС ТА АЕРОДИНАМІКА</span>
            <span class="hf-g-highlight" id="hf-g-aero-info"></span>
          </div>
          <div class="hf-g-pills" id="hf-g-aero"></div>
        </div>

        <div class="hf-garage-section">
          <div class="hf-g-sec-head">
            <span>ПІДВІСКА Й ПРОХІДНІСТЬ (БОЛОТО / ГОЛЬФ)</span>
          </div>
          <div class="hf-g-pills" id="hf-g-susp"></div>
        </div>

        <div class="hf-garage-section hf-g-split-row">
          <div>
            <div class="hf-g-sec-head"><span>ФАРБА ЛАК</span></div>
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
        Щоб прибрати рамки браузера Safari на iPhone: натисни <b>Поділитися ⬆</b> → <b>На початковий екран</b> (гра відкриється на 100% екрана!).
      </div>

      <div class="hf-surface-alert" id="hf-surface-alert"></div>

      <!-- ВІТРИНА ВСІХ 5 АВТО ПРЯМО НА ЖИВОМУ S-ВИГИНІ -->
      <div class="hf-stylelab-overlay" id="hf-stylelab-overlay">
        <div class="hf-stylelab-topbar">
          <div class="hf-stylelab-tabs" id="hf-stylelab-tabs"></div>
          <div class="hf-stylelab-actions">
            <button class="hf-sl-view-btn" id="hf-sl-flip-btn" type="button">🔄 Вигляд: Перед</button>
            <button class="hf-sl-view-btn active" id="hf-sl-view-34" type="button">🎥 Вітрина 3/4</button>
            <button class="hf-sl-view-btn" id="hf-sl-view-game" type="button">🎮 Ракурс Гри</button>
            <button class="hf-garage-drive-btn" id="hf-sl-drive-btn" type="button">▶ У ЗАЇЗД</button>
          </div>
        </div>

        <div class="hf-lineup-tags" id="hf-lineup-tags"></div>

        <div class="hf-stylelab-card">
          <div class="hf-sl-card-head">
            <span class="hf-sl-title" id="hf-sl-title"></span>
            <span class="hf-sl-insp" id="hf-sl-insp"></span>
          </div>
          <div class="hf-sl-desc" id="hf-sl-desc"></div>
        </div>
      </div>

      <div class="hf-bottom-bar hf-desktop-only">
        <div class="hf-panel hf-controls-hint">
          <div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> — Керування &nbsp;·&nbsp; <kbd>Пробіл</kbd> — Ручник &nbsp;·&nbsp; <kbd>Shift</kbd> — Нітро &nbsp;·&nbsp; Збивай <b>білий штакетник</b> на Гольф-поле!</div>
          <div><kbd>G</kbd> — <b>Тюнінг та авто</b> &nbsp;·&nbsp; <kbd>V</kbd> — <b>Лінійка 5 авто</b> &nbsp;·&nbsp; <kbd>C</kbd> — Камера &nbsp;·&nbsp; <kbd>R</kbd> — Старт</div>
        </div>
      </div>
    `;

    mount.appendChild(this.root);

    this.envPanelEl = this.root.querySelector('#hf-env-panel')!;
    this.garageModalEl = this.root.querySelector('#hf-garage-sheet')!;
    this.garageBtnEl = this.root.querySelector('#hf-garage-btn') as HTMLButtonElement;
    this.drawerToggleBtn = this.root.querySelector('#hf-drawer-toggle') as HTMLButtonElement;
    this.rotateBtnEl = this.root.querySelector('#hf-rotate-btn') as HTMLButtonElement;
    this.fsBtnEl = this.root.querySelector('#hf-fs-btn') as HTMLButtonElement;
    this.iosTipEl = this.root.querySelector('#hf-ios-tip')!;

    this.minimapCanvas = this.root.querySelector('#hf-minimap') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.bakeStaticMinimap(layout);

    this.garageBtnEl.addEventListener('click', () => this.toggleGarage());
    this.root.querySelector('#hf-g-close')!.addEventListener('click', () => this.toggleGarage(false));
    this.rotateBtnEl.addEventListener('click', () => cb.onCycleRotation());
    this.fsBtnEl.addEventListener('click', () => cb.onToggleFullscreen());
    this.iosTipEl.addEventListener('click', () => this.iosTipEl.classList.remove('show'));

    this.drawerToggleBtn.addEventListener('click', () => {
      this.mobileDrawerOpen = !this.mobileDrawerOpen;
      this.envPanelEl.classList.toggle('drawer-open', this.mobileDrawerOpen);
      this.drawerToggleBtn.textContent = this.mobileDrawerOpen ? '✕' : '⚙';
    });

    const tabsEl = this.root.querySelector('#hf-weather-tabs')!;
    WEATHER_PRESETS.forEach((wp, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hf-weather-btn';
      btn.textContent = `${idx + 1}. ${wp.name}`;
      btn.addEventListener('click', () => cb.onSelectWeather(idx));
      tabsEl.appendChild(btn);
      this.weatherBtns.push(btn);
    });

    this.speedEl = this.root.querySelector('#hf-speed-num')!;
    this.gearEl = this.root.querySelector('#hf-gear')!;
    this.rpmBarEl = this.root.querySelector('#hf-rpm-bar')!;
    this.nitroBarEl = this.root.querySelector('#hf-nitro-bar')!;
    this.scoreEl = this.root.querySelector('#hf-score-val')!;
    this.comboBoxEl = this.root.querySelector('#hf-combo-box')!;
    this.comboValEl = this.root.querySelector('#hf-combo-val')!;
    this.comboMultEl = this.root.querySelector('#hf-combo-mult')!;
    this.surfaceBannerEl = this.root.querySelector('#hf-surface-alert')!;
    this.cameraBtnEl = this.root.querySelector('#hf-cam-btn') as HTMLButtonElement;
    this.muteBtnEl = this.root.querySelector('#hf-mute-btn') as HTMLButtonElement;
    this.tireBtnEl = this.root.querySelector('#hf-tire-btn') as HTMLButtonElement;
    this.tireGarageBtnEl = this.root.querySelector('#hf-g-tire-btn') as HTMLButtonElement;
    this.weatherSubtitleEl = this.root.querySelector('#hf-weather-sub')!;
    this.wheelDots = [0, 1, 2, 3].map((i) => this.root.querySelector(`#hf-w-${i}`) as HTMLElement);

    const camMobBtn = this.root.querySelector('#hf-cam-btn-mob') as HTMLButtonElement;
    const muteMobBtn = this.root.querySelector('#hf-mute-btn-mob') as HTMLButtonElement;
    const resetMobBtn = this.root.querySelector('#hf-reset-btn-mob') as HTMLButtonElement;

    this.tireBtnEl.addEventListener('click', () => cb.onCycleTires());
    this.tireGarageBtnEl.addEventListener('click', () => cb.onCycleTires());
    this.cameraBtnEl.addEventListener('click', () => cb.onToggleCamera());
    camMobBtn.addEventListener('click', () => cb.onToggleCamera());
    this.muteBtnEl.addEventListener('click', () => cb.onToggleMute());
    muteMobBtn.addEventListener('click', () => cb.onToggleMute());
    this.root.querySelector('#hf-reset-btn')!.addEventListener('click', () => cb.onResetCar());
    resetMobBtn.addEventListener('click', () => cb.onResetCar());

    this.buildGarageControls();
    this.buildStyleLabControls();
    this.renderGarageState();
    this.renderStyleLabState();
  }

  private bakeStaticMinimap(layout: CityDistrictLayout): void {
    const S = 120;
    const off = document.createElement('canvas');
    off.width = S;
    off.height = S;
    const ctx = off.getContext('2d')!;
    const span = layout.halfExtent * 2;
    const toPx = (wx: number) => ((wx + layout.halfExtent) / span) * S;
    const toPz = (wz: number) => ((wz + layout.halfExtent) / span) * S;

    // 1. Лісовий фон регіону
    ctx.fillStyle = '#3a4c36';
    ctx.fillRect(0, 0, S, S);

    // Міський район (Пн-Зх)
    ctx.fillStyle = '#5c5852';
    ctx.fillRect(toPx(-220), toPz(-170), (205 / span) * S, (235 / span) * S);

    // Смарагдове поле Гольф-клубу (Схід)
    ctx.fillStyle = '#5f7d41';
    ctx.beginPath();
    ctx.roundRect(toPx(6), toPz(-48), (170 / span) * S, (144 / span) * S, 8);
    ctx.fill();

    // Південна болотна низовина
    ctx.fillStyle = '#34473d';
    ctx.fillRect(0, toPz(74), S, S - toPz(74));

    // Болотні грязьові заплави
    ctx.fillStyle = '#52442e';
    for (const sp of layout.swampPools) {
      ctx.beginPath();
      ctx.ellipse(toPx(sp.x), toPz(sp.z), (sp.rx / span) * S, (sp.rz / span) * S, sp.yaw, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ставок гольф-клубу
    ctx.fillStyle = '#2d587a';
    for (const pd of layout.ponds) {
      ctx.beginPath();
      ctx.ellipse(toPx(pd.x), toPz(pd.z), (pd.rx / span) * S, (pd.rz / span) * S, pd.yaw, 0, Math.PI * 2);
      ctx.fill();
    }

    // Піщані бункери гольф-клубу
    ctx.fillStyle = '#e3c39a';
    for (const gb of layout.golfBunkers) {
      ctx.beginPath();
      ctx.ellipse(
        toPx(gb.x),
        toPz(gb.z),
        Math.max(1.5, (gb.rx / span) * S),
        Math.max(1.2, (gb.rz / span) * S),
        gb.yaw,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // Дороги й зрізки
    for (const r of layout.roads) {
      const pts = sampleSplinePoints(r, 0.25);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(toPx(p.x), toPz(p.z));
        else ctx.lineTo(toPx(p.x), toPz(p.z));
      });
      if (r.closed) ctx.closePath();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = r.kind === 'asphalt' ? 3.4 : 2.1;
      ctx.strokeStyle =
        r.kind === 'asphalt' ? '#8fa1bf' : r.kind === 'stone_lane' ? '#cfc2ab' : '#a8845c';
      ctx.stroke();
    }

    // Будівлі
    ctx.fillStyle = '#dfd3c0';
    for (const b of layout.buildings) {
      ctx.fillRect(toPx(b.cx) - 1.5, toPz(b.cz) - 1.5, 3, 3);
    }

    // Позначки 6 трамплінів (яскраві бурштинові цятки!)
    ctx.fillStyle = '#fbbf24';
    for (const rm of layout.ramps) {
      ctx.beginPath();
      ctx.arc(toPx(rm.x), toPz(rm.z), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    this.minimapStaticCanvas = off;
  }

  private drawMinimapLive(car: VehiclePhysics): void {
    const S = 120;
    const ctx = this.minimapCtx;
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(this.minimapStaticCanvas, 0, 0);

    const span = this.regionHalfExtent * 2;
    const px = Math.max(4, Math.min(S - 4, ((car.x + this.regionHalfExtent) / span) * S));
    const pz = Math.max(4, Math.min(S - 4, ((car.z + this.regionHalfExtent) / span) * S));

    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(-car.yaw);

    // Стрілка гравця (fwd = (0, -1) на карті при yaw = 0)
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -5.5);
    ctx.lineTo(4.2, 4.2);
    ctx.lineTo(0, 2.2);
    ctx.lineTo(-4.2, 4.2);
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
      flipBtn.textContent = rear ? '🔄 Вигляд: Зад' : '🔄 Вигляд: Перед';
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

    const tabsWrap = this.root.querySelector('#hf-stylelab-tabs')!;
    for (const sid of ART_STYLE_LIST) {
      const p = ART_STYLE_PRESETS[sid];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hf-sl-tab';
      b.dataset.styleId = sid;
      b.textContent = p.shortLabel;
      b.addEventListener('click', () => {
        this.activeArtStyle = sid;
        this.renderStyleLabState();
        this.callbacks.onSelectArtStyle(sid);
      });
      tabsWrap.appendChild(b);
      this.styleTabBtns.set(sid, b);
    }

    const tagsWrap = this.root.querySelector('#hf-lineup-tags')!;
    CAR_CATALOG.forEach((car, idx) => {
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = 'hf-car-nameplate';
      tag.innerHTML = `<span class="hf-cn-name">${car.name}</span><span class="hf-cn-vibe">${car.vibeTag} · ОБРАТИ ▶</span>`;
      tag.addEventListener('click', () => {
        this.currentTuning = {
          ...this.currentTuning,
          carIndex: idx,
          paintIndex: car.defaultPaintIdx,
          neonIndex: car.defaultNeonIdx,
          suspension: car.id === 'raptor' ? 'rally' : 'street',
          liveryIndex: car.id === 's15' ? 2 : car.id === 'ae86' ? 1 : car.id === 'charger' ? 3 : 0,
        };
        this.emitTuning();
        this.toggleStyleLab(false);
      });
      tagsWrap.appendChild(tag);
      this.lineupTagEls.push(tag);
    });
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
    this.renderStyleLabState();
  }

  private renderStyleLabState(): void {
    const p = ART_STYLE_PRESETS[this.activeArtStyle];
    this.styleTabBtns.forEach((btn, key) => {
      btn.classList.toggle('active', key === this.activeArtStyle);
    });
    this.root.querySelector('#hf-sl-title')!.textContent = p.title;
    this.root.querySelector('#hf-sl-insp')!.textContent = p.inspiration;
    this.root.querySelector('#hf-sl-desc')!.textContent = p.description;
    void this.activeLabView;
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
        el.style.top = `${Math.round(sy - 18)}px`;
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
      this.mobileDrawerOpen = false;
      this.envPanelEl.classList.remove('drawer-open');
      this.drawerToggleBtn.textContent = '⚙';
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
          suspension: c.id === 'raptor' ? 'rally' : 'street',
          liveryIndex: c.id === 's15' ? 2 : c.id === 'ae86' ? 1 : c.id === 'charger' ? 3 : 0,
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
      btn.textContent = lvl === 1 ? 'Lvl 1 Сток' : lvl <= 3 ? `Lvl ${lvl} Street` : `Lvl ${lvl} Turbo`;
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
      btn.textContent = st === 0 ? 'Сток' : st === 1 ? 'Street Lip' : st === 2 ? 'Drift Kit' : 'Widebody GT';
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
      btn.style.background = idx === 0 ? '#1e293b' : np.cssColor;
      if (idx === 0) btn.textContent = '×';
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
    const spec = CAR_CATALOG[t.carIndex];
    const topKmh = Math.round(spec.baseMaxSpeedMs * (1 + (t.engineLevel - 1) * 0.122) * 3.6);

    this.root.querySelector('#hf-g-vibe')!.textContent = spec.vibeTag;
    this.root.querySelector('#hf-g-title')!.textContent = spec.name;
    this.root.querySelector('#hf-g-sub')!.textContent = spec.subtitle;

    const turboNote =
      t.engineLevel >= 3
        ? spec.id === 'charger'
          ? ` · Blower V8 · ${topKmh} км/г`
          : ` · FMIC + Stu-tu-tu · ${topKmh} км/г`
        : `${topKmh} км/г макс`;
    this.root.querySelector('#hf-g-eng-info')!.textContent = turboNote;
    this.root.querySelector('#hf-g-aero-info')!.textContent = AERO_STAGE_NAMES[t.aeroStage];

    const rimBtn = this.root.querySelector('#hf-g-rim-btn')!;
    rimBtn.textContent = `Диски: ${RIM_STYLES[t.rimIndex].name}`;

    const livKey = LIVERY_LIST[t.liveryIndex ?? 0] ?? 'clean';
    const livBtn = this.root.querySelector('#hf-g-livery-btn')!;
    livBtn.textContent = `Вініл: ${LIVERY_NAMES[livKey]}`;

    const buildPower = spec.uiStats.speed * 0.6 + t.engineLevel * 1.6 + t.aeroStage * 1.1;
    const tierEl = this.root.querySelector('#hf-g-tier') as HTMLElement;
    if (buildPower >= 14.5) {
      tierEl.textContent = 'S★ ЛЕГЕНДА';
      tierEl.className = 'hf-tier-badge tier-s';
    } else if (buildPower >= 11.5) {
      tierEl.textContent = 'A · PRO SPEC';
      tierEl.className = 'hf-tier-badge tier-a';
    } else if (buildPower >= 8.5) {
      tierEl.textContent = 'B · STREET TUNER';
      tierEl.className = 'hf-tier-badge tier-b';
    } else {
      tierEl.textContent = 'C · СТОК';
      tierEl.className = 'hf-tier-badge tier-c';
    }

    const spdStat = Math.min(10, spec.uiStats.speed + (t.engineLevel - 1) * 0.9);
    const drfStat = Math.min(10, spec.uiStats.drift + t.aeroStage * 0.35);
    const offStat = Math.min(
      10,
      spec.uiStats.offroad + (t.suspension === 'rally' ? 2.4 : t.suspension === 'stance' ? -1.2 : 0)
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
      barHtml('Швидкість', spdStat, '#38bdf8') +
      barHtml('Дрифт', drfStat, '#fbbf24') +
      barHtml('Бездоріжжя / Болото', offStat, '#4ade80') +
      barHtml('Маса / Таран', armStat, '#fb7185');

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
    weather: WeatherPreset,
    tires: TireCompound,
    camMode: CameraMode,
    muted: boolean,
    rotMode: ScreenRotationMode = 'auto'
  ): void {
    this.weatherBtns.forEach((b, i) => b.classList.toggle('active', i === weatherIdx));
    this.weatherSubtitleEl.textContent = weather.subtitle;
    this.tireBtnEl.textContent = `Шини: ${tires.name}`;
    this.tireGarageBtnEl.textContent = `Шини: ${tires.name}`;

    const camText = camMode === 'fixed' ? 'Камера: Фікс' : 'Камера: За авто';
    const muteText = muted ? 'Звук: Вимк' : 'Звук: Увімк';
    this.cameraBtnEl.textContent = `[C] ${camText}`;
    this.muteBtnEl.textContent = `[M] ${muteText}`;

    const camMob = this.root.querySelector('#hf-cam-btn-mob');
    const muteMob = this.root.querySelector('#hf-mute-btn-mob');
    if (camMob) camMob.textContent = camText;
    if (muteMob) muteMob.textContent = muteText;

    this.rotateBtnEl.classList.toggle('active', rotMode !== 'auto');
    this.rotateBtnEl.textContent = rotMode === 'ccw' ? '↺' : '↻';

    void TIRE_COMPOUNDS;
  }

  update(car: VehiclePhysics, weather: WeatherPreset): void {
    this.drawMinimapLive(car);

    this.speedEl.textContent = String(Math.round(car.speedKmh));
    const isRev = car.vx * -Math.sin(car.yaw) + car.vz * -Math.cos(car.yaw) < -1.0;
    this.gearEl.textContent = isRev ? 'R' : String(car.gear);

    const rpmPct = Math.min(100, Math.max(8, ((car.rpm - 850) / 6700) * 100));
    this.rpmBarEl.style.width = `${rpmPct}%`;
    this.nitroBarEl.style.width = `${Math.round(car.nitroCharge * 100)}%`;

    this.scoreEl.textContent = car.totalScore.toLocaleString('uk-UA');
    if (car.currentCombo > 10) {
      this.comboBoxEl.classList.add('visible');
      this.comboValEl.textContent = `+${Math.round(car.currentCombo)}`;
      this.comboMultEl.textContent = `×${car.comboMultiplier.toFixed(1)}`;
    } else {
      this.comboBoxEl.classList.remove('visible');
    }

    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      const dot = this.wheelDots[i];
      dot.className = `hf-wheel-dot ${['fl', 'fr', 'rl', 'rr'][i]}`;
      if (w.surface === 'puddle' && w.waterSpray > 0.15) {
        dot.classList.add('water');
      } else if (w.surface === 'black_ice') {
        dot.classList.add('ice');
      } else if (w.surface === 'swamp_mud' || w.surface === 'sand_bunker') {
        dot.classList.add('drift');
      } else if (w.slipRatio > 0.45) {
        dot.classList.add('drift');
      } else {
        dot.classList.add('grip');
      }
    }

    const isRallyReady = car.spec.id === 'raptor' || car.tuning.suspension === 'rally';

    if (car.isAirborne && car.airTime > 0.12) {
      this.surfaceBannerEl.textContent = 'ПОЛІТ З ТРАМПЛІНА · БОНУС ДО КОМБО!';
      this.surfaceBannerEl.className = 'hf-surface-alert show hydro';
    } else if (car.dominantBiome === 'swamp_mud' && car.speedKmh > 6) {
      this.surfaceBannerEl.textContent = isRallyReady
        ? 'БОЛОТНИЙ РЕЙД · ВИСОКИЙ КЛІРЕНС ТРИМАЄ ХІД!'
        : 'ТРЯСОВИНА БОЛОТА · ПОСТАВ ПІДВІСКУ РАЛІ (+7 СМ) У [G]!';
      this.surfaceBannerEl.className = isRallyReady
        ? 'hf-surface-alert show hydro'
        : 'hf-surface-alert show heat';
    } else if (car.dominantBiome === 'sand_bunker' && car.speedKmh > 6) {
      this.surfaceBannerEl.textContent = 'ПІЩАНИЙ БУНКЕР ГОЛЬФ-КЛУБУ';
      this.surfaceBannerEl.className = 'hf-surface-alert show heat';
    } else if (!weather.isIceMode && car.hydroplaneLevel > 0.36) {
      this.surfaceBannerEl.textContent = 'АКВАПЛАНУВАННЯ НА КАЛЮЖІ!';
      this.surfaceBannerEl.className = 'hf-surface-alert show hydro';
    } else if (weather.isIceMode && car.hydroplaneLevel > 0.36) {
      this.surfaceBannerEl.textContent = 'ЧОРНИЙ ЛІД · ЗНОС ОСІ!';
      this.surfaceBannerEl.className = 'hf-surface-alert show ice';
    } else if (car.rearTireHeat > 0.65) {
      this.surfaceBannerEl.textContent = 'ПЕРЕГРІВ ЗАДНІХ ШИН';
      this.surfaceBannerEl.className = 'hf-surface-alert show heat';
    } else {
      this.surfaceBannerEl.className = 'hf-surface-alert';
    }
  }
}
