"""
Exports the ultra-detailed spiral-fluted V1 pieces from /home/chip/Downloads/All+Chess+Pieces.blend
to public/models/chess_artisan.glb, decimating cleanly for fast offline WebGL rendering
while keeping razor-sharp spiral flutes, notched knight manes, and scalloped crowns.
"""

import os
import bpy

SRC = "/home/chip/Downloads/All+Chess+Pieces.blend"
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "chess_artisan.glb")
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=SRC)

KEEP = {
    "king V1": "Piece_k",
    "Queen V1": "Piece_q",
    "Rook V1": "Piece_r",
    "Bishop V1": "Piece_b",
    "Knight V1": "Piece_n",
    "Pawn V1": "Piece_p",
}

TARGET_POLYS = {
    "Piece_k": 5500,
    "Piece_q": 5500,
    "Piece_n": 7500,
    "Piece_b": 4500,
    "Piece_r": 4500,
    "Piece_p": 3200,
}

for obj in list(bpy.data.objects):
    if obj.name not in KEEP:
        bpy.data.objects.remove(obj, do_unlink=True)

for orig, target in KEEP.items():
    o = bpy.data.objects[orig]
    o.name = target
    o.data.name = target

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

# Scale uniformly so King height matches our board (~1.72 units)
king_obj = bpy.data.objects["Piece_k"]
king_zs = [v.co.z for v in king_obj.data.vertices]
king_h = max(king_zs) - min(king_zs)
scale_factor = 1.72 / king_h
print(f"[Artisan] Raw king height={king_h:.5f}, scale={scale_factor:.4f}")

for target in KEEP.values():
    o = bpy.data.objects[target]
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o

    cur_polys = len(o.data.polygons)
    want = TARGET_POLYS[target]
    if cur_polys > want:
        mod = o.modifiers.new("Decimate", "DECIMATE")
        mod.ratio = max(0.005, want / cur_polys)
        bpy.ops.object.modifier_apply(modifier="Decimate")

    # Center XY bounding box at (0,0), sit lowest vertex at z=0, scale uniformly
    xs = [v.co.x for v in o.data.vertices]
    ys = [v.co.y for v in o.data.vertices]
    zs = [v.co.z for v in o.data.vertices]
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    min_z = min(zs)
    for v in o.data.vertices:
        v.co.x = (v.co.x - cx) * scale_factor
        v.co.y = (v.co.y - cy) * scale_factor
        v.co.z = (v.co.z - min_z) * scale_factor
    o.location = (0.0, 0.0, 0.0)
    o.data.update()
    o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    print(f"[Artisan] {target}: {cur_polys} -> {len(o.data.polygons)} polys")

bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    export_apply=True,
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_materials="NONE",
)
print(f"[Artisan] Wrote {OUT_GLB} ({os.path.getsize(OUT_GLB) / (1024*1024):.2f} MB)")
