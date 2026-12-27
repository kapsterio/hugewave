"""
Blender 5.3.0 procedural sculpting & SOMA-77 rigging pipeline for
Miller's Planet — Tidal Escape.

Outputs:
  - public/models/astronaut.glb   (Full sculpted Endurance-inspired EVA spacesuit + 5-finger gloves, SOMA-77 armature)
  - public/models/fp_hands.glb    (Ultra-detailed first-person EVA gloved hands, wrist rings, telemetry chrono, arc welder torch)

Coordinate conventions (Blender Z-up -> glTF/Three.js Y-up):
  Blender (x, y, z) -> Three.js (x, z, -y)
  - astronaut.glb faces -Y in Blender (+Z in Three.js), +Z up (+Y in Three.js), +X Left, -X Right.
  - fp_hands.glb extends toward +Y in Blender (-Z forward in Three.js camera space), +Z up (+Y up), +X Right, -X Left.
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler


OUT_DIR = "/Users/kapsterio/Downloads/hugewave/public/models"
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Helpers: scene reset, materials, bmesh lofting, noise folds, skinning
# ---------------------------------------------------------------------------

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0, clearcoat=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if "Coat Weight" in bsdf.inputs and clearcoat > 0:
            bsdf.inputs["Coat Weight"].default_value = clearcoat
            bsdf.inputs["Coat Roughness"].default_value = 0.03
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_materials():
    return {
        "SuitFabric": make_mat("SuitFabric", (0.76, 0.75, 0.72), roughness=0.88, metallic=0.02),
        "SuitWetCalf": make_mat("SuitWetCalf", (0.31, 0.34, 0.36), roughness=0.28, metallic=0.08, clearcoat=0.45),
        "GloveFabric": make_mat("GloveFabric", (0.72, 0.71, 0.68), roughness=0.82, metallic=0.03),
        "GloveSiliconeGrip": make_mat("GloveSiliconeGrip", (0.11, 0.12, 0.14), roughness=0.62, metallic=0.05),
        "GloveTrim": make_mat("GloveTrim", (0.20, 0.22, 0.25), roughness=0.58, metallic=0.14),
        "AnodizedMetal": make_mat("AnodizedMetal", (0.48, 0.52, 0.56), roughness=0.28, metallic=0.92),
        "TitaniumDark": make_mat("TitaniumDark", (0.14, 0.16, 0.19), roughness=0.42, metallic=0.78),
        "StrapWebbing": make_mat("StrapWebbing", (0.18, 0.20, 0.23), roughness=0.92, metallic=0.02),
        "HelmetShell": make_mat("HelmetShell", (0.78, 0.79, 0.80), roughness=0.34, metallic=0.18, clearcoat=0.35),
        "HelmetVisor": make_mat("HelmetVisor", (0.04, 0.06, 0.09), roughness=0.03, metallic=0.76, clearcoat=1.0),
        "AccentOrange": make_mat("AccentOrange", (0.58, 0.25, 0.14), roughness=0.76, metallic=0.05),
        "ChronoScreen": make_mat("ChronoScreen", (0.06, 0.14, 0.18), roughness=0.12, metallic=0.1, emission=(0.35, 0.88, 1.0), emission_strength=1.8),
        "LedGreen": make_mat("LedGreen", (0.18, 0.88, 0.58), roughness=0.2, emission=(0.2, 0.95, 0.6), emission_strength=2.4),
        "LedAmber": make_mat("LedAmber", (0.98, 0.68, 0.20), roughness=0.2, emission=(1.0, 0.68, 0.22), emission_strength=2.2),
        "TorchCopper": make_mat("TorchCopper", (0.70, 0.38, 0.18), roughness=0.28, metallic=0.92),
        "TorchTip": make_mat("TorchTip", (0.85, 0.92, 1.0), roughness=0.15, metallic=0.3, emission=(0.72, 0.88, 1.0), emission_strength=3.0),
        "BootRubber": make_mat("BootRubber", (0.10, 0.11, 0.13), roughness=0.40, metallic=0.08),
    }


def pseudo_noise(x, y, z):
    """Smooth deterministic 3D harmonic noise for realistic cloth folds & organic creases."""
    return (
        math.sin(x * 13.7 + y * 9.3 + z * 11.1) * 0.45
        + math.cos(x * 23.1 - z * 19.7 + y * 15.2) * 0.32
        + math.sin(y * 37.3 + z * 29.5 - x * 21.8) * 0.23
    )


def create_mesh_obj(name, bm, mat, col=None, uv_scale=2.0, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    # Smooth shading
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    # Clean box/triplanar UVs so woven fabric & silicone grip micro-textures map crisply
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer.data[li].uv = (v.x * uv_scale, v.y * uv_scale)
            elif ax >= ay:
                uv_layer.data[li].uv = (v.y * uv_scale, v.z * uv_scale)
            else:
                uv_layer.data[li].uv = (v.x * uv_scale, v.z * uv_scale)

    obj = bpy.data.objects.new(name, mesh)
    if mat is not None:
        obj.data.materials.append(mat)
    if col is not None:
        col.objects.link(obj)
    else:
        bpy.context.scene.collection.objects.link(obj)
    return obj


def loft_rings_bmesh(rings, closed_cap_start=True, closed_cap_end=True):
    """Loft a list of ring vertex lists (each ring same length) into a watertight bmesh."""
    bm = bmesh.new()
    verts_rings = []
    for ring in rings:
        verts_rings.append([bm.verts.new(p) for p in ring])
    n_seg = len(verts_rings[0])
    for r in range(len(verts_rings) - 1):
        r0 = verts_rings[r]
        r1 = verts_rings[r + 1]
        for i in range(n_seg):
            ni = (i + 1) % n_seg
            try:
                bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
            except ValueError:
                pass
    if closed_cap_start:
        c = sum((v.co for v in verts_rings[0]), Vector()) / n_seg
        vc = bm.verts.new(c)
        for i in range(n_seg):
            ni = (i + 1) % n_seg
            try:
                bm.faces.new((verts_rings[0][ni], verts_rings[0][i], vc))
            except ValueError:
                pass
    if closed_cap_end:
        c = sum((v.co for v in verts_rings[-1]), Vector()) / n_seg
        vc = bm.verts.new(c)
        for i in range(n_seg):
            ni = (i + 1) % n_seg
            try:
                bm.faces.new((verts_rings[-1][i], verts_rings[-1][ni], vc))
            except ValueError:
                pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def make_tube_obj(name, points, radii, n_seg, mat, wrinkle_amp=0.0, wrinkle_freq=18.0,
                  pleat_zones=None, uv_scale=3.0, cap_start=True, cap_end=True, flatten_y=1.0,
                  col=None, flat_dir=None, oval_scale=None):
    """Build an organic swept anatomical tube with optional fabric folds and joint pleats."""
    rings = []
    prev_t = None
    ref_n = Vector((0, 0, 1))
    for idx, p in enumerate(points):
        p = Vector(p)
        if idx == 0:
            t = (Vector(points[1]) - p).normalized()
        elif idx == len(points) - 1:
            t = (p - Vector(points[-2])).normalized()
        else:
            t = (Vector(points[idx + 1]) - Vector(points[idx - 1])).normalized()
        if t.length < 1e-6:
            t = Vector((0, 1, 0))
        if prev_t is None:
            up = Vector((0, 0, 1)) if abs(t.z) < 0.92 else Vector((0, -1, 0))
            if flat_dir is not None:
                up = Vector(flat_dir).normalized()
            binorm = t.cross(up).normalized()
            norm = binorm.cross(t).normalized()
        else:
            rot_q = prev_t.rotation_difference(t)
            norm = (rot_q @ ref_n).normalized()
            binorm = t.cross(norm).normalized()
        prev_t = t
        ref_n = norm

        u_frac = idx / max(1, len(points) - 1)
        r = radii[idx]
        ring = []
        for s in range(n_seg):
            ang = (s / n_seg) * math.pi * 2.0
            ca = math.cos(ang)
            sa = math.sin(ang)
            rx = r * (oval_scale[0] if oval_scale else 1.0)
            ry = r * (oval_scale[1] if oval_scale else flatten_y)

            # Organic cloth fold perturbation
            disp = 0.0
            if wrinkle_amp > 0:
                fold = math.sin(u_frac * wrinkle_freq * math.pi + pseudo_noise(ca * 0.4, sa * 0.4, u_frac * 2.2) * 3.8)
                disp += fold * wrinkle_amp * (0.45 + 0.55 * abs(pseudo_noise(ca, sa, u_frac)))

            # Accordion flexion pleats over joint zones: list of (u_center, u_half_width, pleat_count, depth)
            if pleat_zones:
                for uc, hw, pcount, depth in pleat_zones:
                    d = abs(u_frac - uc)
                    if d < hw:
                        env = math.cos((d / hw) * math.pi * 0.5) ** 1.2
                        rib = math.sin(((u_frac - uc) / hw) * pcount * math.pi)
                        disp += rib * depth * env

            local_pt = p + binorm * (ca * (rx + disp)) + norm * (sa * (ry + disp))
            ring.append(local_pt)
        rings.append(ring)

    bm = loft_rings_bmesh(rings, cap_start, cap_end)
    return create_mesh_obj(name, bm, mat, col=col, uv_scale=uv_scale)


def add_subsurf(obj, levels=1):
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def apply_obj_transform(obj, location=True, rotation=True, scale=True):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=location, rotation=rotation, scale=scale)


def add_box(name, size, center, mat, bevel=0.004, rot=(0, 0, 0), col=None, uv_scale=4.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    obj = create_mesh_obj(name, bm, mat, col=col, uv_scale=uv_scale)
    obj.location = Vector(center)
    obj.rotation_euler = Euler(rot, 'XYZ')
    apply_obj_transform(obj)
    return obj


def add_cyl(name, radius, depth, center, mat, segs=24, rot=(0, 0, 0), bevel=0.0, col=None, uv_scale=4.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=depth)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=[e for e in bm.edges if len(e.link_faces) == 2], offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    obj = create_mesh_obj(name, bm, mat, col=col, uv_scale=uv_scale)
    obj.location = Vector(center)
    obj.rotation_euler = Euler(rot, 'XYZ')
    apply_obj_transform(obj)
    return obj


def add_sphere(name, radius, center, mat, segs=24, rings=16, scale=(1, 1, 1), col=None, uv_scale=3.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    obj = create_mesh_obj(name, bm, mat, col=col, uv_scale=uv_scale)
    obj.location = Vector(center)
    apply_obj_transform(obj)
    return obj


def join_rigid_by_bone_mat(pairs, col):
    """Merges static rigid meshes sharing (bone_name, material_name, torch_flag) to slash draw calls!"""
    groups = {}
    for obj, bname in pairs:
        mname = obj.data.materials[0].name if obj.data.materials else "NONE"
        is_torch = obj.name.startswith("FP_Torch_")
        key = (bname, mname, is_torch)
        groups.setdefault(key, []).append(obj)
    merged = []
    for (bname, mname, is_torch), objs in groups.items():
        if len(objs) == 1:
            merged.append((objs[0], bname))
            continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        prefix = "FP_Torch_Merged" if is_torch else "Merged"
        objs[0].name = f"{prefix}_{bname}_{mname}"
        bpy.ops.object.join()
        merged.append((bpy.context.view_layer.objects.active, bname))
    return merged


def dist_to_segment(p, a, b):
    ab = b - a
    ab_len_sq = ab.length_squared
    if ab_len_sq < 1e-8:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab_len_sq))
    return (p - (a + ab * t)).length


def assign_skin_weights(obj, arm_obj, bone_segments, rigid_bone=None, falloff=0.055):
    """
    Deterministic smooth capsule-distance vertex skinning (no flaky bone-heat failures).
    Max 4 normalized influences per vertex for clean WebGL2 glTF skinning.
    """
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm_obj
    obj.parent = arm_obj

    if rigid_bone is not None:
        vg = obj.vertex_groups.new(name=rigid_bone)
        vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
        return

    # Pre-create vertex groups for candidate bones
    vgs = {}
    for bname, _, _, _ in bone_segments:
        if bname not in vgs:
            vgs[bname] = obj.vertex_groups.new(name=bname)

    inv_arm = arm_obj.matrix_world.inverted()
    mat_w = obj.matrix_world
    for v in obj.data.vertices:
        p = inv_arm @ (mat_w @ v.co)
        scores = []
        for bname, a, b, rad in bone_segments:
            d = max(0.0, dist_to_segment(p, a, b) - rad)
            w = 1.0 / ((d / falloff) ** 2.6 + 0.015)
            scores.append((w, bname))
        scores.sort(reverse=True, key=lambda x: x[0])
        top = scores[:4]
        total = sum(w for w, _ in top)
        if total <= 1e-8:
            continue
        for w, bname in top:
            nw = w / total
            if nw > 0.01:
                vgs[bname].add([v.index], nw, 'REPLACE')


def create_armature(name, bone_defs, col):
    """bone_defs: list of (bone_name, parent_name_or_None, head_vec, tail_vec, roll)"""
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    col.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    created = {}
    for bname, parent_name, head, tail, roll in bone_defs:
        eb = arm_data.edit_bones.new(bname)
        eb.head = Vector(head)
        eb.tail = Vector(tail)
        eb.roll = roll
        if parent_name and parent_name in created:
            eb.parent = created[parent_name]
            eb.use_connect = False
        created[bname] = eb

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def transform_objs(objs, mat4):
    for o in objs:
        o.data.transform(mat4)
        o.data.update()


# ---------------------------------------------------------------------------
# Hyper-detailed Sculpted 5-Finger EVA Glove Builder (in local hand coords)
# Local space: wrist origin = (0,0,0), hand extends +Y (forward), dorsal = +Z,
# palm = -Z, thumb_sign = +1 means thumb on +X (Left hand palm-down facing forward)
# ---------------------------------------------------------------------------

def build_eva_glove_local(prefix, thumb_sign, mats, col, detail_level=2):
    """
    Returns (soft_parts_with_finger_meta, rigid_ring_parts, bone_specs_local).
    soft_parts_with_finger_meta: list of (obj, hint_bone_or_None)
    rigid_ring_parts: list of (obj, 'Wrist')
    bone_specs_local: dict of bone_name -> (parent_suffix, head_local, tail_local)
    """
    soft = []
    rigid = []
    ts = thumb_sign  # +1 for Left hand (+X thumb), -1 for Right hand (-X thumb)

    # 1. Machined Anodized Mechanical Wrist Disconnect Bearing Ring
    wrist_ring = add_cyl(f"{prefix}_WristCollar", 0.050, 0.024, (0, -0.010, 0), mats["AnodizedMetal"], segs=32, rot=(math.pi / 2, 0, 0), bevel=0.002, col=col)
    rigid.append(wrist_ring)
    wrist_gasket = add_cyl(f"{prefix}_WristGasket", 0.0518, 0.007, (0, -0.001, 0), mats["GloveTrim"], segs=32, rot=(math.pi / 2, 0, 0), col=col)
    rigid.append(wrist_gasket)
    wrist_lip = add_cyl(f"{prefix}_WristLip", 0.0475, 0.012, (0, 0.008, 0), mats["TitaniumDark"], segs=32, rot=(math.pi / 2, 0, 0), bevel=0.0015, col=col)
    rigid.append(wrist_lip)

    # 24 machined knurled grip teeth around the disconnect ring
    knurl_count = 24 if detail_level >= 2 else 12
    for i in range(knurl_count):
        ang = (i / knurl_count) * math.pi * 2.0
        kx = math.cos(ang) * 0.0515
        kz = math.sin(ang) * 0.0515
        tooth = add_box(f"{prefix}_Knurl_{i}", (0.0045, 0.016, 0.0032), (kx, -0.011, kz), mats["AnodizedMetal"], bevel=0.0008, rot=(0, -ang, 0), col=col)
        rigid.append(tooth)

    # Colored quick-disconnect lock latch tab on dorsal-outer side
    latch = add_box(f"{prefix}_WristLatch", (0.015, 0.016, 0.008), (-ts * 0.024, -0.010, 0.050), mats["AccentOrange"], bevel=0.0015, col=col)
    rigid.append(latch)

    # 2. Anatomically Arched Sculpted Palm & Dorsum (lofted cross-sections with thenar & hypothenar pads!)
    palm_stations = [
        # (y, half_w, half_h, x_shift, z_arch)
        (0.004, 0.040, 0.029, 0.0, 0.000),
        (0.022, 0.044, 0.026, ts * 0.002, 0.002),
        (0.046, 0.049, 0.024, ts * 0.004, 0.004),
        (0.072, 0.050, 0.022, ts * 0.003, 0.005),
        (0.092, 0.047, 0.019, ts * 0.001, 0.004),
        (0.104, 0.042, 0.015, 0.0, 0.002),
    ]
    n_pseg = 24 if detail_level >= 2 else 16
    palm_rings = []
    for st_i, (py, hw, hh, xs, za) in enumerate(palm_stations):
        u = st_i / (len(palm_stations) - 1)
        ring = []
        for s in range(n_pseg):
            ang = (s / n_pseg) * math.pi * 2.0
            ca = math.cos(ang)
            sa = math.sin(ang)
            px = ca * hw + xs
            # Anatomical dorsal curvature + flattened palmar hollow + sculpted muscle mounds
            pz = sa * hh + za
            if sa > 0:
                # Dorsal side: arched across knuckles + sculpted continuous knuckle ridge & wrist pleats (ZERO z-fighting!)
                pz += (1.0 - abs(ca)) * 0.004
                if u < 0.42:
                    pz += math.sin(py * 255.0) * 0.0024 * (1.0 - u / 0.42)
                if 0.62 < u < 0.90:
                    knuckle_env = math.sin(((u - 0.62) / 0.28) * math.pi)
                    pz += knuckle_env * (1.0 - abs(ca) * 0.55) * 0.0052
            else:
                # Palmar side: thenar thumb pad mound + hypothenar heel mound + central hollow
                thenar = math.exp(-(((ca - ts * 0.55) / 0.42) ** 2 + ((u - 0.38) / 0.28) ** 2)) * 0.0085
                hypo = math.exp(-(((ca + ts * 0.58) / 0.38) ** 2 + ((u - 0.35) / 0.28) ** 2)) * 0.0055
                pz -= (thenar + hypo)
                pz += math.exp(-((ca / 0.42) ** 2 + ((u - 0.55) / 0.3) ** 2)) * 0.0032
            # Subtle fabric wrinkle micro-relief
            px += pseudo_noise(px * 40, py * 40, pz * 40) * 0.0007
            pz += pseudo_noise(pz * 38, py * 42, px * 36) * 0.0007
            ring.append(Vector((px, py, pz)))
        palm_rings.append(ring)

    bm_palm = loft_rings_bmesh(palm_rings, True, True)
    palm_obj = create_mesh_obj(f"{prefix}_Palm", bm_palm, mats["GloveFabric"], col=col, uv_scale=8.0)
    if detail_level >= 2:
        add_subsurf(palm_obj, 1)
    soft.append((palm_obj, "Hand"))

    # Smooth sculpted knuckle ridge & wrist pleats are now baked continuously into bm_palm (zero interpenetration!).
    # Textured dark charcoal silicone rubber palm grip pad + transverse traction ribs (seated cleanly on palmar side!)
    palm_pad = add_box(
        f"{prefix}_SiliconePalmPad",
        (0.068, 0.056, 0.007),
        (ts * 0.002, 0.064, -0.0235),
        mats["GloveSiliconeGrip"],
        bevel=0.003,
        rot=(-0.06, 0, 0),
        col=col,
        uv_scale=16.0,
    )
    soft.append((palm_pad, "Hand"))
    for i in range(4):
        grip_rib = add_box(
            f"{prefix}_PalmGripRib_{i}",
            (0.060, 0.0052, 0.0035),
            (ts * 0.001, 0.044 + i * 0.013, -0.028),
            mats["GloveTrim"],
            bevel=0.0012,
            col=col,
        )
        soft.append((grip_rib, "Hand"))

    # Side thermal seam piping strips along outer palm borders
    for sx in (-1, 1):
        pipe_pts = [
            Vector((sx * 0.041, 0.010, 0.002)),
            Vector((sx * 0.048, 0.048, 0.004)),
            Vector((sx * 0.047, 0.090, 0.003)),
        ]
        pipe = make_tube_obj(f"{prefix}_PalmSeam_{'L' if sx > 0 else 'R'}", pipe_pts, [0.0022, 0.0024, 0.0020], 8, mats["GloveTrim"], col=col)
        soft.append((pipe, "Hand"))

    # 3. 5 Individually Sculpted 3-Phalanx Fingers + Opposed Thumb (~38° opposition!)
    bone_specs = {
        "Hand": (None, Vector((0, 0, 0)), Vector((0, 0.092, 0))),
    }

    # Finger definitions: (name, base_pos, splay_yaw_deg, lengths[3], base_radius, initial_curl_deg[3])
    fingers = [
        ("Index",  Vector((ts * 0.032, 0.098, 0.003)),  ts * 5.0,  [0.043, 0.025, 0.021], 0.0112, [10, 14, 10]),
        ("Middle", Vector((ts * 0.010, 0.102, 0.005)),  ts * 0.5,  [0.048, 0.028, 0.022], 0.0116, [13, 17, 12]),
        ("Ring",   Vector((-ts * 0.012, 0.098, 0.003)), -ts * 4.0, [0.044, 0.026, 0.021], 0.0108, [16, 20, 14]),
        ("Pinky",  Vector((-ts * 0.033, 0.091, 0.000)), -ts * 9.5, [0.035, 0.020, 0.018], 0.0094, [20, 24, 16]),
    ]

    for fname, base, yaw_deg, lens, rad, curls in fingers:
        yaw = math.radians(yaw_deg)
        dir_vec = Vector((math.sin(yaw), math.cos(yaw), 0.0)).normalized()
        pts = [base]
        radii = [rad * 1.04]
        joint_heads = [base]
        cur_p = base.copy()
        cum_pitch = 0.0
        for p_i in range(3):
            cum_pitch += math.radians(curls[p_i])
            # Rotate downward (-Z) for gentle natural relaxed anatomical cascade
            seg_dir = Vector((
                dir_vec.x * math.cos(cum_pitch),
                dir_vec.y * math.cos(cum_pitch),
                -math.sin(cum_pitch),
            )).normalized()
            mid_p = cur_p + seg_dir * (lens[p_i] * 0.5)
            end_p = cur_p + seg_dir * lens[p_i]
            pts.extend([mid_p, end_p])
            # Slight anatomical pinch at knuckles & subtle soft tissue bulge between
            taper = 1.0 - p_i * 0.13
            radii.extend([rad * taper * 1.02, rad * (taper - 0.06)])
            joint_heads.append(end_p)
            cur_p = end_p

        # Slight rounded fingertip dome extension
        tip_dir = (pts[-1] - pts[-2]).normalized()
        pts.append(cur_p + tip_dir * (rad * 0.52))
        radii.append(rad * 0.42)

        pleat_zones = [
            (0.16, 0.09, 2.5, 0.0014),  # MCP knuckle pleats
            (0.50, 0.08, 2.5, 0.0013),  # PIP knuckle pleats
            (0.76, 0.06, 2.0, 0.0010),  # DIP knuckle pleats
        ]
        f_obj = make_tube_obj(
            f"{prefix}_{fname}",
            pts, radii,
            14 if detail_level >= 2 else 10,
            mats["GloveFabric"],
            wrinkle_amp=0.0005,
            wrinkle_freq=22.0,
            pleat_zones=pleat_zones,
            uv_scale=12.0,
            oval_scale=(0.94, 1.06),
            col=col,
        )
        soft.append((f_obj, f"{fname}1"))

        # Dark charcoal silicone fingertip grip cap + palmar traction pads
        tip_cap = add_sphere(
            f"{prefix}_{fname}_GripTip",
            rad * 0.72,
            joint_heads[3] - Vector((0, 0, rad * 0.14)) + tip_dir * (rad * 0.06),
            mats["GloveSiliconeGrip"],
            segs=14 if detail_level >= 2 else 10,
            rings=10,
            scale=(0.96, 1.24, 0.78),
            col=col,
            uv_scale=18.0,
        )
        soft.append((tip_cap, f"{fname}3"))

        # Palmar silicone grip strip on proximal & middle phalanges
        for seg_i in (0, 1):
            sp = (joint_heads[seg_i] + joint_heads[seg_i + 1]) * 0.5 - Vector((0, 0, rad * (0.86 - seg_i * 0.12)))
            pad = add_box(
                f"{prefix}_{fname}_Pad_{seg_i}",
                (rad * 1.15, lens[seg_i] * 0.62, 0.0038),
                sp,
                mats["GloveSiliconeGrip"],
                bevel=0.0012,
                rot=(-math.radians(sum(curls[:seg_i + 1])), 0, -yaw),
                col=col,
                uv_scale=16.0,
            )
            soft.append((pad, f"{fname}{seg_i + 1}"))

        # Register finger bones
        bone_specs[f"{fname}1"] = ("Hand", joint_heads[0], joint_heads[1])
        bone_specs[f"{fname}2"] = (f"{fname}1", joint_heads[1], joint_heads[2])
        bone_specs[f"{fname}3"] = (f"{fname}2", joint_heads[2], joint_heads[3])

    # 4. Sculpted Opposed Thumb (natural inward anatomical curl along palm!)
    t_base = Vector((ts * 0.042, 0.036, -0.010))
    t_dirs = [
        Vector((ts * 0.38, 0.78, -0.49)).normalized(),
        Vector((ts * 0.14, 0.88, -0.45)).normalized(),
        Vector((-ts * 0.04, 0.92, -0.39)).normalized(),
    ]
    t_lens = [0.040, 0.032, 0.025]
    t_rads = [0.0155, 0.0132, 0.0114, 0.0094]
    t_heads = [t_base]
    t_pts = [t_base]
    t_rs = [t_rads[0]]
    cp = t_base.copy()
    for i in range(3):
        mid = cp + t_dirs[i] * (t_lens[i] * 0.5)
        nxt = cp + t_dirs[i] * t_lens[i]
        t_pts.extend([mid, nxt])
        t_rs.extend([t_rads[i] * 1.02, t_rads[i + 1]])
        t_heads.append(nxt)
        cp = nxt
    t_pts.append(cp + t_dirs[2] * 0.007)
    t_rs.append(0.005)

    thumb_obj = make_tube_obj(
        f"{prefix}_Thumb",
        t_pts, t_rs,
        14 if detail_level >= 2 else 10,
        mats["GloveFabric"],
        wrinkle_amp=0.0005,
        pleat_zones=[(0.38, 0.10, 2.5, 0.0014), (0.70, 0.08, 2.0, 0.0012)],
        uv_scale=12.0,
        col=col,
    )
    soft.append((thumb_obj, "Thumb1"))

    # Silicone thumb grip tip pad
    t_tip = add_sphere(
        f"{prefix}_Thumb_GripTip",
        0.0092,
        t_heads[3] + Vector((-ts * 0.002, 0.001, -0.004)),
        mats["GloveSiliconeGrip"],
        segs=12, rings=8,
        scale=(0.95, 1.25, 0.80),
        col=col,
    )
    soft.append((t_tip, "Thumb3"))

    # Sculpted thumb crotch web gusset connecting thumb base cleanly into palm/index root
    web_pts = [
        Vector((ts * 0.042, 0.056, -0.006)),
        Vector((ts * 0.052, 0.068, -0.012)),
        Vector((ts * 0.044, 0.082, -0.005)),
    ]
    web_obj = make_tube_obj(f"{prefix}_ThumbWeb", web_pts, [0.015, 0.012, 0.010], 10, mats["GloveTrim"], col=col)
    soft.append((web_obj, "Hand"))

    bone_specs["Thumb1"] = ("Hand", t_heads[0], t_heads[1])
    bone_specs["Thumb2"] = ("Thumb1", t_heads[1], t_heads[2])
    bone_specs["Thumb3"] = ("Thumb2", t_heads[2], t_heads[3])

    return soft, rigid, bone_specs


# ---------------------------------------------------------------------------
# Build Full-Body Sculpted & SOMA-77 Rigged Astronaut (`astronaut.glb`)
# Facing -Y in Blender (+Z in Three.js), +Z up, +X Left, -X Right
# ---------------------------------------------------------------------------

def build_full_astronaut():
    clear_scene()
    mats = build_materials()
    col = bpy.context.scene.collection

    # Exact SOMA-77 compatible rest skeleton (total height ~1.82m, feet on z=0)
    bone_defs = [
        ("Hips", None, (0, 0, 0.96), (0, 0, 1.07), 0.0),
        ("Spine1", "Hips", (0, 0, 1.07), (0, 0, 1.19), 0.0),
        ("Spine2", "Spine1", (0, 0, 1.19), (0, 0, 1.32), 0.0),
        ("Chest", "Spine2", (0, 0, 1.32), (0, 0, 1.48), 0.0),
        ("Neck1", "Chest", (0, 0, 1.48), (0, -0.005, 1.56), 0.0),
        ("Head", "Neck1", (0, -0.005, 1.56), (0, -0.005, 1.76), 0.0),
    ]

    # Legs (hip sockets at ±0.112, z=0.93)
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        bone_defs.extend([
            (f"{side}Leg", "Hips", (sx * 0.112, 0.0, 0.93), (sx * 0.120, -0.01, 0.50), 0.0),
            (f"{side}Shin", f"{side}Leg", (sx * 0.120, -0.01, 0.50), (sx * 0.122, 0.02, 0.105), 0.0),
            (f"{side}Foot", f"{side}Shin", (sx * 0.122, 0.02, 0.105), (sx * 0.124, -0.11, 0.045), 0.0),
            (f"{side}ToeBase", f"{side}Foot", (sx * 0.124, -0.11, 0.045), (sx * 0.124, -0.18, 0.032), 0.0),
        ])

    # Arms (relaxed natural A-pose sloping gently down ~14° outward, facing -Y!)
    arm_anchors = {}
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        sh_h = Vector((sx * 0.11, 0.01, 1.43))
        arm_h = Vector((sx * 0.215, 0.01, 1.405))
        elb_h = Vector((sx * 0.285, 0.025, 1.125))
        wri_h = Vector((sx * 0.325, -0.035, 0.885))
        hand_end = Vector((sx * 0.335, -0.055, 0.785))
        bone_defs.extend([
            (f"{side}Shoulder", "Chest", sh_h, arm_h, 0.0),
            (f"{side}Arm", f"{side}Shoulder", arm_h, elb_h, 0.0),
            (f"{side}ForeArm", f"{side}Arm", elb_h, wri_h, 0.0),
        ])
        arm_anchors[side] = (arm_h, elb_h, wri_h, hand_end)

    # Build Gloves in local space and transform onto wrists
    glove_objs = []
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        _, _, wri_h, _ = arm_anchors[side]
        # Palm faces inward toward thigh: local +Y points down-forward, local +Z (dorsal) points outward (+X for Left, -X for Right)
        # Left hand thumb points FORWARD (-Y in Blender)
        if side == "Left":
            bx = Vector((0.0, -1.0, 0.08)).normalized()
            by = Vector((0.11, -0.18, -0.977)).normalized()
            bz = bx.cross(by).normalized()
            by = bz.cross(bx).normalized()
            xform = Matrix.Translation(wri_h) @ Matrix((
                (bx.x, by.x, bz.x, 0.0),
                (bx.y, by.y, bz.y, 0.0),
                (bx.z, by.z, bz.z, 0.0),
                (0.0,  0.0,  0.0,  1.0),
            ))
            ts = 1
        else:
            bx = Vector((0.0, 1.0, -0.08)).normalized()  # -X thumb points forward (-Y)
            by = Vector((-0.11, -0.18, -0.977)).normalized()
            bz = bx.cross(by).normalized()
            by = bz.cross(bx).normalized()
            xform = Matrix.Translation(wri_h) @ Matrix((
                (bx.x, by.x, bz.x, 0.0),
                (bx.y, by.y, bz.y, 0.0),
                (bx.z, by.z, bz.z, 0.0),
                (0.0,  0.0,  0.0,  1.0),
            ))
            ts = -1

        soft_g, rigid_g, bspecs = build_eva_glove_local(f"{side}Glove", ts, mats, col, detail_level=1)
        all_g_objs = [o for o, _ in soft_g] + rigid_g
        transform_objs(all_g_objs, xform)

        # Add glove bones into main armature!
        for bname, (parent_suf, h_loc, t_loc) in bspecs.items():
            full_name = f"{side}{bname}"
            full_parent = f"{side}ForeArm" if parent_suf is None else f"{side}{parent_suf}"
            h_w = xform @ h_loc
            t_w = xform @ t_loc
            bone_defs.append((full_name, full_parent, h_w, t_w, 0.0))

        for o, b_suf in soft_g:
            glove_objs.append((o, f"{side}{b_suf}" if b_suf != "Hand" else f"{side}Hand"))
        for o in rigid_g:
            glove_objs.append((o, f"{side}ForeArm"))

    arm_obj = create_armature("AstronautRig", bone_defs, col)

    # Capsule segment definitions for smooth organic skinning
    body_segments = [
        ("Hips", Vector((0, 0, 0.88)), Vector((0, 0, 1.07)), 0.14),
        ("Spine1", Vector((0, 0, 1.07)), Vector((0, 0, 1.20)), 0.13),
        ("Spine2", Vector((0, 0, 1.20)), Vector((0, 0, 1.33)), 0.14),
        ("Chest", Vector((0, 0, 1.33)), Vector((0, 0, 1.50)), 0.16),
    ]
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        arm_h, elb_h, wri_h, _ = arm_anchors[side]
        body_segments.extend([
            (f"{side}Leg", Vector((sx * 0.112, 0.0, 0.90)), Vector((sx * 0.120, -0.01, 0.50)), 0.075),
            (f"{side}Shin", Vector((sx * 0.120, -0.01, 0.50)), Vector((sx * 0.122, 0.02, 0.11)), 0.062),
            (f"{side}Foot", Vector((sx * 0.122, 0.02, 0.09)), Vector((sx * 0.124, -0.14, 0.04)), 0.052),
            (f"{side}Arm", arm_h, elb_h, 0.052),
            (f"{side}ForeArm", elb_h, wri_h, 0.045),
        ])

    # --- 1. Sculpted Organic Pressurized Spacesuit Torso (NO cylinders!) ---
    torso_stations = [
        # (z, rx, ry_front, ry_back, y_off)
        (0.84, 0.172, 0.128, 0.142, 0.008),  # pelvic base / glutes
        (0.95, 0.194, 0.138, 0.156, 0.005),  # hip / iliac crest
        (1.06, 0.184, 0.136, 0.136, 0.000),  # waist harness tuck
        (1.18, 0.190, 0.142, 0.134, -0.004), # lower ribcage
        (1.30, 0.214, 0.154, 0.146, -0.006), # mid chest / lats
        (1.41, 0.236, 0.156, 0.144, -0.004), # pectoral / broad shoulder line
        (1.47, 0.198, 0.134, 0.130, 0.000),  # sloped trapezius
        (1.515, 0.145, 0.122, 0.122, 0.000), # neck ring seat
    ]
    torso_rings = []
    n_t = 32
    for z, rx, ryf, ryb, yoff in torso_stations:
        u = (z - 0.84) / (1.515 - 0.84)
        ring = []
        for s in range(n_t):
            ang = (s / n_t) * math.pi * 2.0
            ca = math.cos(ang)
            sa = math.sin(ang)
            ry = ryf if sa < 0 else ryb
            # Natural subtle pectoral fullness on front chest (-Y)
            pec = 0.0
            if sa < -0.25 and 0.62 < u < 0.88:
                pec = math.exp(-(((abs(ca) - 0.42) / 0.34) ** 2 + ((u - 0.75) / 0.14) ** 2)) * 0.015
            # Diagonal cloth drape folds across waist/ribs
            fold = math.sin(u * 19.0 + ca * 2.4 + pseudo_noise(ca, sa, u) * 2.5) * 0.0048
            # Quilted horizontal panel seam groove
            seam = -0.0032 if any(abs(u - su) < 0.018 for su in (0.32, 0.56)) else 0.0
            x = ca * (rx + fold + seam)
            y = sa * (ry + pec + fold + seam) + yoff
            ring.append(Vector((x, y, z)))
        torso_rings.append(ring)

    bm_torso = loft_rings_bmesh(torso_rings, True, True)
    torso_obj = create_mesh_obj("Suit_Torso", bm_torso, mats["SuitFabric"], col=col, uv_scale=2.2)
    add_subsurf(torso_obj, 1)
    assign_skin_weights(torso_obj, arm_obj, body_segments, falloff=0.075)

    # Utility waist harness belt + machined cobra buckle + snug contoured shoulder webbing
    belt = make_tube_obj(
        "Suit_WaistBelt",
        [(0, 0, 1.035), (0, 0, 1.095)],
        [0.194, 0.190], 32, mats["StrapWebbing"], oval_scale=(1.0, 0.74), col=col, cap_start=False, cap_end=False
    )
    assign_skin_weights(belt, arm_obj, body_segments, rigid_bone="Hips")
    buckle = add_box("Suit_BeltBuckle", (0.082, 0.032, 0.052), (0, -0.146, 1.065), mats["AnodizedMetal"], bevel=0.004, col=col)
    assign_skin_weights(buckle, arm_obj, body_segments, rigid_bone="Hips")

    for sx in (-1.0, 1.0):
        strap_pts = [
            (sx * 0.125, -0.144, 1.12),
            (sx * 0.132, -0.155, 1.28),
            (sx * 0.132, -0.105, 1.44),
            (sx * 0.132, 0.035, 1.465),
            (sx * 0.132, 0.148, 1.38),
            (sx * 0.132, 0.142, 1.20),
        ]
        strap = make_tube_obj(f"Suit_Harness_{'L' if sx > 0 else 'R'}", strap_pts, [0.015] * len(strap_pts), 10, mats["StrapWebbing"], oval_scale=(1.6, 0.55), col=col)
        assign_skin_weights(strap, arm_obj, body_segments, rigid_bone="Chest")

    # --- 2. Sculpted Arms with Rounded Deltoid Caps & Accordion Elbow Pleats ---
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        arm_h, elb_h, wri_h, _ = arm_anchors[side]
        # Start arm smoothly deep inside torso deltoid socket so ZERO sharp flap ever appears!
        pts = [
            Vector((sx * 0.165, 0.01, 1.405)),
            arm_h + Vector((sx * 0.012, 0.0, 0.012)),
            arm_h.lerp(elb_h, 0.42),
            arm_h.lerp(elb_h, 0.80),
            elb_h,
            elb_h.lerp(wri_h, 0.25),
            elb_h.lerp(wri_h, 0.65),
            wri_h + Vector((-sx * 0.004, 0.008, 0.018)),
        ]
        rads = [0.086, 0.088, 0.072, 0.064, 0.062, 0.060, 0.054, 0.049]
        arm_obj_m = make_tube_obj(
            f"Suit_Arm_{side}", pts, rads, 22, mats["SuitFabric"],
            wrinkle_amp=0.0038, wrinkle_freq=18.0,
            pleat_zones=[
                (0.14, 0.09, 3.0, 0.0042), # shoulder gusset pleats
                (0.56, 0.10, 4.0, 0.0045), # elbow flexion pleats
            ],
            uv_scale=2.8, col=col
        )
        add_subsurf(arm_obj_m, 1)
        assign_skin_weights(arm_obj_m, arm_obj, body_segments, falloff=0.055)

        # Subtle molded shoulder seam cap hugging deltoid
        deltoid = add_sphere(f"Suit_Deltoid_{side}", 0.084, arm_h + Vector((sx * 0.008, 0.0, 0.008)), mats["SuitFabric"], segs=18, rings=14, scale=(1.02, 0.96, 1.05), col=col)
        assign_skin_weights(deltoid, arm_obj, body_segments, falloff=0.065)

        # Molded charcoal elbow reinforcement pad
        epad = add_sphere(f"Suit_ElbowPad_{side}", 0.048, elb_h + Vector((sx * 0.012, 0.042, 0.0)), mats["GloveTrim"], segs=14, rings=10, scale=(0.9, 0.52, 1.2), col=col)
        assign_skin_weights(epad, arm_obj, body_segments, rigid_bone=f"{side}Arm")

    # --- 3. Sculpted Organic Legs (dry thigh + soaked wet dark calf below knee!) ---
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        # Upper thigh (dry Nomex)
        th_pts = [
            (sx * 0.106, 0.0, 0.96),
            (sx * 0.114, -0.006, 0.80),
            (sx * 0.118, -0.008, 0.64),
            (sx * 0.120, -0.010, 0.50),
            (sx * 0.120, -0.004, 0.44),
        ]
        th_rads = [0.114, 0.106, 0.092, 0.084, 0.080]
        thigh_m = make_tube_obj(
            f"Suit_Thigh_{side}", th_pts, th_rads, 24, mats["SuitFabric"],
            wrinkle_amp=0.0046, wrinkle_freq=16.0,
            pleat_zones=[(0.86, 0.14, 3.5, 0.0045)],
            uv_scale=2.5, col=col
        )
        add_subsurf(thigh_m, 1)
        assign_skin_weights(thigh_m, arm_obj, body_segments, falloff=0.065)

        # Thigh cargo pocket flap
        pocket = add_box(f"Suit_ThighPocket_{side}", (0.042, 0.105, 0.145), (sx * 0.198, -0.005, 0.72), mats["StrapWebbing"], bevel=0.008, col=col)
        assign_skin_weights(pocket, arm_obj, body_segments, rigid_bone=f"{side}Leg")

        # Wet soaked calf (darker glossy SuitWetCalf material immersed in shallow water!)
        calf_pts = [
            (sx * 0.120, -0.006, 0.49),
            (sx * 0.122, 0.012, 0.36),
            (sx * 0.122, 0.018, 0.22),
            (sx * 0.122, 0.018, 0.105),
        ]
        calf_rads = [0.080, 0.084, 0.074, 0.064]
        calf_m = make_tube_obj(
            f"Suit_Calf_{side}", calf_pts, calf_rads, 22, mats["SuitWetCalf"],
            wrinkle_amp=0.0038, wrinkle_freq=14.0,
            pleat_zones=[(0.12, 0.12, 2.5, 0.0038)],
            uv_scale=2.6, col=col
        )
        add_subsurf(calf_m, 1)
        assign_skin_weights(calf_m, arm_obj, body_segments, falloff=0.055)

        # Molded charcoal knee armor pad
        kpad = add_sphere(f"Suit_KneePad_{side}", 0.056, (sx * 0.120, -0.072, 0.495), mats["GloveTrim"], segs=16, rings=12, scale=(1.05, 0.50, 1.25), col=col)
        assign_skin_weights(kpad, arm_obj, body_segments, rigid_bone=f"{side}Shin")

        # Anatomically sculpted multi-part EVA Boot (sole + toe box + heel counter + gaiter strap)
        boot_main = add_sphere(f"Suit_BootBody_{side}", 0.064, (sx * 0.123, -0.048, 0.068), mats["BootRubber"], segs=18, rings=14, scale=(1.04, 2.08, 0.90), col=col)
        assign_skin_weights(boot_main, arm_obj, body_segments, rigid_bone=f"{side}Foot")
        sole = add_box(f"Suit_BootSole_{side}", (0.126, 0.275, 0.036), (sx * 0.123, -0.048, 0.018), mats["TitaniumDark"], bevel=0.006, col=col)
        assign_skin_weights(sole, arm_obj, body_segments, rigid_bone=f"{side}Foot")
        strap_b = add_cyl(f"Suit_BootGaiter_{side}", 0.069, 0.032, (sx * 0.122, 0.015, 0.135), mats["GloveTrim"], segs=20, col=col)
        assign_skin_weights(strap_b, arm_obj, body_segments, rigid_bone=f"{side}Shin")

    # --- 4. Beveled Chest DCM, Mission Patch & Endurance PLSS Backpack ---
    dcm = add_box("Suit_ChestDCM", (0.205, 0.088, 0.175), (0, -0.185, 1.28), mats["TitaniumDark"], bevel=0.018, rot=(0.08, 0, 0), col=col)
    assign_skin_weights(dcm, arm_obj, body_segments, rigid_bone="Chest")
    dial = add_cyl("Suit_DCMDial", 0.022, 0.014, (-0.050, -0.232, 1.298), mats["AnodizedMetal"], segs=18, rot=(math.pi / 2 + 0.08, 0, 0), col=col)
    assign_skin_weights(dial, arm_obj, body_segments, rigid_bone="Chest")
    for li, lmat in enumerate(("LedGreen", "LedAmber", "ChronoScreen")):
        led = add_box(f"Suit_DCMLED_{li}", (0.011, 0.008, 0.007), (0.018 + li * 0.022, -0.233, 1.305), mats[lmat], bevel=0.001, col=col)
        assign_skin_weights(led, arm_obj, body_segments, rigid_bone="Chest")
    patch = add_box("Suit_MissionPatch", (0.056, 0.006, 0.028), (0.122, -0.156, 1.365), mats["AccentOrange"], bevel=0.001, rot=(0.14, 0.0, -0.35), col=col)
    assign_skin_weights(patch, arm_obj, body_segments, rigid_bone="Chest")

    # PLSS Backpack
    plss = add_box("Suit_PLSS", (0.34, 0.165, 0.48), (0, 0.215, 1.27), mats["HelmetShell"], bevel=0.028, col=col)
    assign_skin_weights(plss, arm_obj, body_segments, rigid_bone="Chest")
    plss_cap = add_box("Suit_PLSSCap", (0.30, 0.18, 0.09), (0, 0.21, 1.485), mats["TitaniumDark"], bevel=0.014, col=col)
    assign_skin_weights(plss_cap, arm_obj, body_segments, rigid_bone="Chest")
    rad_panel = add_box("Suit_PLSSRadiator", (0.22, 0.025, 0.26), (0, 0.296, 1.26), mats["TitaniumDark"], bevel=0.005, col=col)
    assign_skin_weights(rad_panel, arm_obj, body_segments, rigid_bone="Chest")
    for lv in range(-3, 4):
        louver = add_box(f"Suit_PLSSLouver_{lv}", (0.195, 0.018, 0.010), (0, 0.308, 1.26 + lv * 0.032), mats["AnodizedMetal"], bevel=0.002, col=col)
        assign_skin_weights(louver, arm_obj, body_segments, rigid_bone="Chest")
    plss_led = add_box("Suit_PLSSStatusLed", (0.095, 0.014, 0.014), (0, 0.302, 1.482), mats["LedGreen"], bevel=0.002, col=col)
    assign_skin_weights(plss_led, arm_obj, body_segments, rigid_bone="Chest")
    ant = add_cyl("Suit_PLSSAntenna", 0.008, 0.44, (-0.12, 0.24, 1.72), mats["AnodizedMetal"], segs=8, col=col)
    assign_skin_weights(ant, arm_obj, body_segments, rigid_bone="Chest")

    for sx in (-1.0, 1.0):
        tank = add_cyl(f"Suit_O2Tank_{'L' if sx > 0 else 'R'}", 0.044, 0.42, (sx * 0.202, 0.205, 1.25), mats["AnodizedMetal"], segs=18, bevel=0.014, col=col)
        assign_skin_weights(tank, arm_obj, body_segments, rigid_bone="Chest")
        hose_pts = [
            (sx * 0.19, 0.20, 1.06),
            (sx * 0.23, 0.02, 1.08),
            (sx * 0.17, -0.14, 1.18),
            (sx * 0.09, -0.20, 1.22),
        ]
        hose = make_tube_obj(f"Suit_Hose_{'L' if sx > 0 else 'R'}", hose_pts, [0.016] * 4, 10, mats["GloveTrim"], pleat_zones=[(0.5, 0.45, 9.0, 0.0025)], col=col)
        assign_skin_weights(hose, arm_obj, body_segments, rigid_bone="Chest")

    # --- 5. Anodized Neck Ring, Fiberglass Helmet Shell & Dark Smoke-Gold Visor ---
    neck = add_cyl("Suit_NeckRing", 0.144, 0.056, (0, -0.005, 1.525), mats["AnodizedMetal"], segs=32, bevel=0.008, col=col)
    assign_skin_weights(neck, arm_obj, body_segments, rigid_bone="Neck1")

    # Open-aperture fiberglass helmet shell (facing -Y!)
    bm_h = bmesh.new()
    bmesh.ops.create_uvsphere(bm_h, u_segments=44, v_segments=30, radius=0.165)
    del_faces = []
    for f in bm_h.faces:
        c = f.calc_center_median()
        if c.y < -0.072 and ((c.x / 0.118) ** 2 + ((c.z - 0.008) / 0.088) ** 2) < 1.0:
            del_faces.append(f)
    bmesh.ops.delete(bm_h, geom=del_faces, context='FACES')
    bmesh.ops.scale(bm_h, vec=Vector((0.97, 1.04, 1.03)), verts=bm_h.verts)
    helmet = create_mesh_obj("Head_HelmetShell", bm_h, mats["HelmetShell"], col=col, uv_scale=2.5)
    helmet.location = Vector((0, -0.005, 1.665))
    apply_obj_transform(helmet)
    add_subsurf(helmet, 1)
    sol = helmet.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.011
    bpy.context.view_layer.objects.active = helmet
    bpy.ops.object.modifier_apply(modifier=sol.name)
    assign_skin_weights(helmet, arm_obj, body_segments, rigid_bone="Head")

    # Smooth anodized metallic visor aperture rim gasket hugging elliptical cutout!
    rim_pts = []
    n_rim = 36
    for i in range(n_rim):
        ang = (i / n_rim) * math.pi * 2.0
        rx = math.cos(ang) * 0.115
        rz = 1.673 + math.sin(ang) * 0.086
        ry = -0.132 + (rx * rx + (rz - 1.673) ** 2) * 1.4
        rim_pts.append(Vector((rx, ry, rz)))
    rim_pts.append(rim_pts[0].copy())
    visor_rim = make_tube_obj("Head_VisorRim", rim_pts, [0.009] * len(rim_pts), 10, mats["AnodizedMetal"], cap_start=False, cap_end=False, col=col)
    assign_skin_weights(visor_rim, arm_obj, body_segments, rigid_bone="Head")

    liner = add_sphere("Head_InnerLiner", 0.144, (0, 0.005, 1.665), mats["TitaniumDark"], segs=24, rings=18, col=col)
    assign_skin_weights(liner, arm_obj, body_segments, rigid_bone="Head")

    # High-gloss curved smoke-gold polycarbonate visor dome filling front opening
    visor = add_sphere("Head_Visor", 0.162, (0, -0.018, 1.668), mats["HelmetVisor"], segs=32, rings=24, scale=(0.94, 0.98, 0.96), col=col)
    assign_skin_weights(visor, arm_obj, body_segments, rigid_bone="Head")

    # Dual low-profile side task lamp shrouds
    for sx in (-1.0, 1.0):
        lamp = add_box(f"Head_Lamp_{'L' if sx > 0 else 'R'}", (0.022, 0.056, 0.026), (sx * 0.158, -0.036, 1.682), mats["TitaniumDark"], bevel=0.006, col=col)
        assign_skin_weights(lamp, arm_obj, body_segments, rigid_bone="Head")

    # Skin all glove meshes to main armature (merge rigid glove parts per bone+material to slash draw calls!)
    bone_map = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in arm_obj.data.bones}
    soft_fingers = []
    rigid_glove_batch = []
    for obj, bname in glove_objs:
        if any(bname.endswith(f"{fn}1") for fn in ("Index", "Middle", "Ring", "Pinky", "Thumb")):
            soft_fingers.append((obj, bname))
        else:
            rigid_glove_batch.append((obj, bname))
    for obj, bname in soft_fingers:
        side_p = "Left" if bname.startswith("Left") else "Right"
        fn = bname[len(side_p):-1]
        segs = [
            (f"{side_p}Hand", bone_map[f"{side_p}Hand"][0], bone_map[f"{side_p}Hand"][1], 0.015),
            (f"{side_p}{fn}1", bone_map[f"{side_p}{fn}1"][0], bone_map[f"{side_p}{fn}1"][1], 0.004),
            (f"{side_p}{fn}2", bone_map[f"{side_p}{fn}2"][0], bone_map[f"{side_p}{fn}2"][1], 0.004),
            (f"{side_p}{fn}3", bone_map[f"{side_p}{fn}3"][0], bone_map[f"{side_p}{fn}3"][1], 0.004),
        ]
        assign_skin_weights(obj, arm_obj, segs, falloff=0.008)
    for obj, bname in join_rigid_by_bone_mat(rigid_glove_batch, col):
        assign_skin_weights(obj, arm_obj, body_segments, rigid_bone=bname)

    # Compute triangle count & verify SOMA bones
    tris = sum(max(0, len(p.vertices) - 2) for o in col.objects if o.type == 'MESH' for p in o.data.polygons)
    bone_names = [b.name for b in arm_obj.data.bones]
    print(f"[ASTRONAUT] tris={tris} bones={len(bone_names)}")
    out_path = os.path.join(OUT_DIR, "astronaut.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_skins=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
    )
    print(f"[ASTRONAUT] Exported {out_path} ({os.path.getsize(out_path)} bytes)")


# ---------------------------------------------------------------------------
# Build Dedicated Hero First-Person EVA Gloved Hands & Forearms (`fp_hands.glb`)
# Blender camera-space: +Y forward (-Z in Three.js), +X right, -X left, +Z up
# ---------------------------------------------------------------------------

def build_fp_hands():
    clear_scene()
    mats = build_materials()
    col = bpy.context.scene.collection

    # Forearm anchor vectors in Blender camera-space:
    # Left hand enters bottom-LEFT (-X), Right hand enters bottom-RIGHT (+X), reaching forward (+Y)
    bone_defs = [
        ("Root", None, (0, 0, 0), (0, 0.1, 0), 0.0),
    ]
    hand_xforms = {}
    for side, sx in (("Left", -1.0), ("Right", 1.0)):
        # Blender: Left is -X, Right is +X! Sleek AAA FPS arm framing showing full 5-finger hands + watch!
        elbow_p = Vector((sx * 0.285, -0.02, -0.295))
        wrist_p = Vector((sx * 0.185, 0.420, -0.175))
        bone_defs.append((f"{side}ForeArm", "Root", elbow_p, wrist_p, 0.0))

        # Palm down-inward slightly angled so dorsal knuckles, accordion pleats, thumb, wrist ring & watch are hero-framed!
        f_dir = (wrist_p - elbow_p).normalized()
        # Slight inward yaw and gentle downward tilt of hand
        by = (f_dir + Vector((-sx * 0.22, 0.18, -0.14))).normalized()
        # Roll back of hand slightly up & outward toward camera eye
        up_hint = Vector((-sx * 0.42, -0.18, 0.90)).normalized()
        bx = by.cross(up_hint).normalized()
        bz = bx.cross(by).normalized()
        # Guarantee thumb side matches anatomy:
        # Left hand (-X side of screen) palm-down facing +Y: thumb points RIGHT (+X)!
        # Right hand (+X side of screen) palm-down facing +Y: thumb points LEFT (-X)!
        xform = Matrix.Translation(wrist_p) @ Matrix((
            (bx.x, by.x, bz.x, 0.0),
            (bx.y, by.y, bz.y, 0.0),
            (bx.z, by.z, bz.z, 0.0),
            (0.0,  0.0,  0.0,  1.0),
        ))
        hand_xforms[side] = (elbow_p, wrist_p, xform)

    all_soft = []
    all_rigid = []
    for side, sx in (("Left", -1.0), ("Right", 1.0)):
        elbow_p, wrist_p, xform = hand_xforms[side]
        # Left hand thumb_sign = +1 (thumb on local +X = screen RIGHT!)
        # Right hand thumb_sign = -1 (thumb on local -X = screen LEFT!)
        ts = 1 if side == "Left" else -1
        soft_g, rigid_g, bspecs = build_eva_glove_local(f"FP_{side}Glove", ts, mats, col, detail_level=2)
        transform_objs([o for o, _ in soft_g] + rigid_g, xform)

        for bname, (parent_suf, h_loc, t_loc) in bspecs.items():
            full_name = f"{side}{bname}"
            full_parent = f"{side}ForeArm" if parent_suf is None else f"{side}{parent_suf}"
            bone_defs.append((full_name, full_parent, xform @ h_loc, xform @ t_loc, 0.0))

        for o, b_suf in soft_g:
            all_soft.append((o, f"{side}{b_suf}" if b_suf != "Hand" else f"{side}Hand"))
        for o in rigid_g:
            all_rigid.append((o, f"{side}ForeArm"))

        # High-detail creased pressurized forearm sleeve extending cleanly behind camera bottom edge
        sl_pts = [
            elbow_p + (elbow_p - wrist_p).normalized() * 0.08,
            elbow_p.lerp(wrist_p, 0.25),
            elbow_p.lerp(wrist_p, 0.52),
            elbow_p.lerp(wrist_p, 0.78),
            wrist_p - (wrist_p - elbow_p).normalized() * 0.015,
        ]
        sl_rads = [0.058, 0.056, 0.053, 0.049, 0.045]
        sleeve = make_tube_obj(
            f"FP_{side}Sleeve", sl_pts, sl_rads, 28, mats["SuitFabric"],
            wrinkle_amp=0.0028, wrinkle_freq=18.0,
            pleat_zones=[(0.55, 0.18, 4.0, 0.0024)],
            uv_scale=4.5, col=col
        )
        add_subsurf(sleeve, 1)
        all_rigid.append((sleeve, f"{side}ForeArm"))

        # Stitched sleeve forearm seam stripe hugging exact outer radius (zero clipping!)
        seam = make_tube_obj(
            f"FP_{side}Seam",
            [Vector(sl_pts[i]) + Vector((0, 0, sl_rads[i] * 0.96)) for i in range(1, len(sl_pts))],
            [0.0020] * (len(sl_pts) - 1), 8, mats["GloveTrim"], col=col
        )
        all_rigid.append((seam, f"{side}ForeArm"))

        # Left Forearm Hero EVA Wrist Telemetry & Mission Chrono Cuff!
        if side == "Left":
            watch_pos = elbow_p.lerp(wrist_p, 0.72) + Vector((0.004, 0.0, 0.052))
            f_dir = (wrist_p - elbow_p).normalized()
            pitch = math.asin(max(-1.0, min(1.0, f_dir.z)))
            yaw = math.atan2(-f_dir.x, f_dir.y)
            w_rot = (pitch, 0.22, yaw)

            # Tailored slim velcro straps hugging forearm cleanly
            for oy in (-0.016, 0.016):
                strap = add_cyl(
                    f"FP_ChronoStrap_{oy:.2f}", 0.0515, 0.011,
                    elbow_p.lerp(wrist_p, 0.72) + f_dir * oy,
                    mats["StrapWebbing"], segs=28,
                    rot=(math.pi / 2 + pitch, 0, yaw), col=col
                )
                all_rigid.append((strap, "LeftForeArm"))

            housing = add_box("FP_ChronoHousing", (0.056, 0.048, 0.016), watch_pos, mats["TitaniumDark"], bevel=0.004, rot=w_rot, col=col)
            bezel = add_box("FP_ChronoBezel", (0.048, 0.040, 0.008), watch_pos + Vector((0.0, 0.0, 0.007)), mats["AnodizedMetal"], bevel=0.002, rot=w_rot, col=col)
            # Clean glowing OLED screen face with flat [0..1] UVs for telemetry CanvasTexture!
            bm_s = bmesh.new()
            bmesh.ops.create_grid(bm_s, x_segments=1, y_segments=1, size=0.019)
            bmesh.ops.scale(bm_s, vec=Vector((1.05, 0.85, 1.0)), verts=bm_s.verts)
            scr_mesh = bpy.data.meshes.new("FP_ChronoScreen")
            bm_s.to_mesh(scr_mesh)
            bm_s.free()
            uvl = scr_mesh.uv_layers.new(name="UVMap")
            for poly in scr_mesh.polygons:
                for li in poly.loop_indices:
                    v = scr_mesh.vertices[scr_mesh.loops[li].vertex_index].co
                    uvl.data[li].uv = (v.x / 0.040 + 0.5, 1.0 - (v.y / 0.032 + 0.5))
            scr = bpy.data.objects.new("FP_ChronoScreen", scr_mesh)
            scr.data.materials.append(mats["ChronoScreen"])
            scr.location = watch_pos + Vector((0.0, 0.0, 0.0125))
            scr.rotation_euler = Euler(w_rot, 'XYZ')
            col.objects.link(scr)
            apply_obj_transform(scr)
            all_rigid.extend([(housing, "LeftForeArm"), (bezel, "LeftForeArm"), (scr, "LeftForeArm")])

            # Side tactile crown pushbuttons
            for bi in (-1, 0, 1):
                btn = add_cyl(f"FP_ChronoBtn_{bi}", 0.0032, 0.009, watch_pos + Vector((0.030, bi * 0.012, 0.001)), mats["AnodizedMetal"], segs=10, rot=(0, math.pi / 2, yaw), col=col)
                all_rigid.append((btn, "LeftForeArm"))

    # Ergonomic Arc Welder Plasma Torch attached cleanly to RightHand grip (toggled visible during welding!)
    _, _, rxform = hand_xforms["Right"]
    torch_parts = []
    grip = add_cyl("FP_Torch_Grip", 0.017, 0.125, (0.0, 0.068, -0.025), mats["GloveTrim"], segs=14, rot=(0.28, 0, 0), bevel=0.003, col=col)
    body = add_cyl("FP_Torch_Body", 0.019, 0.165, (0.0, 0.145, 0.008), mats["TitaniumDark"], segs=16, rot=(math.pi / 2 - 0.12, 0, 0), bevel=0.003, col=col)
    torch_parts.extend([grip, body])
    for fi in range(3):
        fin = add_cyl(f"FP_Torch_Fin_{fi}", 0.025, 0.010, (0.0, 0.185 + fi * 0.016, 0.014), mats["TorchCopper"], segs=18, rot=(math.pi / 2 - 0.12, 0, 0), col=col)
        torch_parts.append(fin)
    nozzle = add_cyl("FP_Torch_Nozzle", 0.009, 0.070, (0.0, 0.248, 0.022), mats["AnodizedMetal"], segs=12, rot=(math.pi / 2 - 0.12, 0, 0), col=col)
    tip = add_sphere("FP_Torch_Tip", 0.007, (0.0, 0.284, 0.026), mats["TorchTip"], segs=10, rings=8, col=col)
    torch_parts.extend([nozzle, tip])
    transform_objs(torch_parts, rxform)
    for o in torch_parts:
        all_rigid.append((o, "RightHand"))

    arm_obj = create_armature("FPHandsRig", bone_defs, col)
    bone_map = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in arm_obj.data.bones}
    soft_fingers = []
    rigid_batch = list(all_rigid)
    for o, bname in all_soft:
        if any(bname.endswith(f"{fn}1") for fn in ("Index", "Middle", "Ring", "Pinky", "Thumb")):
            soft_fingers.append((o, bname))
        else:
            rigid_batch.append((o, bname))
    for o, bname in soft_fingers:
        side_p = "Left" if bname.startswith("Left") else "Right"
        fn = bname[len(side_p):-1]
        segs = [
            (f"{side_p}Hand", bone_map[f"{side_p}Hand"][0], bone_map[f"{side_p}Hand"][1], 0.015),
            (f"{side_p}{fn}1", bone_map[f"{side_p}{fn}1"][0], bone_map[f"{side_p}{fn}1"][1], 0.004),
            (f"{side_p}{fn}2", bone_map[f"{side_p}{fn}2"][0], bone_map[f"{side_p}{fn}2"][1], 0.004),
            (f"{side_p}{fn}3", bone_map[f"{side_p}{fn}3"][0], bone_map[f"{side_p}{fn}3"][1], 0.004),
        ]
        assign_skin_weights(o, arm_obj, segs, falloff=0.008)
    for o, bname in join_rigid_by_bone_mat(rigid_batch, col):
        assign_skin_weights(o, arm_obj, [], rigid_bone=bname)

    tris = sum(max(0, len(p.vertices) - 2) for o in col.objects if o.type == 'MESH' for p in o.data.polygons)
    bone_names = [b.name for b in arm_obj.data.bones]
    print(f"[FP_HANDS] tris={tris} bones={len(bone_names)}")
    out_path = os.path.join(OUT_DIR, "fp_hands.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_skins=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
    )
    print(f"[FP_HANDS] Exported {out_path} ({os.path.getsize(out_path)} bytes)")


if __name__ == "__main__":
    build_full_astronaut()
    build_fp_hands()
