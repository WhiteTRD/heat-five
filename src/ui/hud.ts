import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CameraMode } from '../rendering/cameraRig';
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
}

export class GameHud {
  private root: HTMLElement;
  private envPanelEl!: HTMLElement;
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
  private tireDescEl!: HTMLElement;
  private weatherSubtitleEl!: HTMLElement;
  private weatherBtns: HTMLButtonElement[] = [];
  private wheelDots: HTMLElement[] = [];
  private mobileDrawerOpen = false;
  private iosTipTimer: number | null = null;

  constructor(mount: HTMLElement, cb: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'hf-hud';
    this.root.innerHTML = `
      <div class="hf-top-bar">
        <div class="hf-panel hf-env-panel" id="hf-env-panel">
          <div class="hf-brand-row">
            <span class="hf-badge">HEAT FIVE</span>
            <button class="hf-fs-btn" id="hf-fs-btn" type="button" title="На весь екран без адресного рядка">⛶ Екран</button>
            <button class="hf-rotate-btn" id="hf-rotate-btn" type="button" title="Повернути екран">↻</button>
            <button class="hf-drawer-toggle" id="hf-drawer-toggle" type="button">⚙</button>
          </div>

          <div class="hf-drawer-body" id="hf-drawer-body">
            <div class="hf-weather-tabs" id="hf-weather-tabs"></div>
            <div class="hf-weather-sub" id="hf-weather-sub"></div>
            <div class="hf-tire-row">
              <button class="hf-chip-btn" id="hf-tire-btn" type="button"></button>
              <span class="hf-tire-desc" id="hf-tire-desc"></span>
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

      <div class="hf-ios-tip" id="hf-ios-tip">
        Щоб прибрати рамки браузера Safari на iPhone: натисни <b>Поділитися ⬆</b> → <b>На початковий екран</b> (гра відкриється на 100% екрана як додаток!).
      </div>

      <div class="hf-surface-alert" id="hf-surface-alert"></div>

      <div class="hf-bottom-bar hf-desktop-only">
        <div class="hf-panel hf-controls-hint">
          <div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> або <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> — Керування</div>
          <div><kbd>Пробіл</kbd> — Ручник (Дрифт) &nbsp;·&nbsp; <kbd>Shift</kbd> — Нітро</div>
          <div><kbd>1</kbd>–<kbd>4</kbd> — Погода/Сезон &nbsp;·&nbsp; <kbd>T</kbd> — Шини &nbsp;·&nbsp; <kbd>C</kbd> — Камера</div>
        </div>
      </div>
    `;

    mount.appendChild(this.root);

    this.envPanelEl = this.root.querySelector('#hf-env-panel')!;
    this.drawerToggleBtn = this.root.querySelector('#hf-drawer-toggle') as HTMLButtonElement;
    this.rotateBtnEl = this.root.querySelector('#hf-rotate-btn') as HTMLButtonElement;
    this.fsBtnEl = this.root.querySelector('#hf-fs-btn') as HTMLButtonElement;
    this.iosTipEl = this.root.querySelector('#hf-ios-tip')!;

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
    this.tireDescEl = this.root.querySelector('#hf-tire-desc')!;
    this.weatherSubtitleEl = this.root.querySelector('#hf-weather-sub')!;
    this.wheelDots = [0, 1, 2, 3].map((i) => this.root.querySelector(`#hf-w-${i}`) as HTMLElement);

    const camMobBtn = this.root.querySelector('#hf-cam-btn-mob') as HTMLButtonElement;
    const muteMobBtn = this.root.querySelector('#hf-mute-btn-mob') as HTMLButtonElement;
    const resetMobBtn = this.root.querySelector('#hf-reset-btn-mob') as HTMLButtonElement;

    this.tireBtnEl.addEventListener('click', () => cb.onCycleTires());
    this.cameraBtnEl.addEventListener('click', () => cb.onToggleCamera());
    camMobBtn.addEventListener('click', () => cb.onToggleCamera());
    this.muteBtnEl.addEventListener('click', () => cb.onToggleMute());
    muteMobBtn.addEventListener('click', () => cb.onToggleMute());
    this.root.querySelector('#hf-reset-btn')!.addEventListener('click', () => cb.onResetCar());
    resetMobBtn.addEventListener('click', () => cb.onResetCar());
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
    this.tireDescEl.textContent = tires.shortDesc;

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
