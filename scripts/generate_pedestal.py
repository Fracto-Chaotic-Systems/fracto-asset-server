"""Generate the torch room pedestal: the raised disk every docent lands and stands on.

Writes runtime/pedestal.glb into models/ingredients/torch-room-pedestal/. Pure NumPy +
Pillow, deterministic, meters, Y up, standing on the ground, centred. One pedestal for
every torch room and world: 0.50 m across at the base, 0.10 m tall, sides sloping in to a
white metal landing platform; the sides are wood, with a brass nameplate in front.

Parts (node and mesh names), which users of the model may rely on:

  wood         the staves of the sloping sides
  platform     the white metal deck; its top is at 0.10 m
  metal        bare steel: the edge round the deck, and the rings, landing marks and rivets
               let into it (standing 0.6 mm proud)
  light        a ring let into the deck, dark until something lights it
  designation  the brass nameplate, blank: in front (+Z), half way up the side, PLATE_WIDTH
               wide. Its ends may be drawn in or out to fit a name; its texture is the
               whole plate, once, so that a room code can be etched into a copy.

    python servers/fracto-asset-server/scripts/generate_pedestal.py
"""
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "models" / "ingredients" / "torch-room-pedestal" / "runtime" / "pedestal.glb"
BASE_R, TOP_R, HEIGHT = 0.25, 0.215, 0.10
WOOD, RIM = 0.090, 0.0985  # heights where the wood ends and the edge of the deck begins
# radii on the deck, from the outside in: steel edge, light, rivets, steel ring, marks, steel ring
EDGE, LIGHT, RIVETS, RING, MARKS, EYE = 0.197, (0.181, 0.190), 0.170, (0.146, 0.157), (0.066, 0.136), (0.038, 0.051)
PROUD = 0.0006
PLATE_WIDTH, PLATE_HEIGHT, PLATE_THICK, PLATE_CORNER = 0.20, 0.048, 0.0024, 0.007  # along the side, metres
SEGMENTS, REPEATS = 128, 4


# How much light the white parts give by themselves, always, so that a pedestal is seen in the dark (user, 2026-12-30).
GLOW, RING_GLOW = 0.8, 1.0


def slope(y):
    return BASE_R + (TOP_R - BASE_R) * y / HEIGHT


class Mesh:
    def __init__(self):
        self.p, self.n, self.uv, self.i, self.count = [], [], [], [], 0

    def lathe(self, profile, turns=1, flat=False):
        """A surface of revolution. profile: (radius, y, v) from the outside bottom upward."""
        start = -np.pi / turns  # so that the middle of the first repeat is in front
        a = np.linspace(start, start + 2 * np.pi, SEGMENTS + 1)
        prof = np.array(profile, float)
        d = np.gradient(prof[:, :2], axis=0)
        nor = np.stack([d[:, 1], -d[:, 0]], 1)
        nor /= np.linalg.norm(nor, axis=1, keepdims=True)
        for (r, y, v), (nr, ny) in zip(prof, nor):
            s, c = np.sin(a), np.cos(a)
            self.p.append(np.stack([r * s, np.full_like(a, y), r * c], 1))
            self.n.append(np.stack([nr * s, np.full_like(a, ny), nr * c], 1))
            if flat:
                self.uv.append(np.stack([0.5 + r * s / (2 * BASE_R), 0.5 + r * c / (2 * BASE_R)], 1))
            else:
                self.uv.append(np.stack([np.linspace(0, turns, SEGMENTS + 1), np.full_like(a, v)], 1))
        w = SEGMENTS + 1
        k = np.arange(SEGMENTS)
        for row in range(len(prof) - 1):
            b = self.count + row * w
            self.i.append(np.stack([b + k, b + k + 1, b + w + k + 1, b + k, b + w + k + 1, b + w + k], 1).reshape(-1))
        self.count += len(prof) * w
        return self


def flat_piece(mesh, outline, height):
    """A thin flat piece on the deck: a convex outline [(x, z)]."""
    o = np.array(outline, float)
    if np.sum(o[:, 0] * np.roll(o[:, 1], -1) - np.roll(o[:, 0], -1) * o[:, 1]) > 0:
        o = o[::-1]  # so that it faces up
    n, top = len(o), HEIGHT + height
    P = np.column_stack([o[:, 0], np.full(n, top), o[:, 1]])
    mesh.p.append(P), mesh.n.append(np.tile([0.0, 1.0, 0.0], (n, 1))), mesh.uv.append(o * 0)
    mesh.i.append(np.array([[0, k, k + 1] for k in range(1, n - 1)]).reshape(-1) + mesh.count)
    mesh.count += n
    for a, b in zip(range(n), [*range(1, n), 0]):
        d = o[b] - o[a]
        side = np.array([-d[1], 0, d[0]]) / np.hypot(*d)
        q = np.array([[*P[a][[0]], HEIGHT, P[a][2]], [*P[b][[0]], HEIGHT, P[b][2]], P[b], P[a]])
        if np.dot(side, P[a] - P.mean(0)) < 0:
            side = -side
        mesh.p.append(q), mesh.n.append(np.tile(side, (4, 1))), mesh.uv.append(np.zeros((4, 2)))
        mesh.i.append(np.array([0, 1, 2, 0, 2, 3]) + mesh.count)
        mesh.count += 4


def dome(mesh, x, z, radius, height, around=12):
    a = np.linspace(0, 2 * np.pi, around, endpoint=False)
    for k, (r, y, up) in enumerate(((1, 0, 0.25), (0.72, 0.75, 0.7), (0.0, 1, 1))):
        mesh.p.append(np.column_stack([x + radius * r * np.sin(a), np.full(around, HEIGHT + height * y), z + radius * r * np.cos(a)]))
        out = np.sqrt(1 - up * up)
        mesh.n.append(np.column_stack([out * np.sin(a), np.full(around, up), out * np.cos(a)]))
        mesh.uv.append(np.zeros((around, 2)))
        if k:
            b, c, i = mesh.count + (k - 1) * around, mesh.count + k * around, np.arange(around)
            j = (i + 1) % around
            mesh.i.append(np.stack([b + i, b + j, c + j, b + i, c + j, c + i], 1).reshape(-1))
    mesh.count += 3 * around


def nameplate():
    """A plate with rounded corners, bent round the side. u, v run over the whole plate."""
    mesh, w, h, c = Mesh(), PLATE_WIDTH / 2, PLATE_HEIGHT / 2, PLATE_CORNER
    lean = np.arctan2(BASE_R - TOP_R, HEIGHT)
    middle = WOOD / 2
    xs = np.unique(np.concatenate([np.linspace(-w, -w + c, 9), np.linspace(-w + c, w - c, 41), np.linspace(w - c, w, 9)]))
    reach = lambda x: h - c + np.sqrt(np.maximum(0, c * c - np.maximum(0, np.abs(x) - (w - c)) ** 2))

    def put(x, s, lift):
        """x along the side, s up the slope from the middle of the plate, lift off the wood."""
        y = middle + s * np.cos(lean)
        r = slope(y) + lift * np.cos(lean)
        a = x / slope(middle)
        return np.stack([r * np.sin(a), y + lift * np.sin(lean), r * np.cos(a)], -1), np.stack([np.cos(lean) * np.sin(a), np.full_like(a, np.sin(lean)), np.cos(lean) * np.cos(a)], -1)

    bevel, rows = 0.0009, []
    for inset, lift in ((0, 0), (0, PLATE_THICK - bevel), (bevel, PLATE_THICK)):
        k = 1 - inset / w
        rows.append((xs * k, np.maximum(0, reach(xs) - inset), lift))
    # the face, then the bevel and the edge above and below it
    n = len(xs)
    x, s, lift = rows[2]
    for q in np.linspace(-1, 1, 9):
        p, nor = put(x, s * q, np.full(n, lift))
        mesh.p.append(p), mesh.n.append(nor), mesh.uv.append(np.column_stack([0.5 + x / (2 * w), 0.5 - s * q / (2 * h)]))
    i = np.arange(n - 1)
    for q in range(8):
        b = mesh.count + q * n
        mesh.i.append(np.stack([b + i, b + i + 1, b + n + i + 1, b + i, b + n + i + 1, b + n + i], 1).reshape(-1))
    mesh.count += 9 * n
    for up in (1, -1):
        for (x0, s0, l0), (x1, s1, l1) in zip(rows, rows[1:]):
            a, na = put(x0, up * s0, np.full(n, l0))
            b, _ = put(x1, up * s1, np.full(n, l1))
            t = np.gradient(a, axis=0)
            nor = np.cross(t, b - a) * up
            nor /= np.linalg.norm(nor, axis=1, keepdims=True) + 1e-12
            uv = lambda x, s: np.column_stack([0.5 + x / (2 * w), 0.5 - up * s / (2 * h)])
            mesh.p += [a, b]
            mesh.n += [nor, nor]
            mesh.uv += [uv(x0, s0), uv(x1, s1)]
            k = mesh.count
            tri = np.stack([k + i, k + i + 1, k + n + i + 1, k + i, k + n + i + 1, k + n + i], 1)
            mesh.i.append((tri if up > 0 else tri[:, ::-1]).reshape(-1))
            mesh.count += 2 * n
    return mesh


def noise(rng, h, w, fy, fx, octaves=4):
    """Smooth noise that repeats from side to side."""
    out = np.zeros((h, w))
    yy, xx = np.meshgrid(np.arange(h) / h, np.arange(w) / w, indexing="ij")
    for o in range(octaves):
        for _ in range(6):
            kx, ky = rng.integers(1, max(2, fx * 2**o + 1)), rng.uniform(0.3, max(0.5, fy * 2**o))
            out += np.sin(2 * np.pi * (kx * xx + ky * yy * rng.choice([-1, 1]) + rng.uniform())) / (6 * 1.7**o)
    return out


def normal_map(height, strength):
    dy, dx = np.gradient(height)
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / 2
    n = np.stack([-dx * strength, dy * strength, np.ones_like(height)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def wood_textures():
    """Four staves of dark, oiled wood with the grain running up the slope."""
    rng = np.random.default_rng(41)
    h, w, staves = 256, 1024, 4
    sw = w // staves
    colour, height = np.zeros((h, w, 3)), np.zeros((h, w))
    yy, xx = np.meshgrid(np.arange(h) / h, np.arange(sw) / sw, indexing="ij")
    for s in range(staves):
        bend = 0.05 * np.sin(2 * np.pi * (yy * rng.uniform(0.3, 0.8) + rng.uniform())) + 0.02 * np.sin(2 * np.pi * (yy * 2.3 + rng.uniform()))
        heart = rng.uniform(0.25, 0.75)
        ring = np.abs(xx + bend - heart) ** 1.25 * rng.uniform(26, 36)
        grain = 0.5 + 0.5 * np.sin(2 * np.pi * ring + 0.8 * np.sin(2 * np.pi * yy))
        fibre = rng.normal(size=(1, sw)).repeat(h, 0)
        fibre = (fibre + np.roll(fibre, 1, 1)) / 2 + 0.4 * rng.normal(size=(h // 16, sw)).repeat(16, 0)
        pores = (rng.random((h // 8, sw)) > 0.965).repeat(8, 0) * 1.0
        tone = rng.uniform(0.88, 1.12)
        light, dark = np.array([0.40, 0.235, 0.13]), np.array([0.20, 0.105, 0.055])
        m = np.clip(0.25 + 0.55 * grain**1.6 + 0.07 * fibre, 0, 1)[..., None]
        c = (dark + (light - dark) * m) * tone * (1 - 0.35 * pores[..., None])
        joint = np.minimum(np.arange(sw), sw - 1 - np.arange(sw)) / 5.0
        edge = np.clip(joint, 0, 1)[None, :]
        colour[:, s * sw:(s + 1) * sw] = c * (0.25 + 0.75 * edge[..., None])
        height[:, s * sw:(s + 1) * sw] = 0.8 * edge + 0.10 * grain - 0.12 * pores
    return colour, normal_map(height, 2.2)


def brass_textures():
    """The whole nameplate: brushed brass with a fine line inside its edge."""
    rng = np.random.default_rng(7)
    h, w = 128, 512
    brush = np.cumsum(rng.normal(size=(h, 1)), 0) * 0.003 + rng.normal(size=(h, 1)) * 0.02
    streak = rng.normal(size=(h, w // 64)).repeat(64, 1) * 0.012
    colour = np.array([0.80, 0.59, 0.25])[None, None] * (1 + brush + streak + 0.04 * noise(rng, h, w, 1, 2, 3))[..., None]
    return colour, normal_map(1 + 0.2 * brush + 0 * streak, 1.0)


def platform_textures():
    """White metal deck: brushed in circles, with plate joints, rivets and four landing marks."""
    rng = np.random.default_rng(19)
    s = 1024
    q = (np.arange(s) + 0.5) / s * 2 * BASE_R - BASE_R
    x, z = np.meshgrid(q, q)
    r, a = np.hypot(x, z), np.arctan2(x, z)
    lines = rng.normal(size=4096)
    lines = (lines + np.roll(lines, 1) + np.roll(lines, 2)) / 3
    ring = lines[np.clip((r / BASE_R * 2600).astype(int), 0, 4095)]
    colour = np.array([0.88, 0.885, 0.89])[None, None] * (1 + 0.012 * ring + 0.01 * noise(rng, s, s, 2, 2, 2))[..., None]
    height = np.ones((s, s)) + 0.03 * ring
    px = 2 * BASE_R / s

    def cut(distance, width, shade):
        """A joint between plates, or the dark gap round an inlay."""
        nonlocal colour, height
        m = np.clip(1.5 - np.abs(distance) / (width / 2), 0, 1)
        colour = colour * (1 - m[..., None] * (1 - shade))
        height = height - m

    for edge in (*RING, *EYE, *LIGHT, EDGE):  # the inlays sit in fine dark gaps
        cut(r - edge, 3.2 * px, 0.3)
    between = np.where((r > EYE[1]) & (r < RING[0]), 0, 1.0)
    for k in range(4):
        off = np.abs((a - (k + 0.5) * np.pi / 2 + np.pi) % (2 * np.pi) - np.pi)
        cut(np.where(off < 0.5, r * np.sin(off), 1) + between, 2.4 * px, 0.45)
    return colour, normal_map(height, 1.5)


def jpeg(image, quality=90):
    out = io.BytesIO()
    Image.fromarray((np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)).save(out, "JPEG", quality=quality, subsampling=0)
    return out.getvalue()


def write_glb(parts, materials, images, path, extras):
    blob, views, accessors = bytearray(), [], []

    def view(data, target=None):
        blob.extend(b"\0" * (-len(blob) % 4))
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), **({"target": target} if target else {})})
        blob.extend(data)
        return len(views) - 1

    def accessor(a, kind, component, target, bounds=False):
        accessors.append({"bufferView": view(a.tobytes(), target), "componentType": component, "count": len(a), "type": kind,
                          **({"min": a.min(0).tolist(), "max": a.max(0).tolist()} if bounds else {})})
        return len(accessors) - 1

    meshes, nodes = [], []
    for name, (mesh, material) in parts.items():
        p, n, uv = (np.concatenate(v).astype("<f4") for v in (mesh.p, mesh.n, mesh.uv))
        i = np.concatenate(mesh.i).astype("<u2")
        meshes.append({"name": name, "primitives": [{"attributes": {"POSITION": accessor(p, "VEC3", 5126, 34962, True), "NORMAL": accessor(n, "VEC3", 5126, 34962),
                                                                   "TEXCOORD_0": accessor(uv, "VEC2", 5126, 34962)},
                                                    "indices": accessor(i, "SCALAR", 5123, 34963), "material": material}]})
        nodes.append({"name": name, "mesh": len(meshes) - 1})
    image_views = [{"bufferView": view(b), "mimeType": "image/jpeg", "name": n} for n, b in images]
    blob.extend(b"\0" * (-len(blob) % 4))
    doc = {"asset": {"version": "2.0", "generator": "generate_pedestal.py", "extras": extras}, "scene": 0, "scenes": [{"nodes": [len(nodes)]}],
           "nodes": nodes + [{"name": "pedestal", "children": list(range(len(nodes)))}], "meshes": meshes, "materials": materials,
           "textures": [{"source": k, "sampler": 0} for k in range(len(images))], "images": image_views,
           "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
           "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text
                     + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))


def main():
    wood = Mesh().lathe([(slope(y), y, 1 - y / WOOD) for y in np.linspace(0, WOOD, 3)], REPEATS)
    up = HEIGHT + PROUD
    deck = Mesh()
    for outer, inner in ((EDGE, LIGHT[1]), (LIGHT[0], RING[1]), (RING[0], EYE[1]), (EYE[0], 0.0)):
        deck.lathe([(outer, HEIGHT, 0), (inner, HEIGHT, 0)], flat=True)
    light = Mesh().lathe([(LIGHT[1], HEIGHT, 0), (LIGHT[0], HEIGHT, 1)])
    metal = Mesh()
    lip = 0.0014  # the steel edge: up from the wood, rounded over, and in to the deck
    for part in ([(slope(WOOD), WOOD, 0), (slope(WOOD) + lip, WOOD, 0)], [(slope(WOOD) + lip, WOOD, 0), (slope(RIM) + lip, RIM - 0.0014, 0)],
                 [(slope(RIM) + lip, RIM - 0.0014, 0), (slope(RIM) + lip - 0.0008, up - 0.0006, 0), (slope(RIM) - 0.0014, up, 0)],
                 [(slope(RIM) - 0.0014, up, 0), (EDGE, up, 0)], [(EDGE, up, 0), (EDGE, HEIGHT, 0)]):
        metal.lathe(part)
    for inner, outer in (RING, EYE):
        for part in ([(outer, HEIGHT, 0), (outer, up, 0)], [(outer, up, 0), (inner, up, 0)], [(inner, up, 0), (inner, HEIGHT, 0)]):
            metal.lathe(part)
    for k in range(4):  # landing marks: a bar at each quarter with an arrowhead toward the middle
        b = k * np.pi / 2
        turn = lambda along, side: (along * np.sin(b) + side * np.cos(b), along * np.cos(b) - side * np.sin(b))
        inner, outer = MARKS
        neck = inner + 0.022
        flat_piece(metal, [turn(*p) for p in ((neck, -0.0065), (neck, 0.0065), (outer, 0.0065), (outer, -0.0065))], PROUD)
        flat_piece(metal, [turn(*p) for p in ((inner, 0), (neck, 0.0165), (neck, -0.0165))], PROUD)
    for k in range(16):
        b = (k + 0.5) * np.pi / 8
        dome(metal, RIVETS * np.sin(b), RIVETS * np.cos(b), 0.0042, 0.0016)
    names, images = ["wood", "wood_normal", "brass", "brass_normal", "platform", "platform_normal"], []
    for name, image in zip(names, (*wood_textures(), *brass_textures(), *platform_textures())):
        images.append((name, jpeg(image)))
    textured = lambda name, k, metal, rough, strength: {"name": name, "pbrMetallicRoughness": {"baseColorTexture": {"index": k}, "metallicFactor": metal, "roughnessFactor": rough},
                                                        "normalTexture": {"index": k + 1, "scale": strength}}
    materials = [
        textured("wood", 0, 0.0, 0.5, 0.7),
        textured("brass", 2, 0.7, 0.34, 0.4),
        {**textured("white metal", 4, 0.12, 0.42, 0.6), "emissiveTexture": {"index": 4}, "emissiveFactor": [GLOW] * 3},
        {"name": "steel", "pbrMetallicRoughness": {"baseColorFactor": [0.115, 0.125, 0.14, 1], "metallicFactor": 0.95, "roughnessFactor": 0.27}},
        {"name": "light", "pbrMetallicRoughness": {"baseColorFactor": [0.62, 0.66, 0.68, 1], "metallicFactor": 0.0, "roughnessFactor": 0.25}, "emissiveFactor": [RING_GLOW] * 3},
    ]
    write_glb({"wood": (wood, 0), "designation": (nameplate(), 1), "platform": (deck, 2), "metal": (metal, 3), "light": (light, 4)}, materials, images, OUT,
              {"diameter_m": 2 * BASE_R, "platform_diameter_m": 2 * TOP_R, "height_m": HEIGHT, "nameplate_m": [PLATE_WIDTH, PLATE_HEIGHT]})
    print("wrote", OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
