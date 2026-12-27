import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const UPDATE_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
uniform sampler2D uHeightMap;
uniform sampler2D uObstacleMask;
uniform vec2 uDelta;
uniform vec2 uShift;
uniform vec2 uSimCenter;
uniform float uSimSpan;
uniform vec2 uObsOrigin;
uniform float uObsSpan;
uniform float uDamping;
uniform float uPacked;

vec3 decodeHVF(vec4 c) {
  return uPacked > 0.5 ? vec3((c.rg - 0.5) * 2.0, c.b) : c.rgb;
}

vec4 encodeHVF(float h, float v, float foam) {
  if (uPacked > 0.5) {
    return vec4(clamp(h * 0.5 + 0.5, 0.0, 1.0), clamp(v * 0.5 + 0.5, 0.0, 1.0), clamp(foam, 0.0, 1.0), 1.0);
  }
  return vec4(h, v, clamp(foam, 0.0, 1.0), 1.0);
}

float sampleObstacle(vec2 simUv) {
  vec2 wp = uSimCenter + (simUv - 0.5) * uSimSpan;
  vec2 obsUv = (wp - uObsOrigin) / uObsSpan;
  if (obsUv.x < 0.0 || obsUv.x > 1.0 || obsUv.y < 0.0 || obsUv.y > 1.0) return 0.0;
  return texture2D(uObstacleMask, obsUv).r;
}

void main() {
  vec2 uv = vUv + uShift;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    gl_FragColor = encodeHVF(0.0, 0.0, 0.0);
    return;
  }

  // Solid obstacle boundary (Ranger hull, landing pads, hero wreckage)
  float obsC = sampleObstacle(vUv);
  if (obsC > 0.5) {
    gl_FragColor = encodeHVF(0.0, 0.0, 0.0);
    return;
  }

  vec3 hvf = decodeHVF(texture2D(uHeightMap, uv));
  float h = hvf.x;
  float vel = hvf.y;
  float foam = hvf.z;

  // 8-tap isotropic Laplacian with Neumann reflective boundary against solid obstacles!
  vec2 uvL = clamp(uv - vec2(uDelta.x, 0.0), 0.0, 1.0);
  vec2 uvR = clamp(uv + vec2(uDelta.x, 0.0), 0.0, 1.0);
  vec2 uvD = clamp(uv - vec2(0.0, uDelta.y), 0.0, 1.0);
  vec2 uvU = clamp(uv + vec2(0.0, uDelta.y), 0.0, 1.0);

  vec3 sL = decodeHVF(texture2D(uHeightMap, uvL));
  vec3 sR = decodeHVF(texture2D(uHeightMap, uvR));
  vec3 sD = decodeHVF(texture2D(uHeightMap, uvD));
  vec3 sU = decodeHVF(texture2D(uHeightMap, uvU));

  float obsL = sampleObstacle(vUv - vec2(uDelta.x, 0.0));
  float obsR = sampleObstacle(vUv + vec2(uDelta.x, 0.0));
  float obsD = sampleObstacle(vUv - vec2(0.0, uDelta.y));
  float obsU = sampleObstacle(vUv + vec2(0.0, uDelta.y));

  float hL = obsL > 0.5 ? h : sL.x;
  float hR = obsR > 0.5 ? h : sR.x;
  float hD = obsD > 0.5 ? h : sD.x;
  float hU = obsU > 0.5 ? h : sU.x;

  float nLD = decodeHVF(texture2D(uHeightMap, clamp(uv + vec2(-uDelta.x, -uDelta.y), 0.0, 1.0))).x;
  float nRD = decodeHVF(texture2D(uHeightMap, clamp(uv + vec2( uDelta.x, -uDelta.y), 0.0, 1.0))).x;
  float nLU = decodeHVF(texture2D(uHeightMap, clamp(uv + vec2(-uDelta.x,  uDelta.y), 0.0, 1.0))).x;
  float nRU = decodeHVF(texture2D(uHeightMap, clamp(uv + vec2( uDelta.x,  uDelta.y), 0.0, 1.0))).x;

  float avg = (hL + hR + hD + hU) * 0.2 + (nLD + nRD + nLU + nRU) * 0.05;
  vel += (avg - h) * 1.85;
  vel *= uDamping;
  h += vel;
  h *= 0.9965;

  // Subtle aerated foam build-up when waves slap against solid hull/debris boundaries + crisp natural decay
  float wallContact = max(max(obsL, obsR), max(obsD, obsU));
  float foamAvg = (sL.z + sR.z + sD.z + sU.z) * 0.25;
  foam = mix(foam, foamAvg, 0.24) * 0.962 + wallContact * abs(vel) * 0.24;

  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float borderFade = smoothstep(0.0, 0.07, edge);
  h *= borderFade;
  vel *= borderFade;
  foam *= borderFade;

  gl_FragColor = encodeHVF(clamp(h, -1.0, 1.0), clamp(vel, -1.0, 1.0), foam);
}
`;

const DROP_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
uniform sampler2D uHeightMap;
uniform vec2 uCenter;
uniform vec2 uDir;
uniform float uRadius;
uniform float uStrength;
uniform float uFoamStrength;
uniform float uPacked;

vec3 decodeHVF(vec4 c) {
  return uPacked > 0.5 ? vec3((c.rg - 0.5) * 2.0, c.b) : c.rgb;
}
vec4 encodeHVF(float h, float v, float foam) {
  if (uPacked > 0.5) {
    return vec4(clamp(h * 0.5 + 0.5, 0.0, 1.0), clamp(v * 0.5 + 0.5, 0.0, 1.0), clamp(foam, 0.0, 1.0), 1.0);
  }
  return vec4(h, v, clamp(foam, 0.0, 1.0), 1.0);
}

void main() {
  vec3 hvf = decodeHVF(texture2D(uHeightMap, vUv));
  vec2 rel = vUv - uCenter;
  float dirLen = length(uDir);

  if (dirLen > 0.01) {
    // Directional Kelvin bow wave (pushed crest ahead + trailing low-pressure wake trough & aerated foam!)
    vec2 fwd = uDir / dirLen;
    vec2 right = vec2(-fwd.y, fwd.x);
    float along = dot(rel, fwd) / max(uRadius, 0.0001);
    float across = dot(rel, right) / max(uRadius, 0.0001);

    // Elongated wake envelope along motion direction
    float r2 = (along * 0.72) * (along * 0.72) + (across * 1.15) * (across * 1.15);
    if (r2 < 1.8) {
      float env = exp(-r2 * 2.4);
      // Forward bow crest (+along) and trailing depression (-along)
      float bowCrest = exp(-pow(along - 0.52, 2.0) * 5.2 - pow(across, 2.0) * 3.0) * uStrength;
      // Lateral V-wake arms fanning outward behind the leg
      float vSpread = abs(across) - max(0.0, -along) * 0.42;
      float vArms = exp(-pow(vSpread, 2.0) * 7.0) * smoothstep(0.1, -0.35, along) * exp(-pow(along + 0.5, 2.0) * 2.2) * uStrength * 0.65;
      float trough = -exp(-pow(along + 0.25, 2.0) * 4.5 - pow(across, 2.0) * 5.0) * uStrength * 0.88;

      float dh = (bowCrest + vArms + trough) * env;
      hvf.x = clamp(hvf.x + dh, -1.0, 1.0);
      hvf.y = clamp(hvf.y + dh * 0.55, -1.0, 1.0);

      float wakeFoam = exp(-pow(along + 0.35, 2.0) * 3.0 - pow(across, 2.0) * 4.5) * uFoamStrength;
      hvf.z = clamp(hvf.z + wakeFoam * env, 0.0, 1.0);
    }
  } else {
    float d = length(rel);
    if (d < uRadius) {
      float x = d / uRadius;
      float drop = cos(x * 3.14159265 * 0.5);
      drop = drop * drop * uStrength;
      // Slight surrounding displaced crest rim matching real water mass displacement
      float rim = sin(x * 3.14159265) * (-uStrength * 0.25);
      hvf.x = clamp(hvf.x + drop + rim, -1.0, 1.0);
      hvf.y = clamp(hvf.y + drop * 0.52, -1.0, 1.0);
      float fRing = sin(x * 3.14159265) * uFoamStrength;
      hvf.z = clamp(hvf.z + fRing, 0.0, 1.0);
    }
  }
  gl_FragColor = encodeHVF(hvf.x, hvf.y, hvf.z);
}
`;

interface PendingDrop {
  wx: number;
  wz: number;
  dirX: number;
  dirZ: number;
  radius: number;
  strength: number;
  foam: number;
}

export class WaterSimulation {
  /** High-resolution 512x512 HalfFloat shallow-water ripple heightfield (4x crisper wakes!) */
  public readonly size = 512;
  public readonly worldSpan = 44; // tight 8.6cm texel spacing around astronaut & Ranger!
  public readonly center = new THREE.Vector2(0, 0);
  public readonly isPacked: boolean;
  public readonly typeLabel: string;

  private readonly obsSize = 512;
  private readonly obsOrigin = new THREE.Vector2(-64, -64);
  private readonly obsSpan = 128;
  private readonly obstacleMask: THREE.DataTexture;

  private readonly simScene: THREE.Scene;
  private readonly simCamera: THREE.OrthographicCamera;
  private readonly quad: THREE.Mesh;
  private readonly updateMat: THREE.ShaderMaterial;
  private readonly dropMat: THREE.ShaderMaterial;
  private targetA: THREE.WebGLRenderTarget;
  private targetB: THREE.WebGLRenderTarget;
  private pendingDrops: PendingDrop[] = [];
  private initialized = false;
  private accumTime = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const extHalf = renderer.extensions.get('EXT_color_buffer_half_float');
    const extFloat = renderer.extensions.get('EXT_color_buffer_float');
    const useHalfFloat = isWebGL2 && Boolean(extFloat || extHalf);

    const type = useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.isPacked = !useHalfFloat;
    this.typeLabel = useHalfFloat ? 'HalfFloat512' : 'UnsignedByte512';

    const opts: THREE.RenderTargetOptions = {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    };

    this.targetA = new THREE.WebGLRenderTarget(this.size, this.size, opts);
    this.targetB = new THREE.WebGLRenderTarget(this.size, this.size, opts);

    const obsData = new Uint8Array(this.obsSize * this.obsSize * 4);
    this.obstacleMask = new THREE.DataTexture(obsData, this.obsSize, this.obsSize, THREE.RGBAFormat);
    this.obstacleMask.minFilter = THREE.NearestFilter;
    this.obstacleMask.magFilter = THREE.NearestFilter;
    this.obstacleMask.wrapS = THREE.ClampToEdgeWrapping;
    this.obstacleMask.wrapT = THREE.ClampToEdgeWrapping;
    this.obstacleMask.needsUpdate = true;

    this.simScene = new THREE.Scene();
    this.simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.updateMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: UPDATE_FRAG,
      uniforms: {
        uHeightMap: { value: null },
        uObstacleMask: { value: this.obstacleMask },
        uDelta: { value: new THREE.Vector2(1 / this.size, 1 / this.size) },
        uShift: { value: new THREE.Vector2(0, 0) },
        uSimCenter: { value: new THREE.Vector2(0, 0) },
        uSimSpan: { value: this.worldSpan },
        uObsOrigin: { value: this.obsOrigin.clone() },
        uObsSpan: { value: this.obsSpan },
        uDamping: { value: 0.976 },
        uPacked: { value: this.isPacked ? 1 : 0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.dropMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DROP_FRAG,
      uniforms: {
        uHeightMap: { value: null },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uDir: { value: new THREE.Vector2(0, 0) },
        uRadius: { value: 0.02 },
        uStrength: { value: -0.25 },
        uFoamStrength: { value: 0.35 },
        uPacked: { value: this.isPacked ? 1 : 0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.updateMat);
    this.simScene.add(this.quad);
  }

  /**
   * Rasterizes solid water-line obstacles (Ranger landing pads, submerged hull belly, hero wreckage)
   * into a world-space mask so shallow water waves reflect realistically off solid geometry!
   */
  public setObstacles(
    rangerPos: readonly [number, number, number],
    rangerYaw: number,
    colliders: ReadonlyArray<{ x: number; z: number; radius: number }>
  ): void {
    const data = this.obstacleMask.image.data as Uint8Array;
    data.fill(0);

    const cosY = Math.cos(-rangerYaw);
    const sinY = Math.sin(-rangerYaw);
    const pads: Array<[number, number, number]> = [
      [-1.78, 5.2, 0.72],
      [1.78, 5.2, 0.72],
      [-2.92, -5.2, 0.78],
      [2.92, -5.2, 0.78],
    ];

    for (let iy = 0; iy < this.obsSize; iy++) {
      const wz = this.obsOrigin.y + ((iy + 0.5) / this.obsSize) * this.obsSpan;
      for (let ix = 0; ix < this.obsSize; ix++) {
        const wx = this.obsOrigin.x + ((ix + 0.5) / this.obsSize) * this.obsSpan;
        let blocked = false;

        // Check Ranger landing gear pads + lower ramp contact footprint
        const rx = wx - rangerPos[0];
        const rz = wz - rangerPos[2];
        const lx = rx * cosY - rz * sinY;
        const lz = rx * sinY + rz * cosY;

        for (let p = 0; p < pads.length; p++) {
          const dx = lx - pads[p][0];
          const dz = lz - pads[p][1];
          if (dx * dx + dz * dz < pads[p][2] * pads[p][2]) {
            blocked = true;
            break;
          }
        }
        // Boarding ramp submerged tongue
        if (!blocked && Math.abs(lx) < 0.78 && lz > -12.2 && lz < -8.8) {
          blocked = true;
        }

        // Check hero wreckage colliders
        if (!blocked) {
          for (let c = 0; c < colliders.length; c++) {
            const dx = wx - colliders[c].x;
            const dz = wz - colliders[c].z;
            const r = colliders[c].radius * 0.85;
            if (dx * dx + dz * dz < r * r) {
              blocked = true;
              break;
            }
          }
        }

        if (blocked) {
          const o = (iy * this.obsSize + ix) * 4;
          data[o] = 255;
          data[o + 1] = 255;
          data[o + 2] = 255;
          data[o + 3] = 255;
        }
      }
    }
    this.obstacleMask.needsUpdate = true;
  }

  public addDrop(worldX: number, worldZ: number, radiusMeters: number, strength: number, foamStrength = 0.48): void {
    if (this.pendingDrops.length > 48) return;
    this.pendingDrops.push({ wx: worldX, wz: worldZ, dirX: 0, dirZ: 0, radius: radiusMeters, strength, foam: foamStrength });
  }

  public addWake(worldX: number, worldZ: number, radiusMeters: number, strength: number, foamStrength: number): void {
    this.addDrop(worldX, worldZ, radiusMeters, strength, foamStrength);
  }

  /** Emits a directional V-shaped Kelvin wake & trailing foam along leg motion vector! */
  public addDirectionalWake(
    worldX: number,
    worldZ: number,
    velX: number,
    velZ: number,
    radiusMeters: number,
    strength: number,
    foamStrength: number
  ): void {
    if (this.pendingDrops.length > 48) return;
    this.pendingDrops.push({
      wx: worldX,
      wz: worldZ,
      dirX: velX,
      dirZ: velZ,
      radius: radiusMeters,
      strength,
      foam: foamStrength,
    });
  }

  public update(renderer: THREE.WebGLRenderer, playerX: number, playerZ: number, dt: number): void {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    if (!this.initialized) {
      const clearVal = this.isPacked ? 0.5 : 0.0;
      const oldClearColor = new THREE.Color();
      renderer.getClearColor(oldClearColor);
      const oldAlpha = renderer.getClearAlpha();
      renderer.setClearColor(new THREE.Color(clearVal, clearVal, 0.0), 1);
      renderer.setRenderTarget(this.targetA);
      renderer.clear();
      renderer.setRenderTarget(this.targetB);
      renderer.clear();
      renderer.setClearColor(oldClearColor, oldAlpha);
      this.center.set(playerX, playerZ);
      this.initialized = true;
    }

    const texelWorld = this.worldSpan / this.size;
    const snappedX = Math.round(playerX / texelWorld) * texelWorld;
    const snappedZ = Math.round(playerZ / texelWorld) * texelWorld;
    const shiftX = (snappedX - this.center.x) / this.worldSpan;
    const shiftZ = (snappedZ - this.center.y) / this.worldSpan;
    this.center.set(snappedX, snappedZ);

    if (this.pendingDrops.length > 0) {
      this.quad.material = this.dropMat;
      for (const d of this.pendingDrops) {
        const u = (d.wx - this.center.x) / this.worldSpan + 0.5;
        const v = (d.wz - this.center.y) / this.worldSpan + 0.5;
        if (u > -0.1 && u < 1.1 && v > -0.1 && v < 1.1) {
          this.dropMat.uniforms.uHeightMap.value = this.targetA.texture;
          this.dropMat.uniforms.uCenter.value.set(u, v);
          this.dropMat.uniforms.uDir.value.set(d.dirX, d.dirZ);
          this.dropMat.uniforms.uRadius.value = d.radius / this.worldSpan;
          this.dropMat.uniforms.uStrength.value = d.strength;
          this.dropMat.uniforms.uFoamStrength.value = d.foam;
          renderer.setRenderTarget(this.targetB);
          renderer.render(this.simScene, this.simCamera);
          this.swap();
        }
      }
      this.pendingDrops.length = 0;
    }

    this.accumTime = Math.min(this.accumTime + dt, 0.055);
    const stepDt = 1 / 60;
    let firstStep = true;
    this.quad.material = this.updateMat;
    this.updateMat.uniforms.uSimCenter.value.copy(this.center);
    while (this.accumTime >= stepDt * 0.5) {
      this.updateMat.uniforms.uHeightMap.value = this.targetA.texture;
      this.updateMat.uniforms.uShift.value.set(firstStep ? shiftX : 0, firstStep ? shiftZ : 0);
      renderer.setRenderTarget(this.targetB);
      renderer.render(this.simScene, this.simCamera);
      this.swap();
      this.accumTime -= stepDt;
      firstStep = false;
      if (this.accumTime < 0) {
        this.accumTime = 0;
        break;
      }
    }

    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
  }

  private swap(): void {
    const tmp = this.targetA;
    this.targetA = this.targetB;
    this.targetB = tmp;
  }

  public getTexture(): THREE.Texture {
    return this.targetA.texture;
  }

  public dispose(): void {
    this.targetA.dispose();
    this.targetB.dispose();
    this.obstacleMask.dispose();
    this.quad.geometry.dispose();
    this.updateMat.dispose();
    this.dropMat.dispose();
  }
}
