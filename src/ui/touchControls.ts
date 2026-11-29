import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';

export type ScreenRotationMode = 'auto' | 'cw' | 'ccw';

interface ActiveTouchInfo {
  side: 'left' | 'right';
  startTime: number;
  startX: number;
  startY: number;
  swipedNitro: boolean;
}

/**
 * Аркадне двопальцеве мобільне керування у стилі хітів PAKO / Smash Bandits / Reckless Getaway:
 * - Ніяких джойстиків і піаніно з 4 кнопок! Екран майже на 100% чистий.
 * - Авто-газ вмикається після першого дотику.
 * - Ліва половина екрана = Поворот ВЛІВО, Права половина екрана = Поворот ВПРАВО.
 * - Затиснув поворот + додав другий палець на швидкості = ДРИФТ (Ручник у бік повороту!).
 * - Затиснув обидва пальці одночасно (або біля стіни на малій швидкості) = ГАЛЬМО та ЗАДНІЙ ХІД (R).
 * - Свайп вгору будь-ким пальцем АБО одна компактна кнопка [⚡ НІТРО] по центру знизу = Буст!
 */
export class TouchControlsOverlay {
  public readonly isTouchDevice: boolean;
  public rotationMode: ScreenRotationMode = 'auto';
  public autoDriveStarted = false;

  private container: HTMLElement;
  private leftZoneIndicator: HTMLElement;
  private rightZoneIndicator: HTMLElement;
  private startBannerEl: HTMLElement;
  private nitroBtnEl: HTMLButtonElement;

  private touches = new Map<number, ActiveTouchInfo>();
  private primarySteerSide: 'left' | 'right' | null = null;
  private bothMode: 'drift' | 'brake_reverse' | null = null;
  private nitroBtnPointers = new Set<number>();
  private swipeNitroTimer = 0;

  private onInteract?: () => void;

  constructor(mount: HTMLElement, onInteract?: () => void) {
    this.onInteract = onInteract;
    this.isTouchDevice =
      window.matchMedia('(pointer: coarse)').matches ||
      (navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) < 820);

    this.container = document.createElement('div');
    this.container.className = `hf-touch-layer ${this.isTouchDevice ? 'touch-enabled' : ''}`;
    this.container.innerHTML = `
      <div class="hf-split-Pad" id="hf-split-pad">
        <div class="hf-side-feedback left" id="hf-side-left"><span>&lsaquo;</span></div>
        <div class="hf-side-feedback right" id="hf-side-right"><span>&rsaquo;</span></div>
      </div>

      <div class="hf-mobile-start-prompt" id="hf-start-prompt">
        <div class="hf-prompt-title">ТОРКНИСЬ ЕКРАНА, ЩОБ РУШИТИ</div>
        <div class="hf-prompt-sub">Лівий бік &middot; Правий бік &middot; Обидва пальці = Дрифт / Гальмо</div>
      </div>

      <button class="hf-nitro-pill" id="hf-nitro-pill" type="button">
        <span class="hf-nitro-icon">N2O</span> PURGE
        <span class="hf-nitro-fill" id="hf-nitro-pill-fill"></span>
      </button>
    `;

    mount.appendChild(this.container);

    this.leftZoneIndicator = this.container.querySelector('#hf-side-left')!;
    this.rightZoneIndicator = this.container.querySelector('#hf-side-right')!;
    this.startBannerEl = this.container.querySelector('#hf-start-prompt')!;
    this.nitroBtnEl = this.container.querySelector('#hf-nitro-pill') as HTMLButtonElement;

    this.bindSplitScreenEvents();
    this.bindNitroPill();
  }

  public resetToStandby(): void {
    this.touches.clear();
    this.primarySteerSide = null;
    this.bothMode = null;
    this.swipeNitroTimer = 0;
    this.autoDriveStarted = false;
    this.startBannerEl.classList.remove('hidden');
    this.syncVisualFeedback();
  }

  /**
   * Визначає, у ліву чи праву половину ІГРОВОГО екрана торкнувся палець
   * (коректно враховує і звичайний режим, і примусовий переворот ↻ / ↺).
   */
  private getLogicalCoords(clientX: number, clientY: number): { lx: number; ly: number; width: number } {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (this.rotationMode === 'cw') {
      return { lx: clientY, ly: w - clientX, width: h };
    }
    if (this.rotationMode === 'ccw') {
      return { lx: h - clientY, ly: clientX, width: h };
    }
    return { lx: clientX, ly: clientY, width: w };
  }

  private bindSplitScreenEvents(): void {
    const pad = this.container.querySelector<HTMLElement>('#hf-split-pad')!;

    pad.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      this.onInteract?.();

      if (!this.autoDriveStarted) {
        this.autoDriveStarted = true;
        this.startBannerEl.classList.add('hidden');
      }

      pad.setPointerCapture(e.pointerId);
      const { lx, ly, width } = this.getLogicalCoords(e.clientX, e.clientY);
      const side: 'left' | 'right' = lx < width * 0.5 ? 'left' : 'right';
      const now = performance.now();

      // Якщо один палець уже тримав поворот більше 95 мс, а гравець підтиснув другий — фіксуємо бік для Дрифту!
      if (this.touches.size === 1) {
        const first = Array.from(this.touches.values())[0];
        if (first.side !== side) {
          const gapMs = now - first.startTime;
          if (gapMs > 95) {
            this.primarySteerSide = first.side;
            this.bothMode = 'drift';
          } else {
            // Одночасне натискання обома пальцями = екстрене гальмо / задній хід
            this.bothMode = 'brake_reverse';
          }
        }
      } else if (this.touches.size === 0) {
        this.primarySteerSide = side;
        this.bothMode = null;
      }

      this.touches.set(e.pointerId, {
        side,
        startTime: now,
        startX: lx,
        startY: ly,
        swipedNitro: false,
      });

      this.syncVisualFeedback();
    });

    pad.addEventListener('pointermove', (e: PointerEvent) => {
      const info = this.touches.get(e.pointerId);
      if (!info) return;

      const { lx, ly } = this.getLogicalCoords(e.clientX, e.clientY);
      const dy = info.startY - ly; // свайп вгору (> 48px) миттєво вмикає заряд Нітро!
      const dx = Math.abs(lx - info.startX);
      if (!info.swipedNitro && dy > 48 && dy > dx * 1.2) {
        info.swipedNitro = true;
        this.swipeNitroTimer = 1.35; // 1.35 сек порції Нітро по свайпу вгору!
      }
    });

    const release = (e: PointerEvent) => {
      if (!this.touches.has(e.pointerId)) return;
      this.touches.delete(e.pointerId);

      if (this.touches.size === 1) {
        const remaining = Array.from(this.touches.values())[0];
        this.primarySteerSide = remaining.side;
        this.bothMode = null;
      } else if (this.touches.size === 0) {
        this.primarySteerSide = null;
        this.bothMode = null;
      }

      this.syncVisualFeedback();
    };

    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('lostpointercapture', release);
  }

  private bindNitroPill(): void {
    this.nitroBtnEl.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.onInteract?.();
      if (!this.autoDriveStarted) {
        this.autoDriveStarted = true;
        this.startBannerEl.classList.add('hidden');
      }
      this.nitroBtnEl.setPointerCapture(e.pointerId);
      this.nitroBtnPointers.add(e.pointerId);
      this.nitroBtnEl.classList.add('pressed');
    });

    const release = (e: PointerEvent) => {
      this.nitroBtnPointers.delete(e.pointerId);
      if (this.nitroBtnPointers.size === 0) {
        this.nitroBtnEl.classList.remove('pressed');
      }
    };

    this.nitroBtnEl.addEventListener('pointerup', release);
    this.nitroBtnEl.addEventListener('pointercancel', release);
    this.nitroBtnEl.addEventListener('lostpointercapture', release);
  }

  private syncVisualFeedback(): void {
    let hasL = false;
    let hasR = false;
    for (const t of this.touches.values()) {
      if (t.side === 'left') hasL = true;
      if (t.side === 'right') hasR = true;
    }
    this.leftZoneIndicator.classList.toggle('active', hasL);
    this.rightZoneIndicator.classList.toggle('active', hasR);
  }

  public updateHudState(car: VehiclePhysics, dt: number): void {
    if (this.swipeNitroTimer > 0) {
      this.swipeNitroTimer = Math.max(0, this.swipeNitroTimer - dt);
    }
    const fillEl = this.nitroBtnEl.querySelector<HTMLElement>('#hf-nitro-pill-fill');
    if (fillEl) {
      fillEl.style.width = `${Math.round(car.nitroCharge * 100)}%`;
    }
    this.nitroBtnEl.classList.toggle('ready', car.nitroCharge > 0.2);
  }

  poll(carSpeedKmh = 0): ControlState {
    if (!this.autoDriveStarted) {
      return { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
    }

    let leftTouch: ActiveTouchInfo | null = null;
    let rightTouch: ActiveTouchInfo | null = null;
    const now = performance.now();

    for (const t of this.touches.values()) {
      if (t.side === 'left') leftTouch = t;
      else rightTouch = t;
    }

    const nitroActive = this.nitroBtnPointers.size > 0 || this.swipeNitroTimer > 0;

    // 1. Обидва пальці на екрані: розумне розділення ДРИФТ vs ГАЛЬМО / РЕВЕРС
    if (leftTouch && rightTouch) {
      // Якщо швидкість впала нижче 18 км/год (уперлися в стіну або зупинилися) — переходимо в Гальмо/Задній хід!
      if (this.bothMode === 'drift' && carSpeedKmh > 18) {
        const dir = this.primarySteerSide === 'left' ? -1 : 1;
        return {
          throttle: 0.9,
          brake: 0,
          steer: dir,
          handbrake: true,
          nitro: nitroActive,
        };
      }
      return {
        throttle: 0,
        brake: 1,
        steer: 0,
        handbrake: false,
        nitro: false,
      };
    }

    // 2. Один палець зліва або справа: плавна прогресія керма (короткий тап = м'яке підрулювання, утримання = крутий поворот!)
    let steer = 0;
    const single = leftTouch ?? rightTouch;
    if (single) {
      const heldSec = (now - single.startTime) / 1000;
      const ramp = Math.min(1.0, 0.52 + (heldSec / 0.17) * 0.48);
      steer = (single.side === 'left' ? -1 : 1) * ramp;
    }

    // 3. Базовий стан — комфортний Авто-газ!
    return {
      throttle: 1,
      brake: 0,
      steer,
      handbrake: false,
      nitro: nitroActive,
    };
  }
}
