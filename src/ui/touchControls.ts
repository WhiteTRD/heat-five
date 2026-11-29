import { ControlState } from '../core/input';

export type ScreenRotationMode = 'auto' | 'cw' | 'ccw';

export class TouchControlsOverlay {
  public readonly isTouchDevice: boolean;
  public rotationMode: ScreenRotationMode = 'auto';

  private container: HTMLElement;
  private stickZone: HTMLElement;
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private stickHint: HTMLElement;

  private steerPointerId: number | null = null;
  private startClientX = 0;
  private startClientY = 0;
  private steerValue = 0;
  private readonly maxRadius = 46;

  private activeButtons = {
    gas: new Set<number>(),
    brake: new Set<number>(),
    drift: new Set<number>(),
    nitro: new Set<number>(),
  };

  private onInteract?: () => void;

  constructor(mount: HTMLElement, onInteract?: () => void) {
    this.onInteract = onInteract;
    this.isTouchDevice =
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches;

    this.container = document.createElement('div');
    this.container.className = `hf-touch-layer ${this.isTouchDevice ? 'touch-enabled' : ''}`;
    this.container.innerHTML = `
      <div class="hf-stick-zone" id="hf-stick-zone">
        <div class="hf-stick-hint" id="hf-stick-hint">
          <div class="hf-stick-hint-ring"><span>◀</span><span>▶</span></div>
          <div class="hf-stick-hint-txt">КЕРМО</div>
        </div>
        <div class="hf-stick-base" id="hf-stick-base">
          <div class="hf-stick-knob" id="hf-stick-knob"></div>
        </div>
      </div>

      <div class="hf-pedals-cluster">
        <div class="hf-pedals-upper">
          <button class="hf-touch-btn drift" id="hf-btn-drift" type="button">ДРИФТ</button>
          <button class="hf-touch-btn nitro" id="hf-btn-nitro" type="button">НІТРО</button>
        </div>
        <div class="hf-pedals-lower">
          <button class="hf-touch-btn brake" id="hf-btn-brake" type="button">ГАЛЬМО<span>R</span></button>
          <button class="hf-touch-btn gas" id="hf-btn-gas" type="button">ГАЗ</button>
        </div>
      </div>
    `;

    mount.appendChild(this.container);

    this.stickZone = this.container.querySelector('#hf-stick-zone')!;
    this.stickBase = this.container.querySelector('#hf-stick-base')!;
    this.stickKnob = this.container.querySelector('#hf-stick-knob')!;
    this.stickHint = this.container.querySelector('#hf-stick-hint')!;

    this.bindJoystickEvents();
    this.bindPedalButton('#hf-btn-gas', 'gas');
    this.bindPedalButton('#hf-btn-brake', 'brake');
    this.bindPedalButton('#hf-btn-drift', 'drift');
    this.bindPedalButton('#hf-btn-nitro', 'nitro');
  }

  /**
   * Переводить екранні координати пальця (clientX, clientY) у локальні координати stickZone,
   * враховуючи як нативний поворот телефона, так і примусовий поворот контейнера на ±90°!
   */
  private clientToZoneLocal(clientX: number, clientY: number): { x: number; y: number } {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const zoneH = this.stickZone.offsetHeight || (this.rotationMode === 'auto' ? h * 0.68 : w * 0.68);
    const appH = this.rotationMode === 'auto' ? h : w;
    const zoneTop = appH - zoneH;

    if (this.rotationMode === 'cw') {
      // #app повернутий на +90deg (верх гри праворуч, лівий край угорі)
      return {
        x: clientY,
        y: w - clientX - zoneTop,
      };
    }
    if (this.rotationMode === 'ccw') {
      // #app повернутий на -90deg
      return {
        x: h - clientY,
        y: clientX - zoneTop,
      };
    }
    const rect = this.stickZone.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  private clientDeltaToLocal(dClientX: number, dClientY: number): { dx: number; dy: number } {
    if (this.rotationMode === 'cw') {
      return { dx: dClientY, dy: -dClientX };
    }
    if (this.rotationMode === 'ccw') {
      return { dx: -dClientY, dy: dClientX };
    }
    return { dx: dClientX, dy: dClientY };
  }

  private bindJoystickEvents(): void {
    this.stickZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (this.steerPointerId !== null) return;
      e.preventDefault();
      this.onInteract?.();
      this.steerPointerId = e.pointerId;
      this.stickZone.setPointerCapture(e.pointerId);

      this.startClientX = e.clientX;
      this.startClientY = e.clientY;
      const localPos = this.clientToZoneLocal(e.clientX, e.clientY);

      this.stickHint.classList.add('hidden');
      this.stickBase.classList.add('active');
      this.stickBase.style.transform = `translate(${localPos.x}px, ${localPos.y}px)`;
      this.stickKnob.style.transform = `translate(0px, 0px)`;
      this.steerValue = 0;
    });

    this.stickZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.steerPointerId) return;
      e.preventDefault();

      const { dx, dy } = this.clientDeltaToLocal(
        e.clientX - this.startClientX,
        e.clientY - this.startClientY
      );

      const dist = Math.hypot(dx, dy);
      const clampedDist = Math.min(this.maxRadius, dist);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clampedDist;
      const ky = Math.sin(angle) * clampedDist * 0.45;

      this.stickKnob.style.transform = `translate(${kx}px, ${ky}px)`;

      const rawNorm = Math.max(-1, Math.min(1, dx / this.maxRadius));
      const deadzone = 0.07;
      if (Math.abs(rawNorm) < deadzone) {
        this.steerValue = 0;
      } else {
        const scaled = (Math.abs(rawNorm) - deadzone) / (1 - deadzone);
        this.steerValue = Math.sign(rawNorm) * Math.pow(scaled, 1.12);
      }
    });

    const releaseStick = (e: PointerEvent) => {
      if (e.pointerId !== this.steerPointerId) return;
      this.steerPointerId = null;
      this.steerValue = 0;
      this.stickBase.classList.remove('active');
      this.stickKnob.style.transform = `translate(0px, 0px)`;
      this.stickHint.classList.remove('hidden');
    };

    this.stickZone.addEventListener('pointerup', releaseStick);
    this.stickZone.addEventListener('pointercancel', releaseStick);
  }

  private bindPedalButton(selector: string, key: keyof TouchControlsOverlay['activeButtons']): void {
    const btn = this.container.querySelector<HTMLButtonElement>(selector)!;

    btn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      this.onInteract?.();
      btn.setPointerCapture(e.pointerId);
      this.activeButtons[key].add(e.pointerId);
      btn.classList.add('pressed');
    });

    const release = (e: PointerEvent) => {
      this.activeButtons[key].delete(e.pointerId);
      if (this.activeButtons[key].size === 0) {
        btn.classList.remove('pressed');
      }
    };

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  poll(): ControlState {
    const gas = this.activeButtons.gas.size > 0;
    const brake = this.activeButtons.brake.size > 0;
    const drift = this.activeButtons.drift.size > 0;
    const nitro = this.activeButtons.nitro.size > 0;

    return {
      throttle: gas || nitro ? 1 : 0,
      brake: brake ? 1 : 0,
      steer: this.steerValue,
      handbrake: drift,
      nitro,
    };
  }
}
