import * as THREE from 'three';
import { SeededRandom } from '../utils/noise';
import { PART_DEFINITIONS, RANGER_POS, SEABED_Y } from '../types';
import { TextureLibrary } from '../utils/textures';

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

  constructor(textures: TextureLibrary) {
    const rng = new SeededRandom(2049);

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xbec4c8,
      map: textures.rangerHull.map,
      normalMap: textures.rangerHull.normalMap,
      roughnessMap: textures.rangerHull.roughnessMap,
      roughness: 0.58,
      metalness: 0.35,
    });

    const tileMat = new THREE.MeshStandardMaterial({
      color: 0x26292d,
      map: textures.heatTiles.map,
      normalMap: textures.heatTiles.normalMap,
      roughnessMap: textures.heatTiles.roughnessMap,
      roughness: 0.85,
      metalness: 0.12,
    });

    const strutMat = new THREE.MeshStandardMaterial({
      color: 0x454b52,
      roughness: 0.42,
      metalness: 0.82,
    });

    const kaptonMat = new THREE.MeshStandardMaterial({
      map: textures.kaptonFoil.map,
      normalMap: textures.kaptonFoil.normalMap,
      roughnessMap: textures.kaptonFoil.roughnessMap,
      roughness: 0.32,
      metalness: 0.9,
      side: THREE.DoubleSide,
    });

    // Instanced scorched hull plates
    const plateCount = 64;
    const plateGeo = new THREE.BoxGeometry(1.4, 0.14, 1.9);
    const plates = new THREE.InstancedMesh(plateGeo, hullMat, plateCount);
    plates.castShadow = true;
    plates.receiveShadow = true;

    // Instanced broken heat shield tiles
    const tileCount = 120;
    const tileGeo = new THREE.BoxGeometry(0.55, 0.08, 0.72);
    const tiles = new THREE.InstancedMesh(tileGeo, tileMat, tileCount);
    tiles.castShadow = false;
    tiles.receiveShadow = true;

    // Instanced twisted structural beams (slimmed so no chunky dark blocks poke out!)
    const beamCount = 46;
    const beamGeo = new THREE.BoxGeometry(0.11, 0.12, 2.4);
    const beams = new THREE.InstancedMesh(beamGeo, strutMat, beamCount);
    beams.castShadow = true;
    beams.receiveShadow = true;

    // Instanced floating crinkled Kapton foil scraps
    const foilCount = 48;
    const foilGeo = new THREE.PlaneGeometry(0.65, 0.55, 3, 3);
    const fPos = foilGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < fPos.count; i++) {
      fPos.setZ(i, (rng.next() - 0.5) * 0.08);
    }
    foilGeo.computeVertexNormals();
    const foils = new THREE.InstancedMesh(foilGeo, kaptonMat, foilCount);
    foils.receiveShadow = true;

    const dummy = new THREE.Object3D();

    // Keep player spawn, Ranger footprint, and aft boarding ramp completely clear of stray debris
    const isClear = (x: number, z: number): boolean => {
      if (Math.hypot(x - -3.5, z - 16.5) < 6.5) return false;
      if (Math.hypot(x - RANGER_POS[0], z - RANGER_POS[2]) < 11.5) return false;
      if (Math.hypot(x - -8.5, z - -14.0) < 7.5) return false;
      return true;
    };

    // Cluster debris realistically along crash skid trail behind Ranger + around each salvage site
    const pickDebrisPos = (): [number, number] => {
      for (let attempt = 0; attempt < 16; attempt++) {
        const roll = rng.next();
        let x: number;
        let z: number;
        if (roll < 0.38) {
          // Fan behind the Ranger (toward -Z)
          const dist = rng.range(10, 68);
          const spread = rng.range(-24, 24) * (0.4 + dist / 90);
          x = RANGER_POS[0] + spread;
          z = RANGER_POS[2] - dist;
        } else {
          // Cluster around one of the 5 salvage parts
          const part = PART_DEFINITIONS[Math.floor(rng.next() * PART_DEFINITIONS.length)];
          const ang = rng.range(0, Math.PI * 2);
          const rad = rng.range(2.6, 15.0);
          x = part.worldPos[0] + Math.cos(ang) * rad;
          z = part.worldPos[1] + Math.sin(ang) * rad;
        }
        if (isClear(x, z)) return [x, z];
      }
      return [RANGER_POS[0] + rng.range(-28, -16), RANGER_POS[2] - rng.range(24, 52)];
    };

    for (let i = 0; i < plateCount; i++) {
      const [x, z] = pickDebrisPos();
      const s = rng.range(0.55, 1.85);
      dummy.position.set(x, SEABED_Y + rng.range(0.08, 0.36), z);
      dummy.rotation.set(rng.range(-0.32, 0.32), rng.range(0, Math.PI * 2), rng.range(-0.35, 0.35));
      dummy.scale.set(s, rng.range(0.7, 1.5), s * rng.range(0.65, 1.45));
      dummy.updateMatrix();
      plates.setMatrixAt(i, dummy.matrix);
    }
    plates.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < tileCount; i++) {
      const [x, z] = pickDebrisPos();
      dummy.position.set(x, SEABED_Y + rng.range(0.04, 0.19), z);
      dummy.rotation.set(rng.range(-0.18, 0.18), rng.range(0, Math.PI * 2), rng.range(-0.18, 0.18));
      dummy.scale.setScalar(rng.range(0.6, 1.65));
      dummy.updateMatrix();
      tiles.setMatrixAt(i, dummy.matrix);
    }
    tiles.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < beamCount; i++) {
      const [x, z] = pickDebrisPos();
      dummy.position.set(x, SEABED_Y + rng.range(0.04, 0.22), z);
      dummy.rotation.set(rng.range(-0.4, 0.4), rng.range(0, Math.PI * 2), rng.range(-0.45, 0.45));
      dummy.scale.set(rng.range(0.7, 1.4), rng.range(0.7, 1.4), rng.range(0.55, 1.5));
      dummy.updateMatrix();
      beams.setMatrixAt(i, dummy.matrix);
    }
    beams.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < foilCount; i++) {
      const [x, z] = pickDebrisPos();
      // Seat foil scraps firmly partially-submerged on shallow seabed/waterline so they NEVER hover in mid-air!
      dummy.position.set(x, SEABED_Y + rng.range(0.06, 0.24), z);
      dummy.rotation.set(-Math.PI / 2 + rng.range(-0.18, 0.18), rng.range(0, Math.PI * 2), rng.range(-0.18, 0.18));
      dummy.scale.setScalar(rng.range(0.7, 1.65));
      dummy.updateMatrix();
      foils.setMatrixAt(i, dummy.matrix);
    }
    foils.instanceMatrix.needsUpdate = true;

    this.group.add(plates, tiles, beams, foils);
    this.meshes.push(plates, tiles, beams, foils);

    // 4 hero larger wreckage chunks with subtle rising smoke/steam plumes
    const heroSpots: Array<[number, number, number]> = [
      [-14, -22, 0.6],
      [18, -32, -0.8],
      [34, 8, 1.4],
      [-32, 16, 2.2],
    ];
    for (const [hx, hz, yaw] of heroSpots) {
      const chunk = new THREE.Group();
      chunk.position.set(hx, SEABED_Y + 0.15, hz);
      chunk.rotation.y = yaw;

      const shell = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.65, 2.1), hullMat);
      shell.position.set(0, 0.25, 0);
      shell.rotation.z = 0.22;
      shell.rotation.x = -0.14;
      shell.castShadow = true;
      shell.receiveShadow = true;
      chunk.add(shell);

      const tileCap = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.16, 1.8), tileMat);
      tileCap.position.set(0.1, 0.62, 0);
      tileCap.rotation.z = 0.22;
      tileCap.rotation.x = -0.14;
      chunk.add(tileCap);

      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.15, 0.24), strutMat);
      rib.position.set(-1.1, 0.6, 0.4);
      rib.rotation.z = -0.55;
      rib.castShadow = true;
      chunk.add(rib);

      this.group.add(chunk);
      this.colliders.push({ x: hx, z: hz, radius: 1.9 });
      this.smokeEmitters.push(new THREE.Vector3(hx, 0.55, hz));
    }

    // Subtle dark submerged crash skid gouge trailing behind the Ranger
    const skidGeo = new THREE.PlaneGeometry(7.2, 58);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x10181d,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const skid = new THREE.Mesh(skidGeo, skidMat);
    skid.position.set(-6.5, SEABED_Y + 0.015, -31);
    skid.rotation.y = 0.24;
    this.group.add(skid);
  }

  public dispose(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
