"""
Blender 5.3.0 hard-surface aerospace modeling pipeline for Miller's Planet — Tidal Escape.

Generates high-detail, beveled, weathered-ready GLB assets replacing primitive Three.js blockouts:
  1. public/models/ranger.glb        (Hero SSTO Ranger spacecraft + detailed cockpit, aerospikes, landing gear, aft airlock, boarding ramp)
  2. public/models/salvage_parts.glb (5 intricate aerospace salvage modules + chamfered recovery transit skid)
  3. public/models/debris.glb        (Twisted, bent, torn aerospace hull wreckage plates, internal rib frames & hero crash chunks)

Coordinate convention (Blender Z-up -> glTF/Three.js Y-up):
  Three.js (x, y, z)  <==>  Blender (x, -z, y)
  - Ranger nose (+Z in Three.js) points along -Y in Blender.
  - Ranger aft  (-Z in Three.js) points along +Y in Blender.
  - Up          (+Y in Three.js) points along +Z in Blender.
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler
from mathutils.bvhtree import BVHTree

OUT_DIR = "/Users/kapsterio/Downloads/hugewave/public/models"
os.makedirs(OUT_DIR, exist_ok=True)


def _fib_hemisphere_dirs(n=20):
    """Uniform Fibonacci hemisphere sample directions in +Z local tangent space."""
    dirs = []
    ga = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = ga * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)))
    return dirs


_HEMI_DIRS = _fib_hemisphere_dirs(20)


def _vnoise3(x, y, z):
    return (
        math.sin(x * 1.7 + y * 2.3 + z * 1.1) * 0.45
        + math.cos(x * 3.9 - y * 2.7 + z * 4.3) * 0.35
        + math.sin(x * 7.3 + y * 6.1 - z * 5.9) * 0.20
    )


def bake_bvh_ao_and_weathering(mesh_objs, max_dist=1.35, mode="ranger"):
    """
    Fast BVHTree raycast Ambient Occlusion + reentry scorch + panel-edge grime
    baked directly into COLOR_0 vertex colors (exported automatically to glTF!).
    """
    # Build unified world-space BVHTree from all opaque meshes
    all_verts = []
    all_polys = []
    v_offset = 0
    for obj in mesh_objs:
        if obj.type != 'MESH':
            continue
        mname = obj.data.materials[0].name if obj.data.materials else ""
        if mname in ("CanopyGlass", "FloodLamp", "NavRed", "NavGreen", "WarmCabinLight", "CockpitScreen"):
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
        if "Color" in me.color_attributes:
            me.color_attributes.remove(me.color_attributes["Color"])
        col_attr = me.color_attributes.new(name="Color", type='BYTE_COLOR', domain='CORNER')
        me.color_attributes.active_color_index = 0
        me.color_attributes.render_color_index = 0

        is_emissive = mname in ("CanopyGlass", "FloodLamp", "NavRed", "NavGreen", "WarmCabinLight", "CockpitScreen")
        vert_cols = []
        for v in me.vertices:
            if is_emissive:
                vert_cols.append((1.0, 1.0, 1.0, 1.0))
                continue
            wp = mw @ v.co
            wn = (nm @ v.normal).normalized()
            # Tangent frame
            up = Vector((0, 0, 1)) if abs(wn.z) < 0.9 else Vector((1, 0, 0))
            tx = wn.cross(up).normalized()
            ty = wn.cross(tx).normalized()
            orig = wp + wn * 0.014
            occ = 0.0
            for d in _HEMI_DIRS:
                rd = (tx * d.x + ty * d.y + wn * d.z).normalized()
                hit = bvh.ray_cast(orig, rd, max_dist)
                if hit[0] is not None:
                    dist = hit[3]
                    occ += (1.0 - min(1.0, dist / max_dist)) ** 1.15
            ao = 1.0 - (occ / len(_HEMI_DIRS)) * 0.82
            ao = max(0.24, min(1.0, ao))

            # Three.js coords from Blender wp: x = wp.x, y = wp.z, z = -wp.y
            tx3, ty3, tz3 = wp.x, wp.z, -wp.y
            r, g, b = ao, ao, ao

            if mode == "ranger":
                n_macro = _vnoise3(tx3 * 0.45, ty3 * 0.75, tz3 * 0.35)
                n_med = _vnoise3(tx3 * 1.4, ty3 * 2.1, tz3 * 1.1)
                # Subtle warm oxidized ceramic variance & grime
                grime = max(0.0, -n_macro * 0.14 - n_med * 0.08)
                # Reentry thermal scorching along nose leading edges and aft exhaust area
                nose_scorch = max(0.0, (tz3 - 5.2) / 4.8) ** 1.4
                aft_scorch = max(0.0, (-6.2 - tz3) / 3.2) ** 1.3
                # Lower splash/salt-grime darkening near chine/belly
                low_grime = max(0.0, 1.0 - max(0.0, (ty3 - 0.35) / 1.35)) * 0.24
                # Slight darkening on downward-facing surfaces (ground bounce dirt)
                under = max(0.0, -wn.z) * 0.22

                darken = min(0.40, grime + nose_scorch * 0.24 + aft_scorch * 0.28 + low_grime * 0.72 + under * 0.75)
                # Subtle warm oxidized ceramic tint in crevices & scorched edges
                warm_shift = (1.0 - ao) * 0.08 + nose_scorch * 0.08 + grime * 0.06
                r = max(0.28, min(1.0, ao * (1.0 - darken * 0.82) + warm_shift * 0.12))
                g = max(0.28, min(1.0, ao * (1.0 - darken * 0.87) + warm_shift * 0.05))
                b = max(0.26, min(1.0, ao * (1.0 - darken * 0.94) - warm_shift * 0.06))

            vert_cols.append((r, g, b, 1.0))

        for poly in me.polygons:
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index
                col_attr.data[li].color = vert_cols[vi]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_materials():
    return {
        "RangerHull": make_mat("RangerHull", (0.76, 0.78, 0.80), roughness=0.52, metallic=0.22),
        "RangerPanelDark": make_mat("RangerPanelDark", (0.48, 0.51, 0.55), roughness=0.56, metallic=0.38),
        "HeatTiles": make_mat("HeatTiles", (0.14, 0.16, 0.18), roughness=0.78, metallic=0.18),
        "TitaniumAlloy": make_mat("TitaniumAlloy", (0.50, 0.54, 0.58), roughness=0.28, metallic=0.90),
        "DarkAlloy": make_mat("DarkAlloy", (0.15, 0.17, 0.20), roughness=0.42, metallic=0.80),
        "HeatBluedAlloy": make_mat("HeatBluedAlloy", (0.20, 0.26, 0.34), roughness=0.28, metallic=0.92),
        "ChromePiston": make_mat("ChromePiston", (0.80, 0.84, 0.88), roughness=0.12, metallic=0.98),
        "SootBlack": make_mat("SootBlack", (0.06, 0.07, 0.09), roughness=0.92, metallic=0.15),
        "CopperAlloy": make_mat("CopperAlloy", (0.72, 0.42, 0.20), roughness=0.28, metallic=0.92),
        "KaptonFoil": make_mat("KaptonFoil", (0.82, 0.60, 0.16), roughness=0.30, metallic=0.94),
        "CanopyGlass": make_mat("CanopyGlass", (0.04, 0.08, 0.12), roughness=0.04, metallic=0.25),
        "CockpitScreen": make_mat("CockpitScreen", (0.95, 0.32, 0.18), roughness=0.20, emission=(1.0, 0.35, 0.18), emission_strength=1.5),
        "HazardYellow": make_mat("HazardYellow", (0.78, 0.56, 0.14), roughness=0.58, metallic=0.12),
        "AccentOrange": make_mat("AccentOrange", (0.72, 0.30, 0.14), roughness=0.55, metallic=0.10),
        "NavRed": make_mat("NavRed", (1.0, 0.20, 0.16), roughness=0.2, emission=(1.0, 0.2, 0.16), emission_strength=3.0),
        "NavGreen": make_mat("NavGreen", (0.18, 0.85, 0.42), roughness=0.2, emission=(0.18, 0.85, 0.42), emission_strength=3.0),
        "WarmCabinLight": make_mat("WarmCabinLight", (1.0, 0.84, 0.64), roughness=0.2, emission=(1.0, 0.84, 0.64), emission_strength=2.8),
        "FloodLamp": make_mat("FloodLamp", (1.0, 0.96, 0.88), roughness=0.15, emission=(1.0, 0.96, 0.88), emission_strength=3.5),
        "GlowOrange": make_mat("GlowOrange", (1.0, 0.62, 0.22), roughness=0.2, emission=(1.0, 0.52, 0.12), emission_strength=2.4),
        "GlowCyan": make_mat("GlowCyan", (0.28, 0.78, 1.0), roughness=0.2, emission=(0.18, 0.70, 1.0), emission_strength=2.2),
        "GlowAmber": make_mat("GlowAmber", (1.0, 0.82, 0.36), roughness=0.2, emission=(1.0, 0.70, 0.18), emission_strength=2.5),
        "GlowEmerald": make_mat("GlowEmerald", (0.34, 1.0, 0.68), roughness=0.12, emission=(0.20, 0.88, 0.56), emission_strength=2.3),
        "GlowCoral": make_mat("GlowCoral", (1.0, 0.40, 0.32), roughness=0.2, emission=(1.0, 0.28, 0.18), emission_strength=2.6),
    }


def t3(x, y, z):
    """Convert Three.js (x, y, z) -> Blender (x, -z, y)."""
    return Vector((x, -z, y))


def apply_box_uv(mesh, uv_scale=0.15):
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer.data[li].uv = (v.x * uv_scale + 0.5, v.y * uv_scale + 0.5)
            elif ax >= ay:
                uv_layer.data[li].uv = (v.y * uv_scale + 0.5, v.z * uv_scale + 0.5)
            else:
                uv_layer.data[li].uv = (v.x * uv_scale + 0.5, v.z * uv_scale + 0.5)


def make_obj(name, bm, mat, parent=None, uv_scale=0.20, auto_smooth_deg=35.0):
    mesh = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    # Use flat or smooth shading based on edge sharpness
    if auto_smooth_deg > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()
    apply_box_uv(mesh, uv_scale)

    obj = bpy.data.objects.new(name, mesh)
    if mat is not None:
        obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent

    # Add Edge Split modifier for razor-crisp hard-surface aerospace chamfers & chines!
    if auto_smooth_deg > 0 and auto_smooth_deg < 179.0:
        es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
        es.split_angle = math.radians(auto_smooth_deg)
        es.use_edge_angle = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=es.name)
    return obj


def apply_xform(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def add_box(name, size_t3, pos_t3, mat, parent=None, bevel=0.015, rot_t3=(0, 0, 0), uv_scale=0.5):
    """Create beveled box specified in Three.js coordinates (size=[sx,sy,sz], pos=[x,y,z])."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((size_t3[0], size_t3[2], size_t3[1])), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    obj = make_obj(name, bm, mat, parent=None, uv_scale=uv_scale, auto_smooth_deg=38.0)
    # Convert Three.js Euler (rx, ry, rz) to Blender: X->X, Y->Z, Z->-Y
    obj.rotation_euler = Euler((rot_t3[0], -rot_t3[2], rot_t3[1]), 'XYZ')
    obj.location = t3(*pos_t3)
    apply_xform(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_cyl(name, r1, r2, length, pos_t3, mat, parent=None, segs=24, axis='y', bevel=0.006, rot_t3=(0, 0, 0), uv_scale=0.8):
    """Cylinder in Three.js space; axis='y' means vertical (+Y Three.js / +Z Blender)."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=length)
    if bevel > 0:
        cap_edges = [e for e in bm.edges if len(e.link_faces) == 2 and abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-4]
        if cap_edges:
            bmesh.ops.bevel(bm, geom=cap_edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    if axis == 'x':
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'), verts=bm.verts)
    elif axis == 'z':
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'X'), verts=bm.verts)
    obj = make_obj(name, bm, mat, parent=None, uv_scale=uv_scale, auto_smooth_deg=38.0)
    obj.rotation_euler = Euler((rot_t3[0], -rot_t3[2], rot_t3[1]), 'XYZ')
    obj.location = t3(*pos_t3)
    apply_xform(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_tube(name, pts_t3, radius, mat, parent=None, segs=10, uv_scale=2.0):
    pts = [t3(*p) for p in pts_t3]
    bm = bmesh.new()
    rings = []
    prev_t = None
    ref_n = Vector((0, 0, 1))
    for i, p in enumerate(pts):
        if i == 0:
            t = (pts[1] - p).normalized()
        elif i == len(pts) - 1:
            t = (p - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        if t.length < 1e-6:
            t = Vector((0, 1, 0))
        if prev_t is None:
            up = Vector((0, 0, 1)) if abs(t.z) < 0.92 else Vector((1, 0, 0))
            b_v = t.cross(up).normalized()
            n_v = b_v.cross(t).normalized()
        else:
            q = prev_t.rotation_difference(t)
            n_v = (q @ ref_n).normalized()
            b_v = t.cross(n_v).normalized()
        prev_t = t
        ref_n = n_v
        ring = []
        for s in range(segs):
            a = (s / segs) * math.pi * 2.0
            ring.append(bm.verts.new(p + b_v * (math.cos(a) * radius) + n_v * (math.sin(a) * radius)))
        rings.append(ring)
    for r in range(len(rings) - 1):
        for s in range(segs):
            ns = (s + 1) % segs
            bm.faces.new((rings[r][s], rings[r][ns], rings[r + 1][ns], rings[r + 1][s]))
    obj = make_obj(name, bm, mat, parent=parent, uv_scale=uv_scale, auto_smooth_deg=55.0)
    return obj


def join_children_by_material(parent_empty, prefix):
    """Merge static mesh children sharing the same material to keep draw calls super low (~10-15)."""
    by_mat = {}
    children = [o for o in bpy.data.objects if o.parent == parent_empty and o.type == 'MESH']
    for o in children:
        mname = o.data.materials[0].name if o.data.materials else "NONE"
        by_mat.setdefault(mname, []).append(o)
    for mname, objs in by_mat.items():
        if len(objs) == 1:
            objs[0].name = f"{prefix}_{mname}"
            continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        objs[0].name = f"{prefix}_{mname}"
        bpy.ops.object.join()


# ===========================================================================
# 1. HERO SSTO RANGER SPACECRAFT (`public/models/ranger.glb`)
#    Reference-accurate Interstellar Ranger: crisp angular faceted wedge,
#    twin squared nose intakes, flush recessed multi-pane cockpit windows,
#    signature aft diagonal dark cheek frame, weathered hull plates,
#    industrial wide-stance A-frame landing skids, & BVHTree baked AO/scorch!
# ===========================================================================

def ranger_station(t):
    """
    Reference-accurate faceted Interstellar Ranger cross-section (18.4m long, t=0 aft -> t=1 nose).
    Sleek tapered wedge prow with twin squared nose intakes, flatter dorsal deck, crisp angular chines.
    """
    z = -8.25 + (9.95 - (-8.25)) * t  # Three.js Z: -8.25 aft -> +9.95 nose tip
    # Smoothly tapered stealth lifting-body planform tapering to a sleek ~1.48m half-width prow
    t_fwd = max(0.0, (t - 0.14) / 0.86)
    w_s = (max(0.0, 1.0 - (t_fwd ** 1.32) * 0.82)) ** 0.78

    belly_w = 0.68 + 2.66 * w_s
    chine_w = 1.18 + 2.94 * w_s      # ~4.12m max half-width aft-mid, ~1.48m sleek twin-intake nose!
    shoulder_w = 0.92 + 2.26 * w_s   # ~3.18m max shoulder width
    deck_w = 0.62 + 1.28 * w_s       # ~1.90m upper deck facet
    spine_w = 0.26 + 0.54 * w_s      # ~0.80m flat central ridge

    # Sleek low-slung profile matching the reference image
    belly_y = 0.24 + 0.36 * (t ** 1.65)
    chine_y = 0.82 - 0.12 * t
    h_fwd = max(0.0, (t - 0.22) / 0.78)
    h_aft = max(0.0, (0.18 - t) / 0.18)
    h_s = max(0.0, 1.0 - (h_fwd ** 1.22) * 0.90) * (1.0 - 0.12 * (h_aft ** 1.4))
    shoulder_y = 0.84 + 1.38 * h_s
    deck_y = 0.92 + 1.72 * h_s
    spine_y = 0.96 + 1.82 * h_s
    return dict(
        z=z, belly_w=belly_w, belly_y=belly_y,
        chine_w=chine_w, chine_y=chine_y,
        shoulder_w=shoulder_w, shoulder_y=shoulder_y,
        deck_w=deck_w, deck_y=deck_y,
        spine_w=spine_w, spine_y=spine_y,
    )


def _hull_surface_point_and_basis(t, x_frac, surface="deck"):
    """
    Evaluates a point & tangent basis directly on the upper deck or cheek facet of ranger_station(t)
    so flush windows, vents, and armor plates hug the faceted hull with ZERO floating or boxy overhang!
    """
    dt = 0.015
    t0 = max(0.0, min(1.0, t - dt))
    t1 = max(0.0, min(1.0, t + dt))
    p = ranger_station(t)
    p0 = ranger_station(t0)
    p1 = ranger_station(t1)

    def eval_pt(st, xf):
        ax = abs(xf)
        sgn = -1.0 if xf < 0 else 1.0
        if surface == "deck":
            # Interpolate across flat roof / sloped upper deck (spine -> deck -> shoulder)
            if ax <= 0.45:
                f = ax / 0.45
                x = sgn * (st["spine_w"] * f)
                y = st["spine_y"] * (1.0 - f) + st["deck_y"] * f
            else:
                f = (ax - 0.45) / 0.55
                x = sgn * (st["spine_w"] + (st["deck_w"] - st["spine_w"]) * f)
                y = st["deck_y"] * (1.0 - f) + st["shoulder_y"] * f
        else:
            # Side cheek facet (shoulder -> chine)
            f = max(0.0, min(1.0, ax))
            x = sgn * (st["shoulder_w"] * (1.0 - f) + st["chine_w"] * f)
            y = st["shoulder_y"] * (1.0 - f) + st["chine_y"] * f
        return Vector((x, y, st["z"]))

    c = eval_pt(p, x_frac)
    c_fwd = eval_pt(p1, x_frac)
    c_aft = eval_pt(p0, x_frac)
    eps_x = 0.08 if x_frac >= 0 else -0.08
    c_out = eval_pt(p, x_frac + eps_x)

    # Tangent along +Z (nose) and outward along X
    t_z = (c_fwd - c_aft).normalized()
    t_x = (c_out - c)
    if x_frac < 0:
        t_x = -t_x
    t_x.normalize()
    # Outward normal in Three.js space (+Y up)
    n = t_z.cross(t_x).normalized()
    if n.y < 0:
        n = -n
    t_x = n.cross(t_z).normalized()
    return c, t_x, n, t_z


def add_flush_quad_panel(name, t_aft, t_fwd, x0_frac, x1_frac, surface, depth, recess_mat, frame_mat, parent,
                         bevel_w=0.10, inset_depth=0.048, is_window=False, backing_mat=None):
    """
    Sculpts a crisp recessed flush panel or multi-pane armored window hugging the exact lofted hull facets!
    Glass/pane sits cleanly PROUD of HullMain (at depth - inset_depth >= +0.035m) with an opaque dark interior
    backing plate underneath so HullMain NEVER bleeds through the window!
    """
    def corner(t, xf, lift):
        pt, _, n, _ = _hull_surface_point_and_basis(t, xf, surface)
        return t3(*(pt + n * lift))

    # Guarantee pane stays strictly outside HullMain (min lift +0.038)
    pane_lift = max(0.038, depth - inset_depth)
    outer_lift = max(pane_lift + 0.032, depth)

    bm_f = bmesh.new()
    o0 = corner(t_aft, x0_frac, -0.025)
    o1 = corner(t_aft, x1_frac, -0.025)
    o2 = corner(t_fwd, x1_frac, -0.025)
    o3 = corner(t_fwd, x0_frac, -0.025)

    t0 = corner(t_aft, x0_frac, outer_lift)
    t1 = corner(t_aft, x1_frac, outer_lift)
    t2 = corner(t_fwd, x1_frac, outer_lift)
    t3p = corner(t_fwd, x0_frac, outer_lift)

    dx = (x1_frac - x0_frac) * bevel_w
    dt = (t_fwd - t_aft) * bevel_w
    i0 = corner(t_aft + dt, x0_frac + dx, outer_lift)
    i1 = corner(t_aft + dt, x1_frac - dx, outer_lift)
    i2 = corner(t_fwd - dt, x1_frac - dx, outer_lift)
    i3 = corner(t_fwd - dt, x0_frac + dx, outer_lift)

    r0 = corner(t_aft + dt * 1.28, x0_frac + dx * 1.28, pane_lift)
    r1 = corner(t_aft + dt * 1.28, x1_frac - dx * 1.28, pane_lift)
    r2 = corner(t_fwd - dt * 1.28, x1_frac - dx * 1.28, pane_lift)
    r3 = corner(t_fwd - dt * 1.28, x0_frac + dx * 1.28, pane_lift)

    vo = [bm_f.verts.new(p) for p in (o0, o1, o2, o3)]
    vt = [bm_f.verts.new(p) for p in (t0, t1, t2, t3p)]
    vi = [bm_f.verts.new(p) for p in (i0, i1, i2, i3)]
    vr = [bm_f.verts.new(p) for p in (r0, r1, r2, r3)]

    for k in range(4):
        nk = (k + 1) % 4
        bm_f.faces.new((vo[k], vo[nk], vt[nk], vt[k]))
        bm_f.faces.new((vt[k], vt[nk], vi[nk], vi[k]))
        bm_f.faces.new((vi[k], vi[nk], vr[nk], vr[k]))

    bmesh.ops.bevel(bm_f, geom=list(bm_f.edges), offset=0.012, segments=2, affect='EDGES', clamp_overlap=True)
    make_obj(f"{name}_Frame", bm_f, frame_mat, parent=parent, uv_scale=0.55, auto_smooth_deg=32.0)

    # For transparent glass windows, place a dark interior cockpit backing plate right under the glass!
    _, _, n_mid, _ = _hull_surface_point_and_basis(0.5 * (t_aft + t_fwd), 0.5 * (x0_frac + x1_frac), surface)
    n_mid_b = t3(*n_mid).normalized()

    if is_window and backing_mat is not None:
        b_lift = pane_lift - 0.014
        bm_b = bmesh.new()
        b0 = corner(t_aft + dt * 1.10, x0_frac + dx * 1.10, b_lift)
        b1 = corner(t_aft + dt * 1.10, x1_frac - dx * 1.10, b_lift)
        b2 = corner(t_fwd - dt * 1.10, x1_frac - dx * 1.10, b_lift)
        b3 = corner(t_fwd - dt * 1.10, x0_frac + dx * 1.10, b_lift)
        bv = [bm_b.verts.new(p) for p in (b0, b1, b2, b3)]
        bf = bm_b.faces.new(bv)
        bf.normal_update()
        if bf.normal.dot(n_mid_b) < 0:
            bf.normal_flip()
        ret_b = bmesh.ops.extrude_face_region(bm_b, geom=[bf])
        ev_b = [g for g in ret_b["geom"] if isinstance(g, bmesh.types.BMVert)]
        bmesh.ops.translate(bm_b, vec=-n_mid_b * 0.016, verts=ev_b)
        make_obj(f"{name}_Backing", bm_b, backing_mat, parent=parent, uv_scale=0.5, auto_smooth_deg=25.0)

    # Outer glossy tinted window glass or recessed hatch plate
    bm_g = bmesh.new()
    gv = [bm_g.verts.new(p) for p in (r0, r1, r2, r3)]
    gf = bm_g.faces.new(gv)
    gf.normal_update()
    if gf.normal.dot(n_mid_b) < 0:
        gf.normal_flip()
    ret = bmesh.ops.extrude_face_region(bm_g, geom=[gf])
    ev = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm_g, vec=-n_mid_b * 0.012, verts=ev)
    make_obj(f"{name}_Pane", bm_g, recess_mat, parent=parent, uv_scale=0.5, auto_smooth_deg=25.0)


def add_hull_strip(name, samples, half_width_t, lift_out, surface, mat, parent, bevel=0.018):
    """
    Sweeps a crisp beveled armor rib strictly conforming to the lofted hull surface (ZERO sticking-out horns!).
    samples: list of (t, x_frac) pairs.
    """
    bm = bmesh.new()
    rings = []
    for t, xf in samples:
        pt, tx, n, tz = _hull_surface_point_and_basis(t, xf, surface)
        w_dir = tz
        p_in_a = t3(*(pt - w_dir * half_width_t - n * 0.03))
        p_in_b = t3(*(pt + w_dir * half_width_t - n * 0.03))
        p_out_b = t3(*(pt + w_dir * (half_width_t * 0.84) + n * lift_out))
        p_out_a = t3(*(pt - w_dir * (half_width_t * 0.84) + n * lift_out))
        rings.append([bm.verts.new(p) for p in (p_in_a, p_in_b, p_out_b, p_out_a)])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            nk = (k + 1) % 4
            bm.faces.new((r0[k], r0[nk], r1[nk], r1[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    make_obj(name, bm, mat, parent=parent, uv_scale=0.45, auto_smooth_deg=32.0)


def build_lofted_hull(name, profile_fn, n_stations, mat, parent, uv_scale=0.14, add_panel_grooves=False):
    """Lofts a sleek faceted multi-chine aerospace hull with crisp bevels and optional physical panel grooves."""
    bm = bmesh.new()
    rings = []
    groove_stations = {6, 13, 21, 29, 37, 43} if add_panel_grooves else set()
    for s in range(n_stations + 1):
        t = s / n_stations
        p = profile_fn(t)
        # Physical subtle recessed circumferential hull seam grooves for real geometric shading & AO!
        inset = -0.014 if s in groove_stations else 0.0
        pts_t3 = [
            (-p["belly_w"], p["belly_y"], p["z"]),
            (p["belly_w"], p["belly_y"], p["z"]),
            (p["chine_w"] * 0.985 + inset, p["chine_y"] - 0.04, p["z"]),
            (p["chine_w"] + inset, p["chine_y"] + 0.04, p["z"]),
            (p["shoulder_w"] + 0.05 + inset, p["shoulder_y"] - 0.05 + inset * 0.5, p["z"]),
            (p["shoulder_w"] - 0.05 + inset, p["shoulder_y"] + 0.04 + inset, p["z"]),
            (p["deck_w"] + inset * 0.5, p["deck_y"] + inset, p["z"]),
            (p["spine_w"], p["spine_y"] + inset, p["z"]),
            (-p["spine_w"], p["spine_y"] + inset, p["z"]),
            (-p["deck_w"] - inset * 0.5, p["deck_y"] + inset, p["z"]),
            (-p["shoulder_w"] + 0.05 - inset, p["shoulder_y"] + 0.04 + inset, p["z"]),
            (-p["shoulder_w"] - 0.05 - inset, p["shoulder_y"] - 0.05 + inset * 0.5, p["z"]),
            (-p["chine_w"] - inset, p["chine_y"] + 0.04, p["z"]),
            (-p["chine_w"] * 0.985 - inset, p["chine_y"] - 0.04, p["z"]),
        ]
        rings.append([bm.verts.new(t3(*q)) for q in pts_t3])

    n_seg = len(rings[0])
    for s in range(n_stations):
        r0 = rings[s]
        r1 = rings[s + 1]
        for i in range(n_seg):
            ni = (i + 1) % n_seg
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    # Cap nose & aft cleanly
    for ring, flip in ((rings[0], True), (rings[-1], False)):
        c = sum((v.co for v in ring), Vector()) / n_seg
        vc = bm.verts.new(c)
        for i in range(n_seg):
            ni = (i + 1) % n_seg
            if flip:
                bm.faces.new((ring[ni], ring[i], vc))
            else:
                bm.faces.new((ring[i], ring[ni], vc))

    return make_obj(name, bm, mat, parent=parent, uv_scale=uv_scale, auto_smooth_deg=24.0)


def build_ranger_glb():
    clear_scene()
    mats = build_materials()

    root = bpy.data.objects.new("RangerRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # Separate parent for animated boarding ramp (pivoted at Three.js (0, 0.68, -8.98))
    ramp_root = bpy.data.objects.new("RangerRampRoot", None)
    bpy.context.scene.collection.objects.link(ramp_root)

    # Separate parent for retractable landing gear
    gear_root = bpy.data.objects.new("RangerGearRoot", None)
    bpy.context.scene.collection.objects.link(gear_root)

    # 1. Main High-Density Faceted Lifting-Body Hull with Physical Panel Seam Grooves (52 stations!)
    build_lofted_hull("HullMain", ranger_station, 52, mats["RangerHull"], root, uv_scale=0.14, add_panel_grooves=True)

    # 2. Integrated Dark TPS Ceramic Heat-Tile Lower Belly Shield & Wrap-Around Chine Armor Skirt
    def belly_station(t):
        p = ranger_station(t)
        return dict(
            z=p["z"],
            belly_w=p["belly_w"] * 0.99,
            belly_y=p["belly_y"] - 0.24,
            chine_w=p["chine_w"] * 1.015,
            chine_y=p["belly_y"] + 0.22,
            shoulder_w=p["chine_w"] * 0.992,
            shoulder_y=p["chine_y"] + 0.08,
            deck_w=p["belly_w"] * 0.85,
            deck_y=p["belly_y"] + 0.34,
            spine_w=p["belly_w"] * 0.45,
            spine_y=p["belly_y"] + 0.26,
        )
    build_lofted_hull("HullBellyTPS", belly_station, 52, mats["HeatTiles"], root, uv_scale=0.22)

    # 3. Sleek White-Over-Dark Twin-Intake Nose Prow (white ceramic upper nose hood overhanging twin dark intake scoops!)
    #    Matches reference image: white ceramic deck extends all the way to the prow; dark carbon wraps ONLY the chin & intake lips!
    add_box("NoseUpperHood", (2.56, 0.14, 1.55), (0.0, 0.99, 9.48), mats["RangerHull"], root, bevel=0.035, rot_t3=(0.06, 0, 0), uv_scale=0.22)
    add_box("NoseCenterBridge", (0.78, 0.22, 2.25), (0.0, 1.04, 8.95), mats["RangerHull"], root, bevel=0.035, rot_t3=(0.075, 0, 0), uv_scale=0.22)
    add_box("NoseCenterStripe", (0.36, 0.05, 1.95), (0.0, 1.15, 8.92), mats["RangerPanelDark"], root, bevel=0.015, rot_t3=(0.075, 0, 0), uv_scale=0.35)
    # Dark carbon-carbon thermal chin lip beneath the nose intakes
    add_box("NoseChinLip", (2.78, 0.14, 1.50), (0.0, 0.56, 9.52), mats["HeatTiles"], root, bevel=0.03, rot_t3=(-0.03, 0, 0), uv_scale=0.32)

    # Twin Squared Recessed Nose Intake / Forward Retro-Thruster Nacelles!
    for side in (-1, 1):
        nx = side * 0.84
        add_box(f"NoseIntakeTop_{side}", (0.94, 0.08, 1.10), (nx, 0.94, 9.72), mats["DarkAlloy"], root, bevel=0.02, rot_t3=(0.03, side * -0.06, 0))
        add_box(f"NoseIntakeBot_{side}", (0.98, 0.09, 1.18), (nx, 0.62, 9.72), mats["HeatTiles"], root, bevel=0.02, rot_t3=(0.01, side * -0.06, 0))
        add_box(f"NoseIntakeOut_{side}", (0.11, 0.40, 1.12), (side * 1.32, 0.78, 9.68), mats["DarkAlloy"], root, bevel=0.02, rot_t3=(0.0, side * -0.10, 0))
        add_box(f"NoseIntakeIn_{side}", (0.10, 0.38, 1.10), (side * 0.38, 0.78, 9.72), mats["DarkAlloy"], root, bevel=0.018)
        add_box(f"NoseIntakeCavity_{side}", (0.82, 0.28, 0.85), (nx, 0.78, 9.56), mats["SootBlack"], root, bevel=0.012)
        for vi in (-0.22, 0.0, 0.22):
            add_box(f"NoseIntakeVane_{side}_{vi:.2f}", (0.035, 0.25, 0.55), (nx + vi, 0.78, 9.78), mats["TitaniumAlloy"], root, bevel=0.006)
        # Side forward RCS thruster blister + nozzle cluster
        add_box(f"RCS_NosePod_{side}", (0.30, 0.16, 1.05), (side * 1.72, 0.88, 7.75), mats["DarkAlloy"], root, bevel=0.025, rot_t3=(0.04, side * -0.18, side * -0.14))
        for nz in (7.45, 7.95):
            add_cyl(f"RCS_Noz_{side}_{nz:.1f}", 0.044, 0.058, 0.10, (side * 1.86, 0.90, nz), mats["SootBlack"], root, segs=12, axis='x', bevel=0.005)
        add_cyl(f"RCS_Top_{side}", 0.042, 0.054, 0.07, (side * 0.96, 1.24, 7.25), mats["SootBlack"], root, segs=12, axis='y', bevel=0.005)

    # 4. SIGNATURE REFERENCE FEATURE: Hull-Conforming Diagonal Dark Cheek Frame / Aft Side Intake Rib!
    #    Strictly hugs the lofted flank & shoulder facets (ZERO sticking-out horns!)
    for side in (-1, 1):
        # Swept diagonal dark structural cheek rib running flush from lower aft chine up to aft shoulder!
        add_hull_strip(
            f"CheekDiagRib_{side}",
            [(0.18, side * 0.96), (0.14, side * 0.56), (0.10, side * 0.14)],
            half_width_t=0.22, lift_out=0.075, surface="cheek", mat=mats["DarkAlloy"], parent=root
        )
        # Upper aft horizontal shoulder frame strip connecting cleanly into transom
        add_hull_strip(
            f"CheekTopBridge_{side}",
            [(0.02, side * 0.12), (0.10, side * 0.12), (0.20, side * 0.12)],
            half_width_t=0.18, lift_out=0.068, surface="cheek", mat=mats["DarkAlloy"], parent=root
        )
        # Recessed aft cheek dark intake panel behind the diagonal rib
        add_flush_quad_panel(
            f"CheekAftIntakeWell_{side}", 0.03, 0.13,
            side * 0.20 if side > 0 else side * 0.86,
            side * 0.86 if side > 0 else side * 0.20,
            "cheek", 0.075, mats["SootBlack"], mats["DarkAlloy"], root, bevel_w=0.10, inset_depth=0.035
        )
        # Upper dorsal radiator louver bank
        for k in range(5):
            add_box(
                f"AftLouverFrame_{side}_{k}",
                (0.94, 0.06, 0.34),
                (side * 1.98, 2.48, -3.5 - k * 0.72),
                mats["DarkAlloy"],
                root,
                bevel=0.012,
                rot_t3=(0.0, 0.0, side * -0.22),
            )
            add_box(
                f"AftLouverSlat_{side}_{k}",
                (0.82, 0.03, 0.14),
                (side * 1.98, 2.51, -3.5 - k * 0.72),
                mats["TitaniumAlloy"],
                root,
                bevel=0.006,
                rot_t3=(0.35, 0.0, side * -0.22),
            )

        add_box(f"DorsalRail_{side}", (0.14, 0.09, 7.2), (side * 1.15, 2.60, -3.35), mats["DarkAlloy"], root, bevel=0.02, rot_t3=(0.02, 0, 0))
        add_box(f"SideRubStrake_{side}", (0.14, 0.11, 11.2), (side * 3.92, 0.84, -2.0), mats["DarkAlloy"], root, bevel=0.024, rot_t3=(0, side * -0.09, 0))
        # Physical raised weathered skin panel patches on mid-flank
        fa, fb = (side * 0.24, side * 0.72) if side > 0 else (side * 0.72, side * 0.24)
        add_flush_quad_panel(
            f"MidFlankHatch_{side}", 0.34, 0.48, fa, fb, "cheek",
            0.068, mats["RangerPanelDark"], mats["DarkAlloy"], root, bevel_w=0.08, inset_depth=0.022
        )
        add_flush_quad_panel(
            f"FwdFlankVent_{side}", 0.72, 0.82, fa, fb, "cheek",
            0.068, mats["SootBlack"], mats["DarkAlloy"], root, bevel_w=0.11, inset_depth=0.030
        )

    # 5. Swept Delta Wings with Beveled Control Elevons, TPS Leading Edge & Wingtip RCS Thruster Pods
    for side in (-1, 1):
        w_bm = bmesh.new()
        root_pts = [
            t3(side * 3.22, 0.86, -3.85),
            t3(side * 3.22, 1.10, -5.20),
            t3(side * 3.22, 1.04, -8.35),
            t3(side * 3.22, 0.74, -8.35),
            t3(side * 3.22, 0.70, -5.20),
        ]
        tip_pts = [
            t3(side * 5.05, 0.72, -7.45),
            t3(side * 5.05, 0.86, -7.85),
            t3(side * 5.05, 0.82, -8.45),
            t3(side * 5.05, 0.66, -8.45),
            t3(side * 5.05, 0.64, -7.85),
        ]
        rv = [w_bm.verts.new(p) for p in root_pts]
        tv = [w_bm.verts.new(p) for p in tip_pts]
        for i in range(len(rv)):
            ni = (i + 1) % len(rv)
            w_bm.faces.new((rv[i], rv[ni], tv[ni], tv[i]))
        w_bm.faces.new(tv)
        w_bm.faces.new(list(reversed(rv)))
        bmesh.ops.bevel(w_bm, geom=list(w_bm.edges), offset=0.025, segments=2, affect='EDGES', clamp_overlap=True)
        make_obj(f"Wing_{side}", w_bm, mats["RangerHull"], parent=root, uv_scale=0.18, auto_smooth_deg=30.0)

        add_box(f"WingLE_{side}", (0.26, 0.24, 4.18), (side * 4.10, 0.84, -5.66), mats["HeatTiles"], root, bevel=0.04, rot_t3=(0.03, side * -0.46, side * -0.08))
        add_box(f"Elevon_{side}", (1.58, 0.14, 0.48), (side * 4.12, 0.76, -8.56), mats["RangerPanelDark"], root, bevel=0.02, rot_t3=(0.06, 0, side * -0.08))
        for ax in (3.62, 4.52):
            add_box(f"ActuatorFairing_{side}_{ax:.1f}", (0.14, 0.18, 0.65), (side * ax, 0.72, -8.15), mats["DarkAlloy"], root, bevel=0.025)

        add_box(f"WingPod_{side}", (0.36, 0.28, 1.58), (side * 5.06, 0.75, -7.88), mats["DarkAlloy"], root, bevel=0.045)
        add_cyl(f"WingRCSUp_{side}", 0.042, 0.052, 0.10, (side * 5.06, 0.92, -7.65), mats["TitaniumAlloy"], root, segs=12, axis='y')
        add_cyl(f"WingRCSDn_{side}", 0.042, 0.052, 0.10, (side * 5.06, 0.58, -7.65), mats["TitaniumAlloy"], root, segs=12, axis='y')
        add_box(f"NavLight_{side}", (0.08, 0.08, 0.16), (side * 5.24, 0.76, -8.12), mats["NavRed"] if side < 0 else mats["NavGreen"], root, bevel=0.02)

    # 6. Dorsal Spine Fairing, Endurance Docking Ring Collar, Comms Blades & Beacon Mast
    add_box("DorsalSpine", (1.42, 0.26, 6.4), (0, 2.66, -4.55), mats["RangerHull"], root, bevel=0.06, uv_scale=0.16)
    add_box("DorsalSpineCap", (0.86, 0.12, 5.5), (0, 2.82, -4.65), mats["RangerPanelDark"], root, bevel=0.035, uv_scale=0.22)

    add_cyl("DockRingOuter", 0.98, 0.88, 0.18, (0, 2.90, -3.40), mats["TitaniumAlloy"], root, segs=32, axis='y', bevel=0.022)
    add_cyl("DockRingInner", 0.64, 0.64, 0.22, (0, 2.92, -3.40), mats["DarkAlloy"], root, segs=28, axis='y', bevel=0.012)
    add_cyl("DockHatchCenter", 0.52, 0.54, 0.12, (0, 2.99, -3.40), mats["RangerPanelDark"], root, segs=24, axis='y', bevel=0.015)
    for pi in range(3):
        ang = pi * (math.pi * 2.0 / 3.0) + 0.5
        px = math.cos(ang) * 0.74
        pz = -3.40 + math.sin(ang) * 0.74
        add_box(f"DockPetal_{pi}", (0.26, 0.14, 0.08), (px, 3.04, pz), mats["TitaniumAlloy"], root, bevel=0.012, rot_t3=(0.25, -ang, 0))
    for bi in range(12):
        ang = bi * (math.pi * 2.0 / 12.0)
        add_cyl(f"DockBolt_{bi}", 0.024, 0.024, 0.05, (math.cos(ang) * 0.84, 3.00, -3.40 + math.sin(ang) * 0.84), mats["DarkAlloy"], root, segs=8, axis='y', bevel=0.004)

    add_cyl("BeaconBase", 0.22, 0.16, 0.18, (0, 2.94, -6.50), mats["DarkAlloy"], root, segs=16, axis='y', bevel=0.015)
    add_box("CommsBlade1", (0.04, 0.38, 0.26), (-0.42, 3.06, -7.15), mats["TitaniumAlloy"], root, bevel=0.008, rot_t3=(-0.22, 0, 0))
    add_cyl("CommsWhip", 0.022, 0.011, 1.38, (-0.62, 3.56, -7.08), mats["TitaniumAlloy"], root, segs=8, axis='y', bevel=0.002, rot_t3=(-0.16, 0, 0))

    # 7. FLUSH RECESSED MULTI-PANE COCKPIT WINDOWS (each pane stays strictly on a single planar hull facet!)
    #    Matches the reference image: twin forward sloping main windscreens + overhead roof observation windows
    #    + outer angled brow windows + side cheek quarter-windows — ALL crisp glossy dark glass!
    for side in (-1, 1):
        # Inner central flat-deck facet is |x_frac| in [0.0..0.45]; outer sloped deck facet is [0.45..1.00]
        def ordered(a, b):
            return (a, b) if a < b else (b, a)

        # Row 1 (Forward): Twin primary pilot/copilot windscreens on central sloped nose deck (t=0.62..0.77)
        c0, c1 = ordered(side * 0.06, side * 0.43)
        add_flush_quad_panel(
            f"CockpitMainWindscreen_{side}", 0.62, 0.77, c0, c1, "deck",
            0.120, mats["CanopyGlass"], mats["DarkAlloy"], root,
            bevel_w=0.11, inset_depth=0.055, is_window=True, backing_mat=mats["SootBlack"]
        )
        # Row 1 (Outer): Outer angled forward cockpit brow windows on sloped outer deck facet (t=0.61..0.75)
        o0, o1 = ordered(side * 0.49, side * 0.94)
        add_flush_quad_panel(
            f"CockpitOuterFrontWindow_{side}", 0.61, 0.75, o0, o1, "deck",
            0.120, mats["CanopyGlass"], mats["DarkAlloy"], root,
            bevel_w=0.11, inset_depth=0.055, is_window=True, backing_mat=mats["SootBlack"]
        )
        # Row 2 (Mid/Roof): Twin upper overhead cockpit skylight windows (t=0.46..0.59)
        add_flush_quad_panel(
            f"CockpitRoofWindow_{side}", 0.46, 0.59, c0, c1, "deck",
            0.115, mats["CanopyGlass"], mats["DarkAlloy"], root,
            bevel_w=0.12, inset_depth=0.052, is_window=True, backing_mat=mats["SootBlack"]
        )
        # Row 2 (Outer): Outer mid-cockpit observation windows on sloped outer deck facet (t=0.47..0.58)
        add_flush_quad_panel(
            f"CockpitOuterMidWindow_{side}", 0.47, 0.58, o0, o1, "deck",
            0.115, mats["CanopyGlass"], mats["DarkAlloy"], root,
            bevel_w=0.12, inset_depth=0.052, is_window=True, backing_mat=mats["SootBlack"]
        )
        # Side shoulder cheek multi-pane quarter-windows (sloped side flank, matching reference!)
        sa, sb = ordered(side * 0.08, side * 0.56)
        add_flush_quad_panel(
            f"CockpitSideFrontWindow_{side}", 0.60, 0.73, sa, sb, "cheek",
            0.105, mats["CanopyGlass"], mats["DarkAlloy"], root,
            bevel_w=0.12, inset_depth=0.052, is_window=True, backing_mat=mats["SootBlack"]
        )
        add_flush_quad_panel(
            f"CockpitSideMidWindow_{side}", 0.46, 0.57, sa, sb * 0.94, "cheek",
            0.105, mats["CanopyGlass"], mats["DarkAlloy"], root,
            bevel_w=0.13, inset_depth=0.050, is_window=True, backing_mat=mats["SootBlack"]
        )

    # Subtle glowing MFD status indicator strips recessed cleanly along front cockpit brow (no hull poke-through!)
    for sx in (-0.36, 0.36):
        add_box(f"MFDScreen_{sx:.1f}", (0.28, 0.025, 0.08), (sx, 1.82, 4.95), mats["CockpitScreen"], root, bevel=0.004, rot_t3=(0.24, 0, 0))

    # Forward Nose Landing Floodlight Housings tucked cleanly beside the twin intakes
    for side in (-1, 1):
        add_box(f"FloodHousing_{side}", (0.30, 0.14, 0.22), (side * 1.44, 0.64, 9.25), mats["DarkAlloy"], root, bevel=0.025, rot_t3=(0, side * -0.18, 0))
        add_box(f"FloodLens_{side}", (0.22, 0.08, 0.06), (side * 1.46, 0.64, 9.36), mats["FloodLamp"], root, bevel=0.01, rot_t3=(0, side * -0.18, 0))

    # 8. Detailed Weathered Rear Transom Bulkhead, Recessed Twin Linear Aerospike Engines & Aft Airlock Vestibule
    aft = ranger_station(0.0)
    t_bm = bmesh.new()
    transom_pts = [
        t3(-aft["belly_w"], aft["belly_y"], -8.30),
        t3(aft["belly_w"], aft["belly_y"], -8.30),
        t3(aft["chine_w"], aft["chine_y"], -8.30),
        t3(aft["shoulder_w"], aft["shoulder_y"], -8.30),
        t3(aft["deck_w"], aft["deck_y"], -8.30),
        t3(aft["spine_w"], aft["spine_y"], -8.30),
        t3(-aft["spine_w"], aft["spine_y"], -8.30),
        t3(-aft["deck_w"], aft["deck_y"], -8.30),
        t3(-aft["shoulder_w"], aft["shoulder_y"], -8.30),
        t3(-aft["chine_w"], aft["chine_y"], -8.30),
    ]
    f_verts = [t_bm.verts.new(p) for p in transom_pts]
    f_face = t_bm.faces.new(f_verts)
    ret = bmesh.ops.extrude_face_region(t_bm, geom=[f_face])
    ext_verts = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(t_bm, vec=Vector((0, 0.42, 0)), verts=ext_verts)
    bmesh.ops.bevel(t_bm, geom=list(t_bm.edges), offset=0.05, segments=2, affect='EDGES', clamp_overlap=True)
    make_obj("RearTransom", t_bm, mats["DarkAlloy"], parent=root, uv_scale=0.25, auto_smooth_deg=35.0)

    for side in (-1, 1):
        add_box(f"TransomRibOuter_{side}", (0.12, 1.54, 0.16), (side * 2.86, 1.28, -8.74), mats["TitaniumAlloy"], root, bevel=0.02)
        add_box(f"TransomHatch_{side}", (1.12, 0.42, 0.12), (side * 1.76, 2.04, -8.72), mats["RangerPanelDark"], root, bevel=0.025)
        add_box(f"TransomLatch_{side}", (0.24, 0.08, 0.16), (side * 1.76, 2.04, -8.76), mats["TitaniumAlloy"], root, bevel=0.01)
        add_box(f"TransomHazard_{side}", (0.68, 0.07, 0.06), (side * 1.76, 1.78, -8.76), mats["HazardYellow"], root, bevel=0.008)
        add_tube(f"AftPipe_{side}", [
            (side * 1.12, 1.88, -8.74),
            (side * 1.76, 1.82, -8.82),
            (side * 2.48, 1.84, -8.74),
        ], 0.032, mats["CopperAlloy"], root, segs=10)

        cx = side * 1.76
        cy = 1.24
        cz = -8.78
        add_box(f"EngCowlTop_{side}", (1.82, 0.16, 0.96), (cx, cy + 0.42, cz - 0.30), mats["HeatBluedAlloy"], root, bevel=0.03)
        add_box(f"EngCowlBot_{side}", (1.82, 0.16, 0.96), (cx, cy - 0.38, cz - 0.30), mats["HeatBluedAlloy"], root, bevel=0.03)
        for ex in (-0.86, 0.86):
            add_box(f"EngCheek_{side}_{ex:.1f}", (0.16, 0.90, 0.96), (cx + ex, cy + 0.02, cz - 0.30), mats["HeatBluedAlloy"], root, bevel=0.03)
            add_cyl(f"EngActuator_{side}_{ex:.1f}", 0.045, 0.045, 0.72, (cx + ex * 0.92, cy + 0.48, cz - 0.24), mats["ChromePiston"], root, segs=12, axis='z', bevel=0.006)

        add_box(f"EngThroat_{side}", (1.56, 0.68, 0.62), (cx, cy + 0.02, cz - 0.12), mats["SootBlack"], root, bevel=0.02)

        sp_bm = bmesh.new()
        w_half = 0.74
        p0 = [t3(cx - w_half, cy - 0.16, cz - 0.08), t3(cx + w_half, cy - 0.16, cz - 0.08),
              t3(cx + w_half, cy + 0.20, cz - 0.08), t3(cx - w_half, cy + 0.20, cz - 0.08)]
        p1 = [t3(cx - w_half * 0.96, cy - 0.03, cz - 0.82), t3(cx + w_half * 0.96, cy - 0.03, cz - 0.82),
              t3(cx + w_half * 0.96, cy + 0.07, cz - 0.82), t3(cx - w_half * 0.96, cy + 0.07, cz - 0.82)]
        v0 = [sp_bm.verts.new(p) for p in p0]
        v1 = [sp_bm.verts.new(p) for p in p1]
        for i in range(4):
            ni = (i + 1) % 4
            sp_bm.faces.new((v0[i], v0[ni], v1[ni], v1[i]))
        sp_bm.faces.new(v1)
        sp_bm.faces.new(list(reversed(v0)))
        bmesh.ops.bevel(sp_bm, geom=list(sp_bm.edges), offset=0.018, segments=2, affect='EDGES', clamp_overlap=True)
        make_obj(f"AerospikeRamp_{side}", sp_bm, mats["TitaniumAlloy"], parent=root, uv_scale=0.6, auto_smooth_deg=35.0)

        for vi in range(-3, 4):
            add_box(f"EngVane_{side}_{vi}", (0.032, 0.62, 0.36), (cx + vi * 0.22, cy + 0.02, cz - 0.56), mats["DarkAlloy"], root, bevel=0.006)
        for ry in (-0.22, 0.26):
            add_cyl(f"EngInjector_{side}_{ry:.2f}", 0.048, 0.048, 1.50, (cx, cy + ry, cz - 0.40), mats["CopperAlloy"], root, segs=12, axis='x', bevel=0.008)

    # Recessed Aft Airlock Vestibule
    add_box("AirlockHeader", (1.72, 0.26, 0.68), (0, 2.00, -8.72), mats["DarkAlloy"], root, bevel=0.035)
    add_box("AirlockThreshold", (1.72, 0.22, 0.68), (0, 0.56, -8.72), mats["TitaniumAlloy"], root, bevel=0.03)
    add_box("AirlockBackWall", (1.52, 1.42, 0.14), (0, 1.26, -8.36), mats["SootBlack"], root, bevel=0.02)
    for sx in (-0.76, 0.76):
        add_box(f"AirlockWall_{sx:.2f}", (0.16, 1.42, 0.96), (sx, 1.26, -8.74), mats["DarkAlloy"], root, bevel=0.02)
        add_box(f"AirlockHandrail_{sx:.2f}", (0.04, 0.04, 0.76), (sx * 0.84, 1.22, -8.76), mats["HazardYellow"], root, bevel=0.008)
    add_box("AirlockCeiling", (1.56, 0.14, 0.96), (0, 1.92, -8.74), mats["DarkAlloy"], root, bevel=0.02)
    add_box("AirlockFloor", (1.56, 0.14, 0.96), (0, 0.62, -8.74), mats["TitaniumAlloy"], root, bevel=0.02)
    for r in range(3):
        add_box(f"AirlockRib_{r}", (1.44, 0.07, 0.09), (0, 1.82, -8.46 - r * 0.28), mats["TitaniumAlloy"], root, bevel=0.012)
    add_box("AirlockLightBar", (0.82, 0.035, 0.16), (0, 1.84, -8.72), mats["WarmCabinLight"], root, bevel=0.006)

    # 9. Detailed Boarding Ramp (local pivot space at Three.js (0,0,0), mounted at (0, 0.68, -8.98))
    add_box("RampDeck", (1.44, 0.11, 3.88), (0, 0.0, -1.92), mats["TitaniumAlloy"], ramp_root, bevel=0.022, uv_scale=0.5)
    for s in (-0.70, 0.70):
        add_box(f"RampSideBeam_{s:.1f}", (0.09, 0.24, 3.92), (s, 0.12, -1.92), mats["DarkAlloy"], ramp_root, bevel=0.02)
        add_box(f"RampRailTop_{s:.1f}", (0.04, 0.04, 3.65), (s, 0.42, -1.92), mats["TitaniumAlloy"], ramp_root, bevel=0.008)
        for post_z in (-0.35, -1.40, -2.45, -3.50):
            add_cyl(f"RampPost_{s:.1f}_{post_z:.1f}", 0.018, 0.018, 0.34, (s, 0.26, post_z), mats["TitaniumAlloy"], ramp_root, segs=8, axis='y', bevel=0.002)
        add_cyl(f"RampHydBody_{s:.1f}", 0.048, 0.048, 0.78, (s, 0.64, -0.52), mats["DarkAlloy"], ramp_root, segs=12, axis='y', bevel=0.008, rot_t3=(0.68, 0, 0))
        add_cyl(f"RampHydRod_{s:.1f}", 0.028, 0.028, 0.85, (s, 0.36, -0.96), mats["ChromePiston"], ramp_root, segs=12, axis='y', bevel=0.004, rot_t3=(0.68, 0, 0))
    for ti in range(10):
        add_box(f"RampTread_{ti}", (1.24, 0.045, 0.14), (0, 0.068, -0.28 - ti * 0.36), mats["DarkAlloy"], ramp_root, bevel=0.008)
        add_box(f"RampTreadGrip_{ti}", (1.18, 0.018, 0.04), (0, 0.092, -0.28 - ti * 0.36), mats["HazardYellow"] if ti in (0, 9) else mats["SootBlack"], ramp_root, bevel=0.004)

    # 10. INDUSTRIAL WIDE-STANCE ANGLED A-FRAME LANDING STRUTS + ELONGATED LANDING SKIDS!
    #     (Matches the reference image's iconic ski-like landing runners standing in shallow water!)
    skid_configs = [
        # (side, x_hull, z_center, skid_len)
        (-1, -2.15,  4.4, 3.1),
        ( 1,  2.15,  4.4, 3.1),
        (-1, -2.85, -4.4, 3.6),
        ( 1,  2.85, -4.4, 3.6),
    ]
    for idx, (sgn, hx, hz, slen) in enumerate(skid_configs):
        skid_x = hx + sgn * 0.62
        skid_y = -0.64  # sits cleanly on seabed / shallow water surface!
        # Open landing gear bay door
        add_box(f"GearDoor_{idx}", (0.62, 0.07, 1.18), (hx - sgn * 0.28, 0.06, hz), mats["HeatTiles"], gear_root, bevel=0.018, rot_t3=(0, 0, sgn * 0.94))
        # Twin angled A-frame forged struts connecting hull hardpoints down to front & rear of skid
        for dz_sign in (-1.0, 1.0):
            p_top = Vector((hx, 0.22, hz + dz_sign * 0.48))
            p_bot = Vector((skid_x, skid_y + 0.10, hz + dz_sign * (slen * 0.32)))
            add_tube(f"GearStrut_{idx}_{dz_sign:.0f}", [p_top, p_bot], 0.088, mats["DarkAlloy"], gear_root, segs=12)
            # Inner chrome shock-absorber piston parallel to main strut
            p_mid = p_top.lerp(p_bot, 0.52)
            add_tube(f"GearPiston_{idx}_{dz_sign:.0f}", [p_mid, p_bot + Vector((0, 0.04, 0))], 0.052, mats["ChromePiston"], gear_root, segs=12)
        # Diagonal inward stabilizer cross-brace connecting lower skid back up to inner belly keel
        add_tube(f"GearBraceIn_{idx}", [
            (hx - sgn * 0.68, 0.12, hz),
            (skid_x - sgn * 0.06, skid_y + 0.12, hz),
        ], 0.056, mats["TitaniumAlloy"], gear_root, segs=10)
        # Elongated heavy beveled landing skid runner with upturned front/rear ski tips!
        add_box(f"GearSkidMain_{idx}", (0.44, 0.13, slen), (skid_x, skid_y, hz), mats["DarkAlloy"], gear_root, bevel=0.024)
        add_box(f"GearSkidRail_{idx}", (0.24, 0.11, slen * 0.82), (skid_x, skid_y + 0.10, hz), mats["TitaniumAlloy"], gear_root, bevel=0.018)
        for tip_s in (-1.0, 1.0):
            add_box(
                f"GearSkidTip_{idx}_{tip_s:.0f}",
                (0.42, 0.10, 0.56),
                (skid_x, skid_y + 0.08, hz + tip_s * (slen * 0.5 + 0.20)),
                mats["DarkAlloy"],
                gear_root,
                bevel=0.02,
                rot_t3=(tip_s * -0.34, 0, 0),
            )

    # Merge static children by material inside each root for minimal draw calls
    join_children_by_material(root, "Ranger")
    join_children_by_material(ramp_root, "RangerRamp")
    join_children_by_material(gear_root, "RangerGear")

    # Bake BVHTree Raycast Ambient Occlusion + Reentry Scorch + Panel Grime into COLOR_0!
    all_meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    bpy.context.view_layer.update()
    bake_bvh_ao_and_weathering(all_meshes, max_dist=1.45, mode="ranger")

    tris = sum(max(0, len(p.vertices) - 2) for o in all_meshes for p in o.data.polygons)
    out_path = os.path.join(OUT_DIR, "ranger.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
    )
    print(f"[RANGER] tris={tris} -> {out_path} ({os.path.getsize(out_path)} bytes)")


# ===========================================================================
# 2. FIVE INTRICATE AEROSPACE SALVAGE MODULES (`public/models/salvage_parts.glb`)
# ===========================================================================

def build_salvage_parts_glb():
    clear_scene()
    mats = build_materials()

    # --- A. Plasma Igniter Core (`Salvage_igniter`) ---
    ig = bpy.data.objects.new("Salvage_igniter", None)
    bpy.context.scene.collection.objects.link(ig)
    add_cyl("Ig_Core", 0.20, 0.20, 0.82, (0, 0, 0), mats["DarkAlloy"], ig, segs=24, axis='x', bevel=0.015)
    add_cyl("Ig_PlasmaTube", 0.12, 0.12, 0.86, (0, 0, 0), mats["GlowOrange"], ig, segs=18, axis='x', bevel=0.008)
    for i in range(-2, 3):
        # Precision copper induction coils
        bm_t = bmesh.new()
        bmesh.ops.create_circle(bm_t, cap_ends=False, radius=0.026, segments=10)
        # Spin around X axis by placing cross-section at y=0.215
        for v in bm_t.verts:
            v.co = Vector((v.co.x + i * 0.135, v.co.y + 0.215, 0))
        bmesh.ops.spin(bm_t, geom=list(bm_t.verts) + list(bm_t.edges), cent=(i * 0.135, 0, 0), axis=(1, 0, 0), angle=math.pi * 2.0, steps=24, use_merge=True)
        make_obj(f"Ig_Coil_{i}", bm_t, mats["CopperAlloy"], parent=ig, uv_scale=2.0, auto_smooth_deg=55.0)
    # Bolted octagonal end flanges + aperture cross-vanes + tubular armored protective cage & carry handles
    for s in (-1, 1):
        add_cyl(f"Ig_Flange_{s}", 0.25, 0.25, 0.08, (s * 0.42, 0, 0), mats["TitaniumAlloy"], ig, segs=8, axis='x', bevel=0.012)
        add_cyl(f"Ig_Aperture_{s}", 0.14, 0.15, 0.05, (s * 0.46, 0, 0), mats["SootBlack"], ig, segs=16, axis='x', bevel=0.006)
        add_box(f"Ig_VaneH_{s}", (0.04, 0.025, 0.26), (s * 0.47, 0, 0), mats["TitaniumAlloy"], ig, bevel=0.004)
        add_box(f"Ig_VaneV_{s}", (0.04, 0.26, 0.025), (s * 0.47, 0, 0), mats["TitaniumAlloy"], ig, bevel=0.004)
        add_box(f"Ig_HandlePostA_{s}", (0.035, 0.10, 0.035), (s * 0.42, 0.24, 0.14), mats["DarkAlloy"], ig, bevel=0.006)
        add_box(f"Ig_HandlePostB_{s}", (0.035, 0.10, 0.035), (s * 0.42, 0.24, -0.14), mats["DarkAlloy"], ig, bevel=0.006)
        add_cyl(f"Ig_HandleBar_{s}", 0.018, 0.018, 0.34, (s * 0.42, 0.29, 0), mats["HazardYellow"], ig, segs=10, axis='z', bevel=0.004)
    for ang_deg in (45, 135, 225, 315):
        a = math.radians(ang_deg)
        add_cyl(f"Ig_CageBar_{ang_deg}", 0.016, 0.016, 0.86, (0, math.sin(a) * 0.25, math.cos(a) * 0.25), mats["TitaniumAlloy"], ig, segs=8, axis='x', bevel=0.002)
    join_children_by_material(ig, "Salvage_igniter")

    # --- B. Cryo-Coolant Manifold (`Salvage_coolant`) ---
    cl = bpy.data.objects.new("Salvage_coolant", None)
    bpy.context.scene.collection.objects.link(cl)
    for sz in (-0.19, 0.19):
        add_cyl(f"Cl_Tank_{sz:.2f}", 0.135, 0.135, 0.56, (0, 0, sz), mats["TitaniumAlloy"], cl, segs=24, axis='x', bevel=0.025)
        for sx in (-0.30, 0.30):
            bm_d = bmesh.new()
            bmesh.ops.create_uvsphere(bm_d, u_segments=18, v_segments=12, radius=0.132)
            bmesh.ops.scale(bm_d, vec=Vector((0.75, 1.0, 1.0)), verts=bm_d.verts)
            dome = make_obj(f"Cl_Dome_{sz:.2f}_{sx:.2f}", bm_d, mats["TitaniumAlloy"], None, uv_scale=1.5, auto_smooth_deg=60.0)
            dome.location = t3(sx, 0, sz)
            apply_xform(dome)
            dome.parent = cl
        add_cyl(f"Cl_CryoRing_{sz:.2f}", 0.144, 0.144, 0.09, (0, 0, sz), mats["GlowCyan"], cl, segs=24, axis='x', bevel=0.008)
        for rx in (-0.18, 0.18):
            add_cyl(f"Cl_Clamp_{sz:.2f}_{rx:.2f}", 0.146, 0.146, 0.045, (rx, 0, sz), mats["DarkAlloy"], cl, segs=20, axis='x', bevel=0.006)
    # Central manifold valve block + braided crossover cryo lines + pressure gauge
    add_box("Cl_Manifold", (0.18, 0.22, 0.46), (0.34, 0.04, 0), mats["DarkAlloy"], cl, bevel=0.02)
    add_cyl("Cl_ValveWheel", 0.075, 0.075, 0.025, (0.34, 0.18, 0), mats["AccentOrange"], cl, segs=12, axis='y', bevel=0.005)
    add_tube("Cl_HoseTop", [(-0.22, 0.14, -0.19), (0.0, 0.20, 0.0), (0.28, 0.12, 0.19)], 0.022, mats["ChromePiston"], cl, segs=10)
    for fx in (-0.28, 0.28):
        add_box(f"Cl_Cradle_{fx:.2f}", (0.08, 0.30, 0.66), (fx, -0.02, 0), mats["DarkAlloy"], cl, bevel=0.015)
    join_children_by_material(cl, "Salvage_coolant")

    # --- C. Shielded Fusion Fuel Cell (`Salvage_fuel_cell`) ---
    fc = bpy.data.objects.new("Salvage_fuel_cell", None)
    bpy.context.scene.collection.objects.link(fc)
    add_cyl("Fc_HexBody", 0.32, 0.32, 0.58, (0, 0, 0), mats["DarkAlloy"], fc, segs=6, axis='z', bevel=0.028)
    for fz in (-0.26, 0.0, 0.26):
        add_cyl(f"Fc_Fin_{fz:.2f}", 0.355, 0.355, 0.065, (0, 0, fz), mats["TitaniumAlloy"], fc, segs=6, axis='z', bevel=0.014)
    add_cyl("Fc_CoreGlow", 0.17, 0.17, 0.68, (0, 0, 0), mats["GlowAmber"], fc, segs=18, axis='z', bevel=0.01)
    for s in (-1, 1):
        add_cyl(f"Fc_CapRing_{s}", 0.22, 0.24, 0.06, (0, 0, s * 0.33), mats["TitaniumAlloy"], fc, segs=16, axis='z', bevel=0.008)
        add_box(f"Fc_BailHandle_{s}", (0.48, 0.055, 0.07), (0, 0.35, s * 0.20), mats["HazardYellow"], fc, bevel=0.012)
        for hx in (-0.22, 0.22):
            add_box(f"Fc_BailArm_{s}_{hx:.2f}", (0.045, 0.14, 0.055), (hx, 0.28, s * 0.20), mats["DarkAlloy"], fc, bevel=0.008)
    join_children_by_material(fc, "Salvage_fuel_cell")

    # --- D. Inertial Avionics Gyro (`Salvage_avionics`) ---
    av = bpy.data.objects.new("Salvage_avionics", None)
    bpy.context.scene.collection.objects.link(av)
    add_box("Av_KaptonCore", (0.74, 0.42, 0.54), (0, 0, 0), mats["KaptonFoil"], av, bevel=0.035, uv_scale=1.6)
    # Exoskeleton machined aluminum protective corner rails
    for sx in (-0.37, 0.37):
        for sy in (-0.20, 0.20):
            add_box(f"Av_RailZ_{sx:.2f}_{sy:.2f}", (0.055, 0.055, 0.58), (sx, sy, 0), mats["TitaniumAlloy"], av, bevel=0.01)
    for sz in (-0.27, 0.27):
        add_box(f"Av_FrameTop_{sz:.2f}", (0.78, 0.055, 0.055), (0, 0.20, sz), mats["TitaniumAlloy"], av, bevel=0.01)
        add_box(f"Av_FrameBot_{sz:.2f}", (0.78, 0.055, 0.055), (0, -0.20, sz), mats["TitaniumAlloy"], av, bevel=0.01)
    # Recessed star-tracker optical barrel & emerald lens
    add_cyl("Av_LensHood", 0.17, 0.19, 0.18, (0, 0.02, 0.30), mats["DarkAlloy"], av, segs=22, axis='z', bevel=0.014)
    add_cyl("Av_LensRing", 0.14, 0.14, 0.05, (0, 0.02, 0.38), mats["TitaniumAlloy"], av, segs=22, axis='z', bevel=0.006)
    bm_l = bmesh.new()
    bmesh.ops.create_uvsphere(bm_l, u_segments=18, v_segments=12, radius=0.115)
    lens = make_obj("Av_Lens", bm_l, mats["GlowEmerald"], None, uv_scale=2.0, auto_smooth_deg=60.0)
    lens.location = t3(0, 0.02, 0.34)
    apply_xform(lens)
    lens.parent = av
    add_cyl("Av_AntBase", 0.04, 0.05, 0.08, (0.28, 0.24, -0.14), mats["DarkAlloy"], av, segs=12, axis='y', bevel=0.006)
    add_cyl("Av_AntWhip", 0.016, 0.009, 0.42, (0.28, 0.44, -0.14), mats["TitaniumAlloy"], av, segs=8, axis='y', bevel=0.002)
    join_children_by_material(av, "Salvage_avionics")

    # --- E. High-Voltage Ignition Bus Relay (`Salvage_relay`) ---
    rl = bpy.data.objects.new("Salvage_relay", None)
    bpy.context.scene.collection.objects.link(rl)
    add_box("Rl_Chassis", (0.82, 0.34, 0.56), (0, 0, 0), mats["DarkAlloy"], rl, bevel=0.028)
    for fi in range(-4, 5):
        add_box(f"Rl_Heatsink_{fi}", (0.032, 0.44, 0.48), (fi * 0.088, 0.06, 0), mats["TitaniumAlloy"], rl, bevel=0.006)
    add_box("Rl_BusbarA", (0.76, 0.065, 0.08), (0, 0.25, 0.22), mats["CopperAlloy"], rl, bevel=0.01)
    add_box("Rl_BusbarB", (0.76, 0.055, 0.06), (0, 0.24, -0.16), mats["CopperAlloy"], rl, bevel=0.008)
    for bx in (-0.30, 0.0, 0.30):
        add_cyl(f"Rl_Insulator_{bx:.1f}", 0.042, 0.048, 0.12, (bx, 0.20, 0.22), mats["RangerHull"], rl, segs=12, axis='y', bevel=0.008)
    add_box("Rl_FaultBar", (0.46, 0.06, 0.055), (0, 0.19, -0.28), mats["GlowCoral"], rl, bevel=0.008)
    join_children_by_material(rl, "Salvage_relay")

    # --- F. Chamfered Aerospace Recovery Transit Skid (`Salvage_Skid`) ---
    sk = bpy.data.objects.new("Salvage_Skid", None)
    bpy.context.scene.collection.objects.link(sk)
    s_bm = bmesh.new()
    hw, hd, ch = 0.62, 0.48, 0.15
    oct_pts = [
        t3(-hw + ch, 0.0, -hd), t3(hw - ch, 0.0, -hd),
        t3(hw, 0.0, -hd + ch), t3(hw, 0.0, hd - ch),
        t3(hw - ch, 0.0, hd), t3(-hw + ch, 0.0, hd),
        t3(-hw, 0.0, hd - ch), t3(-hw, 0.0, -hd + ch),
    ]
    sv = [s_bm.verts.new(p) for p in oct_pts]
    sf = s_bm.faces.new(sv)
    ret = bmesh.ops.extrude_face_region(s_bm, geom=[sf])
    ev = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(s_bm, vec=Vector((0, 0, 0.12)), verts=ev)
    bmesh.ops.bevel(s_bm, geom=list(s_bm.edges), offset=0.022, segments=2, affect='EDGES', clamp_overlap=True)
    make_obj("SkidBase", s_bm, mats["DarkAlloy"], parent=sk, uv_scale=0.8, auto_smooth_deg=35.0)
    # Tie-down rails + heavy corner clamps + recessed shock bumper feet
    for sz in (-0.38, 0.38):
        add_cyl(f"SkidRail_{sz:.2f}", 0.024, 0.024, 0.96, (0, 0.16, sz), mats["TitaniumAlloy"], sk, segs=12, axis='x', bevel=0.004)
        for sx in (-0.36, 0.36):
            add_box(f"SkidClasp_{sz:.2f}_{sx:.2f}", (0.09, 0.09, 0.08), (sx, 0.13, sz), mats["HazardYellow"], sk, bevel=0.012)
    for sx in (-0.42, 0.42):
        for sz in (-0.30, 0.30):
            add_cyl(f"SkidFoot_{sx:.2f}_{sz:.2f}", 0.07, 0.085, 0.08, (sx, -0.04, sz), mats["SootBlack"], sk, segs=10, axis='y', bevel=0.01)
    join_children_by_material(sk, "Salvage_Skid")

    tris = sum(max(0, len(p.vertices) - 2) for o in bpy.data.objects if o.type == 'MESH' for p in o.data.polygons)
    out_path = os.path.join(OUT_DIR, "salvage_parts.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
    )
    print(f"[SALVAGE] tris={tris} -> {out_path} ({os.path.getsize(out_path)} bytes)")


# ===========================================================================
# 3. REALISTIC BENT / TORN AEROSPACE WRECKAGE DEBRIS (`public/models/debris.glb`)
# ===========================================================================

def build_debris_glb():
    clear_scene()
    mats = build_materials()
    rng = random.Random(4242)

    # 1. Twisted torn hull skin panel with exposed stringer ribs (`Debris_HullPanel`)
    hp = bpy.data.objects.new("Debris_HullPanel", None)
    bpy.context.scene.collection.objects.link(hp)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=6, y_segments=8, size=0.85)
    # Jagged torn silhouette & bent structural warp
    for v in bm.verts:
        nx = v.co.x / 0.85
        ny = v.co.y / 0.85
        # Irregular torn perimeter
        if abs(nx) > 0.85 or abs(ny) > 0.85:
            v.co.x += rng.uniform(-0.14, 0.14)
            v.co.y += rng.uniform(-0.14, 0.14)
        # Buckled bend & crease
        v.co.z = 0.14 * math.sin(nx * 2.2 + ny * 0.8) + 0.09 * (nx * nx) + rng.uniform(-0.015, 0.015)
    ret = bmesh.ops.extrude_face_region(bm, geom=list(bm.faces))
    ev = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=Vector((0, 0, -0.055)), verts=ev)
    make_obj("Debris_HullSkin", bm, mats["RangerHull"], parent=hp, uv_scale=0.35, auto_smooth_deg=36.0)
    # Exposed internal aluminum structural ribs underneath
    for ry in (-0.42, 0.04, 0.48):
        add_box(f"Debris_Rib_{ry:.2f}", (1.35, 0.08, 0.06), (0, -0.04, ry), mats["DarkAlloy"], hp, bevel=0.01, rot_t3=(0.08, 0.06, 0.12))
    join_children_by_material(hp, "Debris_HullPanel")

    # 2. Broken Structural Bulkhead Frame (`Debris_Bulkhead`)
    bh = bpy.data.objects.new("Debris_Bulkhead", None)
    bpy.context.scene.collection.objects.link(bh)
    add_box("Bh_SparMain", (0.14, 0.16, 2.35), (0, 0.0, 0), mats["TitaniumAlloy"], bh, bevel=0.018, rot_t3=(0.08, 0.04, 0.05))
    add_box("Bh_SparCrossA", (1.25, 0.11, 0.12), (0.35, 0.06, -0.55), mats["DarkAlloy"], bh, bevel=0.015, rot_t3=(0.12, 0.24, -0.18))
    add_box("Bh_SparCrossB", (0.95, 0.10, 0.12), (-0.28, 0.02, 0.62), mats["DarkAlloy"], bh, bevel=0.015, rot_t3=(-0.10, -0.18, 0.15))
    add_box("Bh_Gusset", (0.52, 0.04, 0.44), (0.18, 0.08, -0.35), mats["RangerPanelDark"], bh, bevel=0.008, rot_t3=(0.14, 0.15, -0.20))
    join_children_by_material(bh, "Debris_Bulkhead")

    # 3. Hero Large Crashed Fuselage Wreckage Chunk (`Debris_HeroWreck`)
    hw = bpy.data.objects.new("Debris_HeroWreck", None)
    bpy.context.scene.collection.objects.link(hw)
    wbm = bmesh.new()
    bmesh.ops.create_grid(wbm, x_segments=8, y_segments=6, size=1.65)
    for v in wbm.verts:
        nx = v.co.x / 1.65
        ny = v.co.y / 1.65
        # Curved hull section with torn edge & impact dent
        v.co.z = 0.62 - 0.34 * (ny * ny) + 0.16 * math.sin(nx * 2.4)
        if abs(nx) > 0.8 or abs(ny) > 0.8:
            v.co.x += rng.uniform(-0.22, 0.22)
            v.co.y += rng.uniform(-0.22, 0.22)
    ret = bmesh.ops.extrude_face_region(wbm, geom=list(wbm.faces))
    ev = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(wbm, vec=Vector((0, 0, -0.12)), verts=ev)
    make_obj("HeroWreck_Shell", wbm, mats["RangerHull"], parent=hw, uv_scale=0.20, auto_smooth_deg=35.0)
    # Charred TPS heat-tile slab + jagged bent internal ribs + broken conduit pipes
    add_box("HeroWreck_TPS", (2.45, 0.16, 1.55), (0.15, 0.62, 0.05), mats["HeatTiles"], hw, bevel=0.03, rot_t3=(-0.16, 0.08, 0.22))
    for rx in (-0.95, 0.05, 0.92):
        add_box(f"HeroWreck_Rib_{rx:.2f}", (0.14, 0.88, 0.16), (rx, 0.45, 0.28), mats["DarkAlloy"], hw, bevel=0.015, rot_t3=(0.24, 0.12, -0.42))
    add_tube("HeroWreck_Pipe", [(-1.1, 0.55, -0.4), (-0.2, 0.82, 0.1), (0.85, 0.60, 0.55)], 0.045, mats["CopperAlloy"], hw, segs=10)
    add_box("HeroWreck_Hazard", (0.72, 0.05, 0.14), (0.45, 0.72, 0.65), mats["HazardYellow"], hw, bevel=0.01, rot_t3=(-0.15, 0.08, 0.22))
    join_children_by_material(hw, "Debris_HeroWreck")

    # 4. Shattered Ceramic TPS Tile Shard (`Debris_TileShard`)
    ts = bpy.data.objects.new("Debris_TileShard", None)
    bpy.context.scene.collection.objects.link(ts)
    tbm = bmesh.new()
    pts = [t3(-0.34, 0, -0.26), t3(0.28, 0, -0.32), t3(0.38, 0, 0.18), t3(-0.08, 0, 0.34), t3(-0.36, 0, 0.14)]
    tv = [tbm.verts.new(p) for p in pts]
    tf = tbm.faces.new(tv)
    ret = bmesh.ops.extrude_face_region(tbm, geom=[tf])
    ev = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(tbm, vec=Vector((0, 0, 0.075)), verts=ev)
    bmesh.ops.bevel(tbm, geom=list(tbm.edges), offset=0.012, segments=2, affect='EDGES', clamp_overlap=True)
    make_obj("Debris_TileShard_HeatTiles", tbm, mats["HeatTiles"], parent=ts, uv_scale=0.6, auto_smooth_deg=35.0)

    tris = sum(max(0, len(p.vertices) - 2) for o in bpy.data.objects if o.type == 'MESH' for p in o.data.polygons)
    out_path = os.path.join(OUT_DIR, "debris.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
    )
    print(f"[DEBRIS] tris={tris} -> {out_path} ({os.path.getsize(out_path)} bytes)")


if __name__ == "__main__":
    build_ranger_glb()
    build_salvage_parts_glb()
    build_debris_glb()
    print("DONE! All world hard-surface aerospace assets exported cleanly.")
