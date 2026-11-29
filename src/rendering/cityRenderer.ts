import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { CityDistrictLayout, ParkedVoxelCar } from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { createWetAsphaltMaterial, RoadShaderUniforms } from './asphaltShader';
import { createSoftVolumetricHeadlightTexture } from './carMesh';

/**
 * Ультра-оптимізований рендерер міського району (~14 Draw Calls замість ~2150!):
 * - Усі тротуари, бордюри, стіни, шви дахів, стовпчики ліхтарів, плафони, світлові плями
 *   та припарковані авто злиті в єдині статичні BufferGeometry (mergeGeometries) або InstancedMesh!
 * - ~1880 піксельних вікон малюються за 1 виклик InstancedMesh!
 * - Матриці конусів оновлюються на GPU лише тоді, коли конуси реально рухаються (dirtyMatrices).
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  public roadUniforms: RoadShaderUniforms;
  private sidewalkMat: THREE.MeshStandardMaterial;
  private coneInstanced: THREE.InstancedMesh;
  private barrierInstanced: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    const totalSize = layout.halfExtent * 2 + 40;
    const { material: roadMat, uniforms } = createWetAsphaltMaterial(
      initialWeather,
      layout.cellPitch,
      layout.roadWidth,
      totalSize
    );
    this.roadUniforms = uniforms;

    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(totalSize, totalSize), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    const sidewalkTex = createPixelSidewalkTexture();
    sidewalkTex.wrapS = THREE.RepeatWrapping;
    sidewalkTex.wrapT = THREE.RepeatWrapping;
    sidewalkTex.repeat.set(4, 4);

    const roofTex = createPixelRoofTexture();
    roofTex.wrapS = THREE.RepeatWrapping;
    roofTex.wrapT = THREE.RepeatWrapping;
    roofTex.repeat.set(2, 2);

    this.sidewalkMat = new THREE.MeshStandardMaterial({
      color: initialWeather.sidewalkColor,
      map: sidewalkTex,
      roughness: 0.80,
      metalness: 0.04,
    });

    const curbRimMat = new THREE.MeshStandardMaterial({ color: 0x2c3447, roughness: 0.72 });
    const darkFacadeMat = new THREE.MeshStandardMaterial({ color: 0x101420, roughness: 0.9, metalness: 0.05 });
    const roofSeamMat = new THREE.MeshStandardMaterial({ color: 0x121724, roughness: 0.88 });

    const curbGeos: THREE.BufferGeometry[] = [];
    const sidewalkGeos: THREE.BufferGeometry[] = [];
    const wallGeos: THREE.BufferGeometry[] = [];
    const darkDetailGeos: THREE.BufferGeometry[] = [];

    // Збираємо матриці та кольори усіх піксельних вікон в один масив для 1 InstancedMesh!
    const winTransforms: { mat: THREE.Matrix4; color: number }[] = [];
    const tmpObj = new THREE.Object3D();

    // Дахи через 1 InstancedMesh із по-екземплярним відтінком
    const roofBaseGeo = new THREE.BoxGeometry(1, 0.26, 1);
    const roofInstMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: roofTex,
      roughness: 0.76,
      metalness: 0.06,
    });
    const roofInstanced = new THREE.InstancedMesh(roofBaseGeo, roofInstMat, layout.buildings.length);

    for (let bi = 0; bi < layout.buildings.length; bi++) {
      const b = layout.buildings[bi];
      const swW = b.sidewalkMaxX - b.sidewalkMinX;
      const swD = b.sidewalkMaxZ - b.sidewalkMinZ;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;

      const cg = new THREE.BoxGeometry(swW + 0.22, 0.20, swD + 0.22);
      cg.translate(cx, 0.10, cz);
      curbGeos.push(cg);

      const sg = new THREE.BoxGeometry(swW, 0.26, swD);
      sg.translate(cx, 0.13, cz);
      sidewalkGeos.push(sg);

      const bw = b.maxX - b.minX;
      const bd = b.maxZ - b.minZ;
      const wg = new THREE.BoxGeometry(bw, b.height, bd);
      wg.translate(cx, b.height * 0.5 + 0.26, cz);
      wallGeos.push(wg);

      const roofTopY = b.height + 0.26;
      tmpObj.position.set(cx, roofTopY + 0.13, cz);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(bw + 0.12, 1, bd + 0.12);
      tmpObj.updateMatrix();
      roofInstanced.setMatrixAt(bi, tmpObj.matrix);
      roofInstanced.setColorAt(bi, new THREE.Color(b.roofTint));

      for (const zOff of [-bd * 0.18, bd * 0.22]) {
        const seam = new THREE.BoxGeometry(bw + 0.14, 0.08, 0.32);
        seam.translate(cx, roofTopY + 0.28, cz + zOff);
        darkDetailGeos.push(seam);
      }
      const hatch = new THREE.BoxGeometry(2.4, 0.16, 0.65);
      hatch.translate(cx + 2.2, roofTopY + 0.30, cz);
      darkDetailGeos.push(hatch);

      // Записуємо вікна у спільний список інстансів
      const rows = 3;
      const cols = Math.floor((bw - 1.8) / 1.55);
      tmpObj.scale.set(1, 1, 1);

      for (let r = 0; r < rows; r++) {
        const wy = 1.05 + r * 1.42;
        for (let c = 0; c < cols; c++) {
          const hash = ((bi * 37 + r * 19 + c * 13) * 2654435761) >>> 0;
          if ((hash % 10) < 3) continue;
          const mPick = hash % 7;
          const winHex = mPick === 0 ? 0xffe9ba : mPick < 3 ? 0x8f6632 : 0xf7c365;
          const ox = -((cols - 1) * 1.55) * 0.5 + c * 1.55;

          // Південний фасад (головний видимий у косокутній камері) + бокові/північний
          const faces: [number, number, number, number][] = [
            [cx + ox, wy, b.maxZ + 0.05, 0],
            [cx + ox, wy, b.minZ - 0.05, Math.PI],
            [b.maxX + 0.05, wy, cz + ox, Math.PI / 2],
            [b.minX - 0.05, wy, cz + ox, -Math.PI / 2],
          ];
          for (const [fx, fy, fz, ry] of faces) {
            tmpObj.position.set(fx, fy, fz);
            tmpObj.rotation.set(0, ry, 0);
            tmpObj.updateMatrix();
            winTransforms.push({ mat: tmpObj.matrix.clone(), color: winHex });
          }
        }
      }
    }

    roofInstanced.instanceMatrix.needsUpdate = true;
    if (roofInstanced.instanceColor) roofInstanced.instanceColor.needsUpdate = true;
    this.group.add(roofInstanced);

    // 1 InstancedMesh для усіх ~1880 вікон району!
    const winGeo = new THREE.PlaneGeometry(0.95, 1.18);
    const winMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const winInstanced = new THREE.InstancedMesh(winGeo, winMat, Math.max(1, winTransforms.length));
    const tmpCol = new THREE.Color();
    for (let i = 0; i < winTransforms.length; i++) {
      winInstanced.setMatrixAt(i, winTransforms[i].mat);
      tmpCol.setHex(winTransforms[i].color);
      winInstanced.setColorAt(i, tmpCol);
    }
    winInstanced.instanceMatrix.needsUpdate = true;
    if (winInstanced.instanceColor) winInstanced.instanceColor.needsUpdate = true;
    this.group.add(winInstanced);

    // Вуличні ліхтарі: стовпчики в darkDetailGeos, плафони в lanternGeos, світлові плями в poolGeos (без важких PointLight!)
    const lanternGeos: THREE.BufferGeometry[] = [];
    const poolGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < layout.buildings.length; i++) {
      const b = layout.buildings[i];
      const corners: [number, number][] = [
        [b.sidewalkMaxX - 0.7, b.sidewalkMaxZ - 0.7],
        [b.sidewalkMinX + 0.7, b.sidewalkMinZ + 0.7],
      ];
      for (const [lx, lz] of corners) {
        const post = new THREE.BoxGeometry(0.20, 2.75, 0.20);
        post.translate(lx, 1.50, lz);
        darkDetailGeos.push(post);

        const lantern = new THREE.BoxGeometry(0.46, 0.46, 0.46);
        lantern.translate(lx, 3.05, lz);
        lanternGeos.push(lantern);

        const pool = new THREE.PlaneGeometry(11.5, 11.5);
        pool.rotateX(-Math.PI / 2);
        pool.translate(lx, 0.028, lz);
        poolGeos.push(pool);
      }
    }

    // Периметр району доклеюємо у wallGeos + окрема смуга
    const h = layout.halfExtent;
    const len = h * 2 + 2;
    const stripeGeos: THREE.BufferGeometry[] = [];
    const walls: [number, number, number, number][] = [
      [0, -h - 0.6, len, 1.2],
      [0, h + 0.6, len, 1.2],
      [-h - 0.6, 0, 1.2, len],
      [h + 0.6, 0, 1.2, len],
    ];
    for (const [wx, wz, sx, sz] of walls) {
      const wg = new THREE.BoxGeometry(sx, 1.3, sz);
      wg.translate(wx, 0.65, wz);
      wallGeos.push(wg);

      const st = new THREE.BoxGeometry(sx * 0.99, 0.14, sz * 0.99);
      st.translate(wx, 1.05, wz);
      stripeGeos.push(st);
    }

    // Збираємо злиті статичні меші (1 draw call на кожен матеріал!)
    const mergedCurbs = new THREE.Mesh(mergeGeometries(curbGeos), curbRimMat);
    this.group.add(mergedCurbs);

    const mergedSidewalks = new THREE.Mesh(mergeGeometries(sidewalkGeos), this.sidewalkMat);
    mergedSidewalks.receiveShadow = true;
    this.group.add(mergedSidewalks);

    const mergedWalls = new THREE.Mesh(mergeGeometries(wallGeos), darkFacadeMat);
    mergedWalls.castShadow = true;
    mergedWalls.receiveShadow = true;
    this.group.add(mergedWalls);

    const mergedDarkDetails = new THREE.Mesh(mergeGeometries(darkDetailGeos), roofSeamMat);
    this.group.add(mergedDarkDetails);

    const mergedLanterns = new THREE.Mesh(
      mergeGeometries(lanternGeos),
      new THREE.MeshBasicMaterial({ color: 0xffe6a3 })
    );
    this.group.add(mergedLanterns);

    const mergedPools = new THREE.Mesh(
      mergeGeometries(poolGeos),
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ffca7a'),
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.group.add(mergedPools);

    const mergedStripes = new THREE.Mesh(
      mergeGeometries(stripeGeos),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    );
    this.group.add(mergedStripes);

    // Злиті припарковані воксельні авто + Токійський неон та дерева сакури!
    this.buildBatchedParkedCars(layout.parkedCars);
    this.buildTokyoAtmosphereBatch(layout);

    // Воксельні конуси та бар'єри
    const coneCount = propsSystem.props.filter((p) => p.kind === 'cone').length;
    const barrierCount = propsSystem.props.filter((p) => p.kind === 'barrier').length;

    const coneGeo = new THREE.ConeGeometry(0.38, 0.78, 4);
    coneGeo.translate(0, 0.39, 0);
    const coneMat = new THREE.MeshStandardMaterial({
      color: 0xeb5628,
      emissive: 0x4a1604,
      roughness: 0.6,
      flatShading: true,
    });
    this.coneInstanced = new THREE.InstancedMesh(coneGeo, coneMat, Math.max(1, coneCount));
    this.coneInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.coneInstanced);

    const barGeo = new THREE.BoxGeometry(1.45, 0.68, 0.42);
    barGeo.translate(0, 0.34, 0);
    const barMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0x3b1504,
      roughness: 0.6,
    });
    this.barrierInstanced = new THREE.InstancedMesh(barGeo, barMat, Math.max(1, barrierCount));
    this.barrierInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.barrierInstanced);

    propsSystem.dirtyMatrices = true;
    this.syncProps(propsSystem);
  }

  private buildBatchedParkedCars(cars: ParkedVoxelCar[]): void {
    if (cars.length === 0) return;

    const chassisInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.06, 0.68, 3.16),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.06 }),
      cars.length
    );
    chassisInst.castShadow = true;

    const roofInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.68, 0.14, 1.18),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.06 }),
      cars.length
    );

    const darkGeos: THREE.BufferGeometry[] = [];
    const headGeos: THREE.BufferGeometry[] = [];
    const tailGeos: THREE.BufferGeometry[] = [];
    const beamGeos: THREE.BufferGeometry[] = [];
    const pinkGeos: THREE.BufferGeometry[] = [];

    const m4 = new THREE.Matrix4();
    const rotM = new THREE.Matrix4();
    const col = new THREE.Color();

    for (let i = 0; i < cars.length; i++) {
      const pc = cars[i];
      col.setHex(pc.bodyColor);
      rotM.makeRotationY(pc.yaw);

      this.dummy.position.set(pc.x, 0.50, pc.z);
      this.dummy.rotation.set(0, pc.yaw, 0);
      this.dummy.updateMatrix();
      chassisInst.setMatrixAt(i, this.dummy.matrix);
      chassisInst.setColorAt(i, col);

      const sinY = Math.sin(pc.yaw);
      const cosY = Math.cos(pc.yaw);
      const toWorld = (lx: number, ly: number, lz: number) => ({
        wx: pc.x + lx * cosY + lz * sinY,
        wy: ly,
        wz: pc.z - lx * sinY + lz * cosY,
      });

      const rp = toWorld(0, 1.32, 0.18);
      this.dummy.position.set(rp.wx, rp.wy, rp.wz);
      this.dummy.updateMatrix();
      roofInst.setMatrixAt(i, this.dummy.matrix);
      roofInst.setColorAt(i, col);

      const addTransformedBox = (target: THREE.BufferGeometry[], sx: number, sy: number, sz: number, lx: number, ly: number, lz: number) => {
        const g = new THREE.BoxGeometry(sx, sy, sz);
        const wp = toWorld(lx, ly, lz);
        m4.copy(rotM).setPosition(wp.wx, wp.wy, wp.wz);
        g.applyMatrix4(m4);
        target.push(g);
      };

      addTransformedBox(darkGeos, 1.78, 0.50, 1.62, 0, 1.04, 0.14);
      addTransformedBox(darkGeos, 0.75, 0.08, 0.30, 0, 0.83, -0.92);

      if (pc.lightsOn) {
        addTransformedBox(headGeos, 0.40, 0.18, 0.10, -0.60, 0.54, -1.58);
        addTransformedBox(headGeos, 0.40, 0.18, 0.10, 0.60, 0.54, -1.58);
        addTransformedBox(tailGeos, 0.44, 0.18, 0.10, -0.58, 0.56, 1.58);
        addTransformedBox(tailGeos, 0.44, 0.18, 0.10, 0.58, 0.56, 1.58);

        const bg = new THREE.PlaneGeometry(13.0, 16.5);
        bg.rotateX(-Math.PI / 2);
        const bwp = toWorld(0, 0.032, -9.2);
        m4.copy(rotM).setPosition(bwp.wx, bwp.wy, bwp.wz);
        bg.applyMatrix4(m4);
        beamGeos.push(bg);

        const pg = new THREE.PlaneGeometry(8.2, 8.2);
        pg.rotateX(-Math.PI / 2);
        const pwp = toWorld(0, 0.03, 3.2);
        m4.copy(rotM).setPosition(pwp.wx, pwp.wy, pwp.wz);
        pg.applyMatrix4(m4);
        pinkGeos.push(pg);
      }
    }

    chassisInst.instanceMatrix.needsUpdate = true;
    if (chassisInst.instanceColor) chassisInst.instanceColor.needsUpdate = true;
    roofInst.instanceMatrix.needsUpdate = true;
    if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;
    this.group.add(chassisInst);
    this.group.add(roofInst);

    this.group.add(new THREE.Mesh(mergeGeometries(darkGeos), new THREE.MeshStandardMaterial({ color: 0x131724, roughness: 0.8 })));
    if (headGeos.length > 0) {
      this.group.add(new THREE.Mesh(mergeGeometries(headGeos), new THREE.MeshBasicMaterial({ color: 0xeef7ff })));
      this.group.add(new THREE.Mesh(mergeGeometries(tailGeos), new THREE.MeshBasicMaterial({ color: 0xff3d77 })));
      this.group.add(
        new THREE.Mesh(
          mergeGeometries(beamGeos),
          new THREE.MeshBasicMaterial({
            map: createSoftVolumetricHeadlightTexture(),
            transparent: true,
            opacity: 0.48,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
      );
      this.group.add(
        new THREE.Mesh(
          mergeGeometries(pinkGeos),
          new THREE.MeshBasicMaterial({
            map: createRadialGlowTexture('#ff3d77'),
            transparent: true,
            opacity: 0.34,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
      );
    }
  }

  private buildTokyoAtmosphereBatch(layout: CityDistrictLayout): void {
    // 1. Вертикальні японські неонові вивіски на кутах будівель (1 InstancedMesh!)
    const signPositions: { x: number; y: number; z: number; hex: number; sx: number; sy: number; sz: number }[] = [];
    const neonSignColors = [0x22d3ee, 0xf43f5e, 0xfbbf24, 0xc084fc, 0x38bdf8];

    // 2. Квітучі дерева сакури вздовж тротуарів (1 злитий стовбур + 1 InstancedMesh крон!)
    const trunkGeos: THREE.BufferGeometry[] = [];
    const canopyTransforms: { x: number; y: number; z: number; s: number; hex: number }[] = [];
    const sakuraPalette = [0xf9a8d4, 0xf472b6, 0xfbcfe8];

    for (let i = 0; i < layout.buildings.length; i++) {
      const b = layout.buildings[i];
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;

      // Вертикальні неонові лайтбокси на фасадах у стилі Shibuya / Shinjuku
      signPositions.push({
        x: b.maxX + 0.14,
        y: 2.55,
        z: b.maxZ - 2.2,
        hex: neonSignColors[i % neonSignColors.length],
        sx: 0.22,
        sy: 2.35,
        sz: 0.62,
      });
      signPositions.push({
        x: b.minX - 0.14,
        y: 2.35,
        z: b.maxZ - 3.6,
        hex: neonSignColors[(i + 2) % neonSignColors.length],
        sx: 0.22,
        sy: 1.95,
        sz: 0.56,
      });

      // Акуратні дерева сакури посередині тротуарів (не заважають дрифту по дорозі!)
      const treeSpots: [number, number][] = [
        [b.sidewalkMaxX - 1.15, cz],
        [cx, b.sidewalkMaxZ - 1.15],
      ];
      for (let ti = 0; ti < treeSpots.length; ti++) {
        const [tx, tz] = treeSpots[ti];
        const tg = new THREE.BoxGeometry(0.32, 1.95, 0.32);
        tg.translate(tx, 1.05, tz);
        trunkGeos.push(tg);

        const cHex = sakuraPalette[(i + ti) % sakuraPalette.length];
        canopyTransforms.push({ x: tx, y: 2.55, z: tz, s: 1.85, hex: cHex });
        canopyTransforms.push({ x: tx + 0.45, y: 2.25, z: tz + 0.35, s: 1.25, hex: cHex });
        canopyTransforms.push({ x: tx - 0.42, y: 2.32, z: tz - 0.30, s: 1.30, hex: cHex });
      }
    }

    const signGeo = new THREE.BoxGeometry(1, 1, 1);
    const signInst = new THREE.InstancedMesh(
      signGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      signPositions.length
    );
    const col = new THREE.Color();
    for (let i = 0; i < signPositions.length; i++) {
      const s = signPositions[i];
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(s.sx, s.sy, s.sz);
      this.dummy.updateMatrix();
      signInst.setMatrixAt(i, this.dummy.matrix);
      col.setHex(s.hex);
      signInst.setColorAt(i, col);
    }
    signInst.instanceMatrix.needsUpdate = true;
    if (signInst.instanceColor) signInst.instanceColor.needsUpdate = true;
    this.group.add(signInst);

    this.group.add(
      new THREE.Mesh(
        mergeGeometries(trunkGeos),
        new THREE.MeshStandardMaterial({ color: 0x2c2024, roughness: 0.9 })
      )
    );

    const canopyGeo = new THREE.BoxGeometry(1, 0.82, 1);
    const canopyInst = new THREE.InstancedMesh(
      canopyGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, emissive: 0x2a0f1d }),
      canopyTransforms.length
    );
    for (let i = 0; i < canopyTransforms.length; i++) {
      const c = canopyTransforms[i];
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(0, (i * 0.6) % 1.5, 0);
      this.dummy.scale.set(c.s, 1, c.s);
      this.dummy.updateMatrix();
      canopyInst.setMatrixAt(i, this.dummy.matrix);
      col.setHex(c.hex);
      canopyInst.setColorAt(i, col);
    }
    canopyInst.instanceMatrix.needsUpdate = true;
    if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
    this.group.add(canopyInst);
    this.dummy.scale.set(1, 1, 1);
  }

  applyWeather(weather: WeatherPreset): void {
    this.roadUniforms.uPuddleCoverage.value = weather.puddleCoverage;
    this.roadUniforms.uWetness.value = weather.wetness;
    this.roadUniforms.uIceMode.value = weather.isIceMode ? 1.0 : 0.0;
    this.roadUniforms.uRainIntensity.value = weather.precipitation === 'rain' ? 1.0 : 0.0;
    this.roadUniforms.uDryColor.value.setRGB(...weather.asphaltDryColor);
    this.roadUniforms.uWetColor.value.setRGB(...weather.asphaltWetColor);
    this.sidewalkMat.color.setHex(weather.sidewalkColor);
  }

  syncProps(propsSystem: PropsPhysicsSystem): void {
    if (!propsSystem.dirtyMatrices) return;
    propsSystem.dirtyMatrices = false;

    let ci = 0;
    let bi = 0;
    for (let i = 0; i < propsSystem.props.length; i++) {
      const p = propsSystem.props[i];
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rx, p.ry, p.rz);
      this.dummy.updateMatrix();

      if (p.kind === 'cone') {
        this.coneInstanced.setMatrixAt(ci++, this.dummy.matrix);
      } else {
        this.barrierInstanced.setMatrixAt(bi++, this.dummy.matrix);
      }
    }
    this.coneInstanced.instanceMatrix.needsUpdate = true;
    this.barrierInstanced.instanceMatrix.needsUpdate = true;
  }

  updateTimeAndCar(
    elapsed: number,
    carX: number,
    carZ: number,
    carYaw: number,
    neonHex = 0x000000,
    neonStrength = 0
  ): void {
    this.roadUniforms.uTime.value = elapsed;
    this.roadUniforms.uCarPos.value.set(carX, carZ);
    this.roadUniforms.uCarFwd.value.set(-Math.sin(carYaw), -Math.cos(carYaw));
    this.roadUniforms.uNeonColor.value.setHex(neonHex);
    this.roadUniforms.uNeonStrength.value = neonStrength;
  }
}

export function createRadialGlowTexture(hexColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, hexColor);
  grad.addColorStop(0.38, hexColor + '55');
  grad.addColorStop(1, '#00000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createPixelSidewalkTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#d4dced';
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = '#aeb9cf';
  ctx.fillRect(0, 0, 32, 1);
  ctx.fillRect(0, 0, 1, 32);
  ctx.fillRect(16, 0, 1, 32);
  ctx.fillRect(0, 16, 32, 1);
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function createPixelRoofTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#d8e0f0';
  ctx.fillRect(0, 0, 32, 32);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#c4cee3' : '#e4ecfc';
    ctx.fillRect((i * 7) % 32, (i * 13) % 32, 1, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
