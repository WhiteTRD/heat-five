import { TouchControlsOverlay } from '../ui/touchControls';

export interface ControlState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (вліво) .. +1 (вправо)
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

export class InputManager {
  private keys = new Set<string>();
  private prevGamepadButtons: boolean[] = [];
  private actions: InputActions;
  private touchOverlay: TouchControlsOverlay | null = null;
  public hasInteracted = false;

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
    });

    // Розблокування звуку на iOS Safari / Android Chrome при першому дотику
    window.addEventListener('pointerdown', markInteracted, { passive: true });
    window.addEventListener('touchstart', markInteracted, { passive: true });
    window.addEventListener('touchend', markInteracted, { passive: true });
  }

  attachTouchOverlay(overlay: TouchControlsOverlay): void {
    this.touchOverlay = overlay;
  }

  poll(carSpeedKmh = 0): ControlState {
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;

    let handbrake = this.keys.has('Space');
    let nitro = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    // Сенсорне двопальцеве керування з Авто-газом
    if (this.touchOverlay && this.touchOverlay.autoDriveStarted) {
      const t = this.touchOverlay.poll(carSpeedKmh);
      // Якщо клавіатура не натиснута, беремо чистий стан тач-керування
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
        throttle = t.throttle;
        brake = t.brake;
        steer = t.steer;
        handbrake = t.handbrake;
        nitro = t.nitro;
      }
    }

    // Підтримка геймпада
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      const lx = Math.abs(pad.axes[0] ?? 0) > 0.14 ? (pad.axes[0] ?? 0) : 0;
      if (lx !== 0) steer = lx;

      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.05) {
        throttle = Math.max(throttle, rt);
        this.hasInteracted = true;
      }
      if (lt > 0.05) brake = Math.max(brake, lt);
      if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) handbrake = true;
      if (pad.buttons[1]?.pressed || pad.buttons[4]?.pressed) nitro = true;

      const yPressed = Boolean(pad.buttons[3]?.pressed);
      if (yPressed && !this.prevGamepadButtons[3]) {
        this.actions.onToggleCamera?.();
      }
      this.prevGamepadButtons[3] = yPressed;
    }

    return { throttle, brake, steer, handbrake, nitro };
  }
}
