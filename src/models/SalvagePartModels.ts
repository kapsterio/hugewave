import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PART_DEFINITIONS, PartDefinition, PartId, SEABED_Y } from '../types';
import { TextureLibrary } from '../utils/textures';
import { applyWorldWetness, WorldWetnessUniforms } from '../utils/wetness';

export interface SalvageAssetTemplates {
  parts: Record<PartId, THREE.Group>;
  skid: THREE.Group;
}

let cachedTemplates: SalvageAssetTemplates | null = null;

function mapSalvageMaterial(
  matName: string,
  textures: TextureLibrary,
  wetness?: WorldWetnessUniforms
): THREE.Material {
  let mat: THREE.MeshStandardMaterial;
  switch (matName) {
    case 'TitaniumAlloy':
      mat = new THREE.MeshStandardMaterial({
        color: 0x86909a,
        normalMap: textures.rangerHull.normalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: textures.rangerHull.roughnessMap,
        roughness: 0.34,
        metalness: 0.90,
      });
      break;
    case 'DarkAlloy':
      mat = new THREE.MeshStandardMaterial({
        color: 0x242a31,
        normalMap: textures.rangerHull.normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughnessMap: textures.rangerHull.roughnessMap,
        roughness: 0.48,
        metalness: 0.76,
      });
      break;
    case 'ChromePiston':
      mat = new THREE.MeshStandardMaterial({
        color: 0xc8d2da,
        roughness: 0.14,
        metalness: 0.98,
      });
      break;
    case 'SootBlack':
      mat = new THREE.MeshStandardMaterial({
        color: 0x101418,
        roughness: 0.88,
        metalness: 0.18,
      });
      break;
    case 'CopperAlloy':
      mat = new THREE.MeshStandardMaterial({
        color: 0xc27036,
        roughness: 0.28,
        metalness: 0.94,
      });
      break;
    case 'KaptonFoil':
      mat = new THREE.MeshStandardMaterial({
        map: textures.kaptonFoil.map,
        normalMap: textures.kaptonFoil.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: textures.kaptonFoil.roughnessMap,
        roughness: 0.28,
        metalness: 0.94,
      });
      break;
    case 'HazardYellow':
      mat = new THREE.MeshStandardMaterial({
        color: 0xd49a28,
        roughness: 0.56,
        metalness: 0.14,
      });
      break;
    case 'AccentOrange':
      mat = new THREE.MeshStandardMaterial({
        color: 0xc24c28,
        roughness: 0.52,
        metalness: 0.12,
      });
      break;
    case 'RangerHull':
      mat = new THREE.MeshStandardMaterial({
        color: 0xcfd6dc,
        map: textures.rangerHull.map,
        normalMap: textures.rangerHull.normalMap,
        roughnessMap: textures.rangerHull.roughnessMap,
        roughness: 0.55,
        metalness: 0.24,
      });
      break;
    case 'GlowOrange':
      return new THREE.MeshStandardMaterial({ color: 0xffa652, emissive: 0xff7818, emissiveIntensity: 2.3, roughness: 0.2 });
    case 'GlowCyan':
      return new THREE.MeshStandardMaterial({ color: 0x4ad0ff, emissive: 0x18a6ff, emissiveIntensity: 1.9, roughness: 0.2 });
    case 'GlowAmber':
      return new THREE.MeshStandardMaterial({ color: 0xffd56a, emissive: 0xffaa22, emissiveIntensity: 2.4, roughness: 0.2 });
    case 'GlowEmerald':
      return new THREE.MeshStandardMaterial({ color: 0x5effb8, emissive: 0x2cd48f, emissiveIntensity: 2.2, roughness: 0.12 });
    case 'GlowCoral':
      return new THREE.MeshStandardMaterial({ color: 0xff6b57, emissive: 0xff3b24, emissiveIntensity: 2.6, roughness: 0.2 });
    default:
      mat = new THREE.MeshStandardMaterial({ color: 0x55606a, roughness: 0.45, metalness: 0.72 });
      break;
  }

  if (wetness) {
    applyWorldWetness(mat, wetness, `salvage_wet_${matName}`, 0.34);
  }
  return mat;
}

export async function loadSalvageTemplates(
  textures: TextureLibrary,
  wetness?: WorldWetnessUniforms
): Promise<SalvageAssetTemplates> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync('/models/salvage_parts.glb');

  const matCache = new Map<string, THREE.Material>();
  const getMat = (name: string) => {
    if (!matCache.has(name)) matCache.set(name, mapSalvageMaterial(name, textures, wetness));
    return matCache.get(name)!;
  };

  const parts = {} as Record<PartId, THREE.Group>;
  let skid = new THREE.Group();

  const ids: PartId[] = ['igniter', 'coolant', 'fuel_cell', 'avionics', 'relay'];
  for (const id of ids) {
    const node = gltf.scene.getObjectByName(`Salvage_${id}`);
    const grp = new THREE.Group();
    if (node) {
      const cloned = node.clone(true);
      cloned.position.set(0, 0, 0);
      cloned.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        obj.material = getMat(m?.name || 'DarkAlloy');
      });
      grp.add(cloned);
    }
    parts[id] = grp;
  }

  const skidNode = gltf.scene.getObjectByName('Salvage_Skid');
  if (skidNode) {
    const cloned = skidNode.clone(true);
    cloned.position.set(0, 0, 0);
    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      obj.material = getMat(m?.name || 'DarkAlloy');
    });
    skid.add(cloned);
  }

  cachedTemplates = { parts, skid };
  return cachedTemplates;
}

/** Builds one of 5 high-detail Blender-sculpted aerospace salvage modules. */
export function buildSalvagePartMesh(id: PartId, _textures: TextureLibrary): THREE.Group {
  if (cachedTemplates?.parts[id]) {
    return cachedTemplates.parts[id].clone(true);
  }
  return new THREE.Group();
}

export interface WorldSalvageObject {
  def: PartDefinition;
  group: THREE.Group;
  beaconMat: THREE.MeshBasicMaterial;
  beaconBeam: THREE.Mesh;
  beaconLight: THREE.PointLight;
  flareSprite: THREE.Sprite;
  installed: boolean;
  carried: boolean;
}

export function createWorldSalvageObjects(textures: TextureLibrary): WorldSalvageObject[] {
  const results: WorldSalvageObject[] = [];

  for (const def of PART_DEFINITIONS) {
    const group = new THREE.Group();
    group.position.set(def.worldPos[0], SEABED_Y + 0.30, def.worldPos[1]);

    if (cachedTemplates?.skid) {
      const skid = cachedTemplates.skid.clone(true);
      skid.position.set(0, 0.02, 0);
      group.add(skid);
    }

    const mesh = buildSalvagePartMesh(def.id, textures);
    mesh.position.y = 0.34;
    mesh.rotation.set(0.04, (def.worldPos[0] * 0.17) % (Math.PI * 2), -0.03);
    group.add(mesh);

    // Compact aerospace recovery strobe transponder mast
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.015, 0.44, 8),
      new THREE.MeshStandardMaterial({ color: 0x5c646d, roughness: 0.34, metalness: 0.88 })
    );
    mast.position.set(0.38, 0.38, -0.26);
    group.add(mast);

    // HDR emissive strobe bulb (naturally blooms circularly via UnrealBloomPass — ZERO square GTAO sprite quad!)
    const beaconMat = new THREE.MeshBasicMaterial({ color: def.accentHex });
    const bulbMat = new THREE.MeshStandardMaterial({
      color: def.accentHex,
      emissive: def.accentHex,
      emissiveIntensity: 5.5,
      roughness: 0.15,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 12), bulbMat);
    bulb.position.set(0.38, 0.62, -0.26);
    group.add(bulb);

    const flareMat = new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: def.accentHex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flareSprite = new THREE.Sprite(flareMat);
    flareSprite.position.set(0.38, 0.62, -0.26);
    flareSprite.scale.set(0.75, 0.75, 1);
    flareSprite.visible = false;
    group.add(flareSprite);

    const beamGeo = new THREE.CylinderGeometry(0.04, 0.16, 1.8, 8, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: def.accentHex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beaconBeam = new THREE.Mesh(beamGeo, beamMat);
    beaconBeam.position.set(0.38, 1.9, -0.26);
    beaconBeam.visible = false;
    group.add(beaconBeam);

    const beaconLight = new THREE.PointLight(def.accentHex, 3.2, 8, 2);
    beaconLight.position.set(0.38, 0.95, -0.26);
    group.add(beaconLight);

    results.push({
      def,
      group,
      beaconMat,
      beaconBeam,
      beaconLight,
      flareSprite,
      installed: false,
      carried: false,
    });
  }

  return results;
}
