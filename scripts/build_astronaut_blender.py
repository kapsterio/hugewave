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
from mathutils.bvhtree import BVHTree


OUT_DIR = "/Users/kapsterio/Downloads/hugewave/public/models"
os.makedirs(OUT_DIR, exist_ok=True)


def _fib_hemisphere_dirs(n=20):
    dirs = []
    ga = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = ga * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)))
    return dirs


_HEMI_DIRS = _fib_hemisphere_dirs(20)


# Stores exact sculpted cloth crease-valley intensity per object/vertex for razor-sharp fold shading!
CREASE_DATA = {}


def resample_polyline(points, radii, n_samples):
    """Resamples a control polyline into n_samples dense, smooth Catmull-Rom stations for crisp cloth sculpting."""
    pts = [Vector(p) for p in points]
    rads = list(radii)
    m = len(pts)
    if m < 2 or n_samples <= m:
        return pts, rads

    def catmull(p0, p1, p2, p3, t):
        t2 = t * t
        t3 = t2 * t
        return 0.5 * (
            (2.0 * p1)
            + (-p0 + p2) * t
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
        )

    out_pts = []
    out_rads = []
    for i in range(n_samples):
        f = (i / (n_samples - 1)) * (m - 1)
        seg = min(m - 2, int(f))
        t = f - seg
        i0 = max(0, seg - 1)
        i1 = seg
        i2 = min(m - 1, seg + 1)
        i3 = min(m - 1, seg + 2)
        out_pts.append(catmull(pts[i0], pts[i1], pts[i2], pts[i3], t))
        r = catmull(rads[i0], rads[i1], rads[i2], rads[i3], t)
        out_rads.append(max(0.005, r))
    return out_pts, out_rads


def eval_sculpted_folds(u, ang, folds, up_sign=1.0):
    """
    Evaluates realistic tailored heavy-canvas drapery folds at (u, ang).
    Uses sharp narrow V-creases + subtle overhanging fabric lip (NO puffy Michelin-Man rings!).
    Each fold: (u0, width, amp, tilt, phase, ang_center, ang_pow)
    Returns (radial_disp, axial_droop, valley_darkness, ridge_boost).
    """
    r_disp = 0.0
    droop = 0.0
    valley = 0.0
    ridge = 0.0
    for u0, w, amp, tilt, phase, ang_c, ang_p in folds:
        u_line = u0 + tilt * math.sin(ang - phase) + tilt * 0.38 * math.sin(2.0 * ang + phase * 1.4)
        d = (u - u_line) / max(0.005, w)
        if abs(d) > 3.2:
            continue
        if ang_p > 0.0:
            amask = max(0.0, 0.5 + 0.5 * math.cos(ang - ang_c)) ** ang_p
        else:
            amask = 1.0
        # Crisp narrow pinched cloth crease valley (inward V-fold)
        v_env = math.exp(-(d * d) * 3.4) * amask
        # Subtle natural overhanging ridge above the pinch (slim tailored profile, NOT puffy!)
        d_ridge = d - 0.85 * up_sign
        b_env = math.exp(-(d_ridge * d_ridge) * 1.65) * amask

        r_disp += (-v_env * 1.0 + b_env * 0.36) * amp
        droop += -b_env * amp * 0.48
        valley = max(valley, v_env * min(1.0, amp / 0.0095))
        ridge = max(ridge, b_env * min(1.0, amp / 0.011))
    return r_disp, droop, valley, ridge


def bake_suit_ao_and_crevices(mesh_objs, max_dist=0.38):
    """
    Bakes true BVHTree raycast Ambient Occlusion + cloth-fold crevice concavity darkening
    + lower-leg water/mud patina into COLOR_0 vertex colors (exported via glTF ACTIVE)!
    """
    all_verts = []
    all_polys = []
    v_offset = 0
    for obj in mesh_objs:
        if obj.type != 'MESH':
            continue
        mname = obj.data.materials[0].name if obj.data.materials else ""
        if mname in ("ChronoScreen", "LedGreen", "LedAmber", "TorchTip"):
            continue
        mw = obj.matrix_world
        me = obj.data
        for v in me.vertices:
            all_verts.append(mw @ v.co)
        for p in me.polygons:
            if len(p.vertices) == 3:
                all_polys.append((p.vertices[0] + v_offset, p.vertices[1] + v_offset, p.vertices[2] + v_offset))
            elif len(p.vertices) == 4:
                all_polys.append((p.vertices[0] + v_offset, p.vertices[1] + v_offset, p.vertices[2] + v_offset))
                all_polys.append((p.vertices[0] + v_offset, p.vertices[2] + v_offset, p.vertices[3] + v_offset))
            elif len(p.vertices) > 4:
                for i in range(1, len(p.vertices) - 1):
                    all_polys.append((p.vertices[0] + v_offset, p.vertices[i] + v_offset, p.vertices[i + 1] + v_offset))
        v_offset += len(me.vertices)

    if not all_polys:
        return
    bvh = BVHTree.FromPolygons(all_verts, all_polys)

    for obj in mesh_objs:
        if obj.type != 'MESH':
            continue
        me = obj.data
        mname = me.materials[0].name if me.materials else ""
        mw = obj.matrix_world
        nm = mw.to_3x3().inverted_safe().transposed()

        # Precompute local neighbor average for cloth-fold concavity/crease valley detection!
        n_verts = len(me.vertices)
        adj = [[] for _ in range(n_verts)]
        for e in me.edges:
            a, b = e.vertices[0], e.vertices[1]
            adj[a].append(b)
            adj[b].append(a)

        if "Color" in me.color_attributes:
            me.color_attributes.remove(me.color_attributes["Color"])
        col_attr = me.color_attributes.new(name="Color", type='BYTE_COLOR', domain='CORNER')
        me.color_attributes.active_color_index = 0
        me.color_attributes.render_color_index = 0

        is_emissive = mname in ("ChronoScreen", "LedGreen", "LedAmber", "TorchTip", "HelmetVisor")
        vert_cols = []
        for vi, v in enumerate(me.vertices):
            if is_emissive:
                vert_cols.append((1.0, 1.0, 1.0, 1.0))
                continue
            wp = mw @ v.co
            wn = (nm @ v.normal).normalized()
            up = Vector((0, 0, 1)) if abs(wn.z) < 0.9 else Vector((1, 0, 0))
            tx = wn.cross(up).normalized()
            ty = wn.cross(tx).normalized()
            orig = wp + wn * 0.004
            occ = 0.0
            for d in _HEMI_DIRS:
                rd = (tx * d.x + ty * d.y + wn * d.z).normalized()
                hit = bvh.ray_cast(orig, rd, max_dist)
                if hit[0] is not None:
                    dist = hit[3]
                    occ += (1.0 - min(1.0, dist / max_dist)) ** 1.2
            ao = 1.0 - (occ / len(_HEMI_DIRS)) * 0.80
            ao = max(0.28, min(1.0, ao))

            # Concavity / cloth-crease valley darkening (combines explicit sculpted crease + geometric concavity!)
            cavity = 0.0
            nbs = adj[vi]
            if nbs:
                avg = Vector((0.0, 0.0, 0.0))
                for nb in nbs:
                    avg += me.vertices[nb].co
                avg /= len(nbs)
                lap = (avg - v.co).dot(v.normal)
                if lap > 0.0:
                    cavity = min(0.45, lap * 155.0)

            explicit_v, explicit_r = 0.0, 0.0
            cdata = CREASE_DATA.get(obj.name)
            if cdata is not None and vi < len(cdata):
                explicit_v, explicit_r = cdata[vi]

            # Deep, natural heavy-canvas crease-valley shadow + crisp crest contrast
            fold_dark = max(cavity * 0.85, min(0.50, explicit_v * 0.52))
            ridge_lift = explicit_r * 0.05

            # Subtle warm-earth dirt/salt patina in creases & lower legs/boots (z is height in Blender!)
            grime_noise = (
                math.sin(wp.x * 11.3 + wp.y * 9.7 + wp.z * 7.1) * 0.5
                + math.cos(wp.x * 23.1 - wp.z * 19.3 + wp.y * 17.5) * 0.5
            )
            dirt = max(0.0, -grime_noise) * 0.07
            lower_mud = max(0.0, 1.0 - max(0.0, (wp.z - 0.14) / 0.40)) * 0.26

            shade = max(0.18, min(1.0, ao * (1.0 - fold_dark) * (1.0 - dirt - lower_mud) + ridge_lift))
            # Warm dusty shadow shift inside deep cloth creases (matches reference canvas look!)
            warm = fold_dark * 0.09 + (1.0 - ao) * 0.05
            r = max(0.16, min(1.0, shade + warm * 0.06))
            g = max(0.16, min(1.0, shade + warm * 0.02))
            b = max(0.15, min(1.0, shade - warm * 0.07))
            vert_cols.append((r, g, b, 1.0))

        for poly in me.polygons:
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index
                col_attr.data[li].color = vert_cols[vi]


# ---------------------------------------------------------------------------
# Helpers: scene reset, materials, bmesh lofting, noise folds, skinning
# ---------------------------------------------------------------------------

def clear_scene():
    CREASE_DATA.clear()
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
            bsdf.inputs["Coat Roughness"].default_value = 0.05
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_materials():
    return {
        "SuitFabric": make_mat("SuitFabric", (0.76, 0.74, 0.69), roughness=0.92, metallic=0.01),
        "SuitPanelDark": make_mat("SuitPanelDark", (0.34, 0.35, 0.34), roughness=0.88, metallic=0.04),
        "SuitWetCalf": make_mat("SuitWetCalf", (0.38, 0.39, 0.38), roughness=0.42, metallic=0.04),
        "PackShell": make_mat("PackShell", (0.68, 0.67, 0.63), roughness=0.68, metallic=0.14),
        "GloveFabric": make_mat("GloveFabric", (0.16, 0.17, 0.19), roughness=0.78, metallic=0.05),
        "GloveSiliconeGrip": make_mat("GloveSiliconeGrip", (0.09, 0.10, 0.11), roughness=0.60, metallic=0.06),
        "GloveTrim": make_mat("GloveTrim", (0.18, 0.20, 0.22), roughness=0.62, metallic=0.18),
        "AnodizedMetal": make_mat("AnodizedMetal", (0.42, 0.45, 0.48), roughness=0.34, metallic=0.86),
        "TitaniumDark": make_mat("TitaniumDark", (0.13, 0.14, 0.16), roughness=0.46, metallic=0.72),
        "StrapWebbing": make_mat("StrapWebbing", (0.14, 0.15, 0.17), roughness=0.94, metallic=0.02),
        "HelmetShell": make_mat("HelmetShell", (0.74, 0.73, 0.70), roughness=0.42, metallic=0.10, clearcoat=0.18),
        "HelmetVisor": make_mat("HelmetVisor", (0.04, 0.06, 0.09), roughness=0.03, metallic=0.76, clearcoat=1.0),
        "AccentOrange": make_mat("AccentOrange", (0.52, 0.24, 0.14), roughness=0.78, metallic=0.05),
        "ChronoScreen": make_mat("ChronoScreen", (0.06, 0.14, 0.18), roughness=0.12, metallic=0.1, emission=(0.35, 0.88, 1.0), emission_strength=1.8),
        "LedGreen": make_mat("LedGreen", (0.18, 0.88, 0.58), roughness=0.2, emission=(0.2, 0.95, 0.6), emission_strength=2.4),
        "LedAmber": make_mat("LedAmber", (0.98, 0.68, 0.20), roughness=0.2, emission=(1.0, 0.68, 0.22), emission_strength=2.2),
        "TorchCopper": make_mat("TorchCopper", (0.70, 0.38, 0.18), roughness=0.28, metallic=0.92),
        "TorchTip": make_mat("TorchTip", (0.85, 0.92, 1.0), roughness=0.15, metallic=0.3, emission=(0.72, 0.88, 1.0), emission_strength=3.0),
        "BootRubber": make_mat("BootRubber", (0.09, 0.10, 0.11), roughness=0.48, metallic=0.08),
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
                  col=None, flat_dir=None, oval_scale=None, cloth_folds=0.0, side_sign=1.0,
                  crease_zones=None, n_rings=None, sculpted_folds=None, seam_angles=None, up_sign=-1.0):
    """
    Build an organic swept anatomical tube with optional dense spline resampling,
    explicit gravity-draped asymmetric cloth folds, stitched seam welts, and per-vertex crease tracking.
    """
    if n_rings is not None and n_rings > len(points):
        points, radii = resample_polyline(points, radii, n_rings)

    rings = []
    ring_creases = []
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
        c_ring = []
        for s in range(n_seg):
            ang = (s / n_seg) * math.pi * 2.0
            ca = math.cos(ang)
            sa = math.sin(ang)
            rx = r * (oval_scale[0] if oval_scale else 1.0)
            ry = r * (oval_scale[1] if oval_scale else flatten_y)

            disp = 0.0
            z_droop = 0.0
            v_dark = 0.0
            r_lift = 0.0

            # Explicit high-resolution gravity-draped heavy-canvas folds!
            if sculpted_folds:
                fd, fd_droop, fv, fr = eval_sculpted_folds(u_frac, ang, sculpted_folds, up_sign=up_sign)
                disp += fd
                z_droop += fd_droop
                v_dark = max(v_dark, fv)
                r_lift = max(r_lift, fr)

            # Secondary organic cloth waves & diagonal fabric tension ripples
            if wrinkle_amp > 0:
                n1 = pseudo_noise(ca * 0.45 * side_sign, sa * 0.45, u_frac * 2.4)
                wave = math.sin(u_frac * wrinkle_freq * math.pi + ca * 1.4 * side_sign + n1 * 3.2)
                sharp_fold = (1.0 - abs(wave)) * 1.25 - 0.55
                disp += sharp_fold * wrinkle_amp * (0.45 + 0.55 * abs(pseudo_noise(ca * side_sign, sa, u_frac * 1.6)))
                if sharp_fold < -0.20:
                    v_dark = max(v_dark, (-sharp_fold - 0.20) * 0.75)

            if cloth_folds > 0:
                # Subtle vertical trouser/sleeve drapery flutes + diagonal pull
                flute = math.sin(ang * 4.0 * side_sign + u_frac * 5.0 + pseudo_noise(ca, sa, u_frac) * 1.2)
                diag = math.sin(u_frac * 11.0 * math.pi + (ang * side_sign) * 1.5)
                disp += (flute * 0.42 - abs(diag) * 0.58 + 0.28) * cloth_folds
                if abs(diag) > 0.65:
                    v_dark = max(v_dark, (abs(diag) - 0.65) * 0.85)

            if crease_zones:
                for uc, hw, target_ang, fcount, depth, focus_pow in crease_zones:
                    d = abs(u_frac - uc)
                    if d < hw:
                        env = math.cos((d / hw) * math.pi * 0.5) ** 1.3
                        adiff = math.cos(ang - target_ang)
                        ang_mask = max(0.0, (adiff * 0.5 + 0.5)) ** focus_pow
                        phase = ((u_frac - uc) / hw) * fcount * math.pi + math.sin(ang * 2.0) * 0.55
                        crease = (1.0 - abs(math.sin(phase))) * 1.4 - 0.85
                        disp += crease * depth * env * ang_mask
                        if crease < -0.15:
                            v_dark = max(v_dark, min(1.0, (-crease) * env * ang_mask))

            if pleat_zones:
                for uc, hw, pcount, depth in pleat_zones:
                    d = abs(u_frac - uc)
                    if d < hw:
                        env = math.cos((d / hw) * math.pi * 0.5) ** 1.2
                        rib = math.sin(((u_frac - uc) / hw) * pcount * math.pi)
                        disp += rib * depth * env

            # Tailored outer/inner stitched fabric seam welt (subtle double-stitch groove + raised piping!)
            if seam_angles:
                for sa_ang in seam_angles:
                    da = abs(math.atan2(math.sin(ang - sa_ang), math.cos(ang - sa_ang)))
                    if da < 0.14:
                        groove = math.exp(-((da / 0.045) ** 2))
                        welt = math.exp(-(((da - 0.07) / 0.035) ** 2))
                        disp += (-0.0032 * groove + 0.0020 * welt)
                        v_dark = max(v_dark, groove * 0.55)

            local_pt = p + binorm * (ca * (rx + disp)) + norm * (sa * (ry + disp)) + Vector((0, 0, z_droop))
            ring.append(local_pt)
            c_ring.append((v_dark, r_lift))
        rings.append(ring)
        ring_creases.append(c_ring)

    bm = loft_rings_bmesh(rings, cap_start, cap_end)
    obj = create_mesh_obj(name, bm, mat, col=col, uv_scale=uv_scale)
    if sculpted_folds or crease_zones or seam_angles or cloth_folds > 0:
        flat_c = [c for cr in ring_creases for c in cr]
        # Pad cap center vertices if capped
        while len(flat_c) < len(obj.data.vertices):
            flat_c.append((0.0, 0.0))
        CREASE_DATA[obj.name] = flat_c
    return obj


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
        is_torch = obj.name.startswith("FP_Torch_") or obj.name.startswith("Body_Torch_")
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
        prefix = "Body_Torch_Merged" if is_torch else "Merged"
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

    # 1. Sleek Machined Aerospace Gimbal Wrist Disconnect Collar (NO clunky gear teeth!)
    wrist_ring = add_cyl(f"{prefix}_WristCollar", 0.0455, 0.020, (0, -0.010, 0), mats["AnodizedMetal"], segs=36, rot=(math.pi / 2, 0, 0), bevel=0.0022, col=col)
    rigid.append(wrist_ring)
    wrist_groove = add_cyl(f"{prefix}_WristGroove", 0.0462, 0.006, (0, -0.010, 0), mats["TitaniumDark"], segs=36, rot=(math.pi / 2, 0, 0), col=col)
    rigid.append(wrist_groove)
    wrist_gasket = add_cyl(f"{prefix}_WristGasket", 0.0468, 0.0055, (0, 0.001, 0), mats["GloveTrim"], segs=36, rot=(math.pi / 2, 0, 0), col=col)
    rigid.append(wrist_gasket)
    wrist_lip = add_cyl(f"{prefix}_WristLip", 0.0440, 0.010, (0, 0.007, 0), mats["TitaniumDark"], segs=36, rot=(math.pi / 2, 0, 0), bevel=0.0014, col=col)
    rigid.append(wrist_lip)

    # Subtle recessed precision detent lugs (low-profile aerospace hardware, NOT cartoon spikes!)
    lug_count = 12 if detail_level >= 2 else 8
    for i in range(lug_count):
        ang = (i / lug_count) * math.pi * 2.0
        kx = math.cos(ang) * 0.0462
        kz = math.sin(ang) * 0.0462
        lug = add_box(f"{prefix}_Lug_{i}", (0.0022, 0.011, 0.0018), (kx, -0.010, kz), mats["AnodizedMetal"], bevel=0.0005, rot=(0, -ang, 0), col=col)
        rigid.append(lug)

    # Sleek low-profile recessed orange safety lock slider on outer side of collar
    latch_base = add_box(f"{prefix}_WristLatchBase", (0.013, 0.015, 0.0045), (-ts * 0.022, -0.010, 0.0445), mats["TitaniumDark"], bevel=0.0010, col=col)
    latch = add_box(f"{prefix}_WristLatch", (0.009, 0.010, 0.0032), (-ts * 0.022, -0.010, 0.0468), mats["AccentOrange"], bevel=0.0008, col=col)
    rigid.extend([latch_base, latch])

    # 2. Tailored Anatomically Arched Sculpted Palm & Dorsum (sleek pressurized profile, NOT puffy mittens!)
    palm_stations = [
        # (y, half_w, half_h, x_shift, z_arch)
        (0.004, 0.037, 0.022, 0.0, 0.000),
        (0.022, 0.041, 0.020, ts * 0.002, 0.002),
        (0.046, 0.045, 0.0185, ts * 0.003, 0.004),
        (0.072, 0.046, 0.0170, ts * 0.002, 0.0045),
        (0.092, 0.043, 0.0148, ts * 0.001, 0.0035),
        (0.104, 0.039, 0.0122, 0.0, 0.002),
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
            pz = sa * hh + za
            if sa > 0:
                pz += (1.0 - abs(ca)) * 0.0032
                if u < 0.40:
                    pz += math.sin(py * 270.0) * 0.0018 * (1.0 - u / 0.40)
                if 0.62 < u < 0.90:
                    knuckle_env = math.sin(((u - 0.62) / 0.28) * math.pi)
                    pz += knuckle_env * (1.0 - abs(ca) * 0.50) * 0.0038
            else:
                thenar = math.exp(-(((ca - ts * 0.55) / 0.42) ** 2 + ((u - 0.38) / 0.28) ** 2)) * 0.0068
                hypo = math.exp(-(((ca + ts * 0.58) / 0.38) ** 2 + ((u - 0.35) / 0.28) ** 2)) * 0.0044
                pz -= (thenar + hypo)
                pz += math.exp(-((ca / 0.42) ** 2 + ((u - 0.55) / 0.3) ** 2)) * 0.0024
            px += pseudo_noise(px * 44, py * 44, pz * 44) * 0.0005
            pz += pseudo_noise(pz * 42, py * 44, px * 40) * 0.0005
            ring.append(Vector((px, py, pz)))
        palm_rings.append(ring)

    bm_palm = loft_rings_bmesh(palm_rings, True, True)
    palm_obj = create_mesh_obj(f"{prefix}_Palm", bm_palm, mats["GloveFabric"], col=col, uv_scale=8.0)
    if detail_level >= 2:
        add_subsurf(palm_obj, 1)
    soft.append((palm_obj, "Hand"))

    # Curved contoured dorsal metacarpal knuckle guard & cinch strap conforming cleanly proud of the palm arch (ZERO clipping!)
    def make_dorsal_arch_strip(strip_name, y0, y1, half_w, z_lift, thick, mat):
        n_arc = 12
        bm_a = bmesh.new()
        top_r0, top_r1, bot_r0, bot_r1 = [], [], [], []
        for i in range(n_arc + 1):
            frac = (i / n_arc) * 2.0 - 1.0  # -1..+1 across hand width
            ang = frac * 0.95
            ca = math.sin(ang)
            sa = math.cos(ang)
            x = ca * half_w + ts * 0.002
            z_base = sa * z_lift + (1.0 - abs(ca)) * 0.004 + 0.0045
            top_r0.append(bm_a.verts.new(Vector((x, y0, z_base + thick))))
            top_r1.append(bm_a.verts.new(Vector((x, y1, z_base + thick))))
            bot_r0.append(bm_a.verts.new(Vector((x, y0, z_base))))
            bot_r1.append(bm_a.verts.new(Vector((x, y1, z_base))))
        for i in range(n_arc):
            bm_a.faces.new((top_r0[i], top_r0[i + 1], top_r1[i + 1], top_r1[i]))
            bm_a.faces.new((bot_r1[i], bot_r1[i + 1], bot_r0[i + 1], bot_r0[i]))
            bm_a.faces.new((bot_r0[i], bot_r0[i + 1], top_r0[i + 1], top_r0[i]))
            bm_a.faces.new((top_r1[i], top_r1[i + 1], bot_r1[i + 1], bot_r1[i]))
        bm_a.faces.new((bot_r0[0], top_r0[0], top_r1[0], bot_r1[0]))
        bm_a.faces.new((top_r0[-1], bot_r0[-1], bot_r1[-1], top_r1[-1]))
        bmesh.ops.bevel(bm_a, geom=list(bm_a.edges), offset=0.0012, segments=2, affect='EDGES', clamp_overlap=True)
        return create_mesh_obj(strip_name, bm_a, mat, col=col, uv_scale=8.0)

    dorsal_guard = make_dorsal_arch_strip(f"{prefix}_DorsalKnuckleGuard", 0.068, 0.088, 0.041, 0.0175, 0.0042, mats["GloveTrim"])
    soft.append((dorsal_guard, "Hand"))
    dorsal_strap = make_dorsal_arch_strip(f"{prefix}_DorsalCinchStrap", 0.028, 0.042, 0.042, 0.0195, 0.0034, mats["StrapWebbing"])
    soft.append((dorsal_strap, "Hand"))
    dorsal_buckle = add_box(
        f"{prefix}_DorsalBuckle",
        (0.014, 0.016, 0.0042),
        (-ts * 0.016, 0.035, 0.0280),
        mats["AnodizedMetal"],
        bevel=0.0010,
        col=col,
    )
    soft.append((dorsal_buckle, "Hand"))

    # Textured dark charcoal silicone rubber palm grip pad + transverse traction ribs
    palm_pad = add_box(
        f"{prefix}_SiliconePalmPad",
        (0.064, 0.054, 0.006),
        (ts * 0.002, 0.064, -0.0185),
        mats["GloveSiliconeGrip"],
        bevel=0.0025,
        rot=(-0.05, 0, 0),
        col=col,
        uv_scale=16.0,
    )
    soft.append((palm_pad, "Hand"))
    for i in range(4):
        grip_rib = add_box(
            f"{prefix}_PalmGripRib_{i}",
            (0.056, 0.0046, 0.003),
            (ts * 0.001, 0.044 + i * 0.013, -0.022),
            mats["GloveTrim"],
            bevel=0.0010,
            col=col,
        )
        soft.append((grip_rib, "Hand"))

    # Side thermal seam piping strips along outer palm borders
    for sx in (-1, 1):
        pipe_pts = [
            Vector((sx * 0.038, 0.010, 0.002)),
            Vector((sx * 0.044, 0.048, 0.003)),
            Vector((sx * 0.043, 0.090, 0.002)),
        ]
        pipe = make_tube_obj(f"{prefix}_PalmSeam_{'L' if sx > 0 else 'R'}", pipe_pts, [0.0020, 0.0022, 0.0018], 8, mats["GloveTrim"], col=col)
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

        soft_g, rigid_g, bspecs = build_eva_glove_local(f"{side}Glove", ts, mats, col, detail_level=2)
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

        # Mount EVA Wrist Telemetry Chrono directly on real LeftForeArm (identical in 1P & 3P!)
        if side == "Left":
            watch_loc = Vector((0.0, -0.055, 0.048))
            w_rot = (0.0, 0.0, 0.0)
            w_parts = []
            for oy in (-0.070, -0.040):
                st = add_cyl(f"Body_ChronoStrap_{oy:.2f}", 0.052, 0.011, (0.0, oy, 0.0), mats["StrapWebbing"], segs=24, rot=(math.pi / 2, 0, 0), col=col)
                w_parts.append(st)
            wh = add_box("Body_ChronoHousing", (0.052, 0.044, 0.014), watch_loc, mats["TitaniumDark"], bevel=0.0035, rot=w_rot, col=col)
            wb = add_box("Body_ChronoBezel", (0.044, 0.036, 0.007), watch_loc + Vector((0, 0, 0.006)), mats["AnodizedMetal"], bevel=0.002, rot=w_rot, col=col)
            bm_s = bmesh.new()
            bmesh.ops.create_grid(bm_s, x_segments=1, y_segments=1, size=0.017)
            bmesh.ops.scale(bm_s, vec=Vector((1.05, 0.85, 1.0)), verts=bm_s.verts)
            scr_mesh = bpy.data.meshes.new("Body_ChronoScreen")
            bm_s.to_mesh(scr_mesh)
            bm_s.free()
            uvl = scr_mesh.uv_layers.new(name="UVMap")
            for poly in scr_mesh.polygons:
                for li in poly.loop_indices:
                    v = scr_mesh.vertices[scr_mesh.loops[li].vertex_index].co
                    uvl.data[li].uv = (v.x / 0.036 + 0.5, 1.0 - (v.y / 0.029 + 0.5))
            scr = bpy.data.objects.new("Body_ChronoScreen", scr_mesh)
            scr.data.materials.append(mats["ChronoScreen"])
            scr.location = watch_loc + Vector((0, 0, 0.011))
            col.objects.link(scr)
            apply_obj_transform(scr)
            w_parts.extend([wh, wb, scr])
            transform_objs(w_parts, xform)
            for wp in w_parts:
                glove_objs.append((wp, "LeftForeArm"))

        # Mount Ergonomic Arc Welder Plasma Torch directly on real RightHand (toggled visible during welding in BOTH 1P & 3P!)
        if side == "Right":
            torch_parts = []
            grip = add_cyl("Body_Torch_Grip", 0.016, 0.120, (0.0, 0.064, -0.022), mats["GloveTrim"], segs=14, rot=(0.28, 0, 0), bevel=0.003, col=col)
            body = add_cyl("Body_Torch_Body", 0.018, 0.160, (0.0, 0.142, 0.008), mats["TitaniumDark"], segs=16, rot=(math.pi / 2 - 0.12, 0, 0), bevel=0.003, col=col)
            torch_parts.extend([grip, body])
            for fi in range(3):
                fin = add_cyl(f"Body_Torch_Fin_{fi}", 0.024, 0.009, (0.0, 0.180 + fi * 0.016, 0.014), mats["TorchCopper"], segs=16, rot=(math.pi / 2 - 0.12, 0, 0), col=col)
                torch_parts.append(fin)
            nozzle = add_cyl("Body_Torch_Nozzle", 0.0085, 0.068, (0.0, 0.244, 0.022), mats["AnodizedMetal"], segs=12, rot=(math.pi / 2 - 0.12, 0, 0), col=col)
            tip = add_sphere("Body_Torch_Tip", 0.0068, (0.0, 0.280, 0.026), mats["TorchTip"], segs=10, rings=8, col=col)
            torch_parts.extend([nozzle, tip])
            transform_objs(torch_parts, xform)
            for tp in torch_parts:
                glove_objs.append((tp, "RightHand"))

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

    # --- 1. High-Resolution Sculpted Heavy-Canvas Spacesuit Torso (48x48 rings — ZERO subsurf fold-melting!) ---
    torso_ctrl = [
        # (z, rx, ry_front, ry_back, y_off)
        (0.82, 0.150, 0.106, 0.130,  0.010),  # lower pelvis / baggy trouser seat
        (0.87, 0.174, 0.116, 0.152,  0.012),  # glutes fullness
        (0.93, 0.180, 0.122, 0.148,  0.008),  # hip / iliac crest
        (0.99, 0.172, 0.120, 0.132,  0.004),  # lower waist
        (1.04, 0.158, 0.114, 0.118,  0.002),  # tightly cinched harness waist!
        (1.09, 0.174, 0.128, 0.130,  0.000),  # bloused tunic fabric overhanging waist belt!
        (1.15, 0.182, 0.132, 0.132, -0.002),  # lower ribcage / obliques
        (1.21, 0.190, 0.136, 0.134, -0.004),  # mid ribs
        (1.27, 0.202, 0.142, 0.140, -0.005),  # lats / chest base
        (1.33, 0.214, 0.146, 0.142, -0.005),  # chest / scapula
        (1.39, 0.220, 0.140, 0.136, -0.003),  # broad athletic shoulder line
        (1.44, 0.194, 0.124, 0.122,  0.000),  # natural sloped trapezius
        (1.48, 0.146, 0.108, 0.110,  0.000),  # upper trap collar taper
        (1.515, 0.118, 0.102, 0.104, 0.000),  # sleek neck ring base
    ]
    # Natural tailored heavy-canvas torso folds (taut upper chest/shoulders; localized creases at waist, lower back & hips!)
    torso_folds = [
        # Gathered tunic folds right above cinched waist belt (stronger at obliques & lower back!)
        (0.35, 0.022, 0.0095,  0.028,  0.4,  math.pi * 0.5, 1.0),
        (0.42, 0.024, 0.0082, -0.036,  1.4,  math.pi * 0.5, 1.4),
        (0.38, 0.022, 0.0075, -0.032, -0.6,  math.pi * 1.5, 1.8),  # subtle diagonal front waist crease
        # Diagonal tension creases radiating from armpits & backpack harness straps (NOT horizontal rings!)
        (0.60, 0.026, 0.0072,  0.068,  0.2,  0.0,           2.0),  # left ribcage diagonal pull
        (0.63, 0.026, 0.0072, -0.068,  2.9,  math.pi,       2.0),  # right ribcage diagonal pull
        (0.74, 0.024, 0.0058,  0.042,  1.6,  math.pi * 1.5, 2.2),  # subtle upper chest harness crease
        # Natural sagging trouser seat & diagonal pelvic pull creases below belt!
        (0.24, 0.024, 0.0085,  0.040,  0.8,  math.pi * 0.5, 1.4),  # lower back / upper glute crease
        (0.13, 0.026, 0.0105, -0.048,  1.9,  math.pi * 0.5, 1.8),  # natural under-glute seat drape fold
        (0.18, 0.024, 0.0080,  0.052, -0.5,  math.pi * 1.5, 2.0),  # diagonal front groin/hip crease
    ]

    # Resample torso stations densely to 48 rings!
    n_tz = 48
    n_t = 48
    torso_rings = []
    torso_creases = []
    for iz in range(n_tz):
        u = iz / (n_tz - 1)
        z = 0.82 + (1.515 - 0.82) * u
        # Piecewise smooth interpolation along torso_ctrl
        idx = 0
        while idx < len(torso_ctrl) - 2 and torso_ctrl[idx + 1][0] < z:
            idx += 1
        c0 = torso_ctrl[idx]
        c1 = torso_ctrl[idx + 1]
        lt = max(0.0, min(1.0, (z - c0[0]) / max(1e-5, c1[0] - c0[0])))
        lt_s = lt * lt * (3.0 - 2.0 * lt)
        rx = c0[1] + (c1[1] - c0[1]) * lt_s
        ryf = c0[2] + (c1[2] - c0[2]) * lt_s
        ryb = c0[3] + (c1[3] - c0[3]) * lt_s
        yoff = c0[4] + (c1[4] - c0[4]) * lt_s

        ring = []
        c_ring = []
        for s in range(n_t):
            ang = (s / n_t) * math.pi * 2.0
            ca = math.cos(ang)
            sa = math.sin(ang)
            ry = ryf if sa < 0 else ryb

            pec = 0.0
            if sa < -0.25 and 0.62 < u < 0.86:
                pec = math.exp(-(((abs(ca) - 0.44) / 0.32) ** 2 + ((u - 0.74) / 0.13) ** 2)) * 0.012
            back_cleft = 0.0
            if sa > 0.35:
                spine_groove = math.exp(-((ca / 0.18) ** 2)) * (0.014 if u < 0.24 else 0.0075)
                back_cleft = -spine_groove

            fd, fd_droop, fv, fr = eval_sculpted_folds(u, ang, torso_folds, up_sign=1.0)
            # Subtle secondary heavy-canvas crinkle
            crinkle = ((1.0 - abs(math.sin(u * 26.0 + ca * 3.1 + pseudo_noise(ca, sa, u * 2.0) * 2.4))) - 0.5) * 0.0038
            if crinkle < -0.0012:
                fv = max(fv, 0.28)
            # Crisp stitched suit panel seam grooves (side seams + horizontal chest/back yoke)
            seam = 0.0
            if abs(abs(ca) - 0.98) < 0.045 or any(abs(u - su) < 0.010 for su in (0.315, 0.60, 0.84)):
                seam = -0.0036
                fv = max(fv, 0.52)

            x = ca * (rx + fd + crinkle + seam)
            y = sa * (ry + pec + back_cleft + fd + crinkle + seam) + yoff
            ring.append(Vector((x, y, z + fd_droop)))
            c_ring.append((fv, fr))
        torso_rings.append(ring)
        torso_creases.append(c_ring)

    bm_torso = loft_rings_bmesh(torso_rings, True, True)
    torso_obj = create_mesh_obj("Suit_Torso", bm_torso, mats["SuitFabric"], col=col, uv_scale=2.8)
    flat_tc = [c for cr in torso_creases for c in cr]
    while len(flat_tc) < len(torso_obj.data.vertices):
        flat_tc.append((0.0, 0.0))
    CREASE_DATA[torso_obj.name] = flat_tc
    assign_skin_weights(torso_obj, arm_obj, body_segments, falloff=0.072)

    # Dark pleated fabric neck gaiter / thermal seal between trapezius and sleek helmet ring
    gaiter = make_tube_obj(
        "Suit_NeckGaiter",
        [(0, 0.0, 1.495), (0, -0.002, 1.522), (0, -0.004, 1.548)],
        [0.118, 0.112, 0.110], 28, mats["StrapWebbing"],
        pleat_zones=[(0.5, 0.45, 3.0, 0.004)], col=col, cap_start=False, cap_end=False
    )
    assign_skin_weights(gaiter, arm_obj, body_segments, rigid_bone="Neck1")

    # Tactical layered waist harness belt + utility hip pouches + machined cobra buckle
    belt = make_tube_obj(
        "Suit_WaistBelt",
        [(0, 0.002, 1.022), (0, 0.002, 1.076)],
        [0.164, 0.161], 32, mats["StrapWebbing"], oval_scale=(1.0, 0.76), col=col, cap_start=False, cap_end=False
    )
    assign_skin_weights(belt, arm_obj, body_segments, rigid_bone="Hips")
    buckle = add_box("Suit_BeltBuckle", (0.068, 0.026, 0.044), (0, -0.128, 1.049), mats["AnodizedMetal"], bevel=0.004, col=col)
    assign_skin_weights(buckle, arm_obj, body_segments, rigid_bone="Hips")
    for sx in (-1.0, 1.0):
        # Compact curved dark hip utility pouch hugging belt cleanly
        hpouch = add_box(f"Suit_HipPouch_{'L' if sx > 0 else 'R'}", (0.042, 0.078, 0.092), (sx * 0.168, 0.020, 1.025), mats["SuitPanelDark"], bevel=0.010, rot=(0, 0, sx * 0.12), col=col)
        assign_skin_weights(hpouch, arm_obj, body_segments, rigid_bone="Hips")

    # Contoured over-shoulder tactical retention harness webbing + rear cross-straps hugging torso tightly!
    for sx in (-1.0, 1.0):
        strap_pts = [
            (sx * 0.105, -0.124, 1.06),
            (sx * 0.114, -0.140, 1.24),
            (sx * 0.114, -0.122, 1.38),
            (sx * 0.112, -0.040, 1.472),
            (sx * 0.112,  0.075, 1.460),
            (sx * 0.114,  0.145, 1.38),
            (sx * 0.114,  0.136, 1.20),
            (sx * 0.108,  0.122, 1.06),
        ]
        strap = make_tube_obj(f"Suit_Harness_{'L' if sx > 0 else 'R'}", strap_pts, [0.014] * len(strap_pts), 10, mats["StrapWebbing"], oval_scale=(1.7, 0.42), col=col)
        assign_skin_weights(strap, arm_obj, body_segments, rigid_bone="Chest")
        # Chest harness metallic D-ring + quick-adjust buckle
        dring = add_box(f"Suit_HarnessClip_{'L' if sx > 0 else 'R'}", (0.028, 0.012, 0.022), (sx * 0.114, -0.142, 1.34), mats["AnodizedMetal"], bevel=0.002, col=col)
        assign_skin_weights(dring, arm_obj, body_segments, rigid_bone="Chest")

    # --- 2. High-Resolution Sculpted Heavy-Canvas Sleeves (44x36 rings, crisp asymmetric elbow/bicep folds!) ---
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        arm_h, elb_h, wri_h, _ = arm_anchors[side]
        pts = [
            Vector((sx * 0.155, 0.006, 1.400)),
            arm_h + Vector((sx * 0.004, 0.0, 0.006)),
            arm_h.lerp(elb_h, 0.28),
            arm_h.lerp(elb_h, 0.58),
            arm_h.lerp(elb_h, 0.86),
            elb_h,
            elb_h.lerp(wri_h, 0.28),
            elb_h.lerp(wri_h, 0.58),
            elb_h.lerp(wri_h, 0.82),
            wri_h + Vector((-sx * 0.003, 0.006, 0.018)),
        ]
        # Slim tailored heavy-canvas sleeves: taut upper arm + localized crisp folds at armpit, inner elbow & cuff!
        rads = [0.072, 0.073, 0.068, 0.064, 0.060, 0.059, 0.057, 0.052, 0.048, 0.044]
        # Localized asymmetric diagonal folds (ang_pow >= 1.5 so folds NEVER form Michelin-Man rings!)
        arm_folds = [
            # Armpit / under-deltoid diagonal tension crease
            (0.18, 0.024, 0.0085,  0.065 * sx,  0.4,  math.pi * 0.5, 1.8),
            (0.32, 0.026, 0.0068, -0.070 * sx,  1.8,  math.pi * 1.2, 2.0),
            # Crisp localized inner-elbow compression creases (fading cleanly on outer elbow!)
            (0.49, 0.020, 0.0105, -0.055 * sx,  0.7,  math.pi * 1.5, 1.8),
            (0.56, 0.019, 0.0115,  0.058 * sx,  1.9,  math.pi * 1.5, 1.6),
            (0.63, 0.021, 0.0092, -0.048 * sx, -0.4,  math.pi * 1.3, 1.8),
            # Subtle diagonal forearm drape crease above dark cuff
            (0.76, 0.022, 0.0072,  0.045 * sx,  1.1,  math.pi * 0.4, 1.6),
        ]
        arm_obj_m = make_tube_obj(
            f"Suit_Arm_{side}", pts, rads, 36, mats["SuitFabric"],
            n_rings=44,
            sculpted_folds=arm_folds,
            seam_angles=[0.0, math.pi],
            up_sign=-1.0,
            wrinkle_amp=0.0014, wrinkle_freq=14.0,
            cloth_folds=0.0022, side_sign=sx,
            uv_scale=3.2, col=col
        )
        assign_skin_weights(arm_obj_m, arm_obj, body_segments, falloff=0.052)

        forearm_guard = make_tube_obj(
            f"Suit_ForearmGuard_{side}",
            [elb_h.lerp(wri_h, 0.62), elb_h.lerp(wri_h, 0.80), elb_h.lerp(wri_h, 0.96)],
            [0.058, 0.054, 0.050], 24, mats["SuitPanelDark"],
            n_rings=12, wrinkle_amp=0.0014, col=col, cap_start=False, cap_end=False
        )
        assign_skin_weights(forearm_guard, arm_obj, body_segments, rigid_bone=f"{side}ForeArm")

    # --- 3. Tailored Creased Heavy-Canvas Trousers & Rugged Dark EVA Boots (NO Michelin rings!) ---
    for side, sx in (("Left", 1.0), ("Right", -1.0)):
        th_pts = [
            (sx * 0.094,  0.006, 0.94),
            (sx * 0.104,  0.004, 0.86),
            (sx * 0.111, -0.001, 0.77),
            (sx * 0.115, -0.005, 0.67),
            (sx * 0.118, -0.009, 0.57),
            (sx * 0.120, -0.010, 0.50),  # knee joint (u ~ 0.77)
            (sx * 0.121, -0.002, 0.43),
            (sx * 0.122,  0.008, 0.37),
        ]
        # Slim realistic human trouser proportions — taut outer/front thighs, deep diagonal creases at groin & behind knees!
        th_rads = [0.102, 0.099, 0.093, 0.086, 0.080, 0.077, 0.076, 0.075]
        # Note: for vertical leg pointing -Z, norm = +Y (Back of leg -> ang = pi/2), -Y (Front -> ang = 3*pi/2)!
        thigh_folds = [
            # Steep diagonal inguinal/under-glute V-pull creases (sweeping diagonally across hip/back of thigh!)
            (0.12, 0.024, 0.0110,  0.085 * sx,  0.2,  math.pi * 0.5, 1.5),
            (0.24, 0.026, 0.0092, -0.090 * sx,  1.3,  math.pi * 0.4, 1.8),
            # Long subtle diagonal drape fold across front/inner thigh (breaks flatness WITHOUT ringing!)
            (0.38, 0.028, 0.0075,  0.095 * sx,  2.2,  math.pi * 1.4, 2.0),
            (0.52, 0.026, 0.0068, -0.082 * sx, -0.6,  math.pi * 0.7, 2.0),
            # HERO LOCALIZED POPLITEAL FOLDS BEHIND THE KNEE (crisp asymmetric chevrons fading around front knee!)
            (0.67, 0.020, 0.0118,  0.058 * sx,  0.6,  math.pi * 0.5, 1.7),
            (0.75, 0.019, 0.0132, -0.062 * sx,  1.8,  math.pi * 0.5, 1.6),
            (0.83, 0.020, 0.0115,  0.054 * sx, -0.8,  math.pi * 0.5, 1.8),
            # Subtle front knee tension line
            (0.77, 0.022, 0.0062,  0.048 * sx,  0.9,  math.pi * 1.5, 2.2),
        ]
        thigh_m = make_tube_obj(
            f"Suit_Thigh_{side}", th_pts, th_rads, 38, mats["SuitFabric"],
            n_rings=46,
            sculpted_folds=thigh_folds,
            seam_angles=[0.0, math.pi],
            up_sign=-1.0,
            wrinkle_amp=0.0016, wrinkle_freq=14.0,
            cloth_folds=0.0030, side_sign=sx,
            oval_scale=(0.95, 1.05),
            uv_scale=2.9, col=col
        )
        assign_skin_weights(thigh_m, arm_obj, body_segments, falloff=0.062)

        pocket = add_box(f"Suit_ThighPocket_{side}", (0.018, 0.082, 0.120), (sx * 0.190, -0.004, 0.70), mats["SuitFabric"], bevel=0.007, col=col)
        assign_skin_weights(pocket, arm_obj, body_segments, rigid_bone=f"{side}Leg")

        # Lower trouser leg & wet soaked shin with natural asymmetric bunching folds right above boots!
        calf_pts = [
            (sx * 0.121,  0.004, 0.40),
            (sx * 0.122,  0.012, 0.32),
            (sx * 0.122,  0.016, 0.24),
            (sx * 0.122,  0.018, 0.16),
            (sx * 0.122,  0.016, 0.095),
        ]
        calf_rads = [0.075, 0.074, 0.072, 0.071, 0.059]
        calf_folds = [
            # Diagonal calf tension crease
            (0.22, 0.030, 0.0085,  0.075 * sx,  0.7,  math.pi * 0.5, 1.6),
            # Asymmetric messy trouser stacking folds right above the boot cuff!
            (0.52, 0.028, 0.0102, -0.068 * sx,  2.0,  math.pi * 0.6, 1.3),
            (0.68, 0.026, 0.0115,  0.062 * sx, -0.5,  math.pi * 1.3, 1.2),
            (0.82, 0.026, 0.0108, -0.055 * sx,  1.2,  math.pi * 0.4, 1.1),
        ]
        calf_m = make_tube_obj(
            f"Suit_Calf_{side}", calf_pts, calf_rads, 34, mats["SuitWetCalf"],
            n_rings=34,
            sculpted_folds=calf_folds,
            seam_angles=[0.0, math.pi],
            up_sign=-1.0,
            wrinkle_amp=0.0018, wrinkle_freq=12.0,
            cloth_folds=0.0028, side_sign=sx,
            uv_scale=2.9, col=col
        )
        assign_skin_weights(calf_m, arm_obj, body_segments, falloff=0.052)

        # Subtle matte tailored knee abrasion patch seated cleanly proud of front knee fabric
        kpad = add_box(f"Suit_KneePad_{side}", (0.074, 0.022, 0.098), (sx * 0.120, -0.086, 0.502), mats["SuitPanelDark"], bevel=0.010, col=col)
        assign_skin_weights(kpad, arm_obj, body_segments, rigid_bone=f"{side}Shin")

        # Rugged Dark Heavy-Tread EVA Boots (matching the reference image's dark submerged boots!)
        boot_main = add_sphere(f"Suit_BootBody_{side}", 0.058, (sx * 0.123, -0.044, 0.064), mats["BootRubber"], segs=20, rings=14, scale=(1.02, 2.12, 0.88), col=col)
        assign_skin_weights(boot_main, arm_obj, body_segments, rigid_bone=f"{side}Foot")
        toe_cap = add_sphere(f"Suit_BootToeCap_{side}", 0.054, (sx * 0.123, -0.124, 0.052), mats["TitaniumDark"], segs=16, rings=12, scale=(1.02, 1.04, 0.72), col=col)
        assign_skin_weights(toe_cap, arm_obj, body_segments, rigid_bone=f"{side}Foot")
        sole = add_box(f"Suit_BootSole_{side}", (0.118, 0.272, 0.036), (sx * 0.123, -0.044, 0.018), mats["TitaniumDark"], bevel=0.007, col=col)
        assign_skin_weights(sole, arm_obj, body_segments, rigid_bone=f"{side}Foot")
        boot_shaft = make_tube_obj(
            f"Suit_BootShaft_{side}",
            [(sx * 0.122, 0.016, 0.085), (sx * 0.122, 0.017, 0.145), (sx * 0.122, 0.016, 0.195)],
            [0.060, 0.063, 0.066], 22, mats["BootRubber"],
            pleat_zones=[(0.5, 0.42, 4.0, 0.0032)], col=col, cap_start=False, cap_end=False
        )
        assign_skin_weights(boot_shaft, arm_obj, body_segments, rigid_bone=f"{side}Shin")
        calf_buckle = add_box(f"Suit_BootBuckle_{side}", (0.018, 0.034, 0.022), (sx * 0.184, 0.014, 0.165), mats["AnodizedMetal"], bevel=0.003, col=col)
        assign_skin_weights(calf_buckle, arm_obj, body_segments, rigid_bone=f"{side}Shin")

    # --- 4. Compact Contoured Interstellar PLSS Backpack, Ribbed Shoulder Hoses & Slim Chest DCM ---
    rigid_body_parts = []

    # Subtle dark fabric shoulder reinforcement seam stripes (replaces awkward rings/orange toy blocks!)
    for sx in (-1.0, 1.0):
        sh_seam = add_box(
            f"Suit_ShoulderTrim_{'L' if sx > 0 else 'R'}",
            (0.020, 0.095, 0.012),
            (sx * 0.174, 0.000, 1.448),
            mats["SuitPanelDark"],
            bevel=0.004,
            rot=(0.0, sx * 0.34, 0.0),
            col=col,
        )
        rigid_body_parts.append((sh_seam, "Chest"))

    # Sleek, low-profile contoured Front Chest Control Module (DCM) — integrated into harness, NOT a boxy VCR!
    dcm = add_box("Suit_ChestDCM", (0.172, 0.056, 0.138), (0, -0.156, 1.29), mats["TitaniumDark"], bevel=0.014, rot=(0.08, 0, 0), col=col)
    dcm_shell = add_box("Suit_ChestDCMShell", (0.182, 0.032, 0.148), (0, -0.144, 1.29), mats["PackShell"], bevel=0.012, rot=(0.08, 0, 0), col=col)
    dcm_screen = add_box("Suit_ChestDCMScreen", (0.072, 0.008, 0.042), (0.022, -0.186, 1.314), mats["ChronoScreen"], bevel=0.002, rot=(0.08, 0, 0), col=col)
    dial = add_cyl("Suit_DCMDial", 0.018, 0.014, (-0.046, -0.186, 1.308), mats["AnodizedMetal"], segs=16, rot=(math.pi / 2 + 0.08, 0, 0), bevel=0.003, col=col)
    rigid_body_parts.extend([(dcm, "Chest"), (dcm_shell, "Chest"), (dcm_screen, "Chest"), (dial, "Chest")])
    for li, lmat in enumerate(("LedGreen", "LedAmber")):
        led = add_box(f"Suit_DCMLED_{li}", (0.010, 0.008, 0.008), (0.018 + li * 0.022, -0.186, 1.272), mats[lmat], bevel=0.001, col=col)
        rigid_body_parts.append((led, "Chest"))
    patch = add_box("Suit_MissionPatch", (0.050, 0.005, 0.026), (0.118, -0.132, 1.368), mats["AccentOrange"], bevel=0.001, rot=(0.14, 0.0, -0.35), col=col)
    rigid_body_parts.append((patch, "Chest"))

    # REFERENCE-ACCURATE COMPACT CONTOURED EVA LIFE-SUPPORT BACKPACK (crisp off-white composite chambers + dark trim!)
    # Recessed dark backplate hugging the suit
    plss_frame = add_box("Suit_PLSSFrame", (0.285, 0.058, 0.355), (0, 0.162, 1.285), mats["TitaniumDark"], bevel=0.016, col=col)
    # Prominent contoured matte off-white upper & lower life-support modules (clear light/dark contrast like reference!)
    plss_upper = add_box("Suit_PLSSUpper", (0.268, 0.104, 0.166), (0, 0.198, 1.375), mats["PackShell"], bevel=0.024, col=col)
    plss_lower = add_box("Suit_PLSSLower", (0.254, 0.098, 0.152), (0, 0.196, 1.196), mats["PackShell"], bevel=0.024, col=col)
    # Subtle center mechanical divider & small recessed vent grille
    plss_mid = add_box("Suit_PLSSMidBridge", (0.272, 0.096, 0.024), (0, 0.196, 1.285), mats["TitaniumDark"], bevel=0.006, col=col)
    plss_center_box = add_box("Suit_PLSSCenterBox", (0.118, 0.036, 0.112), (0, 0.244, 1.375), mats["PackShell"], bevel=0.010, col=col)
    rad_panel = add_box("Suit_PLSSRadiator", (0.116, 0.020, 0.088), (0, 0.242, 1.196), mats["TitaniumDark"], bevel=0.005, col=col)
    rigid_body_parts.extend([
        (plss_frame, "Chest"), (plss_upper, "Chest"), (plss_lower, "Chest"),
        (plss_mid, "Chest"), (plss_center_box, "Chest"), (rad_panel, "Chest"),
    ])
    for lv in range(-2, 3):
        louver = add_box(f"Suit_PLSSLouver_{lv}", (0.100, 0.012, 0.008), (0, 0.250, 1.196 + lv * 0.016), mats["AnodizedMetal"], bevel=0.002, col=col)
        rigid_body_parts.append((louver, "Chest"))

    # Crisp narrow dark webbing retention straps & anodized clasps wrapping cleanly around the off-white pack!
    for sz in (1.16, 1.285, 1.40):
        hstrap = add_box(f"Suit_PLSSHStrap_{sz:.2f}", (0.296, 0.112, 0.016), (0, 0.196, sz), mats["StrapWebbing"], bevel=0.003, col=col)
        hbuckle = add_box(f"Suit_PLSSHBuckle_{sz:.2f}", (0.028, 0.014, 0.024), (0.0, 0.254, sz), mats["AnodizedMetal"], bevel=0.003, col=col)
        rigid_body_parts.extend([(hstrap, "Chest"), (hbuckle, "Chest")])
    for sx in (-1.0, 1.0):
        vstrap = add_box(f"Suit_PLSSVStrap_{'L' if sx > 0 else 'R'}", (0.018, 0.114, 0.365), (sx * 0.086, 0.198, 1.285), mats["StrapWebbing"], bevel=0.003, col=col)
        rigid_body_parts.append((vstrap, "Chest"))
        # Off-white coated side oxygen pressure canisters with dark mechanical clamps (matching reference!)
        tank = add_cyl(f"Suit_O2Tank_{'L' if sx > 0 else 'R'}", 0.036, 0.31, (sx * 0.158, 0.186, 1.280), mats["PackShell"], segs=20, bevel=0.014, col=col)
        rigid_body_parts.append((tank, "Chest"))
        for cz in (1.19, 1.37):
            clamp = add_cyl(f"Suit_O2Clamp_{'L' if sx > 0 else 'R'}_{cz:.2f}", 0.040, 0.016, (sx * 0.158, 0.186, cz), mats["TitaniumDark"], segs=18, bevel=0.003, col=col)
            rigid_body_parts.append((clamp, "Chest"))
        hose_pts = [
            (sx * 0.125, 0.190, 1.445),
            (sx * 0.132, 0.085, 1.490),
            (sx * 0.128, -0.045, 1.475),
            (sx * 0.102, -0.140, 1.385),
            (sx * 0.072, -0.162, 1.310),
        ]
        hose = make_tube_obj(
            f"Suit_Hose_{'L' if sx > 0 else 'R'}", hose_pts, [0.0145] * len(hose_pts), 12, mats["GloveTrim"],
            pleat_zones=[(0.5, 0.46, 16.0, 0.0026)], col=col
        )
        rigid_body_parts.append((hose, "Chest"))

    plss_led = add_box("Suit_PLSSStatusLed", (0.058, 0.012, 0.009), (0, 0.252, 1.444), mats["LedGreen"], bevel=0.002, col=col)
    assign_skin_weights(plss_led, arm_obj, body_segments, rigid_bone="Chest")
    ant_base = add_cyl("Suit_PLSSAntBase", 0.012, 0.028, (-0.115, 0.205, 1.470), mats["TitaniumDark"], segs=12, bevel=0.003, col=col)
    ant = add_cyl("Suit_PLSSAntenna", 0.0040, 0.11, (-0.115, 0.205, 1.535), mats["TitaniumDark"], segs=8, col=col)
    rigid_body_parts.extend([(ant_base, "Chest"), (ant, "Chest")])

    # --- 5. Sleek Realistic Human-Proportioned Interstellar EVA Helmet (NO Giant Bobblehead!) ---
    # Compact anodized neck locking collar fitting snugly onto trapezius
    neck = add_cyl("Suit_NeckRing", 0.116, 0.034, (0, -0.004, 1.538), mats["AnodizedMetal"], segs=36, bevel=0.006, col=col)
    neck_trim = add_cyl("Suit_NeckTrim", 0.120, 0.014, (0, -0.004, 1.524), mats["TitaniumDark"], segs=36, bevel=0.003, col=col)
    rigid_body_parts.extend([(neck, "Neck1"), (neck_trim, "Neck1")])
    for ni in range(6):
        ang = (ni / 6.0) * math.pi * 2.0
        nlug = add_box(f"Suit_NeckLug_{ni}", (0.012, 0.012, 0.016), (math.cos(ang) * 0.121, -0.004 + math.sin(ang) * 0.121, 1.538), mats["TitaniumDark"], bevel=0.002, rot=(0, 0, ang), col=col)
        rigid_body_parts.append((nlug, "Neck1"))

    # Contoured, sleek human-head-proportioned helmet shell (radius 0.124m, slightly elongated front-back!)
    h_rad = 0.124
    h_center = Vector((0, -0.004, 1.652))
    h_scale = Vector((0.96, 1.07, 1.04))
    bm_h = bmesh.new()
    bmesh.ops.create_uvsphere(bm_h, u_segments=48, v_segments=32, radius=h_rad)
    a_rx, a_rz, a_cz = 0.088, 0.068, 0.004
    del_faces = []
    for f in bm_h.faces:
        c = f.calc_center_median()
        if c.y < -0.050 and ((c.x / a_rx) ** 2 + ((c.z - a_cz) / a_rz) ** 2) < 1.0:
            del_faces.append(f)
    bmesh.ops.delete(bm_h, geom=del_faces, context='FACES')
    for v in bm_h.verts:
        if v.is_boundary and v.co.y < -0.04:
            ang = math.atan2((v.co.z - a_cz) / a_rz, v.co.x / a_rx)
            ex = math.cos(ang) * a_rx
            ez = a_cz + math.sin(ang) * a_rz
            ey_sq = max(0.0005, h_rad * h_rad - ex * ex - ez * ez)
            v.co = Vector((ex, -math.sqrt(ey_sq), ez))
    # Subtle sculpted rear occipital contour & crown seam ridge (looks like real aerospace composite, NOT a ball!)
    for v in bm_h.verts:
        if v.co.y > 0.02 and v.co.z < -0.02:
            # Slightly tuck the lower rear skull toward neck collar
            v.co.y -= 0.008 * max(0.0, (-v.co.z - 0.02) / 0.10)
        if abs(v.co.x) < 0.016 and v.co.z > 0.02:
            # Subtle raised dorsal crown fairing spine
            v.co.z += 0.0045 * (1.0 - abs(v.co.x) / 0.016)
    bmesh.ops.scale(bm_h, vec=h_scale, verts=bm_h.verts)
    helmet = create_mesh_obj("Head_HelmetShell", bm_h, mats["HelmetShell"], col=col, uv_scale=3.0)
    helmet.location = h_center
    apply_obj_transform(helmet)
    add_subsurf(helmet, 1)
    sol = helmet.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.0085
    sol.offset = 1.0
    bpy.context.view_layer.objects.active = helmet
    bpy.ops.object.modifier_apply(modifier=sol.name)
    assign_skin_weights(helmet, arm_obj, body_segments, rigid_bone="Head")

    # Sleek dark rubber/titanium visor seal bezel rim
    rim_pts = []
    n_rim = 48
    for i in range(n_rim):
        ang = (i / n_rim) * math.pi * 2.0
        ex = math.cos(ang) * a_rx
        ez = a_cz + math.sin(ang) * a_rz
        ey = -math.sqrt(max(0.0005, h_rad * h_rad - ex * ex - ez * ez))
        rim_pts.append(Vector((ex * h_scale.x, ey * h_scale.y + h_center.y, ez * h_scale.z + h_center.z)))
    rim_pts.append(rim_pts[0].copy())
    visor_rim = make_tube_obj("Head_VisorRim", rim_pts, [0.0105] * len(rim_pts), 14, mats["TitaniumDark"], cap_start=False, cap_end=False, col=col)
    rigid_body_parts.append((visor_rim, "Head"))

    # Recessed curved dark-tinted polycarbonate visor dome
    visor = add_sphere("Head_Visor", h_rad * 0.94, h_center + Vector((0, -0.002, 0)), mats["HelmetVisor"], segs=36, rings=24, scale=(h_scale.x * 0.96, h_scale.y * 0.98, h_scale.z * 0.96), col=col)
    assign_skin_weights(visor, arm_obj, body_segments, rigid_bone="Head")

    # Flush sculpted ear-cup comms hinge discs & rear dark seam trim (NO bug-eye flashlights!)
    for sx in (-1.0, 1.0):
        ear_disc = add_cyl(f"Head_EarPod_{'L' if sx > 0 else 'R'}", 0.032, 0.016, (sx * 0.120, 0.004, 1.646), mats["TitaniumDark"], segs=20, rot=(0, math.pi / 2, 0), bevel=0.004, col=col)
        ear_cap = add_cyl(f"Head_EarCap_{'L' if sx > 0 else 'R'}", 0.020, 0.010, (sx * 0.126, 0.004, 1.646), mats["AnodizedMetal"], segs=16, rot=(0, math.pi / 2, 0), bevel=0.002, col=col)
        rigid_body_parts.extend([(ear_disc, "Head"), (ear_cap, "Head")])
    rear_trim = add_box("Head_RearTrim", (0.048, 0.018, 0.068), (0, 0.124, 1.622), mats["TitaniumDark"], bevel=0.005, rot=(-0.25, 0, 0), col=col)
    chin_vent = add_box("Head_ChinVent", (0.046, 0.014, 0.016), (0, -0.118, 1.576), mats["TitaniumDark"], bevel=0.004, rot=(0.45, 0, 0), col=col)
    rigid_body_parts.extend([(rear_trim, "Head"), (chin_vent, "Head")])

    # Merge rigid torso/head/neck accessories by (bone, material) -> slashes ~45 meshes down to ~10 draw calls!
    for obj, bname in join_rigid_by_bone_mat(rigid_body_parts, col):
        if bname == "Head":
            obj.name = f"Head_{obj.name}"
        elif bname == "Neck1":
            obj.name = f"Suit_Neck_{obj.name}"
        elif bname == "Chest":
            obj.name = f"Suit_PLSS_{obj.name}"
        assign_skin_weights(obj, arm_obj, body_segments, rigid_bone=bname)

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

    # Bake BVHTree Raycast Ambient Occlusion + Cloth Fold Crevice Dirt + Lower-Leg Mud into COLOR_0!
    all_suit_meshes = [o for o in col.objects if o.type == 'MESH']
    bpy.context.view_layer.update()
    bake_suit_ao_and_crevices(all_suit_meshes, max_dist=0.38)

    # Compute triangle count & verify SOMA bones
    tris = sum(max(0, len(p.vertices) - 2) for o in all_suit_meshes for p in o.data.polygons)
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
        export_vertex_color='ACTIVE',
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
        # Blender: Left is -X, Right is +X! Sleek AAA FPS arm framing (unobtrusive ocean sightline + crisp hero detail!)
        elbow_p = Vector((sx * 0.315, -0.03, -0.325))
        wrist_p = Vector((sx * 0.205, 0.435, -0.195))
        bone_defs.append((f"{side}ForeArm", "Root", elbow_p, wrist_p, 0.0))

        # Palm angled naturally inward & slightly lower so dorsal knuckle armor, fingers & chrono read like a AAA shooter!
        f_dir = (wrist_p - elbow_p).normalized()
        by = (f_dir + Vector((-sx * 0.24, 0.22, -0.10))).normalized()
        up_hint = Vector((-sx * 0.48, -0.14, 0.88)).normalized()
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

        # Stitched sleeve forearm seam stripe hugging cleanly proud of outer radius (zero clipping!)
        seam = make_tube_obj(
            f"FP_{side}Seam",
            [Vector(sl_pts[i]) + Vector((0, 0, sl_rads[i] * 1.03)) for i in range(1, len(sl_pts))],
            [0.0018] * (len(sl_pts) - 1), 8, mats["GloveTrim"], col=col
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

    all_fp_meshes = [o for o in col.objects if o.type == 'MESH']
    bpy.context.view_layer.update()
    bake_suit_ao_and_crevices(all_fp_meshes, max_dist=0.18)

    tris = sum(max(0, len(p.vertices) - 2) for o in all_fp_meshes for p in o.data.polygons)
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
        export_vertex_color='ACTIVE',
    )
    print(f"[FP_HANDS] Exported {out_path} ({os.path.getsize(out_path)} bytes)")


if __name__ == "__main__":
    build_full_astronaut()
    build_fp_hands()
