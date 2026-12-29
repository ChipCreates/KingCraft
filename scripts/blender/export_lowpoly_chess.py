"""
Exports the uploaded low-poly geometric chess.blend pieces to public/models/chess_lowpoly.glb
with clean normalized names (Piece_k, Piece_q, Piece_r, Piece_b, Piece_n, Piece_p) scaled so
the Pawn/King base fits cleanly on our 1.0-unit board squares and sits at z = 0.
"""

import os
import bpy

SRC = "/home/chip/.gemini/antigravity/brain/e8beaec4-cd77-4740-83e7-5254f621ead6/.user_uploaded/media_1798556695815_21015c5f.blend"
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "chess_lowpoly.glb")
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=SRC)

KEEP = {
    "King": "Piece_k",
    "Queen": "Piece_q",
    "Rook": "Piece_r",
    "Bishop": "Piece_b",
    "Knight": "Piece_n",
    "Pawn": "Piece_p",
}

for obj in list(bpy.data.objects):
    if obj.name not in KEEP:
        bpy.data.objects.remove(obj, do_unlink=True)

for orig, target in KEEP.items():
    o = bpy.data.objects[orig]
    o.name = target
    o.data.name = target

# First apply existing source scales/rotations cleanly so we measure true world dimensions
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

# Compute one uniform scale factor so King height matches our Staunton King (~1.72 units)
king_obj = bpy.data.objects["Piece_k"]
king_zs = [v.co.z for v in king_obj.data.vertices]
king_h = max(king_zs) - min(king_zs)
TARGET_KING_H = 1.72
scale_factor = TARGET_KING_H / king_h if king_h > 0 else 1.0
print(f"[Export] Raw king height={king_h:.4f}, applying uniform scale={scale_factor:.4f}")

for orig, target in KEEP.items():
    o = bpy.data.objects[target]
    o.location = (0.0, 0.0, 0.0)
    # Center XY bounding box at (0,0) and sit lowest vertex at z=0, then scale uniformly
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
    o.data.update()
    # Use crisp flat shading for authentic low-poly faceted look
    for p in o.data.polygons:
        p.use_smooth = False
    dims = (
        round(max(v.co.x for v in o.data.vertices) - min(v.co.x for v in o.data.vertices), 3),
        round(max(v.co.y for v in o.data.vertices) - min(v.co.y for v in o.data.vertices), 3),
        round(max(v.co.z for v in o.data.vertices) - min(v.co.z for v in o.data.vertices), 3),
    )
    print(f"[Export] {target}: dims={dims}")

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    export_apply=True,
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_materials="EXPORT",
)
print(f"[Export] Wrote {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024:.1f} KB)")
