import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRNG } from '../core/rng';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { CityDistrictLayout } from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { DeformableTerrainSystem } from './deformableTerrain';

function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv') && pos) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  return g;
}

function makeMergedMesh(
  geos: THREE.BufferGeometry[],
  mat: THREE.Material,
  castShadow = false,
  receiveShadow = true
): THREE.Mesh | null {
  if (geos.length === 0) return null;
  const normalized = geos.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of geos) g.dispose();
  for (const ng of normalized) ng.dispose();
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/**
 * ЕТАП 1: Густий тривимірний засніжений хвойний ліс, деформована дорога (Сніг -> Болото -> Гірський Асфальт),
 * світловідбивні вішки болотної гаті та сталеві відбійники на швидкісній асфальтовій дузі.
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  public meetCarsGroup = new THREE.Group();
  public readonly terrain = new DeformableTerrainSystem();

  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, _propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    // 1. Справжній 3D-деформований рельєф (сніг, трясовина з водою в коліях та чисте гірське шосе)
    this.group.add(this.terrain.group);

    // 2. Густий 3D ялиновий бір із шапками снігу на гілках (лише 2 InstancedMesh draw calls на ~980 ялин!)
    this.buildFrostedNordicForest(layout);

    // 3. Дорожні орієнтири ночі: дерев'яні вішки зі світловідбивачами вздовж болота та відбійники на гірському шосе
    this.buildRoadsideMarkersAndGuardrails();

    this.group.add(this.meetCarsGroup);
    this.applyWeather(initialWeather);
  }

  private buildFrostedNordicForest(layout: CityDistrictLayout): void {
    const count = layout.trees.length;
    if (count === 0) return;

    // Єдина високодетальна геометрія стрункої північної ялини з vertexColors (НУЛЬ Z-fighting між снігом і хвоєю!)
    const spruceGeo = buildDetailedSpruceGeometry();
    const spruceMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.02,
    });

    const spruceInst = new THREE.InstancedMesh(spruceGeo, spruceMat, count);
    spruceInst.frustumCulled = false;
    spruceInst.castShadow = true;
    spruceInst.receiveShadow = true;

    const rng = new SeededRNG(31415);
    const colTint = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const tr = layout.trees[i];
      const groundH = this.terrain.sampleAt(tr.x, tr.z).baseHeight;
      const yaw = rng.range(0, Math.PI * 2);
      const tiltX = rng.range(-0.03, 0.03);
      const tiltZ = rng.range(-0.03, 0.03);

      const wScale = tr.scale * rng.range(0.78, 0.98);
      const hScale = tr.scale * rng.range(0.95, 1.24);
      this.dummy.position.set(tr.x, groundH - 0.15, tr.z);
      this.dummy.rotation.set(tiltX, yaw, tiltZ);
      this.dummy.scale.set(wScale, hScale, wScale);
      this.dummy.updateMatrix();
      spruceInst.setMatrixAt(i, this.dummy.matrix);

      const snowLoad = tr.snowLoad ?? 0.85;
      const shade = rng.range(0.80, 1.16) * (0.78 + snowLoad * 0.25);
      colTint.setRGB(shade * 0.92, shade * 0.96, shade * 1.06);
      spruceInst.setColorAt(i, colTint);
    }

    spruceInst.instanceMatrix.needsUpdate = true;
    if (spruceInst.instanceColor) spruceInst.instanceColor.needsUpdate = true;
    this.group.add(spruceInst);
  }

  private buildRoadsideMarkersAndGuardrails(): void {
    const woodGeos: THREE.BufferGeometry[] = [];
    const steelGeos: THREE.BufferGeometry[] = [];
    const redReflGeos: THREE.BufferGeometry[] = [];
    const amberReflGeos: THREE.BufferGeometry[] = [];

    const pts = this.terrain.loopSamples;
    const rng = new SeededRNG(8812);

    for (let i = 0; i < pts.length; i += 9) {
      const p = pts[i];
      const pNext = pts[(i + 9) % pts.length];
      const nx = -p.tz;
      const nz = p.tx;

      // 1. ВЗДОВЖ БОЛОТНОЇ ТРЯСОВИНИ: дерев'яні вішки зі світловідбивачами та повалені колоди по краях колії!
      if (p.zone === 'mud' && i % 18 === 0) {
        for (const side of [-1, 1]) {
          const off = p.halfWidth + 0.95;
          const sx = p.x + nx * side * off;
          const sz = p.z + nz * side * off;
          const gh = this.terrain.sampleAt(sx, sz).baseHeight;

          const post = new THREE.CylinderGeometry(0.055, 0.07, 1.15, 6);
          post.rotateZ(rng.range(-0.12, 0.12));
          post.translate(sx, gh + 0.50, sz);
          woodGeos.push(post);

          const refl = new THREE.BoxGeometry(0.13, 0.16, 0.13);
          refl.translate(sx, gh + 0.96, sz);
          amberReflGeos.push(refl);
        }

        // Повалена стара соснова колода на узбіччі болота
        if (rng.next() > 0.45) {
          const side = rng.next() > 0.5 ? 1 : -1;
          const lx = p.x + nx * side * (p.halfWidth + 2.2);
          const lz = p.z + nz * side * (p.halfWidth + 2.2);
          const gh = this.terrain.sampleAt(lx, lz).baseHeight;
          const log = new THREE.CylinderGeometry(0.18, 0.24, 3.8, 7);
          log.rotateZ(Math.PI * 0.5);
          log.rotateY(Math.atan2(p.tx, p.tz) + rng.range(-0.25, 0.25));
          log.translate(lx, gh + 0.14, lz);
          woodGeos.push(log);
        }
      }

      // 2. ВЗДОВЖ ЧИСТОГО ГІРСЬКОГО АСФАЛЬТОВОГО ШОСЕ: сталевий відбійник на зовнішній дузі з катафотами!
      if (p.zone === 'asphalt') {
        const side = -1; // зовнішній край західної гірської дуги!
        const off = p.halfWidth + 0.45;
        const gx1 = p.x + nx * side * off;
        const gz1 = p.z + nz * side * off;
        const nx2 = -pNext.tz;
        const nz2 = pNext.tx;
        const gx2 = pNext.x + nx2 * side * off;
        const gz2 = pNext.z + nz2 * side * off;

        const segLen = Math.hypot(gx2 - gx1, gz2 - gz1);
        if (segLen < 8.5) {
          const gh = this.terrain.sampleAt((gx1 + gx2) * 0.5, (gz1 + gz2) * 0.5).baseHeight;
          const yaw = Math.atan2(gx2 - gx1, gz2 - gz1);

          const beam = new THREE.BoxGeometry(0.10, 0.30, segLen + 0.12);
          beam.rotateY(yaw);
          beam.translate((gx1 + gx2) * 0.5, gh + 0.56, (gz1 + gz2) * 0.5);
          steelGeos.push(beam);

          const post = new THREE.BoxGeometry(0.09, 0.68, 0.09);
          post.translate(gx1, gh + 0.34, gz1);
          steelGeos.push(post);

          if (i % 18 === 0) {
            const cat = new THREE.BoxGeometry(0.14, 0.09, 0.12);
            cat.rotateY(yaw);
            cat.translate(gx1, gh + 0.58, gz1);
            redReflGeos.push(cat);
          }
        }
      }
    }

    const addBatch = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = false) => {
      const m = makeMergedMesh(geos, mat, cast, true);
      if (m) this.group.add(m);
    };

    addBatch(woodGeos, new THREE.MeshStandardMaterial({ color: 0x3b2c1e, roughness: 0.92 }), true);
    addBatch(steelGeos, new THREE.MeshStandardMaterial({ color: 0x7c8a9e, roughness: 0.42, metalness: 0.58 }), true);
    addBatch(
      amberReflGeos,
      new THREE.MeshStandardMaterial({ color: 0xff9f1c, emissive: 0x663600, roughness: 0.25 }),
      false
    );
    addBatch(
      redReflGeos,
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x5c0b0b, roughness: 0.25 }),
      false
    );
  }

  applyWeather(_weather: WeatherPreset): void {}

  syncProps(_propsSystem: PropsPhysicsSystem): void {}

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

/**
 * Справжня багатоярусна 3D північна ялина (5 зубчастих ярусів хвої + стовбур + окрема шапка снігу зверху ярусів):
 * зверху з дрон-камери виглядає як жива пухнаста лісова крона з фото референсу!
 */
function buildDetailedSpruceGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const colorizeGeo = (geo: THREE.BufferGeometry, topRgb: [number, number, number], botRgb: [number, number, number]) => {
    const g = normalizeForMerge(geo);
    geo.dispose();
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const ny = nrm ? nrm.getY(i) : 0;
      const py = pos.getY(i);
      // Гілки, звернені догори (ny > 0.15) та зовнішні кінчики лап вкриті припорошеним синювато-білим інеєм/снігом!
      const frost = Math.max(0, Math.min(1, (ny - 0.05) * 0.95 + (py > 0.3 ? 0.15 : -0.25)));
      cols[i * 3] = botRgb[0] + (topRgb[0] - botRgb[0]) * frost;
      cols[i * 3 + 1] = botRgb[1] + (topRgb[1] - botRgb[1]) * frost;
      cols[i * 3 + 2] = botRgb[2] + (topRgb[2] - botRgb[2]) * frost;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return g;
  };

  const trunk = new THREE.CylinderGeometry(0.08, 0.20, 2.2, 7);
  trunk.translate(0, 1.1, 0);
  parts.push(colorizeGeo(trunk, [0.10, 0.08, 0.07], [0.06, 0.05, 0.04]));

  // 7 дрібнозубчастих ярусів стрункої північної смереки (радіус 1.38 м -> жодних гігантських парасольок на дорозі!)
  const tiers = [
    { y: 1.85, r: 1.42, h: 1.85, branches: 11, rot: 0.0 },
    { y: 2.95, r: 1.28, h: 1.78, branches: 11, rot: 0.28 },
    { y: 4.05, r: 1.12, h: 1.70, branches: 10, rot: 0.59 },
    { y: 5.10, r: 0.95, h: 1.60, branches: 10, rot: 0.92 },
    { y: 6.10, r: 0.78, h: 1.50, branches: 9, rot: 1.24 },
    { y: 7.05, r: 0.58, h: 1.40, branches: 8, rot: 1.58 },
    { y: 7.95, r: 0.36, h: 1.35, branches: 7, rot: 1.92 },
  ];

  for (const t of tiers) {
    const cone = new THREE.ConeGeometry(t.r, t.h, t.branches * 2, 1, false);
    const pos = cone.getAttribute('position');
    for (let k = 0; k < pos.count; k++) {
      const py = pos.getY(k);
      if (py < 0) {
        const px = pos.getX(k);
        const pz = pos.getZ(k);
        const ang = Math.atan2(pz, px);
        // Глибокі прорізи між окремими гілками смереки (зірчастий контур зверху як на фото!)
        const needleTip = 0.62 + 0.42 * Math.max(0, Math.cos(ang * t.branches + t.rot * 2.0));
        pos.setX(k, px * needleTip);
        pos.setZ(k, pz * needleTip);
        pos.setY(k, py - (needleTip - 0.62) * 0.28);
      }
    }
    cone.computeVertexNormals();
    cone.rotateY(t.rot);
    cone.translate(0, t.y, 0);
    parts.push(colorizeGeo(cone, [0.34, 0.46, 0.64], [0.04, 0.08, 0.13]));
  }

  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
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
