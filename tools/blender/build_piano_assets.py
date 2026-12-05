"""
Musica-Lab 3D piano assets: builds the rigged hands, the modular piano kit and the note bars in Blender, exports them as glTF (GLB)
for the app, renders a preview and saves the Blender source file.

Run inside Blender (Blender 5.3 tested), for example through the Blender MCP bridge:
    exec(open(r"<repo>/tools/blender/build_piano_assets.py", encoding="utf-8").read()); result = build(r"<repo>")
or from a shell:
    blender --background --python tools/blender/build_piano_assets.py -- <repo>

Everything is created in its own scene, MUSICA_SCENE. Other scenes and their objects are never touched; the script only switches the
window to its scene while it works and switches back afterwards.

Units: the app's piano units (one white key = 1.0 = about 23.5 mm). Blender axes: +x = player's right, +y = away from the player,
+z = up. The glTF exporter turns that into the app's axes (+x right, +y up, +z toward the player). Bone lengths, knuckle positions and
finger thickness are the same numbers as packages/visualizer/src/hands/kinematics.ts, so the app's kinematics drive the bones directly.
"""
import bpy, bmesh, math, json, os, sys
from mathutils import Vector, Quaternion

MUSICA_SCENE = "MusicaLab_Assets"
K_META = 0.6845  # surface radius of a metaball BALL with radius 1 (stiffness 2, threshold 0.6), measured in Blender 5.3

# ---- hand data (kept equal to kinematics.ts) ----
BONES = {1: (1.96, 1.36, 1.11), 2: (1.70, 1.06, 0.85), 3: (1.87, 1.19, 0.89), 4: (1.74, 1.11, 0.85), 5: (1.36, 0.81, 0.77)}
RAD = {1: 0.40, 2: 0.36, 3: 0.37, 4: 0.34, 5: 0.30}
MCP = {1: (-1.05, 0.9, 0.05), 2: (-1.22, 4.15, 0.38), 3: (-0.40, 4.40, 0.42), 4: (0.43, 4.10, 0.38), 5: (1.22, 3.50, 0.30)}
FINGER = {1: "thumb", 2: "index", 3: "middle", 4: "ring", 5: "pinky"}
SPLAY = {2: -0.06, 3: 0.0, 4: 0.06, 5: 0.14}
THUMB_DIR = Vector((-0.52, 0.80, -0.30)).normalized()
FOREARM_HEAD = Vector((0, -8.0, 0.0))
HAND_TAIL = Vector((0, 3.95, 0.35))

# ---- keyboard data (kept equal to layout.ts) ----
WHITE_GAP = 0.04
BLACK_W = 0.58
WHITE_LEN, BLACK_LEN = 5.6, 3.5
BLACK_OFFSET = {1: -0.07, 3: 0.07, 6: -0.08, 8: 0.0, 10: 0.08}
BLACK_PCS = set(BLACK_OFFSET)


def app_to_b(x, y, z):
    """app (x right, y up, z toward player) -> Blender (x, -z, y)"""
    return Vector((x, -z, y))


class SceneGuard:
    def __init__(self):
        wins = bpy.context.window_manager.windows if bpy.context.window_manager else []
        self.win = bpy.context.window or (wins[0] if len(wins) else None)  # None in background mode
        self.prev = None

    def __enter__(self):
        old = bpy.data.scenes.get(MUSICA_SCENE)
        if old:
            for o in list(old.objects):
                if len(o.users_scene) <= 1:
                    data = o.data
                    bpy.data.objects.remove(o)
                    if data is not None and data.users == 0:
                        for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.metaballs, bpy.data.cameras, bpy.data.lights):
                            if data.name in coll and coll[data.name] == data:
                                coll.remove(data)
                                break
            bpy.data.scenes.remove(old)
        self.sc = bpy.data.scenes.new(MUSICA_SCENE)
        if self.win:
            self.prev = self.win.scene
            self.win.scene = self.sc
        return self

    def __exit__(self, *a):
        if self.win and self.prev and self.prev.name in bpy.data.scenes:
            self.win.scene = self.prev


G = None  # SceneGuard while building


def ctx(objs, active):
    vl = G.sc.view_layers[0]
    kw = dict(scene=G.sc, view_layer=vl, active_object=active, object=active, selected_objects=objs, selected_editable_objects=objs)
    if G.win:
        kw["window"] = G.win
    return bpy.context.temp_override(**kw)


def link(ob, coll=None):
    (coll or G.sc.collection).objects.link(ob)
    return ob


def select_only(objs, active):
    vl = G.sc.view_layers[0]
    vl.update()
    for o in G.sc.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    vl.objects.active = active


def convert_to_mesh(ob):
    """Applies modifiers / turns a metaball into a mesh. Returns the resulting mesh object."""
    before = set(bpy.data.objects)
    select_only([ob], ob)
    with ctx([ob], ob):
        bpy.ops.object.convert(target='MESH')
    new = [o for o in bpy.data.objects if o not in before]
    G.sc.view_layers[0].update()
    return new[0] if new else ob


def material(name, color, rough, metal=0.0, coat=0.0, sss=0.0, emission=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
    if sss and "Subsurface Weight" in b.inputs:
        b.inputs["Subsurface Weight"].default_value = sss
        b.inputs["Subsurface Radius"].default_value = (1.0, 0.35, 0.2)
        b.inputs["Subsurface Scale"].default_value = 0.08
    if emission and "Emission Color" in b.inputs:
        b.inputs["Emission Color"].default_value = (*emission, 1)
        b.inputs["Emission Strength"].default_value = 0.0
    return m


# ============================== hands ==============================

def rest_joints(s):
    """Rest-pose joint positions (Blender coords) of one hand; s = 1 right, -1 left."""
    J = {}
    for f in (1, 2, 3, 4, 5):
        m = Vector((MCP[f][0] * s, MCP[f][1], MCP[f][2]))
        if f == 1:
            d = Vector((THUMB_DIR.x * s, THUMB_DIR.y, THUMB_DIR.z))
        else:
            a = SPLAY[f]
            d = Vector((math.sin(a) * s, math.cos(a), 0.0))
        pts = [m]
        for L in BONES[f]:
            pts.append(pts[-1] + d * L)
        J[f] = (pts, d)
    return J


def bone_table(s):
    side = "R" if s > 0 else "L"
    J = rest_joints(s)
    rows = [("forearm_" + side, None, FOREARM_HEAD.copy(), Vector((0, 0, 0))),
            ("hand_" + side, "forearm_" + side, Vector((0, 0, 0)), Vector((HAND_TAIL.x * s, HAND_TAIL.y, HAND_TAIL.z)))]
    for f in (1, 2, 3, 4, 5):
        pts, _ = J[f]
        parent = "hand_" + side
        for k in range(3):
            name = f"{FINGER[f]}_{k + 1}_{side}"
            rows.append((name, parent, pts[k].copy(), pts[k + 1].copy()))
            parent = name
    return rows


def build_hand_surface(s, name):
    """Blended metaball body (forearm, wrist, palm, five fingers) turned into one smooth, evenly meshed surface."""
    J = rest_joints(s)
    mb = bpy.data.metaballs.new(name + "_mb")
    mb.resolution = mb.render_resolution = 0.05
    mb.threshold = 0.6

    def ball(c, r, stiff=2.0):
        e = mb.elements.new(type='BALL'); e.co = c; e.radius = r / K_META; e.stiffness = stiff

    def ell(c, half, yaw=0.0, stiff=2.0):
        e = mb.elements.new(type='ELLIPSOID'); e.co = c; e.radius = 1.0 / K_META; e.stiffness = stiff
        e.size_x, e.size_y, e.size_z = half
        e.rotation = Quaternion((0, 0, 1), yaw)

    def cap(a, b, r, stiff=2.0):
        a, b = Vector(a), Vector(b)
        d = b - a
        e = mb.elements.new(type='CAPSULE'); e.co = (a + b) / 2; e.radius = r / K_META; e.stiffness = stiff
        e.size_x = d.length / 2
        e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized())

    X = lambda x: x * s
    # forearm: an oval tube narrowing toward the wrist. The segments overlap (half-length 1.0 > spacing 0.56) so the field is smooth:
    # with half-length 0.55 at spacing 0.89 the first build came out as a row of beads.
    n = 17
    for i in range(n):
        u = i / (n - 1)
        y = -9.6 + u * 8.9
        ell((0, y, -0.02), (1.50 - 0.36 * u, 1.0, 1.10 - 0.46 * u), stiff=1.2)
    ell((0, 0.05, 0.04), (1.2, 0.75, 0.6), stiff=1.8)                       # wrist
    ell((0, 2.15, 0.2), (1.66, 1.9, 0.46), stiff=2.2)                       # palm
    ell((X(-0.98), 1.45, -0.04), (0.74, 1.15, 0.5), yaw=0.45 * s, stiff=1.8)  # thenar (thumb ball)
    ell((X(1.12), 1.75, 0.06), (0.52, 1.4, 0.42), stiff=1.8)                # hypothenar
    m2, m5 = Vector((X(MCP[2][0]), MCP[2][1], MCP[2][2])), Vector((X(MCP[5][0]), MCP[5][1], MCP[5][2]))
    cap(m2 - Vector((0, 0.15, 0.06)), m5 - Vector((0, 0.15, 0.06)), 0.43, stiff=2.0)  # knuckle row
    for f in (1, 2, 3, 4, 5):
        pts, d = J[f]
        r = RAD[f]
        radii = (0.58, 0.45, 0.40) if f == 1 else (r * 1.1, r * 1.02, r * 0.94)
        for k in range(3):
            cap(pts[k], pts[k + 1], radii[k], stiff=2.0)
        if f != 1:
            ball(pts[1], radii[0] * 0.82, stiff=0.8)       # middle knuckle (soft: full-size balls made bony bulges)
            ball(pts[2], radii[1] * 0.80, stiff=0.8)       # last knuckle
        ball(pts[3] - d * 0.08, radii[2] * 0.92, stiff=1.2)  # rounded fingertip pad
    # web between the finger roots (real webs reach about a third along the first finger bone)
    w2, w5 = J[2][0][0] + J[2][1] * 0.6, J[5][0][0] + J[5][1] * 0.45
    cap(w2 - Vector((0, 0, 0.08)), w5 - Vector((0, 0, 0.08)), 0.34, stiff=1.6)
    ob = link(bpy.data.objects.new(name, mb))
    mesh = convert_to_mesh(ob)
    bpy.data.metaballs.remove(mb) if mb.users == 0 else None
    mesh.name = name
    # even, clean surface: voxel remesh, smoothing, then reduced to a real-time triangle budget
    rm = mesh.modifiers.new("remesh", 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = 0.04; rm.adaptivity = 0.0
    sm = mesh.modifiers.new("smooth", 'SMOOTH'); sm.factor = 0.6; sm.iterations = 6
    mesh = convert_to_mesh(mesh)
    tris = sum(len(p.vertices) - 2 for p in mesh.data.polygons)
    dec = mesh.modifiers.new("decimate", 'DECIMATE'); dec.ratio = min(1.0, 15000 / max(1, tris))
    mesh = convert_to_mesh(mesh)
    mesh.name = name
    mesh.data.name = name
    mesh.data.shade_smooth()
    return mesh


def build_nails(s, name):
    """A thin, curved nail plate on each fingertip (rigidly following the last finger bone)."""
    J = rest_joints(s)
    objs = []
    for f in (1, 2, 3, 4, 5):
        pts, d = J[f]
        r = (0.37 if f == 1 else RAD[f] * 0.84)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=10, radius=1.0)
        for v in bm.verts:
            v.co.x *= r * 0.78; v.co.y *= r * 0.95; v.co.z *= r * 0.16
            v.co.z -= (v.co.x / (r * 0.78)) ** 2 * r * 0.10  # curve the plate across the finger
        me = bpy.data.meshes.new(f"{name}_{f}")
        bm.to_mesh(me); bm.free()
        ob = link(bpy.data.objects.new(f"{name}_{f}", me))
        L3 = BONES[f][2]
        c = pts[2] + d * (L3 * 0.62)
        q = Vector((0, 1, 0)).rotation_difference(d)
        ob.rotation_mode = 'QUATERNION'; ob.rotation_quaternion = q
        ob.location = c + Vector((0, 0, r * 0.86))
        objs.append((f, ob))
    return objs


def build_sleeve(s, name):
    bm = bmesh.new()
    # The sleeve runs far back (to y = -34) so the arm leaves the picture inside it: a 5.6-long sleeve ended in mid-air in the app with the
    # cut forearm visible (first in-app check, 2026-12-05). The rings are spaced finely near the cuff and coarsely further back.
    segs, rings = 40, 22
    verts = []
    for j in range(rings):
        u = j / (rings - 1)
        y = -34.0 + (1 - (1 - u) ** 2.2) * (34.0 - 4.6)
        # follow the forearm's taper (same numbers as build_hand_surface) with a small, even clearance; a fixed-size tube left a wide gap
        uf = max(0.0, (y + 9.6) / 8.9)
        rx, rz = 1.50 - 0.36 * uf + 0.17, 1.10 - 0.46 * uf + 0.17
        if j == rings - 1:
            rx += 0.05; rz += 0.05  # rolled cuff
        ring = []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            ring.append(bm.verts.new((math.cos(a) * rx, y, math.sin(a) * rz - 0.02)))
        verts.append(ring)
    for j in range(rings - 1):
        for i in range(segs):
            a, b = verts[j][i], verts[j][(i + 1) % segs]
            c, d = verts[j + 1][(i + 1) % segs], verts[j + 1][i]
            bm.faces.new((a, b, c, d))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = link(bpy.data.objects.new(name, me))
    sol = ob.modifiers.new("thick", 'SOLIDIFY'); sol.thickness = 0.08
    sub = ob.modifiers.new("sub", 'SUBSURF'); sub.levels = 1; sub.render_levels = 1
    ob = convert_to_mesh(ob)
    ob.name = name; ob.data.name = name
    ob.data.shade_smooth()
    return ob


def build_armature(s, name):
    arm = bpy.data.armatures.new(name)
    ob = link(bpy.data.objects.new(name, arm))
    select_only([ob], ob)
    with ctx([ob], ob):
        bpy.ops.object.mode_set(mode='EDIT')
    rows = bone_table(s)
    for bname, parent, head, tail in rows:
        eb = arm.edit_bones.new(bname)
        eb.head, eb.tail = head, tail
        if parent:
            eb.parent = arm.edit_bones[parent]
            eb.use_connect = (eb.parent.tail - head).length < 1e-4
        eb.align_roll(Vector((0, 0, 1)))
    with ctx([ob], ob):
        bpy.ops.object.mode_set(mode='OBJECT')
    return ob, rows


def seg_t(p, a, b):
    ab = b - a
    L2 = ab.length_squared
    t = (p - a).dot(ab) / L2 if L2 > 0 else 0.0
    q = a + ab * max(0.0, min(1.0, t))
    return t, (p - q).length, math.sqrt(L2)


def skin_weights(mesh, rows, s):
    """Weights by finger chain: each vertex follows its nearest bone, blended only with that bone's parent and children (smooth at the
    joints, no bleeding between neighbouring fingers). Finger bones cannot claim the palm behind their knuckle."""
    side = "R" if s > 0 else "L"
    info = {r[0]: r for r in rows}
    children = {r[0]: [c[0] for c in rows if c[1] == r[0]] for r in rows}
    groups = {r[0]: mesh.vertex_groups.get(r[0]) or mesh.vertex_groups.new(name=r[0]) for r in rows}
    preset = {v.index for v in mesh.data.vertices if len(v.groups) > 0}
    for v in mesh.data.vertices:
        if v.index in preset:
            continue
        p = v.co
        best, bd = None, 1e9
        cache = {}
        for name, parent, head, tail in rows:
            t, d, L = seg_t(p, head, tail)
            cache[name] = (t, d, L)
            free = name.startswith("forearm") or name.startswith("hand")
            if not free and t * L < -0.35:
                continue
            if d < bd:
                bd, best = d, name
        hood = [best] + ([info[best][1]] if info[best][1] else []) + children[best]
        ws = {}
        for n in hood:
            t, d, L = cache[n]
            if n != best and not (n.startswith("forearm") or n.startswith("hand")) and t * L < -0.35:
                continue
            ws[n] = 1.0 / (max(d, 0.02) ** 6)
        tot = sum(ws.values())
        for n, w in ws.items():
            w = w / tot
            if w > 0.01:
                groups[n].add([v.index], w, 'REPLACE')


def build_hand(s, mats):
    side = "R" if s > 0 else "L"
    body = build_hand_surface(s, f"HandMesh_{side}")
    body.data.materials.append(mats["Skin"])
    nails = build_nails(s, f"Nail_{side}")
    arm, rows = build_armature(s, f"Hand_{side}")
    for f, n in nails:
        n.data.materials.append(mats["Nail"])
        g = n.vertex_groups.new(name=f"{FINGER[f]}_3_{side}")
        g.add([v.index for v in n.data.vertices], 1.0, 'REPLACE')
    # apply nail transforms, then join into the hand body
    for _, n in nails:
        n.data.transform(n.matrix_basis)
        n.matrix_basis.identity()
    objs = [body] + [n for _, n in nails]
    select_only(objs, body)
    with ctx(objs, body):
        bpy.ops.object.join()
    skin_weights(body, rows, s)
    body.parent = arm
    mod = body.modifiers.new("Armature", 'ARMATURE'); mod.object = arm
    sleeve = build_sleeve(s, f"Sleeve_{side}")
    sleeve.data.materials.append(mats["Sleeve"])
    g = sleeve.vertex_groups.new(name=f"forearm_{side}")
    g.add([v.index for v in sleeve.data.vertices], 1.0, 'REPLACE')
    sleeve.parent = arm
    m2 = sleeve.modifiers.new("Armature", 'ARMATURE'); m2.object = arm
    return arm, body, sleeve, rows


# ============================== piano kit ==============================

def bevel_bm(bm, width, segments=3, angle=30):
    """Rounds every edge sharper than `angle` degrees (pure bmesh: no operators, no depsgraph)."""
    bm.normal_update()
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(angle)]
    bmesh.ops.bevel(bm, geom=edges, offset=width, segments=segments, affect='EDGES', profile=0.5, clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def finish(name, bm, mat, smooth=True):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    if smooth:
        me.shade_smooth()
        if hasattr(me, "set_sharp_from_angle"):
            me.set_sharp_from_angle(angle=math.radians(40))
    me.materials.append(mat)
    return link(bpy.data.objects.new(name, me))


def prism_bm(outline_xz, y_top, y_bottom):
    """A vertical prism from a top-view outline given in app (x, z) coordinates."""
    bm = bmesh.new()
    top = [bm.verts.new(app_to_b(x, y_top, z)) for x, z in outline_xz]
    f = bm.faces.new(top)
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]:
        v.co.z = y_bottom
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def white_outline(pc, left, right):
    half = 0.5 - WHITE_GAP / 2
    zb = BLACK_LEN + 0.05
    pts = []
    xl = (-0.5 + BLACK_OFFSET[pc - 1] + BLACK_W / 2 + WHITE_GAP / 2) if left else -half
    xr = (0.5 + BLACK_OFFSET[pc + 1] - BLACK_W / 2 - WHITE_GAP / 2) if right else half
    pts.append((xl, 0.0)); pts.append((xr, 0.0))
    if right:
        pts.append((xr, zb)); pts.append((half, zb))
    pts.append((half, WHITE_LEN)); pts.append((-half, WHITE_LEN))
    if left:
        pts.append((-half, zb)); pts.append((xl, zb))
    return pts


def build_keys(mats):
    out = []
    for pc in (0, 2, 4, 5, 7, 9, 11):
        nl, nr = (pc - 1) in BLACK_PCS, (pc + 1) in BLACK_PCS
        for l in ((0, 1) if nl else (0,)):
            for r in ((0, 1) if nr else (0,)):
                name = f"KeyW_{pc}_{l}{r}"
                bm = prism_bm(white_outline(pc, bool(l), bool(r)), 0.0, -0.7)
                bevel_bm(bm, 0.028, 3)
                out.append(finish(name, bm, mats["WhiteKey"]))
    # black key: tapered sides and a sloped front, like a real sharp
    bm = bmesh.new()
    pts = [(-0.29, -0.255, 0.0), (0.29, -0.255, 0.0), (0.29, -0.255, BLACK_LEN), (-0.29, -0.255, BLACK_LEN),
           (-0.225, 0.295, 0.0), (0.225, 0.295, 0.0), (0.225, 0.295, BLACK_LEN - 0.3), (-0.225, 0.295, BLACK_LEN - 0.3)]
    vs = [bm.verts.new(app_to_b(*p)) for p in pts]
    bmesh.ops.convex_hull(bm, input=vs)
    bevel_bm(bm, 0.035, 3, angle=20)
    out.append(finish("KeyB", bm, mats["BlackKey"]))
    return out


def box(name, x0, x1, y0, y1, z0, z1, mat, bevel=0.03, segments=3):
    pts = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    bm = prism_bm(pts, y1, y0)
    bevel_bm(bm, bevel, segments)
    return finish(name, bm, mat)


def build_case(mats):
    """Modular case: unit-width pieces (x -0.5..0.5) are stretched to the keyboard width by the app; the cheeks are fixed size."""
    c = mats["Case"]
    out = [
        box("Case_Keybed", -0.5, 0.5, -1.25, -0.7, -2.4, 6.35, c, 0.02, 2),
        box("Case_KeySlip", -0.5, 0.5, -1.25, -0.28, 5.72, 6.3, c, 0.06, 4),
        box("Case_Fallboard", -0.5, 0.5, -0.7, 1.35, -2.35, -0.12, c, 0.1, 5),
        box("Case_Felt", -0.5, 0.5, -0.25, 0.32, -0.16, -0.06, mats["Felt"], 0.01, 1),
        box("Case_CheekL", -1.15, 0.0, -1.25, 1.0, -2.4, 6.3, c, 0.14, 6),
        box("Case_CheekR", 0.0, 1.15, -1.25, 1.0, -2.4, 6.3, c, 0.14, 6),
    ]
    return out


def build_note_bars(mats):
    """Unit falling-note bars (1 x 1 x 1, centred) with rounded long edges; the app scales them per note, so only the four edges along
    the bar are rounded (rounded ends would stretch with long notes). Three roundness levels."""
    out = []
    for name, r in (("Note_Bar_Sharp", 0.06), ("Note_Bar", 0.2), ("Note_Bar_Round", 0.42)):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        long_edges = [e for e in bm.edges if abs((e.verts[0].co - e.verts[1].co).y) > 0.5]  # Blender y = app z (the bar's length)
        bmesh.ops.bevel(bm, geom=long_edges, offset=r, segments=6, affect='EDGES', profile=0.5)
        me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
        ob = link(bpy.data.objects.new(name, me))
        me.shade_smooth()
        # flat ends: sharp edges between the end caps and the rounded sides
        ob.data.materials.append(mats["Note"])
        out.append(ob)
    return out


# ============================== preview ==============================

def preview_keyboard(kit, low=21, high=108):
    """88 linked copies of the kit pieces, for the preview render only (not exported)."""
    coll = bpy.data.collections.new("Preview_Keyboard"); G.sc.collection.children.link(coll)
    by = {o.name: o for o in kit}
    def white_index(p):
        n = 0
        for q in range(21, p):
            if q % 12 not in BLACK_PCS:
                n += 1
        return n
    width = white_index(high + 1)
    x0 = -width / 2
    for p in range(low, high + 1):
        pc = p % 12
        if pc in BLACK_PCS:
            src, x = by["KeyB"], x0 + white_index(p) + BLACK_OFFSET[pc]
        else:
            l = int((pc - 1) in BLACK_PCS and p - 1 >= low)
            r = int((pc + 1) in BLACK_PCS and p + 1 <= high)
            src, x = by[f"KeyW_{pc}_{l}{r}"], x0 + white_index(p) + 0.5
        ob = bpy.data.objects.new(f"pv_{p}", src.data); ob.location = (x, 0, 0); coll.objects.link(ob)
    for name, sx, x in (("Case_Keybed", width + 0.1, 0), ("Case_KeySlip", width + 0.1, 0), ("Case_Fallboard", width + 0.1, 0), ("Case_Felt", width, 0)):
        ob = bpy.data.objects.new("pv_" + name, by[name].data); ob.scale = (sx, 1, 1); ob.location = (x, 0, 0); coll.objects.link(ob)
    for name, x in (("Case_CheekL", -width / 2 - 0.05), ("Case_CheekR", width / 2 + 0.05)):
        ob = bpy.data.objects.new("pv_" + name, by[name].data); ob.location = (x, 0, 0); coll.objects.link(ob)
    return coll


def pose_for_preview(arm, s, wrist_x):
    """A playing posture (curled fingers) for the preview render only; the exported files keep the rest pose."""
    arm.location = (wrist_x, -9.3, 2.05)
    for pb in arm.pose.bones:
        pb.rotation_mode = 'XYZ'
        n = pb.name
        if n.startswith("forearm"):
            pb.rotation_euler = (0, 0, 0)  # was caught by the last-bone branch below and bent the whole hand down (first preview)
        elif n.startswith("hand"):
            pb.rotation_euler = (math.radians(-6), 0, 0)
        elif n.startswith("thumb"):
            pb.rotation_euler = (math.radians(-14), 0, math.radians(8 * s))
        elif n[-3] == '1':
            pb.rotation_euler = (math.radians(-28), 0, 0)
        elif n[-3] == '2':
            pb.rotation_euler = (math.radians(-38), 0, 0)
        else:
            pb.rotation_euler = (math.radians(-24), 0, 0)


def setup_preview(sc):
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 1600, 900
    sc.render.film_transparent = False
    w = bpy.data.worlds.get("MusicaLab_World") or bpy.data.worlds.new("MusicaLab_World")
    w.use_nodes = True
    bg = w.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.012, 0.012, 0.016, 1); bg.inputs[1].default_value = 1.0
    sc.world = w
    cam = bpy.data.objects.new("PreviewCamera", bpy.data.cameras.new("PreviewCamera")); link(cam)
    cam.data.lens = 40
    # aimed at the middle of the keyboard between the hands (the first preview looked over the hands and left them out of frame)
    cam.location = (0, -30.0, 19.0)
    cam.rotation_euler = (Vector((0, -5.0, 0.0)) - Vector(cam.location)).to_track_quat('-Z', 'Y').to_euler()
    sc.eevee.taa_render_samples = 32
    sc.camera = cam
    for name, loc, energy, size, color in (("Key", (-10, -12, 20), 9000, 14, (1.0, 0.93, 0.84)), ("Rim", (12, 14, 10), 5000, 10, (0.85, 0.55, 1.0)),
                                           ("Fill", (14, -16, 8), 2500, 12, (0.7, 0.8, 1.0))):
        L = bpy.data.lights.new("Preview" + name, 'AREA'); L.energy = energy; L.size = size; L.color = color
        ob = bpy.data.objects.new("Preview" + name, L); ob.location = loc; link(ob)
        d = Vector((0, 0, 0)) - Vector(loc)
        ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


# ============================== export ==============================

def export_glb(path, objs):
    select_only(objs, objs[0])
    with ctx(objs, objs[0]):
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
                                  export_skins=True, export_animations=False, export_morph=False, export_materials='EXPORT',
                                  export_cameras=False, export_lights=False)
    return os.path.getsize(path)


def rig_json(rows_by_side):
    def app(v):
        return [round(v.x, 5), round(v.z, 5), round(-v.y, 5)]
    return {side: [{"name": n, "parent": p, "head": app(h), "tail": app(t)} for n, p, h, t in rows] for side, rows in rows_by_side.items()}


# Build in the current session, save the .blend, reopen it (a freshly loaded file has a clean dependency graph: exporting straight after
# the many convert/join steps crashed Blender 5.3 three times in BKE_base_eval_flags), then export, render the preview and save again.
STAGES = ("start", "hand_R", "hand_L", "kit", "save", "reload", "export", "preview", "final")


class Attach:
    """Works in the scene made by stage 'start' (no deletion, no switching)."""
    def __init__(self):
        wins = bpy.context.window_manager.windows if bpy.context.window_manager else []
        self.win = bpy.context.window or (wins[0] if len(wins) else None)
        self.sc = bpy.data.scenes[MUSICA_SCENE]


def _blend(paths):
    return os.path.join(paths["src"], "MusicaLab_Piano_Master.blend")


def _paths(repo):
    p = {"models": os.path.join(repo, "apps", "web", "public", "models", "piano"), "src": os.path.join(repo, "assets", "blender", "source"),
         "prev": os.path.join(repo, "assets", "blender", "previews")}
    for d in p.values():
        os.makedirs(d, exist_ok=True)
    return p


def _mats():
    return {n: bpy.data.materials[n] for n in ("Skin", "Nail", "Sleeve", "WhiteKey", "BlackKey", "Case", "Felt", "Note")}


def _kit_objects():
    sc = G.sc
    return [o for o in sc.objects if o.type == 'MESH' and (o.name.startswith("Key") or o.name.startswith("Case_") or o.name.startswith("Note_Bar")) and o.parent is None]


def stage(repo, name):
    """One step of the build. Run the steps in STAGES order, each in its own call, so Blender's main loop settles between them
    (running everything in one Python call crashed Blender 5.3's dependency graph twice)."""
    global G
    paths = _paths(repo)
    report = {"stage": name}
    if name == "start":
        g = SceneGuard().__enter__()  # new scene; the window stays on it until stage 'save'
        G = g
        g.sc["mlab_prev_scene"] = g.prev.name if g.prev else ""
        material("Skin", (0.80, 0.56, 0.45), 0.5, sss=0.25)
        material("Nail", (0.93, 0.80, 0.76), 0.25, coat=0.5)
        material("Sleeve", (0.045, 0.045, 0.055), 0.82)
        material("WhiteKey", (0.93, 0.90, 0.83), 0.3, coat=0.35)
        material("BlackKey", (0.015, 0.015, 0.018), 0.22, coat=0.6)
        material("Case", (0.01, 0.01, 0.012), 0.12, coat=1.0)
        material("Felt", (0.32, 0.02, 0.04), 1.0)
        material("Note", (1.0, 1.0, 1.0), 0.28, coat=0.6, emission=(1, 1, 1))
        report["scene"] = g.sc.name
        return report
    G = Attach()
    if name in ("hand_R", "hand_L"):
        s = 1 if name == "hand_R" else -1
        arm, body, sleeve, rows = build_hand(s, _mats())
        report.update(verts=len(body.data.vertices), tris=sum(len(p.vertices) - 2 for p in body.data.polygons), groups=len(body.vertex_groups),
                      dims=[round(x, 3) for x in body.dimensions], materials=[m.name for m in body.data.materials])
    elif name == "kit":
        mats = _mats()
        kit = build_keys(mats) + build_case(mats) + build_note_bars(mats)
        report["kit"] = [o.name for o in kit]
    elif name == "export":
        hand_objs = []
        for side in ("R", "L"):
            arm = G.sc.objects[f"Hand_{side}"]
            hand_objs += [arm, G.sc.objects[f"HandMesh_{side}"], G.sc.objects[f"Sleeve_{side}"]]
        report["piano_hands.glb"] = export_glb(os.path.join(paths["models"], "piano_hands.glb"), hand_objs)
        report["piano_kit.glb"] = export_glb(os.path.join(paths["models"], "piano_kit.glb"), _kit_objects())
        with open(os.path.join(paths["models"], "hands_rig.json"), "w", encoding="utf-8") as fh:
            json.dump({"units": "white key = 1", "axes": "x right, y up, z toward player", "bones": rig_json({"R": bone_table(1), "L": bone_table(-1)})}, fh, indent=1)
    elif name == "preview":
        kit = _kit_objects()
        for o in kit:
            o.hide_render = True
        if "Preview_Keyboard" not in bpy.data.collections:
            preview_keyboard(kit)
        pose_for_preview(G.sc.objects["Hand_R"], 1, 6.5)
        pose_for_preview(G.sc.objects["Hand_L"], -1, -7.5)
        if "PreviewCamera" not in G.sc.objects:
            setup_preview(G.sc)
        png = os.path.join(paths["prev"], "piano_preview.png")
        G.sc.render.filepath = png
        with ctx([], None):
            bpy.ops.render.render(write_still=True, scene=G.sc.name)
        report["preview"] = png
    elif name == "save":
        blend = _blend(paths)
        bpy.data.libraries.write(blend, {G.sc}, fake_user=True, path_remap='RELATIVE_ALL', compress=True)
        report["blend"] = os.path.getsize(blend)
    elif name == "reload":
        bpy.ops.wm.open_mainfile(filepath=_blend(paths), load_ui=False)
        sc = bpy.data.scenes[MUSICA_SCENE]
        win = bpy.context.window_manager.windows[0] if bpy.context.window_manager.windows else None
        if win:
            win.scene = sc
        report["scenes"] = [x.name for x in bpy.data.scenes]
        report["objects"] = len(sc.objects)
    elif name == "final":
        bpy.ops.wm.save_as_mainfile(filepath=_blend(paths), compress=True)
        report["blend"] = os.path.getsize(_blend(paths))
    else:
        raise ValueError(name)
    return report


def build(repo):
    """All stages in one go (for `blender --background`, where there is no window and no main loop to settle)."""
    return [stage(repo, n) for n in STAGES]


if __name__ == "__main__" and "--" in sys.argv:
    print(json.dumps(build(sys.argv[sys.argv.index("--") + 1])))
