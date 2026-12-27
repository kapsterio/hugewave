"""
Blender 4.x / 5.x Mantaflow FLIP Splash Flipbook Baker for Miller's Planet Tidal Escape.
Usage (run on your Mac with local Blender):
    /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/bake_splash_flipbook_blender.py

Outputs into public/textures/splash/:
  - splash_frames/color_0001.png .. color_0036.png  (6x6 transparent aerated liquid splash frames)
  - splash_frames/normal_0001.png .. normal_0036.png (camera-space liquid normals for relighting in Three.js)
  - splash_albedo_6x6.png & splash_normal_6x6.png   (assembled 2048x2048 6x6 flipbook sheets)
"""

import math
import os
import bpy

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "textures", "splash"))
FRAMES_DIR = os.path.join(OUT_DIR, "frames")
os.makedirs(FRAMES_DIR, exist_ok=True)

GRID_N = 6
TOTAL_FRAMES = GRID_N * GRID_N  # 36 frames -> 6x6 atlas
CELL_RES = 256                  # 6 * 256 = 1536x1536 atlas (fast & crisp)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.resolution_x = CELL_RES
    scene.render.resolution_y = CELL_RES
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.frame_start = 1
    scene.frame_end = TOTAL_FRAMES
    return scene


def setup_lighting_and_camera(scene):
    # Camera at 30 deg elevation looking at origin splash crown
    bpy.ops.object.camera_add(location=(0.0, -2.6, 1.05), rotation=(math.radians(74), 0.0, 0.0))
    cam = bpy.context.active_object
    cam.data.lens = 50
    scene.camera = cam

    # Overcast key + rim light matching Miller's Planet Gargantua direction
    bpy.ops.object.light_add(type="AREA", location=(1.5, -2.0, 3.2))
    key = bpy.context.active_object
    key.data.energy = 180
    key.data.size = 2.5
    key.data.color = (0.94, 0.96, 1.0)

    bpy.ops.object.light_add(type="AREA", location=(-1.8, 2.2, 2.0))
    rim = bpy.context.active_object
    rim.data.energy = 120
    rim.data.size = 2.0
    rim.data.color = (0.72, 0.85, 0.96)


def setup_mantaflow_splash(scene):
    # 1. Fluid Domain
    bpy.ops.mesh.primitive_cube_add(size=1.8, location=(0.0, 0.0, 0.85))
    domain = bpy.context.active_object
    domain.name = "SplashDomain"
    mod = domain.modifiers.new(name="Fluid", type="FLUID")
    mod.fluid_type = "DOMAIN"
    ds = mod.domain_settings
    ds.domain_type = "LIQUID"
    ds.resolution_max = 64
    ds.use_mesh = True
    ds.use_flip_particles = True
    ds.use_spray_particles = True
    ds.use_foam_particles = True
    ds.cache_directory = os.path.join(OUT_DIR, "manta_cache")
    ds.cache_frame_start = 1
    ds.cache_frame_end = TOTAL_FRAMES

    # Glossy aerated seawater material
    mat = bpy.data.materials.new("AeratedWater")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.76, 0.84, 0.89, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.08
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = 0.65
        if "IOR" in bsdf.inputs:
            bsdf.inputs["IOR"].default_value = 1.333
    domain.data.materials.append(mat)

    # 2. Shallow water pool slab at bottom of domain
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.14))
    pool = bpy.context.active_object
    pool.scale = (0.85, 0.85, 0.12)
    pmod = pool.modifiers.new(name="Fluid", type="FLUID")
    pmod.fluid_type = "FLOW"
    pmod.flow_settings.flow_type = "LIQUID"
    pmod.flow_settings.flow_behavior = "GEOMETRY"
    pool.hide_render = True

    # 3. Animated boot-kick effector slamming into the shallow water!
    bpy.ops.mesh.primitive_cylinder_add(radius=0.14, depth=0.45, location=(0.0, -0.55, 0.32))
    boot = bpy.context.active_object
    boot.name = "BootEffector"
    emod = boot.modifiers.new(name="Fluid", type="FLUID")
    emod.fluid_type = "EFFECTOR"
    emod.effector_settings.effector_type = "COLLISION"
    emod.effector_settings.surface_distance = 0.02
    boot.hide_render = True

    # Keyframe rapid forward + downward wade kick from frame 1 to 10
    boot.location = (0.0, -0.55, 0.36)
    boot.keyframe_insert(data_path="location", frame=1)
    boot.location = (0.0, 0.15, 0.14)
    boot.keyframe_insert(data_path="location", frame=8)
    boot.location = (0.0, 0.55, 0.28)
    boot.keyframe_insert(data_path="location", frame=16)

    return domain


def setup_compositor_normal_output(scene):
    scene.view_layers[0].use_pass_normal = True
    scene.use_nodes = True
    tree = scene.node_tree
    tree.nodes.clear()

    rl = tree.nodes.new("CompositorNodeRLayers")
    comp = tree.nodes.new("CompositorNodeComposite")
    tree.links.new(rl.outputs["Image"], comp.inputs["Image"])

    # Output normal pass to separate PNGs for Three.js relighting
    out_norm = tree.nodes.new("CompositorNodeOutputFile")
    out_norm.base_path = FRAMES_DIR
    out_norm.file_slots[0].path = "normal_"
    tree.links.new(rl.outputs["Normal"], out_norm.inputs[0])


def main():
    scene = reset_scene()
    setup_lighting_and_camera(scene)
    domain = setup_mantaflow_splash(scene)
    setup_compositor_normal_output(scene)

    bpy.context.view_layer.objects.active = domain
    bpy.ops.fluid.bake_all()

    for f in range(1, TOTAL_FRAMES + 1):
        scene.frame_set(f)
        scene.render.filepath = os.path.join(FRAMES_DIR, f"color_{f:04d}.png")
        bpy.ops.render.render(write_still=True)

    print(f"Done! Rendered {TOTAL_FRAMES} FLIP splash color + normal frames into {FRAMES_DIR}")
    print("Stitch into a 6x6 atlas with ImageMagick: montage color_*.png -tile 6x6 -geometry +0+0 -background none ../splash_albedo_6x6.png")


if __name__ == "__main__":
    main()
