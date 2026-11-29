import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CameraMode } from '../rendering/cameraRig';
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

  private mobileDrawerOpen = false;
  public isGarageOpen = false;
  private iosTipTimer: number | null = null;
  private currentTuning!: TuningConfig;
  private callbacks: HudCallbacks;

  constructor(mount: HTMLElement, initialTuning: TuningConfig, cb: HudCallbacks) {
    this.currentTuning = { ...initialTuning };
    this.callbacks = cb;

    this.root = document.createElement('div');
    this.root.className = 'hf-hud';
    this.root.innerHTML = `
      <div class="hf-top-bar">
        <div class="hf-panel hf-env-panel" id="hf-env-panel">
          <div class="hf-brand-row">
            <span class="hf-badge">HEAT FIVE</span>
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

      <!-- ІНТЕРАКТИВНИЙ ШОУРУМ ГАРАЖ / ТЮНІНГ (Tokyo Drift / Underground стиль) -->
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
            <span>ПІДВІСКА Й КЛІРЕНС</span>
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

      <div class="hf-bottom-bar hf-desktop-only">
        <div class="hf-panel hf-controls-hint">
          <div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> — Керування &nbsp;·&nbsp; <kbd>Пробіл</kbd> — Ручник &nbsp;·&nbsp; <kbd>Shift</kbd> — Нітро</div>
          <div><kbd>G</kbd> — <b>Гараж і Тюнінг (5 авто)</b> &nbsp;·&nbsp; <kbd>1</kbd>–<kbd>4</kbd> — Погода &nbsp;·&nbsp; <kbd>C</kbd> — Камера</div>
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
    this.renderGarageState();
  }

  public toggleGarage(force?: boolean): void {
    this.isGarageOpen = force !== undefined ? force : !this.isGarageOpen;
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
    // 1. Картки 5 авто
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

    // 2. Рівні Двигуна 1..5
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

    // 3. Обвіси 0..3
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

    // 4. Підвіска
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

    // 5. Кольори кузова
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

    // 6. Неон днища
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

    // 7. Вініл та Диски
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

    // Ранг цінності збірки (як класи предметів у Dead Cells: C -> B -> A -> S★ ЛЕГЕНДА!)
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

    // Живі смужки характеристик з урахуванням апгрейдів!
    const spdStat = Math.min(10, spec.uiStats.speed + (t.engineLevel - 1) * 0.9);
    const drfStat = Math.min(10, spec.uiStats.drift + t.aeroStage * 0.35);
    const offStat = Math.min(
      10,
      spec.uiStats.offroad + (t.suspension === 'rally' ? 2.2 : t.suspension === 'stance' ? -1.2 : 0)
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
      barHtml('Бездоріжжя', offStat, '#4ade80') +
      barHtml('Маса / Таран', armStat, '#fb7185');

    // Підсвічування активних пігулок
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
      } else if (w.slipRatio > 0.45) {
        dot.classList.add('drift');
      } else {
        dot.classList.add('grip');
      }
    }

    if (!weather.isIceMode && car.hydroplaneLevel > 0.34) {
      this.surfaceBannerEl.textContent = 'АКВАПЛАНУВАННЯ · ШИНИ ПЛИВУТЬ!';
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
