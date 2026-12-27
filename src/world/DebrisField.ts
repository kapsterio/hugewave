import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SeededRandom } from '../utils/noise';
import { PART_DEFINITIONS, RANGER_POS, SEABED_Y } from '../types';
import { TextureLibrary } from '../utils/textures';
import { applyWorldWetness, WorldWetnessUniforms } from '../utils/wetness';

export interface WreckCollider {
  x: number;
  z: number;
  radius: number;
}

export class DebrisField {
  public readonly group = new THREE.Group();
  public readonly colliders: WreckCollider[] = [];
  public readonly smokeEmitters: THREE.Vector3[] = [];

  private meshes: THREE.InstancedMesh[] = [];
  private disposedGroups: THREE.Object3D[] = [];

  private constructor() {}

  public static async load(
    textures: TextureLibrary,
    wetness: WorldWetnessUniforms
  ): Promise<DebrisField> {
    const field = new DebrisField();
    const rng = new SeededRandom(2049);

    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync('/models/debris.glb');

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xc2c8cd,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: textures.rangerHull.roughnessMap,
      metalnessMap: textures.rangerHull.metalnessMap,
      roughness: 0.58,
      metalness: 0.30,
    });
    applyWorldWetness(hullMat, wetness, 'debris_hull_wet', 0.38);

    const panelDarkMat = new THREE.MeshStandardMaterial({
      color: 0x69727c,
      normalMap: textures.rangerHull.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: textures.rangerHull.roughnessMap,
      roughness: 0.56,
      metalness: 0.45,
    });
    applyWorldWetness(panelDarkMat, wetness, 'debris_dark_wet', 0.38);

    const tileMat = new THREE.MeshStandardMaterial({
      color: 0x262a2e,
      map: textures.heatTiles.map,
      normalMap: textures.heatTiles.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: textures.heatTiles.roughnessMap,
      roughness: 0.84,
      metalness: 0.14,
    });
    applyWorldWetness(tileMat, wetness, 'debris_tile_wet', 0.36);

    const strutMat = new THREE.MeshStandardMaterial({
      color: 0x464e56,
      normalMap: textures.rangerHull.normalMap,
      roughness: 0.42,
      metalness: 0.84,
    });
    applyWorldWetness(strutMat, wetness, 'debris_strut_wet', 0.36);

    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xb86a35,
      roughness: 0.30,
      metalness: 0.92,
    });
    applyWorldWetness(copperMat, wetness, 'debris_copper_wet', 0.36);

    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xc88e24,
      roughness: 0.62,
      metalness: 0.15,
    });
    applyWorldWetness(hazardMat, wetness, 'debris_hazard_wet', 0.36);

    const kaptonMat = new THREE.MeshStandardMaterial({
      map: textures.kaptonFoil.map,
      normalMap: textures.kaptonFoil.normalMap,
      roughnessMap: textures.kaptonFoil.roughnessMap,
      roughness: 0.30,
      metalness: 0.92,
      side: THREE.DoubleSide,
    });
    applyWorldWetness(kaptonMat, wetness, 'debris_kapton_wet', 0.25);

    const mapMat = (name: string): THREE.Material => {
      switch (name) {
        case 'RangerHull': return hullMat;
        case 'RangerPanelDark': return panelDarkMat;
        case 'HeatTiles': return tileMat;
        case 'CopperAlloy': return copperMat;
        case 'HazardYellow': return hazardMat;
        default: return strutMat;
      }
    };

    // Extract bent/twisted geometries from Blender debris.glb!
    const findGeo = (parentName: string, matSuffix: string): THREE.BufferGeometry | null => {
      const parent = gltf.scene.getObjectByName(parentName);
      if (!parent) return null;
      let found: THREE.BufferGeometry | null = null;
      parent.traverse((o) => {
        if (o instanceof THREE.Mesh && (!matSuffix || o.name.includes(matSuffix))) {
          found = o.geometry;
        }
      });
      return found;
    };

    const panelGeo = findGeo('Debris_HullPanel', 'RangerHull') ?? new THREE.BoxGeometry(1.4, 0.1, 1.8);
    const panelRibGeo = findGeo('Debris_HullPanel', 'DarkAlloy');
    const tileGeo = findGeo('Debris_TileShard', 'HeatTiles') ?? new THREE.BoxGeometry(0.55, 0.08, 0.68);
    const bulkheadGeo = findGeo('Debris_Bulkhead', 'DarkAlloy') ?? new THREE.BoxGeometry(0.12, 0.12, 2.2);
    const bulkheadSparGeo = findGeo('Debris_Bulkhead', 'TitaniumAlloy');

    const plateCount = 58;
    const plates = new THREE.InstancedMesh(panelGeo, hullMat, plateCount);
    plates.castShadow = true;
    plates.receiveShadow = true;

    const plateRibs = panelRibGeo ? new THREE.InstancedMesh(panelRibGeo, strutMat, plateCount) : null;
    if (plateRibs) {
      plateRibs.castShadow = true;
      plateRibs.receiveShadow = true;
    }

    const tileCount = 110;
    const tiles = new THREE.InstancedMesh(tileGeo, tileMat, tileCount);
    tiles.castShadow = false;
    tiles.receiveShadow = true;

    const beamCount = 42;
    const beams = new THREE.InstancedMesh(bulkheadGeo, strutMat, beamCount);
    beams.castShadow = true;
    beams.receiveShadow = true;
    const beamSpars = bulkheadSparGeo ? new THREE.InstancedMesh(bulkheadSparGeo, panelDarkMat, beamCount) : null;
    if (beamSpars) {
      beamSpars.castShadow = true;
      beamSpars.receiveShadow = true;
    }

    // Crumpled Kapton thermal foil blankets resting on the shallow seabed
    const foilCount = 44;
    const foilGeo = new THREE.PlaneGeometry(0.72, 0.58, 5, 5);
    const fPos = foilGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < fPos.count; i++) {
      fPos.setZ(i, (rng.next() - 0.5) * 0.10);
    }
    foilGeo.computeVertexNormals();
    const foils = new THREE.InstancedMesh(foilGeo, kaptonMat, foilCount);
    foils.receiveShadow = true;

    const dummy = new THREE.Object3D();

    const isClear = (x: number, z: number): boolean => {
      if (Math.hypot(x - -3.5, z - 16.5) < 6.5) return false;
      if (Math.hypot(x - RANGER_POS[0], z - RANGER_POS[2]) < 12.0) return false;
      if (Math.hypot(x - -8.5, z - -14.0) < 7.5) return false;
      return true;
    };

    const pickDebrisPos = (): [number, number] => {
      for (let attempt = 0; attempt < 16; attempt++) {
        const roll = rng.next();
        let x: number;
        let z: number;
        if (roll < 0.38) {
          const dist = rng.range(11, 68);
          const spread = rng.range(-24, 24) * (0.4 + dist / 90);
          x = RANGER_POS[0] + spread;
          z = RANGER_POS[2] - dist;
        } else {
          const part = PART_DEFINITIONS[Math.floor(rng.next() * PART_DEFINITIONS.length)];
          const ang = rng.range(0, Math.PI * 2);
          const rad = rng.range(3.0, 15.5);
          x = part.worldPos[0] + Math.cos(ang) * rad;
          z = part.worldPos[1] + Math.sin(ang) * rad;
        }
        if (isClear(x, z)) return [x, z];
      }
      return [RANGER_POS[0] + rng.range(-28, -16), RANGER_POS[2] - rng.range(24, 52)];
    };

    for (let i = 0; i < plateCount; i++) {
      const [x, z] = pickDebrisPos();
      const s = rng.range(0.60, 1.55);
      dummy.position.set(x, SEABED_Y + rng.range(0.08, 0.30), z);
      dummy.rotation.set(rng.range(-0.28, 0.28), rng.range(0, Math.PI * 2), rng.range(-0.32, 0.32));
      dummy.scale.set(s, rng.range(0.8, 1.3), s * rng.range(0.75, 1.35));
      dummy.updateMatrix();
      plates.setMatrixAt(i, dummy.matrix);
      plateRibs?.setMatrixAt(i, dummy.matrix);
    }
    plates.instanceMatrix.needsUpdate = true;
    if (plateRibs) plateRibs.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < tileCount; i++) {
      const [x, z] = pickDebrisPos();
      dummy.position.set(x, SEABED_Y + rng.range(0.03, 0.16), z);
      dummy.rotation.set(rng.range(-0.18, 0.18), rng.range(0, Math.PI * 2), rng.range(-0.18, 0.18));
      dummy.scale.setScalar(rng.range(0.7, 1.6));
      dummy.updateMatrix();
      tiles.setMatrixAt(i, dummy.matrix);
    }
    tiles.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < beamCount; i++) {
      const [x, z] = pickDebrisPos();
      dummy.position.set(x, SEABED_Y + rng.range(0.05, 0.22), z);
      dummy.rotation.set(rng.range(-0.34, 0.34), rng.range(0, Math.PI * 2), rng.range(-0.36, 0.36));
      dummy.scale.set(rng.range(0.7, 1.25), rng.range(0.7, 1.25), rng.range(0.6, 1.35));
      dummy.updateMatrix();
      beams.setMatrixAt(i, dummy.matrix);
      beamSpars?.setMatrixAt(i, dummy.matrix);
    }
    beams.instanceMatrix.needsUpdate = true;
    if (beamSpars) beamSpars.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < foilCount; i++) {
      const [x, z] = pickDebrisPos();
      dummy.position.set(x, SEABED_Y + rng.range(0.05, 0.20), z);
      dummy.rotation.set(-Math.PI / 2 + rng.range(-0.16, 0.16), rng.range(0, Math.PI * 2), rng.range(-0.16, 0.16));
      dummy.scale.setScalar(rng.range(0.75, 1.55));
      dummy.updateMatrix();
      foils.setMatrixAt(i, dummy.matrix);
    }
    foils.instanceMatrix.needsUpdate = true;

    field.group.add(plates, tiles, beams, foils);
    field.meshes.push(plates, tiles, beams, foils);
    if (plateRibs) {
      field.group.add(plateRibs);
      field.meshes.push(plateRibs);
    }
    if (beamSpars) {
      field.group.add(beamSpars);
      field.meshes.push(beamSpars);
    }

    // 4 hero twisted crash fuselage wreckage chunks from Blender debris.glb!
    const heroTemplate = gltf.scene.getObjectByName('Debris_HeroWreck');
    const heroSpots: Array<[number, number, number]> = [
      [-14, -22, 0.6],
      [18, -32, -0.8],
      [34, 8, 1.4],
      [-32, 16, 2.2],
    ];
    for (const [hx, hz, yaw] of heroSpots) {
      const chunk = new THREE.Group();
      chunk.position.set(hx, SEABED_Y + 0.08, hz);
      chunk.rotation.y = yaw;
      if (heroTemplate) {
        const clone = heroTemplate.clone(true);
        clone.position.set(0, 0, 0);
        clone.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          o.castShadow = true;
          o.receiveShadow = true;
          const m = Array.isArray(o.material) ? o.material[0] : o.material;
          o.material = mapMat(m?.name || 'DarkAlloy');
        });
        chunk.add(clone);
      }
      field.group.add(chunk);
      field.disposedGroups.push(chunk);
      field.colliders.push({ x: hx, z: hz, radius: 1.95 });
      field.smokeEmitters.push(new THREE.Vector3(hx, 0.65, hz));
    }

    // Subtle dark submerged crash skid gouge trailing behind the Ranger
    const skidGeo = new THREE.PlaneGeometry(7.2, 58);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x0e151a,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const skid = new THREE.Mesh(skidGeo, skidMat);
    skid.position.set(-6.5, SEABED_Y + 0.015, -31);
    skid.rotation.y = 0.24;
    field.group.add(skid);

    return field;
  }

  public dispose(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    for (const g of this.disposedGroups) {
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
  }
}
