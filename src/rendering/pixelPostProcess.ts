import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Кастомний піксельно-воксельний рендер-пас у стилі @fuzzwaa:
 * 1) Рендерить 3D-сцену у низькій роздільності з NearestFilter (чіткі пікселі без мила)
 * 2) Будує темні 1px піксельні контури (depth outlines) та світлі фаски дахів/кузовів
 *    виключно за буфером глибини твердих об'єктів (прозорі конуси світла, сліди шин і дим не мають чорних рамок!)
 * 3) Додає легкий піксельний Bayer-дизеринг переходів світла як у ретро/воксельному арті
 */
export class VoxelPixelPass extends Pass {
  public pixelSize: number;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private beautyRT: THREE.WebGLRenderTarget;
  private fsQuad: FullScreenQuad;
  private renderWidth = 320;
  private renderHeight = 180;

  constructor(pixelSize: number, scene: THREE.Scene, camera: THREE.Camera) {
    super();
    this.pixelSize = pixelSize;
    this.scene = scene;
    this.camera = camera;

    this.beautyRT = new THREE.WebGLRenderTarget(this.renderWidth, this.renderHeight, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
    });
    this.beautyRT.texture.generateMipmaps = false;

    const depthTex = new THREE.DepthTexture(this.renderWidth, this.renderHeight);
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    this.beautyRT.depthTexture = depthTex;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / this.renderWidth, 1 / this.renderHeight) },
        uResolution: { value: new THREE.Vector2(this.renderWidth, this.renderHeight) },
        uOutlineStrength: { value: 0.72 },
        uBevelStrength: { value: 0.10 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 uTexelSize;
        uniform vec2 uResolution;
        uniform float uOutlineStrength;
        uniform float uBevelStrength;
        varying vec2 vUv;

        float readDepth(vec2 offset) {
          return texture2D(tDepth, vUv + offset * uTexelSize).r;
        }

        // Матриця Баєра 4x4 для делікатного піксельного дизерингу градієнтів світла
        float bayer4x4(vec2 pixelCoord) {
          vec2 p = mod(floor(pixelCoord), 4.0);
          int idx = int(p.y * 4.0 + p.x);
          if (idx == 0) return 0.0 / 16.0;
          if (idx == 1) return 8.0 / 16.0;
          if (idx == 2) return 2.0 / 16.0;
          if (idx == 3) return 10.0 / 16.0;
          if (idx == 4) return 12.0 / 16.0;
          if (idx == 5) return 4.0 / 16.0;
          if (idx == 6) return 14.0 / 16.0;
          if (idx == 7) return 6.0 / 16.0;
          if (idx == 8) return 3.0 / 16.0;
          if (idx == 9) return 11.0 / 16.0;
          if (idx == 10) return 1.0 / 16.0;
          if (idx == 11) return 9.0 / 16.0;
          if (idx == 12) return 15.0 / 16.0;
          if (idx == 13) return 7.0 / 16.0;
          if (idx == 14) return 13.0 / 16.0;
          return 5.0 / 16.0;
        }

        void main() {
          vec4 col = texture2D(tDiffuse, vUv);

          float dC = readDepth(vec2(0.0, 0.0));
          float dL = readDepth(vec2(-1.0, 0.0));
          float dR = readDepth(vec2(1.0, 0.0));
          float dU = readDepth(vec2(0.0, 1.0));
          float dD = readDepth(vec2(0.0, -1.0));

          // Зовнішній темний 1px піксельний контур на перепаді висоти об'єкта (авто, конуси, ліхтарі, дахи)
          // Малюємо контур на ближчому або сусідньому пікселі при різкому стрибку глибини в ортографічній проєкції
          float maxFurther = max(max(dL - dC, dR - dC), max(dU - dC, dD - dC));
          float outline = step(0.0042, maxFurther);

          // Легка воксельна світла фаска на верхніх гранях кузовів і парапетів дахів
          float laplacian = abs((dL + dR + dU + dD) - 4.0 * dC);
          float bevel = step(0.0014, laplacian) * (1.0 - outline);

          vec3 rgb = col.rgb;
          // Делікатний дизеринг без помітної сітки на дахах
          float dither = (bayer4x4(vUv * uResolution) - 0.5) * 0.005;
          rgb = max(vec3(0.0), rgb + vec3(dither));

          // Застосовуємо світлу фаску та темне чорнильне обведення (#0d111c)
          rgb *= (1.0 + bevel * uBevelStrength);
          rgb = mix(rgb, rgb * 0.22 + vec3(0.012, 0.016, 0.030), outline * uOutlineStrength);

          gl_FragColor = vec4(rgb, col.a);
        }
      `,
    });

    this.fsQuad = new FullScreenQuad(mat);
  }

  override setSize(width: number, height: number): void {
    // Фіксуємо стабільний масштаб воксельного пікселя незалежно від Retina DPR
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const effectiveDivisor = this.pixelSize * dpr;
    this.renderWidth = Math.max(240, Math.floor(width / effectiveDivisor));
    this.renderHeight = Math.max(135, Math.floor(height / effectiveDivisor));

    this.beautyRT.setSize(this.renderWidth, this.renderHeight);
    const mat = this.fsQuad.material as THREE.ShaderMaterial;
    mat.uniforms.uTexelSize.value.set(1 / this.renderWidth, 1 / this.renderHeight);
    mat.uniforms.uResolution.value.set(this.renderWidth, this.renderHeight);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget
  ): void {
    renderer.setRenderTarget(this.beautyRT);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    const mat = this.fsQuad.material as THREE.ShaderMaterial;
    mat.uniforms.tDiffuse.value = this.beautyRT.texture;
    mat.uniforms.tDepth.value = this.beautyRT.depthTexture;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }

    this.fsQuad.render(renderer);
  }

  dispose(): void {
    this.beautyRT.dispose();
    this.fsQuad.dispose();
  }
}
