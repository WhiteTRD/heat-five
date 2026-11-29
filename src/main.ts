import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

import { ProceduralSoundEngine } from './audio/soundEngine';
import { InputManager } from './core/input';
import { PropsPhysicsSystem } from './physics/propsPhysics';
import { VehiclePhysics } from './physics/vehiclePhysics';
import { buildProceduralNightEnvMap } from './rendering/asphaltShader';
import { TactileCameraRig } from './rendering/cameraRig';
import { HeroCarRenderer } from './rendering/carMesh';
import { CityDistrictRenderer } from './rendering/cityRenderer';
import { VoxelPixelPass } from './rendering/pixelPostProcess';
import { GameHud } from './ui/hud';
import { ScreenRotationMode, TouchControlsOverlay } from './ui/touchControls';
import { createDefaultTuning, NEON_PRESETS, TuningConfig } from './vehicles/carCatalog';
import { VfxSystem } from './vfx/vfxSystem';
import { createTestDistrictLayout } from './world/cityLayout';
import { TIRE_COMPOUNDS, WEATHER_PRESETS } from './world/weatherPresets';

const appEl = document.querySelector<HTMLElement>('#app')!;
const isMobileGPU =
  window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;

let rotationMode: ScreenRotationMode = 'auto';
let activeTuning: TuningConfig = createDefaultTuning(1); // стартуємо на харизматичній Tokyo Silvia S15!

function getEffectiveViewport(): { w: number; h: number } {
  const vv = window.visualViewport;
  const rawW = vv ? Math.round(vv.width) : window.innerWidth;
  const rawH = vv ? Math.round(vv.height) : window.innerHeight;
  if (rotationMode === 'cw' || rotationMode === 'ccw') {
    return { w: rawH, h: rawW };
  }
  return { w: rawW, h: rawH };
}

// 1. Рендерер Three.js
const targetDpr = isMobileGPU ? Math.min(window.devicePixelRatio, 1.35) : Math.min(window.devicePixelRatio, 1.85);
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(targetDpr);
const initVp = getEffectiveViewport();
renderer.setSize(initVp.w, initVp.h);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.shadowMap.enabled = !isMobileGPU;
renderer.shadowMap.type = THREE.BasicShadowMap;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.environment = buildProceduralNightEnvMap(renderer);

let weatherIdx = 0; // «Синя Година · Токіо»
let tireIdx = 0;

const currentWeather = () => WEATHER_PRESETS[weatherIdx];
const currentTires = () => TIRE_COMPOUNDS[tireIdx];

scene.background = new THREE.Color(currentWeather().skyColor);
const fog = new THREE.FogExp2(currentWeather().fogColor, currentWeather().fogDensity);
scene.fog = fog;

const hemiLight = new THREE.HemisphereLight(currentWeather().ambientColor, 0x121828, currentWeather().ambientIntensity);
scene.add(hemiLight);

const moonLight = new THREE.DirectionalLight(currentWeather().moonColor, currentWeather().moonIntensity);
moonLight.position.set(28, 68, 26);
if (!isMobileGPU) {
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(1024, 1024);
  moonLight.shadow.camera.near = 10;
  moonLight.shadow.camera.far = 160;
  const d = 55;
  moonLight.shadow.camera.left = -d;
  moonLight.shadow.camera.right = d;
  moonLight.shadow.camera.top = d;
  moonLight.shadow.camera.bottom = -d;
}
scene.add(moonLight);

// 2. Світ, 5 скульптурних мікро-воксельних авто, фізика та ефекти
const cityLayout = createTestDistrictLayout();
const carPhysics = new VehiclePhysics(activeTuning);
const propsPhysics = new PropsPhysicsSystem(cityLayout);
const cityRenderer = new CityDistrictRenderer(cityLayout, propsPhysics, currentWeather());
scene.add(cityRenderer.group);

const carRenderer = new HeroCarRenderer(activeTuning);
scene.add(carRenderer.root);

const vfx = new VfxSystem();
scene.add(vfx.group);

const cameraRig = new TactileCameraRig(initVp.w / initVp.h);
const sound = new ProceduralSoundEngine();

// 3. Художня пікселізація в стилі Dead Cells (~2.1px cel-stepping + індиго-контур + rim-бліки) + HDR Bloom
const composer = new EffectComposer(renderer);
const pixelPass = new VoxelPixelPass(isMobileGPU ? 1.95 : 2.15, scene, cameraRig.camera);
pixelPass.setSize(initVp.w * renderer.getPixelRatio(), initVp.h * renderer.getPixelRatio());
composer.addPass(pixelPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.max(140, Math.floor(initVp.w * 0.4)), Math.max(90, Math.floor(initVp.h * 0.4))),
  0.42,
  0.42,
  0.78
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// 4. Керування, Гараж/Тюнінг та HUD
const syncHudState = () => {
  hud.syncSettings(weatherIdx, currentWeather(), currentTires(), cameraRig.mode, sound.muted, rotationMode);
};

const syncViewportLayout = () => {
  if (rotationMode !== 'auto' && window.innerWidth > window.innerHeight * 1.15) {
    rotationMode = 'auto';
  }

  appEl.classList.toggle('force-landscape-cw', rotationMode === 'cw');
  appEl.classList.toggle('force-landscape-ccw', rotationMode === 'ccw');
  touchOverlay.rotationMode = rotationMode;

  const { w, h } = getEffectiveViewport();
  const isMobileLandscape = w > h && h < 580;
  appEl.classList.toggle('is-mobile-landscape', isMobileLandscape);

  cameraRig.resize(w / h);
  renderer.setSize(w, h);
  composer.setSize(w, h);
  pixelPass.setSize(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  bloomPass.resolution.set(Math.max(140, Math.floor(w * 0.4)), Math.max(90, Math.floor(h * 0.4)));
  syncHudState();
};

const applyEnvironmentSettings = () => {
  const w = currentWeather();
  scene.background = new THREE.Color(w.skyColor);
  fog.color.setHex(w.fogColor);
  fog.density = w.fogDensity;
  hemiLight.color.setHex(w.ambientColor);
  hemiLight.intensity = w.ambientIntensity;
  moonLight.color.setHex(w.moonColor);
  moonLight.intensity = w.moonIntensity;
  cityRenderer.applyWeather(w);
  syncHudState();
};

const selectWeather = (idx: number) => {
  weatherIdx = ((idx % WEATHER_PRESETS.length) + WEATHER_PRESETS.length) % WEATHER_PRESETS.length;
  applyEnvironmentSettings();
};

const cycleTires = () => {
  tireIdx = (tireIdx + 1) % TIRE_COMPOUNDS.length;
  syncHudState();
};

const toggleCamera = () => {
  cameraRig.toggleMode();
  syncHudState();
};

const toggleMute = () => {
  sound.toggleMute();
  syncHudState();
};

const resetCar = () => {
  carPhysics.reset(0.6, -2.5, 0);
  propsPhysics.resetAll();
  cityRenderer.syncProps(propsPhysics);
  vfx.clearSkidOrigin();
  touchOverlay.resetToStandby();
};

const cycleScreenRotation = () => {
  if (window.innerWidth > window.innerHeight && rotationMode === 'auto') {
    const scrOrient = screen.orientation as ScreenOrientation & { unlock?: () => void };
    scrOrient?.unlock?.();
    return;
  }
  rotationMode = rotationMode === 'auto' ? 'cw' : rotationMode === 'cw' ? 'ccw' : 'auto';
  syncViewportLayout();
};

const toggleFullscreen = async () => {
  const docEl = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  const docAny = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };

  if (document.fullscreenElement || docAny.webkitFullscreenElement) {
    if (document.exitFullscreen) await document.exitFullscreen();
    else if (docAny.webkitExitFullscreen) await docAny.webkitExitFullscreen();
    return;
  }

  if (docEl.requestFullscreen) {
    try {
      await docEl.requestFullscreen();
      return;
    } catch {
      // iOS fallback
    }
  } else if (docEl.webkitRequestFullscreen) {
    try {
      await docEl.webkitRequestFullscreen();
      return;
    } catch {
      // iOS fallback
    }
  }

  hud.showIosFullscreenTip();
};

const hud = new GameHud(appEl, activeTuning, {
  onSelectWeather: selectWeather,
  onCycleTires: cycleTires,
  onToggleCamera: toggleCamera,
  onToggleMute: toggleMute,
  onResetCar: resetCar,
  onCycleRotation: cycleScreenRotation,
  onToggleFullscreen: toggleFullscreen,
  onTuningChange: (nextTuning) => {
    activeTuning = nextTuning;
    carPhysics.applyTuning(activeTuning);
    carRenderer.rebuildCar(activeTuning);
  },
  onGarageOpenChange: (open) => {
    cameraRig.showcaseMode = open;
    if (open) {
      // При відкритті Гаража плавно зупиняємо авто, щоб роздивитися тюнінг зблизька
      carPhysics.vx = 0;
      carPhysics.vz = 0;
      carPhysics.yawRate = 0;
      touchOverlay.resetToStandby();
    }
  },
});

const input = new InputManager({
  onSelectWeather: selectWeather,
  onCycleTires: cycleTires,
  onToggleCamera: toggleCamera,
  onToggleGarage: () => hud.toggleGarage(),
  onToggleMute: toggleMute,
  onResetCar: resetCar,
  onFirstInteract: () => sound.ensureStarted(),
});

const touchOverlay = new TouchControlsOverlay(appEl, () => sound.ensureStarted());
input.attachTouchOverlay(touchOverlay);

applyEnvironmentSettings();
syncViewportLayout();

const handleScreenChange = () => {
  syncViewportLayout();
  setTimeout(syncViewportLayout, 90);
  setTimeout(syncViewportLayout, 280);
};

window.addEventListener('resize', handleScreenChange);
window.addEventListener('orientationchange', handleScreenChange);
window.visualViewport?.addEventListener('resize', handleScreenChange);

// 5. Fixed-Timestep цикл (120 Hz)
const FIXED_DT = 1 / 120;
let accumulator = 0;
let prevTime = performance.now();
let elapsedTotal = 0;
let hitStopRemaining = 0;
let hitStopCooldown = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);

  const rawDt = Math.min(0.034, Math.max(0, (now - prevTime) / 1000));
  prevTime = now;

  if (hitStopCooldown > 0) {
    hitStopCooldown = Math.max(0, hitStopCooldown - rawDt);
  }

  // Під час відкритого Гаража блокуємо рух, щоб спокійно налаштовувати кузов і обвіс
  const ctrl = hud.isGarageOpen
    ? { throttle: 0, brake: 1, steer: 0, handbrake: false, nitro: false }
    : input.poll(carPhysics.speedKmh);
  touchOverlay.updateHudState(carPhysics, rawDt);

  if (hitStopRemaining > 0) {
    hitStopRemaining -= rawDt;
    cameraRig.update(rawDt, carPhysics);
    composer.render();
    return;
  }

  accumulator += rawDt;
  let frameConeHits = 0;
  let steps = 0;

  while (accumulator >= FIXED_DT && steps < 4) {
    if (!hud.isGarageOpen) {
      carPhysics.step(FIXED_DT, ctrl, cityLayout, currentWeather(), currentTires());
      propsPhysics.step(FIXED_DT, carPhysics);
      frameConeHits += propsPhysics.recentHits;

      if (carPhysics.collisionEvents.length > 0) {
        vfx.emitCollisionSparks(carPhysics.collisionEvents);
        for (const ev of carPhysics.collisionEvents) {
          if (!ev.isScrape && ev.impactSpeed > 8.5 && hitStopCooldown <= 0) {
            hitStopRemaining = 0.032;
            hitStopCooldown = 0.55;
            cameraRig.addShake(Math.min(0.75, ev.impactSpeed * 0.05));
            navigator.vibrate?.(20);
          } else if (ev.impactSpeed > 3.0) {
            cameraRig.addShake(0.15);
          }
        }
      }
    }

    accumulator -= FIXED_DT;
    elapsedTotal += FIXED_DT;
    steps++;
  }
  if (steps === 4) {
    accumulator = 0;
  }

  if (!isMobileGPU) {
    moonLight.position.set(carPhysics.x + 28, 68, carPhysics.z + 26);
    moonLight.target.position.set(carPhysics.x, 0, carPhysics.z);
    moonLight.target.updateMatrixWorld();
  }

  const activeNeon = NEON_PRESETS[activeTuning.neonIndex];
  cityRenderer.syncProps(propsPhysics);
  cityRenderer.updateTimeAndCar(
    elapsedTotal,
    carPhysics.x,
    carPhysics.z,
    carPhysics.yaw,
    activeNeon.hex,
    activeNeon.intensity
  );
  carRenderer.sync(carPhysics, ctrl, currentWeather().headlightIntensity, rawDt);
  vfx.update(
    rawDt,
    carPhysics,
    currentWeather(),
    carRenderer.tailWorldL,
    carRenderer.tailWorldR,
    activeNeon.intensity > 0 ? activeNeon.hex : 0
  );
  cameraRig.update(rawDt, carPhysics);
  sound.update(carPhysics, ctrl, frameConeHits);
  hud.update(carPhysics, currentWeather());

  composer.render();
}

requestAnimationFrame(frame);
