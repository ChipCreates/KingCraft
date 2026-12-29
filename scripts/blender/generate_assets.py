"""
KingCraft v0.6.0 — Photorealistic Blender 5.x Asset Generator

Generates:
  1. public/models/chess_set.glb   — Maple & walnut tournament board + 6 Staunton piece meshes
  2. public/models/chess_clock.glb — Classic Garde/Jerger-style mechanical wooden tournament clock
  3. scripts/blender/renders/board_preview.png — Cycles hero render of full 32-piece set
  4. scripts/blender/renders/clock_preview.png — Cycles hero render of the tournament clock

Run:
  blender --background --python scripts/blender/generate_assets.py
"""

import math
import os
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TEX_DIR = os.path.join(os.path.dirname(__file__), "textures")
RENDER_DIR = os.path.join(os.path.dirname(__file__), "renders")
OUT_MODELS_DIR = os.path.join(ROOT_DIR, "public", "models")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)
os.makedirs(OUT_MODELS_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Procedural Texture Generators (saved as real PNGs so glTF embeds them 1:1)
# ---------------------------------------------------------------------------

def save_rgba_png(name: str, rgba: np.ndarray) -> str:
    h, w, _ = rgba.shape
    path = os.path.join(TEX_DIR, name)
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    # Blender expects bottom-to-top flat float RGBA
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return path


def make_wood_texture(
    filename: str,
    color_a: tuple[float, float, float],
    color_b: tuple[float, float, float],
    size: int = 512,
    freq: float = 14.0,
    warp: float = 2.4,
    seed: int = 42,
) -> str:
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) / size

    # Multi-octave smooth organic warping
    w1 = np.sin(2.0 * np.pi * (x * 2.0 + y * 0.5) + rng.uniform(0, 6.28)) * 0.45
    w2 = np.sin(2.0 * np.pi * (x * 5.0 - y * 1.0) + rng.uniform(0, 6.28)) * 0.22
    w3 = np.sin(2.0 * np.pi * (x * 11.0 + y * 3.0) + rng.uniform(0, 6.28)) * 0.08
    grain = np.sin((y * freq + (w1 + w2 + w3) * warp) * np.pi) * 0.5 + 0.5
    grain = np.clip(grain, 0.0, 1.0) ** 0.72

    # Fine wood pores
    pores = (
        np.sin(2.0 * np.pi * (x * 180.0 + w1 * 6.0)) * 0.5 + 0.5
    ) * (np.sin(2.0 * np.pi * (y * 9.0 + w2 * 3.0)) * 0.5 + 0.5)
    t = np.clip(grain * 0.88 + pores * 0.12, 0.0, 1.0)[..., None]

    ca = np.array(color_a, dtype=np.float32)
    cb = np.array(color_b, dtype=np.float32)
    rgb = ca * (1.0 - t) + cb * t
    rgba = np.concatenate([rgb, np.ones((size, size, 1), dtype=np.float32)], axis=-1)
    return save_rgba_png(filename, rgba)


def draw_line(canvas, x0, y0, x1, y1, color, thickness=2.0):
    h, w, _ = canvas.shape
    steps = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
    xs = np.linspace(x0, x1, steps)
    ys = np.linspace(y0, y1, steps)
    r = int(math.ceil(thickness))
    for dx in range(-r, r + 1):
        for dy in range(-r, r + 1):
            if dx * dx + dy * dy <= thickness * thickness:
                xi = np.clip(np.round(xs + dx).astype(np.int32), 0, w - 1)
                yi = np.clip(np.round(ys + dy).astype(np.int32), 0, h - 1)
                canvas[yi, xi] = color


def draw_circle_ring(canvas, cx, cy, radius, color, thickness=2.0):
    h, w, _ = canvas.shape
    y, x = np.ogrid[0:h, 0:w]
    d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
    mask = np.abs(d - radius) <= thickness
    canvas[mask] = color


# Clean 5x7 bitmap digits for crisp analog clock numerals (drawn bottom-up in Blender coords)
DIGIT_FONT = {
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
}


def draw_text_centered(canvas, text: str, cx: float, cy: float, scale: int, color):
    h, w, _ = canvas.shape
    char_w = 5 * scale
    gap = 1 * scale
    total_w = len(text) * char_w + max(0, len(text) - 1) * gap
    start_x = int(cx - total_w / 2)
    start_y = int(cy - (7 * scale) / 2)
    for idx, ch in enumerate(text):
        glyph = DIGIT_FONT.get(ch)
        if not glyph:
            continue
        gx = start_x + idx * (char_w + gap)
        for row_idx, row in enumerate(glyph):
            # Flip vertically because Blender image pixels are bottom-to-top
            py = start_y + (6 - row_idx) * scale
            for col_idx, bit in enumerate(row):
                if bit == "1":
                    px = gx + col_idx * scale
                    y0, y1 = max(0, py), min(h, py + scale)
                    x0, x1 = max(0, px), min(w, px + scale)
                    canvas[y0:y1, x0:x1] = color


def make_clock_face_texture(size: int = 1024) -> str:
    cx = cy = size / 2.0
    cream = np.array([0.945, 0.915, 0.845, 1.0], dtype=np.float32)
    ink = np.array([0.09, 0.08, 0.07, 1.0], dtype=np.float32)
    gold = np.array([0.74, 0.56, 0.22, 1.0], dtype=np.float32)
    crimson = np.array([0.78, 0.14, 0.12, 1.0], dtype=np.float32)

    canvas = np.broadcast_to(cream, (size, size, 4)).copy()

    # Subtle radial parchment shading
    y, x = np.ogrid[0:size, 0:size]
    dist = np.sqrt((x - cx) ** 2 + (y - cy) ** 2) / (size * 0.5)
    vignette = np.clip(1.0 - (dist ** 2.6) * 0.16, 0.82, 1.0)[..., None]
    canvas[..., :3] *= vignette

    # Red tournament last-5-minute arc (55 to 60)
    ang = np.degrees(np.arctan2(x - cx, y - cy))  # 0 at 12 o'clock (top = +y)
    ang = (ang + 360.0) % 360.0
    wedge_mask = (dist >= 0.72) & (dist <= 0.82) & (ang >= 330.0) & (ang <= 359.8)
    canvas[wedge_mask] = crimson

    # Outer & inner classic rings
    draw_circle_ring(canvas, cx, cy, size * 0.455, ink, thickness=4.0)
    draw_circle_ring(canvas, cx, cy, size * 0.440, gold, thickness=2.2)
    draw_circle_ring(canvas, cx, cy, size * 0.355, ink, thickness=1.8)
    draw_circle_ring(canvas, cx, cy, size * 0.24, gold, thickness=1.5)

    # 60 minute ticks + 12 hour ticks
    for m in range(60):
        a = math.radians(m * 6.0)
        is_hr = m % 5 == 0
        r_out = size * 0.432
        r_in = size * (0.382 if is_hr else 0.408)
        x0 = cx + math.sin(a) * r_in
        y0 = cy + math.cos(a) * r_in
        x1 = cx + math.sin(a) * r_out
        y1 = cy + math.cos(a) * r_out
        draw_line(canvas, x0, y0, x1, y1, ink, thickness=(4.8 if is_hr else 1.8))

    # Crisp 1-12 numerals
    for hr in range(1, 13):
        a = math.radians(hr * 30.0)
        r_num = size * 0.312
        nx = cx + math.sin(a) * r_num
        ny = cy + math.cos(a) * r_num
        col = crimson if hr == 12 else ink
        draw_text_centered(canvas, str(hr), nx, ny, scale=9, color=col)

    # Center brass cap dot background
    y2, x2 = np.ogrid[0:size, 0:size]
    center_mask = (x2 - cx) ** 2 + (y2 - cy) ** 2 <= (size * 0.025) ** 2
    canvas[center_mask] = ink

    return save_rgba_png("clock_face.png", canvas)


# ---------------------------------------------------------------------------
# Material Helpers
# ---------------------------------------------------------------------------

def make_pbr_image_mat(
    name: str,
    image_path: str,
    roughness: float = 0.28,
    metallic: float = 0.0,
    coat: float = 0.35,
    coat_roughness: float = 0.14,
):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(image_path, check_existing=True)
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    return mat


def make_solid_mat(
    name: str,
    color: tuple[float, float, float, float],
    roughness: float = 0.28,
    metallic: float = 0.0,
    coat: float = 0.0,
    transmission: float = 0.0,
    alpha: float = 1.0,
):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Transmission Weight" in bsdf.inputs and transmission > 0:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    bsdf.inputs["Alpha"].default_value = alpha
    return mat


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type != "MESH":
        return
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


def create_lathe_mesh(name: str, profile: list[tuple[float, float]], segments: int = 36):
    """Creates a clean closed lathe mesh from (radius, z) profile points."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        r = max(r, 0.002)
        ring = []
        for s in range(segments):
            ang = 2.0 * math.pi * s / segments
            v = bm.verts.new((r * math.cos(ang), r * math.sin(ang), z))
            ring.append(v)
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    # Cap bottom & top
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Box/cylindrical UVs for wood grain
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = (math.atan2(co.y, co.x) / (2.0 * math.pi)) + 0.5
            v = co.z * 0.55
            loop[uv_layer].uv = (u, v)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    set_smooth(obj)
    return obj


def join_objects(objs: list, name: str):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = name
    out.data.name = name
    return out


def add_felt_base(radius: float, mat_felt):
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=radius * 0.96, depth=0.022, location=(0, 0, 0.011))
    felt = bpy.context.active_object
    felt.data.materials.append(mat_felt)
    set_smooth(felt)
    return felt


# ---------------------------------------------------------------------------
# Staunton Chess Piece Builders (1 square = 1.0 unit, base at z = 0.0)
# ---------------------------------------------------------------------------

def build_pawn(mat_body, mat_felt):
    prof = [
        (0.30, 0.02), (0.31, 0.07), (0.28, 0.12), (0.23, 0.17),
        (0.24, 0.21), (0.16, 0.27), (0.125, 0.44), (0.11, 0.58),
        (0.18, 0.64), (0.16, 0.69), (0.11, 0.72),
    ]
    body = create_lathe_mesh("pawn_body", prof, 32)
    body.data.materials.append(mat_body)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=18, radius=0.175, location=(0, 0, 0.87))
    head = bpy.context.active_object
    head.data.materials.append(mat_body)
    set_smooth(head)

    felt = add_felt_base(0.30, mat_felt)
    return join_objects([body, head, felt], "Piece_p")


def build_rook(mat_body, mat_felt):
    prof = [
        (0.34, 0.02), (0.35, 0.08), (0.31, 0.14), (0.25, 0.20),
        (0.26, 0.25), (0.19, 0.34), (0.17, 0.56), (0.18, 0.78),
        (0.24, 0.86), (0.27, 0.90), (0.27, 1.02), (0.20, 1.02),
        (0.20, 0.95),
    ]
    body = create_lathe_mesh("rook_body", prof, 36)
    body.data.materials.append(mat_body)

    parts = [body, add_felt_base(0.34, mat_felt)]
    # 6 crenellated parapet merlons
    for i in range(6):
        ang = i * (2.0 * math.pi / 6.0)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.228 * math.cos(ang), 0.228 * math.sin(ang), 1.09))
        m = bpy.context.active_object
        m.scale = (0.095, 0.145, 0.14)
        m.rotation_euler = (0, 0, ang)
        bpy.ops.object.transform_apply(scale=True)
        m.data.materials.append(mat_body)
        bev = m.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.012
        bev.segments = 2
        bpy.ops.object.modifier_apply(modifier="Bevel")
        parts.append(m)

    return join_objects(parts, "Piece_r")


def build_bishop(mat_body, mat_felt):
    prof = [
        (0.34, 0.02), (0.35, 0.08), (0.31, 0.14), (0.25, 0.20),
        (0.26, 0.25), (0.17, 0.34), (0.135, 0.58), (0.125, 0.78),
        (0.23, 0.84), (0.21, 0.90), (0.14, 0.94), (0.185, 1.04),
        (0.20, 1.15), (0.16, 1.27), (0.09, 1.36), (0.04, 1.40),
    ]
    body = create_lathe_mesh("bishop_body", prof, 36)
    body.data.materials.append(mat_body)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=14, radius=0.058, location=(0, 0, 1.45))
    finial = bpy.context.active_object
    finial.data.materials.append(mat_body)
    set_smooth(finial)

    parts = [body, finial, add_felt_base(0.34, mat_felt)]
    return join_objects(parts, "Piece_b")


def build_knight(mat_body, mat_felt):
    # Weighted turned Staunton pedestal base (top collar matches first loft ring exactly at z=0.32, r=0.205)
    prof = [
        (0.34, 0.02), (0.35, 0.08), (0.31, 0.14), (0.25, 0.20),
        (0.265, 0.24), (0.22, 0.29), (0.205, 0.32),
    ]
    base = create_lathe_mesh("knight_base", prof, 36)
    base.data.materials.append(mat_body)

    # True 3D lofted Staunton horse neck & head:
    # Each slice is (center_y, center_z, half_width_x, front_reach, back_reach, normal_tilt_deg, mane_pinch)
    # normal_tilt_deg is the angle of the slice plane relative to horizontal (0=horizontal neck slice, 90=vertical snout slice).
    # Slice 0 is a TRUE circle matching the turned collar so the transition is 100% seamless!
    slices = [
        (0.00, 0.295, 0.207, 0.207, 0.207, 0.0, 0.0),    # seamless circular collar join (tucked into base)
        (-0.01, 0.37, 0.200, 0.214, 0.198, -4.0, 0.06),  # lower chest swells round
        (-0.03, 0.49, 0.184, 0.208, 0.208, -8.0, 0.14),  # proud broad chest
        (-0.06, 0.63, 0.165, 0.175, 0.212, -8.0, 0.26),  # mid neck curve back
        (-0.08, 0.77, 0.148, 0.148, 0.202, 0.0, 0.34),   # upper arching neck
        (-0.07, 0.91, 0.136, 0.145, 0.188, 18.0, 0.36),  # crest bends proud
        (-0.02, 1.03, 0.132, 0.155, 0.165, 42.0, 0.28),  # back of skull / jowl
        (0.06, 1.06, 0.122, 0.155, 0.140, 74.0, 0.12),   # broad sculpted cheeks & jaw
        (0.15, 1.02, 0.104, 0.138, 0.122, 88.0, 0.0),    # sturdy mid-head (full jaw height!)
        (0.24, 0.98, 0.088, 0.118, 0.108, 98.0, 0.0),    # strong tapered snout
        (0.32, 0.94, 0.076, 0.098, 0.092, 102.0, 0.0),   # bold square-ish horse muzzle
        (0.36, 0.92, 0.060, 0.076, 0.072, 102.0, 0.0),   # muzzle bevel face
    ]

    bm = bmesh.new()
    segs = 28
    rings = []
    for (cy, cz, hx, fy, by, tilt_deg, mane_pinch) in slices:
        tilt = math.radians(tilt_deg)
        ct, st = math.cos(tilt), math.sin(tilt)
        ring = []
        for s in range(segs):
            ang = 2.0 * math.pi * s / segs  # 0=+X right, pi/2=+Y front, pi=-X left, 3pi/2=-Y back(mane)
            ca, sa = math.cos(ang), math.sin(ang)
            ry = fy if sa >= 0 else by
            lx = hx * ca
            ly = ry * sa
            # Pinch the back (-Y) slightly into a sleek carved mane ridge as neck rises
            if sa < 0 and mane_pinch > 0:
                ridge = (-sa) ** 3
                lx *= 1.0 - mane_pinch * ridge * 0.65
                ly -= mane_pinch * ridge * 0.075
            # Slight sculptural flat cheek bevel on mid-head
            if 0.88 <= cz <= 1.10 and abs(ca) > 0.72:
                lx *= 0.94
            # Rotate local cross-section around X axis by tilt angle
            wy = cy + ly * ct
            wz = cz - ly * st
            ring.append(bm.verts.new((lx, wy, wz)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    # Cap bottom & rounded muzzle tip
    bm.faces.new(list(reversed(rings[0])))
    tip_center = bm.verts.new((0.0, 0.38, 0.91))
    last = rings[-1]
    for s in range(segs):
        sn = (s + 1) % segs
        bm.faces.new((last[s], last[sn], tip_center))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Cylindrical UVs for natural continuous wood grain
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = (math.atan2(co.y, co.x) / (2.0 * math.pi)) + 0.5
            v = co.z * 0.6
            loop[uv_layer].uv = (u, v)

    head_mesh = bpy.data.meshes.new("knight_head")
    bm.to_mesh(head_mesh)
    bm.free()
    head = bpy.data.objects.new("knight_head", head_mesh)
    bpy.context.collection.objects.link(head)
    head.data.materials.append(mat_body)

    sub = head.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = head
    bpy.ops.object.modifier_apply(modifier="Subsurf")
    set_smooth(head)

    parts = [base, head, add_felt_base(0.34, mat_felt)]

    # Sculpted twin pointed ears deeply seated into the skull crest
    for sx in (-0.066, 0.066):
        bpy.ops.mesh.primitive_cone_add(
            vertices=16, radius1=0.052, radius2=0.010, depth=0.22,
            location=(sx, -0.02, 1.19),
        )
        ear = bpy.context.active_object
        ear.rotation_euler = (math.radians(14), math.radians(-sx * 165), 0)
        ear.data.materials.append(mat_body)
        set_smooth(ear)
        parts.append(ear)

    return join_objects(parts, "Piece_n")


def build_queen(mat_body, mat_felt):
    prof = [
        (0.38, 0.02), (0.39, 0.09), (0.35, 0.16), (0.28, 0.23),
        (0.29, 0.29), (0.20, 0.39), (0.155, 0.72), (0.14, 1.02),
        (0.24, 1.10), (0.22, 1.16), (0.16, 1.20), (0.24, 1.38),
        (0.265, 1.48), (0.20, 1.50), (0.13, 1.54), (0.04, 1.58),
    ]
    body = create_lathe_mesh("queen_body", prof, 40)
    body.data.materials.append(mat_body)

    parts = [body, add_felt_base(0.38, mat_felt)]

    # 8-point coronet spheres
    for i in range(8):
        ang = i * (2.0 * math.pi / 8.0)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=12, ring_count=10, radius=0.046,
            location=(0.245 * math.cos(ang), 0.245 * math.sin(ang), 1.53)
        )
        sp = bpy.context.active_object
        sp.data.materials.append(mat_body)
        set_smooth(sp)
        parts.append(sp)

    # Central finial orb
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=0.072, location=(0, 0, 1.65))
    orb = bpy.context.active_object
    orb.data.materials.append(mat_body)
    set_smooth(orb)
    parts.append(orb)

    return join_objects(parts, "Piece_q")


def build_king(mat_body, mat_felt):
    prof = [
        (0.40, 0.02), (0.41, 0.10), (0.37, 0.18), (0.30, 0.25),
        (0.31, 0.31), (0.21, 0.42), (0.165, 0.78), (0.15, 1.12),
        (0.26, 1.20), (0.24, 1.27), (0.17, 1.32), (0.255, 1.52),
        (0.275, 1.62), (0.21, 1.68), (0.11, 1.72), (0.06, 1.75),
    ]
    body = create_lathe_mesh("king_body", prof, 40)
    body.data.materials.append(mat_body)

    parts = [body, add_felt_base(0.40, mat_felt)]

    # Beveled Latin cross finial
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.88))
    vbar = bpy.context.active_object
    vbar.scale = (0.068, 0.068, 0.28)
    bpy.ops.object.transform_apply(scale=True)
    bev = vbar.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.01
    bev.segments = 2
    bpy.ops.object.modifier_apply(modifier="Bevel")
    vbar.data.materials.append(mat_body)
    parts.append(vbar)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.92))
    hbar = bpy.context.active_object
    hbar.scale = (0.20, 0.068, 0.068)
    bpy.ops.object.transform_apply(scale=True)
    bev2 = hbar.modifiers.new("Bevel", "BEVEL")
    bev2.width = 0.01
    bev2.segments = 2
    bpy.ops.object.modifier_apply(modifier="Bevel")
    hbar.data.materials.append(mat_body)
    parts.append(hbar)

    return join_objects(parts, "Piece_k")


# ---------------------------------------------------------------------------
# Board Builder (8x8 squares of 1.0 x 1.0, playing surface top at z = 0.0)
# ---------------------------------------------------------------------------

def build_board(mat_maple, mat_walnut, mat_frame, mat_brass, mat_felt):
    parts = []

    # Thick inlaid board core & hardwood beveled frame sitting below z = 0
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.22))
    frame = bpy.context.active_object
    frame.scale = (9.35, 9.35, 0.42)
    bpy.ops.object.transform_apply(scale=True)
    bev = frame.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.075
    bev.segments = 4
    bpy.ops.object.modifier_apply(modifier="Bevel")
    frame.data.materials.append(mat_frame)
    set_smooth(frame)
    parts.append(frame)

    # Felt base pad underneath
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.445))
    pad = bpy.context.active_object
    pad.scale = (8.9, 8.9, 0.03)
    bpy.ops.object.transform_apply(scale=True)
    pad.data.materials.append(mat_felt)
    parts.append(pad)

    # Thin brass inlay trim border around the 8x8 playing field (recessed below z=0 to prevent z-fighting)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.025))
    trim = bpy.context.active_object
    trim.scale = (8.18, 8.18, 0.036)
    bpy.ops.object.transform_apply(scale=True)
    trim.data.materials.append(mat_brass)
    parts.append(trim)

    # 64 inlaid squares (top surface cleanly at z = 0.0, proud above the recessed trim/frame)
    for r in range(8):
        for f in range(8):
            cx = f - 3.5
            cy = r - 3.5
            is_light = (f + r) % 2 == 1
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, -0.010))
            sq = bpy.context.active_object
            sq.scale = (0.996, 0.996, 0.020)
            bpy.ops.object.transform_apply(scale=True)
            sq.data.materials.append(mat_maple if is_light else mat_walnut)
            parts.append(sq)

    # Corner brass accent plates
    for sx in (-4.42, 4.42):
        for sy in (-4.42, 4.42):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, sy, -0.02))
            c = bpy.context.active_object
            c.scale = (0.28, 0.28, 0.04)
            bpy.ops.object.transform_apply(scale=True)
            c.data.materials.append(mat_brass)
            parts.append(c)

    return join_objects(parts, "Board")


# ---------------------------------------------------------------------------
# Classic Garde/Jerger-Style Analog Tournament Chess Clock Builder
# ---------------------------------------------------------------------------

def build_chess_clock(mat_frame, mat_brass, mat_dial, mat_red, mat_dark, mat_glass):
    parts_static = []

    # Main beveled wooden case (width=4.6, depth=1.55, height=2.45, bottom at z=0.08)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.30))
    case = bpy.context.active_object
    case.scale = (4.65, 1.58, 2.42)
    bpy.ops.object.transform_apply(scale=True)
    bev = case.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.14
    bev.segments = 4
    bpy.ops.object.modifier_apply(modifier="Bevel")
    case.data.materials.append(mat_frame)
    set_smooth(case)
    parts_static.append(case)

    # Brushed brass front trim plate
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.785, 1.30))
    plate = bpy.context.active_object
    plate.scale = (4.15, 0.04, 1.98)
    bpy.ops.object.transform_apply(scale=True)
    bev_p = plate.modifiers.new("Bevel", "BEVEL")
    bev_p.width = 0.04
    bev_p.segments = 2
    bpy.ops.object.modifier_apply(modifier="Bevel")
    plate.data.materials.append(mat_dark)
    parts_static.append(plate)

    # Four small brass feet
    for fx in (-1.95, 1.95):
        for fy in (-0.52, 0.52):
            bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.14, depth=0.10, location=(fx, fy, 0.05))
            foot = bpy.context.active_object
            foot.data.materials.append(mat_brass)
            set_smooth(foot)
            parts_static.append(foot)

    # Center decorative brass badge
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.81, 0.52))
    badge = bpy.context.active_object
    badge.scale = (0.72, 0.03, 0.18)
    bpy.ops.object.transform_apply(scale=True)
    badge.data.materials.append(mat_brass)
    parts_static.append(badge)

    animated_objs = []

    for side, cx in (("left", -1.04), ("right", 1.04)):
        # Brass bezel torus facing -Y (front)
        bpy.ops.mesh.primitive_torus_add(
            major_segments=48, minor_segments=16,
            major_radius=0.84, minor_radius=0.068,
            location=(cx, -0.805, 1.34),
            rotation=(math.radians(90), 0, 0),
        )
        bezel = bpy.context.active_object
        bezel.data.materials.append(mat_brass)
        set_smooth(bezel)
        parts_static.append(bezel)

        # Recessed circular clock face with clean front-facing planar UVs
        bm = bmesh.new()
        segs = 48
        r = 0.80
        verts = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            verts.append(bm.verts.new((r * math.cos(a), 0.0, r * math.sin(a))))
        face = bm.faces.new(verts)
        uv_layer = bm.loops.layers.uv.new("UVMap")
        for loop in face.loops:
            co = loop.vert.co
            # Facing -Y: +X is to viewer's right, +Z is up
            loop[uv_layer].uv = (co.x / (2.0 * r) + 0.5, co.z / (2.0 * r) + 0.5)
        mesh = bpy.data.meshes.new(f"{side}_dial")
        bm.to_mesh(mesh)
        bm.free()
        dial = bpy.data.objects.new(f"{side}_dial", mesh)
        dial.location = (cx, -0.808, 1.34)
        dial.data.materials.append(mat_dial)
        bpy.context.collection.objects.link(dial)
        parts_static.append(dial)

        # Clear subtle glass lens disc
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=40, radius=0.81, depth=0.015,
            location=(cx, -0.848, 1.34),
            rotation=(math.radians(90), 0, 0),
        )
        glass = bpy.context.active_object
        glass.data.materials.append(mat_glass)
        set_smooth(glass)
        parts_static.append(glass)

        # Animated Minute Hand (pivot at dial center)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.28))
        mh = bpy.context.active_object
        mh.scale = (0.042, 0.016, 0.62)
        bpy.ops.object.transform_apply(scale=True)
        bpy.ops.object.transform_apply(location=True)
        mh.location = (cx, -0.822, 1.34)
        mh.name = f"{side}_min"
        mh.data.materials.append(mat_dark)
        animated_objs.append(mh)

        # Animated Hour Hand (pivot at dial center)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.18))
        hh = bpy.context.active_object
        hh.scale = (0.062, 0.018, 0.42)
        bpy.ops.object.transform_apply(scale=True)
        bpy.ops.object.transform_apply(location=True)
        hh.location = (cx, -0.818, 1.34)
        hh.name = f"{side}_hour"
        hh.data.materials.append(mat_dark)
        animated_objs.append(hh)

        # Animated Crimson Tournament Flag (pivot near 11:30 upper dial)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.14))
        fl = bpy.context.active_object
        fl.scale = (0.085, 0.016, 0.26)
        bpy.ops.object.transform_apply(scale=True)
        bpy.ops.object.transform_apply(location=True)
        fl.location = (cx - 0.13, -0.826, 2.02)
        fl.name = f"{side}_flag"
        fl.data.materials.append(mat_red)
        animated_objs.append(fl)

        # Brass collar bushing on top of case
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.34, depth=0.08, location=(cx, 0.0, 2.53))
        collar = bpy.context.active_object
        collar.data.materials.append(mat_brass)
        set_smooth(collar)
        parts_static.append(collar)

        # Animated Plunger Button on top
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.255, depth=0.32, location=(cx, 0.0, 2.66))
        btn = bpy.context.active_object
        bev_b = btn.modifiers.new("Bevel", "BEVEL")
        bev_b.width = 0.035
        bev_b.segments = 3
        bpy.ops.object.modifier_apply(modifier="Bevel")
        btn.name = f"{side}_button"
        btn.data.materials.append(mat_brass)
        set_smooth(btn)
        animated_objs.append(btn)

    body = join_objects(parts_static, "ClockBody")
    return [body] + animated_objs


# ---------------------------------------------------------------------------
# Cycles Render Setup (for visual preview verification)
# ---------------------------------------------------------------------------

def setup_studio_render(cam_loc, target_loc, lens=50.0, res=(1024, 768), samples=48):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.render.resolution_x = res[0]
    scene.render.resolution_y = res[1]
    scene.render.image_settings.file_format = "PNG"

    # Dark moody navy studio backdrop matching KingCraft's palette
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.035, 0.055, 0.095, 1.0)
    bg.inputs["Strength"].default_value = 0.7

    # Key light (warm studio softbox)
    bpy.ops.object.light_add(type="AREA", location=(7.5, -7.0, 9.0))
    key = bpy.context.active_object
    key.data.energy = 680.0
    key.data.size = 5.5
    key.data.color = (1.0, 0.94, 0.84)
    direction = Vector(target_loc) - key.location
    key.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # Cool rim light
    bpy.ops.object.light_add(type="AREA", location=(-8.0, 6.5, 6.0))
    rim = bpy.context.active_object
    rim.data.energy = 380.0
    rim.data.size = 5.0
    rim.data.color = (0.72, 0.84, 1.0)
    rim_dir = Vector(target_loc) - rim.location
    rim.rotation_euler = rim_dir.to_track_quat("-Z", "Y").to_euler()

    # Fill light
    bpy.ops.object.light_add(type="AREA", location=(-5.0, -7.5, 4.5))
    fill = bpy.context.active_object
    fill.data.energy = 160.0
    fill.data.size = 6.0
    fill.data.color = (0.90, 0.93, 1.0)
    fill_dir = Vector(target_loc) - fill.location
    fill.rotation_euler = fill_dir.to_track_quat("-Z", "Y").to_euler()

    # Camera
    bpy.ops.object.camera_add(location=cam_loc)
    cam = bpy.context.active_object
    cam.data.lens = lens
    cam_dir = Vector(target_loc) - cam.location
    cam.rotation_euler = cam_dir.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam


# ---------------------------------------------------------------------------
# Main Pipeline
# ---------------------------------------------------------------------------

def generate_chess_set():
    clear_scene()
    maple_png = make_wood_texture("maple_grain.png", (0.86, 0.77, 0.61), (0.72, 0.59, 0.41), seed=11)
    walnut_png = make_wood_texture("walnut_grain.png", (0.29, 0.17, 0.095), (0.17, 0.095, 0.05), seed=22)
    frame_png = make_wood_texture("frame_wood.png", (0.22, 0.11, 0.055), (0.12, 0.055, 0.025), seed=33)
    boxwood_png = make_wood_texture("boxwood.png", (0.92, 0.86, 0.73), (0.82, 0.73, 0.56), seed=44, freq=18.0)

    mat_maple = make_pbr_image_mat("MapleSquare", maple_png, roughness=0.26, coat=0.38)
    mat_walnut = make_pbr_image_mat("WalnutSquare", walnut_png, roughness=0.28, coat=0.40)
    mat_frame = make_pbr_image_mat("FrameMahogany", frame_png, roughness=0.24, coat=0.48)
    mat_white_piece = make_pbr_image_mat("BoxwoodWhite", boxwood_png, roughness=0.22, coat=0.55)
    mat_black_piece = make_solid_mat("EbonyBlack", (0.048, 0.045, 0.042, 1.0), roughness=0.24, coat=0.58)
    mat_brass = make_solid_mat("BrushedBrass", (0.78, 0.60, 0.24, 1.0), roughness=0.24, metallic=0.92)
    mat_felt = make_solid_mat("GreenFelt", (0.06, 0.24, 0.11, 1.0), roughness=0.92, metallic=0.0)

    board = build_board(mat_maple, mat_walnut, mat_frame, mat_brass, mat_felt)
    p_p = build_pawn(mat_white_piece, mat_felt)
    p_r = build_rook(mat_white_piece, mat_felt)
    p_n = build_knight(mat_white_piece, mat_felt)
    p_b = build_bishop(mat_white_piece, mat_felt)
    p_q = build_queen(mat_white_piece, mat_felt)
    p_k = build_king(mat_white_piece, mat_felt)

    # Export clean glTF/GLB with board + 6 template pieces (Three.js instances all 32 pieces!)
    glb_path = os.path.join(OUT_MODELS_DIR, "chess_set.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print(f"[KingCraft] Exported {glb_path}")

    # Arrange all 32 pieces on the board for Cycles hero preview render
    templates = {"p": p_p, "r": p_r, "n": p_n, "b": p_b, "q": p_q, "k": p_k}
    for t in templates.values():
        t.hide_render = True
        t.hide_viewport = True

    back_rank = ["r", "n", "b", "q", "k", "b", "n", "r"]
    for f, kind in enumerate(back_rank):
        # White back rank
        w = templates[kind].copy()
        w.data = templates[kind].data.copy()
        w.location = (f - 3.5, -3.5, 0.0)
        w.hide_render = False
        w.hide_viewport = False
        bpy.context.collection.objects.link(w)
        # Black back rank (facing White)
        b = templates[kind].copy()
        b.data = templates[kind].data.copy()
        b.data.materials.clear()
        b.data.materials.append(mat_black_piece)
        b.location = (f - 3.5, 3.5, 0.0)
        b.rotation_euler = (0, 0, math.pi)
        b.hide_render = False
        b.hide_viewport = False
        bpy.context.collection.objects.link(b)
        # Pawns
        wp = templates["p"].copy()
        wp.data = templates["p"].data.copy()
        wp.location = (f - 3.5, -2.5, 0.0)
        wp.hide_render = False
        wp.hide_viewport = False
        bpy.context.collection.objects.link(wp)
        bp = templates["p"].copy()
        bp.data = templates["p"].data.copy()
        bp.data.materials.clear()
        bp.data.materials.append(mat_black_piece)
        bp.location = (f - 3.5, 2.5, 0.0)
        bp.hide_render = False
        bp.hide_viewport = False
        bpy.context.collection.objects.link(bp)

    setup_studio_render(cam_loc=(5.8, -9.8, 7.6), target_loc=(0.0, -0.3, 0.55), lens=44.0, res=(960, 640), samples=36)
    preview_path = os.path.join(RENDER_DIR, "board_preview.png")
    bpy.context.scene.render.filepath = preview_path
    bpy.ops.render.render(write_still=True)
    print(f"[KingCraft] Rendered {preview_path}")

    # Dedicated full-profile hero close-up of the White Knight (showing base, collar, head & ears)
    cam = bpy.context.scene.camera
    cam.location = Vector((-0.65, -4.15, 1.05))
    cam_dir = Vector((-2.5, -3.45, 0.72)) - cam.location
    cam.rotation_euler = cam_dir.to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 50.0
    closeup_path = os.path.join(RENDER_DIR, "knight_closeup.png")
    bpy.context.scene.render.filepath = closeup_path
    bpy.ops.render.render(write_still=True)
    print(f"[KingCraft] Rendered {closeup_path}")


def generate_chess_clock():
    clear_scene()
    frame_png = make_wood_texture("frame_wood.png", (0.24, 0.12, 0.06), (0.12, 0.055, 0.025), seed=77)
    dial_png = make_clock_face_texture(1024)

    mat_frame = make_pbr_image_mat("ClockWalnut", frame_png, roughness=0.22, coat=0.52)
    mat_dial = make_pbr_image_mat("ClockDial", dial_png, roughness=0.45, coat=0.08)
    mat_brass = make_solid_mat("ClockBrass", (0.80, 0.62, 0.25, 1.0), roughness=0.20, metallic=0.95)
    mat_red = make_solid_mat("ClockRedFlag", (0.82, 0.10, 0.09, 1.0), roughness=0.35, coat=0.25)
    mat_dark = make_solid_mat("ClockDark", (0.055, 0.055, 0.06, 1.0), roughness=0.35, metallic=0.45)
    mat_glass = make_solid_mat("ClockGlass", (0.95, 0.98, 1.0, 1.0), roughness=0.04, transmission=0.92, alpha=0.14)

    objs = build_chess_clock(mat_frame, mat_brass, mat_dial, mat_red, mat_dark, mat_glass)

    glb_path = os.path.join(OUT_MODELS_DIR, "chess_clock.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print(f"[KingCraft] Exported {glb_path}")

    # Pose left button depressed & hands angled for dramatic Cycles preview
    for o in objs:
        if o.name == "left_button":
            o.location.z -= 0.12
        elif o.name == "left_min":
            o.rotation_euler = (0, math.radians(-28), 0)
        elif o.name == "right_min":
            o.rotation_euler = (0, math.radians(15), 0)
        elif o.name == "left_hour":
            o.rotation_euler = (0, math.radians(120), 0)
        elif o.name == "right_hour":
            o.rotation_euler = (0, math.radians(-60), 0)

    setup_studio_render(cam_loc=(2.3, -6.4, 3.1), target_loc=(0.0, 0.0, 1.35), lens=50.0, res=(960, 640), samples=36)
    preview_path = os.path.join(RENDER_DIR, "clock_preview.png")
    bpy.context.scene.render.filepath = preview_path
    bpy.ops.render.render(write_still=True)
    print(f"[KingCraft] Rendered {preview_path}")


if __name__ == "__main__":
    generate_chess_set()
    generate_chess_clock()
    print("[KingCraft] Done generating all v0.6.0 3D assets.")
