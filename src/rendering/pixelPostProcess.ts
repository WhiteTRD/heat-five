import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * 3D-to-Pixel Art рендер-пас, натхненний пайплайном Dead Cells (Motion Twin):
 * 1) Справжня виразна пікселізація (~2.1px) з NearestFilter — ми не ховаємо пікселі, а робимо кожен піксель художнім!
 * 2) Ступінчасте квантування яскравості (Cel-Palette Stepping) зі збереженням насиченості кольору —
 *    перетворює 3D-градієнти на соковиті «намальовані вручну» піксельні переходи світла й тіні.
 * 3) Глибокий темно-індиговий/фіолетовий чорнильний контур силуетів (замість брудного чорного)
 *    + яскравий 1px rim-блік на верхніх гранях крил, спойлерів і капотів!
 */
export class VoxelPixelPass extends Pass {
  public pixelSize: number;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private beautyRT: THREE.WebGLRenderTarget;
  private fsQuad: FullScreenQuad;
  private renderWidth = 360;
  private renderHeight = 200;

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
        uOutlineStrength: { value: 0.78 },
        uRimStrength: { value: 0.22 },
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
        uniform float uRimStrength;
        varying vec2 vUv;

        float readDepth(vec2 offset) {
          return texture2D(tDepth, vUv + offset * uTexelSize).r;
        }

        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          vec3 rgb = col.rgb;

          float dC = readDepth(vec2(0.0, 0.0));
          float dL = readDepth(vec2(-1.0, 0.0));
          float dR = readDepth(vec2(1.0, 0.0));
          float dU = readDepth(vec2(0.0, 1.0));
          float dD = readDepth(vec2(0.0, -1.0));

          // 1) Ступінчаста cel-палітра у дусі Dead Cells для не-емісивних поверхонь (прибирає «мильний 3D-пластик»!)
          float val = max(max(rgb.r, rgb.g), rgb.b);
          if (val > 0.001 && val < 1.05) {
            vec3 normHue = rgb / val;
            // Підсилюємо соковитість кольору в півтінях
            float lumaGray = dot(normHue, vec3(0.299, 0.587, 0.114));
            normHue = mix(vec3(lumaGray), normHue, 1.18);
            // Ступінчасті рівні освітлення (12 виразних сходинок яскравості)
            float steppedVal = floor(val * 12.0 + 0.45) / 12.0;
            rgb = normHue * mix(val, steppedVal, 0.52);
          }

          // 2) Зовнішній 1px контур силуету (глибоке темно-фіолетове чорнило Dead Cells замість сірого!)
          float maxFurther = max(max(dL - dC, dR - dC), max(dU - dC, dD - dC));
          float outline = step(0.0038, maxFurther);

          // 3) Внутрішній 1px rim-блік на верхніх гранях капота, спойлера, крил та дахів
          // Підсвічуємо верхню та ліву грань об'єкта теплим/неоновим контровим світлом!
          float topCrease = max(dU - dC, dL - dC);
          float innerRidge = step(0.0011, abs((dL + dR + dU + dD) - 4.0 * dC)) * (1.0 - outline);
          float rimMask = max(innerRidge, step(0.0020, topCrease) * (1.0 - outline));

          // Додаємо іскристий rim-блік на гранях
          rgb += (rgb * 0.35 + vec3(0.06, 0.08, 0.14)) * rimMask * uRimStrength;

          // Фірмовий глибокий індиго-пурпуровий контур силуету
          vec3 inkColor = vec3(0.024, 0.018, 0.058);
          rgb = mix(rgb, inkColor, outline * uOutlineStrength);

          gl_FragColor = vec4(max(vec3(0.0), rgb), col.a);
        }
      `,
    });

    this.fsQuad = new FullScreenQuad(mat);
  }

  override setSize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const effectiveDivisor = this.pixelSize * dpr;
    this.renderWidth = Math.max(260, Math.floor(width / effectiveDivisor));
    this.renderHeight = Math.max(150, Math.floor(height / effectiveDivisor));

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
