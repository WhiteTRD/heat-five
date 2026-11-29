import { TouchControlsOverlay } from '../ui/touchControls';

export interface ControlState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  nitro: boolean;
}

export interface InputActions {
  onToggleCamera?: () => void;
  onToggleGarage?: () => void;
  onToggleStyleLab?: () => void;
  onSelectWeather?: (index: number) => void;
  onCycleTires?: () => void;
  onToggleDiffLock?: () => void;
  onToggleLowGear?: () => void;
  onResetCar?: () => void;
  onToggleMute?: () => void;
  onFirstInteract?: () => void;
}

/**
 * Плавне аналогове згладжування клавіатури (педалі газу/гальма та кермо набирають кут прогресивно без цифрових ривків!).
 */
export class InputManager {
  private keys = new Set<string>();
  private prevGamepadButtons: boolean[] = [];
  private actions: InputActions;
  private touchOverlay: TouchControlsOverlay | null = null;
  public hasInteracted = false;

  private smoothThrottle = 0;
  private smoothBrake = 0;
  private smoothSteer = 0;

  constructor(actions: InputActions = {}) {
    this.actions = actions;

    const markInteracted = () => {
      this.hasInteracted = true;
      this.actions.onFirstInteract?.();
    };

    window.addEventListener('keydown', (e) => {
      markInteracted();
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'KeyG') this.actions.onToggleGarage?.();
        if (e.code === 'KeyV') this.actions.onToggleStyleLab?.();
        if (e.code === 'KeyC') this.actions.onToggleCamera?.();
        if (e.code === 'Digit1') this.actions.onSelectWeather?.(0);
        if (e.code === 'Digit2') this.actions.onSelectWeather?.(1);
        if (e.code === 'Digit3') this.actions.onSelectWeather?.(2);
        if (e.code === 'Digit4') this.actions.onSelectWeather?.(3);
        if (e.code === 'KeyT') this.actions.onCycleTires?.();
        if (e.code === 'KeyQ') this.actions.onToggleDiffLock?.();
        if (e.code === 'KeyE') this.actions.onToggleLowGear?.();
        if (e.code === 'KeyR') this.actions.onResetCar?.();
        if (e.code === 'KeyM') this.actions.onToggleMute?.();
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.smoothThrottle = 0;
      this.smoothBrake = 0;
      this.smoothSteer = 0;
    });

    window.addEventListener('pointerdown', markInteracted, { passive: true });
    window.addEventListener('touchstart', markInteracted, { passive: true });
    window.addEventListener('touchend', markInteracted, { passive: true });
  }

  attachTouchOverlay(overlay: TouchControlsOverlay): void {
    this.touchOverlay = overlay;
  }

  poll(carSpeedKmh = 0, dt = 1 / 60): ControlState {
    let rawThrottle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    let rawBrake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    let rawSteer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rawSteer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rawSteer += 1;

    let handbrake = this.keys.has('Space');
    let nitro = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    let isAnalogDevice = false;

    if (this.touchOverlay && this.touchOverlay.autoDriveStarted) {
      const t = this.touchOverlay.poll(carSpeedKmh);
      const anyKey =
        this.keys.has('KeyW') ||
        this.keys.has('KeyS') ||
        this.keys.has('KeyA') ||
        this.keys.has('KeyD') ||
        this.keys.has('ArrowUp') ||
        this.keys.has('ArrowDown') ||
        this.keys.has('ArrowLeft') ||
        this.keys.has('ArrowRight');
      if (!anyKey) {
        rawThrottle = t.throttle;
        rawBrake = t.brake;
        rawSteer = t.steer;
        handbrake = t.handbrake;
        nitro = t.nitro;
        isAnalogDevice = true;
      }
    }

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      const lx = Math.abs(pad.axes[0] ?? 0) > 0.14 ? (pad.axes[0] ?? 0) : 0;
      if (lx !== 0) {
        rawSteer = lx;
        isAnalogDevice = true;
      }
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.05) {
        rawThrottle = Math.max(rawThrottle, rt);
        this.hasInteracted = true;
        isAnalogDevice = true;
      }
      if (lt > 0.05) {
        rawBrake = Math.max(rawBrake, lt);
        isAnalogDevice = true;
      }
      if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) handbrake = true;
      if (pad.buttons[1]?.pressed || pad.buttons[4]?.pressed) nitro = true;

      const yPressed = Boolean(pad.buttons[3]?.pressed);
      if (yPressed && !this.prevGamepadButtons[3]) {
        this.actions.onToggleCamera?.();
      }
      this.prevGamepadButtons[3] = yPressed;
    }

    if (isAnalogDevice) {
      this.smoothThrottle = rawThrottle;
      this.smoothBrake = rawBrake;
      this.smoothSteer = rawSteer;
    } else {
      const safeDt = Math.min(0.05, Math.max(0.001, dt));
      const thRate = rawThrottle > this.smoothThrottle ? 9.5 : 14.0;
      const brRate = rawBrake > this.smoothBrake ? 11.5 : 16.0;
      const stRate =
        rawSteer === 0 || Math.sign(rawSteer) !== Math.sign(this.smoothSteer) ? 11.5 : 7.4;

      this.smoothThrottle += (rawThrottle - this.smoothThrottle) * Math.min(1, safeDt * thRate);
      this.smoothBrake += (rawBrake - this.smoothBrake) * Math.min(1, safeDt * brRate);
      this.smoothSteer += (rawSteer - this.smoothSteer) * Math.min(1, safeDt * stRate);

      if (Math.abs(this.smoothThrottle) < 0.01) this.smoothThrottle = 0;
      if (Math.abs(this.smoothBrake) < 0.01) this.smoothBrake = 0;
      if (Math.abs(this.smoothSteer) < 0.01) this.smoothSteer = 0;
    }

    return {
      throttle: this.smoothThrottle,
      brake: this.smoothBrake,
      steer: this.smoothSteer,
      handbrake,
      nitro,
    };
  }
}
