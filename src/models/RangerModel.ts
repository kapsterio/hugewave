import * as THREE from 'three';
import { PART_DEFINITIONS, PartId, RANGER_POS, RANGER_YAW } from '../types';
import { TextureLibrary } from '../utils/textures';
import { buildSalvagePartMesh } from './SalvagePartModels';

export interface RepairBayVisual {
  id: PartId;
  root: THREE.Group;
  worldAnchor: THREE.Vector3;
  ledMat: THREE.MeshStandardMaterial;
  installedMesh: THREE.Group;
  damagedCore: THREE.Group;
  installed: boolean;
}

const PLUME_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewDir;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PLUME_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewDir;
uniform float uTime;
uniform float uThrust;
uniform float uInner;

float pHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float pNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(pHash(i), pHash(i + vec2(1, 0)), f.x), mix(pHash(i + vec2(0, 1)), pHash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float along = clamp(vUv.y, 0.0, 1.0);
  float edge = pow(abs(dot(normalize(vNormal), normalize(vViewDir))), uInner > 0.5 ? 1.35 : 2.35);

  // Animated turbulent plasma advection breaking up rigid geometric cone silhouettes!
  float turb = pNoise(vec2(vUv.x * 12.0, along * 9.0 + uTime * 22.0)) * 0.6 + pNoise(vec2(vUv.x * 24.0, along * 18.0 + uTime * 34.0)) * 0.4;
  float diamonds = 0.5 + 0.5 * sin((1.0 - along) * 44.0 - uTime * 72.0 + turb * 1.4);
  float flicker = 0.85 + 0.22 * turb;
  float body = pow(along, uInner > 0.5 ? 1.2 : 1.85) * edge * (0.58 + 0.55 * diamonds) * (0.65 + 0.55 * turb);

  vec3 outerCol = mix(vec3(0.14, 0.48, 0.96), vec3(0.76, 0.92, 1.0), smoothstep(0.18, 0.92, along));
  vec3 innerCol = mix(vec3(0.76, 0.92, 1.0), vec3(1.0, 0.99, 0.96), smoothstep(0.1, 0.72, along * diamonds + along * 0.48));
  vec3 col = mix(outerCol, innerCol, uInner);

  float alpha = body * smoothstep(0.04, 0.26, along) * (1.0 - smoothstep(0.86, 1.0, along)) * uThrust * flicker;
  gl_FragColor = vec4(col * (uInner > 0.5 ? 2.4 : 1.35), clamp(alpha * (uInner > 0.5 ? 1.15 : 0.62), 0.0, 0.95));
}
`;

/**
 * Builds a sleek 24-station aerospace lofted shell using CLEAN PLANAR UVs (X/Z projection for
 * deck/belly, Y/Z for flanks) and duplicate crease edges along major chines so panel lines stay
 * 100% razor-straight with ZERO diagonal zigzag triangle seams!
 */
function buildCleanAerospaceHull(
  evalStation: (t: number) => {
    z: number;
    bellyW: number;
    bellyY: number;
    chineW: number;
    chineY: number;
    shoulderW: number;
    shoulderY: number;
    spineW: number;
    spineY: number;
  },
  stationsCount: number,
  uScale = 0.14,
  vScale = 0.11
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  type Station = ReturnType<typeof evalStation>;
  const stations: Station[] = [];
  for (let s = 0; s <= stationsCount; s++) stations.push(evalStation(s / stationsCount));

  // Separate crisp creased quad strips so EVERY aerodynamic chine catches a sharp highlight!
  const addStrip = (
    pickA: (st: Station) => [number, number],
    pickB: (st: Station) => [number, number],
    uvMode: 'xz' | 'yz'
  ) => {
    const base = positions.length / 3;
    for (let s = 0; s <= stationsCount; s++) {
      const st = stations[s];
      const [ax, ay] = pickA(st);
      const [bx, by] = pickB(st);
      positions.push(ax, ay, st.z, bx, by, st.z);
      if (uvMode === 'xz') {
        uvs.push(ax * uScale + 0.5, st.z * vScale + 0.5, bx * uScale + 0.5, st.z * vScale + 0.5);
      } else {
        uvs.push(ay * uScale * 1.4, st.z * vScale + 0.5, by * uScale * 1.4, st.z * vScale + 0.5);
      }
      normals.push(0, 1, 0, 0, 1, 0);
    }
    for (let s = 0; s < stationsCount; s++) {
      const i0 = base + s * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      // Verified outward winding: (b - a) x (c - a)
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  };

  // Belly (bottom face, normal -Y)
  addStrip((s) => [-s.bellyW, s.bellyY], (s) => [s.bellyW, s.bellyY], 'xz');
  // Starboard lower chine
  addStrip((s) => [s.bellyW, s.bellyY], (s) => [s.chineW, s.chineY], 'yz');
  // Starboard upper flank
  addStrip((s) => [s.chineW, s.chineY], (s) => [s.shoulderW, s.shoulderY], 'yz');
  // Starboard deck shoulder
  addStrip((s) => [s.shoulderW, s.shoulderY], (s) => [s.spineW, s.spineY], 'xz');
  // Dorsal spine top (normal +Y)
  addStrip((s) => [s.spineW, s.spineY], (s) => [-s.spineW, s.spineY], 'xz');
  // Port deck shoulder
  addStrip((s) => [-s.spineW, s.spineY], (s) => [-s.shoulderW, s.shoulderY], 'xz');
  // Port upper flank
  addStrip((s) => [-s.shoulderW, s.shoulderY], (s) => [-s.chineW, s.chineY], 'yz');
  // Port lower chine
  addStrip((s) => [-s.chineW, s.chineY], (s) => [-s.bellyW, s.bellyY], 'yz');

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class RangerModel {
  public readonly root = new THREE.Group();
  public readonly hullGroup = new THREE.Group();
  public readonly bays = new Map<PartId, RepairBayVisual>();
  public readonly boardingAnchorLocal = new THREE.Vector3(0, 0.25, -10.8);
  public readonly cockpitScreenMats: THREE.MeshStandardMaterial[] = [];
  public readonly engineCoreMats: THREE.MeshStandardMaterial[] = [];
  public readonly plumeMeshes: THREE.Mesh[] = [];
  public readonly plumeMats: THREE.ShaderMaterial[] = [];
  public readonly floodLights: THREE.SpotLight[] = [];
  public readonly beaconLight: THREE.PointLight;
  public readonly beaconBulbMat: THREE.MeshStandardMaterial;
  public readonly launchBounceLight: THREE.PointLight;
  public readonly baySparkPositions: THREE.Vector3[] = [];
  public readonly exhaustWorldPos = new THREE.Vector3();

  private rampPivot = new THREE.Group();
  private gearGroups: THREE.Group[] = [];
  private cabinLight: THREE.PointLight;
  private floodCones: THREE.Mesh[] = [];

  constructor(textures: TextureLibrary) {
    this.root.position.set(RANGER_POS[0], RANGER_POS[1], RANGER_POS[2]);
    this.root.rotation.y = RANGER_YAW;

    this.hullGroup.rotation.set(0.032, 0, -0.022);
    this.root.add(this.hullGroup);

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xd0d6db,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: textures.rangerHull.roughnessMap,
      metalnessMap: textures.rangerHull.metalnessMap,
      roughness: 0.68,
      metalness: 0.16,
    });

    const tileMat = new THREE.MeshStandardMaterial({
      color: 0x262b30,
      map: textures.heatTiles.map,
      normalMap: textures.heatTiles.normalMap,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughnessMap: textures.heatTiles.roughnessMap,
      roughness: 0.80,
      metalness: 0.18,
    });

    const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x23292f, roughness: 0.44, metalness: 0.82 });
    const sootMat = new THREE.MeshStandardMaterial({ color: 0x0e1216, roughness: 0.95, metalness: 0.18 });
    const titaniumMat = new THREE.MeshStandardMaterial({ color: 0x7b858f, roughness: 0.26, metalness: 0.92 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd2, roughness: 0.14, metalness: 0.98 });
    const heatBlueMat = new THREE.MeshStandardMaterial({ color: 0x324051, roughness: 0.26, metalness: 0.92 });

    const canopyGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x09131c,
      roughness: 0.04,
      metalness: 0.25,
      transparent: true,
      opacity: 0.72,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      ior: 1.52,
      reflectivity: 1.0,
    });

    // Parametric lifting-body station curve matching Interstellar Ranger proportions (~18.3m long)
    const hullProfile = (t: number) => {
      const z = THREE.MathUtils.lerp(-8.25, 10.05, t);
      // Width swells cleanly around aft engine bay, tapers smoothly to sharp stealth nose
      const wScale = Math.pow(Math.max(0.0, 1.0 - Math.pow(Math.max(0.0, (t - 0.18) / 0.82), 1.48)), 0.76);
      const bellyW = 0.28 + 2.98 * wScale;
      const chineW = 0.42 + 3.74 * wScale;
      const shoulderW = 0.26 + 3.06 * wScale;
      const spineW = 0.14 + 1.30 * wScale;

      const bellyY = THREE.MathUtils.lerp(0.24, 0.62, Math.pow(t, 1.8));
      const chineY = THREE.MathUtils.lerp(0.84, 0.76, t);
      const hScale = Math.pow(Math.max(0.0, 1.0 - Math.pow(Math.max(0.0, (t - 0.28) / 0.72), 1.55)), 0.82);
      const shoulderY = 0.86 + 1.56 * hScale;
      const spineY = 0.90 + 2.04 * hScale;

      return { z, bellyW, bellyY, chineW, chineY, shoulderW, shoulderY, spineW, spineY };
    };

    // 1. Main Smooth 24-Station Aerospace Hull with split chine creases & planar UVs!
    const hullGeo = buildCleanAerospaceHull(hullProfile, 24, 0.14, 0.11);
    const mainHull = new THREE.Mesh(hullGeo, hullMat);
    mainHull.castShadow = true;
    mainHull.receiveShadow = true;
    this.hullGroup.add(mainHull);

    // 2. Integrated Dark TPS Ceramic Heat-Tile Belly Shield
    const bellyGeo = buildCleanAerospaceHull((t) => {
      const p = hullProfile(t);
      return {
        z: p.z,
        bellyW: p.bellyW * 0.98,
        bellyY: p.bellyY - 0.24,
        chineW: p.chineW * 0.96,
        chineY: p.bellyY + 0.18,
        shoulderW: p.chineW * 0.93,
        shoulderY: p.bellyY + 0.36,
        spineW: p.bellyW * 0.75,
        spineY: p.bellyY + 0.20,
      };
    }, 24, 0.22, 0.20);
    const bellyMesh = new THREE.Mesh(bellyGeo, tileMat);
    bellyMesh.castShadow = true;
    bellyMesh.receiveShadow = true;
    this.hullGroup.add(bellyMesh);

    // Flush reinforced carbon-carbon nose tip cap blending cleanly into hull belly
    const noseCap = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.52, 0.85, 8), tileMat);
    noseCap.rotation.x = Math.PI / 2;
    noseCap.scale.set(1.38, 1.0, 0.56);
    noseCap.position.set(0, 0.66, 9.72);
    this.hullGroup.add(noseCap);

    // 3. Canted Delta Wings with dark leading-edge TPS strips & RCS pods
    for (const side of [-1, 1]) {
      const wingShape = new THREE.Shape();
      wingShape.moveTo(0, -4.1);
      wingShape.lineTo(1.82 * side, -7.85);
      wingShape.lineTo(1.70 * side, -8.55);
      wingShape.lineTo(0, -8.55);
      wingShape.closePath();

      const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.26,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 2,
      });
      wingGeo.rotateX(Math.PI / 2);
      const wing = new THREE.Mesh(wingGeo, hullMat);
      wing.position.set(side * 3.16, 0.94, 0.15);
      wing.rotation.z = side * -0.14;
      wing.castShadow = true;
      wing.receiveShadow = true;
      this.hullGroup.add(wing);

      const leStrip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 4.25), tileMat);
      leStrip.position.set(side * 4.04, 0.84, -5.85);
      leStrip.rotation.y = side * -0.48;
      leStrip.castShadow = true;
      this.hullGroup.add(leStrip);

      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 1.48), darkMetalMat);
      pod.position.set(side * 4.82, 0.76, -8.0);
      pod.castShadow = true;
      this.hullGroup.add(pod);

      const navBulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 8, 8),
        new THREE.MeshBasicMaterial({ color: side < 0 ? 0xff3b30 : 0x34c759 })
      );
      navBulb.position.set(side * 5.0, 0.76, -8.15);
      this.hullGroup.add(navBulb);
    }

    // 4. Dorsal Spine trimmed cleanly ahead of rear transom bulkhead (zero overhang!)
    const spine = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.34, 6.8), hullMat);
    spine.position.set(0, 2.68, -4.65);
    spine.castShadow = true;
    spine.receiveShadow = true;
    this.hullGroup.add(spine);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.10, 8.6), darkMetalMat);
      rail.position.set(side * 1.24, 2.74, -3.4);
      rail.rotation.x = 0.04;
      rail.castShadow = true;
      this.hullGroup.add(rail);

      for (let k = 0; k < 5; k++) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.06, 0.44), darkMetalMat);
        louver.position.set(side * 2.12, 2.54, -3.5 - k * 0.90);
        louver.rotation.z = side * -0.25;
        this.hullGroup.add(louver);
      }

      const decalMat = new THREE.MeshBasicMaterial({
        map: textures.rangerMarking,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      });
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), decalMat);
      decal.position.set(side * 3.16, 1.92, -0.5);
      decal.rotation.order = 'YXZ';
      decal.rotation.y = side > 0 ? Math.PI / 2 - 0.12 : -Math.PI / 2 + 0.12;
      decal.rotation.x = -0.37;
      this.hullGroup.add(decal);
    }

    // Dorsal docking ring hatch
    const dockRing = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 1.04, 0.22, 24), titaniumMat);
    dockRing.position.set(0, 3.06, -3.4);
    dockRing.castShadow = true;
    this.hullGroup.add(dockRing);
    const dockInner = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.64, 0.26, 24), darkMetalMat);
    dockInner.position.set(0, 3.06, -3.4);
    this.hullGroup.add(dockInner);

    // Distress beacon
    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.18, 12), darkMetalMat);
    beaconBase.position.set(0, 3.10, -6.5);
    this.hullGroup.add(beaconBase);
    this.beaconBulbMat = new THREE.MeshStandardMaterial({
      color: 0xffaa33,
      emissive: 0xff8800,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const beaconBulb = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 12), this.beaconBulbMat);
    beaconBulb.position.set(0, 3.24, -6.5);
    this.hullGroup.add(beaconBulb);
    this.beaconLight = new THREE.PointLight(0xff8c1a, 7, 16, 2);
    this.beaconLight.position.set(0, 3.55, -6.5);
    this.hullGroup.add(this.beaconLight);

    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, 1.5, 6), titaniumMat);
    ant.position.set(-0.62, 3.74, -7.1);
    ant.rotation.x = -0.18;
    this.hullGroup.add(ant);

    // 5. Panoramic Cockpit Canopy raised clearly PROUD above nose slope!
    const cockpitGroup = new THREE.Group();
    cockpitGroup.position.set(0, 2.02, 3.65);
    this.hullGroup.add(cockpitGroup);

    const tub = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.30, 3.35), sootMat);
    tub.position.set(0, 0.0, -0.35);
    tub.rotation.x = 0.25;
    cockpitGroup.add(tub);

    // Center throttle/avionics console ridge
    const consoleMid = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 1.35), darkMetalMat);
    consoleMid.position.set(0, 0.16, -0.05);
    cockpitGroup.add(consoleMid);

    for (const sx of [-0.56, 0.56]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.14), darkMetalMat);
      seat.position.set(sx, 0.28, -0.72);
      seat.rotation.x = -0.22;
      cockpitGroup.add(seat);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.26, 6), titaniumMat);
      stick.position.set(sx, 0.16, -0.12);
      cockpitGroup.add(stick);

      const screenMat = new THREE.MeshStandardMaterial({
        color: 0xff5533,
        emissive: 0xff4422,
        emissiveIntensity: 0.9,
        roughness: 0.2,
      });
      this.cockpitScreenMats.push(screenMat);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.14), screenMat);
      screen.position.set(sx, 0.28, 0.38);
      screen.rotation.x = -0.38;
      cockpitGroup.add(screen);
    }

    const glassMain = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.08, 2.86), canopyGlassMat);
    glassMain.position.set(0, 0.48, -0.05);
    glassMain.rotation.x = 0.27;
    cockpitGroup.add(glassMain);
    for (const side of [-1, 1]) {
      const glassSide = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 2.48), canopyGlassMat);
      glassSide.position.set(side * 1.12, 0.32, -0.18);
      glassSide.rotation.z = side * -0.50;
      glassSide.rotation.x = 0.25;
      cockpitGroup.add(glassSide);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 2.98), darkMetalMat);
      strut.position.set(side * 0.94, 0.49, -0.05);
      strut.rotation.x = 0.27;
      cockpitGroup.add(strut);
    }
    const centerStrut = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 2.98), darkMetalMat);
    centerStrut.position.set(0, 0.51, -0.05);
    centerStrut.rotation.x = 0.27;
    cockpitGroup.add(centerStrut);

    // 6. Hermetically Sealed Beveled Trapezoidal Rear Transom Bulkhead + Recessed Aerospike Engines
    const aft = hullProfile(0);
    const transomShape = new THREE.Shape();
    transomShape.moveTo(-aft.bellyW, aft.bellyY);
    transomShape.lineTo(aft.bellyW, aft.bellyY);
    transomShape.lineTo(aft.chineW, aft.chineY);
    transomShape.lineTo(aft.shoulderW, aft.shoulderY);
    transomShape.lineTo(aft.spineW, aft.spineY);
    transomShape.lineTo(-aft.spineW, aft.spineY);
    transomShape.lineTo(-aft.shoulderW, aft.shoulderY);
    transomShape.lineTo(-aft.chineW, aft.chineY);
    transomShape.closePath();

    const transomGeo = new THREE.ExtrudeGeometry(transomShape, {
      depth: 0.42,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    const transom = new THREE.Mesh(transomGeo, darkMetalMat);
    transom.position.set(0, 0, -8.56);
    transom.castShadow = true;
    transom.receiveShadow = true;
    this.hullGroup.add(transom);

    // Subtle structural bulkhead ribs, maintenance access panels & hydraulic latch boxes on rear transom
    const darkHeatAlloyMat = new THREE.MeshStandardMaterial({ color: 0x262d34, roughness: 0.64, metalness: 0.68 });
    for (const sx of [-1, 1]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.52, 0.14), titaniumMat);
      rib.position.set(sx * 2.78, 1.28, -8.58);
      this.hullGroup.add(rib);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.42, 0.12), darkHeatAlloyMat);
      panel.position.set(sx * 1.76, 2.04, -8.58);
      this.hullGroup.add(panel);
      const latch = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.15), titaniumMat);
      latch.position.set(sx * 1.76, 2.04, -8.61);
      this.hullGroup.add(latch);
      const lowerSeam = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.08, 0.12), sootMat);
      lowerSeam.position.set(sx * 1.76, 0.60, -8.58);
      this.hullGroup.add(lowerSeam);
    }

    const engineGroup = new THREE.Group();
    engineGroup.position.set(0, 1.24, -8.62);
    this.hullGroup.add(engineGroup);

    for (const side of [-1, 1]) {
      const cx = side * 1.76;
      const cowlTop = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.14, 0.88), heatBlueMat);
      cowlTop.position.set(cx, 0.39, -0.34);
      engineGroup.add(cowlTop);
      const cowlBot = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.14, 0.88), heatBlueMat);
      cowlBot.position.set(cx, -0.35, -0.34);
      engineGroup.add(cowlBot);
      for (const ex of [-0.82, 0.82]) {
        const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.82, 0.88), heatBlueMat);
        cheek.position.set(cx + ex, 0.02, -0.34);
        engineGroup.add(cheek);
      }

      const throat = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.62, 0.56), sootMat);
      throat.position.set(cx, 0.02, -0.26);
      engineGroup.add(throat);

      const rampBar = new THREE.Mesh(new THREE.BoxGeometry(1.50, 0.14, 0.68), darkHeatAlloyMat);
      rampBar.position.set(cx, 0.02, -0.44);
      rampBar.rotation.x = 0.08;
      engineGroup.add(rampBar);

      for (let v = -2; v <= 2; v++) {
        const vane = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.56, 0.32), darkMetalMat);
        vane.position.set(cx + v * 0.31, 0.02, -0.56);
        engineGroup.add(vane);
      }

      // Subtle recessed aerospike throat emitter (dark idle, ignites white-blue on launch!)
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0x16222e,
        emissive: 0x58b8ff,
        emissiveIntensity: 0.05,
        roughness: 0.35,
      });
      this.engineCoreMats.push(coreMat);
      for (const rowY of [-0.10, 0.14]) {
        const stripMesh = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.045, 0.06), coreMat);
        stripMesh.position.set(cx, rowY, -0.48);
        engineGroup.add(stripMesh);
      }

      for (const isInner of [0, 1]) {
        const len = isInner ? 17.5 : 28.0;
        const rStart = isInner ? 0.42 : 0.82;
        const rEnd = isInner ? 0.10 : 1.55;
        const plumeGeo = new THREE.CylinderGeometry(rEnd, rStart, len, 24, 1, true);
        plumeGeo.rotateX(Math.PI / 2);
        plumeGeo.translate(0, 0, -len * 0.5);
        const plumeMat = new THREE.ShaderMaterial({
          vertexShader: PLUME_VERT,
          fragmentShader: PLUME_FRAG,
          uniforms: { uTime: { value: 0 }, uThrust: { value: 0 }, uInner: { value: isInner } },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const plume = new THREE.Mesh(plumeGeo, plumeMat);
        plume.scale.set(isInner ? 1.15 : 1.38, isInner ? 0.48 : 0.72, 1.0);
        plume.position.set(cx, 0.02, -0.82);
        plume.visible = false;
        engineGroup.add(plume);
        this.plumeMeshes.push(plume);
        this.plumeMats.push(plumeMat);
      }
    }

    const header = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.24, 0.62), darkMetalMat);
    header.position.set(0, 0.74, -0.02);
    engineGroup.add(header);
    const thresh = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.22, 0.62), darkMetalMat);
    thresh.position.set(0, -0.68, -0.02);
    engineGroup.add(thresh);

    // Recessed Aft Airlock Vestibule (seated cleanly between twin aerospike nozzles!)
    const tunnelGroup = new THREE.Group();
    tunnelGroup.position.set(0, 0.0, 0.07);
    engineGroup.add(tunnelGroup);
    const tBack = new THREE.Mesh(new THREE.BoxGeometry(1.52, 1.38, 0.14), sootMat);
    tBack.position.set(0, 0, 0.24);
    tunnelGroup.add(tBack);
    for (const sx of [-0.74, 0.74]) {
      const tWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.38, 0.95), darkMetalMat);
      tWall.position.set(sx, 0, -0.22);
      tunnelGroup.add(tWall);
    }
    const tCeil = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.14, 0.95), darkMetalMat);
    tCeil.position.set(0, 0.66, -0.22);
    tunnelGroup.add(tCeil);
    const tFloor = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.14, 0.95), titaniumMat);
    tFloor.position.set(0, -0.62, -0.22);
    tunnelGroup.add(tFloor);
    for (let r = 0; r < 3; r++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.07, 0.08), titaniumMat);
      rib.position.set(0, 0.56, -0.52 + r * 0.30);
      tunnelGroup.add(rib);
    }
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.03, 0.16),
      new THREE.MeshBasicMaterial({ color: 0xffd7a4 })
    );
    strip.position.set(0, 0.58, -0.22);
    tunnelGroup.add(strip);
    this.cabinLight = new THREE.PointLight(0xffb566, 12, 9, 2);
    this.cabinLight.position.set(0, 0.38, -0.35);
    tunnelGroup.add(this.cabinLight);

    // Lowered boarding ramp with side safety rails & hydraulic struts plunging beneath the refracted water!
    this.rampPivot.position.set(0, 0.68, -8.98);
    this.rampPivot.rotation.x = -0.36;
    const rampDeck = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.12, 3.85), titaniumMat);
    rampDeck.position.set(0, 0, -1.88);
    rampDeck.castShadow = true;
    rampDeck.receiveShadow = true;
    this.rampPivot.add(rampDeck);
    for (const s of [-0.68, 0.68]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 3.85), darkMetalMat);
      curb.position.set(s, 0.12, -1.88);
      this.rampPivot.add(curb);
      const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 1.45, 8), chromeMat);
      piston.position.set(s, 0.52, -0.82);
      piston.rotation.x = 0.65;
      this.rampPivot.add(piston);
    }
    for (let t = 0; t < 9; t++) {
      const tread = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.045, 0.11), darkMetalMat);
      tread.position.set(0, 0.075, -0.32 - t * 0.40);
      this.rampPivot.add(tread);
    }
    this.hullGroup.add(this.rampPivot);

    // 7. Detailed Oleo-Pneumatic Landing Gear (chrome shock pistons, scissor links, hydraulic tubes, footpads resting on seabed!)
    const strutCoords: Array<[number, number, number]> = [
      [-1.78, 0.16, 5.2],
      [1.78, 0.16, 5.2],
      [-2.92, 0.16, -5.2],
      [2.92, 0.16, -5.2],
    ];
    for (const [sx, sy, sz] of strutCoords) {
      const g = new THREE.Group();
      g.position.set(sx, sy, sz);
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.95), tileMat);
      flap.position.set(Math.sign(sx) * -0.18, -0.12, 0);
      flap.rotation.z = Math.sign(sx) * 0.95;
      g.add(flap);

      const upperStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.62, 12), darkMetalMat);
      upperStrut.position.set(Math.sign(sx) * 0.10, -0.22, 0);
      upperStrut.rotation.z = Math.sign(sx) * 0.30;
      g.add(upperStrut);
      const oleoPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.62, 12), chromeMat);
      oleoPiston.position.set(Math.sign(sx) * 0.26, -0.62, 0);
      oleoPiston.rotation.z = Math.sign(sx) * 0.30;
      g.add(oleoPiston);

      const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.98, 8), titaniumMat);
      brace.position.set(Math.sign(sx) * 0.04, -0.34, 0.26);
      brace.rotation.x = 0.55;
      g.add(brace);

      // Curved braided hydraulic hose along leg
      const hoseCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.05, -0.12),
        new THREE.Vector3(Math.sign(sx) * 0.22, -0.35, -0.20),
        new THREE.Vector3(Math.sign(sx) * 0.32, -0.78, -0.08),
      ]);
      const hose = new THREE.Mesh(new THREE.TubeGeometry(hoseCurve, 10, 0.018, 6, false), sootMat);
      g.add(hose);

      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.60, 0.16, 8), darkMetalMat);
      pad.position.set(Math.sign(sx) * 0.36, -0.84, 0);
      pad.receiveShadow = true;
      g.add(pad);
      this.hullGroup.add(g);
      this.gearGroups.push(g);
    }

    // 8. Forward Landing Floodlights
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.11, 0.08),
        new THREE.MeshBasicMaterial({ color: 0xfff5e0 })
      );
      lamp.position.set(side * 1.42, 0.68, 8.7);
      this.hullGroup.add(lamp);
      const spot = new THREE.SpotLight(0xeef6ff, 14, 34, Math.PI * 0.22, 0.7, 1.5);
      spot.position.set(side * 1.42, 0.72, 8.85);
      spot.target.position.set(side * 2.2, -0.3, 24);
      this.hullGroup.add(spot);
      this.hullGroup.add(spot.target);
      this.floodLights.push(spot);

      const coneGeo = new THREE.ConeGeometry(2.2, 9.5, 16, 1, true);
      coneGeo.translate(0, -4.75, 0);
      coneGeo.rotateX(-Math.PI / 2 - 0.06);
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0xdcebf7,
        transparent: true,
        opacity: 0.012,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(side * 1.42, 0.68, 8.8);
      this.hullGroup.add(cone);
      this.floodCones.push(cone);
    }

    this.launchBounceLight = new THREE.PointLight(0x88ccff, 0, 42, 1.4);
    this.launchBounceLight.position.set(0, -2.5, -5.0);
    this.hullGroup.add(this.launchBounceLight);

    // 9. 5 Detailed Flush Service Bays with Braided Wire Looms at Astronaut Chest Welding Height!
    const flushBayCoords: Record<PartId, { pos: [number, number, number]; normal: [number, number, number] }> = {
      igniter: { pos: [-3.74, 0.98, -6.1], normal: [-0.94, 0.34, 0.0] },
      coolant: { pos: [3.84, 0.98, -2.2], normal: [0.94, 0.34, 0.0] },
      fuel_cell: { pos: [3.74, 0.98, -6.1], normal: [0.94, 0.34, 0.0] },
      avionics: { pos: [-2.96, 0.96, 3.0], normal: [-0.90, 0.30, 0.30] },
      relay: { pos: [-3.84, 0.98, -2.2], normal: [-0.94, 0.34, 0.0] },
    };

    for (const def of PART_DEFINITIONS) {
      const cfg = flushBayCoords[def.id];
      const bayGroup = new THREE.Group();
      bayGroup.position.set(...cfg.pos);
      const normal = new THREE.Vector3(...cfg.normal).normalize();
      bayGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);

      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.82, 0.22), darkMetalMat);
      frame.castShadow = true;
      bayGroup.add(frame);

      const cavity = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.62, 0.24), sootMat);
      cavity.position.z = 0.02;
      bayGroup.add(cavity);

      const damagedCore = new THREE.Group();
      for (const cy of [-0.14, 0.12]) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.68, 8), titaniumMat);
        pipe.rotation.z = Math.PI / 2;
        pipe.position.set(0, cy, 0.13);
        damagedCore.add(pipe);
      }
      // Braided curved conduit loom hanging loosely in damaged bay
      const loomCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.32, 0.20, 0.14),
        new THREE.Vector3(-0.08, 0.02, 0.22),
        new THREE.Vector3(0.28, -0.18, 0.14),
      ]);
      const loom = new THREE.Mesh(
        new THREE.TubeGeometry(loomCurve, 12, 0.022, 6, false),
        new THREE.MeshStandardMaterial({ color: 0x9b5a2e, roughness: 0.4, metalness: 0.78 })
      );
      damagedCore.add(loom);

      const hazard = new THREE.Mesh(
        new THREE.BoxGeometry(1.0, 0.07, 0.05),
        new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.65 })
      );
      hazard.position.set(0, -0.37, 0.14);
      damagedCore.add(hazard);
      bayGroup.add(damagedCore);

      const installedMesh = buildSalvagePartMesh(def.id, textures);
      installedMesh.scale.setScalar(0.64);
      installedMesh.position.set(0, 0, 0.14);
      installedMesh.visible = false;
      bayGroup.add(installedMesh);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xff3b30,
        emissive: 0xff2b20,
        emissiveIntensity: 2.1,
        roughness: 0.2,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.06), ledMat);
      led.position.set(0, 0.46, 0.12);
      bayGroup.add(led);

      this.hullGroup.add(bayGroup);
      this.bays.set(def.id, {
        id: def.id,
        root: bayGroup,
        worldAnchor: new THREE.Vector3(),
        ledMat,
        installedMesh,
        damagedCore,
        installed: false,
      });
    }

    this.root.updateMatrixWorld(true);
    this.refreshBayAnchors();
  }

  public refreshBayAnchors(): void {
    for (const bay of this.bays.values()) {
      bay.root.getWorldPosition(bay.worldAnchor);
      bay.worldAnchor.y = 0;
    }
    this.exhaustWorldPos.set(0, 0.5, -10.5);
    this.hullGroup.localToWorld(this.exhaustWorldPos);
  }

  public getBoardingWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    out.copy(this.boardingAnchorLocal);
    this.root.localToWorld(out);
    out.y = 0;
    return out;
  }

  public setBayInstalled(id: PartId, installed: boolean): void {
    const bay = this.bays.get(id);
    if (!bay) return;
    bay.installed = installed;
    bay.installedMesh.visible = installed;
    bay.damagedCore.visible = !installed;
    if (installed) {
      bay.ledMat.color.setHex(0x34e27a);
      bay.ledMat.emissive.setHex(0x28c76f);
      bay.ledMat.emissiveIntensity = 1.9;
    } else {
      bay.ledMat.color.setHex(0xff3b30);
      bay.ledMat.emissive.setHex(0xff2b20);
      bay.ledMat.emissiveIntensity = 2.1;
    }
  }

  public update(time: number, installedCount: number, launchProgress: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 4.4);
    const beaconMult = installedCount >= 5 ? 0.25 : 0.35 + pulse * 0.85;
    this.beaconBulbMat.emissiveIntensity = 0.85 + beaconMult * 1.35;
    this.beaconLight.intensity = 3 + beaconMult * 7;

    this.baySparkPositions.length = 0;
    for (const bay of this.bays.values()) {
      if (!bay.installed) {
        const blink = Math.sin(time * 7.2 + bay.worldAnchor.x) > -0.15 ? 1 : 0.15;
        bay.ledMat.emissiveIntensity = blink * 2.0;
        const p = new THREE.Vector3();
        bay.root.getWorldPosition(p);
        this.baySparkPositions.push(p);
      }
    }

    const screenColor =
      installedCount === 5
        ? new THREE.Color(0x38e59b)
        : installedCount >= 3
          ? new THREE.Color(0x4fc3ff)
          : new THREE.Color(0xff5533);
    const screenFlicker = installedCount === 5 ? 1.2 : 0.72 + 0.35 * Math.sin(time * 9.3);
    for (const sm of this.cockpitScreenMats) {
      sm.color.copy(screenColor);
      sm.emissive.copy(screenColor);
      sm.emissiveIntensity = screenFlicker;
    }

    if (launchProgress > 0) {
      const rampClose = Math.min(1, launchProgress * 5.0);
      this.rampPivot.rotation.x = THREE.MathUtils.lerp(-0.36, 1.45, rampClose);
      const level = Math.min(1, launchProgress * 3.5);
      const liftT = Math.max(0, launchProgress - 0.18) / 0.82;
      const altitude = Math.pow(liftT, 1.95) * 165;
      const forward = Math.pow(liftT, 2.05) * 125;
      const pitch = -Math.min(0.50, Math.pow(liftT, 1.15) * 0.56);

      this.hullGroup.rotation.set(
        THREE.MathUtils.lerp(0.032, pitch, level),
        0,
        THREE.MathUtils.lerp(-0.022, 0, level)
      );
      this.root.position.set(
        RANGER_POS[0] + Math.sin(RANGER_YAW) * forward,
        RANGER_POS[1] + altitude,
        RANGER_POS[2] + Math.cos(RANGER_YAW) * forward
      );
      for (const g of this.gearGroups) {
        g.visible = liftT < 0.20;
        g.scale.y = THREE.MathUtils.lerp(1, 0.05, Math.min(1, liftT * 5.0));
      }

      const thrust = Math.min(1, launchProgress * 3.4);
      for (const em of this.engineCoreMats) em.emissiveIntensity = 1.8 + thrust * 9.5;
      for (let i = 0; i < this.plumeMeshes.length; i++) {
        this.plumeMeshes[i].visible = thrust > 0.04;
        this.plumeMats[i].uniforms.uTime.value = time;
        this.plumeMats[i].uniforms.uThrust.value = thrust;
      }
      this.launchBounceLight.intensity = thrust * 75 * (0.9 + 0.15 * Math.sin(time * 48));
      this.cabinLight.intensity = 12 * (1 - rampClose * 0.85);
      for (const c of this.floodCones) (c.material as THREE.MeshBasicMaterial).opacity = 0.012 * (1 - liftT * 0.8);
    } else {
      this.rampPivot.rotation.x = -0.36;
      this.hullGroup.rotation.set(0.032, 0, -0.022);
      this.root.position.set(RANGER_POS[0], RANGER_POS[1], RANGER_POS[2]);
      for (const g of this.gearGroups) {
        g.visible = true;
        g.scale.y = 1;
      }
      for (const em of this.engineCoreMats) em.emissiveIntensity = 0.05 + installedCount * 0.06 + (installedCount === 5 ? 0.04 * Math.sin(time * 3.2) : 0);
      for (const pm of this.plumeMeshes) pm.visible = false;
      this.launchBounceLight.intensity = 0;
    }

    this.exhaustWorldPos.set(0, 0.4, -10.5);
    this.hullGroup.localToWorld(this.exhaustWorldPos);
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
