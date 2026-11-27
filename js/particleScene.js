import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { THEMES } from './config.js';
import { sampleTextPoints, sampleDigitPoints } from './textSampler.js';

const MAIN_COUNT = 26000;
const VORTEX_COUNT = 15000;
const DIGIT_COUNT = 3200;
const SNOW_COUNT = 1600;
const FIREWORK_MAX = 2400;

const STARDUST_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute float aAlpha;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uBeat;
  uniform float uSizeScale;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = color;
    float twinkle = 0.62 + 0.38 * sin(uTime * 2.8 + aPhase);
    vAlpha = aAlpha * twinkle;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mvPosition.z);
    float pulse = 1.0 + uBeat * 0.45 * (0.5 + 0.5 * sin(aPhase * 3.0));
    gl_PointSize = aSize * uSizeScale * pulse * uPixelRatio * (22.0 / dist);
    gl_PointSize = clamp(gl_PointSize, 1.2, 46.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const STARDUST_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  uniform float uCrispness;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;

    // Hot white core + warm soft glow edge (tighter in text mode for razor-sharp CJK strokes)
    float corePower = mix(28.0, 56.0, uCrispness);
    float haloExp = mix(2.1, 4.2, uCrispness);
    float core = exp(-d * d * corePower);
    float halo = pow(max(0.0, 1.0 - d * 2.0), haloExp);
    vec3 finalColor = mix(vColor, vec3(1.0, 0.99, 0.95), core * mix(0.72, 0.55, uCrispness));
    // Boost HDR luminance slightly so stardust blooms richly while photos stay crisp & unbloomed
    finalColor *= mix(1.45, 1.15, uCrispness);
    float alpha = (halo * mix(0.75, 0.42, uCrispness) + core * 0.95) * vAlpha * uOpacity;

    gl_FragColor = vec4(finalColor, alpha);
  }
`;

function createHaloTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const cx = size / 2;

  const grad = g.createRadialGradient(cx, cx, 0, cx, cx, cx);
  grad.addColorStop(0.0, 'rgba(255, 255, 250, 1.0)');
  grad.addColorStop(0.14, 'rgba(255, 240, 195, 0.92)');
  grad.addColorStop(0.38, 'rgba(255, 190, 95, 0.36)');
  grad.addColorStop(0.7, 'rgba(255, 140, 45, 0.08)');
  grad.addColorStop(1.0, 'rgba(255, 120, 30, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  // Subtle 4-point star flare
  g.save();
  g.translate(cx, cx);
  g.fillStyle = 'rgba(255, 250, 230, 0.48)';
  for (let i = 0; i < 4; i++) {
    g.rotate(Math.PI / 2);
    g.beginPath();
    g.moveTo(0, -6);
    g.lineTo(cx * 0.72, 0);
    g.lineTo(0, 6);
    g.closePath();
    g.fill();
  }
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export class ParticleScene {
  constructor(container, config) {
    this.container = container;
    this.config = config;
    this.theme = THEMES[config.theme] || THEMES.gold;

    this.mode = 'TREE'; // 'TREE' | 'TEXT_OPEN' | 'TEXT_OK' | 'TEXT_COUNTDOWN'
    this.showPhotoWall = true; // Orbiting golden-framed photo ring around the Christmas tree
    this.photoFloatScale = config.photoFloatScale ?? 0.72;
    this.photoZoomScale = config.photoZoomScale ?? 2.0;
    this.activeDigit = null; // null | 1 | 2 | 3
    this.beatLevel = 0;
    this.handParallaxTarget = 0;
    this.handParallaxCurrent = 0;
    this.morphBurst = 0;
    this.photoWallVisibility = 1;

    // Photo zoom & pointer interaction state
    this.raycaster = new THREE.Raycaster();
    this.mouseNDC = new THREE.Vector2(-10, -10);
    this.handPointer = { x: 0.5, y: 0.5, isPresent: false, isPinching: false };
    this.hoveredPhotoIndex = -1;
    this.clickedPhotoIndex = -1;
    this.grabbedByHandIndex = -1;
    this.pointerDownPos = { x: 0, y: 0 };
    this._dummyObj = new THREE.Object3D();
    this._tmpVec = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();

    this.clock = new THREE.Clock();
    this.targetMap = {};
    this.digitTargets = {};
    this.photoCards = [];
    this.photoHitTargets = [];
    this.photoTextures = [];

    this._initRenderer();
    this._initScene();
    this._buildMainParticles();
    this._buildTopStar();
    this._buildVortexBase();
    this._buildDigitParticles();
    this._buildSnowField();
    this._buildFireworks();
    this._buildPhotoWall();
    this._bindCanvasEvents();

    this.refreshTextTargets(config);
    this.applyTheme(config.theme);

    this._boundResize = this._onResize.bind(this);
    window.addEventListener('resize', this._boundResize);
    this._animate();
  }

  _initRenderer() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020204');
    this.scene.fog = new THREE.FogExp2('#020204', 0.016);

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 160);
    this.camera.position.set(0, 1.4, 18.8);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 32;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.minPolarAngle = Math.PI * 0.2;
    this.controls.target.set(0, 0.3, 0);

    // Post-processing Bloom + OutputPass (proper sRGB color output for uploaded photos!)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.95, 0.55, 0.88);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  _initScene() {
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    this.treeGroup = new THREE.Group();
    this.worldGroup.add(this.treeGroup);
  }

  _buildMainParticles() {
    const treePos = new Float32Array(MAIN_COUNT * 3);
    const currentPos = new Float32Array(MAIN_COUNT * 3);
    const colors = new Float32Array(MAIN_COUNT * 3);
    const sizes = new Float32Array(MAIN_COUNT);
    const phases = new Float32Array(MAIN_COUNT);
    const alphas = new Float32Array(MAIN_COUNT);
    this.mainSwirlSeed = new Float32Array(MAIN_COUNT * 3);

    const treeHeight = 10.6;
    const baseY = -4.9;
    const baseRadius = 4.25;

    for (let i = 0; i < MAIN_COUNT; i++) {
      const i3 = i * 3;
      const role = Math.random();

      let x = 0;
      let y = 0;
      let z = 0;

      if (role < 0.46) {
        // 3 interlocking luminous spiral ribbons wrapping up the cone
        const ribbonIdx = i % 3;
        const t = Math.pow(Math.random(), 0.85); // denser toward base
        y = baseY + t * treeHeight;
        const coneR = (1 - t) * baseRadius * (1 + 0.08 * Math.sin(t * 22.0));
        const turns = 5.4;
        const angle = t * Math.PI * 2 * turns + (ribbonIdx * Math.PI * 2) / 3;
        const ribbonSpread = (Math.random() - 0.5) * (0.42 * (1 - t * 0.55));
        const r = Math.max(0.05, coneR + ribbonSpread);
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;
        y += (Math.random() - 0.5) * 0.24;

        sizes[i] = 1.25 + Math.random() * 1.45;
        alphas[i] = 0.8 + Math.random() * 0.2;
      } else if (role < 0.9) {
        // Volumetric layered pine-cone star-dust body
        const t = Math.pow(Math.random(), 0.78);
        y = baseY + t * treeHeight;
        const tierWave = 1.0 + 0.14 * Math.sin(t * Math.PI * 12.0);
        const maxR = (1 - t) * baseRadius * tierWave;
        const r = maxR * Math.pow(Math.random(), 0.55);
        const angle = Math.random() * Math.PI * 2;
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;

        sizes[i] = 0.75 + Math.random() * 1.15;
        alphas[i] = 0.45 + Math.random() * 0.45;
      } else {
        // Outer sparkling ornament aura around the tree
        const t = Math.random() * 0.95;
        y = baseY + t * treeHeight;
        const r = (1 - t) * (baseRadius + 0.35) * (0.88 + Math.random() * 0.24);
        const angle = Math.random() * Math.PI * 2;
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;

        sizes[i] = 1.8 + Math.random() * 1.8;
        alphas[i] = 0.9 + Math.random() * 0.1;
      }

      treePos[i3] = x;
      treePos[i3 + 1] = y;
      treePos[i3 + 2] = z;

      currentPos[i3] = x;
      currentPos[i3 + 1] = y;
      currentPos[i3 + 2] = z;

      phases[i] = Math.random() * Math.PI * 2;

      // Random burst direction used during morph transitions
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI;
      this.mainSwirlSeed[i3] = Math.cos(theta) * Math.cos(phi);
      this.mainSwirlSeed[i3 + 1] = Math.sin(phi);
      this.mainSwirlSeed[i3 + 2] = Math.sin(theta) * Math.cos(phi);
    }

    this.targetMap.TREE = treePos;

    // Airy cosmic stardust halo backdrop for PHOTO_WALL mode
    const photoBg = new Float32Array(MAIN_COUNT * 3);
    for (let i = 0; i < MAIN_COUNT; i++) {
      const i3 = i * 3;
      const angle = Math.random() * Math.PI * 2;
      const radius = 9.5 + Math.random() * 11.5;
      photoBg[i3] = Math.cos(angle) * radius;
      photoBg[i3 + 1] = (Math.random() - 0.5) * 14.0;
      photoBg[i3 + 2] = Math.sin(angle) * radius - 3.5;
    }
    this.targetMap.PHOTO_WALL = photoBg;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(currentPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    this.mainMaterial = new THREE.ShaderMaterial({
      vertexShader: STARDUST_VERTEX,
      fragmentShader: STARDUST_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uBeat: { value: 0 },
        uSizeScale: { value: 1.0 },
        uOpacity: { value: 1.0 },
        uCrispness: { value: 0.0 }
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.mainPoints = new THREE.Points(geo, this.mainMaterial);
    this.treeGroup.add(this.mainPoints);
  }

  _buildTopStar() {
    const haloTex = createHaloTexture();
    const spriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: new THREE.Color('#fff2cc'),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.topStarHalo = new THREE.Sprite(spriteMat);
    this.topStarHalo.position.set(0, 5.95, 0);
    this.topStarHalo.scale.set(4.8, 4.8, 1);
    this.worldGroup.add(this.topStarHalo);

    const coreMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: new THREE.Color('#ffffff'),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.topStarCore = new THREE.Sprite(coreMat);
    this.topStarCore.position.set(0, 5.95, 0);
    this.topStarCore.scale.set(1.85, 1.85, 1);
    this.worldGroup.add(this.topStarCore);
  }

  _buildVortexBase() {
    const pos = new Float32Array(VORTEX_COUNT * 3);
    const colors = new Float32Array(VORTEX_COUNT * 3);
    const sizes = new Float32Array(VORTEX_COUNT);
    const phases = new Float32Array(VORTEX_COUNT);
    const alphas = new Float32Array(VORTEX_COUNT);

    const arms = 6;
    for (let i = 0; i < VORTEX_COUNT; i++) {
      const i3 = i * 3;
      const isCoreSnowflake = i < VORTEX_COUNT * 0.25;

      let r = 0;
      let angle = 0;
      let y = -5.15;

      if (isCoreSnowflake) {
        // Central luminous 6-petal snowflake / rosette
        const arm = i % arms;
        const t = Math.pow(Math.random(), 0.72);
        r = 0.25 + t * 3.6;
        const petal = Math.sin(t * Math.PI * 2) * 0.22;
        angle = (arm / arms) * Math.PI * 2 + petal + (Math.random() - 0.5) * 0.22;
        y += 0.16 * (1 - r / 4.2) + (Math.random() - 0.5) * 0.08;
        sizes[i] = 1.2 + Math.random() * 1.4;
        alphas[i] = 0.65 + Math.random() * 0.35;
      } else {
        // Wide glowing milky-way spiral disc (matching ref floor)
        const arm = i % arms;
        const t = Math.pow(Math.random(), 0.68);
        r = 1.2 + t * 10.6;
        const spiralTwist = r * 0.52;
        const spread = (Math.random() - 0.5) * (0.55 + t * 0.9);
        angle = (arm / arms) * Math.PI * 2 + spiralTwist + spread;
        // Subtle dome curvature like a glowing planet horizon
        y += -0.022 * r * r + Math.sin(r * 1.35) * 0.09 + (Math.random() - 0.5) * 0.12;
        sizes[i] = (0.9 + Math.random() * 1.6) * (1.15 - t * 0.45);
        alphas[i] = (0.28 + Math.random() * 0.62) * (1.0 - t * 0.45);
      }

      pos[i3] = Math.cos(angle) * r;
      pos[i3 + 1] = y;
      pos[i3 + 2] = Math.sin(angle) * r;
      phases[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    this.vortexMaterial = new THREE.ShaderMaterial({
      vertexShader: STARDUST_VERTEX,
      fragmentShader: STARDUST_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uBeat: { value: 0 },
        uSizeScale: { value: 1.05 },
        uOpacity: { value: 0.92 },
        uCrispness: { value: 0.0 }
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.vortexPoints = new THREE.Points(geo, this.vortexMaterial);
    this.worldGroup.add(this.vortexPoints);
  }

  _buildDigitParticles() {
    this.digitTargets[1] = sampleDigitPoints('1', DIGIT_COUNT);
    this.digitTargets[2] = sampleDigitPoints('2', DIGIT_COUNT);
    this.digitTargets[3] = sampleDigitPoints('3', DIGIT_COUNT);

    // Resting dispersed cloud on the right side
    const hiddenPos = new Float32Array(DIGIT_COUNT * 3);
    const currentPos = new Float32Array(DIGIT_COUNT * 3);
    const colors = new Float32Array(DIGIT_COUNT * 3);
    const sizes = new Float32Array(DIGIT_COUNT);
    const phases = new Float32Array(DIGIT_COUNT);
    const alphas = new Float32Array(DIGIT_COUNT);

    for (let i = 0; i < DIGIT_COUNT; i++) {
      const i3 = i * 3;
      const a = Math.random() * Math.PI * 2;
      const r = 1.5 + Math.random() * 2.5;
      hiddenPos[i3] = Math.cos(a) * r;
      hiddenPos[i3 + 1] = (Math.random() - 0.5) * 4.5;
      hiddenPos[i3 + 2] = (Math.random() - 0.5) * 2.0;
      currentPos[i3] = hiddenPos[i3];
      currentPos[i3 + 1] = hiddenPos[i3 + 1];
      currentPos[i3 + 2] = hiddenPos[i3 + 2];

      sizes[i] = 1.05 + Math.random() * 1.25;
      phases[i] = Math.random() * Math.PI * 2;
      alphas[i] = 0.75 + Math.random() * 0.25;
    }
    this.digitTargets.HIDDEN = hiddenPos;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(currentPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    this.digitMaterial = new THREE.ShaderMaterial({
      vertexShader: STARDUST_VERTEX,
      fragmentShader: STARDUST_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uBeat: { value: 0 },
        uSizeScale: { value: 0.78 },
        uOpacity: { value: 0.0 },
        uCrispness: { value: 0.65 }
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.digitPoints = new THREE.Points(geo, this.digitMaterial);
    this.digitPoints.position.set(6.0, 0.35, 0.6);
    this.worldGroup.add(this.digitPoints);
  }

  _buildSnowField() {
    const pos = new Float32Array(SNOW_COUNT * 3);
    const colors = new Float32Array(SNOW_COUNT * 3);
    const sizes = new Float32Array(SNOW_COUNT);
    const phases = new Float32Array(SNOW_COUNT);
    const alphas = new Float32Array(SNOW_COUNT);
    this.snowSpeeds = new Float32Array(SNOW_COUNT);

    const white = new THREE.Color('#fffaf0');
    const warm = new THREE.Color('#ffe2a8');

    for (let i = 0; i < SNOW_COUNT; i++) {
      const i3 = i * 3;
      pos[i3] = (Math.random() - 0.5) * 48;
      pos[i3 + 1] = (Math.random() - 0.5) * 28;
      pos[i3 + 2] = (Math.random() - 0.5) * 38 - 4;

      const c = Math.random() > 0.35 ? white : warm;
      colors[i3] = c.r;
      colors[i3 + 1] = c.g;
      colors[i3 + 2] = c.b;

      sizes[i] = 0.55 + Math.random() * 1.15;
      phases[i] = Math.random() * Math.PI * 2;
      alphas[i] = 0.25 + Math.random() * 0.65;
      this.snowSpeeds[i] = 0.28 + Math.random() * 0.72;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    this.snowMaterial = new THREE.ShaderMaterial({
      vertexShader: STARDUST_VERTEX,
      fragmentShader: STARDUST_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uBeat: { value: 0 },
        uSizeScale: { value: 0.9 },
        uOpacity: { value: 0.85 },
        uCrispness: { value: 0.0 }
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.snowPoints = new THREE.Points(geo, this.snowMaterial);
    this.scene.add(this.snowPoints);
  }

  _buildFireworks() {
    const pos = new Float32Array(FIREWORK_MAX * 3);
    const colors = new Float32Array(FIREWORK_MAX * 3);
    const sizes = new Float32Array(FIREWORK_MAX);
    const phases = new Float32Array(FIREWORK_MAX);
    const alphas = new Float32Array(FIREWORK_MAX);

    this.fwVel = new Float32Array(FIREWORK_MAX * 3);
    this.fwLife = new Float32Array(FIREWORK_MAX);
    this.fwMaxLife = new Float32Array(FIREWORK_MAX);
    this.fwCursor = 0;

    for (let i = 0; i < FIREWORK_MAX; i++) {
      pos[i * 3 + 1] = -999;
      sizes[i] = 1.6;
      phases[i] = Math.random() * Math.PI * 2;
      alphas[i] = 0;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    this.fwMaterial = new THREE.ShaderMaterial({
      vertexShader: STARDUST_VERTEX,
      fragmentShader: STARDUST_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uBeat: { value: 0 },
        uSizeScale: { value: 1.25 },
        uOpacity: { value: 1.0 },
        uCrispness: { value: 0.0 }
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.fwPoints = new THREE.Points(geo, this.fwMaterial);
    this.scene.add(this.fwPoints);
  }

  _createDefaultMemoryTexture(title, subtitle, palette) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 640;
    const g = c.getContext('2d');

    // Warm dark festive card background
    const grad = g.createLinearGradient(0, 0, 512, 640);
    grad.addColorStop(0, palette[0]);
    grad.addColorStop(1, palette[1]);
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 640);

    // Subtle twinkling stars
    g.fillStyle = 'rgba(255, 245, 214, 0.72)';
    for (let i = 0; i < 42; i++) {
      const sx = Math.random() * 512;
      const sy = Math.random() * 480;
      const sr = 1 + Math.random() * 2.5;
      g.beginPath();
      g.arc(sx, sy, sr, 0, Math.PI * 2);
      g.fill();
    }

    // Center golden emblem
    g.save();
    g.translate(256, 250);
    g.strokeStyle = 'rgba(255, 224, 150, 0.65)';
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(0, 0, 92, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = '#ffe7ad';
    g.font = '700 72px serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('✦', 0, 4);
    g.restore();

    // Caption area
    g.fillStyle = '#fff5db';
    g.font = '700 36px "Noto Sans SC", sans-serif';
    g.textAlign = 'center';
    g.fillText(title, 256, 480);

    g.fillStyle = 'rgba(255, 225, 165, 0.78)';
    g.font = '400 22px "Cinzel", "Noto Sans SC", serif';
    g.fillText(subtitle, 256, 532);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  _buildPhotoWall() {
    this.photoWallGroup = new THREE.Group();
    this.photoWallGroup.visible = true;
    this.worldGroup.add(this.photoWallGroup);

    const defaults = [
      ['冬日初雪', 'WINTER MEMORY · 01', ['#23170b', '#0d0906']],
      ['星河璀璨', 'STARLIGHT NIGHT · 02', ['#1d1424', '#0b0810']],
      ['圣诞快乐', 'MERRY CHRISTMAS · 03', ['#29160d', '#100805']],
      ['温暖相伴', 'WARM MOMENTS · 04', ['#0e1f1c', '#070e0d']],
      ['岁岁平安', 'PEACE & JOY · 05', ['#261b0e', '#0e0a06']],
      ['上传你的照片', 'SETTINGS → PHOTO WALL', ['#1f1812', '#0b0907']]
    ];

    const defaultTextures = defaults.map(([t, s, p]) =>
      this._createDefaultMemoryTexture(t, s, p)
    );
    this._rebuildPhotoMeshes(defaultTextures);
  }

  _rebuildPhotoMeshes(textures) {
    // Clean up old meshes & textures
    while (this.photoWallGroup.children.length > 0) {
      const child = this.photoWallGroup.children[0];
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      });
      this.photoWallGroup.remove(child);
    }
    this.photoTextures.forEach((tex) => tex.dispose());
    this.photoTextures = textures;
    this.photoCards = [];
    this.photoHitTargets = [];
    this.clickedPhotoIndex = -1;
    this.grabbedByHandIndex = -1;
    this.hoveredPhotoIndex = -1;

    const count = textures.length;
    const radius = count <= 5 ? 6.6 : 7.3;
    const baseArea = 3.2;
    const barThick = 0.045;
    const barDepth = 0.035;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    textures.forEach((tex, i) => {
      tex.anisotropy = maxAniso;

      // Preserve exact original photo aspect ratio (zero stretching!)
      const rawW = tex.image?.naturalWidth || tex.image?.width || 4;
      const rawH = tex.image?.naturalHeight || tex.image?.height || 5;
      const aspect = rawW / Math.max(1, rawH);

      let imgW = Math.sqrt(baseArea * aspect);
      let imgH = Math.sqrt(baseArea / aspect);
      // Cap extreme panoramas / ultra-tall images gracefully while keeping exact ratio
      const maxDim = 2.75;
      if (imgW > maxDim) {
        const s = maxDim / imgW;
        imgW *= s;
        imgH *= s;
      } else if (imgH > maxDim) {
        const s = maxDim / imgH;
        imgW *= s;
        imgH *= s;
      }

      const cardGroup = new THREE.Group();
      const angle = (i / count) * Math.PI * 2;
      // Staggered helical height orbiting around the Christmas tree (like 3D--2025)
      const baseY = -1.1 + ((i % 3) - 1) * 1.55 + Math.sin(angle * 2) * 0.45;
      const initialPos = new THREE.Vector3(
        Math.cos(angle) * radius,
        baseY,
        Math.sin(angle) * radius
      );

      cardGroup.position.copy(initialPos);
      cardGroup.lookAt(0, baseY, 0);
      cardGroup.rotateY(Math.PI); // face outward
      const initialQuat = cardGroup.quaternion.clone();

      // 4-sided hollow champagne-gold metallic frame matching exact photo ratio
      const frameMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.primary),
        transparent: true,
        opacity: 0.85
      });

      const topBar = new THREE.Mesh(
        new THREE.BoxGeometry(imgW + barThick * 2, barThick, barDepth),
        frameMat
      );
      topBar.position.set(0, imgH / 2 + barThick / 2, 0);

      const bottomBar = new THREE.Mesh(
        new THREE.BoxGeometry(imgW + barThick * 2, barThick, barDepth),
        frameMat
      );
      bottomBar.position.set(0, -(imgH / 2 + barThick / 2), 0);

      const leftBar = new THREE.Mesh(
        new THREE.BoxGeometry(barThick, imgH, barDepth),
        frameMat
      );
      leftBar.position.set(-(imgW / 2 + barThick / 2), 0, 0);

      const rightBar = new THREE.Mesh(
        new THREE.BoxGeometry(barThick, imgH, barDepth),
        frameMat
      );
      rightBar.position.set(imgW / 2 + barThick / 2, 0, 0);

      cardGroup.add(topBar, bottomBar, leftBar, rightBar);

      // Photo plane: pure neutral tint kept just under Bloom threshold (0.88) for 100% faithful colors
      const photoGeo = new THREE.PlaneGeometry(imgW, imgH);
      const photoMat = new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color(0.86, 0.86, 0.86),
        transparent: true,
        opacity: 0.98,
        side: THREE.DoubleSide
      });
      const photoMesh = new THREE.Mesh(photoGeo, photoMat);
      photoMesh.userData.photoIndex = i;
      cardGroup.add(photoMesh);

      cardGroup.userData = {
        index: i,
        initialPos,
        initialQuat,
        phase: i * 1.15,
        frameMat,
        photoMat
      };
      this.photoWallGroup.add(cardGroup);
      this.photoCards.push(cardGroup);
      this.photoHitTargets.push(photoMesh);
    });
  }

  _bindCanvasEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointermove', (e) => {
      const rect = dom.getBoundingClientRect();
      this.mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    });

    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
    });

    dom.addEventListener('pointerup', (e) => {
      // Ignore drags (OrbitControls rotation)
      const moved = Math.hypot(
        e.clientX - this.pointerDownPos.x,
        e.clientY - this.pointerDownPos.y
      );
      if (moved > 6) return;

      if (!this.isPhotoWallActive()) return;

      const hitIdx = this._raycastPhoto(this.mouseNDC);
      if (hitIdx !== -1) {
        // Click same zoomed photo to close, or click another photo to zoom it
        this.clickedPhotoIndex = this.clickedPhotoIndex === hitIdx ? -1 : hitIdx;
      } else if (this.clickedPhotoIndex !== -1) {
        // Click empty space closes zoom
        this.clickedPhotoIndex = -1;
      }
    });
  }

  _raycastPhoto(ndcVec2) {
    if (!this.photoHitTargets.length) return -1;
    this.raycaster.setFromCamera(ndcVec2, this.camera);
    const hits = this.raycaster.intersectObjects(this.photoHitTargets, false);
    if (hits.length > 0 && typeof hits[0].object.userData.photoIndex === 'number') {
      return hits[0].object.userData.photoIndex;
    }
    return -1;
  }

  isPhotoWallActive() {
    return this.mode === 'TREE' && this.showPhotoWall;
  }

  togglePhotoWall(forceState) {
    this.showPhotoWall = typeof forceState === 'boolean' ? forceState : !this.showPhotoWall;
    if (!this.showPhotoWall) {
      this.clearPhotoZoom();
    }
    return this.showPhotoWall;
  }

  clearPhotoZoom() {
    this.clickedPhotoIndex = -1;
    this.grabbedByHandIndex = -1;
  }

  stepZoomPhoto(delta) {
    if (!this.isPhotoWallActive() || this.photoCards.length === 0) return;
    if (this.clickedPhotoIndex === -1) {
      this.clickedPhotoIndex = 0;
    } else {
      const len = this.photoCards.length;
      this.clickedPhotoIndex = (this.clickedPhotoIndex + delta + len) % len;
    }
  }

  setPhotoSizes(floatScale, zoomScale) {
    if (typeof floatScale === 'number') this.photoFloatScale = floatScale;
    if (typeof zoomScale === 'number') this.photoZoomScale = zoomScale;
  }

  updateHandPointer(pointerState) {
    this.handPointer = pointerState;
  }

  isGrabbingPhoto() {
    return this.grabbedByHandIndex !== -1;
  }

  isHoveringPhoto() {
    return this.hoveredPhotoIndex !== -1;
  }

  setPhotoImages(urls) {
    if (!urls || urls.length === 0) {
      this._buildPhotoWallReset();
      return;
    }

    const loader = new THREE.TextureLoader();
    Promise.all(
      urls.map(
        (url) =>
          new Promise((resolve) => {
            loader.load(
              url,
              (tex) => {
                tex.colorSpace = THREE.SRGBColorSpace;
                resolve(tex);
              },
              undefined,
              () => resolve(null)
            );
          })
      )
    ).then((loaded) => {
      const valid = loaded.filter(Boolean);
      if (valid.length > 0) {
        this._rebuildPhotoMeshes(valid);
      }
    });
  }

  _buildPhotoWallReset() {
    const defaults = [
      ['冬日初雪', 'WINTER MEMORY · 01', ['#23170b', '#0d0906']],
      ['星河璀璨', 'STARLIGHT NIGHT · 02', ['#1d1424', '#0b0810']],
      ['圣诞快乐', 'MERRY CHRISTMAS · 03', ['#29160d', '#100805']],
      ['温暖相伴', 'WARM MOMENTS · 04', ['#0e1f1c', '#070e0d']],
      ['岁岁平安', 'PEACE & JOY · 05', ['#261b0e', '#0e0a06']],
      ['上传你的照片', 'SETTINGS → PHOTO WALL', ['#1f1812', '#0b0907']]
    ];
    this._rebuildPhotoMeshes(
      defaults.map(([t, s, p]) => this._createDefaultMemoryTexture(t, s, p))
    );
  }

  triggerFireworks(burstCount = 3) {
    const palette = this.theme.fireworkColors.map((c) => new THREE.Color(c));
    const spawnBurst = (cx, cy, cz, count) => {
      const posAttr = this.fwPoints.geometry.attributes.position;
      const colAttr = this.fwPoints.geometry.attributes.color;
      const alphaAttr = this.fwPoints.geometry.attributes.aAlpha;
      const sizeAttr = this.fwPoints.geometry.attributes.aSize;

      const baseColor = palette[Math.floor(Math.random() * palette.length)];
      const secondary = palette[Math.floor(Math.random() * palette.length)];

      for (let i = 0; i < count; i++) {
        const idx = this.fwCursor;
        this.fwCursor = (this.fwCursor + 1) % FIREWORK_MAX;
        const i3 = idx * 3;

        posAttr.array[i3] = cx;
        posAttr.array[i3 + 1] = cy;
        posAttr.array[i3 + 2] = cz;

        // Spherical burst velocity
        const u = Math.random();
        const v = Math.random();
        const theta = u * 2.0 * Math.PI;
        const phi = Math.acos(2.0 * v - 1.0);
        const speed = 2.6 + Math.random() * 5.2;

        this.fwVel[i3] = Math.sin(phi) * Math.cos(theta) * speed;
        this.fwVel[i3 + 1] = Math.cos(phi) * speed;
        this.fwVel[i3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;

        const life = 1.25 + Math.random() * 0.95;
        this.fwLife[idx] = life;
        this.fwMaxLife[idx] = life;

        const c = Math.random() > 0.35 ? baseColor : secondary;
        colAttr.array[i3] = c.r;
        colAttr.array[i3 + 1] = c.g;
        colAttr.array[i3 + 2] = c.b;
        alphaAttr.array[idx] = 1.0;
        sizeAttr.array[idx] = 1.4 + Math.random() * 1.9;
      }

      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      alphaAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
    };

    for (let b = 0; b < burstCount; b++) {
      setTimeout(() => {
        const x = (Math.random() - 0.5) * 11.5;
        const y = 2.2 + Math.random() * 4.5;
        const z = (Math.random() - 0.5) * 5.0;
        spawnBurst(x, y, z, 280);
      }, b * 240);
    }
  }

  refreshTextTargets(config) {
    this.config = config;
    this.targetMap.TEXT_OPEN = sampleTextPoints(config.openText, MAIN_COUNT);
    this.targetMap.TEXT_OK = sampleTextPoints(config.okText, MAIN_COUNT);
    this.targetMap.TEXT_COUNTDOWN = sampleTextPoints(config.countdownText, MAIN_COUNT);
  }

  applyTheme(themeKey) {
    this.theme = THEMES[themeKey] || THEMES.gold;
    const cPrimary = new THREE.Color(this.theme.primary);
    const cSecondary = new THREE.Color(this.theme.secondary);
    const cAccent = new THREE.Color(this.theme.accent);

    // Update main tree/text particle colors
    const mainColors = this.mainPoints.geometry.attributes.color.array;
    for (let i = 0; i < MAIN_COUNT; i++) {
      const r = Math.random();
      const c = r < 0.52 ? cPrimary : r < 0.85 ? cSecondary : cAccent;
      mainColors[i * 3] = c.r;
      mainColors[i * 3 + 1] = c.g;
      mainColors[i * 3 + 2] = c.b;
    }
    this.mainPoints.geometry.attributes.color.needsUpdate = true;

    // Update vortex colors (core brighter, outer deeper)
    const vortexPos = this.vortexPoints.geometry.attributes.position.array;
    const vortexColors = this.vortexPoints.geometry.attributes.color.array;
    const vCore = new THREE.Color(this.theme.vortexCore);
    const vOuter = new THREE.Color(this.theme.vortexOuter);
    const tmp = new THREE.Color();

    for (let i = 0; i < VORTEX_COUNT; i++) {
      const x = vortexPos[i * 3];
      const z = vortexPos[i * 3 + 2];
      const distRatio = Math.min(1, Math.hypot(x, z) / 10.5);
      tmp.copy(vCore).lerp(vOuter, distRatio * 0.82);
      vortexColors[i * 3] = tmp.r;
      vortexColors[i * 3 + 1] = tmp.g;
      vortexColors[i * 3 + 2] = tmp.b;
    }
    this.vortexPoints.geometry.attributes.color.needsUpdate = true;

    // Update digit colors
    const digitColors = this.digitPoints.geometry.attributes.color.array;
    for (let i = 0; i < DIGIT_COUNT; i++) {
      const c = Math.random() > 0.3 ? cPrimary : cSecondary;
      digitColors[i * 3] = c.r;
      digitColors[i * 3 + 1] = c.g;
      digitColors[i * 3 + 2] = c.b;
    }
    this.digitPoints.geometry.attributes.color.needsUpdate = true;

    // Top star tint
    this.topStarHalo.material.color.set(this.theme.starHalo);
    this.topStarCore.material.color.set(this.theme.starColor);

    // Update photo wall frame tint
    if (this.photoCards) {
      this.photoCards.forEach((card) => {
        if (card.userData.frameMat) {
          card.userData.frameMat.color.set(this.theme.primary);
        }
      });
    }
  }

  setMode(newMode) {
    if (this.mode !== newMode) {
      this.mode = newMode;
      this.morphBurst = 1.0;
      if (newMode !== 'TREE') {
        this.clearPhotoZoom();
      }
    }
  }

  setDigit(digit) {
    this.activeDigit = digit; // null | 1 | 2 | 3
  }

  setBeat(level) {
    this.beatLevel = level;
  }

  setHandParallax(normalizedX) {
    // normalizedX in [0, 1], center 0.5
    this.handParallaxTarget = (normalizedX - 0.5) * 0.7;
  }

  _updateMainParticles(dt, elapsed) {
    const posAttr = this.mainPoints.geometry.attributes.position;
    const pos = posAttr.array;
    const target = this.targetMap[this.mode] || this.targetMap.TREE;

    const isTextMode = this.mode.startsWith('TEXT_');
    const isZoomingPhoto =
      this.isPhotoWallActive() &&
      (this.grabbedByHandIndex !== -1 || this.clickedPhotoIndex !== -1);
    const lerpSpeed = Math.min(1, dt * (isTextMode ? 5.0 : 4.6));

    // Decay burst wave
    this.morphBurst = Math.max(0, this.morphBurst - dt * 1.85);
    const burstAmp = this.morphBurst * 1.45;

    for (let i = 0; i < MAIN_COUNT; i++) {
      const i3 = i * 3;
      let tx = target[i3];
      let ty = target[i3 + 1];
      let tz = target[i3 + 2];

      if (burstAmp > 0.005) {
        tx += this.mainSwirlSeed[i3] * burstAmp;
        ty += this.mainSwirlSeed[i3 + 1] * burstAmp;
        tz += this.mainSwirlSeed[i3 + 2] * burstAmp;
      }

      pos[i3] += (tx - pos[i3]) * lerpSpeed;
      pos[i3 + 1] += (ty - pos[i3 + 1]) * lerpSpeed;
      pos[i3 + 2] += (tz - pos[i3 + 2]) * lerpSpeed;
    }
    posAttr.needsUpdate = true;

    // Tune particle size, crispness, opacity & bloom per mode so Chinese text and zoomed photos stay super crisp!
    let targetSize = 1.0;
    let targetCrisp = 0.0;
    let targetOpacity = 1.0;
    let targetBloom = this.isPhotoWallActive() ? 0.88 : 1.05;

    if (isTextMode) {
      targetSize = 0.44;
      targetCrisp = 1.0;
      targetOpacity = 0.78;
      targetBloom = 0.52;
      const currentY = ((this.treeGroup.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
      this.treeGroup.rotation.y = currentY + (0 - currentY) * Math.min(1, dt * 5.5);
    } else if (isZoomingPhoto) {
      targetSize = 0.92;
      targetCrisp = 0.15;
      targetOpacity = 0.68;
      targetBloom = 0.52;
      this.treeGroup.rotation.y += dt * 0.12;
    } else {
      this.treeGroup.rotation.y += dt * 0.24;
    }

    const smooth = Math.min(1, dt * 4.5);
    this.mainMaterial.uniforms.uSizeScale.value +=
      (targetSize - this.mainMaterial.uniforms.uSizeScale.value) * smooth;
    this.mainMaterial.uniforms.uCrispness.value +=
      (targetCrisp - this.mainMaterial.uniforms.uCrispness.value) * smooth;
    this.mainMaterial.uniforms.uOpacity.value +=
      (targetOpacity - this.mainMaterial.uniforms.uOpacity.value) * smooth;
    this.bloomPass.strength += (targetBloom - this.bloomPass.strength) * smooth;

    this.mainMaterial.uniforms.uTime.value = elapsed;
    this.mainMaterial.uniforms.uBeat.value = this.beatLevel;
  }

  _updatePhotoWall(dt, elapsed) {
    const active = this.isPhotoWallActive();
    const targetVis = active ? 1.0 : 0.0;
    this.photoWallVisibility += (targetVis - this.photoWallVisibility) * Math.min(1, dt * 5.5);

    if (this.photoWallVisibility < 0.01) {
      this.photoWallGroup.visible = false;
      this.hoveredPhotoIndex = -1;
      this.grabbedByHandIndex = -1;
      this.renderer.domElement.style.cursor = 'grab';
      return;
    }

    this.photoWallGroup.visible = true;

    // 1. Raycast using Hand Pointer (priority when hand is present) or Mouse Pointer
    if (this.handPointer.isPresent) {
      const handNDC = new THREE.Vector2(
        this.handPointer.x * 2 - 1,
        -(this.handPointer.y * 2) + 1
      );
      const hitIdx = this._raycastPhoto(handNDC);
      this.hoveredPhotoIndex = hitIdx;

      if (this.handPointer.isPinching) {
        if (this.grabbedByHandIndex === -1 && hitIdx !== -1) {
          this.grabbedByHandIndex = hitIdx;
          this.clickedPhotoIndex = -1;
        }
      } else {
        this.grabbedByHandIndex = -1;
      }
    } else {
      this.grabbedByHandIndex = -1;
      this.hoveredPhotoIndex = this._raycastPhoto(this.mouseNDC);
      this.renderer.domElement.style.cursor =
        this.hoveredPhotoIndex !== -1 ? 'pointer' : 'grab';
    }

    const activeZoomIdx =
      this.grabbedByHandIndex !== -1 ? this.grabbedByHandIndex : this.clickedPhotoIndex;

    // Pause orbit gently while inspecting a zoomed photo
    if (activeZoomIdx === -1) {
      this.photoWallGroup.rotation.y += dt * 0.16;
    }

    // Precompute world-to-local target in front of camera for zoomed photo (like 3D--2025)
    let zoomLocalPos = null;
    let zoomLocalQuat = null;
    if (activeZoomIdx !== -1) {
      this.photoWallGroup.updateWorldMatrix(true, false);
      const forward = new THREE.Vector3(0, 0, -5.8).applyQuaternion(this.camera.quaternion);
      const worldTarget = this.camera.position.clone().add(forward);
      zoomLocalPos = this.photoWallGroup.worldToLocal(worldTarget.clone());

      this._dummyObj.position.copy(worldTarget);
      this._dummyObj.lookAt(this.camera.position);
      this.photoWallGroup.getWorldQuaternion(this._tmpQuat);
      zoomLocalQuat = this._tmpQuat.clone().invert().multiply(this._dummyObj.quaternion);
    }

    const moveSpeed = Math.min(1, dt * 6.0);
    const themeColor = new THREE.Color(this.theme.primary);
    const hoverColor = new THREE.Color('#ffffff');

    for (let i = 0; i < this.photoCards.length; i++) {
      const card = this.photoCards[i];
      const { initialPos, initialQuat, phase, frameMat, photoMat } = card.userData;
      const isZoomed = i === activeZoomIdx;
      const isHovered = i === this.hoveredPhotoIndex && activeZoomIdx === -1;

      if (isZoomed && zoomLocalPos && zoomLocalQuat) {
        card.position.lerp(zoomLocalPos, moveSpeed);
        card.quaternion.slerp(zoomLocalQuat, moveSpeed);
        const s = Math.max(0.001, this.photoWallVisibility * this.photoZoomScale);
        card.scale.lerp(this._tmpVec.set(s, s, s), moveSpeed);
        frameMat.color.lerp(hoverColor, moveSpeed);
        frameMat.opacity += (1.0 - frameMat.opacity) * moveSpeed;
        photoMat.opacity += (1.0 - photoMat.opacity) * moveSpeed;
      } else {
        // Orbit position + gentle float (+ subtle outward pop on hover)
        const popScale = isHovered ? 1.07 : 1.0;
        const targetX = initialPos.x * popScale;
        const targetY = initialPos.y + Math.sin(elapsed * 1.35 + phase) * 0.18;
        const targetZ = initialPos.z * popScale;

        card.position.lerp(this._tmpVec.set(targetX, targetY, targetZ), moveSpeed);
        card.quaternion.slerp(initialQuat, moveSpeed);

        const baseScale =
          this.photoWallVisibility * this.photoFloatScale * (isHovered ? 1.18 : 1.0);
        const s = Math.max(0.001, baseScale);
        card.scale.lerp(this._tmpVec.set(s, s, s), moveSpeed);

        frameMat.color.lerp(isHovered ? hoverColor : themeColor, moveSpeed);
        const targetAlpha = activeZoomIdx !== -1 ? 0.35 : 0.96;
        photoMat.opacity += (targetAlpha - photoMat.opacity) * moveSpeed;
        frameMat.opacity += ((activeZoomIdx !== -1 ? 0.3 : 0.85) - frameMat.opacity) * moveSpeed;
      }
    }
  }

  _updateDigitParticles(dt, elapsed) {
    const targetOpacity = this.activeDigit ? 1.0 : 0.0;
    const currentOpacity = this.digitMaterial.uniforms.uOpacity.value;
    this.digitMaterial.uniforms.uOpacity.value +=
      (targetOpacity - currentOpacity) * Math.min(1, dt * 6.5);

    if (this.digitMaterial.uniforms.uOpacity.value > 0.01) {
      const posAttr = this.digitPoints.geometry.attributes.position;
      const pos = posAttr.array;
      const target =
        (this.activeDigit && this.digitTargets[this.activeDigit]) ||
        this.digitTargets.HIDDEN;
      const speed = Math.min(1, dt * 6.5);

      for (let i = 0; i < DIGIT_COUNT; i++) {
        const i3 = i * 3;
        pos[i3] += (target[i3] - pos[i3]) * speed;
        pos[i3 + 1] += (target[i3 + 1] - pos[i3 + 1]) * speed;
        pos[i3 + 2] += (target[i3 + 2] - pos[i3 + 2]) * speed;
      }
      posAttr.needsUpdate = true;
      this.digitPoints.position.y = 0.35 + Math.sin(elapsed * 2.2) * 0.14;
    }

    this.digitMaterial.uniforms.uTime.value = elapsed;
    this.digitMaterial.uniforms.uBeat.value = this.beatLevel;
  }

  _updateVortexAndStar(dt, elapsed) {
    this.vortexPoints.rotation.y -= dt * (0.14 + this.beatLevel * 0.12);
    this.vortexMaterial.uniforms.uTime.value = elapsed;
    this.vortexMaterial.uniforms.uBeat.value = this.beatLevel;

    // Top star breathes warmly; slightly softer in text mode so title stays crisp
    const isTree = this.mode === 'TREE';
    const baseHalo = isTree ? 4.9 : 3.2;
    const baseCore = isTree ? 1.9 : 1.25;
    const breathe = 1.0 + Math.sin(elapsed * 3.0) * 0.08 + this.beatLevel * 0.25;

    const targetHalo = baseHalo * breathe;
    const targetCore = baseCore * breathe;
    this.topStarHalo.scale.lerp(new THREE.Vector3(targetHalo, targetHalo, 1), dt * 4.5);
    this.topStarCore.scale.lerp(new THREE.Vector3(targetCore, targetCore, 1), dt * 4.5);
  }

  _updateSnow(dt, elapsed) {
    const posAttr = this.snowPoints.geometry.attributes.position;
    const pos = posAttr.array;

    for (let i = 0; i < SNOW_COUNT; i++) {
      const i3 = i * 3;
      pos[i3 + 1] -= this.snowSpeeds[i] * dt;
      pos[i3] += Math.sin(elapsed * 0.6 + i) * 0.004;
      if (pos[i3 + 1] < -14) {
        pos[i3 + 1] = 14;
      }
    }
    posAttr.needsUpdate = true;
    this.snowMaterial.uniforms.uTime.value = elapsed;
  }

  _updateFireworks(dt, elapsed) {
    let anyAlive = false;
    const posAttr = this.fwPoints.geometry.attributes.position;
    const alphaAttr = this.fwPoints.geometry.attributes.aAlpha;
    const pos = posAttr.array;

    for (let i = 0; i < FIREWORK_MAX; i++) {
      if (this.fwLife[i] <= 0) continue;
      anyAlive = true;
      this.fwLife[i] -= dt;
      const i3 = i * 3;

      if (this.fwLife[i] <= 0) {
        alphaAttr.array[i] = 0;
        pos[i3 + 1] = -999;
      } else {
        this.fwVel[i3] *= 0.975;
        this.fwVel[i3 + 1] = this.fwVel[i3 + 1] * 0.975 - 2.3 * dt;
        this.fwVel[i3 + 2] *= 0.975;

        pos[i3] += this.fwVel[i3] * dt;
        pos[i3 + 1] += this.fwVel[i3 + 1] * dt;
        pos[i3 + 2] += this.fwVel[i3 + 2] * dt;

        alphaAttr.array[i] = Math.max(0, this.fwLife[i] / this.fwMaxLife[i]);
      }
    }

    if (anyAlive) {
      posAttr.needsUpdate = true;
      alphaAttr.needsUpdate = true;
    }
    this.fwMaterial.uniforms.uTime.value = elapsed;
  }

  _animate() {
    requestAnimationFrame(() => this._animate());

    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.getElapsedTime();

    this.handParallaxCurrent += (this.handParallaxTarget - this.handParallaxCurrent) * dt * 3.5;
    this.worldGroup.rotation.y = this.handParallaxCurrent;

    this._updateMainParticles(dt, elapsed);
    this._updateDigitParticles(dt, elapsed);
    this._updateVortexAndStar(dt, elapsed);
    this._updateSnow(dt, elapsed);
    this._updateFireworks(dt, elapsed);
    this._updatePhotoWall(dt, elapsed);

    this.controls.update();
    this.composer.render();
  }

  _onResize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const pr = Math.min(window.devicePixelRatio, 2);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);

    this.mainMaterial.uniforms.uPixelRatio.value = pr;
    this.vortexMaterial.uniforms.uPixelRatio.value = pr;
    this.digitMaterial.uniforms.uPixelRatio.value = pr;
    this.snowMaterial.uniforms.uPixelRatio.value = pr;
    this.fwMaterial.uniforms.uPixelRatio.value = pr;
  }
}
