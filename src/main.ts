import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

import { ProceduralSoundEngine } from './audio/soundEngine';
import { InputManager } from './core/input';
import { PropsPhysicsSystem } from './physics/propsPhysics';
import { VehiclePhysics } from './physics/vehiclePhysics';
import { ART_STYLE_PRESETS, ArtStyleId } from './rendering/artStyles';
import { TactileCameraRig } from './rendering/cameraRig';
import { HeroCarRenderer } from './rendering/carMesh';
import { CityDistrictRenderer } from './rendering/cityRenderer';
import { buildDioramaWinterEnvMap, loadDioramaBundle } from './rendering/dioramaLoader';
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
let activeTuning: TuningConfig = createDefaultTuning(4);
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

// 1. Рендерер Three.js із м'якими денними тінями діорами PCFSoftShadowMap 4096x4096 (~1.1 см точність!)
const targetDpr = isMobileGPU ? Math.min(window.devicePixelRatio, 1.35) : Math.min(window.devicePixelRatio, 1.75);
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(targetDpr);
const initVp = getEffectiveViewport();
renderer.setSize(initVp.w, initVp.h);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = ART_STYLE_PRESETS[activeArtStyle].exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.environment = buildDioramaWinterEnvMap(renderer);

let weatherIdx = 0;
let tireIdx = 0;

const currentWeather = () => WEATHER_PRESETS[weatherIdx];
const currentTires = () => TIRE_COMPOUNDS[tireIdx];

const activeSkyColor = new THREE.Color(ART_STYLE_PRESETS[activeArtStyle].skyHex);
const normalPassBgColor = new THREE.Color(0x8080ff);
scene.background = activeSkyColor;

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

// Головне зимове сонце зі сходу-півночі (+14, +32, -26): кидає чіткі діагональні тіні вліво-вниз 1:1 як на референсі!
const sunLight = new THREE.DirectionalLight(
  ART_STYLE_PRESETS[activeArtStyle].keyLightHex,
  ART_STYLE_PRESETS[activeArtStyle].keyLightIntensity
);
sunLight.position.set(14, 32, -26);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(isMobileGPU ? 2048 : 4096, isMobileGPU ? 2048 : 4096);
sunLight.shadow.camera.left = -24;
sunLight.shadow.camera.right = 24;
sunLight.shadow.camera.top = 24;
sunLight.shadow.camera.bottom = -24;
sunLight.shadow.camera.near = 4;
sunLight.shadow.camera.far = 84;
sunLight.shadow.bias = -0.00025;
sunLight.shadow.normalBias = 0.018;
sunLight.shadow.radius = 1.35;
scene.add(sunLight);
scene.add(sunLight.target);

// 2. Зимовий міський квартал-діорама + тактильна фізика авто та збиваних гідрантів/стовпчиків!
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
cameraRig.camera.layers.enable(1); // Шар 1 = контактні тіні й частинки (приховуються під час проходу нормалей контуру!)
const sound = new ProceduralSoundEngine();

// 3. Стек рендерингу діорами: HDR буфер + DepthTexture + Normal буфер фасок + 1px чорнильний контур + SSAO + SMAA!
const rtW = Math.max(1, Math.floor(initVp.w * targetDpr));
const rtH = Math.max(1, Math.floor(initVp.h * targetDpr));
const hdrTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
  type: THREE.HalfFloatType,
  format: THREE.RGBAFormat,
  samples: 0,
});

const normalTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
  type: THREE.UnsignedByteType,
  format: THREE.RGBAFormat,
  samples: 0,
});
const normalOverrideMat = new THREE.MeshNormalMaterial();

const composer = new EffectComposer(renderer, hdrTarget);
composer.renderTarget1.depthTexture = new THREE.DepthTexture(rtW, rtH, THREE.UnsignedIntType);
composer.renderTarget2.depthTexture = new THREE.DepthTexture(rtW, rtH, THREE.UnsignedIntType);

const renderPass = new RenderPass(scene, cameraRig.camera);
composer.addPass(renderPass);

const styleGrade = createStyleGradePass(activeArtStyle);
styleGrade.setResolution(rtW, rtH);
composer.addPass(styleGrade.pass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.max(180, Math.floor(initVp.w * 0.5)), Math.max(120, Math.floor(initVp.h * 0.5))),
  ART_STYLE_PRESETS[activeArtStyle].bloomStrength,
  ART_STYLE_PRESETS[activeArtStyle].bloomRadius,
  ART_STYLE_PRESETS[activeArtStyle].bloomThreshold
);
composer.addPass(bloomPass);

composer.addPass(new OutputPass());
const smaaPass = new SMAAPass(rtW, rtH);
composer.addPass(smaaPass);

// Завантажуємо авторський набір .glb моделей діорами (Blender 5.4: седан '94 з люком, фургон FERTALE, гідранти, знаки й будівлі!)
loadDioramaBundle()
  .then((bundle) => {
    cityRenderer.attachDioramaBundle(bundle);
    carRenderer.attachDioramaBundle(bundle);
  })
  .catch((err) => {
    console.warn('Diorama GLB bundle fallback:', err);
  });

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

  activeSkyColor.setHex(w.skyColor);
  scene.background = activeSkyColor;
  fog.color.setHex(w.fogColor);
  fog.density = w.fogDensity;
  hemiLight.color.setHex(w.ambientColor);
  hemiLight.groundColor.setHex(preset.hemiGroundHex);
  hemiLight.intensity = w.ambientIntensity;
  sunLight.color.setHex(w.moonColor);
  sunLight.intensity = w.moonIntensity;
  cityRenderer.applyWeather(w);
};

const syncStageVisibility = () => {
  const lab = hud.isStyleLabOpen;
  appEl.classList.toggle('style-lab-active', lab);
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
  const nextRtW = Math.max(1, Math.floor(w * dpr));
  const nextRtH = Math.max(1, Math.floor(h * dpr));
  normalTarget.setSize(nextRtW, nextRtH);
  if (composer.renderTarget1.depthTexture) {
    composer.renderTarget1.depthTexture.image.width = nextRtW;
    composer.renderTarget1.depthTexture.image.height = nextRtH;
    composer.renderTarget1.depthTexture.dispose();
  }
  if (composer.renderTarget2.depthTexture) {
    composer.renderTarget2.depthTexture.image.width = nextRtW;
    composer.renderTarget2.depthTexture.image.height = nextRtH;
    composer.renderTarget2.depthTexture.dispose();
  }
  styleGrade.setResolution(nextRtW, nextRtH);
  smaaPass.setSize(nextRtW, nextRtH);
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
  cameraRig.snapToCar(carPhysics);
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

const renderDioramaComposerFrame = () => {
  const prevShadow = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  cameraRig.camera.layers.disable(1);
  scene.overrideMaterial = normalOverrideMat;
  scene.background = normalPassBgColor;
  scene.fog = null;

  renderer.setRenderTarget(normalTarget);
  renderer.clear();
  renderer.render(scene, cameraRig.camera);
  renderer.setRenderTarget(null);

  scene.overrideMaterial = null;
  scene.background = activeSkyColor;
  scene.fog = fog;
  cameraRig.camera.layers.enable(1);
  renderer.shadowMap.autoUpdate = prevShadow;

  styleGrade.setBuffersAndOptics(
    composer.readBuffer.depthTexture ?? null,
    normalTarget.texture,
    cameraRig.camera.near,
    cameraRig.camera.far
  );
  composer.render();
};

// 4. Fixed-Timestep цикл (120 Hz)
const FIXED_DT = 1 / 120;
let accumulator = 0;
let prevTime = performance.now();
let elapsedTotal = 0;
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
    cityRenderer.updateTimeAndCar(elapsedTotal, -1.25, 1.55, 0, 0, 0, cameraRig.camera);
    const vp = getEffectiveViewport();
    hud.updateLineupLabels(cameraRig.camera, styleLabStage.slots, vp.w, vp.h);
    renderDioramaComposerFrame();
    return;
  }

  if (hitStopCooldown > 0) {
    hitStopCooldown = Math.max(0, hitStopCooldown - rawDt);
  }

  const ctrl = hud.isGarageOpen
    ? { throttle: 0, brake: 1, steer: 0, handbrake: false, nitro: false }
    : input.poll(carPhysics.speedKmh, rawDt);
  touchOverlay.updateHudState(carPhysics, rawDt);

  accumulator += rawDt;
  let frameConeHits = 0;
  let steps = 0;

  while (accumulator >= FIXED_DT && steps < 4) {
    if (!hud.isGarageOpen) {
      carPhysics.step(FIXED_DT, ctrl, cityLayout, currentWeather(), currentTires(), cityRenderer.terrain);
      propsPhysics.step(FIXED_DT, carPhysics);
      frameConeHits += propsPhysics.recentHits;

      if (carPhysics.justLanded) {
        cameraRig.addShake(0.18);
        frameConeHits += 1;
      }

      if (carPhysics.collisionEvents.length > 0) {
        for (const ev of carPhysics.collisionEvents) {
          if (!ev.isScrape && ev.impactSpeed > 6.5 && hitStopCooldown <= 0) {
            hitStopCooldown = 0.45;
            cameraRig.addShake(Math.min(0.38, ev.impactSpeed * 0.03));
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

  // Тіньова фрустум-камера зимового сонця рухається за авто (крок квантизації 0.25 м, щоб тіні не мерехтіли!)
  const snapX = Math.round(carPhysics.x * 4) * 0.25;
  const snapZ = Math.round(carPhysics.z * 4) * 0.25;
  sunLight.position.set(snapX + 14, 32, snapZ - 26);
  sunLight.target.position.set(snapX, 0, snapZ);
  sunLight.target.updateMatrixWorld();

  cityRenderer.terrain.commitFrameUpdates();
  const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
  cityRenderer.terrain.updateCarLightUniforms(
    carPhysics.x,
    carPhysics.y,
    carPhysics.z,
    carPhysics.yaw,
    carPhysics.steerAngle,
    currentWeather().headlightIntensity,
    isBraking
  );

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
    activeNeon.intensity > 0 ? activeNeon.hex : 0,
    propsPhysics.geysers
  );
  cameraRig.update(rawDt, carPhysics);
  sound.update(carPhysics, ctrl, frameConeHits);
  hud.update(carPhysics, currentWeather());

  renderDioramaComposerFrame();
}

carPhysics.step(
  1 / 60,
  { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false },
  cityLayout,
  currentWeather(),
  currentTires(),
  cityRenderer.terrain
);
cameraRig.snapToCar(carPhysics);
cityRenderer.terrain.updateCarLightUniforms(
  carPhysics.x,
  carPhysics.y,
  carPhysics.z,
  carPhysics.yaw,
  0,
  currentWeather().headlightIntensity,
  false
);
requestAnimationFrame(frame);

// Режим фотозйомки [F9] та dev-автоверифікації (?autosnap=1)
let photoCounter = 1;
const captureCompositeDataUrl = (includeHud = true): string => {
  renderDioramaComposerFrame();
  const glCanvas = renderer.domElement;
  const out = document.createElement('canvas');
  out.width = glCanvas.width;
  out.height = glCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(glCanvas, 0, 0);

  if (includeHud) {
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
  }
  return out.toDataURL('image/png');
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'F9') {
    e.preventDefault();
    const a = document.createElement('a');
    a.download = `heat_five_snap_${photoCounter++}.png`;
    a.href = captureCompositeDataUrl(true);
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
});
