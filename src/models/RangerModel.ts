import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PART_DEFINITIONS, PartId, RANGER_POS, RANGER_YAW } from '../types';
import { TextureLibrary } from '../utils/textures';
import { applyWorldWetness, WorldWetnessUniforms } from '../utils/wetness';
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
  public beaconLight!: THREE.PointLight;
  public beaconBulbMat!: THREE.MeshStandardMaterial;
  public launchBounceLight!: THREE.PointLight;
  public readonly baySparkPositions: THREE.Vector3[] = [];
  public readonly exhaustWorldPos = new THREE.Vector3();

  private rampPivot = new THREE.Group();
  private gearGroups: THREE.Object3D[] = [];
  private cabinLight!: THREE.PointLight;
  public readonly floodCones: THREE.Mesh[] = [];

  private constructor() {}

  public static async load(
    textures: TextureLibrary,
    wetness: WorldWetnessUniforms
  ): Promise<RangerModel> {
    const ranger = new RangerModel();
    ranger.root.position.set(RANGER_POS[0], RANGER_POS[1], RANGER_POS[2]);
    ranger.root.rotation.y = RANGER_YAW;
    ranger.hullGroup.rotation.set(0.032, 0, -0.022);
    ranger.root.add(ranger.hullGroup);

    // High-resolution weathered aerospace PBR materials + baked BVHTree AO/scorch vertexColors + waterline wetness!
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xe6e1d5,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: textures.rangerHull.roughnessMap,
      metalnessMap: textures.rangerHull.metalnessMap,
      roughness: 0.86,
      metalness: 0.14,
      vertexColors: true,
    });
    applyWorldWetness(hullMat, wetness, 'ranger_hull_wet_v2', 0.48);

    const panelDarkMat = new THREE.MeshStandardMaterial({
      color: 0x626668,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(1.20, 1.20),
      roughnessMap: textures.rangerHull.roughnessMap,
      roughness: 0.78,
      metalness: 0.36,
      vertexColors: true,
    });
    applyWorldWetness(panelDarkMat, wetness, 'ranger_panel_wet_v2', 0.44);

    const tileMat = new THREE.MeshStandardMaterial({
      color: 0x26282a,
      map: textures.heatTiles.map,
      normalMap: textures.heatTiles.normalMap,
      normalScale: new THREE.Vector2(1.90, 1.90),
      roughnessMap: textures.heatTiles.roughnessMap,
      roughness: 0.90,
      metalness: 0.14,
      vertexColors: true,
    });
    applyWorldWetness(tileMat, wetness, 'ranger_tile_wet_v2', 0.48);

    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x282c30,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: textures.rangerHull.roughnessMap,
      roughness: 0.62,
      metalness: 0.74,
      vertexColors: true,
    });
    applyWorldWetness(darkMetalMat, wetness, 'ranger_dark_wet_v2', 0.44);

    const sootMat = new THREE.MeshStandardMaterial({
      color: 0x0e1012,
      roughness: 0.96,
      metalness: 0.12,
      vertexColors: true,
    });
    applyWorldWetness(sootMat, wetness, 'ranger_soot_wet_v2', 0.36);

    const titaniumMat = new THREE.MeshStandardMaterial({
      color: 0x767c82,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(0.70, 0.70),
      roughnessMap: textures.rangerHull.roughnessMap,
      roughness: 0.42,
      metalness: 0.86,
      vertexColors: true,
    });
    applyWorldWetness(titaniumMat, wetness, 'ranger_ti_wet_v2', 0.44);

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xbac2ca,
      roughness: 0.18,
      metalness: 0.96,
      vertexColors: true,
    });
    applyWorldWetness(chromeMat, wetness, 'ranger_chrome_wet_v2', 0.42);

    const heatBlueMat = new THREE.MeshStandardMaterial({
      color: 0x2c323a,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: textures.rangerHull.roughnessMap,
      roughness: 0.46,
      metalness: 0.84,
      vertexColors: true,
    });
    applyWorldWetness(heatBlueMat, wetness, 'ranger_heatblue_wet_v2', 0.40);

    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xa66232,
      roughness: 0.36,
      metalness: 0.90,
      vertexColors: true,
    });
    applyWorldWetness(copperMat, wetness, 'ranger_copper_wet_v2', 0.38);

    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xc28a24,
      roughness: 0.72,
      metalness: 0.10,
      vertexColors: true,
    });
    applyWorldWetness(hazardMat, wetness, 'ranger_hazard_wet_v2', 0.38);

    const canopyGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x04090f,
      roughness: 0.04,
      metalness: 0.38,
      transparent: true,
      opacity: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.025,
      ior: 1.54,
      reflectivity: 1.0,
      envMapIntensity: 2.2,
    });

    const cockpitScreenMat = new THREE.MeshStandardMaterial({
      color: 0xff5533,
      emissive: 0xff4422,
      emissiveIntensity: 1.0,
      roughness: 0.2,
    });
    ranger.cockpitScreenMats.push(cockpitScreenMat);

    const navRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    const navGreenMat = new THREE.MeshBasicMaterial({ color: 0x34c759 });
    const warmLightMat = new THREE.MeshBasicMaterial({ color: 0xffd7a4 });
    const floodLampMat = new THREE.MeshBasicMaterial({ color: 0xfff5e0 });

    const mapMat = (name: string): THREE.Material => {
      switch (name) {
        case 'RangerHull': return hullMat;
        case 'RangerPanelDark': return panelDarkMat;
        case 'HeatTiles': return tileMat;
        case 'TitaniumAlloy': return titaniumMat;
        case 'DarkAlloy': return darkMetalMat;
        case 'HeatBluedAlloy': return heatBlueMat;
        case 'ChromePiston': return chromeMat;
        case 'SootBlack': return sootMat;
        case 'CopperAlloy': return copperMat;
        case 'HazardYellow': return hazardMat;
        case 'CanopyGlass': return canopyGlassMat;
        case 'CockpitScreen': return cockpitScreenMat;
        case 'NavRed': return navRedMat;
        case 'NavGreen': return navGreenMat;
        case 'WarmCabinLight': return warmLightMat;
        case 'FloodLamp': return floodLampMat;
        default: return darkMetalMat;
      }
    };

    const bindMaterials = (node: THREE.Object3D) => {
      node.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const mname = m?.name || 'DarkAlloy';
        obj.material = mapMat(mname);
        obj.castShadow = mname !== 'CanopyGlass';
        obj.receiveShadow = true;
      });
    };

    // Load sculpted Blender 5.3 Ranger GLB!
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync('/models/ranger.glb');

    const bodyNode = gltf.scene.getObjectByName('RangerRoot');
    if (bodyNode) {
      bindMaterials(bodyNode);
      ranger.hullGroup.add(bodyNode);
    }

    const gearNode = gltf.scene.getObjectByName('RangerGearRoot');
    if (gearNode) {
      bindMaterials(gearNode);
      ranger.hullGroup.add(gearNode);
      ranger.gearGroups.push(gearNode);
    }

    const rampNode = gltf.scene.getObjectByName('RangerRampRoot');
    ranger.rampPivot.position.set(0, 0.68, -8.98);
    ranger.rampPivot.rotation.x = -0.36;
    if (rampNode) {
      bindMaterials(rampNode);
      ranger.rampPivot.add(rampNode);
    }
    ranger.hullGroup.add(ranger.rampPivot);

    // Side NASA / "01" weathered hull decals conforming cleanly to mid-aft faceted flanks (matching reference!)
    for (const side of [-1, 1]) {
      const decalMat = new THREE.MeshBasicMaterial({
        map: textures.rangerMarking,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      });
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(3.45, 1.08), decalMat);
      decal.position.set(side * 3.56, 1.48, -2.55);
      decal.rotation.order = 'YXZ';
      decal.rotation.y = side > 0 ? Math.PI / 2 - 0.06 : -Math.PI / 2 + 0.06;
      decal.rotation.x = -0.58;
      ranger.hullGroup.add(decal);
    }

    // Distress strobe bulb + light on dorsal mast
    ranger.beaconBulbMat = new THREE.MeshStandardMaterial({
      color: 0xffaa33,
      emissive: 0xff8800,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const beaconBulb = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 12), ranger.beaconBulbMat);
    beaconBulb.position.set(0, 3.06, -6.5);
    ranger.hullGroup.add(beaconBulb);
    ranger.beaconLight = new THREE.PointLight(0xff8c1a, 7, 16, 2);
    ranger.beaconLight.position.set(0, 3.38, -6.5);
    ranger.hullGroup.add(ranger.beaconLight);

    // Warm interior aft airlock vestibule illumination spilling down the boarding ramp
    ranger.cabinLight = new THREE.PointLight(0xffb566, 13, 10, 2);
    ranger.cabinLight.position.set(0, 1.62, -9.02);
    ranger.hullGroup.add(ranger.cabinLight);

    // Twin Linear Aerospike engine glow emitters & launch plasma shock-diamond plumes
    const engineGroup = new THREE.Group();
    engineGroup.position.set(0, 1.24, -8.78);
    ranger.hullGroup.add(engineGroup);

    for (const side of [-1, 1]) {
      const cx = side * 1.76;
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0x16222e,
        emissive: 0x58b8ff,
        emissiveIntensity: 0.05,
        roughness: 0.35,
      });
      ranger.engineCoreMats.push(coreMat);
      for (const rowY of [-0.12, 0.16]) {
        const stripMesh = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.045, 0.06), coreMat);
        stripMesh.position.set(cx, rowY, -0.52);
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
        plume.position.set(cx, 0.02, -0.86);
        plume.visible = false;
        engineGroup.add(plume);
        ranger.plumeMeshes.push(plume);
        ranger.plumeMats.push(plumeMat);
      }
    }

    // Forward Landing Floodlights tucked beside twin nose intakes
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(0xeef6ff, 14, 34, Math.PI * 0.22, 0.7, 1.5);
      spot.position.set(side * 1.74, 0.66, 9.35);
      spot.target.position.set(side * 2.2, -0.3, 24);
      ranger.hullGroup.add(spot);
      ranger.hullGroup.add(spot.target);
      ranger.floodLights.push(spot);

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
      cone.position.set(side * 1.74, 0.64, 9.30);
      ranger.hullGroup.add(cone);
      ranger.floodCones.push(cone);
    }

    ranger.launchBounceLight = new THREE.PointLight(0x88ccff, 0, 42, 1.4);
    ranger.launchBounceLight.position.set(0, -2.5, -5.0);
    ranger.hullGroup.add(ranger.launchBounceLight);

    // 5 Detailed Flush Service Bays with Braided Wire Looms at Astronaut Chest Welding Height!
    const flushBayCoords: Record<PartId, { pos: [number, number, number]; normal: [number, number, number] }> = {
      igniter: { pos: [-3.98, 0.98, -6.1], normal: [-0.92, 0.39, 0.0] },
      coolant: { pos: [3.96, 0.98, -2.2], normal: [0.92, 0.39, 0.0] },
      fuel_cell: { pos: [3.98, 0.98, -6.1], normal: [0.92, 0.39, 0.0] },
      avionics: { pos: [-3.30, 0.96, 3.0], normal: [-0.88, 0.36, 0.28] },
      relay: { pos: [-3.96, 0.98, -2.2], normal: [-0.92, 0.39, 0.0] },
    };

    const withWhiteVC = <T extends THREE.BufferGeometry>(geo: T): T => {
      const count = geo.attributes.position.count;
      const colors = new Float32Array(count * 3).fill(1.0);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return geo;
    };

    for (const def of PART_DEFINITIONS) {
      const cfg = flushBayCoords[def.id];
      const bayGroup = new THREE.Group();
      bayGroup.position.set(...cfg.pos);
      const normal = new THREE.Vector3(...cfg.normal).normalize();
      bayGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);

      const frame = new THREE.Mesh(withWhiteVC(new THREE.BoxGeometry(1.06, 0.84, 0.22)), darkMetalMat);
      frame.castShadow = true;
      bayGroup.add(frame);

      const cavity = new THREE.Mesh(withWhiteVC(new THREE.BoxGeometry(0.86, 0.64, 0.24)), sootMat);
      cavity.position.z = 0.02;
      bayGroup.add(cavity);

      const damagedCore = new THREE.Group();
      for (const cy of [-0.14, 0.12]) {
        const pipe = new THREE.Mesh(withWhiteVC(new THREE.CylinderGeometry(0.028, 0.028, 0.68, 8)), titaniumMat);
        pipe.rotation.z = Math.PI / 2;
        pipe.position.set(0, cy, 0.13);
        damagedCore.add(pipe);
      }
      const loomCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.32, 0.20, 0.14),
        new THREE.Vector3(-0.08, 0.02, 0.22),
        new THREE.Vector3(0.28, -0.18, 0.14),
      ]);
      const loom = new THREE.Mesh(
        withWhiteVC(new THREE.TubeGeometry(loomCurve, 12, 0.022, 6, false)),
        copperMat
      );
      damagedCore.add(loom);

      const hazard = new THREE.Mesh(withWhiteVC(new THREE.BoxGeometry(1.0, 0.07, 0.05)), hazardMat);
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

      ranger.hullGroup.add(bayGroup);
      ranger.bays.set(def.id, {
        id: def.id,
        root: bayGroup,
        worldAnchor: new THREE.Vector3(),
        ledMat,
        installedMesh,
        damagedCore,
        installed: false,
      });
    }

    ranger.root.updateMatrixWorld(true);
    ranger.refreshBayAnchors();
    return ranger;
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
      this.cabinLight.intensity = 13 * (1 - rampClose * 0.85);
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
