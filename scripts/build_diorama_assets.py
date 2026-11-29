import bpy
import bmesh
import math
import os
import tempfile
import numpy as np
from mathutils import Vector, Euler

OUT_DIR = "/Users/apple/.gemini/antigravity/scratch/heat-five/public/assets/diorama"
os.makedirs(OUT_DIR, exist_ok=True)
TMP_TEX_DIR = tempfile.mkdtemp(prefix="diorama_tex_")


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for block in list(bpy.data.meshes):
        bpy.data.meshes.remove(block)
    for block in list(bpy.data.materials):
        bpy.data.materials.remove(block)
    for block in list(bpy.data.images):
        bpy.data.images.remove(block)
    for block in list(bpy.data.curves):
        bpy.data.curves.remove(block)


def srgb_hex_to_rgb01(hex_val):
    r = ((hex_val >> 16) & 255) / 255.0
    g = ((hex_val >> 8) & 255) / 255.0
    b = (hex_val & 255) / 255.0
    return np.array([r, g, b], dtype=np.float32)


def srgb_to_linear_scalar(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_val, alpha=1.0):
    r = srgb_to_linear_scalar(((hex_val >> 16) & 255) / 255.0)
    g = srgb_to_linear_scalar(((hex_val >> 8) & 255) / 255.0)
    b = srgb_to_linear_scalar((hex_val & 255) / 255.0)
    return (r, g, b, alpha)


def make_mat(name, hex_val, roughness=0.82, metallic=0.04, emission_hex=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(hex_val)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission_hex is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear_rgba(emission_hex)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def save_np_image(name, arr_rgb_or_gray, is_data=False):
    """Saves a float32 [0..1] (H, W, 3) or (H, W) array (row 0 = bottom V=0!) to a PNG and loads into bpy.data.images."""
    h, w = arr_rgb_or_gray.shape[:2]
    rgba = np.ones((h, w, 4), dtype=np.float32)
    if arr_rgb_or_gray.ndim == 2:
        rgba[:, :, 0] = arr_rgb_or_gray
        rgba[:, :, 1] = arr_rgb_or_gray
        rgba[:, :, 2] = arr_rgb_or_gray
    else:
        rgba[:, :, :3] = np.clip(arr_rgb_or_gray, 0.0, 1.0)

    img = bpy.data.images.new(name=name, width=w, height=h, alpha=False, is_data=is_data)
    img.colorspace_settings.name = 'Non-Color' if is_data else 'sRGB'
    img.pixels.foreach_set(rgba.ravel())
    filepath = os.path.join(TMP_TEX_DIR, f"{name}.png")
    img.filepath_raw = filepath
    img.file_format = 'PNG'
    img.save()
    return img


def make_textured_vehicle_mat(name, base_img, rough_img, emis_img=None, metallic=0.04):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = metallic

    tex_base = nt.nodes.new("ShaderNodeTexImage")
    tex_base.image = base_img
    tex_base.interpolation = 'Linear'
    nt.links.new(tex_base.outputs["Color"], bsdf.inputs["Base Color"])

    tex_rough = nt.nodes.new("ShaderNodeTexImage")
    tex_rough.image = rough_img
    tex_rough.interpolation = 'Linear'
    nt.links.new(tex_rough.outputs["Color"], bsdf.inputs["Roughness"])

    if emis_img is not None:
        tex_emis = nt.nodes.new("ShaderNodeTexImage")
        tex_emis.image = emis_img
        tex_emis.interpolation = 'Linear'
        nt.links.new(tex_emis.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.6
    return mat


# ==============================================================================
# ANTI-ALIASED 2D SDF PAINTER HELPERS (FOR RAZOR-SHARP 2048x2048 CAR TEXTURES!)
# ==============================================================================
def aa_step(dist, px_size):
    return np.clip(0.5 - dist / max(1e-5, px_size * 1.25), 0.0, 1.0)


def sdf_rrect(px, py, cx, cy, hx, hy, r):
    dx = np.abs(px - cx) - (hx - r)
    dy = np.abs(py - cy) - (hy - r)
    outside = np.hypot(np.maximum(dx, 0.0), np.maximum(dy, 0.0))
    inside = np.minimum(np.maximum(dx, dy), 0.0)
    return outside + inside - r


def sdf_trapezoid_y(px, py, y0, y1, hw0, hw1, r=0.0):
    """Symmetric X-centered trapezoid from y0 (half-width hw0) to y1 (half-width hw1)."""
    yc = 0.5 * (y0 + y1)
    hy = 0.5 * abs(y1 - y0)
    t = np.clip((py - y0) / max(1e-5, y1 - y0), 0.0, 1.0)
    hw = hw0 + (hw1 - hw0) * t
    dx = np.abs(px) - (hw - r)
    dy = np.abs(py - yc) - (hy - r)
    outside = np.hypot(np.maximum(dx, 0.0), np.maximum(dy, 0.0))
    inside = np.minimum(np.maximum(dx, dy), 0.0)
    return outside + inside - r


def sdf_quad_side_window(py, pz, y_front_bot, y_front_top, y_rear_top, y_rear_bot, z_bot, z_top, r=0.025):
    """Sloped side-window greenhouse polygon in (y, z) profile space!"""
    t_z = np.clip((pz - z_bot) / max(1e-5, z_top - z_bot), 0.0, 1.0)
    y_min = y_front_bot + (y_front_top - y_front_bot) * t_z
    y_max = y_rear_bot + (y_rear_top - y_rear_bot) * t_z
    yc = 0.5 * (y_min + y_max)
    hy = 0.5 * np.maximum(0.02, y_max - y_min)
    zc = 0.5 * (z_bot + z_top)
    hz = 0.5 * (z_top - z_bot)
    dy = (np.abs(py - yc) - (hy - r)) * 0.86
    dz = np.abs(pz - zc) - (hz - r)
    return np.hypot(np.maximum(dy, 0.0), np.maximum(dz, 0.0)) + np.minimum(np.maximum(dy, dz), 0.0) - r


def sdf_segment(px, py, x0, y0, x1, y1):
    vx, vy = x1 - x0, y1 - y0
    wx, wy = px - x0, py - y0
    t = np.clip((wx * vx + wy * vy) / max(1e-6, vx * vx + vy * vy), 0.0, 1.0)
    return np.hypot(wx - t * vx, wy - t * vy)


def blend_layer(canvas, color, mask):
    m = mask[..., None] if canvas.ndim == 3 else mask
    return canvas * (1.0 - m) + color * m


# ==============================================================================
# GEOMETRY HELPERS
# ==============================================================================
def finalize_bmesh(name, bm, mat, bevel=0.015, segs=2, smooth=True, parent=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent

    if bevel > 0:
        bev = obj.modifiers.new(name="Bevel", type='BEVEL')
        bev.width = bevel
        bev.segments = segs
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(32)
        bev.harden_normals = False

    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply_as_shapekey if False else None
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if smooth:
        bpy.ops.object.shade_smooth()
    obj.select_set(False)
    return obj


def add_box(name, size, loc, mat, bevel=0.015, segs=2, rot_xyz=(0, 0, 0), parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if any(abs(a) > 1e-5 for a in rot_xyz):
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(rot_xyz, 'XYZ').to_matrix(), verts=bm.verts)
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    return finalize_bmesh(name, bm, mat, bevel=bevel, segs=segs, parent=parent)


def add_cyl(name, rad_bot, rad_top, depth, segs_circle, loc, mat, rot_xyz=(0, 0, 0), bevel=0.01, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs_circle,
        radius1=rad_bot, radius2=rad_top, depth=depth
    )
    if any(abs(a) > 1e-5 for a in rot_xyz):
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(rot_xyz, 'XYZ').to_matrix(), verts=bm.verts)
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    return finalize_bmesh(name, bm, mat, bevel=bevel, segs=2, parent=parent)


def build_wheel_group(name, x, y, z, radius, width, mat_tire, mat_rim, mat_hub, parent):
    """Deep grounded tire + subtle concave dish alloy rim so wheels never look like bright flat toys!"""
    grp = bpy.data.objects.new(name, None)
    grp.location = (x, y, z)
    bpy.context.collection.objects.link(grp)
    grp.parent = parent

    out_sign = -1.0 if x < 0 else 1.0
    add_cyl(f"{name}_tire", radius, radius, width, 28, (0, 0, 0), mat_tire, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.032, parent=grp)
    add_cyl(f"{name}_well_shadow", radius * 0.68, radius * 0.68, width * 1.02, 24, (0, 0, 0), mat_hub, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.006, parent=grp)
    add_cyl(f"{name}_rim_lip", radius * 0.61, radius * 0.56, 0.04, 24, (out_sign * (width * 0.44), 0, 0), mat_rim, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.008, parent=grp)
    add_cyl(f"{name}_cap", radius * 0.24, radius * 0.22, 0.045, 16, (out_sign * (width * 0.46), 0, 0), mat_rim, rot_xyz=(0, math.pi * 0.5, 0), bevel=0.006, parent=grp)
    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0)
        sy = math.cos(ang) * radius * 0.36
        sz = math.sin(ang) * radius * 0.36
        add_box(f"{name}_sp_{k}", (0.025, radius * 0.34, 0.046), (out_sign * (width * 0.45), sy, sz), mat_rim, bevel=0.004, rot_xyz=(-ang, 0, 0), parent=grp)
    return grp


def cut_wheel_arches_and_liners(hull_objs, arch_specs, mat_under, parent):
    """
    Cuts TRUE 3D hollow automotive wheel-arch openings (flat-bottomed rounded-top arch profile)
    out of hull_objs via Exact Boolean Difference, and places a solid dark inner fender-liner shell inside each arch!
    arch_specs: list of (sx, wy, wz, arch_radius_y, arch_height_z, inner_abs_x)
    """
    for idx, (sx, wy, wz, ry, rz, inner_x) in enumerate(arch_specs):
        # 1. Build smooth rounded-top + flared-bottom arch cutter prism from inner_x out to 1.30
        bm = bmesh.new()
        n_arc = 18
        prof = [(-ry * 1.04, 0.02)]
        for k in range(n_arc + 1):
            ang = math.pi - (k / n_arc) * math.pi  # pi (front) -> 0 (rear)
            py = math.cos(ang) * ry
            pz = wz + math.sin(ang) * rz
            prof.append((py, pz))
        prof.append((ry * 1.04, 0.02))

        x_in = sx * inner_x
        x_out = sx * 1.32
        v_in = [bm.verts.new((x_in, wy + py, pz)) for (py, pz) in prof]
        v_out = [bm.verts.new((x_out, wy + py, pz)) for (py, pz) in prof]
        if sx < 0:
            v_in, v_out = v_out, v_in

        m = len(prof)
        for i in range(m):
            ni = (i + 1) % m
            bm.faces.new((v_in[i], v_in[ni], v_out[ni], v_out[i]))
        bm.faces.new(list(reversed(v_in)))
        bm.faces.new(v_out)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

        c_mesh = bpy.data.meshes.new(f"cutter_{idx}_m")
        bm.to_mesh(c_mesh)
        bm.free()
        cutter = bpy.data.objects.new(f"cutter_{idx}", c_mesh)
        bpy.context.collection.objects.link(cutter)

        for h_obj in hull_objs:
            bmod = h_obj.modifiers.new(name=f"WheelCut_{idx}", type='BOOLEAN')
            bmod.operation = 'DIFFERENCE'
            bmod.solver = 'EXACT'
            bmod.object = cutter
            bpy.context.view_layer.objects.active = h_obj
            h_obj.select_set(True)
            bpy.ops.object.modifier_apply(modifier=bmod.name)
            h_obj.select_set(False)

        bpy.data.objects.remove(cutter, do_unlink=True)
        bpy.data.meshes.remove(c_mesh)

        # 2. Build solid dark inner wheel-well liner shell + backplate inside the cavity!
        bm_l = bmesh.new()
        liner_in = sx * (inner_x + 0.01)
        liner_out = sx * (inner_x + 0.25)
        l_prof = [(-ry * 0.99, 0.20)]
        for k in range(n_arc + 1):
            ang = math.pi - (k / n_arc) * math.pi
            l_prof.append((math.cos(ang) * ry * 0.99, wz + math.sin(ang) * rz * 0.99))
        l_prof.append((ry * 0.99, 0.20))

        lv0 = [bm_l.verts.new((liner_in, wy + py, pz)) for (py, pz) in l_prof]
        lv1 = [bm_l.verts.new((liner_out, wy + py, pz)) for (py, pz) in l_prof]
        if sx < 0:
            lv0, lv1 = lv1, lv0
        lm = len(l_prof)
        for i in range(lm - 1):
            # Inner concave roof of liner + solid inner wall cap!
            bm_l.faces.new((lv0[i + 1], lv0[i], lv1[i], lv1[i + 1]))
        bm_l.faces.new(lv0 if sx > 0 else list(reversed(lv0)))
        finalize_bmesh(f"arch_liner_{idx}", bm_l, mat_under, bevel=0.0, smooth=True, parent=parent)

    # Split sharp boolean arch rim normals (> 38 deg) so body shading stays 100% smooth without pinching!
    for h_obj in hull_objs:
        mesh = h_obj.data
        bm_s = bmesh.new()
        bm_s.from_mesh(mesh)
        sharp_edges = [
            e for e in bm_s.edges
            if len(e.link_faces) == 2 and e.link_faces[0].normal.angle(e.link_faces[1].normal, 0.0) > math.radians(38)
        ]
        if sharp_edges:
            bmesh.ops.split_edges(bm_s, edges=sharp_edges)
        bm_s.to_mesh(mesh)
        bm_s.free()


def assign_quadrant_vehicle_uvs(obj, x_max, y_min, y_max, z_min, z_max, top_nz_thresh=0.38, arch_specs=None):
    """
    Maps a single continuous manifold vehicle hull into 4 non-overlapping 2048x2048 quadrants:
      Q_TOP   (u: 0.03..0.47, v: 0.53..0.97) -> faces with n.z >= top_nz_thresh (hood, windshield, roof, rear glass, trunk!)
      Q_LEFT  (u: 0.53..0.97, v: 0.53..0.97) -> faces with n.x > 0 (driver side in Three.js after 180 deg Y flip!)
      Q_RIGHT (u: 0.03..0.47, v: 0.03..0.47) -> faces with n.x < 0 (passenger side)
      Q_ENDS  (u: 0.53..0.97, v: 0.03..0.47) -> front grille/lights (v: 0.26..0.47), rear lights/plate (v: 0.03..0.24)
    """
    mesh = obj.data
    uv_layer = mesh.uv_layers.new(name="UVMap") if not mesh.uv_layers else mesh.uv_layers[0]

    for poly in mesh.polygons:
        n = poly.normal
        c = poly.center
        if n.z < -0.55:
            for li in poly.loop_indices:
                uv_layer.data[li].uv = (0.98, 0.02)
            continue

        # Any inward-facing boolean wheel-arch cavity wall maps cleanly to dark undercoating (0.98, 0.02)!
        if arch_specs:
            in_arch = False
            for (sx, wy, wz, ry, rz, _ix) in arch_specs:
                if c.x * sx > 0.45 and abs(c.y - wy) < ry * 1.06 and c.z < wz + rz * 1.05:
                    # Outer body skin has |n.x| > 0.72 pointing outward; arch cutout thickness wall points radial in (y, z) or inward!
                    if n.x * sx < 0.55:
                        in_arch = True
                        break
            if in_arch:
                for li in poly.loop_indices:
                    uv_layer.data[li].uv = (0.98, 0.02)
                continue

        if n.z >= top_nz_thresh and abs(n.x) < 0.55 and c.z > (z_min + 0.32):
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                tx = np.clip((v.x + x_max) / (2.0 * x_max), 0.0, 1.0)
                ty = np.clip((v.y - y_min) / (y_max - y_min), 0.0, 1.0)
                uv_layer.data[li].uv = (0.03 + tx * 0.44, 0.53 + ty * 0.44)
        elif abs(n.x) >= abs(n.y) * 0.78:
            is_driver = n.x >= 0.0
            u0 = 0.53 if is_driver else 0.03
            v0 = 0.53 if is_driver else 0.03
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                ty = np.clip((v.y - y_min) / (y_max - y_min), 0.0, 1.0)
                tz = np.clip((v.z - z_min) / (z_max - z_min), 0.0, 1.0)
                uv_layer.data[li].uv = (u0 + ty * 0.44, v0 + tz * 0.44)
        else:
            is_front = n.y < 0.0
            v_start = 0.26 if is_front else 0.03
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                tx = np.clip((v.x + x_max) / (2.0 * x_max), 0.0, 1.0)
                tz = np.clip((v.z - z_min) / max(0.4, (z_max - z_min) * 0.65), 0.0, 1.0)
                uv_layer.data[li].uv = (0.53 + tx * 0.44, v_start + tz * 0.20)


# ==============================================================================
# 1. SEAMLESS SINGLE-SHELL 1994 SEDAN + 2048x2048 ANTI-ALIASED TEXTURE ATLAS
# ==============================================================================
def generate_sedan_textures():
    S = 2048
    # White neutral paint (#FFFDF6) so Three.js bodyPaint color tint (#FAF3BF or Garage swatches!) works cleanly!
    c_paint = srgb_hex_to_rgb01(0xFFFDF5)
    c_seam = srgb_hex_to_rgb01(0x525E5B)
    c_trim = srgb_hex_to_rgb01(0x142226)
    c_under = srgb_hex_to_rgb01(0x0D171A)
    c_glass_dark = srgb_hex_to_rgb01(0x0E2128)
    c_glass_sky = srgb_hex_to_rgb01(0x284D54)
    c_dash = srgb_hex_to_rgb01(0x1B3238)
    c_warm_int = srgb_hex_to_rgb01(0xE8863E)
    c_head_lens = srgb_hex_to_rgb01(0xF7F3DC)
    c_amber = srgb_hex_to_rgb01(0xE88B25)
    c_tail_red = srgb_hex_to_rgb01(0xB82D22)
    c_plate = srgb_hex_to_rgb01(0xD8DDD4)

    base = np.broadcast_to(c_paint, (S, S, 3)).copy()
    rough = np.full((S, S), 0.68, dtype=np.float32)
    emis = np.zeros((S, S, 3), dtype=np.float32)

    # Dark underbody corner patch (0.94..1.0, 0.0..0.06)
    base[0:140, 1900:2048] = c_under
    rough[0:140, 1900:2048] = 0.95

    x_max = 0.93
    y_min, y_max = -2.40, 2.40
    z_min, z_max = 0.20, 1.40

    # Helper to get pixel grids for a quadrant [u0..u0+0.44, v0..v0+0.44]
    def quad_slice(u0, v0):
        ix0, ix1 = int(u0 * S) - 24, int((u0 + 0.44) * S) + 24
        iy0, iy1 = int(v0 * S) - 24, int((v0 + 0.44) * S) + 24
        ix0, ix1 = max(0, ix0), min(S, ix1)
        iy0, iy1 = max(0, iy0), min(S, iy1)
        us = (np.arange(ix0, ix1, dtype=np.float32) + 0.5) / S
        vs = (np.arange(iy0, iy1, dtype=np.float32) + 0.5) / S
        U, V = np.meshgrid(us, vs)
        tu = (U - u0) / 0.44
        tv = (V - v0) / 0.44
        return slice(iy0, iy1), slice(ix0, ix1), tu, tv

    # --------------------------------------------------------------------------
    # Q1: TOP VIEW (Hood, Windshield + Interior, Roof + Sunroof, Rear Window, Trunk)
    # --------------------------------------------------------------------------
    sy, sx, tu, tv = quad_slice(0.03, 0.53)
    X = (tu * 2.0 - 1.0) * x_max
    Y = y_min + tv * (y_max - y_min)
    px_m = (2.0 * x_max) / (0.44 * S)
    sub_b = base[sy, sx]
    sub_r = rough[sy, sx]

    # Subtle hood shutline seam (curved trapezoid from y = -2.26 to -0.82)
    d_hood = np.abs(sdf_trapezoid_y(X, Y, -2.25, -0.83, 0.56, 0.76, r=0.05)) - 0.007
    m_hood_seam = aa_step(d_hood, px_m) * (Y < -0.80)
    sub_b = blend_layer(sub_b, c_seam, m_hood_seam * 0.72)

    # Trunk deck shutline seam (y = 1.16 to 2.28)
    d_trunk = np.abs(sdf_trapezoid_y(X, Y, 1.18, 2.28, 0.72, 0.63, r=0.05)) - 0.007
    m_trunk_seam = aa_step(d_trunk, px_m) * (Y > 1.15)
    sub_b = blend_layer(sub_b, c_seam, m_trunk_seam * 0.70)

    # Black cowl vent grille ahead of windshield (y = -0.83 .. -0.76)
    d_cowl = sdf_rrect(X, Y, 0.0, -0.80, 0.69, 0.032, 0.015)
    m_cowl = aa_step(d_cowl, px_m)
    sub_b = blend_layer(sub_b, c_trim, m_cowl)
    sub_r = sub_r * (1.0 - m_cowl) + 0.90 * m_cowl

    # WINDSHIELD (y = -0.76 .. -0.27, hw0 = 0.73 -> hw1 = 0.63, crisp rounded corners + seal!)
    d_ws_outer = sdf_trapezoid_y(X, Y, -0.76, -0.27, 0.735, 0.635, r=0.045)
    d_ws_inner = sdf_trapezoid_y(X, Y, -0.742, -0.288, 0.715, 0.615, r=0.038)
    m_ws_seal = aa_step(d_ws_outer, px_m)
    m_ws_glass = aa_step(d_ws_inner, px_m)

    # Interior dashboard, steering wheel (driver side X > 0 in Blender -> left side in Three.js!) & diagonal sky sheen!
    ws_col = np.broadcast_to(c_glass_dark, sub_b.shape).copy()
    # Dashboard arc at front of cabin
    d_dash = sdf_trapezoid_y(X, Y, -0.74, -0.53, 0.68, 0.62, r=0.03)
    ws_col = blend_layer(ws_col, c_dash, aa_step(d_dash, px_m) * 0.78)
    # Steering wheel ring on camera-facing side (-0.34)
    d_wheel = np.abs(np.hypot((X + 0.34) * 1.0, (Y + 0.50) * 1.55) - 0.13) - 0.020
    ws_col = blend_layer(ws_col, srgb_hex_to_rgb01(0x314E55), aa_step(d_wheel, px_m) * 0.85)
    # Diagonal soft teal sky reflection band across windshield (1:1 like crop_ref_cars.png!)
    sky_band = np.exp(-(((X * 0.72 + (Y + 0.52) * 1.15) - 0.06) / 0.22) ** 2)
    ws_col = blend_layer(ws_col, c_glass_sky, sky_band * 0.62)
    # Twin windshield wiper blades resting near cowl
    d_wip1 = sdf_segment(X, Y, -0.52, -0.72, -0.02, -0.67) - 0.011
    d_wip2 = sdf_segment(X, Y, 0.04, -0.72, 0.54, -0.66) - 0.011
    m_wipers = np.maximum(aa_step(d_wip1, px_m), aa_step(d_wip2, px_m))
    ws_col = blend_layer(ws_col, c_trim, m_wipers * 0.92)

    sub_b = blend_layer(sub_b, c_trim, m_ws_seal)
    sub_b = blend_layer(sub_b, ws_col, m_ws_glass)
    sub_r = sub_r * (1.0 - m_ws_seal) + 0.88 * m_ws_seal
    sub_r = sub_r * (1.0 - m_ws_glass) + 0.13 * m_ws_glass

    # SIGNATURE RECTANGULAR DARK SUNROOF ON CREAM ROOF (centered at Y = +0.06, width = 0.76m, length = 0.42m!)
    d_sr_seal = sdf_rrect(X, Y, 0.0, 0.06, 0.39, 0.215, 0.028)
    d_sr_glass = sdf_rrect(X, Y, 0.0, 0.06, 0.368, 0.193, 0.022)
    m_sr_seal = aa_step(d_sr_seal, px_m)
    m_sr_glass = aa_step(d_sr_glass, px_m)
    sr_col = blend_layer(
        np.broadcast_to(srgb_hex_to_rgb01(0x0B1A20), sub_b.shape).copy(),
        srgb_hex_to_rgb01(0x1C3840),
        np.exp(-(((X * 0.8 + (Y - 0.06) * 1.2) + 0.05) / 0.24) ** 2) * 0.45,
    )
    sub_b = blend_layer(sub_b, c_trim, m_sr_seal)
    sub_b = blend_layer(sub_b, sr_col, m_sr_glass)
    sub_r = sub_r * (1.0 - m_sr_seal) + 0.88 * m_sr_seal
    sub_r = sub_r * (1.0 - m_sr_glass) + 0.14 * m_sr_glass

    # Roof side rain-gutter thin creases
    for sx_sign in (-1.0, 1.0):
        d_gutter = sdf_segment(X, Y, sx_sign * 0.625, -0.26, sx_sign * 0.618, 0.68) - 0.006
        sub_b = blend_layer(sub_b, c_seam, aa_step(d_gutter, px_m) * 0.55)

    # REAR WINDOW + HORIZONTAL DEFROSTER LINES (y = 0.69 .. 1.15, 1:1 like crop_ref_cars.png!)
    d_rw_seal = sdf_trapezoid_y(X, Y, 0.69, 1.15, 0.615, 0.690, r=0.042)
    d_rw_glass = sdf_trapezoid_y(X, Y, 0.708, 1.132, 0.595, 0.668, r=0.035)
    m_rw_seal = aa_step(d_rw_seal, px_m)
    m_rw_glass = aa_step(d_rw_glass, px_m)
    rw_col = np.broadcast_to(c_glass_dark, sub_b.shape).copy()
    rw_sky = np.exp(-(((X - 0.12) * 0.9 + (Y - 0.92) * 0.8) / 0.26) ** 2)
    rw_col = blend_layer(rw_col, c_glass_sky, rw_sky * 0.52)
    # Crisp thin rear defroster / louver lines visible in crop_ref_cars.png!
    for ry_line in (0.78, 0.87, 0.96, 1.05):
        d_def = np.abs(Y - ry_line) - 0.006
        rw_col = blend_layer(rw_col, srgb_hex_to_rgb01(0x162C33), aa_step(d_def, px_m) * 0.65)
    sub_b = blend_layer(sub_b, c_trim, m_rw_seal)
    sub_b = blend_layer(sub_b, rw_col, m_rw_glass)
    sub_r = sub_r * (1.0 - m_rw_seal) + 0.88 * m_rw_seal
    sub_r = sub_r * (1.0 - m_rw_glass) + 0.15 * m_rw_glass

    base[sy, sx] = sub_b
    rough[sy, sx] = sub_r

    # --------------------------------------------------------------------------
    # Q2 & Q3: DRIVER & PASSENGER SIDE PROFILES (Flush Windows, Warm Sill, Doors, Rub Strip!)
    # --------------------------------------------------------------------------
    for is_driver, (u0, v0) in [(True, (0.53, 0.53)), (False, (0.03, 0.03))]:
        sy, sx, tu, tv = quad_slice(u0, v0)
        Y = y_min + tu * (y_max - y_min)
        Z = z_min + tv * (z_max - z_min)
        px_m = (y_max - y_min) / (0.44 * S)
        sub_b = base[sy, sx]
        sub_r = rough[sy, sx]
        sub_e = emis[sy, sx]

        # 1-piece side window greenhouse silhouette (A-pillar slope -0.68 -> -0.26, C-pillar slope +0.66 -> +0.96)
        d_sw_seal = sdf_quad_side_window(Y, Z, -0.67, -0.25, 0.65, 0.94, 0.865, 1.305, r=0.030)
        d_sw_glass = sdf_quad_side_window(Y, Z, -0.648, -0.268, 0.632, 0.916, 0.882, 1.286, r=0.024)
        m_sw_seal = aa_step(d_sw_seal, px_m)
        m_sw_glass = aa_step(d_sw_glass, px_m)

        sw_col = np.broadcast_to(c_glass_dark, sub_b.shape).copy()
        # Subtle glass highlight near top edge
        sw_sheen = np.exp(-((Z - 1.18) / 0.11) ** 2) * 0.32
        sw_col = blend_layer(sw_col, c_glass_sky, sw_sheen)

        # Warm glowing orange armrest / dashboard sill inside front window facing the camera (1:1 like crop_ref_cars.png!)
        if not is_driver:
            d_warm = sdf_rrect(Y, Z, -0.34, 0.945, 0.145, 0.042, 0.016)
            m_warm = aa_step(d_warm, px_m) * m_sw_glass
            sw_col = blend_layer(sw_col, c_warm_int, m_warm * 0.96)
            sub_e = blend_layer(sub_e, c_warm_int * 1.15, m_warm)

        # Crisp B-pillar (Y = 0.14) and rear quarter window bar (Y = 0.66) inside the window frame
        d_bpil = np.abs(Y - 0.14) - 0.034
        d_qpil = np.abs((Y - 0.65) + (Z - 1.08) * 0.22) - 0.018
        m_pillars = np.maximum(aa_step(d_bpil, px_m), aa_step(d_qpil, px_m)) * m_sw_seal
        sw_col = blend_layer(sw_col, c_trim, m_pillars)

        sub_b = blend_layer(sub_b, c_trim, m_sw_seal)
        sub_b = blend_layer(sub_b, sw_col, m_sw_glass * (1.0 - m_pillars))
        sub_r = sub_r * (1.0 - m_sw_seal) + 0.88 * m_sw_seal
        sub_r = sub_r * (1.0 - m_sw_glass * (1.0 - m_pillars)) + 0.14 * (m_sw_glass * (1.0 - m_pillars))

        # Door panel shutlines (front fender/door Y = -0.68, B-line Y = +0.14, rear door dogleg Y = +0.88)
        d_door1 = sdf_segment(Y, Z, -0.68, 0.30, -0.68, 0.86) - 0.007
        d_door2 = sdf_segment(Y, Z, 0.14, 0.30, 0.14, 0.86) - 0.007
        d_door3 = np.minimum(
            sdf_segment(Y, Z, 0.94, 0.60, 0.94, 0.86),
            sdf_segment(Y, Z, 0.94, 0.60, 0.80, 0.38)
        ) - 0.007
        m_doors = np.maximum(aa_step(d_door1, px_m), np.maximum(aa_step(d_door2, px_m), aa_step(d_door3, px_m)))
        sub_b = blend_layer(sub_b, c_seam, m_doors * 0.78)

        # Signature 90s black side rub-strip molding + bumper strips (continuous straight line at Z = 0.46!)
        d_molding = sdf_rrect(Y, Z, 0.02, 0.465, 1.02, 0.024, 0.008)
        d_fstrip = sdf_rrect(Y, Z, -2.18, 0.435, 0.24, 0.024, 0.008)
        d_rstrip = sdf_rrect(Y, Z, 2.18, 0.465, 0.24, 0.024, 0.008)
        m_rub = np.maximum(aa_step(d_molding, px_m), np.maximum(aa_step(d_fstrip, px_m), aa_step(d_rstrip, px_m)))
        sub_b = blend_layer(sub_b, c_trim, m_rub)
        sub_r = sub_r * (1.0 - m_rub) + 0.88 * m_rub

        # Dark rocker sill shadow along very bottom (Z < 0.29)
        m_rocker = aa_step(Z - 0.285, px_m)
        sub_b = blend_layer(sub_b, c_trim, m_rocker)

        # Flush black door handles (front door Y = -0.02, rear door Y = +0.62, Z = 0.75)
        d_h1 = sdf_rrect(Y, Z, -0.03, 0.755, 0.072, 0.020, 0.008)
        d_h2 = sdf_rrect(Y, Z, 0.60, 0.765, 0.072, 0.020, 0.008)
        m_handles = np.maximum(aa_step(d_h1, px_m), aa_step(d_h2, px_m))
        sub_b = blend_layer(sub_b, c_trim, m_handles)

        # Wrap-around front amber corner blinker (Y = -2.36 .. -2.08, Z = 0.52 .. 0.64)
        d_famb_b = sdf_rrect(Y, Z, -2.23, 0.575, 0.135, 0.056, 0.022)
        d_famb = sdf_rrect(Y, Z, -2.23, 0.575, 0.122, 0.044, 0.018)
        sub_b = blend_layer(sub_b, c_trim, aa_step(d_famb_b, px_m))
        m_famb = aa_step(d_famb, px_m)
        sub_b = blend_layer(sub_b, c_amber, m_famb)
        sub_r = sub_r * (1.0 - m_famb) + 0.22 * m_famb
        sub_e = blend_layer(sub_e, c_amber * 0.55, m_famb)

        # Wrap-around rear red/amber corner taillight (Y = +2.16 .. +2.38, Z = 0.58 .. 0.73)
        d_rtail_b = sdf_rrect(Y, Z, 2.28, 0.655, 0.115, 0.068, 0.020)
        d_rtail = sdf_rrect(Y, Z, 2.28, 0.655, 0.102, 0.056, 0.016)
        sub_b = blend_layer(sub_b, c_trim, aa_step(d_rtail_b, px_m))
        m_rtail = aa_step(d_rtail, px_m)
        sub_b = blend_layer(sub_b, c_tail_red, m_rtail)
        sub_r = sub_r * (1.0 - m_rtail) + 0.22 * m_rtail
        sub_e = blend_layer(sub_e, c_tail_red * 0.45, m_rtail)

        base[sy, sx] = sub_b
        rough[sy, sx] = sub_r
        emis[sy, sx] = sub_e

    # --------------------------------------------------------------------------
    # Q4 TOP HALF: FRONT GRILLE, HEADLIGHTS, BLINKERS & LICENSE PLATE (v: 0.26..0.46)
    # --------------------------------------------------------------------------
    ix0, ix1 = int(0.51 * S), int(0.99 * S)
    iy0, iy1 = int(0.24 * S), int(0.49 * S)
    us = (np.arange(ix0, ix1, dtype=np.float32) + 0.5) / S
    vs = (np.arange(iy0, iy1, dtype=np.float32) + 0.5) / S
    U, V = np.meshgrid(us, vs)
    X = (((U - 0.53) / 0.44) * 2.0 - 1.0) * x_max
    Z = z_min + ((V - 0.26) / 0.20) * ((z_max - z_min) * 0.65)
    px_m = (2.0 * x_max) / (0.44 * S)
    sub_b = base[iy0:iy1, ix0:ix1]
    sub_r = rough[iy0:iy1, ix0:ix1]
    sub_e = emis[iy0:iy1, ix0:ix1]

    # Front black bumper rub strip + lower air intake + license plate
    m_fstrip = aa_step(sdf_rrect(X, Z, 0.0, 0.435, 0.88, 0.026, 0.01), px_m)
    m_intake = aa_step(sdf_rrect(X, Z, 0.0, 0.30, 0.56, 0.036, 0.015), px_m)
    m_fplate_b = aa_step(sdf_rrect(X, Z, 0.0, 0.37, 0.165, 0.055, 0.012), px_m)
    m_fplate = aa_step(sdf_rrect(X, Z, 0.0, 0.37, 0.150, 0.044, 0.008), px_m)
    sub_b = blend_layer(sub_b, c_trim, np.maximum(m_fstrip, m_intake))
    sub_b = blend_layer(sub_b, c_trim, m_fplate_b)
    sub_b = blend_layer(sub_b, c_plate, m_fplate)

    # Classic '94 slatted center grille (X = -0.34..+0.34, Z = 0.52..0.64)
    d_grille = sdf_rrect(X, Z, 0.0, 0.575, 0.34, 0.058, 0.024)
    m_grille = aa_step(d_grille, px_m)
    sub_b = blend_layer(sub_b, c_trim, m_grille)
    sub_r = sub_r * (1.0 - m_grille) + 0.85 * m_grille

    # Flush glass headlights + outer amber corner blinkers
    for sgn in (-1.0, 1.0):
        d_hl_b = sdf_rrect(X, Z, sgn * 0.53, 0.575, 0.165, 0.055, 0.020)
        d_hl = sdf_rrect(X, Z, sgn * 0.53, 0.575, 0.150, 0.043, 0.015)
        sub_b = blend_layer(sub_b, c_trim, aa_step(d_hl_b, px_m))
        m_hl = aa_step(d_hl, px_m)
        sub_b = blend_layer(sub_b, c_head_lens, m_hl)
        sub_r = sub_r * (1.0 - m_hl) + 0.15 * m_hl
        sub_e = blend_layer(sub_e, c_head_lens * 0.75, m_hl)

        d_amb_b = sdf_rrect(X, Z, sgn * 0.77, 0.575, 0.085, 0.054, 0.018)
        d_amb = sdf_rrect(X, Z, sgn * 0.77, 0.575, 0.072, 0.042, 0.014)
        sub_b = blend_layer(sub_b, c_trim, aa_step(d_amb_b, px_m))
        m_amb = aa_step(d_amb, px_m)
        sub_b = blend_layer(sub_b, c_amber, m_amb)
        sub_e = blend_layer(sub_e, c_amber * 0.55, m_amb)

    base[iy0:iy1, ix0:ix1] = sub_b
    rough[iy0:iy1, ix0:ix1] = sub_r
    emis[iy0:iy1, ix0:ix1] = sub_e

    # --------------------------------------------------------------------------
    # Q4 BOTTOM HALF: REAR TAILLIGHTS, GARNISH & BUMPERS (v: 0.03..0.23)
    # --------------------------------------------------------------------------
    iy0, iy1 = int(0.01 * S), int(0.25 * S)
    vs = (np.arange(iy0, iy1, dtype=np.float32) + 0.5) / S
    U, V = np.meshgrid(us, vs)
    X = (((U - 0.53) / 0.44) * 2.0 - 1.0) * x_max
    Z = z_min + ((V - 0.03) / 0.20) * ((z_max - z_min) * 0.65)
    sub_b = base[iy0:iy1, ix0:ix1]
    sub_r = rough[iy0:iy1, ix0:ix1]
    sub_e = emis[iy0:iy1, ix0:ix1]

    m_rstrip = aa_step(sdf_rrect(X, Z, 0.0, 0.465, 0.88, 0.026, 0.01), px_m)
    sub_b = blend_layer(sub_b, c_trim, m_rstrip)
    # Full-width 90s taillight bar + center plate recess
    d_tbar = sdf_rrect(X, Z, 0.0, 0.655, 0.80, 0.068, 0.020)
    sub_b = blend_layer(sub_b, c_trim, aa_step(d_tbar, px_m))
    m_rplate = aa_step(sdf_rrect(X, Z, 0.0, 0.645, 0.16, 0.048, 0.008), px_m)
    sub_b = blend_layer(sub_b, c_plate, m_rplate)
    for sgn in (-1.0, 1.0):
        m_tl = aa_step(sdf_rrect(X, Z, sgn * 0.52, 0.655, 0.24, 0.054, 0.014), px_m)
        sub_b = blend_layer(sub_b, c_tail_red, m_tl)
        sub_r = sub_r * (1.0 - m_tl) + 0.20 * m_tl
        sub_e = blend_layer(sub_e, c_tail_red * 0.65, m_tl)

    base[iy0:iy1, ix0:ix1] = sub_b
    rough[iy0:iy1, ix0:ix1] = sub_r
    emis[iy0:iy1, ix0:ix1] = sub_e

    img_b = save_np_image("SedanAtlas_Base", base, is_data=False)
    img_r = save_np_image("SedanAtlas_Rough", rough, is_data=True)
    img_e = save_np_image("SedanAtlas_Emis", emis, is_data=False)
    return img_b, img_r, img_e


def build_seamless_hull_mesh(name, stations, mat, bevel=0.012, parent=None):
    """
    Builds ONE single watertight smooth-crowned automotive body mesh from longitudinal stations:
    each station = (y, w_bot, w_belt, w_top, z_bot, z_belt, z_top, top_crown).
    12 vertices around each cross-section -> zero separate overlapping boxes!
    """
    bm = bmesh.new()
    rings = []
    for (y, w_bot, w_belt, w_top, z_bot, z_belt, z_top, crown) in stations:
        z_mid = z_bot + (z_belt - z_bot) * 0.48
        w_mid = w_bot + (w_belt - w_bot) * 0.85
        pts = [
            (0.0,           y, z_bot),
            (w_bot * 0.92,  y, z_bot + 0.02),
            (w_mid,         y, z_mid),
            (w_belt,        y, z_belt),
            (w_top,         y, z_top - 0.015),
            (w_top * 0.52,  y, z_top + crown * 0.78),
            (0.0,           y, z_top + crown),
            (-w_top * 0.52, y, z_top + crown * 0.78),
            (-w_top,        y, z_top - 0.015),
            (-w_belt,       y, z_belt),
            (-w_mid,        y, z_mid),
            (-w_bot * 0.92, y, z_bot + 0.02),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for i in range(n):
            ni = (i + 1) % n
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return finalize_bmesh(name, bm, mat, bevel=bevel, segs=2, smooth=True, parent=parent)


def build_sedan_90s():
    clear_scene()
    root = bpy.data.objects.new("Sedan90s", None)
    bpy.context.collection.objects.link(root)

    img_b, img_r, img_e = generate_sedan_textures()
    mat_car = make_textured_vehicle_mat("CarBodyPaint", img_b, img_r, img_e, metallic=0.04)
    mat_mirror = make_mat("CarBodyPaintMirror", 0xFFFDF5, roughness=0.68, metallic=0.04)
    mat_under = make_mat("DarkUndertray", 0x0C1619, roughness=0.95, metallic=0.02)
    mat_tire = make_mat("TireRubber", 0x0E181B, roughness=0.92, metallic=0.02)
    mat_rim = make_mat("AlloyRim", 0x5E7472, roughness=0.52, metallic=0.32)

    # Single continuous 1994 Crown Victoria / Camry 3-box sedan silhouette!
    # (y, w_bot, w_belt, w_top, z_bot, z_belt, z_top, crown)
    stations = [
        (-2.38, 0.52, 0.58, 0.52, 0.28, 0.48, 0.63, 0.020),  # Curved front nose center
        (-2.26, 0.72, 0.78, 0.70, 0.25, 0.50, 0.69, 0.024),  # Rounded bumper corner
        (-2.00, 0.82, 0.89, 0.80, 0.23, 0.52, 0.75, 0.026),  # Front fender wrap
        (-1.42, 0.84, 0.91, 0.83, 0.22, 0.55, 0.81, 0.026),  # Front axle
        (-0.80, 0.85, 0.92, 0.84, 0.22, 0.58, 0.86, 0.024),  # Base of windshield (cowl)
        (-0.27, 0.85, 0.92, 0.68, 0.22, 0.85, 1.35, 0.028),  # Front roof header (smooth 52-deg windshield!)
        (0.20,  0.85, 0.92, 0.68, 0.22, 0.86, 1.36, 0.030),  # Center roof (sunroof!)
        (0.68,  0.85, 0.92, 0.67, 0.22, 0.86, 1.35, 0.026),  # Rear roof header
        (1.16,  0.85, 0.91, 0.82, 0.22, 0.60, 0.88, 0.024),  # Base of rear glass / C-pillar deck
        (1.52,  0.84, 0.90, 0.81, 0.23, 0.58, 0.87, 0.022),  # Rear axle
        (2.14,  0.80, 0.86, 0.76, 0.25, 0.55, 0.83, 0.020),  # Rear quarter taper
        (2.37,  0.66, 0.72, 0.64, 0.28, 0.52, 0.78, 0.016),  # Gently curved rear bumper
    ]
    hull = build_seamless_hull_mesh("sedan_hull", stations, mat_car, bevel=0.010, parent=root)

    # Cut TRUE 3D hollow wheel arches (0.43m long x 0.40m tall around 0.33m tires -> 9cm suspension + 35-deg steer clearance!)
    sedan_arches = [
        (-1.0, -1.42, 0.34, 0.435, 0.395, 0.58),
        ( 1.0, -1.42, 0.34, 0.435, 0.395, 0.58),
        (-1.0,  1.44, 0.34, 0.415, 0.385, 0.58),
        ( 1.0,  1.44, 0.34, 0.415, 0.385, 0.58),
    ]
    cut_wheel_arches_and_liners([hull], sedan_arches, mat_under, root)
    assign_quadrant_vehicle_uvs(
        hull, x_max=0.93, y_min=-2.40, y_max=2.40, z_min=0.20, z_max=1.40, top_nz_thresh=0.38, arch_specs=sedan_arches
    )

    # Clean sculpted side mirrors (only 2 parts, neatly tucked onto the front door corners!)
    for sx in (-1.0, 1.0):
        add_box(f"mirror_arm_{sx}", (0.10, 0.07, 0.04), (sx * 0.84, -0.58, 0.89), mat_under, bevel=0.008, parent=root)
        add_box(f"mirror_cap_{sx}", (0.16, 0.10, 0.08), (sx * 0.92, -0.57, 0.90), mat_mirror, bevel=0.022, segs=3, parent=root)

    # Central undertray between axles (narrowed to 1.12m so it never touches spinning/steering tires!)
    add_box("chassis_shadow_core", (1.12, 3.60, 0.14), (0, 0.0, 0.25), mat_under, bevel=0.02, parent=root)

    # 4 Separate Grounded Wheels tucked cleanly inside the 3D hollow wheel arches (x = +-0.76, outer tire = +-0.865 < +-0.91 fender!)
    build_wheel_group("wheel_fl", -0.76, -1.42, 0.33, 0.325, 0.21, mat_tire, mat_rim, mat_under, root)
    build_wheel_group("wheel_fr",  0.76, -1.42, 0.33, 0.325, 0.21, mat_tire, mat_rim, mat_under, root)
    build_wheel_group("wheel_rl", -0.76,  1.44, 0.33, 0.325, 0.21, mat_tire, mat_rim, mat_under, root)
    build_wheel_group("wheel_rr",  0.76,  1.44, 0.33, 0.325, 0.21, mat_tire, mat_rim, mat_under, root)

    export_glb(os.path.join(OUT_DIR, "sedan_90s.glb"))


# ==============================================================================
# 2. SEAMLESS FORD ECONOLINE / CUTAWAY "FERTALE" BOX VAN + 2048x2048 TEXTURE!
# ==============================================================================
# Crisp 5x7 geometric sans-serif stroke segments for "FERTALE"
LETTER_STROKES = {
    'F': [((0.0, 0.0), (0.0, 1.0)), ((0.0, 1.0), (0.72, 1.0)), ((0.0, 0.52), (0.58, 0.52))],
    'E': [((0.0, 0.0), (0.0, 1.0)), ((0.0, 1.0), (0.72, 1.0)), ((0.0, 0.50), (0.58, 0.50)), ((0.0, 0.0), (0.72, 0.0))],
    'R': [((0.0, 0.0), (0.0, 1.0)), ((0.0, 1.0), (0.62, 1.0)), ((0.62, 1.0), (0.68, 0.76)), ((0.68, 0.76), (0.62, 0.52)), ((0.62, 0.52), (0.0, 0.52)), ((0.36, 0.52), (0.72, 0.0))],
    'T': [((0.0, 1.0), (0.78, 1.0)), ((0.39, 0.0), (0.39, 1.0))],
    'A': [((0.0, 0.0), (0.38, 1.0)), ((0.38, 1.0), (0.76, 0.0)), ((0.14, 0.34), (0.62, 0.34))],
    'L': [((0.0, 1.0), (0.0, 0.0)), ((0.0, 0.0), (0.70, 0.0))],
}


def draw_word_fertale(Y, Z, center_y, center_z, letter_h, direction_y=1.0):
    """Vector SDF mask for 'FERTALE' reading left-to-right along direction_y (+1 or -1)."""
    word = "FERTALE"
    char_w = letter_h * 0.54
    pitch = letter_h * 0.72
    total_w = (len(word) - 1) * pitch + char_w
    start_y = center_y - direction_y * (total_w * 0.5)
    z0 = center_z - letter_h * 0.5

    d_min = np.full_like(Y, 99.0)
    for idx, ch in enumerate(word):
        cy0 = start_y + direction_y * (idx * pitch)
        for (p0, p1) in LETTER_STROKES[ch]:
            y_a = cy0 + direction_y * (p0[0] * char_w)
            z_a = z0 + p0[1] * letter_h
            y_b = cy0 + direction_y * (p1[0] * char_w)
            z_b = z0 + p1[1] * letter_h
            d_min = np.minimum(d_min, sdf_segment(Y, Z, y_a, z_a, y_b, z_b))
    return d_min - (letter_h * 0.095)


def generate_van_textures():
    S = 2048
    c_van = srgb_hex_to_rgb01(0x88A697)
    c_roof = srgb_hex_to_rgb01(0x94B2A3)
    c_seam = srgb_hex_to_rgb01(0x526C62)
    c_trim = srgb_hex_to_rgb01(0x142226)
    c_ws_dark = srgb_hex_to_rgb01(0x281D21)
    c_ws_warm = srgb_hex_to_rgb01(0x472A2B)
    c_side_glass = srgb_hex_to_rgb01(0x142228)
    c_fertale = srgb_hex_to_rgb01(0x631F1A)
    c_head = srgb_hex_to_rgb01(0xEDEFE2)
    c_amber = srgb_hex_to_rgb01(0xE08424)

    base = np.broadcast_to(c_van, (S, S, 3)).copy()
    rough = np.full((S, S), 0.80, dtype=np.float32)

    base[0:140, 1900:2048] = srgb_hex_to_rgb01(0x0D171A)
    rough[0:140, 1900:2048] = 0.95

    # Subtle painterly mottling across the whole sheet-metal texture (gives that authentic hand-crafted feel from crop_ref_cars.png!)
    yy, xx = np.meshgrid(np.linspace(0, 14.0, S, dtype=np.float32), np.linspace(0, 14.0, S, dtype=np.float32), indexing='ij')
    mottle = (np.sin(xx * 2.3 + np.cos(yy * 1.9)) * 0.5 + np.cos(yy * 3.7 - xx * 1.4) * 0.5) * 0.018
    base = np.clip(base + mottle[..., None], 0.0, 1.0)

    # 1. CAB TOP + WINDSHIELD + HOOD VENT (Q1: u 0.03..0.47, v 0.53..0.97)
    x_max = 1.06
    y_min, y_max = -2.68, 2.72
    z_min, z_max = 0.25, 2.52

    def quad_slice(u0, v0):
        ix0, ix1 = max(0, int(u0 * S) - 20), min(S, int((u0 + 0.44) * S) + 20)
        iy0, iy1 = max(0, int(v0 * S) - 20), min(S, int((v0 + 0.44) * S) + 20)
        us = (np.arange(ix0, ix1, dtype=np.float32) + 0.5) / S
        vs = (np.arange(iy0, iy1, dtype=np.float32) + 0.5) / S
        U, V = np.meshgrid(us, vs)
        return slice(iy0, iy1), slice(ix0, ix1), (U - u0) / 0.44, (V - v0) / 0.44

    # Q1: TOP VIEW (Cab Hood + Rounded Econoline Windshield + Box Roof Ribs & Vent Hatch!)
    sy, sx, tu, tv = quad_slice(0.03, 0.53)
    X = (tu * 2.0 - 1.0) * x_max
    Y = y_min + tv * (y_max - y_min)
    px_m = (2.0 * x_max) / (0.44 * S)
    sub_b = base[sy, sx]
    sub_r = rough[sy, sx]

    # Single dark hood louver slot centered on rounded Econoline hood (1:1 like crop_ref_cars.png!)
    d_hvent = sdf_rrect(X, Y, 0.05, -2.26, 0.14, 0.11, 0.02)
    sub_b = blend_layer(sub_b, c_trim, aa_step(d_hvent, px_m))
    # Hood shutline seam
    d_vhood = np.abs(sdf_trapezoid_y(X, Y, -2.52, -1.92, 0.72, 0.80, r=0.06)) - 0.008
    sub_b = blend_layer(sub_b, c_seam, aa_step(d_vhood, px_m) * (Y < -1.90) * 0.75)

    # Wide rounded-corner Econoline windshield with warm burgundy-brown interior reflection (1:1 crop_ref_cars.png!)
    d_vws_seal = sdf_trapezoid_y(X, Y, -1.88, -1.42, 0.84, 0.78, r=0.06)
    d_vws_glass = sdf_trapezoid_y(X, Y, -1.855, -1.445, 0.815, 0.755, r=0.05)
    m_vws_seal = aa_step(d_vws_seal, px_m)
    m_vws_glass = aa_step(d_vws_glass, px_m)
    vws_col = blend_layer(
        np.broadcast_to(c_ws_dark, sub_b.shape).copy(),
        c_ws_warm,
        np.exp(-(((X + 0.10) * 0.85) ** 2 + ((Y + 1.66) * 2.8) ** 2)) * 0.85,
    )
    sub_b = blend_layer(sub_b, c_trim, m_vws_seal)
    sub_b = blend_layer(sub_b, vws_col, m_vws_glass)
    sub_r = sub_r * (1.0 - m_vws_glass) + 0.18 * m_vws_glass

    # Cargo box roof inset panel (Y = -0.72 .. +2.66, X = -0.98 .. +0.98) + subtle ribs + front vent slot!
    d_rcap = sdf_rrect(X, Y, 0.0, 0.97, 0.98, 1.67, 0.035)
    m_rcap = aa_step(d_rcap, px_m)
    sub_b = blend_layer(sub_b, c_roof + mottle[sy, sx][..., None] * 0.7, m_rcap)
    d_rcap_border = np.abs(d_rcap) - 0.012
    sub_b = blend_layer(sub_b, c_seam, aa_step(d_rcap_border, px_m) * 0.80)
    for ry in (-0.15, 0.55, 1.25, 1.95):
        d_rib = sdf_rrect(X, Y, 0.0, ry, 0.96, 0.008, 0.003)
        sub_b = blend_layer(sub_b, c_seam, aa_step(d_rib, px_m) * 0.38)
    # Front cargo roof vent slot (X = -0.10..+0.42, Y = -0.46)
    d_rvent = sdf_rrect(X, Y, 0.18, -0.48, 0.24, 0.055, 0.015)
    sub_b = blend_layer(sub_b, c_seam, aa_step(d_rvent, px_m) * 0.85)

    base[sy, sx] = sub_b
    rough[sy, sx] = sub_r

    # Q2 & Q3: VAN SIDES (Cab Door + Window + "FERTALE" Typography Reading Left-to-Right on BOTH Sides!)
    for is_driver, (u0, v0) in [(True, (0.53, 0.53)), (False, (0.03, 0.03))]:
        sy, sx, tu, tv = quad_slice(u0, v0)
        Y = y_min + tu * (y_max - y_min)
        Z = z_min + tv * (z_max - z_min)
        px_m = (y_max - y_min) / (0.44 * S)
        sub_b = base[sy, sx]
        sub_r = rough[sy, sx]

        # Cab door shutline + window (Y = -1.58 .. -0.82)
        d_cdoor = np.abs(sdf_rrect(Y, Z, -1.18, 1.24, 0.38, 0.76, 0.03)) - 0.009
        sub_b = blend_layer(sub_b, c_seam, aa_step(d_cdoor, px_m) * 0.80)

        d_cwin_s = sdf_quad_side_window(Y, Z, -1.52, -1.36, -0.85, -0.85, 1.38, 1.96, r=0.03)
        d_cwin_g = sdf_quad_side_window(Y, Z, -1.495, -1.38, -0.875, -0.875, 1.405, 1.935, r=0.022)
        sub_b = blend_layer(sub_b, c_trim, aa_step(d_cwin_s, px_m))
        m_cg = aa_step(d_cwin_g, px_m)
        sub_b = blend_layer(sub_b, c_side_glass, m_cg)
        sub_r = sub_r * (1.0 - m_cg) + 0.16 * m_cg

        # Cab door handle + front wrap-around amber blinker
        sub_b = blend_layer(sub_b, c_trim, aa_step(sdf_rrect(Y, Z, -0.92, 1.22, 0.065, 0.022, 0.008), px_m))
        m_vamb = aa_step(sdf_rrect(Y, Z, -2.52, 0.76, 0.12, 0.065, 0.02), px_m)
        sub_b = blend_layer(sub_b, c_amber, m_vamb)

        # Cargo box structural trim rails (top gutter Z = 2.40, lower rub rail Z = 0.62, vertical panel seams)
        d_rail_low = sdf_rrect(Y, Z, 0.98, 0.56, 1.70, 0.032, 0.006)
        d_rail_mid = sdf_rrect(Y, Z, 0.98, 0.72, 1.70, 0.012, 0.004)
        sub_b = blend_layer(sub_b, c_trim, aa_step(d_rail_low, px_m) * 0.92)
        sub_b = blend_layer(sub_b, c_seam, aa_step(d_rail_mid, px_m) * 0.65)
        for py_seam in (-0.05, 0.65, 1.35, 2.05):
            d_vs = sdf_segment(Y, Z, py_seam, 0.60, py_seam, 2.42) - 0.005
            sub_b = blend_layer(sub_b, c_seam, aa_step(d_vs, px_m) * 0.28)

        # CRISP ANTI-ALIASED "FERTALE" LETTERING!
        # On driver side (nx > 0 -> left side in Three.js after 180 flip), nose is at Y = -2.6, tail at Y = +2.7 -> reading L-to-R is +1.0!
        dir_y = 1.0 if is_driver else -1.0
        d_txt = draw_word_fertale(Y, Z, center_y=1.18, center_z=1.36, letter_h=0.31, direction_y=dir_y)
        sub_b = blend_layer(sub_b, c_fertale, aa_step(d_txt, px_m) * 0.94)

        base[sy, sx] = sub_b
        rough[sy, sx] = sub_r

    # Q4 TOP HALF: ECONOLINE FRONT GRILLE, HEADLIGHTS & BUMPER (v: 0.26..0.46)
    ix0, ix1 = int(0.51 * S), int(0.99 * S)
    iy0, iy1 = int(0.24 * S), int(0.49 * S)
    us = (np.arange(ix0, ix1, dtype=np.float32) + 0.5) / S
    vs = (np.arange(iy0, iy1, dtype=np.float32) + 0.5) / S
    U, V = np.meshgrid(us, vs)
    X = (((U - 0.53) / 0.44) * 2.0 - 1.0) * x_max
    Z = z_min + ((V - 0.26) / 0.20) * ((z_max - z_min) * 0.65)
    px_m = (2.0 * x_max) / (0.44 * S)
    sub_b = base[iy0:iy1, ix0:ix1]

    sub_b = blend_layer(sub_b, c_trim, aa_step(sdf_rrect(X, Z, 0.0, 0.44, 0.98, 0.085, 0.02), px_m))
    sub_b = blend_layer(sub_b, c_trim, aa_step(sdf_rrect(X, Z, 0.0, 0.78, 0.54, 0.14, 0.03), px_m))
    for sgn in (-1.0, 1.0):
        sub_b = blend_layer(sub_b, c_trim, aa_step(sdf_rrect(X, Z, sgn * 0.72, 0.80, 0.14, 0.11, 0.02), px_m))
        sub_b = blend_layer(sub_b, c_head, aa_step(sdf_rrect(X, Z, sgn * 0.72, 0.83, 0.12, 0.065, 0.015), px_m))
        sub_b = blend_layer(sub_b, c_amber, aa_step(sdf_rrect(X, Z, sgn * 0.72, 0.72, 0.12, 0.035, 0.01), px_m))
    base[iy0:iy1, ix0:ix1] = sub_b

    # Q4 BOTTOM HALF: REAR CARGO ROLL-UP DOOR & STEP BUMPER (v: 0.03..0.23)
    iy0, iy1 = int(0.01 * S), int(0.25 * S)
    vs = (np.arange(iy0, iy1, dtype=np.float32) + 0.5) / S
    U, V = np.meshgrid(us, vs)
    X = (((U - 0.53) / 0.44) * 2.0 - 1.0) * x_max
    Z = z_min + ((V - 0.03) / 0.20) * ((z_max - z_min) * 0.65)
    sub_b = base[iy0:iy1, ix0:ix1]
    sub_b = blend_layer(sub_b, c_trim, aa_step(sdf_rrect(X, Z, 0.0, 0.44, 1.02, 0.09, 0.02), px_m))
    for rz in np.linspace(0.70, 1.65, 7):
        sub_b = blend_layer(sub_b, c_seam, aa_step(sdf_rrect(X, Z, 0.0, float(rz), 0.82, 0.008, 0.003), px_m) * 0.55)
    base[iy0:iy1, ix0:ix1] = sub_b

    img_b = save_np_image("VanAtlas_Base", base, is_data=False)
    img_r = save_np_image("VanAtlas_Rough", rough, is_data=True)
    return img_b, img_r


def build_step_van():
    clear_scene()
    root = bpy.data.objects.new("StepVan", None)
    bpy.context.collection.objects.link(root)

    img_b, img_r = generate_van_textures()
    mat_van = make_textured_vehicle_mat("VanPaint", img_b, img_r, None, metallic=0.05)
    mat_under = make_mat("VanUnder", 0x0C1619, roughness=0.95, metallic=0.04)
    mat_tire = make_mat("VanTire", 0x0E181B, roughness=0.92, metallic=0.02)
    mat_rim = make_mat("VanSteelRim", 0x2F4245, roughness=0.65, metallic=0.25)

    # 1. Seamless rounded-nose Ford Econoline Cutaway Cab (y = -2.64 .. -0.72)
    cab_stations = [
        (-2.64, 0.72, 0.78, 0.70, 0.34, 0.62, 0.96, 0.035),  # Rounded Econoline nose front
        (-2.44, 0.88, 0.95, 0.86, 0.32, 0.66, 1.08, 0.040),  # Curved front fender corner
        (-1.90, 0.92, 0.99, 0.90, 0.30, 0.72, 1.22, 0.035),  # Base of curved windshield
        (-1.40, 0.93, 0.99, 0.84, 0.30, 1.32, 2.08, 0.035),  # Top of sloped windshield
        (-0.70, 0.93, 1.00, 0.86, 0.30, 1.35, 2.14, 0.030),  # Cab back joins cargo box
    ]
    cab = build_seamless_hull_mesh("van_cab", cab_stations, mat_van, bevel=0.012, parent=root)

    # 2. Clean Beveled Box-Truck Cargo Body (y = -0.74 .. +2.68, width = 2.08m, height up to 2.48m)
    box_stations = [
        (-0.74, 1.02, 1.04, 1.02, 0.44, 1.45, 2.46, 0.015),
        (0.96,  1.02, 1.04, 1.02, 0.44, 1.45, 2.46, 0.015),
        (2.68,  1.01, 1.03, 1.01, 0.44, 1.45, 2.45, 0.015),
    ]
    cbox = build_seamless_hull_mesh("van_cargo", box_stations, mat_van, bevel=0.024, parent=root)

    # Cut TRUE 3D hollow wheel arches in both cab & cargo box!
    van_arches = [
        (-1.0, -1.68, 0.39, 0.48, 0.45, 0.64),
        ( 1.0, -1.68, 0.39, 0.48, 0.45, 0.64),
        (-1.0,  1.62, 0.39, 0.46, 0.44, 0.66),
        ( 1.0,  1.62, 0.39, 0.46, 0.44, 0.66),
    ]
    cut_wheel_arches_and_liners([cab, cbox], van_arches, mat_under, root)
    assign_quadrant_vehicle_uvs(cab, x_max=1.06, y_min=-2.68, y_max=2.72, z_min=0.25, z_max=2.52, top_nz_thresh=0.40, arch_specs=van_arches)
    assign_quadrant_vehicle_uvs(cbox, x_max=1.06, y_min=-2.68, y_max=2.72, z_min=0.25, z_max=2.52, top_nz_thresh=0.65, arch_specs=van_arches)

    # Clean front & rear dark steel bumpers + side mirrors + central undertray
    add_box("van_f_bumper", (1.92, 0.20, 0.16), (0, -2.64, 0.40), mat_under, bevel=0.03, segs=3, parent=root)
    add_box("van_r_bumper", (2.06, 0.22, 0.16), (0, 2.72, 0.44), mat_under, bevel=0.025, parent=root)
    add_box("van_chassis_shadow", (1.24, 4.10, 0.18), (0, 0.10, 0.35), mat_under, bevel=0.02, parent=root)
    for sx in (-1.0, 1.0):
        add_box(f"van_mirror_{sx}", (0.12, 0.07, 0.22), (sx * 1.06, -1.52, 1.66), mat_under, bevel=0.012, parent=root)

    build_wheel_group("wheel_fl", -0.84, -1.68, 0.38, 0.375, 0.24, mat_tire, mat_rim, mat_under, root)
    build_wheel_group("wheel_fr",  0.84, -1.68, 0.38, 0.375, 0.24, mat_tire, mat_rim, mat_under, root)
    build_wheel_group("wheel_rl", -0.86,  1.62, 0.38, 0.375, 0.24, mat_tire, mat_rim, mat_under, root)
    build_wheel_group("wheel_rr",  0.86,  1.62, 0.38, 0.375, 0.24, mat_tire, mat_rim, mat_under, root)

    export_glb(os.path.join(OUT_DIR, "step_van.glb"))


# ==============================================================================
# 3. CHUNKY STREET PROPS PACK (Hydrant, Bollard, Paybox, No-Turn Sign, Streetlamps, Trashbin)
# ==============================================================================
def build_street_props():
    clear_scene()

    mat_hydrant = make_mat("HydrantRust", 0x963820, roughness=0.78, metallic=0.08)
    mat_iron = make_mat("DarkCastIron", 0x223234, roughness=0.82, metallic=0.20)
    mat_pole = make_mat("PoleSteel", 0x34484B, roughness=0.74, metallic=0.28)
    mat_sign_red = make_mat("SignRed", 0x7A2722, roughness=0.76, metallic=0.05)
    mat_sign_cream = make_mat("SignCream", 0xC4C9BC, roughness=0.80, metallic=0.02)
    mat_lamp_glow = make_mat("LampWarm", 0xFFF2CC, roughness=0.3, emission_hex=0xFFE6A3, emission_strength=2.2)

    # A. Fire Hydrant (prop_hydrant)
    hyd = bpy.data.objects.new("prop_hydrant", None)
    bpy.context.collection.objects.link(hyd)
    add_cyl("hyd_base", 0.26, 0.24, 0.10, 18, (0, 0, 0.05), mat_hydrant, bevel=0.012, parent=hyd)
    add_cyl("hyd_body", 0.19, 0.20, 0.62, 16, (0, 0, 0.38), mat_hydrant, bevel=0.014, parent=hyd)
    add_cyl("hyd_flange", 0.24, 0.24, 0.07, 18, (0, 0, 0.70), mat_hydrant, bevel=0.012, parent=hyd)
    add_cyl("hyd_dome", 0.20, 0.08, 0.18, 16, (0, 0, 0.82), mat_hydrant, bevel=0.015, parent=hyd)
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

    # E. Curved Gooseneck Streetlamp (prop_streetlamp)
    lmp = bpy.data.objects.new("prop_streetlamp", None)
    bpy.context.collection.objects.link(lmp)
    add_cyl("lmp_base", 0.22, 0.16, 0.45, 14, (0, 0, 0.225), mat_pole, bevel=0.012, parent=lmp)
    add_cyl("lmp_shaft", 0.075, 0.056, 4.45, 12, (0, 0, 2.55), mat_pole, bevel=0.004, parent=lmp)
    add_box("lmp_arm1", (0.068, 0.62, 0.068), (0, -0.22, 4.86), mat_pole, bevel=0.01, rot_xyz=(-0.56, 0, 0), parent=lmp)
    add_box("lmp_arm2", (0.064, 1.05, 0.064), (0, -0.92, 5.06), mat_pole, bevel=0.01, rot_xyz=(-0.14, 0, 0), parent=lmp)
    add_box("lmp_head", (0.26, 0.56, 0.12), (0, -1.60, 5.10), mat_iron, bevel=0.016, parent=lmp)
    add_box("lmp_lens", (0.20, 0.44, 0.04), (0, -1.60, 5.03), mat_lamp_glow, bevel=0.006, parent=lmp)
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

    # 1. Left Foreground Burgundy Brick Storefront (bld_brick_corner)
    b1 = bpy.data.objects.new("bld_brick_corner", None)
    bpy.context.collection.objects.link(b1)
    add_box("b1_hull", (8.6, 11.2, 9.2), (0, 0, 4.6), mat_brick, bevel=0.04, parent=b1)
    add_box("b1_cornice", (9.1, 11.7, 0.38), (0, 0, 9.15), mat_brick_trim, bevel=0.03, parent=b1)
    add_box("b1_roof_snow", (9.0, 11.6, 0.34), (0, 0, 9.48), mat_snow_cap, bevel=0.09, segs=3, parent=b1)
    for sy in (-5.5, 0.0, 5.5):
        add_box(f"b1_pil_{sy}", (0.28, 0.45, 9.0), (4.32, sy, 4.5), mat_brick_trim, bevel=0.02, parent=b1)
    add_box("b1_awning", (1.65, 11.6, 0.28), (4.95, 0, 3.35), mat_brick_trim, bevel=0.025, parent=b1)
    add_box("b1_awning_snow", (1.62, 11.5, 0.26), (4.95, 0, 3.58), mat_snow_cap, bevel=0.08, segs=3, parent=b1)
    for wy, is_warm in [(-3.2, False), (0.0, True), (3.2, True)]:
        add_box(f"b1_shop_frame_{wy}", (0.18, 2.35, 1.85), (4.30, wy, 1.85), mat_brick_trim, bevel=0.015, parent=b1)
        add_box(f"b1_shop_glass_{wy}", (0.12, 2.05, 1.58), (4.36, wy, 1.85), mat_win_warm if is_warm else mat_win_dark, bevel=0.008, parent=b1)
    for wz in (5.3, 7.5):
        for wy in (-3.4, -1.1, 1.2, 3.5):
            add_box(f"b1_uwin_{wz}_{wy}", (0.18, 1.15, 1.42), (4.32, wy, wz), mat_win_dark, bevel=0.01, parent=b1)
            add_box(f"b1_sill_{wz}_{wy}", (0.30, 1.30, 0.12), (4.36, wy, wz - 0.74), mat_brick_trim, bevel=0.012, parent=b1)

    # 2. Left Midground Sage-Concrete Stepped Warehouse (bld_warehouse)
    b2 = bpy.data.objects.new("bld_warehouse", None)
    bpy.context.collection.objects.link(b2)
    add_box("b2_hull", (8.6, 13.6, 5.2), (0, 0, 2.6), mat_concrete, bevel=0.04, parent=b2)
    add_box("b2_parapet_f", (0.42, 13.8, 0.85), (4.22, 0, 5.45), mat_conc_dark, bevel=0.025, parent=b2)
    add_box("b2_parapet_snow", (0.46, 13.8, 0.22), (4.22, 0, 5.95), mat_snow_cap, bevel=0.06, segs=3, parent=b2)
    add_box("b2_roof_snow", (8.2, 13.2, 0.24), (-0.1, 0, 5.28), mat_snow_cap, bevel=0.07, segs=3, parent=b2)
    for (vx, vy, vs) in [(1.4, 3.8, 0.95), (-1.2, -2.4, 1.35)]:
        add_box(f"b2_vent_{vy}", (vs, vs, 0.68), (vx, vy, 5.65), mat_conc_dark, bevel=0.02, parent=b2)
        add_box(f"b2_vent_snow_{vy}", (vs * 1.04, vs * 1.04, 0.16), (vx, vy, 6.04), mat_snow_cap, bevel=0.04, parent=b2)
    for gy in (-3.6, 2.8):
        add_box(f"b2_door_frame_{gy}", (0.24, 2.6, 2.8), (4.28, gy, 1.4), mat_conc_dark, bevel=0.015, parent=b2)
        add_box(f"b2_door_in_{gy}", (0.14, 2.25, 2.55), (4.36, gy, 1.35), mat_win_dark, bevel=0.01, parent=b2)

    # 3. Right Side Overhanging Storefront Building (bld_right_shop)
    b3 = bpy.data.objects.new("bld_right_shop", None)
    bpy.context.collection.objects.link(b3)
    add_box("b3_hull", (8.8, 14.8, 7.8), (0, 0, 3.9), mat_right_wall, bevel=0.04, parent=b3)
    add_box("b3_roof_trim", (9.2, 15.2, 0.34), (0, 0, 7.92), mat_brick_trim, bevel=0.025, parent=b3)
    add_box("b3_roof_snow", (9.1, 15.1, 0.30), (0, 0, 8.20), mat_snow_cap, bevel=0.08, segs=3, parent=b3)
    add_box("b3_canopy", (1.95, 15.0, 0.26), (-5.05, 0, 3.65), mat_brick_trim, bevel=0.02, parent=b3)
    add_box("b3_canopy_snow", (1.92, 14.9, 0.24), (-5.05, 0, 3.86), mat_snow_cap, bevel=0.07, segs=3, parent=b3)
    for wy in (-4.2, 0.0, 4.2):
        add_box(f"b3_win_{wy}", (0.18, 2.8, 2.2), (-4.42, wy, 1.75), mat_win_dark, bevel=0.012, parent=b3)

    export_glb(os.path.join(OUT_DIR, "diorama_buildings.glb"))


def export_glb(filepath):
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        export_apply=True,
        export_yup=True,
        export_materials='EXPORT',
        export_texcoords=True,
        export_normals=True,
    )
    print("Exported:", filepath)


if __name__ == "__main__":
    build_sedan_90s()
    build_step_van()
    build_street_props()
    build_diorama_buildings()
