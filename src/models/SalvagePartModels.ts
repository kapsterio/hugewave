import * as THREE from 'three';
import { PART_DEFINITIONS, PartDefinition, PartId, SEABED_Y } from '../types';
import { TextureLibrary } from '../utils/textures';

/** Builds one of 5 distinct, intricately modeled aerospace salvage modules. */
export function buildSalvagePartMesh(id: PartId, textures: TextureLibrary): THREE.Group {
  const g = new THREE.Group();

  const titanium = new THREE.MeshStandardMaterial({
    color: 0x7c8690,
    normalMap: textures.rangerHull.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: textures.rangerHull.roughnessMap,
    roughness: 0.42,
    metalness: 0.86,
  });
  const darkHousing = new THREE.MeshStandardMaterial({
    color: 0x22282e,
    normalMap: textures.rangerHull.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: textures.rangerHull.roughnessMap,
    roughness: 0.56,
    metalness: 0.68,
  });
  const copper = new THREE.MeshStandardMaterial({
    color: 0xb86a35,
    roughness: 0.28,
    metalness: 0.92,
  });
  const kapton = new THREE.MeshStandardMaterial({
    map: textures.kaptonFoil.map,
    normalMap: textures.kaptonFoil.normalMap,
    roughnessMap: textures.kaptonFoil.roughnessMap,
    roughness: 0.30,
    metalness: 0.92,
  });

  if (id === 'igniter') {
    // Copper-tungsten coiled plasma igniter core with ceramic fin collar
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.86, 16), darkHousing);
    core.rotation.z = Math.PI / 2;
    core.castShadow = true;
    g.add(core);
    for (let i = -2; i <= 2; i++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.032, 10, 20), copper);
      coil.rotation.y = Math.PI / 2;
      coil.position.x = i * 0.13;
      g.add(coil);
    }
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.84, 12),
      new THREE.MeshStandardMaterial({ color: 0xffa652, emissive: 0xff7b1c, emissiveIntensity: 2.2 })
    );
    glow.rotation.z = Math.PI / 2;
    g.add(glow);
    // Dark recessed aperture bezel + cross-vane so core reads as deep plasma chamber (not flat sticker!)
    for (const side of [-1, 1]) {
      const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.024, 8, 18), darkHousing);
      bezel.rotation.y = Math.PI / 2;
      bezel.position.x = side * 0.43;
      g.add(bezel);
      const vaneH = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.022, 0.24), titanium);
      vaneH.position.x = side * 0.43;
      g.add(vaneH);
      // Beveled aerospace grip handle for realistic two-handed carrying!
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.34, 8), titanium);
      handle.rotation.x = Math.PI / 2;
      handle.position.set(side * 0.44, 0.16, 0);
      g.add(handle);
    }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.50, 0.46), titanium);
    cap.position.x = 0.45;
    cap.visible = false;
    g.add(cap);
  } else if (id === 'coolant') {
    // Twin pressurized titanium cryo-coolant canisters in armored manifold frame
    for (const s of [-0.19, 0.19]) {
      const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.52, 8, 16), titanium);
      tank.rotation.z = Math.PI / 2;
      tank.position.z = s;
      tank.castShadow = true;
      g.add(tank);
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(0.138, 0.138, 0.09, 16),
        new THREE.MeshStandardMaterial({ color: 0x3ec6ff, emissive: 0x1ca8ff, emissiveIntensity: 1.6 })
      );
      band.rotation.z = Math.PI / 2;
      band.position.z = s;
      g.add(band);
    }
    for (const fx of [-0.32, 0.32]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.62), darkHousing);
      brace.position.x = fx;
      g.add(brace);
    }
  } else if (id === 'fuel_cell') {
    // Hex-armored shielded fusion fuel cell with glowing amber containment core
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.62, 6), darkHousing);
    body.rotation.x = Math.PI / 2;
    body.castShadow = true;
    g.add(body);
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.68, 12),
      new THREE.MeshStandardMaterial({ color: 0xffd56a, emissive: 0xffaa22, emissiveIntensity: 2.5 })
    );
    core.rotation.x = Math.PI / 2;
    g.add(core);
    for (const s of [-1, 1]) {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.08), titanium);
      handle.position.set(0, 0.34, s * 0.22);
      g.add(handle);
    }
  } else if (id === 'avionics') {
    // Gold-Kapton foil wrapped inertial navigation gyro unit with optical lens
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.56), kapton);
    chassis.castShadow = true;
    g.add(chassis);
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.18, 16), darkHousing);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(0, 0.02, 0.32);
    g.add(bezel);
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0x5effb8, emissive: 0x2cd48f, emissiveIntensity: 2.2, roughness: 0.1 })
    );
    lens.position.set(0, 0.02, 0.35);
    g.add(lens);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.38, 6), titanium);
    ant.position.set(0.28, 0.36, -0.14);
    g.add(ant);
  } else {
    // Industrial high-voltage ignition bus relay pack with copper busbars & heatsink fins
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.38, 0.58), darkHousing);
    chassis.castShadow = true;
    g.add(chassis);
    for (let i = -3; i <= 3; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.46, 0.52), titanium);
      fin.position.set(i * 0.1, 0.06, 0);
      g.add(fin);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.09), copper);
    bar.position.set(0, 0.25, 0.22);
    g.add(bar);
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.06, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xff6b57, emissive: 0xff3b24, emissiveIntensity: 2.8 })
    );
    led.position.set(0, 0.21, -0.28);
    g.add(led);
  }

  return g;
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
    group.position.set(def.worldPos[0], SEABED_Y + 0.34, def.worldPos[1]);

    // Chamfered octagonal aerospace transit skid + tubular titanium carry rails (no Lego yellow cubes!)
    const skidMat = new THREE.MeshStandardMaterial({ color: 0x262d34, roughness: 0.48, metalness: 0.78 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x76808a, roughness: 0.30, metalness: 0.90 });
    const claspMat = new THREE.MeshStandardMaterial({ color: 0x8e6930, roughness: 0.52, metalness: 0.60 });

    const skidShape = new THREE.Shape();
    const hw = 0.58;
    const hd = 0.46;
    const ch = 0.14;
    skidShape.moveTo(-hw + ch, -hd);
    skidShape.lineTo(hw - ch, -hd);
    skidShape.lineTo(hw, -hd + ch);
    skidShape.lineTo(hw, hd - ch);
    skidShape.lineTo(hw - ch, hd);
    skidShape.lineTo(-hw + ch, hd);
    skidShape.lineTo(-hw, hd - ch);
    skidShape.lineTo(-hw, -hd + ch);
    skidShape.closePath();

    const skidGeo = new THREE.ExtrudeGeometry(skidShape, {
      depth: 0.10,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.022,
      bevelSegments: 2,
    });
    skidGeo.rotateX(Math.PI / 2);
    const skidFrame = new THREE.Mesh(skidGeo, skidMat);
    skidFrame.position.set(0, 0.04, 0);
    skidFrame.castShadow = true;
    skidFrame.receiveShadow = true;
    group.add(skidFrame);

    for (const sz of [-0.36, 0.36]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.92, 10), railMat);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, 0.11, sz);
      group.add(rail);
      for (const sx of [-0.34, 0.34]) {
        const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.07), claspMat);
        clasp.position.set(sx, 0.09, sz);
        group.add(clasp);
      }
    }

    const mesh = buildSalvagePartMesh(def.id, textures);
    mesh.position.y = 0.24;
    mesh.rotation.set(0.05, (def.worldPos[0] * 0.17) % (Math.PI * 2), -0.04);
    group.add(mesh);

    // Compact aerospace recovery strobe transponder mast
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.015, 0.44, 6),
      new THREE.MeshStandardMaterial({ color: 0x555c64, roughness: 0.36, metalness: 0.88 })
    );
    mast.position.set(0.36, 0.34, -0.24);
    group.add(mast);

    const beaconMat = new THREE.MeshBasicMaterial({ color: def.accentHex });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), beaconMat);
    bulb.position.set(0.36, 0.58, -0.24);
    group.add(bulb);

    const flareMat = new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: def.accentHex,
      transparent: true,
      opacity: 0.44,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flareSprite = new THREE.Sprite(flareMat);
    flareSprite.position.set(0.36, 0.58, -0.24);
    flareSprite.scale.set(0.75, 0.75, 1);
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
    beaconBeam.position.set(0.36, 1.9, -0.24);
    beaconBeam.visible = false;
    group.add(beaconBeam);

    const beaconLight = new THREE.PointLight(def.accentHex, 3.2, 8, 2);
    beaconLight.position.set(0.36, 0.95, -0.24);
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
