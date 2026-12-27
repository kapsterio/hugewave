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

  // Dedicated high-detail First-Person EVA gloved hands & forearms
  fpRoot: THREE.Group;
  fpScene: THREE.Group;
  fpBones: Record<string, THREE.Bone>;
  fpRestQuats: Record<string, THREE.Quaternion>;
  fpCarryAnchor: THREE.Group;
  fpWelderTorchMeshes: THREE.Object3D[];
  fpTorchTip: THREE.Object3D;

  // Visibility lists so FP mode hides ONLY head/arms in main forward pass
  // (full body stays 100% visible in shadows, planar reflections, and looking down!)
  headMeshes: THREE.Object3D[];
  bodyArmMeshes: THREE.Object3D[];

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

      if (name === 'SuitFabric' || name === 'GloveFabric') {
        const isGlove = name === 'GloveFabric';
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: isGlove ? 0x9c9a94 : 0xa6a49e,
          map: bakedMap ?? textures.suitFabric.map,
          normalMap: bakedNormal ?? textures.suitFabric.normalMap,
          normalScale: new THREE.Vector2(isGlove ? 1.65 : 1.35, isGlove ? 1.65 : 1.35),
          roughnessMap: bakedRough ?? textures.suitFabric.roughnessMap,
          aoMap: bakedAo,
          aoMapIntensity: bakedAo ? 1.0 : 0.0,
          roughness: isGlove ? 0.88 : 0.92,
          metalness: 0.02,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'SuitWetCalf') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0x7d8388,
          map: bakedMap ?? textures.suitFabric.map,
          normalMap: bakedNormal ?? textures.suitFabric.normalMap,
          normalScale: new THREE.Vector2(1.05, 1.05),
          roughnessMap: bakedRough ?? textures.suitFabric.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.52,
          metalness: 0.08,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'GloveSiliconeGrip') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0x262a2e,
          map: bakedMap ?? textures.gloveGrip.map,
          normalMap: bakedNormal ?? textures.gloveGrip.normalMap,
          normalScale: new THREE.Vector2(1.65, 1.65),
          roughnessMap: bakedRough ?? textures.gloveGrip.roughnessMap,
          aoMap: bakedAo,
          roughness: 0.64,
          metalness: 0.06,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'GloveTrim' || name === 'StrapWebbing') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: name === 'StrapWebbing' ? 0x35393e : 0x3b4046,
          normalMap: bakedNormal ?? textures.suitCarbon.normalMap,
          normalScale: new THREE.Vector2(0.45, 0.45),
          aoMap: bakedAo,
          roughness: 0.78,
          metalness: name === 'GloveTrim' ? 0.18 : 0.04,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'AnodizedMetal') {
        return new THREE.MeshStandardMaterial({
          name,
          color: 0x707982,
          aoMap: bakedAo,
          roughness: 0.28,
          metalness: 0.90,
        });
      }
      if (name === 'TitaniumDark') {
        return new THREE.MeshStandardMaterial({
          name,
          color: 0x262b30,
          aoMap: bakedAo,
          roughness: 0.40,
          metalness: 0.72,
        });
      }
      if (name === 'BootRubber') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0x1b1f23,
          aoMap: bakedAo,
          roughness: 0.34,
          metalness: 0.12,
        });
        applyDynamicWetness(mat, wetnessUniforms, isFirstPerson);
        return mat;
      }
      if (name === 'HelmetShell') {
        return new THREE.MeshPhysicalMaterial({
          name,
          color: 0xc8ccd0,
          aoMap: bakedAo,
          roughness: 0.30,
          metalness: 0.16,
          clearcoat: 0.45,
          clearcoatRoughness: 0.16,
        });
      }
      if (name === 'HelmetVisor') {
        return new THREE.MeshPhysicalMaterial({
          name,
          color: 0x161c22,
          roughness: 0.035,
          metalness: 0.78,
          sheen: 0.42,
          sheenColor: new THREE.Color(0xc29e68),
          clearcoat: 1.0,
          clearcoatRoughness: 0.025,
          ior: 1.54,
          reflectivity: 1.0,
          envMapIntensity: 2.3,
        });
      }
      if (name === 'AccentOrange') {
        const mat = new THREE.MeshStandardMaterial({
          name,
          color: 0xa24a2e,
          aoMap: bakedAo,
          roughness: 0.74,
          metalness: 0.06,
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
  const [bodyGltf, fpGltf] = await Promise.all([
    loader.loadAsync('/models/astronaut.glb'),
    loader.loadAsync('/models/fp_hands.glb'),
  ]);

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

  // Separate head/helmet & arms so FP mode hides only them in the main forward camera pass
  const headMeshes: THREE.Object3D[] = [];
  const bodyArmMeshes: THREE.Object3D[] = [];
  bodyScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (
      obj.name.startsWith('Head_') ||
      obj.name === 'Suit_NeckRing' ||
      obj.name === 'Suit_Torso' ||
      obj.name.startsWith('Suit_ChestDCM') ||
      obj.name.startsWith('Suit_DCMDial') ||
      obj.name.startsWith('Suit_DCMLED_') ||
      obj.name.startsWith('Suit_Harness_') ||
      obj.name.startsWith('Suit_Hose_') ||
      obj.name.startsWith('Suit_PLSS') ||
      obj.name.startsWith('Suit_O2Tank_') ||
      obj.name === 'Suit_MissionPatch'
    ) {
      headMeshes.push(obj);
    } else if (
      obj.name.startsWith('Suit_Arm_') ||
      obj.name.startsWith('Suit_Deltoid_') ||
      obj.name.startsWith('Suit_ElbowPad_') ||
      obj.name.startsWith('LeftGlove_') ||
      obj.name.startsWith('RightGlove_') ||
      obj.name.includes('LeftForeArm') ||
      obj.name.includes('RightForeArm') ||
      obj.name.includes('LeftHand') ||
      obj.name.includes('RightHand')
    ) {
      bodyArmMeshes.push(obj);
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

  // Carry & welding anchors on full body (3P view)
  const carryAnchor = new THREE.Group();
  carryAnchor.position.set(0, 0.02, 0.44);
  if (bones.Chest) bones.Chest.add(carryAnchor);
  else root.add(carryAnchor);

  const torchTip = new THREE.Object3D();
  torchTip.position.set(0, 0.12, 0.18);
  if (bones.RightHand) bones.RightHand.add(torchTip);
  else root.add(torchTip);

  // --- Dedicated High-Detail First-Person EVA Hands ---
  const fpRoot = new THREE.Group();
  const fpScene = fpGltf.scene;
  fpRoot.add(fpScene);
  fpRoot.updateMatrixWorld(true);
  configureAstronautMaterials(fpScene, textures, wetnessUniforms, true);

  const { bones: fpBones, restQuats: fpRestQuats } = collectBones(fpScene);

  // Identify plasma torch meshes so they toggle smoothly during welding
  const fpWelderTorchMeshes: THREE.Object3D[] = [];
  let fpTorchTipObj: THREE.Object3D | null = null;
  fpScene.traverse((obj) => {
    if (
      obj.name.startsWith('FP_Torch_') ||
      obj.name.includes('TorchCopper') ||
      obj.name.includes('TorchTip')
    ) {
      obj.visible = false;
      fpWelderTorchMeshes.push(obj);
      if (obj.name === 'FP_Torch_Tip' || obj.name.includes('TorchTip')) fpTorchTipObj = obj;
    }
  });

  const fpTorchTip = new THREE.Object3D();
  if (fpTorchTipObj) {
    const wp = new THREE.Vector3();
    (fpTorchTipObj as THREE.Object3D).getWorldPosition(wp);
    if (fpBones.RightHand) {
      fpBones.RightHand.worldToLocal(wp);
      fpTorchTip.position.copy(wp);
      fpBones.RightHand.add(fpTorchTip);
    } else {
      fpTorchTip.position.copy(wp);
      fpRoot.add(fpTorchTip);
    }
  } else if (fpBones.RightHand) {
    fpTorchTip.position.set(0, 0.28, 0.02);
    fpBones.RightHand.add(fpTorchTip);
  }

  const fpCarryAnchor = new THREE.Group();
  fpCarryAnchor.position.set(0, -0.23, -0.50);
  fpRoot.add(fpCarryAnchor);

  // Subtle close-range cool rim fill (avoid washing out woven Nomex fabric highlights!)
  const fpHandFill = new THREE.PointLight(0xdcebf7, 0.18, 1.4, 2);
  fpHandFill.position.set(0.08, 0.22, -0.10);
  fpRoot.add(fpHandFill);

  return {
    root,
    bodyScene,
    bones,
    restQuats,
    restHipsPos,
    fpRoot,
    fpScene,
    fpBones,
    fpRestQuats,
    fpCarryAnchor,
    fpWelderTorchMeshes,
    fpTorchTip,
    headMeshes,
    bodyArmMeshes,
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
