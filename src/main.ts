import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

import { ProceduralSoundEngine } from './audio/soundEngine';
import { InputManager } from './core/input';
import { PropsPhysicsSystem } from './physics/propsPhysics';
import { VehiclePhysics } from './physics/vehiclePhysics';
import { ART_STYLE_PRESETS, ArtStyleId } from './rendering/artStyles';
import { buildProceduralNightEnvMap } from './rendering/asphaltShader';
import { TactileCameraRig } from './rendering/cameraRig';
import { HeroCarRenderer } from './rendering/carMesh';
import { CityDistrictRenderer } from './rendering/cityRenderer';
import { createStyleGradePass } from './rendering/pixelPostProcess';
import { StyleLabStage } from './rendering/styleLabStage';
import { GameHud } from './ui/hud';
import { ScreenRotationMode, TouchControlsOverlay } from './ui/touchControls';
import { createDefaultTuning, NEON_PRESETS, TuningConfig } from './vehicles/carCatalog';
import { VfxSystem } from './vfx/vfxSystem';
import { createTestDistrictLayout, SPAWN_POSE } from './world/cityLayout';
import { TIRE_COMPOUNDS, WEATHER_PRESETS } from './world/weatherPresets';

const appEl = document.querySelector<HTMLElement>('#app')!;
const isMobileGPU =
  window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;

let rotationMode: ScreenRotationMode = 'auto';
let activeTuning: TuningConfig = createDefaultTuning(1);
let activeArtStyle: ArtStyleId = 'painterly_gouache';

const urlParams = new URLSearchParams(window.location.search);
const openLineupFromUrl = urlParams.get('lineup') === '1';

function getEffectiveViewport(): { w: number; h: number } {
  const vv = window.visualViewport;
  const rawW = vv ? Math.round(vv.width) : window.innerWidth;
  const rawH = vv ? Math.round(vv.height) : window.innerHeight;
  if (rotationMode === 'cw' || rotationMode === 'ccw') {
    return { w: rawH, h: rawW };
  }
  return { w: rawW, h: rawH };
}

// 1. Рендерер Three.js із м'якими тінями PCFSoftShadowMap та 4x MSAA
const targetDpr = isMobileGPU ? Math.min(window.devicePixelRatio, 1.35) : Math.min(window.devicePixelRatio, 1.5);
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(targetDpr);
const initVp = getEffectiveViewport();
renderer.setSize(initVp.w, initVp.h);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = ART_STYLE_PRESETS[activeArtStyle].exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
void buildProceduralNightEnvMap;

let weatherIdx = 0;
let tireIdx = 0;

const currentWeather = () => WEATHER_PRESETS[weatherIdx];
const currentTires = () => TIRE_COMPOUNDS[tireIdx];

scene.background = new THREE.Color(ART_STYLE_PRESETS[activeArtStyle].skyHex);
const fog = new THREE.FogExp2(
  ART_STYLE_PRESETS[activeArtStyle].fogHex,
  ART_STYLE_PRESETS[activeArtStyle].fogDensity
);
scene.fog = fog;

const hemiLight = new THREE.HemisphereLight(
  ART_STYLE_PRESETS[activeArtStyle].hemiSkyHex,
  ART_STYLE_PRESETS[activeArtStyle].hemiGroundHex,
  ART_STYLE_PRESETS[activeArtStyle].hemiIntensity
);
scene.add(hemiLight);

const moonLight = new THREE.DirectionalLight(
  ART_STYLE_PRESETS[activeArtStyle].keyLightHex,
  ART_STYLE_PRESETS[activeArtStyle].keyLightIntensity
);
moonLight.position.set(-28, 42, 24);
moonLight.castShadow = true;
moonLight.shadow.mapSize.set(isMobileGPU ? 1024 : 2048, isMobileGPU ? 1024 : 2048);
moonLight.shadow.bias = -0.0004;
moonLight.shadow.normalBias = 0.025;
moonLight.shadow.camera.near = 6;
moonLight.shadow.camera.far = 160;
scene.add(moonLight);
scene.add(moonLight.target);

// 2. Живий багатобіомний світ у Стилі №1 + 5 авторських машин!
const cityLayout = createTestDistrictLayout();
const carPhysics = new VehiclePhysics(activeTuning);
const propsPhysics = new PropsPhysicsSystem(cityLayout);
const cityRenderer = new CityDistrictRenderer(cityLayout, propsPhysics, currentWeather());
scene.add(cityRenderer.group);

const carRenderer = new HeroCarRenderer(activeTuning, activeArtStyle);
scene.add(carRenderer.root);

const vfx = new VfxSystem();
scene.add(vfx.group);

const styleLabStage = new StyleLabStage(activeArtStyle);
scene.add(styleLabStage.group);

const cameraRig = new TactileCameraRig(initVp.w / initVp.h);
const sound = new ProceduralSoundEngine();

// 3. Пост-обробка (4x MSAA + м'який делікатний Bloom + гуашевий Kuwahara шейдер!)
const msaaTarget = new THREE.WebGLRenderTarget(
  Math.max(1, Math.floor(initVp.w * targetDpr)),
  Math.max(1, Math.floor(initVp.h * targetDpr)),
  {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    samples: isMobileGPU ? 0 : 2,
  }
);

const composer = new EffectComposer(renderer, msaaTarget);
const renderPass = new RenderPass(scene, cameraRig.camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.max(180, Math.floor(initVp.w * 0.5)), Math.max(120, Math.floor(initVp.h * 0.5))),
  ART_STYLE_PRESETS[activeArtStyle].bloomStrength,
  ART_STYLE_PRESETS[activeArtStyle].bloomRadius,
  ART_STYLE_PRESETS[activeArtStyle].bloomThreshold
);
composer.addPass(bloomPass);

const styleGrade = createStyleGradePass(activeArtStyle);
styleGrade.setResolution(initVp.w * targetDpr, initVp.h * targetDpr);
composer.addPass(styleGrade.pass);
composer.addPass(new OutputPass());

const syncHudState = () => {
  hud.syncSettings(weatherIdx, currentWeather(), currentTires(), cameraRig.mode, sound.muted, rotationMode);
};

const applyLightingAndPostForState = () => {
  const preset = ART_STYLE_PRESETS[activeArtStyle];
  const w = currentWeather();
  renderer.toneMappingExposure = preset.exposure;
  bloomPass.strength = preset.bloomStrength;
  bloomPass.radius = preset.bloomRadius;
  bloomPass.threshold = preset.bloomThreshold;
  styleGrade.setStyle(activeArtStyle);

  scene.background = new THREE.Color(w.isIceMode ? 0x5c6e87 : preset.skyHex);
  fog.color.setHex(w.isIceMode ? 0x677994 : preset.fogHex);
  fog.density = preset.fogDensity;
  hemiLight.color.setHex(preset.hemiSkyHex);
  hemiLight.groundColor.setHex(preset.hemiGroundHex);
  hemiLight.intensity = preset.hemiIntensity;
  moonLight.color.setHex(preset.keyLightHex);
  moonLight.intensity = preset.keyLightIntensity;

  const sd = hud.isStyleLabOpen ? 38 : 54;
  moonLight.shadow.camera.left = -sd;
  moonLight.shadow.camera.right = sd;
  moonLight.shadow.camera.top = sd;
  moonLight.shadow.camera.bottom = -sd;
  moonLight.shadow.camera.updateProjectionMatrix();

  if (hud.isStyleLabOpen) {
    moonLight.position.set(-24, 38, 24);
    moonLight.target.position.set(0.6, 0, 1.0);
    moonLight.target.updateMatrixWorld();
  }
  cityRenderer.applyWeather(w);
};

const syncStageVisibility = () => {
  const lab = hud.isStyleLabOpen;
  appEl.classList.toggle('style-lab-active', lab);
  // Живий світ залишається видимим завжди: Вітрина 5 авто стоїть просто на справжньому S-вигині!
  cityRenderer.group.visible = true;
  cityRenderer.meetCarsGroup.visible = !lab;
  styleLabStage.group.visible = lab;
  carRenderer.root.visible = !lab;
  vfx.group.visible = !lab;
  cameraRig.styleLabMode = lab;
  cameraRig.resize(getEffectiveViewport().w / getEffectiveViewport().h);
  applyLightingAndPostForState();
};

const selectArtStyle = (styleId: ArtStyleId) => {
  activeArtStyle = styleId;
  styleLabStage.rebuild(styleId);
  carRenderer.rebuildCar(activeTuning, styleId);
  applyLightingAndPostForState();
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
  const dpr = renderer.getPixelRatio();
  styleGrade.setResolution(w * dpr, h * dpr);
  bloomPass.resolution.set(Math.max(180, Math.floor(w * 0.5)), Math.max(120, Math.floor(h * 0.5)));
  syncHudState();
};

const selectWeatherSlot = (idx: number) => {
  weatherIdx = ((idx % WEATHER_PRESETS.length) + WEATHER_PRESETS.length) % WEATHER_PRESETS.length;
  applyLightingAndPostForState();
  syncHudState();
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
  carPhysics.reset(SPAWN_POSE.x, SPAWN_POSE.z, SPAWN_POSE.yaw);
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

const hud = new GameHud(appEl, activeTuning, activeArtStyle, cityLayout, {
  onSelectWeather: selectWeatherSlot,
  onCycleTires: cycleTires,
  onToggleDiffLock: () => carPhysics.toggleDiffLock(),
  onToggleLowGear: () => carPhysics.toggleLowGear(),
  onToggleCamera: toggleCamera,
  onToggleMute: toggleMute,
  onResetCar: resetCar,
  onCycleRotation: cycleScreenRotation,
  onToggleFullscreen: toggleFullscreen,
  onTuningChange: (nextTuning) => {
    activeTuning = nextTuning;
    carPhysics.applyTuning(activeTuning);
    carRenderer.rebuildCar(activeTuning, activeArtStyle);
  },
  onGarageOpenChange: (open) => {
    cameraRig.showcaseMode = open;
    if (open) {
      carPhysics.vx = 0;
      carPhysics.vz = 0;
      carPhysics.yawRate = 0;
      touchOverlay.resetToStandby();
    }
  },
  onSelectArtStyle: selectArtStyle,
  onStyleLabOpenChange: (open) => {
    if (open) {
      cameraRig.resetStyleLabOrbit();
      touchOverlay.resetToStandby();
    }
    syncStageVisibility();
  },
  onSelectStyleLabView: (view) => {
    cameraRig.styleLabView = view;
    cameraRig.resetStyleLabOrbit();
  },
  onFlipLineupCars: () => styleLabStage.toggleCarFrontRearPose(),
});

const input = new InputManager({
  onSelectWeather: selectWeatherSlot,
  onCycleTires: cycleTires,
  onToggleDiffLock: () => carPhysics.toggleDiffLock(),
  onToggleLowGear: () => carPhysics.toggleLowGear(),
  onToggleCamera: toggleCamera,
  onToggleGarage: () => hud.toggleGarage(),
  onToggleStyleLab: () => hud.toggleStyleLab(),
  onToggleMute: toggleMute,
  onResetCar: resetCar,
  onFirstInteract: () => sound.ensureStarted(),
});

const touchOverlay = new TouchControlsOverlay(appEl, () => sound.ensureStarted());
input.attachTouchOverlay(touchOverlay);

if (openLineupFromUrl) {
  hud.toggleStyleLab(true);
}

// Обертання та зум мишею / пальцем у режимі Вітрини 5 Авто [V]
let draggingLab = false;
let lastPtrX = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!hud.isStyleLabOpen) return;
  draggingLab = true;
  lastPtrX = e.clientX;
});
window.addEventListener('pointermove', (e) => {
  if (!draggingLab || !hud.isStyleLabOpen) return;
  const dx = e.clientX - lastPtrX;
  lastPtrX = e.clientX;
  cameraRig.addStyleLabOrbit(-dx * 0.0045);
});
window.addEventListener('pointerup', () => {
  draggingLab = false;
});
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    if (!hud.isStyleLabOpen) return;
    e.preventDefault();
    cameraRig.addStyleLabZoom(-e.deltaY * 0.0012);
  },
  { passive: false }
);

syncStageVisibility();
syncViewportLayout();

const handleScreenChange = () => {
  syncViewportLayout();
  setTimeout(syncViewportLayout, 90);
  setTimeout(syncViewportLayout, 280);
};

window.addEventListener('resize', handleScreenChange);
window.addEventListener('orientationchange', handleScreenChange);
window.visualViewport?.addEventListener('resize', handleScreenChange);

// 4. Fixed-Timestep цикл (120 Hz)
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
  styleGrade.setTime(elapsedTotal);

  if (hud.isStyleLabOpen) {
    elapsedTotal += rawDt;
    styleLabStage.animate(elapsedTotal);
    cameraRig.update(rawDt, carPhysics);
    cityRenderer.updateTimeAndCar(elapsedTotal, -1.8, 2.2, 0, 0, 0, cameraRig.camera);
    const vp = getEffectiveViewport();
    hud.updateLineupLabels(cameraRig.camera, styleLabStage.slots, vp.w, vp.h);
    composer.render();
    return;
  }

  if (hitStopCooldown > 0) {
    hitStopCooldown = Math.max(0, hitStopCooldown - rawDt);
  }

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
      carPhysics.step(FIXED_DT, ctrl, cityLayout, currentWeather(), currentTires(), cityRenderer.terrain);
      propsPhysics.step(FIXED_DT, carPhysics);
      frameConeHits += propsPhysics.recentHits;

      if (carPhysics.justLanded) {
        cameraRig.addShake(0.28);
        frameConeHits += 1;
      }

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

  moonLight.position.set(carPhysics.x - 24, 40, carPhysics.z + 24);
  moonLight.target.position.set(carPhysics.x, 0, carPhysics.z);
  moonLight.target.updateMatrixWorld();

  const activeNeon = NEON_PRESETS[activeTuning.neonIndex];
  cityRenderer.syncProps(propsPhysics);
  cityRenderer.updateTimeAndCar(
    elapsedTotal,
    carPhysics.x,
    carPhysics.z,
    carPhysics.yaw,
    activeNeon.hex,
    activeNeon.intensity,
    cameraRig.camera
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

// Стартуємо з миттєвим розрахунком висоти лісової колії під колесами на 1-му кадрі!
carPhysics.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false }, cityLayout, currentWeather(), currentTires(), cityRenderer.terrain);
requestAnimationFrame(frame);

// Режим фотозйомки [F9] та dev-автоверифікації (?autosnap=1)
let photoCounter = 1;
const captureCompositeDataUrl = (): string => {
  composer.render();
  const glCanvas = renderer.domElement;
  const out = document.createElement('canvas');
  out.width = glCanvas.width;
  out.height = glCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(glCanvas, 0, 0);

  const scale = glCanvas.width / Math.max(1, glCanvas.clientWidth);
  const mapC = document.querySelector<HTMLCanvasElement>('#hf-minimap');
  if (mapC && !hud.isStyleLabOpen) {
    const r = mapC.getBoundingClientRect();
    ctx.drawImage(mapC, r.left * scale, r.top * scale, r.width * scale, r.height * scale);
  }
  const tachC = document.querySelector<HTMLCanvasElement>('#hf-tach-canvas');
  if (tachC && !hud.isStyleLabOpen) {
    const r = tachC.getBoundingClientRect();
    ctx.drawImage(tachC, r.left * scale, r.top * scale, r.width * scale, r.height * scale);
  }
  return out.toDataURL('image/png');
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'F9') {
    e.preventDefault();
    const a = document.createElement('a');
    a.download = `heat_five_snap_${photoCounter++}.png`;
    a.href = captureCompositeDataUrl();
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
});
