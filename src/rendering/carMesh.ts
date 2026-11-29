import * as THREE from 'three';
import { ControlState } from '../core/input';
import { VehiclePhysics } from '../physics/vehiclePhysics';
import { CAR_CATALOG, NEON_PRESETS, PAINT_SWATCHES, SUSPENSION_INFO, TuningConfig } from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';
import {
  instantiateGlbCarModel,
  InstantiatedGlbCar,
  LoadedPbrBundle,
} from './pbrAssets';
import { buildStyledCar, BuiltStyledCar } from './styledCarBuilder';

const SNOW_COAT_COLOR = new THREE.Color(0xcfdceb);
const MUD_COAT_COLOR = new THREE.Color(0x33251a);

export class HeroCarRenderer {
  public root = new THREE.Group();
  private elevationGroup = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private dynamicModelGroup = new THREE.Group();
  private wheelContainer = new THREE.Group();

  private pbrBundle: LoadedPbrBundle | null = null;
  private currentTuning: TuningConfig;
  private activeGlb: InstantiatedGlbCar | null = null;

  private activeBuilt: BuiltStyledCar | null = null;
  private wheelSpinGroups: (THREE.Object3D | null)[] = [null, null, null, null];
  private baseWheelY = 0.285;
  private styleId: ArtStyleId = 'painterly_gouache';

  private shadowMesh: THREE.Mesh;
  private underglowMesh: THREE.Mesh;
  private underglowMat: THREE.MeshBasicMaterial;
  private nitroFlameL: THREE.Mesh;
  private nitroFlameR: THREE.Mesh;
  private backfireMesh: THREE.Mesh;
  private shiftPopFlash: THREE.PointLight;

  // Справжні фізичні фари SpotLight з картою тіней 2048x2048 + 3D об'ємний серпанок у повітрі!
  private headShadowSpot: THREE.SpotLight;
  private headShadowTarget = new THREE.Object3D();
  private headNearFill: THREE.SpotLight;
  private headNearTarget = new THREE.Object3D();
  private hoodSnowBounce: THREE.PointLight;

  // Справжні задні кутові рубінові ліхтарі SpotLight для підсвічування 3D-колій позаду авто!
  private tailSpotL: THREE.SpotLight;
  private tailTargetL = new THREE.Object3D();
  private tailSpotR: THREE.SpotLight;
  private tailTargetR = new THREE.Object3D();

  // Тривимірні конуси розсіювання світла фар і стопів у морозному тумані (Volumetric Mist Beams)
  private volBeamMat: THREE.ShaderMaterial;
  private volTailMat: THREE.ShaderMaterial;
  private volHeadMeshL: THREE.Mesh;
  private volHeadMeshR: THREE.Mesh;
  private volTailMeshL: THREE.Mesh;
  private volTailMeshR: THREE.Mesh;
  private elapsedTime = 0;

  public tailWorldL = new THREE.Vector3();
  public tailWorldR = new THREE.Vector3();
  private tailAnchorL = new THREE.Object3D();
  private tailAnchorR = new THREE.Object3D();
  private baseShadowScale = new THREE.Vector2(1, 1);
  private tmpCoatColor = new THREE.Color();

  constructor(initialTuning: TuningConfig, initialStyle: ArtStyleId = 'painterly_gouache') {
    this.currentTuning = { ...initialTuning };
    this.styleId = initialStyle;

    this.root.add(this.elevationGroup);
    this.elevationGroup.add(this.bodyPivot);
    this.bodyPivot.add(this.dynamicModelGroup);
    this.bodyPivot.add(this.tailAnchorL, this.tailAnchorR);
    this.elevationGroup.add(this.wheelContainer);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 4.85),
      new THREE.MeshBasicMaterial({
        map: createCarContactShadowTexture(),
        transparent: true,
        depthWrite: false,
      })
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = 0.024;
    this.elevationGroup.add(this.shadowMesh);

    this.underglowMat = new THREE.MeshBasicMaterial({
      map: createUnderglowTexture(),
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.underglowMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 4.8), this.underglowMat);
    this.underglowMesh.rotation.x = -Math.PI / 2;
    this.underglowMesh.position.y = 0.032;
    this.elevationGroup.add(this.underglowMesh);

    // 1. Головний тіньовий прожектор фар 2048x2048 (далекобійний косий промінь дає довгі реальні тіні за грудками снігу, коліями та ялинами!)
    this.headShadowSpot = new THREE.SpotLight(0xffddba, 118, 96, 0.58, 0.68, 1.24);
    this.headShadowSpot.castShadow = true;
    this.headShadowSpot.shadow.mapSize.set(2048, 2048);
    this.headShadowSpot.shadow.camera.near = 0.85;
    this.headShadowSpot.shadow.camera.far = 96;
    this.headShadowSpot.shadow.bias = -0.00022;
    this.headShadowSpot.shadow.normalBias = 0.024;
    this.headShadowSpot.shadow.radius = 2.2;
    this.headShadowSpot.position.set(0, 0.78, -2.18);
    this.headShadowTarget.position.set(0, -0.18, -38.0);
    this.elevationGroup.add(this.headShadowSpot, this.headShadowTarget);
    this.headShadowSpot.target = this.headShadowTarget;

    // М'яка широка заливка снігу перед кутами переднього бампера (широке світлове підкрилля як на аерофото!)
    this.headNearFill = new THREE.SpotLight(0xffe1be, 36, 19, 0.94, 0.90, 1.42);
    this.headNearFill.castShadow = false;
    this.headNearFill.position.set(0, 0.80, -1.75);
    this.headNearTarget.position.set(0, -0.32, -11.5);
    this.elevationGroup.add(this.headNearFill, this.headNearTarget);
    this.headNearFill.target = this.headNearTarget;

    // Низький відблиск снігу попереду решітки (без білої цятки на даху авто!)
    this.hoodSnowBounce = new THREE.PointLight(0xffe0be, 3.2, 4.6, 1.6);
    this.hoodSnowBounce.position.set(0, 0.62, -3.5);
    this.elevationGroup.add(this.hoodSnowBounce);

    // 2. Парні кутові рубінові SpotLight задніх ліхтарів (компактні насичені червоні шлейфи 5..7 м позаду авто!)
    this.tailSpotL = new THREE.SpotLight(0xff0e14, 18, 10.5, 0.88, 0.85, 1.65);
    this.tailSpotL.position.set(-0.74, 0.80, 2.22);
    this.tailTargetL.position.set(-0.98, -0.45, 6.2);
    this.tailSpotL.target = this.tailTargetL;

    this.tailSpotR = new THREE.SpotLight(0xff0e14, 18, 10.5, 0.88, 0.85, 1.65);
    this.tailSpotR.position.set(0.74, 0.80, 2.22);
    this.tailTargetR.position.set(0.98, -0.45, 6.2);
    this.tailSpotR.target = this.tailTargetR;
    this.elevationGroup.add(this.tailSpotL, this.tailTargetL, this.tailSpotR, this.tailTargetR);

    // 3. Об'ємні 3D-конуси холодного серпанку в повітрі (Fresnel-м'які межі без жодної видимої грані!)
    this.volBeamMat = createVolumetricMistBeamMaterial(new THREE.Color(0xffe2bd), 0.085);
    this.volTailMat = createVolumetricMistBeamMaterial(new THREE.Color(0xff1e24), 0.068);

    const headConeGeo = createSoftVolumetricConeGeometry(0.16, 3.6, 23.0);
    this.volHeadMeshL = new THREE.Mesh(headConeGeo, this.volBeamMat);
    this.volHeadMeshR = new THREE.Mesh(headConeGeo, this.volBeamMat);
    this.volHeadMeshL.renderOrder = 4;
    this.volHeadMeshR.renderOrder = 4;
    this.elevationGroup.add(this.volHeadMeshL, this.volHeadMeshR);

    const tailConeGeo = createSoftVolumetricConeGeometry(0.14, 1.85, 6.2);
    this.volTailMeshL = new THREE.Mesh(tailConeGeo, this.volTailMat);
    this.volTailMeshR = new THREE.Mesh(tailConeGeo, this.volTailMat);
    this.volTailMeshL.rotation.y = Math.PI;
    this.volTailMeshR.rotation.y = Math.PI;
    this.volTailMeshL.renderOrder = 4;
    this.volTailMeshR.renderOrder = 4;
    this.elevationGroup.add(this.volTailMeshL, this.volTailMeshR);

    const flameGeo = new THREE.ConeGeometry(0.09, 1.05, 8);
    flameGeo.rotateX(Math.PI * 0.5);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.nitroFlameL = new THREE.Mesh(flameGeo, flameMat);
    this.nitroFlameL.visible = false;
    this.bodyPivot.add(this.nitroFlameL);

    this.nitroFlameR = new THREE.Mesh(flameGeo, flameMat);
    this.nitroFlameR.visible = false;
    this.bodyPivot.add(this.nitroFlameR);

    this.backfireMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.80, 8).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xffa94d,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.backfireMesh.visible = false;
    this.bodyPivot.add(this.backfireMesh);

    this.shiftPopFlash = new THREE.PointLight(0xff8833, 0, 7, 2);
    this.shiftPopFlash.position.set(0, 0.38, 2.5);
    this.elevationGroup.add(this.shiftPopFlash);

    this.rebuildCar(initialTuning, initialStyle);
  }

  public attachPhotogrammetryBundle(bundle: LoadedPbrBundle): void {
    this.pbrBundle = bundle;
    this.rebuildCar(this.currentTuning, this.styleId);
  }

  public rebuildCar(tuning: TuningConfig, nextStyle?: ArtStyleId): void {
    this.currentTuning = { ...tuning };
    if (nextStyle) this.styleId = nextStyle;

    while (this.dynamicModelGroup.children.length > 0) {
      this.dynamicModelGroup.remove(this.dynamicModelGroup.children[0]);
    }
    while (this.wheelContainer.children.length > 0) {
      this.wheelContainer.remove(this.wheelContainer.children[0]);
    }
    this.activeGlb = null;
    if (this.activeBuilt) {
      for (const d of this.activeBuilt.disposables) {
        d.dispose();
      }
      this.activeBuilt = null;
    }

    const spec = CAR_CATALOG[tuning.carIndex] ?? CAR_CATALOG[4];
    const paint = PAINT_SWATCHES[tuning.paintIndex] ?? PAINT_SWATCHES[0];
    const susp = SUSPENSION_INFO[tuning.suspension];
    const neon = NEON_PRESETS[tuning.neonIndex] ?? NEON_PRESETS[0];

    let W = spec.width;
    let L = spec.length;
    const H = spec.chassisHeight;

    // Якщо реальні високополігональні .glb моделі завантажені — використовуємо їх замість процедурних примітивів!
    if (this.pbrBundle) {
      // Повнопривідний позашляховий/туринговий силует 1:1 як на фото (carIndex 4 або 2) -> Jeep SRT8 GLB, спорткупе -> Ferrari GLB!
      const useSuvTemplate = spec.id === 'r34' || spec.id === 'charger';
      const template = useSuvTemplate ? this.pbrBundle.suvTemplate : this.pbrBundle.coupeTemplate;
      const targetLen = useSuvTemplate ? 4.72 : 4.54;

      const glbCar = instantiateGlbCarModel(template, targetLen, paint.bodyHex, susp.rideDelta);
      this.activeGlb = glbCar;
      this.dynamicModelGroup.add(glbCar.root);

      W = glbCar.measuredWidth;
      L = glbCar.measuredLength;
    } else {
      const built = buildStyledCar(tuning, this.styleId);
      this.activeBuilt = built;
      for (const bm of built.bodyMeshes) {
        this.dynamicModelGroup.add(bm);
      }
      const wheels = [built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR];
      for (let i = 0; i < 4; i++) {
        this.wheelContainer.add(wheels[i]);
        this.wheelSpinGroups[i] = wheels[i].getObjectByName('wheelSpin') ?? null;
      }
    }

    this.baseWheelY = 0.285 * spec.wheelScale;
    this.baseShadowScale.set(W / 2.0, L / 4.45);
    this.shadowMesh.scale.set(this.baseShadowScale.x, this.baseShadowScale.y, 1);
    this.underglowMesh.scale.set(W / 1.95, L / 4.25, 1);

    if (neon.intensity > 0.01 && tuning.neonIndex > 0) {
      this.underglowMat.color.setHex(neon.hex);
      this.underglowMat.opacity = 0.38 * neon.intensity;
      this.underglowMesh.visible = true;
    } else {
      this.underglowMat.opacity = 0;
      this.underglowMesh.visible = false;
    }

    const headY = this.activeGlb ? 0.86 + susp.rideDelta : 0.62;
    const tailY = this.activeGlb ? 0.92 + susp.rideDelta : 0.64;

    this.headShadowSpot.position.set(0, headY, -L * 0.48);
    this.headNearFill.position.set(0, headY + 0.04, -L * 0.40);
    this.hoodSnowBounce.position.set(0, headY - 0.18, -L * 0.78);

    this.volHeadMeshL.position.set(-W * 0.34, headY - 0.04, -L * 0.48);
    this.volHeadMeshL.rotation.set(-0.045, 0.04, 0);
    this.volHeadMeshR.position.set(W * 0.34, headY - 0.04, -L * 0.48);
    this.volHeadMeshR.rotation.set(-0.045, -0.04, 0);

    this.tailSpotL.position.set(-W * 0.36, tailY, L * 0.48);
    this.tailSpotR.position.set(W * 0.36, tailY, L * 0.48);
    this.volTailMeshL.position.set(-W * 0.35, tailY - 0.04, L * 0.49);
    this.volTailMeshL.rotation.set(0.08, Math.PI - 0.08, 0);
    this.volTailMeshR.position.set(W * 0.35, tailY - 0.04, L * 0.49);
    this.volTailMeshR.rotation.set(0.08, Math.PI + 0.08, 0);

    this.tailAnchorL.position.set(-W * 0.31, 0.32, L * 0.5 + 0.05);
    this.tailAnchorR.position.set(W * 0.31, 0.32, L * 0.5 + 0.05);

    this.nitroFlameL.position.set(-W * 0.28, 0.28, L * 0.5 + 0.65);
    this.nitroFlameR.position.set(W * 0.28, 0.28, L * 0.5 + 0.65);
    this.backfireMesh.position.set(-W * 0.28, 0.28, L * 0.5 + 0.52);
    void H;
  }

  sync(car: VehiclePhysics, ctrl: ControlState, headlightMult: number, dt: number): void {
    this.elapsedTime += dt;
    this.root.position.set(car.x, 0, car.z);
    this.root.rotation.y = car.yaw;

    const elevY = car.y + Math.max(-0.06, car.bodyHeave);
    this.elevationGroup.position.y = elevY + 0.01;

    const airLift = Math.max(0, car.airClearance);
    const airShrink = 1.0 / (1.0 + airLift * 0.18);
    this.shadowMesh.scale.set(this.baseShadowScale.x * airShrink, this.baseShadowScale.y * airShrink, 1);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.24, 0.86 * airShrink);

    this.bodyPivot.rotation.z = car.bodyRoll;
    this.bodyPivot.rotation.x = car.bodyPitch;

    // Адаптивний поворот пучка фар у бік керма
    const steerAimX = -car.steerAngle * 9.5;
    this.headShadowTarget.position.set(steerAimX, -0.18, -38.0);
    this.headNearTarget.position.set(steerAimX * 0.32, -0.32, -11.5);

    if (this.activeGlb) {
      for (let i = 0; i < 4; i++) {
        const wt = car.wheels[i];
        const pivot = this.activeGlb.wheelPivots[i];
        const spin = this.activeGlb.wheelSpinners[i];
        const basePos = this.activeGlb.wheelBasePositions[i];
        if (pivot) {
          if (i < 2) pivot.rotation.y = -car.steerAngle;
          pivot.position.y = basePos.y + wt.suspOffset;
        }
        if (spin) {
          spin.rotation.x -= wt.wheelAngularVel * dt;
        }
      }
    } else if (this.activeBuilt) {
      const wheelGroups = [
        this.activeBuilt.wheelFL,
        this.activeBuilt.wheelFR,
        this.activeBuilt.wheelRL,
        this.activeBuilt.wheelRR,
      ];
      this.activeBuilt.wheelFL.rotation.y = -car.steerAngle;
      this.activeBuilt.wheelFR.rotation.y = -car.steerAngle;

      let totalMud = 0;
      let totalSnow = 0;

      for (let i = 0; i < 4; i++) {
        const wt = car.wheels[i];
        const spinG = this.wheelSpinGroups[i];
        if (spinG) {
          spinG.rotation.x -= wt.wheelAngularVel * dt;
        }
        wheelGroups[i].position.y = this.baseWheelY + wt.suspOffset;

        const coatMat = this.activeBuilt.wheelCoatMats[i];
        const mud = wt.mudCoat;
        const snow = wt.snowCoat;
        totalMud += mud * 0.25;
        totalSnow += snow * 0.25;

        const totalCoat = Math.min(0.92, mud + snow);
        if (totalCoat > 0.02) {
          const mudRatio = mud / Math.max(0.001, mud + snow);
          this.tmpCoatColor.copy(SNOW_COAT_COLOR).lerp(MUD_COAT_COLOR, mudRatio);
          coatMat.color.copy(this.tmpCoatColor);
          coatMat.roughness = 0.88 - mudRatio * 0.42;
          coatMat.opacity = totalCoat;
        } else {
          coatMat.opacity = 0;
        }
      }

      const bodySplat = Math.min(0.68, (totalMud * 0.82 + totalSnow * 0.55) * 0.78);
      if (bodySplat > 0.03) {
        const mRatio = totalMud / Math.max(0.001, totalMud + totalSnow);
        this.tmpCoatColor.copy(SNOW_COAT_COLOR).lerp(MUD_COAT_COLOR, mRatio);
        this.activeBuilt.lowerSplatterMat.color.copy(this.tmpCoatColor);
        this.activeBuilt.lowerSplatterMat.opacity = bodySplat;
      } else {
        this.activeBuilt.lowerSplatterMat.opacity = 0;
      }
    }

    const isBraking = ctrl.brake > 0.1 || ctrl.handbrake;
    this.headShadowSpot.intensity = 118 * headlightMult;
    this.headNearFill.intensity = 36 * headlightMult;
    this.hoodSnowBounce.intensity = 3.2 * headlightMult;

    const tailPower = isBraking ? 22.0 : 12.5;
    this.tailSpotL.intensity = tailPower;
    this.tailSpotR.intensity = tailPower;

    if (this.activeGlb) {
      for (const bm of this.activeGlb.brakeLightMats) {
        bm.emissiveIntensity = isBraking ? 8.2 : 4.6;
      }
    } else if (this.activeBuilt) {
      if (isBraking) this.activeBuilt.tailLightMat.color.setRGB(4.6, 0.34, 0.12);
      else this.activeBuilt.tailLightMat.color.setRGB(3.1, 0.22, 0.09);
    }

    this.volBeamMat.uniforms.uTime.value = this.elapsedTime;
    this.volBeamMat.uniforms.uOpacity.value = 0.082 * headlightMult;
    this.volTailMat.uniforms.uTime.value = this.elapsedTime;
    this.volTailMat.uniforms.uOpacity.value = isBraking ? 0.095 : 0.058;

    this.root.updateMatrixWorld(true);
    this.tailAnchorL.getWorldPosition(this.tailWorldL);
    this.tailAnchorR.getWorldPosition(this.tailWorldR);

    const dualExhaust = car.spec.id === 'charger' || car.spec.id === 'r34' || car.tuning.engineLevel >= 4;
    this.nitroFlameL.visible = car.isBoosting && dualExhaust;
    this.nitroFlameR.visible = car.isBoosting;
    if (car.isBoosting) {
      const flicker = 0.78 + Math.random() * 0.62;
      this.nitroFlameL.scale.set(1, 1, flicker);
      this.nitroFlameR.scale.set(1, 1, flicker * 0.94);
    }

    if ((car.justShifted && car.speedKmh > 35) || car.backfireTimer > 0) {
      this.shiftPopFlash.intensity = 14;
      this.backfireMesh.visible = true;
      this.backfireMesh.scale.setScalar(0.8 + Math.random() * 0.5);
    } else {
      this.shiftPopFlash.intensity = Math.max(0, this.shiftPopFlash.intensity - dt * 110);
      this.backfireMesh.visible = false;
    }
  }
}

/**
 * Будує конус уздовж осі -Z (від верхівки біля фари z=0 до розширення на z=-length)
 * із параметром vConeT [0..1] для об'ємного розсіювання світла у холодній лісовій імлі!
 */
function createSoftVolumetricConeGeometry(rNear: number, rFar: number, length: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rNear, rFar, length, 24, 12, true);
  const pos = geo.getAttribute('position');
  const coneT = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    // CylinderGeometry має +length/2 зверху (rNear) та -length/2 знизу (rFar)
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, (length * 0.5 - y) / length));
    coneT[i] = t;
  }
  geo.setAttribute('aConeT', new THREE.BufferAttribute(coneT, 1));
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, 0, -length * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createVolumetricMistBeamMaterial(tint: THREE.Color, baseOpacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: tint },
      uOpacity: { value: baseOpacity },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aConeT;
      varying float vConeT;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldP;
      void main() {
        vConeT = aConeT;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldP = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying float vConeT;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldP;

      float hash3(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 V = normalize(vViewPos);
        vec3 N = normalize(vNormalView);
        // Повне зникнення на силуетних гранях конуса -> м'який пухнастий 3D-об'єм у повітрі без жодних геометричних ребер!
        float fresnel = pow(abs(dot(V, N)), 2.25);
        float axial = smoothstep(0.0, 0.12, vConeT) * pow(max(0.0, 1.0 - vConeT), 1.9);

        // Живі пасма холодної лісової імли в промені фар
        vec3 mistCoord = vWorldP * 0.36 + vec3(uTime * 0.18, -uTime * 0.08, uTime * 0.14);
        float mist = 0.68 + 0.64 * noise3(mistCoord) * noise3(mistCoord * 2.1 + 4.7);

        float alpha = fresnel * axial * mist * uOpacity;
        if (alpha < 0.001) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export function createCarContactShadowTexture(): THREE.CanvasTexture {
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 64;
  shadowCanvas.height = 128;
  const sctx = shadowCanvas.getContext('2d')!;
  const sgrad = sctx.createRadialGradient(32, 64, 8, 32, 64, 30);
  sgrad.addColorStop(0, 'rgba(8, 12, 18, 0.92)');
  sgrad.addColorStop(0.70, 'rgba(8, 12, 18, 0.48)');
  sgrad.addColorStop(1, 'rgba(8, 12, 18, 0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(shadowCanvas);
  tex.needsUpdate = true;
  return tex;
}

function createUnderglowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 60);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.96)');
  grad.addColorStop(0.58, 'rgba(255,255,255,0.52)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
