import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CAR_CATALOG, NEON_PRESETS, TuningConfig } from '../vehicles/carCatalog';
import { ART_STYLE_PRESETS, ArtStyleId } from './artStyles';
import {
  createCarContactShadowTexture,
  createSoftVolumetricHeadlightTexture,
} from './carMesh';
import { createRadialGlowTexture } from './cityRenderer';
import {
  buildCorrugatedRustMaps,
  buildGrittyPatchedAsphaltMaps,
  buildWeatheredWallMaps,
} from './grimeMaterials';
import { buildStyledCar } from './styledCarBuilder';

export interface LineupCarSlot {
  carIndex: number;
  name: string;
  vibeTag: string;
  worldPos: THREE.Vector3;
}

/**
 * Невилизаний, живий світ згідно з Арт-Брифом (Контраст Східної Азії + промзони першого Форсажу):
 * 1) Підпільна майстерня-схованка під іржавою естакадою (напівпіднята ролета, домкрати, зварювальні балони,
 *    ланцюгова таль на двотаврі, стопки старих шин, плями мастила й картонна лежанка механіка).
 * 2) Старий квартал Чайнатауну / Гуанчжоу (облуплена штукатурка з оголеною цеглою, іржаві клітки на вікнах 防盗网,
 *    кондиціонери з патьоками, зелена будівельна сітка риштувань, пластикові табуретки біля нічної локшинної й жмути кабелів).
 * 3) Індустріальний залізничний переїзд першого Форсажу (рейки зі шпалами крізь потрісканий бітумний асфальт,
 *    миготливий червоний світлофор переїзду ✖ та обшарпаний морський контейнер HKG-40928).
 */
export class StyleLabStage {
  public group = new THREE.Group();
  public slots: LineupCarSlot[] = [];

  private contentGroup = new THREE.Group();
  private carGroups: Array<{ group: THREE.Group; baseYaw: number }> = [];
  private showRearPose = false;

  private sodiumLights: THREE.PointLight[] = [];
  private garageBayLights: THREE.PointLight[] = [];
  private railSignalLight: THREE.PointLight;
  private railLampMatL!: THREE.MeshBasicMaterial;
  private railLampMatR!: THREE.MeshBasicMaterial;
  private steamMeshes: THREE.Mesh[] = [];
  private disposables: Array<{ dispose: () => void }> = [];
  private currentStyle: ArtStyleId = 'gritty_35mm';

  constructor(initialStyle: ArtStyleId = 'gritty_35mm') {
    this.group.add(this.contentGroup);

    for (const [lx, ly, lz] of [
      [-9.4, 4.5, -2.0],
      [0.4, 4.5, -2.0],
      [8.8, 4.5, -2.0],
    ]) {
      const pl = new THREE.PointLight(0xff9828, 32, 22, 1.65);
      pl.position.set(lx, ly, lz);
      this.group.add(pl);
      this.sodiumLights.push(pl);
    }

    for (const gx of [-8.8, -5.0]) {
      const gl = new THREE.PointLight(0x52f7dc, 26, 15, 1.6);
      gl.position.set(gx, 2.95, -5.6);
      this.group.add(gl);
      this.garageBayLights.push(gl);
    }

    // Червоний пульсуючий ліхтар залізничного переїзду праворуч!
    this.railSignalLight = new THREE.PointLight(0xff2626, 20, 14, 1.7);
    this.railSignalLight.position.set(5.85, 2.85, -2.55);
    this.group.add(this.railSignalLight);

    this.rebuild(initialStyle);
  }

  public rebuild(styleId: ArtStyleId): void {
    this.currentStyle = styleId;
    const preset = ART_STYLE_PRESETS[styleId];

    while (this.contentGroup.children.length > 0) {
      this.contentGroup.remove(this.contentGroup.children[0]);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
    this.steamMeshes = [];

    for (const pl of this.sodiumLights) {
      pl.color.setHex(preset.lanternHex);
      pl.intensity = preset.lanternIntensity;
    }
    for (const gl of this.garageBayLights) {
      gl.color.setHex(preset.garageFluorescentHex);
      gl.intensity = preset.garageFluorescentIntensity;
    }
    this.railSignalLight.color.setHex(preset.railCrossingHex);

    this.buildPatchedAsphaltAndRailroad(styleId);
    this.buildUndergroundHideoutAndChinatown(styleId);
    this.buildViaductContainerAndCables(styleId);
    this.buildFiveBattleCarLineup(styleId);
  }

  public animate(elapsed: number): void {
    // Жива пара з чавунного люка та чанів вуличної локшинної!
    for (let i = 0; i < this.steamMeshes.length; i++) {
      const m = this.steamMeshes[i];
      const baseX = (m.userData.baseX as number) ?? -5.6;
      const phase = (elapsed * 0.38 + i * 0.31) % 1;
      m.position.y = (m.userData.baseY as number) + phase * 1.55;
      m.position.x = baseX + Math.sin(elapsed * 1.2 + i) * 0.18 + phase * 0.32;
      m.scale.setScalar(0.55 + phase * 1.4);
      (m.material as THREE.MeshBasicMaterial).opacity = Math.sin(phase * Math.PI) * 0.15;
    }

    // Поперемінне миготіння двох червоних вогнів залізничного переїзду (як у першому Форсажі!)
    const blinkLeft = Math.sin(elapsed * 5.2) > 0;
    const preset = ART_STYLE_PRESETS[this.currentStyle];
    if (this.railLampMatL && this.railLampMatR) {
      this.railLampMatL.color.setHex(blinkLeft ? 0xff2e2e : 0x330808);
      this.railLampMatR.color.setHex(!blinkLeft ? 0xff2e2e : 0x330808);
    }
    this.railSignalLight.intensity = preset.railCrossingIntensity * (0.75 + 0.25 * Math.abs(Math.sin(elapsed * 5.2)));
  }

  public toggleCarFrontRearPose(): boolean {
    this.showRearPose = !this.showRearPose;
    for (const item of this.carGroups) {
      item.group.rotation.y = item.baseYaw + (this.showRearPose ? Math.PI : 0);
    }
    return this.showRearPose;
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private addMergedBatch(geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true): void {
    if (geos.length === 0) return;
    const normalized = geos.map((g) => {
      const ni = g.index ? g.toNonIndexed() : g;
      if (ni !== g) g.dispose();
      ni.computeVertexNormals();
      if (!ni.attributes.uv) {
        ni.setAttribute(
          'uv',
          new THREE.BufferAttribute(new Float32Array(ni.attributes.position.count * 2), 2)
        );
      }
      return ni;
    });
    const mg = mergeGeometries(normalized);
    for (const ng of normalized) ng.dispose();
    if (!mg) return;
    this.track(mg);
    const m = new THREE.Mesh(mg, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    this.contentGroup.add(m);
  }

  private buildPatchedAsphaltAndRailroad(styleId: ArtStyleId): void {
    // 1. Потрісканий асфальт промзони зі смоляними змійками, бетонними латками та 3D NormalMap!
    const asphaltMaps = buildGrittyPatchedAsphaltMaps();
    this.track(asphaltMaps.map);
    this.track(asphaltMaps.normalMap);
    this.track(asphaltMaps.roughnessMap);

    const roadMat = this.track(
      new THREE.MeshStandardMaterial({
        map: asphaltMaps.map,
        normalMap: asphaltMaps.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: asphaltMaps.roughnessMap,
        roughness: 0.92,
        metalness: 0.20,
        envMapIntensity: styleId === 'gritty_35mm' ? 1.55 : 1.15,
      })
    );
    const roadMesh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(48, 25)), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, 3.6);
    roadMesh.receiveShadow = true;
    this.contentGroup.add(roadMesh);

    // 2. Потрісканий тротуар із вищербленими чорно-жовтими бордюрами й купою щебеню/сміття у водостоку!
    const walkMaps = buildWeatheredWallMaps('#242830', 0.12);
    this.track(walkMaps.map);
    this.track(walkMaps.normalMap);
    this.track(walkMaps.roughnessMap);

    const walkMat = this.track(
      new THREE.MeshStandardMaterial({
        map: walkMaps.map,
        normalMap: walkMaps.normalMap,
        roughness: 0.85,
      })
    );
    const walkMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(48, 0.15, 9.2)), walkMat);
    walkMesh.position.set(0, 0.075, -7.1);
    walkMesh.receiveShadow = true;
    this.contentGroup.add(walkMesh);

    const curbGeos: THREE.BufferGeometry[] = [];
    const sleeperWoodGeos: THREE.BufferGeometry[] = [];
    const steelRailGeos: THREE.BufferGeometry[] = [];

    for (let cx = -18; cx <= 18; cx += 1.08) {
      const isRamp = (cx > -10.0 && cx < -3.6) || (cx > 5.8 && cx < 10.2);
      const ch = isRamp ? 0.05 : 0.17;
      // Легка неідеальна кривизна старих бетонних бордюрів!
      const tilt = Math.sin(cx * 3.7) * 0.025;
      const b = new THREE.BoxGeometry(1.01, ch, 0.28);
      b.rotateZ(tilt);
      b.translate(cx, ch * 0.5, -2.42 + Math.cos(cx * 2.1) * 0.015);
      curbGeos.push(b);
    }

    // Дрібне каміння та уламки цегли вздовж водостоку
    for (let d = 0; d < 28; d++) {
      const dx = -12 + ((d * 4.37) % 24);
      const dz = -2.18 + ((d * 0.73) % 0.35);
      const pebble = new THREE.DodecahedronGeometry(0.04 + (d % 3) * 0.02, 0);
      pebble.scale(1.2, 0.55, 1.0);
      pebble.translate(dx, 0.02, dz);
      curbGeos.push(pebble);
    }

    // 3. СПРАВЖНЯ ДІАГОНАЛЬНА ЗАЛІЗНИЧНА КОЛІЯ ПРОМЗОНИ (Дерев'яні шпали + 2 блискучі сталеві рейки!)
    const trackAngle = -0.34;
    const trackCenterX = 9.4;
    const trackCenterZ = 0.6;
    const cosA = Math.cos(trackAngle);
    const sinA = Math.sin(trackAngle);

    for (let s = -13; s <= 13; s++) {
      const distAlong = s * 0.68;
      const sleeper = new THREE.BoxGeometry(2.15, 0.045, 0.22);
      sleeper.rotateY(trackAngle);
      sleeper.translate(
        trackCenterX + Math.sin(trackAngle) * distAlong,
        0.012,
        trackCenterZ + Math.cos(trackAngle) * distAlong
      );
      sleeperWoodGeos.push(sleeper);
    }
    for (const gaugeSide of [-0.72, 0.72]) {
      const rail = new THREE.BoxGeometry(0.085, 0.075, 18.5);
      rail.rotateY(trackAngle);
      rail.translate(
        trackCenterX + cosA * gaugeSide,
        0.042,
        trackCenterZ - sinA * gaugeSide
      );
      steelRailGeos.push(rail);
    }

    // Чавунний люк з парою
    const manhole = new THREE.CylinderGeometry(0.45, 0.45, 0.025, 18);
    manhole.translate(-5.8, 0.014, 3.65);
    curbGeos.push(manhole);

    const curbMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x343942, roughness: 0.84, metalness: 0.15 })
    );
    const woodSleeperMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x261d18, roughness: 0.92 })
    );
    const railSteelMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.22,
        metalness: 0.90,
        envMapIntensity: 1.4,
      })
    );

    this.addMergedBatch(curbGeos, curbMat);
    this.addMergedBatch(sleeperWoodGeos, woodSleeperMat);
    this.addMergedBatch(steelRailGeos, railSteelMat);

    // Світлофор залізничного переїзду ✖ RAILWAY CROSSING праворуч біля колії!
    const sigGroup = new THREE.Group();
    sigGroup.position.set(5.95, 0.15, -2.72);
    const sigPost = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.06, 0.07, 3.3, 10)),
      railSteelMat
    );
    sigPost.position.y = 1.65;
    sigPost.castShadow = true;
    sigGroup.add(sigPost);

    // Схрещені біло-червоні таблички Андріївського хреста (✖)
    const crossMat = this.track(new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.5 }));
    for (const rotZ of [0.68, -0.68]) {
      const blade = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.18, 0.14, 0.04)), crossMat);
      blade.position.set(0, 2.95, 0.08);
      blade.rotation.z = rotZ;
      sigGroup.add(blade);
    }
    this.railLampMatL = this.track(new THREE.MeshBasicMaterial({ color: 0xff2e2e }));
    this.railLampMatR = this.track(new THREE.MeshBasicMaterial({ color: 0x330808 }));
    const lampL = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12)), this.railLampMatL);
    lampL.rotation.x = Math.PI / 2;
    lampL.position.set(-0.28, 2.48, 0.10);
    const lampR = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12)), this.railLampMatR);
    lampR.rotation.x = Math.PI / 2;
    lampR.position.set(0.28, 2.48, 0.10);
    sigGroup.add(lampL, lampR);
    this.contentGroup.add(sigGroup);

    // Клуби теплої пари з люка на дорозі та з чана нічної локшинної в Чайнатауні!
    const steamTex = this.track(createRadialGlowTexture('#cbd5e1'));
    for (const [bx, by, bz] of [
      [-5.8, 0.15, 3.65],
      [-5.6, 0.35, 3.70],
      [-0.8, 1.05, -3.55],
    ]) {
      const smMat = this.track(
        new THREE.MeshBasicMaterial({
          map: steamTex,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
        })
      );
      const sm = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.7, 1.7)), smMat);
      sm.position.set(bx, by, bz);
      sm.userData.baseX = bx;
      sm.userData.baseY = by;
      this.contentGroup.add(sm);
      this.steamMeshes.push(sm);
    }
  }

  private buildUndergroundHideoutAndChinatown(styleId: ArtStyleId): void {
    const preset = ART_STYLE_PRESETS[styleId];

    const brickWallGeos: THREE.BufferGeometry[] = [];
    const chinatownWallGeos: THREE.BufferGeometry[] = [];
    const rustyIronGeos: THREE.BufferGeometry[] = [];
    const redPropGeos: THREE.BufferGeometry[] = [];
    const bluePropGeos: THREE.BufferGeometry[] = [];
    const tireRubberGeos: THREE.BufferGeometry[] = [];
    const fluorTubeGeos: THREE.BufferGeometry[] = [];
    const warmWindowGeos: THREE.BufferGeometry[] = [];
    const bambooScaffoldGeos: THREE.BufferGeometry[] = [];

    const addB = (
      arr: THREE.BufferGeometry[],
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.BoxGeometry(sx, sy, sz);
      if (rx !== 0) g.rotateX(rx);
      if (ry !== 0) g.rotateY(ry);
      if (rz !== 0) g.rotateZ(rz);
      g.translate(x, y, z);
      arr.push(g);
    };

    // === 1. ПІДПІЛЬНА МАЙСТЕРНЯ-СХОВАНКА ПІД ЕСТАКАДОЮ (X: -11.4 .. -3.2) ===
    addB(brickWallGeos, 8.4, 5.2, 0.38, -7.3, 2.75, -8.5);
    addB(brickWallGeos, 0.45, 5.2, 4.8, -11.3, 2.75, -6.25);
    addB(brickWallGeos, 0.45, 5.2, 4.8, -3.3, 2.75, -6.25);
    addB(brickWallGeos, 0.42, 3.6, 0.48, -7.3, 1.95, -4.05);
    addB(brickWallGeos, 8.4, 1.65, 4.7, -7.3, 4.52, -6.2);

    // Напівпідняті пошарпані сталеві ролети (ліва піднята високо для виїзду, права опущена наполовину!)
    addB(rustyIronGeos, 3.55, 0.65, 0.14, -9.3, 3.25, -4.02);
    addB(rustyIronGeos, 3.55, 1.45, 0.14, -5.3, 2.85, -4.02);

    // Двотаврова сталева балка під стелею + підвішена ланцюгова таль для зняття двигунів!
    addB(rustyIronGeos, 7.8, 0.18, 0.22, -7.3, 3.45, -6.0);
    const hoistChain = new THREE.CylinderGeometry(0.025, 0.025, 1.45, 6);
    hoistChain.translate(-8.9, 2.68, -6.0);
    rustyIronGeos.push(hoistChain);

    // Люмінесцентні лампи під стелею (одна злегка перекошена на ланцюжку!)
    addB(fluorTubeGeos, 0.12, 0.05, 2.5, -9.5, 3.32, -6.1);
    addB(fluorTubeGeos, 0.12, 0.05, 2.4, -5.4, 3.24, -6.1, 0.06);

    // Підкатний гідравлічний домкрат, стійки-козлики, газозварювальні балони на візку та інструменти!
    addB(redPropGeos, 0.36, 0.14, 0.85, -9.2, 0.22, -5.4, 0, 0.35);
    addB(rustyIronGeos, 0.05, 0.88, 0.05, -9.0, 0.58, -5.05, -0.45); // ручка домкрата!
    // Зварювальні балони (кисень + ацетилен) біля центрального стовпа
    for (const [bx, colArr] of [
      [-7.65, bluePropGeos],
      [-7.42, redPropGeos],
    ] as const) {
      const tank = new THREE.CylinderGeometry(0.11, 0.11, 1.32, 10);
      tank.translate(bx, 0.81, -4.55);
      colArr.push(tank);
    }
    // Пошарпані червоні верстаки й шафи
    addB(redPropGeos, 1.45, 1.05, 0.58, -5.3, 0.68, -7.8);
    addB(rustyIronGeos, 1.48, 0.06, 0.62, -5.3, 1.23, -7.8);

    // Хаотичні стопки старих дрифтових шин і бочки з відпрацьованим мастилом
    for (const [tx, tz, n] of [
      [-10.7, -3.72, 4],
      [-7.25, -3.68, 3],
      [-10.4, -6.8, 5],
    ]) {
      for (let i = 0; i < n; i++) {
        const t = new THREE.CylinderGeometry(0.34, 0.34, 0.25, 16);
        t.translate(tx + ((i % 2) - 0.5) * 0.05, 0.28 + i * 0.25, tz);
        tireRubberGeos.push(t);
      }
    }
    for (const [dx, dz] of [
      [-3.8, -4.5],
      [-3.68, -5.25],
    ]) {
      const drum = new THREE.CylinderGeometry(0.28, 0.28, 0.88, 14);
      drum.translate(dx, 0.59, dz);
      bluePropGeos.push(drum);
    }

    // === 2. АВТЕНТИЧНИЙ КВАРТАЛ КИТАЮ / ЧАЙНАТАУНУ «城中村 · 修车 · 牛肉面» (X: -3.0 .. +4.5) ===
    // Чотириповерхова тісна бетонно-кахельна будівля у патьоках дощу
    addB(chinatownWallGeos, 6.8, 6.8, 4.2, 0.7, 3.55, -6.15);

    // КУЛЬТОВА ДЕТАЛЬ КИТАЙСЬКИХ РАЙОНІВ: виступаючі іржаві металеві решітки-клітки на вікнах (防盗网) + кондиціонери!
    for (const floorY of [3.55, 5.25]) {
      for (const wx of [-1.4, 0.7, 2.75]) {
        addB(warmWindowGeos, 1.28, 1.08, 0.08, wx, floorY, -4.04);
        // Виступаючий каркас сталевої клітки вікна (глибина 36 см назовні стіни!)
        addB(rustyIronGeos, 1.42, 0.05, 0.38, wx, floorY - 0.56, -3.88);
        addB(rustyIronGeos, 1.42, 0.05, 0.38, wx, floorY + 0.56, -3.88);
        for (let barX = -0.66; barX <= 0.67; barX += 0.22) {
          addB(rustyIronGeos, 0.028, 1.12, 0.028, wx + barX, floorY, -3.70);
        }
        // Зовнішній пошарпаний блок кондиціонера поруч із кліткою!
        addB(rustyIronGeos, 0.58, 0.42, 0.28, wx + 0.88, floorY - 0.18, -3.88);
      }
    }

    // Зелена будівельна сітка і бамбукові риштування на правому розі будинку (вічний ремонт азійських кварталів!)
    const scaffMesh = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(1.85, 4.4)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0x164e35,
          transparent: true,
          opacity: 0.72,
          roughness: 0.9,
          side: THREE.DoubleSide,
        })
      )
    );
    scaffMesh.position.set(3.35, 3.85, -3.52);
    this.contentGroup.add(scaffMesh);

    for (const bx of [2.5, 3.35, 4.15]) {
      const poleV = new THREE.CylinderGeometry(0.032, 0.035, 4.8, 6);
      poleV.translate(bx, 3.7, -3.48);
      bambooScaffoldGeos.push(poleV);
    }
    for (const by of [2.2, 3.4, 4.6, 5.8]) {
      const poleH = new THREE.CylinderGeometry(0.028, 0.028, 1.95, 6);
      poleH.rotateZ(Math.PI / 2);
      poleH.translate(3.35, by, -3.46);
      bambooScaffoldGeos.push(poleH);
    }

    // Перший поверх Чайнатауну: нічна локшинна з відкритим чаном, пластиковими червоними/синіми табуретками на тротуарі та газовим балоном!
    addB(warmWindowGeos, 3.1, 1.78, 0.10, -0.5, 1.28, -4.02);
    for (let ni = -1.5; ni <= 1.5; ni += 1) {
      addB(redPropGeos, 0.62, 0.52, 0.04, -0.5 + ni * 0.72, 1.98, -3.82, -0.10);
    }
    // Дешеві вуличні пластикові табуретки та складаний столик на тротуарі!
    addB(rustyIronGeos, 0.68, 0.56, 0.68, -1.65, 0.44, -3.05);
    for (const [sx, sz, arr] of [
      [-2.18, -3.05, redPropGeos],
      [-1.12, -2.98, bluePropGeos],
      [-1.62, -2.56, redPropGeos],
      [1.65, -3.35, redPropGeos],
    ] as const) {
      addB(arr, 0.28, 0.34, 0.28, sx, 0.32, sz, 0, sx);
    }

    // Потерті неонові та світлові вивіски Китаю / Підпільної Майстерні (з ефектом вигорілої лампи!)
    const hideoutSignTex = this.track(
      createWornSignTexture('改装车房 · UNDERGROUND WORKS', '#52f7dc', '#0b1418', true)
    );
    const hideoutSign = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(5.2, 0.52, 0.16)),
      this.track(new THREE.MeshBasicMaterial({ map: hideoutSignTex }))
    );
    hideoutSign.position.set(-7.3, 3.72, -3.88);
    this.contentGroup.add(hideoutSign);

    const vertPawnTex = this.track(
      createWornVerticalSignTexture('修车补胎', '24H', '#ff9d2e', '#1a120d')
    );
    const vertPawn = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.68, 2.75, 0.22)),
      this.track(new THREE.MeshBasicMaterial({ map: vertPawnTex }))
    );
    vertPawn.position.set(-2.95, 4.15, -3.52);
    this.contentGroup.add(vertPawn);

    const noodleSignTex = this.track(
      createWornSignTexture('重庆小面 · NIGHT MARKET NOODLES', '#fde047', '#3b1111', false)
    );
    const noodleSign = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(3.35, 0.54, 0.16)),
      this.track(new THREE.MeshBasicMaterial({ map: noodleSignTex }))
    );
    noodleSign.position.set(-0.45, 2.48, -3.88);
    this.contentGroup.add(noodleSign);

    // Матеріали стін із рельєфними картами облупленої цегли й патьоків дощу!
    const hideoutWallMaps = buildWeatheredWallMaps('#282524', 0.58);
    const chinaWallMaps = buildWeatheredWallMaps('#32363c', 0.32);
    this.track(hideoutWallMaps.map);
    this.track(hideoutWallMaps.normalMap);
    this.track(hideoutWallMaps.roughnessMap);
    this.track(chinaWallMaps.map);
    this.track(chinaWallMaps.normalMap);
    this.track(chinaWallMaps.roughnessMap);

    const brickWallMat = this.track(
      new THREE.MeshStandardMaterial({
        map: hideoutWallMaps.map,
        normalMap: hideoutWallMaps.normalMap,
        roughnessMap: hideoutWallMaps.roughnessMap,
        roughness: 0.92,
      })
    );
    const chinaWallMat = this.track(
      new THREE.MeshStandardMaterial({
        map: chinaWallMaps.map,
        normalMap: chinaWallMaps.normalMap,
        roughnessMap: chinaWallMaps.roughnessMap,
        roughness: 0.88,
      })
    );
    const rustyIronMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x3b3532, roughness: 0.68, metalness: 0.62 })
    );
    const redMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x8c1d1d, roughness: 0.62, metalness: 0.18 })
    );
    const blueMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x1e3a6e, roughness: 0.58, metalness: 0.25 })
    );
    const rubberMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x12151c, roughness: 0.90 })
    );
    const bambooMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x7c6842, roughness: 0.85 })
    );
    const fluorMat = this.track(new THREE.MeshBasicMaterial({ color: preset.garageFluorescentHex }));
    const warmWinTex = this.track(createGrittyInteriorWindowTexture());
    const warmMat = this.track(new THREE.MeshBasicMaterial({ map: warmWinTex }));

    this.addMergedBatch(brickWallGeos, brickWallMat);
    this.addMergedBatch(chinatownWallGeos, chinaWallMat);
    this.addMergedBatch(rustyIronGeos, rustyIronMat);
    this.addMergedBatch(redPropGeos, redMat);
    this.addMergedBatch(bluePropGeos, blueMat);
    this.addMergedBatch(tireRubberGeos, rubberMat);
    this.addMergedBatch(bambooScaffoldGeos, bambooMat);
    this.addMergedBatch(fluorTubeGeos, fluorMat, false);
    this.addMergedBatch(warmWindowGeos, warmMat, false);
  }

  private buildViaductContainerAndCables(styleId: ArtStyleId): void {
    const preset = ART_STYLE_PRESETS[styleId];

    // 1. ІРЖАВИЙ МОРСЬКИЙ КОНТЕЙНЕР HKG-40928 ПРАВОРУЧ БІЛЯ ПЕРЕЇЗДУ + СКЛАДСЬКІ ДЕРЕВА Й КАНЬЙОН!
    const contMaps = buildCorrugatedRustMaps('#23384e');
    this.track(contMaps.map);
    this.track(contMaps.normalMap);
    const contMat = this.track(
      new THREE.MeshStandardMaterial({
        map: contMaps.map,
        normalMap: contMaps.normalMap,
        roughness: 0.72,
        metalness: 0.45,
      })
    );
    const container = new THREE.Mesh(this.track(new THREE.BoxGeometry(5.6, 2.45, 2.35)), contMat);
    container.position.set(10.6, 1.38, -5.85);
    container.rotation.y = -0.24;
    container.castShadow = true;
    container.receiveShadow = true;
    this.contentGroup.add(container);

    // Другий верхній рудий іржавий контейнер зі зміщенням (як у портових доках Форсажу!)
    const contMapsTop = buildCorrugatedRustMaps('#5c281e');
    this.track(contMapsTop.map);
    this.track(contMapsTop.normalMap);
    const containerTop = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(5.6, 2.45, 2.35)),
      this.track(
        new THREE.MeshStandardMaterial({
          map: contMapsTop.map,
          normalMap: contMapsTop.normalMap,
          roughness: 0.76,
          metalness: 0.42,
        })
      )
    );
    containerTop.position.set(11.1, 3.82, -6.15);
    containerTop.rotation.y = -0.18;
    containerTop.castShadow = true;
    this.contentGroup.add(containerTop);

    // 2. Бетонна дворівнева естакада позаду + важкі жмути чорних азійських кабелів на стовпах!
    const concMaps = buildWeatheredWallMaps('#2a2d34', 0.08);
    this.track(concMaps.map);
    this.track(concMaps.normalMap);
    const concMat = this.track(
      new THREE.MeshStandardMaterial({
        map: concMaps.map,
        normalMap: concMaps.normalMap,
        roughness: 0.88,
      })
    );

    const viaductGeos: THREE.BufferGeometry[] = [];
    const poleGeos: THREE.BufferGeometry[] = [];
    const wireGeos: THREE.BufferGeometry[] = [];
    const bulbGeos: THREE.BufferGeometry[] = [];

    const deck = new THREE.BoxGeometry(48, 0.95, 4.0);
    deck.translate(0, 6.45, -11.2);
    viaductGeos.push(deck);
    const guard = new THREE.BoxGeometry(48, 0.62, 0.26);
    guard.translate(0, 7.18, -9.35);
    viaductGeos.push(guard);

    for (const px of [-12.2, 4.2, 15.2]) {
      const pier = new THREE.BoxGeometry(1.45, 6.4, 1.45);
      pier.translate(px, 3.2, -11.0);
      viaductGeos.push(pier);
    }

    // Щогли вуличних ліхтарів
    for (const lx of [-9.4, 0.4, 8.8]) {
      const p = new THREE.CylinderGeometry(0.06, 0.10, 4.6, 8);
      p.translate(lx, 2.35, -2.52);
      poleGeos.push(p);
      const arm = new THREE.BoxGeometry(0.07, 0.07, 1.1);
      arm.rotateX(0.18);
      arm.translate(lx, 4.62, -2.05);
      poleGeos.push(arm);
      const bulb = new THREE.BoxGeometry(0.24, 0.06, 0.36);
      bulb.translate(lx, 4.64, -1.55);
      bulbGeos.push(bulb);
    }

    // Густе плетиво 6 провислих кабелів на бетонних стовпах (фірмовий силует вулиць Китаю та Азії!)
    const utilXs = [-12.0, -3.1, 4.6, 13.8];
    for (const ux of utilXs) {
      const up = new THREE.CylinderGeometry(0.10, 0.15, 7.6, 8);
      up.translate(ux, 3.8, -3.18);
      viaductGeos.push(up);
      for (const cy of [6.1, 6.9]) {
        const arm = new THREE.BoxGeometry(0.09, 0.09, 1.45);
        arm.translate(ux, cy, -3.18);
        poleGeos.push(arm);
      }
    }
    for (let seg = 0; seg < utilXs.length - 1; seg++) {
      const x0 = utilXs[seg];
      const x1 = utilXs[seg + 1];
      for (const [wy, wz, sag] of [
        [6.92, -2.65, 0.38],
        [6.90, -3.05, 0.46],
        [6.88, -3.55, 0.42],
        [6.12, -2.80, 0.58],
        [6.08, -3.35, 0.66],
      ]) {
        const pts: THREE.Vector3[] = [];
        for (let s = 0; s <= 10; s++) {
          const t = s / 10;
          pts.push(new THREE.Vector3(x0 + (x1 - x0) * t, wy - Math.sin(t * Math.PI) * sag, wz));
        }
        wireGeos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.016, 4, false));
      }
    }

    const poleMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.65, metalness: 0.60 })
    );
    const wireMat = this.track(new THREE.MeshBasicMaterial({ color: 0x06080c }));
    const bulbMat = this.track(new THREE.MeshBasicMaterial({ color: preset.lanternHex }));

    this.addMergedBatch(viaductGeos, concMat, true);
    this.addMergedBatch(poleGeos, poleMat, true);
    this.addMergedBatch(wireGeos, wireMat, false);
    this.addMergedBatch(bulbGeos, bulbMat, false);
  }

  private buildFiveBattleCarLineup(styleId: ArtStyleId): void {
    this.slots = [];
    this.carGroups = [];
    const preset = ART_STYLE_PRESETS[styleId];

    const configs: Array<{
      x: number;
      z: number;
      yaw: number;
      tuning: TuningConfig;
    }> = [
      {
        x: -7.95,
        z: 1.55,
        yaw: Math.PI - 0.56,
        tuning: {
          carIndex: 0, // Hachi-Roku 86
          engineLevel: 3,
          aeroStage: 1,
          suspension: 'stance',
          paintIndex: 3,
          neonIndex: 0,
          rimIndex: 0,
          liveryIndex: 1,
        },
      },
      {
        x: -3.95,
        z: 0.92,
        yaw: Math.PI - 0.50,
        tuning: {
          carIndex: 1, // Tokyo Silvia S15
          engineLevel: 4,
          aeroStage: 3,
          suspension: 'stance',
          paintIndex: 0,
          neonIndex: 1,
          rimIndex: 0,
          liveryIndex: 2,
        },
      },
      {
        x: 0.05,
        z: 0.58,
        yaw: Math.PI - 0.44,
        tuning: {
          carIndex: 2, // Dom's Charger 70
          engineLevel: 5,
          aeroStage: 1,
          suspension: 'street',
          paintIndex: 4,
          neonIndex: 5,
          rimIndex: 1,
          liveryIndex: 0,
        },
      },
      {
        x: 4.15,
        z: 0.92,
        yaw: Math.PI - 0.38,
        tuning: {
          carIndex: 3, // Baja Raid 4x4
          engineLevel: 4,
          aeroStage: 2,
          suspension: 'rally',
          paintIndex: 7,
          neonIndex: 2,
          rimIndex: 0,
          liveryIndex: 0,
        },
      },
      {
        x: 8.15,
        z: 1.55,
        yaw: Math.PI - 0.32,
        tuning: {
          carIndex: 4, // Skyline GT-34
          engineLevel: 5,
          aeroStage: 3,
          suspension: 'stance',
          paintIndex: 1,
          neonIndex: 1,
          rimIndex: 1,
          liveryIndex: 3,
        },
      },
    ];

    const shadowTex = this.track(createCarContactShadowTexture());
    const shadowMat = this.track(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      })
    );

    const beamTex = this.track(createSoftVolumetricHeadlightTexture());
    const beamMat = this.track(
      new THREE.MeshBasicMaterial({
        map: beamTex,
        color: styleId === 'se7en_grunge' ? 0xffd591 : 0xcffafe,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    const anamorphicTex = this.track(createAnamorphicStreakTexture());
    const underglowTex = this.track(createRadialGlowTexture('#ffffff'));

    for (const cfg of configs) {
      const spec = CAR_CATALOG[cfg.tuning.carIndex];
      const neon = NEON_PRESETS[cfg.tuning.neonIndex];
      const built = buildStyledCar(cfg.tuning, styleId);
      for (const d of built.disposables) {
        this.disposables.push(d);
      }

      const carGroup = new THREE.Group();
      for (const bm of built.bodyMeshes) {
        carGroup.add(bm);
      }
      built.wheelFL.rotation.y = 0.28;
      built.wheelFR.rotation.y = 0.28;
      carGroup.add(built.wheelFL, built.wheelFR, built.wheelRL, built.wheelRR);

      const sh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.5, 5.2)), shadowMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.018;
      sh.scale.set(spec.width / 1.85, spec.length / 4.6, 1);
      carGroup.add(sh);

      if (preset.showUnderglow && neon.intensity > 0.01) {
        const ugMat = this.track(
          new THREE.MeshBasicMaterial({
            map: underglowTex,
            color: neon.hex,
            transparent: true,
            opacity: styleId === 'street_graphic' ? 0.38 : 0.30,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        const ug = new THREE.Mesh(
          this.track(new THREE.PlaneGeometry(spec.width * 1.42, spec.length * 1.05)),
          ugMat
        );
        ug.rotation.x = -Math.PI / 2;
        ug.position.y = 0.024;
        carGroup.add(ug);
      }

      const beam = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.8, 9.6)), beamMat);
      beam.rotation.x = -Math.PI / 2;
      beam.position.set(0, 0.026, -spec.length * 0.5 - 4.4);
      carGroup.add(beam);

      if (styleId === 'gritty_35mm' || styleId === 'street_graphic') {
        const flareMat = this.track(
          new THREE.MeshBasicMaterial({
            map: anamorphicTex,
            color: spec.id === 'charger' || spec.id === 'ae86' ? 0xffd580 : 0x7dd3fc,
            transparent: true,
            opacity: styleId === 'street_graphic' ? 0.72 : 0.50,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        const flare = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.5, 0.20)), flareMat);
        flare.position.set(0, 0.34, -spec.length * 0.5 - 0.12);
        flare.rotation.y = Math.PI;
        carGroup.add(flare);
      }

      carGroup.position.set(cfg.x, 0, cfg.z);
      carGroup.rotation.y = cfg.yaw + (this.showRearPose ? Math.PI : 0);
      this.contentGroup.add(carGroup);
      this.carGroups.push({ group: carGroup, baseYaw: cfg.yaw });

      this.slots.push({
        carIndex: cfg.tuning.carIndex,
        name: spec.name,
        vibeTag: spec.vibeTag,
        worldPos: new THREE.Vector3(cfg.x - 0.35, 0.08, cfg.z + spec.length * 0.48),
      });
    }
  }

  public get activeStyle(): ArtStyleId {
    return this.currentStyle;
  }
}

/* ================= ДОПОМІЖНІ ПОТЕРТІ ВИВІСКИ ТА ВІТРИНИ ================= */

function createAnamorphicStreakTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 32;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const hGrad = ctx.createLinearGradient(0, 0, W, 0);
  hGrad.addColorStop(0, 'rgba(255,255,255,0)');
  hGrad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  hGrad.addColorStop(0.5, 'rgba(255,255,255,1)');
  hGrad.addColorStop(0.65, 'rgba(255,255,255,0.45)');
  hGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 12, W, 8);

  const vGrad = ctx.createLinearGradient(0, 0, 0, H);
  vGrad.addColorStop(0, 'rgba(0,0,0,1)');
  vGrad.addColorStop(0.5, 'rgba(0,0,0,0)');
  vGrad.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createGrittyInteriorWindowTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0, '#f5c276');
  grad.addColorStop(0.55, '#b86224');
  grad.addColorStop(1, '#2b160c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Жалюзі й бруд по краях старих вікон Чайнатауну
  ctx.fillStyle = 'rgba(18, 14, 12, 0.42)';
  for (let y = 0; y < S * 0.45; y += 8) {
    ctx.fillRect(0, y, S, 3);
  }
  ctx.fillStyle = '#141110';
  ctx.fillRect(0, Math.floor(S * 0.68), S, Math.floor(S * 0.32));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWornSignTexture(
  text: string,
  fg: string,
  bg: string,
  burntSpot: boolean
): THREE.CanvasTexture {
  const W = 512;
  const H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 3.5;
  ctx.strokeRect(3, 3, W - 6, H - 6);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(H * 0.35)}px sans-serif`;
  ctx.fillText(text, W * 0.5, H * 0.53);

  // Темна пляма перегорілої лампи всередині старого світлового короба й патьоки пилу!
  if (burntSpot) {
    const dead = ctx.createRadialGradient(W * 0.72, H * 0.5, 4, W * 0.72, H * 0.5, 58);
    dead.addColorStop(0, 'rgba(8, 10, 14, 0.78)');
    dead.addColorStop(1, 'rgba(8, 10, 14, 0)');
    ctx.fillStyle = dead;
    ctx.fillRect(0, 0, W, H);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWornVerticalSignTexture(
  kanji: string,
  sub: string,
  fg: string,
  bg: string
): THREE.CanvasTexture {
  const W = 128;
  const H = 384;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 5;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(W * 0.42)}px sans-serif`;
  Array.from(kanji).forEach((ch, idx) => {
    // Другий ієрогліф тьмяніший — ефект напівзгаслої неонової трубки!
    ctx.globalAlpha = idx === 2 ? 0.35 : 1.0;
    ctx.fillText(ch, W * 0.5, H * (0.16 + idx * 0.18));
  });
  ctx.globalAlpha = 1.0;
  ctx.font = `bold ${Math.floor(W * 0.20)}px sans-serif`;
  ctx.fillText(sub, W * 0.5, H * 0.90);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
