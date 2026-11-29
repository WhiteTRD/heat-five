import * as THREE from 'three';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { CityDistrictLayout, ParkedVoxelCar } from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { createWetAsphaltMaterial, RoadShaderUniforms } from './asphaltShader';
import { createSoftVolumetricHeadlightTexture } from './carMesh';

export class CityDistrictRenderer {
  public group = new THREE.Group();
  public roadUniforms: RoadShaderUniforms;
  private sidewalkMat: THREE.MeshStandardMaterial;
  private streetLights: THREE.PointLight[] = [];
  private coneInstanced: THREE.InstancedMesh;
  private barrierInstanced: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    // 1. Піксельний асфальт і калюжі
    const { material: roadMat, uniforms } = createWetAsphaltMaterial(
      initialWeather,
      layout.cellPitch,
      layout.roadWidth
    );
    this.roadUniforms = uniforms;

    const totalSize = layout.halfExtent * 2 + 40;
    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(totalSize, totalSize), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    // 2. Піксельні текстури тротуарів і секційних дахів з NearestFilter!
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

    const curbRimMat = new THREE.MeshStandardMaterial({
      color: 0x2c3447,
      roughness: 0.72,
    });

    // Глибоко-темний фасад під дахом для максимального контрасту піксельних вікон (як у @fuzzwaa!)
    const darkFacadeMat = new THREE.MeshStandardMaterial({
      color: 0x101420,
      roughness: 0.9,
      metalness: 0.05,
    });

    const roofSeamMat = new THREE.MeshStandardMaterial({
      color: 0x161b29,
      roughness: 0.85,
    });

    const winGoldMat = new THREE.MeshBasicMaterial({ color: 0xf7c365 });
    const winCreamMat = new THREE.MeshBasicMaterial({ color: 0xffe9ba });
    const winDimAmberMat = new THREE.MeshBasicMaterial({ color: 0x8f6632 });

    for (let bi = 0; bi < layout.buildings.length; bi++) {
      const b = layout.buildings[bi];
      const swW = b.sidewalkMaxX - b.sidewalkMinX;
      const swD = b.sidewalkMaxZ - b.sidewalkMinZ;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;

      // Тротуар із темним бордюром (дає чіткий 1px перепад глибини у VoxelPixelPass!)
      const curbRim = new THREE.Mesh(new THREE.BoxGeometry(swW + 0.22, 0.20, swD + 0.22), curbRimMat);
      curbRim.position.set(cx, 0.10, cz);
      this.group.add(curbRim);

      const swMesh = new THREE.Mesh(new THREE.BoxGeometry(swW, 0.26, swD), this.sidewalkMat);
      swMesh.position.set(cx, 0.13, cz);
      swMesh.receiveShadow = true;
      this.group.add(swMesh);

      // Темні стіни будівлі + плоский сланцевий дах зверху (точно як у @fuzzwaa!)
      const bw = b.maxX - b.minX;
      const bd = b.maxZ - b.minZ;
      const wallBox = new THREE.Mesh(new THREE.BoxGeometry(bw, b.height, bd), darkFacadeMat);
      wallBox.position.set(cx, b.height * 0.5 + 0.26, cz);
      wallBox.castShadow = true;
      wallBox.receiveShadow = true;
      this.group.add(wallBox);

      const roofCapMat = new THREE.MeshStandardMaterial({
        color: b.roofTint,
        map: roofTex,
        roughness: 0.76,
        metalness: 0.06,
      });
      const roofTopY = b.height + 0.26;
      const roofPlate = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.12, 0.26, bd + 0.12), roofCapMat);
      roofPlate.position.set(cx, roofTopY + 0.13, cz);
      this.group.add(roofPlate);

      // Чорні горизонтальні шви між секціями даху + дрібні люки (як справа на скріншоті @fuzzwaa!)
      for (const zOff of [-bd * 0.18, bd * 0.22]) {
        const seam = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.14, 0.08, 0.32), roofSeamMat);
        seam.position.set(cx, roofTopY + 0.28, cz + zOff);
        this.group.add(seam);
      }
      const hatch = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 0.65), roofSeamMat);
      hatch.position.set(cx + 2.2, roofTopY + 0.30, cz);
      this.group.add(hatch);

      // 2–3 ряди виразних піксельних прямокутних вікон (з компенсацією ракурсу 22°, щоб вікна були пухкими пікселями як у @fuzzwaa!)
      const rows = 3;
      const cols = Math.floor((bw - 1.8) / 1.55);
      const winGeo = new THREE.PlaneGeometry(0.95, 1.18);

      for (let r = 0; r < rows; r++) {
        const wy = 1.05 + r * 1.42;
        for (let c = 0; c < cols; c++) {
          const hash = ((bi * 37 + r * 19 + c * 13) * 2654435761) >>> 0;
          if ((hash % 10) < 3) continue; // темні вимкнені вікна чергуються зі світлими!
          const mPick = hash % 7;
          const wMat = mPick === 0 ? winCreamMat : mPick < 3 ? winDimAmberMat : winGoldMat;
          const ox = -((cols - 1) * 1.55) * 0.5 + c * 1.55;

          const wSouth = new THREE.Mesh(winGeo, wMat);
          wSouth.position.set(cx + ox, wy, b.maxZ + 0.05);
          this.group.add(wSouth);

          const wNorth = new THREE.Mesh(winGeo, wMat);
          wNorth.position.set(cx + ox, wy, b.minZ - 0.05);
          wNorth.rotation.y = Math.PI;
          this.group.add(wNorth);

          const wEast = new THREE.Mesh(winGeo, wMat);
          wEast.position.set(b.maxX + 0.05, wy, cz + ox);
          wEast.rotation.y = Math.PI / 2;
          this.group.add(wEast);

          const wWest = new THREE.Mesh(winGeo, wMat);
          wWest.position.set(b.minX - 0.05, wy, cz + ox);
          wWest.rotation.y = -Math.PI / 2;
          this.group.add(wWest);
        }
      }
    }

    // 3. Тонкі чорні піксельні стовпчики ліхтарів із теплим квадратним плафоном (як у @fuzzwaa!)
    this.buildPixelStreetLamps(layout, initialWeather);

    // 4. Припарковані біля узбіччя сині/бордові воксельні машини з фарами й рожевими стопами
    this.buildParkedVoxelCars(layout.parkedCars);

    // 5. Периметр району
    this.buildPerimeterWalls(layout);

    // 6. Воксельні 4-гранні помаранчеві конуси та бар'єри (InstancedMesh)
    const coneCount = propsSystem.props.filter((p) => p.kind === 'cone').length;
    const barrierCount = propsSystem.props.filter((p) => p.kind === 'barrier').length;

    const coneGeo = new THREE.ConeGeometry(0.38, 0.78, 4); // 4 грані = справжній воксельний пірамідальний конус!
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

    this.syncProps(propsSystem);
  }

  private buildPixelStreetLamps(layout: CityDistrictLayout, weather: WeatherPreset): void {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x0b0e17, roughness: 0.9 });
    const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffe6a3 });
    const glowTex = createRadialGlowTexture('#ffca7a');
    const poolMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.44,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < layout.buildings.length; i++) {
      const b = layout.buildings[i];
      const corners: [number, number][] = [
        [b.sidewalkMaxX - 0.7, b.sidewalkMaxZ - 0.7],
        [b.sidewalkMinX + 0.7, b.sidewalkMinZ + 0.7],
      ];

      for (let li = 0; li < corners.length; li++) {
        const [lx, lz] = corners[li];

        // Тонкий чорний вертикальний піксельний стовпчик + квадратний плафон зверху (1-в-1 як у @fuzzwaa!)
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.20, 2.75, 0.20), postMat);
        post.position.set(lx, 1.50, lz);
        post.castShadow = true;
        this.group.add(post);

        const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), lanternMat);
        lantern.position.set(lx, 3.05, lz);
        this.group.add(lantern);

        const pool = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 11.0), poolMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(lx, 0.028, lz);
        this.group.add(pool);

        if (Math.hypot(lx, lz) < 52 && li === 0) {
          const pLight = new THREE.PointLight(0xffbe6b, weather.streetLampIntensity, 24, 1.5);
          pLight.position.set(lx, 3.4, lz);
          this.group.add(pLight);
          this.streetLights.push(pLight);
        }
      }
    }
  }

  private buildParkedVoxelCars(cars: ParkedVoxelCar[]): void {
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x131724, roughness: 0.8 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xeef7ff });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xff3d77 });
    const beamTex = createSoftVolumetricHeadlightTexture();

    for (const pc of cars) {
      const g = new THREE.Group();
      g.position.set(pc.x, 0, pc.z);
      g.rotation.y = pc.yaw;

      const bodyMat = new THREE.MeshStandardMaterial({
        color: pc.bodyColor,
        roughness: 0.62,
        metalness: 0.06,
      });

      const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.68, 3.16), bodyMat);
      chassis.position.set(0, 0.50, 0);
      chassis.castShadow = true;
      g.add(chassis);

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.50, 1.62), darkMat);
      cabin.position.set(0, 1.04, 0.14);
      g.add(cabin);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.14, 1.18), bodyMat);
      roof.position.set(0, 1.32, 0.18);
      g.add(roof);

      const hoodSlot = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.08, 0.30), darkMat);
      hoodSlot.position.set(0, 0.83, -0.92);
      g.add(hoodSlot);

      if (pc.lightsOn) {
        const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.18, 0.10), headMat);
        hlL.position.set(-0.60, 0.54, -1.58);
        g.add(hlL);
        const hlR = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.18, 0.10), headMat);
        hlR.position.set(0.60, 0.54, -1.58);
        g.add(hlR);

        const tlL = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.10), tailMat);
        tlL.position.set(-0.58, 0.56, 1.58);
        g.add(tlL);
        const tlR = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.10), tailMat);
        tlR.position.set(0.58, 0.56, 1.58);
        g.add(tlR);

        const beam = new THREE.Mesh(
          new THREE.PlaneGeometry(13.0, 16.5),
          new THREE.MeshBasicMaterial({
            map: beamTex,
            transparent: true,
            opacity: 0.48,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        beam.rotation.x = -Math.PI / 2;
        beam.position.set(0, 0.032, -9.2);
        g.add(beam);

        const pinkGlow = new THREE.Mesh(
          new THREE.PlaneGeometry(8.2, 8.2),
          new THREE.MeshBasicMaterial({
            map: createRadialGlowTexture('#ff3d77'),
            transparent: true,
            opacity: 0.34,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        pinkGlow.rotation.x = -Math.PI / 2;
        pinkGlow.position.set(0, 0.03, 3.2);
        g.add(pinkGlow);
      }

      this.group.add(g);
    }
  }

  private buildPerimeterWalls(layout: CityDistrictLayout): void {
    const h = layout.halfExtent;
    const len = h * 2 + 2;
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e2536, roughness: 0.75 });
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

    const walls: [number, number, number, number][] = [
      [0, -h - 0.6, len, 1.2],
      [0, h + 0.6, len, 1.2],
      [-h - 0.6, 0, 1.2, len],
      [h + 0.6, 0, 1.2, len],
    ];

    for (const [wx, wz, sx, sz] of walls) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(sx, 1.3, sz), wallMat);
      w.position.set(wx, 0.65, wz);
      this.group.add(w);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.99, 0.14, sz * 0.99), stripeMat);
      stripe.position.set(wx, 1.05, wz);
      this.group.add(stripe);
    }
  }

  applyWeather(weather: WeatherPreset): void {
    this.roadUniforms.uPuddleCoverage.value = weather.puddleCoverage;
    this.roadUniforms.uWetness.value = weather.wetness;
    this.roadUniforms.uIceMode.value = weather.isIceMode ? 1.0 : 0.0;
    this.roadUniforms.uRainIntensity.value = weather.precipitation === 'rain' ? 1.0 : 0.0;
    this.roadUniforms.uDryColor.value.setRGB(...weather.asphaltDryColor);
    this.roadUniforms.uWetColor.value.setRGB(...weather.asphaltWetColor);
    this.sidewalkMat.color.setHex(weather.sidewalkColor);

    for (const l of this.streetLights) {
      l.intensity = weather.streetLampIntensity;
    }
  }

  syncProps(propsSystem: PropsPhysicsSystem): void {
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

  updateTimeAndCar(elapsed: number, carX: number, carZ: number, carYaw: number): void {
    this.roadUniforms.uTime.value = elapsed;
    this.roadUniforms.uCarPos.value.set(carX, carZ);
    this.roadUniforms.uCarFwd.value.set(-Math.sin(carYaw), -Math.cos(carYaw));
  }
}

export function createRadialGlowTexture(hexColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 58);
  grad.addColorStop(0, hexColor);
  grad.addColorStop(0.38, hexColor + '55');
  grad.addColorStop(1, '#00000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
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
