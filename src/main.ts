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
import { VfxSystem } from './vfx/vfxSystem';
import { createTestDistrictLayout } from './world/cityLayout';
import { TIRE_COMPOUNDS, WEATHER_PRESETS } from './world/weatherPresets';

const appEl = document.querySelector<HTMLElement>('#app')!;
const isMobileGPU = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;

let rotationMode: ScreenRotationMode = 'auto';

function getEffectiveViewport(): { w: number; h: number } {
  const rawW = window.innerWidth;
  const rawH = window.innerHeight;
  if (rotationMode === 'cw' || rotationMode === 'ccw') {
    return { w: rawH, h: rawW };
  }
  return { w: rawW, h: rawH };
}

// 1. Рендерер Three.js
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobileGPU ? 1.75 : 2));
const initVp = getEffectiveViewport();
renderer.setSize(initVp.w, initVp.h);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.environment = buildProceduralNightEnvMap(renderer);

let weatherIdx = 0;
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
moonLight.castShadow = true;
const shadowRes = isMobileGPU ? 512 : 1024;
moonLight.shadow.mapSize.set(shadowRes, shadowRes);
moonLight.shadow.camera.near = 10;
moonLight.shadow.camera.far = 160;
const d = 55;
moonLight.shadow.camera.left = -d;
moonLight.shadow.camera.right = d;
moonLight.shadow.camera.top = d;
moonLight.shadow.camera.bottom = -d;
scene.add(moonLight);

// 2. Світ, фізика та ефекти
const cityLayout = createTestDistrictLayout();
const carPhysics = new VehiclePhysics();
const propsPhysics = new PropsPhysicsSystem(cityLayout);
const cityRenderer = new CityDistrictRenderer(cityLayout, propsPhysics, currentWeather());
scene.add(cityRenderer.group);

const carRenderer = new HeroCarRenderer();
scene.add(carRenderer.root);

const vfx = new VfxSystem();
scene.add(vfx.group);

const cameraRig = new TactileCameraRig(initVp.w / initVp.h);
const sound = new ProceduralSoundEngine();

// 3. Пост-процесинг
const composer = new EffectComposer(renderer);
const pixelPass = new VoxelPixelPass(2.5, scene, cameraRig.camera);
pixelPass.setSize(initVp.w * renderer.getPixelRatio(), initVp.h * renderer.getPixelRatio());
composer.addPass(pixelPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(
    Math.floor(initVp.w * (isMobileGPU ? 0.5 : 1)),
    Math.floor(initVp.h * (isMobileGPU ? 0.5 : 1))
  ),
  0.42,
  0.44,
  0.78
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// 4. Керування, обертання екрана (нативне + примусове ↻ для iOS Portrait Lock / Telegram!) та HUD
const syncHudState = () => {
  hud.syncSettings(weatherIdx, currentWeather(), currentTires(), cameraRig.mode, sound.muted, rotationMode);
};

const syncViewportLayout = () => {
  // Якщо телефон фізично повернувся у нативний ландшафт при ввімкненому примусовому режимі — плавно переходимо на нативний!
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
};

const cycleScreenRotation = () => {
  // Якщо ми вже в нативному горизонтальному режимі ОС — не крутимо вдруге, а пробуємо системний Orientation API
  if (window.innerWidth > window.innerHeight && rotationMode === 'auto') {
    const scrOrient = screen.orientation as ScreenOrientation & { unlock?: () => void };
    scrOrient?.unlock?.();
    return;
  }

  if (rotationMode === 'auto') {
    rotationMode = 'cw';
  } else if (rotationMode === 'cw') {
    rotationMode = 'ccw';
  } else {
    rotationMode = 'auto';
  }
  syncViewportLayout();
};

const hud = new GameHud(appEl, {
  onSelectWeather: selectWeather,
  onCycleTires: cycleTires,
  onToggleCamera: toggleCamera,
  onToggleMute: toggleMute,
  onResetCar: resetCar,
  onCycleRotation: cycleScreenRotation,
});

const input = new InputManager({
  onSelectWeather: selectWeather,
  onCycleTires: cycleTires,
  onToggleCamera: toggleCamera,
  onToggleMute: toggleMute,
  onResetCar: resetCar,
  onFirstInteract: () => sound.ensureStarted(),
});

const touchOverlay = new TouchControlsOverlay(appEl, () => sound.ensureStarted());
input.attachTouchOverlay(touchOverlay);

applyEnvironmentSettings();
syncViewportLayout();

// Надійна обробка нативного повороту екрана на iOS Safari та Android Chrome (включно з після-анімаційним оновленням!)
const handleScreenChange = () => {
  syncViewportLayout();
  setTimeout(syncViewportLayout, 90);
  setTimeout(syncViewportLayout, 280);
  setTimeout(syncViewportLayout, 520);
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

function frame(now: number): void {
  requestAnimationFrame(frame);

  const rawDt = Math.min(0.05, (now - prevTime) / 1000);
  prevTime = now;

  const ctrl = input.poll();

  if (hitStopRemaining > 0) {
    hitStopRemaining -= rawDt;
    cameraRig.update(rawDt, carPhysics);
    composer.render();
    return;
  }

  accumulator += rawDt;
  let frameConeHits = 0;

  while (accumulator >= FIXED_DT) {
    carPhysics.step(FIXED_DT, ctrl, cityLayout, currentWeather(), currentTires());
    propsPhysics.step(FIXED_DT, carPhysics);
    frameConeHits += propsPhysics.recentHits;

    if (carPhysics.collisionEvents.length > 0) {
      vfx.emitCollisionSparks(carPhysics.collisionEvents);
      for (const ev of carPhysics.collisionEvents) {
        if (!ev.isScrape && ev.impactSpeed > 10.5) {
          hitStopRemaining = 0.04;
          cameraRig.addShake(Math.min(0.85, ev.impactSpeed * 0.045));
          navigator.vibrate?.(24);
        } else if (ev.impactSpeed > 3.5) {
          cameraRig.addShake(0.18);
          navigator.vibrate?.(10);
        }
      }
    }

    accumulator -= FIXED_DT;
    elapsedTotal += FIXED_DT;
  }

  moonLight.position.set(carPhysics.x + 28, 68, carPhysics.z + 26);
  moonLight.target.position.set(carPhysics.x, 0, carPhysics.z);
  moonLight.target.updateMatrixWorld();

  cityRenderer.syncProps(propsPhysics);
  cityRenderer.updateTimeAndCar(elapsedTotal, carPhysics.x, carPhysics.z, carPhysics.yaw);
  carRenderer.sync(carPhysics, ctrl, currentWeather().headlightIntensity, rawDt);
  vfx.update(rawDt, carPhysics, currentWeather());
  cameraRig.update(rawDt, carPhysics);
  sound.update(carPhysics, ctrl, frameConeHits);
  hud.update(carPhysics, currentWeather());

  composer.render();
}

requestAnimationFrame(frame);
