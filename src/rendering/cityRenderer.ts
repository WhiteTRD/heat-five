import * as THREE from 'three';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { CityDistrictLayout, DioramaPropKind } from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { DeformableTerrainSystem } from './deformableTerrain';
import {
  DioramaAssetBundle,
  instantiateDioramaVehicle,
  prepareDioramaClone,
} from './dioramaLoader';
import { createCarContactShadowTexture } from './carMesh';

/**
 * Архітектурний зимовий квартал-діорама 1:1 за референсом The Last Feather:
 * - Будівлі з фасками й пухкими сніговими шапками (цегляний будинок із теплим світлом у вітрині, бетонні склади з вентиляцією, навіси магазинів)
 * - Припарковані матові фургони доставки FERTALE з контактними тінями
 * - Вигнуті вуличні ліхтарі з драбинками та фізичні збивані гідранти, стовпчики, паркомати, знаки й баки!
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  public meetCarsGroup = new THREE.Group();
  public readonly terrain = new DeformableTerrainSystem();

  private readonly layout: CityDistrictLayout;
  private readonly propsSystem: PropsPhysicsSystem;

  private staticArchGroup = new THREE.Group();
  private dynamicPropsGroup = new THREE.Group();
  private propVisuals: (THREE.Object3D | null)[] = [];
  private propBaseHeights: number[] = [];

  constructor(layout: CityDistrictLayout, propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    this.layout = layout;
    this.propsSystem = propsSystem;

    this.group.add(this.terrain.group);
    this.group.add(this.staticArchGroup);
    this.group.add(this.dynamicPropsGroup);
    this.group.add(this.meetCarsGroup);

    this.applyWeather(initialWeather);
  }

  public attachDioramaBundle(bundle: DioramaAssetBundle): void {
    while (this.staticArchGroup.children.length > 0) {
      this.staticArchGroup.remove(this.staticArchGroup.children[0]);
    }
    while (this.dynamicPropsGroup.children.length > 0) {
      this.dynamicPropsGroup.remove(this.dynamicPropsGroup.children[0]);
    }
    this.propVisuals = [];
    this.propBaseHeights = [];

    // 1. Будівлі кварталу з фасками та сніговими карнизами
    for (const b of this.layout.buildings) {
      const nodeName = b.glbKind ?? 'bld_warehouse';
      const srcNode = bundle.buildingsScene.getObjectByName(nodeName);
      if (!srcNode) continue;

      const clone = prepareDioramaClone(srcNode, true, true);
      const baseH = this.terrain.sampleAt(b.cx, b.cz).baseHeight;
      clone.position.set(b.cx, baseH - 0.04, b.cz);
      clone.rotation.y = b.yaw;
      this.staticArchGroup.add(clone);

      // М'яке тепле помаранчеве світло на снігу під піддашком цегляної крамниці (як у вікні зліва на фото!)
      if (nodeName === 'bld_brick_corner') {
        const warmShopLight = new THREE.PointLight(0xff9238, 2.4, 6.2, 1.8);
        const dirX = Math.cos(b.yaw) * 4.85;
        const dirZ = -Math.sin(b.yaw) * 4.85;
        warmShopLight.position.set(b.cx + dirX, baseH + 1.95, b.cz + dirZ + 1.4);
        this.staticArchGroup.add(warmShopLight);
      }
    }

    // 1b. Рівний міський бетонний бордюр уздовж лівого тротуару (1:1 як чітка графічна лінія лівого тротуару на фото The Last Feather!)
    const curbSideMat = new THREE.MeshStandardMaterial({
      color: 0x45605c,
      roughness: 0.88,
      metalness: 0.03,
    });
    const curbTopSnowMat = new THREE.MeshStandardMaterial({
      color: 0x99bfb0,
      roughness: 0.90,
      metalness: 0.01,
    });
    const curbSegGeo = new THREE.BoxGeometry(0.22, 0.14, 2.32);
    const curbCapGeo = new THREE.BoxGeometry(0.20, 0.035, 2.26);
    for (let z = -34; z <= 34; z += 2.36) {
      const sideX = -3.55;
      const gh = this.terrain.sampleAt(sideX, z).baseHeight;
      const cStone = new THREE.Mesh(curbSegGeo, curbSideMat);
      cStone.position.set(sideX, gh + 0.025, z);
      cStone.castShadow = true;
      cStone.receiveShadow = true;
      this.staticArchGroup.add(cStone);

      const cCap = new THREE.Mesh(curbCapGeo, curbTopSnowMat);
      cCap.position.set(sideX - 0.02, gh + 0.10, z);
      cCap.receiveShadow = true;
      this.staticArchGroup.add(cCap);
    }

    // 2. Припарковані фургони доставки FERTALE з глибокими контактними тінями поверх рельєфу
    const vanShadowTex = createCarContactShadowTexture();
    const vanShadowGeo = new THREE.PlaneGeometry(2.65, 5.95);
    const vanShadowMat = new THREE.MeshBasicMaterial({
      map: vanShadowTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    for (const pc of this.layout.parkedCars) {
      const van = instantiateDioramaVehicle(bundle.stepVanScene, pc.bodyColor, 0, false);
      const hC = this.terrain.sampleAt(pc.x, pc.z).baseHeight;
      const hF = this.terrain.sampleAt(pc.x - Math.sin(pc.yaw) * 2.1, pc.z - Math.cos(pc.yaw) * 2.1).baseHeight;
      const hR = this.terrain.sampleAt(pc.x + Math.sin(pc.yaw) * 2.1, pc.z + Math.cos(pc.yaw) * 2.1).baseHeight;
      const seatH = (hF + hR) * 0.5;
      const shadowH = Math.max(hC, hF, hR);

      van.root.position.set(pc.x, seatH + 0.01, pc.z);
      van.root.rotation.y = pc.yaw;
      this.staticArchGroup.add(van.root);

      const vShadow = new THREE.Mesh(vanShadowGeo, vanShadowMat);
      vShadow.rotation.x = -Math.PI * 0.5;
      vShadow.rotation.z = pc.yaw;
      vShadow.position.set(pc.x, shadowH + 0.036, pc.z);
      vShadow.renderOrder = 2;
      vShadow.layers.set(1);
      this.staticArchGroup.add(vShadow);
    }

    // Стримане тале кільце снігу навколо чавунних основ вуличних стовпів, знаків і тумб (деталь 1:1 із правого тротуару на фото!)
    const collarGeo = new THREE.RingGeometry(0.14, 0.44, 20);
    collarGeo.rotateX(-Math.PI * 0.5);
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0x6c8d84,
      roughness: 0.92,
      metalness: 0.02,
      transparent: true,
      opacity: 0.62,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    // 3. Вигнуті вуличні ліхтарі з драбинками вздовж тротуарів
    const lampSrc = bundle.propsScene.getObjectByName('prop_streetlamp');
    if (lampSrc) {
      for (const lp of this.layout.lamps) {
        const clone = prepareDioramaClone(lampSrc, true, true);
        const baseH = this.terrain.sampleAt(lp.x, lp.z).baseHeight;
        clone.position.set(lp.x, baseH - 0.02, lp.z);
        clone.rotation.y = lp.yaw;
        this.staticArchGroup.add(clone);

        const collar = new THREE.Mesh(collarGeo, collarMat);
        collar.position.set(lp.x, baseH + 0.014, lp.z);
        collar.receiveShadow = true;
        collar.layers.set(1);
        this.staticArchGroup.add(collar);
      }
    }

    // 4. Динамічні фізичні об'єкти на тротуарах (гідранти, чавунні стовпчики, паркомати, знаки, баки)
    for (let i = 0; i < this.propsSystem.props.length; i++) {
      const p = this.propsSystem.props[i];
      const propName = p.kind as DioramaPropKind;
      const srcProp = bundle.propsScene.getObjectByName(propName);
      const baseH = this.terrain.sampleAt(p.homeX, p.homeZ).baseHeight;
      this.propBaseHeights.push(baseH);

      if (!srcProp) {
        this.propVisuals.push(null);
        continue;
      }

      const clone = prepareDioramaClone(srcProp, true, true);
      clone.position.set(p.x, baseH + p.y, p.z);
      clone.rotation.set(p.rx, p.ry, p.rz);
      this.dynamicPropsGroup.add(clone);
      this.propVisuals.push(clone);

      // Кільце втоптаного снігу біля основи тумби/знака/гідранта
      const ringScale = p.kind === 'prop_bollard' ? 1.15 : p.kind === 'prop_sign' ? 0.92 : 0.85;
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.scale.setScalar(ringScale);
      collar.position.set(p.homeX, baseH + 0.014, p.homeZ);
      collar.receiveShadow = true;
      collar.layers.set(1);
      this.staticArchGroup.add(collar);
    }
  }

  applyWeather(_weather: WeatherPreset): void {}

  syncProps(propsSystem: PropsPhysicsSystem): void {
    if (this.propVisuals.length === 0) return;
    for (let i = 0; i < propsSystem.props.length; i++) {
      const vis = this.propVisuals[i];
      if (!vis) continue;
      const p = propsSystem.props[i];
      const groundH = p.awake
        ? this.terrain.sampleAt(p.x, p.z).worldHeight
        : (this.propBaseHeights[i] ?? 0);
      vis.position.set(p.x, groundH + p.y, p.z);
      vis.rotation.set(p.rx, p.ry, p.rz);
    }
  }

  updateTimeAndCar(
    _elapsed: number,
    _carX: number,
    _carZ: number,
    _carYaw: number,
    _neonHex = 0x000000,
    _neonStrength = 0,
    _camera?: THREE.Camera
  ): void {}
}
