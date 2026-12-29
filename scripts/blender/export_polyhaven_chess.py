"""
Exports the CC0/open chess_set_4k.blend asset to public/models/chess_set.glb
with exact 1.0-unit square scale, board top at y=0, and 12 clean piece templates:
  Board
  Piece_w_k, Piece_w_q, Piece_w_r, Piece_w_b, Piece_w_n, Piece_w_p
  Piece_b_k, Piece_b_q, Piece_b_r, Piece_b_b, Piece_b_n, Piece_b_p

Textures are scaled from 4096 -> 1024 (with full diffuse, normal, and roughness maps)
so the GLB stays compact and loads instantaneously offline in Three.js.
"""

import math
import os
import bpy
from mathutils import Vector

SRC_BLEND = "/home/chip/Downloads/chess_set_4k.blend/chess_set_4k.blend"
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "chess_set.glb")
RENDER_DIR = os.path.join(os.path.dirname(__file__), "renders")
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)

SQUARE_SIZE = 0.057888  # exact square pitch measured from piece locations
SCALE = 1.0 / SQUARE_SIZE
BOARD_TOP_Z = 0.0173926
TEX_MAX = 1024

bpy.ops.wm.open_mainfile(filepath=SRC_BLEND)

# Downscale 4K textures and save to textures_1k/ so glTF embeds 1024x1024 (not 4096x4096!)
TEX_1K_DIR = os.path.join(os.path.dirname(__file__), "textures_1k")
os.makedirs(TEX_1K_DIR, exist_ok=True)
for im in bpy.data.images:
    if im.size[0] > 0 and (im.size[0] > TEX_MAX or im.size[1] > TEX_MAX):
        im.scale(TEX_MAX, TEX_MAX)
        out_tex = os.path.join(TEX_1K_DIR, os.path.basename(im.filepath or im.name))
        im.filepath_raw = out_tex
        im.file_format = "PNG"
        im.save()
        im.filepath = out_tex
        im.pack()
        print(f"[Export] Saved & packed {out_tex} ({TEX_MAX}x{TEX_MAX})")

# Pick exactly one template mesh per (color, kind) + the board
KEEP_MAP = {
    "board": "Board",
    "piece_king_white": "Piece_w_k",
    "piece_queen_white": "Piece_w_q",
    "piece_rook_white_01": "Piece_w_r",
    "piece_bishop_white_01": "Piece_w_b",
    "piece_knight_white_01": "Piece_w_n",
    "piece_pawn_white_01": "Piece_w_p",
    "piece_king_black": "Piece_b_k",
    "piece_queen_black": "Piece_b_q",
    "piece_rook_black_01": "Piece_b_r",
    "piece_bishop_black_01": "Piece_b_b",
    "piece_knight_black_01": "Piece_b_n",
    "piece_pawn_black_01": "Piece_b_p",
}

# Measure which way the white knight snout points in the source .blend
wn = bpy.data.objects["piece_knight_white_01"]
print("White knight orig rot:", tuple(wn.rotation_euler))

# Delete everything except the template objects
for obj in list(bpy.data.objects):
    if obj.name not in KEEP_MAP:
        bpy.data.objects.remove(obj, do_unlink=True)

# Rename, center pieces at origin, scale so 1 square = 1.0 unit, and set board top at z = 0
for orig_name, new_name in KEEP_MAP.items():
    obj = bpy.data.objects[orig_name]
    obj.name = new_name
    obj.data.name = new_name
    if new_name == "Board":
        obj.location = (0.0, 0.0, -BOARD_TOP_Z * SCALE)
        obj.scale = (SCALE, SCALE, SCALE)
    else:
        obj.location = (0.0, 0.0, 0.0)
        obj.scale = (SCALE, SCALE, SCALE)

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

# Export GLB with full embedded PBR diffuse + normal + roughness maps (WebP keeps full detail at ~2 MB!)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    export_apply=True,
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_materials="EXPORT",
    export_image_format="WEBP",
    export_image_quality=88,
)
print(f"[Export] Wrote {OUT_GLB} ({os.path.getsize(OUT_GLB) / (1024*1024):.2f} MB)")

# Render a quick close-up sheet of BOTH the new white & black knights for approval
board_obj = bpy.data.objects["Board"]
board_obj.hide_render = True
for obj in bpy.data.objects:
    if obj.name.startswith("Piece_"):
        obj.hide_render = obj.name not in ("Piece_w_n", "Piece_b_n")

wn_new = bpy.data.objects["Piece_w_n"]
bn_new = bpy.data.objects["Piece_b_n"]
wn_new.location = (-0.52, 0.0, 0.0)
wn_new.rotation_euler = (0.0, 0.0, math.radians(-90))
bn_new.location = (0.55, 0.0, 0.0)
bn_new.rotation_euler = (0.0, 0.0, math.radians(135))

scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 36
scene.cycles.use_denoising = False
scene.render.resolution_x = 960
scene.render.resolution_y = 600
scene.render.image_settings.file_format = "PNG"

world = bpy.data.worlds.new("KnightWorld")
scene.world = world
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.04, 0.06, 0.10, 1.0)
bg.inputs["Strength"].default_value = 0.8

bpy.ops.object.light_add(type="AREA", location=(4.0, -5.0, 5.5))
key = bpy.context.active_object
key.data.energy = 360.0
key.data.size = 4.0
key.rotation_euler = (Vector((0, 0, 0.7)) - key.location).to_track_quat("-Z", "Y").to_euler()

bpy.ops.object.light_add(type="AREA", location=(-4.0, 4.0, 4.0))
rim = bpy.context.active_object
rim.data.energy = 240.0
rim.data.size = 4.0
rim.data.color = (0.75, 0.86, 1.0)
rim.rotation_euler = (Vector((0, 0, 0.7)) - rim.location).to_track_quat("-Z", "Y").to_euler()

bpy.ops.object.camera_add(location=(0.0, -3.5, 0.95))
cam = bpy.context.active_object
cam.data.lens = 50.0
cam.rotation_euler = (Vector((0, 0, 0.65)) - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

out_png = os.path.join(RENDER_DIR, "polyhaven_knights.png")
scene.render.filepath = out_png
bpy.ops.render.render(write_still=True)
print(f"[Export] Rendered {out_png}")
