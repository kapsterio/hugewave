import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TextureLibrary } from '../utils/textures';

export interface AstronautWetnessUniforms {
  uTime: { value: number };
  uWaterLevel: { value: number };
  uSurgeWetness: { value: number };
}

export interface AstronautRig {
  root: THREE.Group;
  bodyScene: THREE.Group;
  bones: Record<string, THREE.Bone>;
  restQuats: Record<string, THREE.Quaternion>;
  restHipsPos: THREE.Vector3;

  // Visibility list: in True First-Person mode we hide ONLY helmet/neck/backpack in main pass
  // so the EXACT SAME real full-body arms, gloved hands, wrist chrono, torso & legs are used in both 1P and 3P!
  headMeshes: THREE.Object3D[];
  welderTorchMeshes: THREE.Object3D[];

  carryAnchor: THREE.Group;
  torchTip: THREE.Object3D;
  headLampLeft: THREE.SpotLight;
  backpackLedMat: THREE.MeshStandardMaterial;
  wetnessUniforms: AstronautWetnessUniforms;

  leftFootWorld: THREE.Vector3;
  rightFootWorld: THREE.Vector3;
  leftHandWorld: THREE.Vector3;
  rightHandWorld: THREE.Vector3;
}

/**
 * Injects physically motivated dynamic water-line darkening, capillary wicking,
 * glossy wet-film roughness drop, and surge drenching into any Standard/Physical material.
 */
function applyDynamicWetness(
  mat: THREE.MeshStandardMaterial,
  wetnessUniforms: AstronautWetnessUniforms,
  isFirstPerson: boolean
): void {
  mat.customProgramCacheKey = () => (isFirstPerson ? 'eva_wet_fp_v1' : 'eva_wet_body_v1');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetTime = wetnessUniforms.uTime;
    shader.uniforms.uWaterLevel = wetnessUniforms.uWaterLevel;
    shader.uniforms.uSurgeWetness = wetnessUniforms.uSurgeWetness;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWetWorldPos;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vWetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWetTime;
        uniform float uWaterLevel;
        uniform float uSurgeWetness;
        varying vec3 vWetWorldPos;

        float computeEvaWetness() {
          float waveEdge = 0.035 * sin(vWetWorldPos.x * 11.0 + vWetWorldPos.z * 9.0)
                         + 0.020 * cos(vWetWorldPos.x * 23.0 - vWetWorldPos.z * 19.0);
          float wl = uWaterLevel + waveEdge;
          float submerged = 1.0 - smoothstep(wl - 0.04, wl + 0.05, vWetWorldPos.y);
          // Capillary wicking band creeping ~38cm up wet fabric above waterline
          float wick = (1.0 - smoothstep(wl, wl + 0.38, vWetWorldPos.y)) * 0.78;
          // Animated dripping streaks after tidal surge impact or heavy wading splash
          float streak = 0.5 + 0.5 * sin(vWetWorldPos.x * 36.0 + vWetWorldPos.z * 36.0 + sin(vWetWorldPos.y * 10.0 - uWetTime * 2.4) * 1.6);
          float drench = uSurgeWetness * (0.48 + 0.52 * streak);
          return clamp(max(max(submerged, wick), drench), 0.0, 1.0);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float evaWet = computeEvaWetness();
        // Wet Nomex/rubber absorbs internal scatter -> darker, slightly cooler slate tint
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.46, 0.50), evaWet);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Thin liquid water film drops surface roughness for crisp wet sky/Gargantua highlights
        roughnessFactor = mix(roughnessFactor, 0.11, evaWet * 0.90);`
      );
  };
}

function configureAstronautMaterials(
  root: THREE.Object3D,
  textures: TextureLibrary,
  wetnessUniforms: AstronautWetnessUniforms,
  isFirstPerson: boolean
): { backpackLedMat: THREE.MeshStandardMaterial | null } {
  let backpackLedMat: THREE.MeshStandardMaterial | null = null;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = !isFirstPerson;
    obj.receiveShadow = true;
    obj.frustumCulled = false;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const replaced = mats.map((m) => {
      const name = m.name || '';
      const srcStd = m instanceof THREE.MeshStandardMaterial ? m : null;
      // Preserve Blender Cycles-baked maps if present in the GLB!
      const bakedAo = srcStd?.aoMap ?? null;
      const bakedNormal = srcStd?.normalMap ?? null;
      const bakedMap = srcStd?.map ?? null;
      const bakedRough = srcStd?.roughnessMap ?? null;

      const hasVertexColors = Boolean(obj.geometry.getAttribute('color'));

      if (name === 'SuitFabric' || name === 'SuitPanelDark' || name === 'GloveFabric') {
        const isGlove = name === 'GloveFabric';
        const isDarkPanel = name === 'SuitPanelDark';
        const mat = new THREE.MeshPhysicalMaterial({
          name,
          color: isGlove ? 0x2c3035 : isDarkPanel ? 0x454846 : 0xd6d0c3,
          map: bakedMap ?? textures.suitFabric.map,
          normalMap: bakedNormal ?? textures.suitFabric.normalMap,
          normalScale: new THREE.Vector2(isGlove ? 2.0 : 2.35, isGlove ? 2.0 : 2.35),
          roughnessMap: bakedRough ?? textures.suitFabric.roughnessMap,
          aoMap: bakedAo,
          aoMapIntensity: bakedAo ? 1.0 : 0.0,
          roughness: isGlove ? 0.90 : 1.0,
          metalness: 0.0,
          // Low dry envMapIntensity eliminates glossy plastic/vinyl IBL glare on woven canvas!
          envMapIntensity: isGlove ? 0.42 : 0.24,
          sheen: isGlove ? 0.22 : 0.34,
          sheenRoughness: 0.92,
          sheenColor: new THREE.Color(isGlove ? 0x4a5058 : isDarkPanel ? 0x626660 : 0xcfcac0),
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'SuitWetCalf') {
        const mat = new THREE.MeshPhysicalMaterial({
          name,
          color: 0xc2bcb0,
          map: bakedMap ?? textures.suitFabric.map,
          normalMap: bakedNormal ?? textures.suitFabric.normalMap,
          normalScale: new THREE.Vector2(2.2, 2.2),
          roughnessMap: bakedRough ?? textures.suitFabric.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.96,
          metalness: 0.0,
          envMapIntensity: 0.35,
          sheen: 0.26,
          sheenRoughness: 0.90,
          sheenColor: new THREE.Color(0xb8b4aa),
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'PackShell') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0xd8d3c8,
          map: textures.compositeScuff.map,
          normalMap: textures.compositeScuff.normalMap,
          normalScale: new THREE.Vector2(0.80, 0.80),
          roughnessMap: textures.compositeScuff.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.72,
          metalness: 0.12,
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'GloveSiliconeGrip') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0x202428,
          map: bakedMap ?? textures.gloveGrip.map,
          normalMap: bakedNormal ?? textures.gloveGrip.normalMap,
          normalScale: new THREE.Vector2(1.75, 1.75),
          roughnessMap: bakedRough ?? textures.gloveGrip.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.64,
          metalness: 0.06,
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'GloveTrim' || name === 'StrapWebbing') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: name === 'StrapWebbing' ? 0x272a2d : 0x303438,
          normalMap: bakedNormal ?? textures.suitCarbon.normalMap,
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughnessMap: textures.suitCarbon.roughnessMap,
          aoMap: bakedAo,
          roughness: name === 'StrapWebbing' ? 0.90 : 0.74,
          metalness: name === 'GloveTrim' ? 0.16 : 0.03,
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'AnodizedMetal') {
        return new THREE.MeshStandardMaterial({
          name,
          color: 0x6c7278,
          normalMap: textures.compositeScuff.normalMap,
          normalScale: new THREE.Vector2(0.45, 0.45),
          roughnessMap: textures.compositeScuff.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.36,
          metalness: 0.86,
          vertexColors: hasVertexColors,
        });
      }
      if (name === 'TitaniumDark') {
        return new THREE.MeshStandardMaterial({
          name,
          color: 0x262a2e,
          normalMap: textures.compositeScuff.normalMap,
          normalScale: new THREE.Vector2(0.50, 0.50),
          roughnessMap: textures.compositeScuff.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.48,
          metalness: 0.70,
          vertexColors: hasVertexColors,
        });
      }
      if (name === 'BootRubber') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0x1a1d20,
          normalMap: textures.gloveGrip.normalMap,
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughnessMap: textures.gloveGrip.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.54,
          metalness: 0.08,
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'HelmetShell') {
        return new THREE.MeshPhysicalMaterial({
          name,
          color: 0xd6d1c6,
          map: textures.compositeScuff.map,
          normalMap: textures.compositeScuff.normalMap,
          normalScale: new THREE.Vector2(0.42, 0.42),
          roughnessMap: textures.compositeScuff.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.46,
          metalness: 0.08,
          clearcoat: 0.24,
          clearcoatRoughness: 0.24,
          vertexColors: hasVertexColors,
        });
      }
      if (name === 'HelmetVisor') {
        return new THREE.MeshPhysicalMaterial({
          name,
          color: 0x121820,
          roughness: 0.04,
          metalness: 0.78,
          sheen: 0.35,
          sheenColor: new THREE.Color(0xc29e68),
          clearcoat: 1.0,
          clearcoatRoughness: 0.03,
          ior: 1.54,
          reflectivity: 1.0,
          envMapIntensity: 2.1,
        });
      }
      if (name === 'AccentOrange') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0x92452b,
          aoMap: bakedAo,
          roughness: 0.80,
          metalness: 0.04,
          vertexColors: hasVertexColors,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'ChronoScreen') {
        return new THREE.MeshStandardMaterial({
          name,
          map: textures.chronoDisplay,
          emissiveMap: textures.chronoDisplay,
          emissive: new THREE.Color(0x9eeeff),
          emissiveIntensity: 0.92,
          roughness: 0.14,
          metalness: 0.1,
        });
      }
      if (name === 'LedGreen') {
        const led = new THREE.MeshStandardMaterial({
          name,
          color: 0x38e59b,
          emissive: 0x2ec785,
          emissiveIntensity: 1.25,
          roughness: 0.25,
        });
        if (!isFirstPerson && obj.name.includes('PLSS')) backpackLedMat = led;
        return led;
      }
      if (name === 'LedAmber') {
        return new THREE.MeshStandardMaterial({
          name,
          color: 0xffaa33,
          emissive: 0xff9220,
          emissiveIntensity: 1.4,
          roughness: 0.25,
        });
      }
      if (name === 'TorchCopper') {
        return new THREE.MeshStandardMaterial({
          name,
          color: 0xc27038,
          roughness: 0.28,
          metalness: 0.92,
        });
      }
      if (name === 'TorchTip') {
        return new THREE.MeshBasicMaterial({
          name,
          color: 0xd8f0ff,
        });
      }
      return m;
    });

    obj.material = Array.isArray(obj.material) ? replaced : replaced[0];
  });

  return { backpackLedMat };
}

function collectBones(root: THREE.Object3D): {
  bones: Record<string, THREE.Bone>;
  restQuats: Record<string, THREE.Quaternion>;
} {
  const bones: Record<string, THREE.Bone> = {};
  const restQuats: Record<string, THREE.Quaternion> = {};
  root.traverse((obj) => {
    if (obj instanceof THREE.Bone && obj.name) {
      bones[obj.name] = obj;
      restQuats[obj.name] = obj.quaternion.clone();
    }
  });
  return { bones, restQuats };
}

export async function loadAstronautAssets(textures: TextureLibrary): Promise<AstronautRig> {
  const loader = new GLTFLoader();
  // Unified True First-Person & Third-Person full-body rig (single astronaut.glb!)
  const bodyGltf = await loader.loadAsync('/models/astronaut.glb');

  const wetnessUniforms: AstronautWetnessUniforms = {
    uTime: { value: 0 },
    uWaterLevel: { value: 0.04 },
    uSurgeWetness: { value: 0.12 },
  };

  const root = new THREE.Group();
  const bodyScene = bodyGltf.scene;
  root.add(bodyScene);
  root.updateMatrixWorld(true);

  const { backpackLedMat: foundLed } = configureAstronautMaterials(bodyScene, textures, wetnessUniforms, false);
  const backpackLedMat =
    foundLed ??
    new THREE.MeshStandardMaterial({
      color: 0x38e59b,
      emissive: 0x2ec785,
      emissiveIntensity: 1.25,
      roughness: 0.25,
    });

  const { bones, restQuats } = collectBones(bodyScene);
  const restHipsPos = bones.Hips ? bones.Hips.position.clone() : new THREE.Vector3(0, 0.96, 0);

  // In First-Person mode hide ONLY helmet, neck ring & rear PLSS pack so real arms, hands, torso & legs stay 100% unified!
  const headMeshes: THREE.Object3D[] = [];
  const welderTorchMeshes: THREE.Object3D[] = [];
  let torchTipObj: THREE.Object3D | null = null;

  bodyScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (
      obj.name.startsWith('Head_') ||
      obj.name.startsWith('Suit_Neck') ||
      obj.name.startsWith('Suit_PLSS') ||
      obj.name.startsWith('Suit_O2') ||
      obj.name.startsWith('Suit_Harness_')
    ) {
      headMeshes.push(obj);
    }
    if (
      obj.name.startsWith('Body_Torch_') ||
      obj.name.includes('TorchCopper') ||
      obj.name.includes('TorchTip')
    ) {
      obj.visible = false;
      welderTorchMeshes.push(obj);
      if (obj.name === 'Body_Torch_Tip' || obj.name.includes('TorchTip')) torchTipObj = obj;
    }
  });

  // Subtle helmet task spotlight
  const headLampLeft = new THREE.SpotLight(0xeef6ff, 12, 20, Math.PI * 0.25, 0.65, 1.8);
  headLampLeft.position.set(0, 0.08, 0.14);
  headLampLeft.target.position.set(0, -0.5, 6);
  if (bones.Head) {
    bones.Head.add(headLampLeft);
    bones.Head.add(headLampLeft.target);
  } else {
    root.add(headLampLeft);
    root.add(headLampLeft.target);
  }

  // Unified carry anchor on real Chest bone (identical in 1P & 3P!)
  const carryAnchor = new THREE.Group();
  carryAnchor.position.set(0, 0.06, 0.44);
  if (bones.Chest) bones.Chest.add(carryAnchor);
  else root.add(carryAnchor);

  // Unified welding torch tip anchor mounted directly on real RightHand!
  const torchTip = new THREE.Object3D();
  if (torchTipObj) {
    const wp = new THREE.Vector3();
    (torchTipObj as THREE.Object3D).getWorldPosition(wp);
    if (bones.RightHand) {
      bones.RightHand.worldToLocal(wp);
      torchTip.position.copy(wp);
      bones.RightHand.add(torchTip);
    } else {
      torchTip.position.copy(wp);
      root.add(torchTip);
    }
  } else if (bones.RightHand) {
    torchTip.position.set(0, 0.26, 0.02);
    bones.RightHand.add(torchTip);
  } else {
    root.add(torchTip);
  }

  return {
    root,
    bodyScene,
    bones,
    restQuats,
    restHipsPos,
    headMeshes,
    welderTorchMeshes,
    carryAnchor,
    torchTip,
    headLampLeft,
    backpackLedMat,
    wetnessUniforms,
    leftFootWorld: new THREE.Vector3(),
    rightFootWorld: new THREE.Vector3(),
    leftHandWorld: new THREE.Vector3(),
    rightHandWorld: new THREE.Vector3(),
  };
}
