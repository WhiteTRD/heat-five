import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUT_DIR = "/Users/apple/.gemini/antigravity/scratch/heat-five/public/assets/diorama"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, hex_rgb, roughness=0.82, metallic=0.04, emission_hex=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")

    def srgb_to_lin(c):
        return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92

    r = srgb_to_lin(((hex_rgb >> 16) & 255) / 255.0)
    g = srgb_to_lin(((hex_rgb >> 8) & 255) / 255.0)
    b = srgb_to_lin((hex_rgb & 255) / 255.0)

    bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if emission_hex is not None and emission_strength > 0:
        er = srgb_to_lin(((emission_hex >> 16) & 255) / 255.0)
        eg = srgb_to_lin(((emission_hex >> 8) & 255) / 255.0)
        eb = srgb_to_lin((emission_hex & 255) / 255.0)
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (er, eg, eb, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(name, size_xyz, loc_xyz, mat, bevel=0.02, segs=2, rot_xyz=(0, 0, 0), parent=None):
    mesh = bpy.data.meshes.new(name + "_mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size_xyz, verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            segments=segs,
            profile=0.5,
            affect='EDGES',
        )
    bm.to_mesh(mesh)
    bm.free()

    obj.location = loc_xyz
    obj.rotation_euler = rot_xyz
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_cyl(name, rad1, rad2, depth, verts_n, loc_xyz, mat, rot_xyz=(0, 0, 0), bevel=0.008, parent=None):
    mesh = bpy.data.meshes.new(name + "_mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=verts_n,
        radius1=rad1,
        radius2=rad2,
        depth=depth,
    )
    if bevel > 0:
        end_edges = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-4]
        if end_edges:
            bmesh.ops.bevel(bm, geom=end_edges, offset=bevel, segments=2, profile=0.5, affect='EDGES')
    bm.to_mesh(mesh)
    bm.free()

    obj.location = loc_xyz
    obj.rotation_euler = rot_xyz
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def build_lofted_prism(name, stations, mat, bevel=0.022, parent=None):
    """
    stations: list of (y_blender, half_w_bot, half_w_top, z_bot, z_top)
    Note: In Blender, -Y exports to glTF -Z (forward), +Z exports to glTF +Y (up), +X exports to glTF +X (right)!
    """
    mesh = bpy.data.meshes.new(name + "_mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    rings = []
    for (yb, hwb, hwt, zb, zt) in stations:
        v0 = bm.verts.new((-hwb, yb, zb))
        v1 = bm.verts.new((hwb, yb, zb))
        v2 = bm.verts.new((hwt, yb, zt))
        v3 = bm.verts.new((-hwt, yb, zt))
        rings.append((v0, v1, v2, v3))

    for i in range(len(rings) - 1):
        a0, a1, a2, a3 = rings[i]
        b0, b1, b2, b3 = rings[i + 1]
        bm.faces.new((a0, b0, b1, a1))  # bottom
        bm.faces.new((a1, b1, b2, a2))  # right
        bm.faces.new((a2, b2, b3, a3))  # top
        bm.faces.new((a3, b3, b0, a0))  # left

    # Cap front & back
    f0, f1, f2, f3 = rings[0]
    bm.faces.new((f0, f1, f2, f3))
    r0, r1, r2, r3 = rings[-1]
    bm.faces.new((r3, r2, r1, r0))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0:
        sharp_edges = [e for e in bm.edges if e.calc_face_angle(0.0) > 0.38]
        if sharp_edges:
            bmesh.ops.bevel(bm, geom=sharp_edges, offset=bevel, segments=2, profile=0.55, affect='EDGES')

    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def build_wheel_group(prefix, x_pos, y_pos, radius, width, mat_tire, mat_rim, mat_hub, root):
    grp = bpy.data.objects.new(prefix, None)
    grp.location = (x_pos, y_pos, radius)
    bpy.context.collection.objects.link(grp)
    grp.parent = root

    sign = 1.0 if x_pos > 0 else -1.0
    add_cyl(f"{prefix}_tire", radius, radius, width, 24, (0, 0, 0), mat_tire, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.022, parent=grp)
    add_cyl(f"{prefix}_rim", radius * 0.64, radius * 0.64, width * 1.03, 18, (0, 0, 0), mat_rim, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.01, parent=grp)
    add_cyl(f"{prefix}_dish", radius * 0.50, radius * 0.50, width * 1.06, 16, (sign * 0.005, 0, 0), mat_tire, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.005, parent=grp)
    for s in range(5):
        ang = (s / 5.0) * math.pi * 2.0
        cy = math.cos(ang) * radius * 0.28
        cz = math.sin(ang) * radius * 0.28
        add_box(f"{prefix}_spoke_{s}", (0.03, 0.055, radius * 0.52), (sign * width * 0.49, cy, cz), mat_rim, bevel=0.006, rot_xyz=(ang, 0, 0), parent=grp)
    add_cyl(f"{prefix}_cap", radius * 0.17, radius * 0.17, 0.04, 14, (sign * width * 0.51, 0, 0), mat_hub, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.006, parent=grp)
    return grp


def export_glb(filepath):
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        export_apply=True,
        export_yup=True,
        export_materials='EXPORT',
    )
    print("Exported:", filepath)


# ==============================================================================
# 1. HERO 1990s BOXY SEDAN (1:1 Butter-Cream Sedan with Sunroof from Reference!)
# ==============================================================================
def build_sedan_90s():
    clear_scene()
    root = bpy.data.objects.new("Sedan90s", None)
    bpy.context.collection.objects.link(root)

    mat_body = make_mat("CarBodyPaint", 0xFFF4B8, roughness=0.72, metallic=0.04)
    mat_trim = make_mat("DarkTrim", 0x18262A, roughness=0.86, metallic=0.08)
    mat_glass = make_mat("CabinGlass", 0x0F232A, roughness=0.20, metallic=0.18)
    mat_sunroof = make_mat("SunroofGlass", 0x0C1C22, roughness=0.18, metallic=0.20)
    mat_tire = make_mat("TireRubber", 0x141F23, roughness=0.90, metallic=0.02)
    mat_rim = make_mat("AlloyRim", 0x7A918E, roughness=0.52, metallic=0.35)
    mat_head = make_mat("HeadlightLens", 0xFFF7D6, roughness=0.2, emission_hex=0xFFE9A6, emission_strength=1.8)
    mat_amber = make_mat("AmberCorner", 0xF59E2D, roughness=0.3, emission_hex=0xF59422, emission_strength=1.6)
    mat_tail = make_mat("TaillightLens", 0xC93424, roughness=0.3, emission_hex=0xE03A26, emission_strength=1.8)
    mat_dash_glow = make_mat("InteriorWarm", 0xE88C42, roughness=0.6, emission_hex=0xEA8E44, emission_strength=1.6)

    # Smoothly tapered 1994 Crown Victoria / Camry aerodynamic nose & rear planform!
    lower_stations = [
        (-2.40, 0.50, 0.52, 0.27, 0.65),  # Curved front nose center
        (-2.28, 0.74, 0.76, 0.24, 0.70),  # Curved front corner arc
        (-2.04, 0.86, 0.88, 0.22, 0.75),  # Front fender wrap
        (-1.42, 0.90, 0.91, 0.21, 0.81),  # Front axle
        (-0.74, 0.91, 0.91, 0.21, 0.85),  # Base of windshield (cowl)
        (0.86,  0.91, 0.90, 0.21, 0.86),  # Base of C-pillar
        (1.52,  0.90, 0.89, 0.22, 0.86),  # Rear axle
        (2.18,  0.85, 0.83, 0.25, 0.83),  # Rear quarter taper
        (2.38,  0.70, 0.68, 0.28, 0.79),  # Gently curved tail panel
    ]
    build_lofted_prism("body_lower", lower_stations, mat_body, bevel=0.036, parent=root)

    # Sculpted curved 90s hood panel
    hood_stations = [
        (-2.30, 0.44, 0.43, 0.66, 0.705),
        (-2.06, 0.66, 0.64, 0.72, 0.765),
        (-1.45, 0.76, 0.74, 0.78, 0.830),
        (-0.78, 0.79, 0.77, 0.82, 0.862),
    ]
    build_lofted_prism("hood_panel", hood_stations, mat_body, bevel=0.016, parent=root)

    # Raised trunk deck panel
    trunk_stations = [
        (1.08, 0.76, 0.74, 0.83, 0.880),
        (2.26, 0.66, 0.64, 0.79, 0.835),
    ]
    build_lofted_prism("trunk_panel", trunk_stations, mat_body, bevel=0.016, parent=root)

    # Inset dark cabin glass core (strictly lower than the painted roof panel so NO black bar crosses the roof!)
    glass_stations = [
        (-0.80, 0.79, 0.650, 0.84, 0.87),
        (-0.30, 0.81, 0.655, 0.84, 1.345),
        (0.68,  0.81, 0.650, 0.85, 1.342),
        (1.16,  0.78, 0.635, 0.86, 0.89),
    ]
    build_lofted_prism("cabin_glass", glass_stations, mat_glass, bevel=0.014, parent=root)

    # Full-span painted cream roof cap covering the entire top from windshield header (-0.34) to rear window header (+0.72)!
    roof_stations = [
        (-0.34, 0.695, 0.682, 1.335, 1.385),
        (0.20,  0.700, 0.686, 1.340, 1.390),
        (0.73,  0.690, 0.676, 1.332, 1.382),
    ]
    build_lofted_prism("roof_panel", roof_stations, mat_body, bevel=0.018, parent=root)

    # SIGNATURE RECTANGULAR DARK SUNROOF + TRIM FRAME ON CREAM ROOF (1:1 Reference Photo!)
    add_box("sunroof_frame", (0.76, 0.44, 0.024), (0.0, 0.04, 1.384), mat_trim, bevel=0.006, parent=root)
    add_box("sunroof_glass", (0.70, 0.38, 0.028), (0.0, 0.04, 1.386), mat_sunroof, bevel=0.004, parent=root)

    # Clean painted A-pillars, roof rails, C-pillars & crisp B/quarter window dividers!
    for sx in (-1.0, 1.0):
        # Painted roof side rail connecting A to C pillar cleanly above side windows
        add_box(f"roof_rail_{sx}", (0.065, 1.08, 0.055), (sx * 0.675, 0.19, 1.355), mat_body, bevel=0.010, parent=root)
        # Sloped A-pillar framing windshield
        add_box(f"a_pillar_{sx}", (0.072, 0.66, 0.062), (sx * 0.73, -0.56, 1.11), mat_body, bevel=0.010, rot_xyz=(0.76, 0, sx * -0.14), parent=root)
        # B-pillar (dark trim divider between front & rear door glass)
        add_box(f"b_pillar_{sx}", (0.045, 0.075, 0.49), (sx * 0.755, 0.14, 1.09), mat_trim, bevel=0.005, rot_xyz=(0, sx * -0.27, 0), parent=root)
        # Rear quarter window divider bar
        add_box(f"q_div_{sx}", (0.04, 0.04, 0.45), (sx * 0.75, 0.62, 1.09), mat_trim, bevel=0.004, rot_xyz=(-0.18, sx * -0.27, 0), parent=root)
        # Wide painted 90s C-pillar sail panel framing rear window cleanly!
        add_box(f"c_pillar_{sx}", (0.088, 0.62, 0.095), (sx * 0.72, 0.94, 1.11), mat_body, bevel=0.012, rot_xyz=(-0.75, 0, sx * 0.14), parent=root)
        # Aerodynamic painted side mirrors
        add_box(f"mirror_{sx}", (0.17, 0.11, 0.085), (sx * 0.92, -0.58, 0.90), mat_body, bevel=0.016, parent=root)
        add_box(f"mirror_arm_{sx}", (0.09, 0.08, 0.04), (sx * 0.84, -0.58, 0.88), mat_trim, bevel=0.005, parent=root)
        # Black side door rub-strip + door seam grooves + handles
        add_box(f"side_molding_{sx}", (0.032, 2.48, 0.048), (sx * 0.910, 0.05, 0.50), mat_trim, bevel=0.006, parent=root)
        add_box(f"door_handle_f_{sx}", (0.030, 0.14, 0.034), (sx * 0.910, -0.02, 0.74), mat_trim, bevel=0.005, parent=root)
        add_box(f"door_handle_r_{sx}", (0.030, 0.14, 0.034), (sx * 0.910, 0.62, 0.75), mat_trim, bevel=0.005, parent=root)
        add_box(f"seam_f_{sx}", (0.014, 0.015, 0.52), (sx * 0.908, -0.68, 0.54), mat_trim, bevel=0.002, parent=root)
        add_box(f"seam_m_{sx}", (0.014, 0.015, 0.53), (sx * 0.908, 0.14, 0.55), mat_trim, bevel=0.002, parent=root)
        add_box(f"seam_r_{sx}", (0.014, 0.015, 0.50), (sx * 0.902, 0.88, 0.56), mat_trim, bevel=0.002, parent=root)

    # Warm orange interior driver dashboard/door-sill accent visible through side glass!
    add_box("interior_warm_accent", (0.20, 0.32, 0.06), (0.58, -0.24, 0.89), mat_dash_glow, bevel=0.01, parent=root)

    # Cowl vent & windshield wipers
    add_box("cowl_grille", (1.38, 0.10, 0.028), (0, -0.78, 0.858), mat_trim, bevel=0.005, parent=root)
    add_box("wiper_l", (0.50, 0.024, 0.02), (-0.25, -0.75, 0.878), mat_trim, bevel=0.003, rot_xyz=(0, 0, -0.12), parent=root)
    add_box("wiper_r", (0.50, 0.024, 0.02), (0.28, -0.75, 0.878), mat_trim, bevel=0.003, rot_xyz=(0, 0, -0.12), parent=root)

    # Curved 3-piece aerodynamic 90s front & rear bumpers + black rub strips!
    add_box("front_bumper_c", (1.06, 0.22, 0.22), (0, -2.37, 0.36), mat_body, bevel=0.04, parent=root)
    add_box("front_strip_c", (1.08, 0.24, 0.052), (0, -2.38, 0.42), mat_trim, bevel=0.01, parent=root)
    for sx in (-1.0, 1.0):
        add_box(f"front_bumper_w_{sx}", (0.46, 0.28, 0.22), (sx * 0.66, -2.27, 0.36), mat_body, bevel=0.04, rot_xyz=(0, 0, sx * 0.34), parent=root)
        add_box(f"front_strip_w_{sx}", (0.48, 0.29, 0.052), (sx * 0.67, -2.28, 0.42), mat_trim, bevel=0.01, rot_xyz=(0, 0, sx * 0.34), parent=root)

    add_box("rear_bumper_c", (1.36, 0.24, 0.24), (0, 2.34, 0.40), mat_body, bevel=0.04, parent=root)
    add_box("rear_bumper_strip", (1.42, 0.26, 0.054), (0, 2.35, 0.46), mat_trim, bevel=0.01, parent=root)

    # Curved flush front grille + angled headlights + wrap-around amber corner blinkers!
    add_box("front_grille", (0.68, 0.09, 0.14), (0, -2.39, 0.56), mat_trim, bevel=0.015, parent=root)
    for sx in (-1.0, 1.0):
        add_box(f"headlight_{sx}", (0.34, 0.09, 0.115), (sx * 0.50, -2.33, 0.57), mat_head, bevel=0.012, rot_xyz=(0, 0, sx * 0.24), parent=root)
        add_box(f"amber_corner_{sx}", (0.16, 0.18, 0.115), (sx * 0.74, -2.22, 0.57), mat_amber, bevel=0.014, rot_xyz=(0, 0, sx * 0.42), parent=root)
        add_box(f"taillight_{sx}", (0.36, 0.08, 0.14), (sx * 0.54, 2.36, 0.64), mat_tail, bevel=0.012, parent=root)
        add_box(f"tail_amber_{sx}", (0.12, 0.14, 0.14), (sx * 0.74, 2.31, 0.64), mat_amber, bevel=0.012, parent=root)
    add_box("rear_plate_trim", (0.40, 0.06, 0.13), (0, 2.36, 0.63), mat_trim, bevel=0.006, parent=root)

    # Dark wheel well liners so arches look solid & deep
    for (wx, wy) in [(-0.74, -1.42), (0.74, -1.42), (-0.74, 1.44), (0.74, 1.44)]:
        add_cyl(f"well_{wx}_{wy}", 0.37, 0.37, 0.28, 16, (wx, wy, 0.34), mat_trim, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.0, parent=root)

    # 4 Separate Wheels (FL, FR, RL, RR)
    build_wheel_group("wheel_fl", -0.82, -1.42, 0.33, 0.22, mat_tire, mat_rim, mat_trim, root)
    build_wheel_group("wheel_fr",  0.82, -1.42, 0.33, 0.22, mat_tire, mat_rim, mat_trim, root)
    build_wheel_group("wheel_rl", -0.82,  1.44, 0.33, 0.22, mat_tire, mat_rim, mat_trim, root)
    build_wheel_group("wheel_rr",  0.82,  1.44, 0.33, 0.22, mat_tire, mat_rim, mat_trim, root)

    export_glb(os.path.join(OUT_DIR, "sedan_90s.glb"))


# ==============================================================================
# 2. BOXY "FERTALE" DELIVERY STEP-VAN (1:1 Reference Photo!)
# ==============================================================================
def build_step_van():
    clear_scene()
    root = bpy.data.objects.new("StepVan", None)
    bpy.context.collection.objects.link(root)

    mat_van = make_mat("VanPaint", 0x7A9989, roughness=0.84, metallic=0.06)
    mat_van_roof = make_mat("VanRoof", 0x88A798, roughness=0.82, metallic=0.05)
    mat_van_seam = make_mat("VanSeam", 0x678577, roughness=0.84, metallic=0.05)
    mat_trim = make_mat("VanTrim", 0x16262A, roughness=0.88, metallic=0.08)
    mat_glass = make_mat("VanGlass", 0x241F23, roughness=0.25, metallic=0.12)
    mat_letter = make_mat("FertaleRed", 0x5E1F1A, roughness=0.80, metallic=0.02)
    mat_tire = make_mat("VanTire", 0x131E22, roughness=0.92, metallic=0.02)
    mat_rim = make_mat("VanSteelRim", 0x35484B, roughness=0.65, metallic=0.28)
    mat_head = make_mat("VanHead", 0xE6E8DC, roughness=0.35)
    mat_amber = make_mat("VanAmber", 0xD97F28, roughness=0.4)

    # Main boxy cargo cube (y from -0.75 to +2.68, width 2.08m, height up to 2.52m)
    add_box("cargo_box", (2.08, 3.44, 1.98), (0, 0.96, 1.48), mat_van, bevel=0.032, parent=root)
    # Slightly inset roof cap + 5 subtle sheet-metal roof ribs + rooftop vent hatch (exact details from photo!)
    add_box("roof_cap", (2.00, 3.36, 0.05), (0, 0.96, 2.48), mat_van_roof, bevel=0.015, parent=root)
    for ry in (-0.45, 0.25, 0.95, 1.65, 2.35):
        add_box(f"roof_seam_{ry}", (2.00, 0.022, 0.018), (0, ry, 2.502), mat_van_seam, bevel=0.004, parent=root)
    # Small front-left roof vent hatch visible in photo!
    add_box("roof_vent", (0.28, 0.42, 0.055), (-0.52, -0.32, 2.51), mat_van_roof, bevel=0.008, parent=root)
    add_box("roof_vent_rim", (0.31, 0.45, 0.018), (-0.52, -0.32, 2.495), mat_van_seam, bevel=0.004, parent=root)

    # Cab & Sloped Hood section (y from -2.62 to -0.74)
    cab_stations = [
        (-2.60, 0.94, 0.92, 0.34, 1.12),  # Nose front
        (-1.82, 1.01, 0.99, 0.32, 1.24),  # Base of windshield
        (-1.52, 1.02, 0.98, 0.32, 2.36),  # Top of sloped windshield
        (-0.72, 1.03, 1.01, 0.32, 2.45),  # Joins cargo box
    ]
    build_lofted_prism("cab_hull", cab_stations, mat_van, bevel=0.028, parent=root)

    # Sleek hood louvers / vents on top of sloped nose (visible in photo!)
    for sx in (-0.42, 0.42):
        add_box(f"hood_vent_{sx}", (0.24, 0.075, 0.018), (sx, -2.24, 1.18), mat_trim, bevel=0.003, rot_xyz=(0.15, 0, 0), parent=root)

    # Split 2-pane flat front windshield
    for sx in (-1.0, 1.0):
        add_box(f"windshield_{sx}", (0.84, 0.04, 1.02), (sx * 0.46, -1.68, 1.80), mat_glass, bevel=0.008, rot_xyz=(-0.26, 0, 0), parent=root)
        # Side sliding cab door frame + window
        add_box(f"cab_door_seam_{sx}", (0.02, 0.86, 1.88), (sx * 1.035, -1.16, 1.34), mat_trim, bevel=0.004, parent=root)
        add_box(f"cab_door_fill_{sx}", (0.024, 0.82, 1.84), (sx * 1.038, -1.16, 1.34), mat_van, bevel=0.006, parent=root)
        add_box(f"cab_side_win_{sx}", (0.035, 0.62, 0.66), (sx * 1.042, -1.16, 1.76), mat_glass, bevel=0.006, parent=root)
        add_box(f"van_mirror_{sx}", (0.14, 0.08, 0.24), (sx * 1.14, -1.62, 1.74), mat_trim, bevel=0.008, parent=root)
        # Horizontal lower side rub rail on cargo box
        add_box(f"cargo_rail_{sx}", (0.03, 3.42, 0.06), (sx * 1.045, 0.96, 0.68), mat_trim, bevel=0.005, parent=root)

    # Front grille, headlights, blinkers & heavy step bumpers
    add_box("van_grille", (1.16, 0.07, 0.34), (0, -2.61, 0.78), mat_trim, bevel=0.01, parent=root)
    for sx in (-1.0, 1.0):
        add_box(f"van_hl_{sx}", (0.24, 0.07, 0.20), (sx * 0.76, -2.60, 0.82), mat_head, bevel=0.008, parent=root)
        add_box(f"van_amb_{sx}", (0.22, 0.07, 0.09), (sx * 0.76, -2.60, 0.62), mat_amber, bevel=0.006, parent=root)
    add_box("van_f_bumper", (2.06, 0.22, 0.18), (0, -2.66, 0.40), mat_trim, bevel=0.02, parent=root)
    add_box("van_r_bumper", (2.10, 0.26, 0.18), (0, 2.74, 0.44), mat_trim, bevel=0.02, parent=root)

    # 3D Crisp Extruded "FERTALE" Side Lettering (Left & Right sides!)
    for side_sign, rot_z in [(-1.0, -math.pi * 0.5), (1.0, math.pi * 0.5)]:
        font_curve = bpy.data.curves.new(type="FONT", name=f"FertaleCurve_{side_sign}")
        font_curve.body = "FERTALE"
        font_curve.size = 0.34
        font_curve.space_character = 1.08
        font_curve.extrude = 0.008
        font_curve.align_x = 'CENTER'
        font_curve.align_y = 'CENTER'
        txt_obj = bpy.data.objects.new(f"FertaleText_{side_sign}", font_curve)
        bpy.context.collection.objects.link(txt_obj)
        bpy.context.view_layer.objects.active = txt_obj
        txt_obj.select_set(True)
        bpy.ops.object.convert(target='MESH')
        txt_obj.select_set(False)
        txt_obj.rotation_euler = (math.pi * 0.5, 0, rot_z)
        txt_obj.location = (side_sign * 1.046, 1.25, 1.02)
        txt_obj.data.materials.append(mat_letter)
        txt_obj.parent = root

    build_wheel_group("wheel_fl", -0.88, -1.68, 0.38, 0.25, mat_tire, mat_rim, mat_trim, root)
    build_wheel_group("wheel_fr",  0.88, -1.68, 0.38, 0.25, mat_tire, mat_rim, mat_trim, root)
    build_wheel_group("wheel_rl", -0.88,  1.65, 0.38, 0.25, mat_tire, mat_rim, mat_trim, root)
    build_wheel_group("wheel_rr",  0.88,  1.65, 0.38, 0.25, mat_tire, mat_rim, mat_trim, root)

    export_glb(os.path.join(OUT_DIR, "step_van.glb"))


# ==============================================================================
# 3. CHUNKY STREET PROPS PACK (Hydrant, Bollard, Paybox, No-Turn Sign, Streetlamps, Trashbin)
# ==============================================================================
def build_street_props():
    clear_scene()

    mat_hydrant = make_mat("HydrantRust", 0x963820, roughness=0.78, metallic=0.08)
    mat_iron = make_mat("DarkCastIron", 0x263638, roughness=0.80, metallic=0.22)
    mat_pole = make_mat("PoleSteel", 0x3A4F52, roughness=0.72, metallic=0.30)
    mat_sign_red = make_mat("SignRed", 0x7A2722, roughness=0.76, metallic=0.05)
    mat_sign_cream = make_mat("SignCream", 0xC4C9BC, roughness=0.80, metallic=0.02)
    mat_lamp_glow = make_mat("LampWarm", 0xFFF2CC, roughness=0.3, emission_hex=0xFFE6A3, emission_strength=2.5)

    # A. Fire Hydrant (prop_hydrant)
    hyd = bpy.data.objects.new("prop_hydrant", None)
    bpy.context.collection.objects.link(hyd)
    add_cyl("hyd_base", 0.26, 0.24, 0.10, 16, (0, 0, 0.05), mat_hydrant, bevel=0.012, parent=hyd)
    add_cyl("hyd_body", 0.19, 0.20, 0.62, 14, (0, 0, 0.38), mat_hydrant, bevel=0.014, parent=hyd)
    add_cyl("hyd_flange", 0.24, 0.24, 0.07, 16, (0, 0, 0.70), mat_hydrant, bevel=0.012, parent=hyd)
    add_cyl("hyd_dome", 0.20, 0.08, 0.18, 14, (0, 0, 0.82), mat_hydrant, bevel=0.015, parent=hyd)
    add_cyl("hyd_nut", 0.06, 0.06, 0.08, 6, (0, 0, 0.93), mat_hydrant, bevel=0.008, parent=hyd)
    for sx in (-1.0, 1.0):
        add_cyl(f"hyd_noz_{sx}", 0.095, 0.095, 0.22, 12, (sx * 0.22, 0, 0.54), mat_hydrant, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.01, parent=hyd)
    add_cyl("hyd_front_noz", 0.115, 0.115, 0.20, 12, (0, -0.20, 0.48), mat_hydrant, rot_xyz=(math.pi * 0.5, 0, 0), bevel=0.01, parent=hyd)

    # B. Cast-Iron Stepped Bollard (prop_bollard)
    bol = bpy.data.objects.new("prop_bollard", None)
    bpy.context.collection.objects.link(bol)
    add_cyl("bol_ring", 0.28, 0.28, 0.04, 18, (0, 0, 0.02), mat_iron, bevel=0.008, parent=bol)
    add_cyl("bol_low", 0.16, 0.15, 0.42, 16, (0, 0, 0.24), mat_iron, bevel=0.01, parent=bol)
    add_cyl("bol_collar", 0.18, 0.18, 0.06, 16, (0, 0, 0.46), mat_iron, bevel=0.01, parent=bol)
    add_cyl("bol_top", 0.13, 0.12, 0.36, 16, (0, 0, 0.66), mat_iron, bevel=0.012, parent=bol)
    add_cyl("bol_cap", 0.08, 0.08, 0.06, 12, (0, 0, 0.86), mat_iron, bevel=0.01, parent=bol)

    # C. Pay / Parking Meter Box (prop_paybox)
    pay = bpy.data.objects.new("prop_paybox", None)
    bpy.context.collection.objects.link(pay)
    add_box("pay_base", (0.28, 0.28, 0.06), (0, 0, 0.03), mat_iron, bevel=0.008, parent=pay)
    add_cyl("pay_post", 0.065, 0.065, 0.68, 12, (0, 0, 0.38), mat_iron, bevel=0.005, parent=pay)
    add_box("pay_head", (0.36, 0.28, 0.44), (0, 0, 0.92), mat_pole, bevel=0.018, parent=pay)
    add_box("pay_visor", (0.38, 0.30, 0.06), (0, -0.02, 1.14), mat_iron, bevel=0.01, parent=pay)

    # D. No-Turn Red Square Street Sign with Crossbar (prop_sign)
    sgn = bpy.data.objects.new("prop_sign", None)
    bpy.context.collection.objects.link(sgn)
    add_cyl("sgn_base", 0.16, 0.16, 0.05, 14, (0, 0, 0.025), mat_iron, bevel=0.008, parent=sgn)
    add_cyl("sgn_post", 0.055, 0.050, 2.85, 12, (0, 0, 1.425), mat_iron, bevel=0.004, parent=sgn)
    add_box("sgn_crossbar", (0.98, 0.08, 0.08), (0, 0, 2.76), mat_iron, bevel=0.01, parent=sgn)
    for sx in (-0.42, 0.42):
        add_box(f"sgn_end_{sx}", (0.14, 0.12, 0.12), (sx, 0, 2.76), mat_pole, bevel=0.012, parent=sgn)
    add_box("sgn_plate", (0.86, 0.05, 0.86), (0, -0.04, 2.12), mat_sign_red, bevel=0.016, parent=sgn)
    add_cyl("sgn_disc", 0.28, 0.28, 0.06, 18, (0, -0.045, 2.12), mat_sign_cream, rot_xyz=(math.pi * 0.5, 0, 0), bevel=0.005, parent=sgn)
    add_box("sgn_slash", (0.50, 0.068, 0.09), (0, -0.048, 2.12), mat_iron, bevel=0.005, rot_xyz=(0, 0.78, 0), parent=sgn)

    # E. Curved Gooseneck Streetlamp (prop_streetlamp — seamless curved arm overhanging toward -Y + outer ladder!)
    lmp = bpy.data.objects.new("prop_streetlamp", None)
    bpy.context.collection.objects.link(lmp)
    add_cyl("lmp_base", 0.22, 0.16, 0.45, 14, (0, 0, 0.225), mat_pole, bevel=0.012, parent=lmp)
    add_cyl("lmp_shaft", 0.075, 0.056, 4.45, 12, (0, 0, 2.55), mat_pole, bevel=0.004, parent=lmp)
    # Seamless 3-piece curved gooseneck arch from shaft top (0, 0, 4.72) -> lamp head (0, -1.62, 5.10)
    add_box("lmp_arm1", (0.068, 0.62, 0.068), (0, -0.22, 4.86), mat_pole, bevel=0.01, rot_xyz=(-0.56, 0, 0), parent=lmp)
    add_box("lmp_arm2", (0.064, 1.05, 0.064), (0, -0.92, 5.06), mat_pole, bevel=0.01, rot_xyz=(-0.14, 0, 0), parent=lmp)
    add_box("lmp_head", (0.26, 0.56, 0.12), (0, -1.60, 5.10), mat_iron, bevel=0.016, parent=lmp)
    add_box("lmp_lens", (0.20, 0.44, 0.04), (0, -1.60, 5.03), mat_lamp_glow, bevel=0.006, parent=lmp)
    # Side utility ladder bracket on the outer (+Y) side of the pole (1:1 like right-side lamp in reference photo!)
    for lz in (2.5, 3.0, 3.5, 4.0):
        add_box(f"lmp_rung_{lz}", (0.03, 0.26, 0.03), (0, 0.15, lz), mat_iron, bevel=0.004, parent=lmp)
    for sx in (-0.11, 0.11):
        add_box(f"lmp_rail_{sx}", (0.032, 0.032, 1.80), (sx, 0.26, 3.25), mat_iron, bevel=0.004, parent=lmp)

    # F. Corner Cylindrical Trashbin (prop_trashbin)
    trb = bpy.data.objects.new("prop_trashbin", None)
    bpy.context.collection.objects.link(trb)
    add_cyl("trb_body", 0.28, 0.30, 0.78, 16, (0, 0, 0.39), mat_pole, bevel=0.014, parent=trb)
    add_cyl("trb_lid", 0.31, 0.18, 0.16, 16, (0, 0, 0.85), mat_iron, bevel=0.014, parent=trb)

    export_glb(os.path.join(OUT_DIR, "street_props.glb"))


# ==============================================================================
# 4. ARCHITECTURAL DIORAMA BUILDINGS WITH BEVELED SNOW CAPS & WARM WINDOWS
# ==============================================================================
def build_diorama_buildings():
    clear_scene()

    mat_brick = make_mat("DarkBrick", 0x362423, roughness=0.88, metallic=0.02)
    mat_brick_trim = make_mat("BrickTrim", 0x241819, roughness=0.85, metallic=0.05)
    mat_concrete = make_mat("SageConcrete", 0x7E9E94, roughness=0.86, metallic=0.02)
    mat_conc_dark = make_mat("ConcreteDark", 0x5C7872, roughness=0.88, metallic=0.03)
    mat_right_wall = make_mat("RightWall", 0x627768, roughness=0.86, metallic=0.02)
    mat_snow_cap = make_mat("RoofSnow", 0xB8D6C6, roughness=0.88, metallic=0.01)
    mat_win_dark = make_mat("WindowDark", 0x16262B, roughness=0.25, metallic=0.12)
    mat_win_warm = make_mat("WindowWarm", 0xDF823A, roughness=0.35, emission_hex=0xE8883C, emission_strength=2.2)

    # 1. Left Foreground Burgundy Brick Storefront (bld_brick_corner: 9.0m wide x 11.5m deep x 9.6m tall)
    b1 = bpy.data.objects.new("bld_brick_corner", None)
    bpy.context.collection.objects.link(b1)
    add_box("b1_hull", (8.6, 11.2, 9.2), (0, 0, 4.6), mat_brick, bevel=0.04, parent=b1)
    # Classical stepped roof cornice + thick beveled snow cap
    add_box("b1_cornice", (9.1, 11.7, 0.38), (0, 0, 9.15), mat_brick_trim, bevel=0.03, parent=b1)
    add_box("b1_roof_snow", (9.0, 11.6, 0.34), (0, 0, 9.48), mat_snow_cap, bevel=0.09, segs=3, parent=b1)
    # Corner vertical pilasters
    for sy in (-5.5, 0.0, 5.5):
        add_box(f"b1_pil_{sy}", (0.28, 0.45, 9.0), (4.32, sy, 4.5), mat_brick_trim, bevel=0.02, parent=b1)
    # Protruding shopfront awning along +X street face + snow blanket on awning!
    add_box("b1_awning", (1.65, 11.6, 0.28), (4.95, 0, 3.35), mat_brick_trim, bevel=0.025, parent=b1)
    add_box("b1_awning_snow", (1.62, 11.5, 0.26), (4.95, 0, 3.58), mat_snow_cap, bevel=0.08, segs=3, parent=b1)
    # Glowing warm amber ground-floor shop windows + dark frames
    for wy, is_warm in [(-3.2, False), (0.0, True), (3.2, True)]:
        add_box(f"b1_shop_frame_{wy}", (0.18, 2.35, 1.85), (4.30, wy, 1.85), mat_brick_trim, bevel=0.015, parent=b1)
        add_box(f"b1_shop_glass_{wy}", (0.12, 2.05, 1.58), (4.34, wy, 1.85), mat_win_warm if is_warm else mat_win_dark, bevel=0.008, parent=b1)
    # Upper floor recessed windows + sills
    for wz in (5.3, 7.5):
        for wy in (-3.4, -1.1, 1.2, 3.5):
            add_box(f"b1_uwin_{wz}_{wy}", (0.18, 1.15, 1.42), (4.28, wy, wz), mat_win_dark, bevel=0.01, parent=b1)
            add_box(f"b1_sill_{wz}_{wy}", (0.30, 1.30, 0.12), (4.36, wy, wz - 0.74), mat_brick_trim, bevel=0.012, parent=b1)

    # 2. Left Midground Sage-Concrete Stepped Warehouse (bld_warehouse: 8.8m wide x 14.0m deep x 5.6m tall)
    b2 = bpy.data.objects.new("bld_warehouse", None)
    bpy.context.collection.objects.link(b2)
    add_box("b2_hull", (8.6, 13.6, 5.2), (0, 0, 2.6), mat_concrete, bevel=0.04, parent=b2)
    add_box("b2_parapet_f", (0.42, 13.8, 0.85), (4.22, 0, 5.45), mat_conc_dark, bevel=0.025, parent=b2)
    add_box("b2_parapet_snow", (0.46, 13.8, 0.22), (4.22, 0, 5.95), mat_snow_cap, bevel=0.06, segs=3, parent=b2)
    add_box("b2_roof_snow", (8.2, 13.2, 0.24), (-0.1, 0, 5.28), mat_snow_cap, bevel=0.07, segs=3, parent=b2)
    # Rooftop square HVAC vents with snow caps (visible upper-left in photo!)
    for (vx, vy, vs) in [(1.4, 3.8, 0.95), (-1.2, -2.4, 1.35)]:
        add_box(f"b2_vent_{vy}", (vs, vs, 0.68), (vx, vy, 5.65), mat_conc_dark, bevel=0.02, parent=b2)
        add_box(f"b2_vent_snow_{vy}", (vs * 1.04, vs * 1.04, 0.16), (vx, vy, 6.04), mat_snow_cap, bevel=0.04, parent=b2)
    # Recessed garage/service doors along +X street wall (offset +4.33 so zero coplanar z-fighting with hull!)
    for gy in (-3.6, 2.8):
        add_box(f"b2_door_frame_{gy}", (0.24, 2.6, 2.8), (4.28, gy, 1.4), mat_conc_dark, bevel=0.015, parent=b2)
        add_box(f"b2_door_in_{gy}", (0.14, 2.25, 2.55), (4.35, gy, 1.35), mat_win_dark, bevel=0.01, parent=b2)

    # 3. Right Side Overhanging Storefront Building (bld_right_shop: 9.0m wide x 15.0m deep x 8.2m tall, faces -X!)
    b3 = bpy.data.objects.new("bld_right_shop", None)
    bpy.context.collection.objects.link(b3)
    add_box("b3_hull", (8.8, 14.8, 7.8), (0, 0, 3.9), mat_right_wall, bevel=0.04, parent=b3)
    add_box("b3_roof_trim", (9.2, 15.2, 0.34), (0, 0, 7.92), mat_brick_trim, bevel=0.025, parent=b3)
    add_box("b3_roof_snow", (9.1, 15.1, 0.30), (0, 0, 8.20), mat_snow_cap, bevel=0.08, segs=3, parent=b3)
    # Crisp wide modern canopy overhanging the right sidewalk (-X) with bright snow cap!
    add_box("b3_canopy", (1.95, 15.0, 0.26), (-5.05, 0, 3.65), mat_brick_trim, bevel=0.02, parent=b3)
    add_box("b3_canopy_snow", (1.92, 14.9, 0.24), (-5.05, 0, 3.86), mat_snow_cap, bevel=0.07, segs=3, parent=b3)
    for wy in (-4.2, 0.0, 4.2):
        add_box(f"b3_win_{wy}", (0.18, 2.8, 2.2), (-4.38, wy, 1.75), mat_win_dark, bevel=0.012, parent=b3)

    export_glb(os.path.join(OUT_DIR, "diorama_buildings.glb"))


if __name__ == "__main__":
    build_sedan_90s()
    build_step_van()
    build_street_props()
    build_diorama_buildings()
