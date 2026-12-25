"""Generate the torch room pedestal: the raised disk every docent lands and stands on.

Writes runtime/pedestal.glb into models/ingredients/torch-room-pedestal/. Pure NumPy +
Pillow, deterministic, meters, Y up, standing on the ground, centred. One pedestal for
every torch room and world: 0.50 m across at the base, 0.10 m tall, sides sloping in to a
white metal landing platform; the sides are wood with a band of brass round the base.

Parts (node and mesh names), which users of the model may rely on:

  wood         the staves of the sloping sides
  collar       the dark metal edge between the wood and the platform
  platform     the white metal deck; its top is at 0.10 m
  light        a ring let into the deck, dark until something lights it
  designation  the brass band. Its texture runs round four times (u 0..4, first repeat
               centred on +Z, the front), so a room code drawn once on a copy of the
               texture is etched on all four sides. BAND_ASPECT is width : height.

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
FOOT, BAND, WOOD, RIM = 0.007, 0.055, 0.090, 0.0985  # heights where one part ends and the next begins
LIGHT = (0.186, 0.195)  # inner and outer radius of the light ring
SEGMENTS, REPEATS = 128, 4
BAND_ASPECT = 8  # texture 1024 x 128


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
    """Brushed brass with a fine line near either edge; room between them for a room code."""
    rng = np.random.default_rng(7)
    h, w = 128, 1024
    brush = np.cumsum(rng.normal(size=(h, 1)), 0) * 0.004 + rng.normal(size=(h, 1)) * 0.02
    streak = rng.normal(size=(h, w // 64)).repeat(64, 1) * 0.012
    tone = 1 + brush + streak + 0.05 * noise(rng, h, w, 1, 3, 3)
    colour = np.array([0.83, 0.62, 0.27])[None, None] * tone[..., None]
    height = np.ones((h, w))
    for y in (9, 118):
        colour[y - 1:y + 2] *= np.array([0.72, 0.42, 0.72])[:, None, None]
        height[y] = 0.4
    y = np.arange(h)
    rim = np.clip(np.minimum(y, h - 1 - y) / 4, 0.55, 1)[:, None, None]
    return colour * rim, normal_map(height, 1.6)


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
    colour = np.array([0.86, 0.87, 0.88])[None, None] * (1 + 0.018 * ring + 0.012 * noise(rng, s, s, 2, 2, 2))[..., None]
    height = np.ones((s, s)) + 0.03 * ring
    px = 2 * BASE_R / s

    def cut(distance, width, depth=1.0, shade=0.55):
        nonlocal colour, height
        m = np.clip(1.5 - np.abs(distance) / (width / 2), 0, 1)
        colour = colour * (1 - m[..., None] * (1 - shade))
        height = height - depth * m

    cut(r - 0.072, 2.4 * px)
    cut(r - 0.176, 2.4 * px)
    between = np.where((r > 0.072) & (r < 0.176), 0, 1.0)
    for k in range(8):
        off = np.abs((a - (k + 0.5) * np.pi / 4 + np.pi) % (2 * np.pi) - np.pi)
        cut(np.where(off < 0.5, r * np.sin(off), 1) + between, 2.2 * px)
    for k in range(16):  # rivets
        b = (k + 0.5) * np.pi / 8
        d = np.hypot(x - 0.2045 * np.sin(b), z - 0.2045 * np.cos(b))
        m = np.clip(1.5 - d / 0.0022, 0, 1)
        colour *= 1 - 0.28 * m[..., None]
        height += 1.2 * np.clip(1 - (d / 0.003) ** 2, 0, 1)
    for k in range(4):  # landing marks: a bar at each quarter, pointing at the middle
        b = k * np.pi / 2
        along, side = x * np.sin(b) + z * np.cos(b), x * np.cos(b) - z * np.sin(b)
        m = (along > 0.092) & (along < 0.158) & (np.abs(side) < 0.0045)
        tip = (along > 0.076) & (along <= 0.092) & (np.abs(side) < (along - 0.076) * 0.75)
        colour[m | tip] *= 0.42
    m = np.abs(r - 0.036) < 0.0028
    colour[m] *= 0.42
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
    step = lambda y0, y1, out=0.0, n=2: [(slope(y) + out, y, 1 - t) for t, y in ((k / (n - 1), y0 + (y1 - y0) * k / (n - 1)) for k in range(n))]
    # the wood shows below the band as a narrow foot and above it as the staves
    wood = Mesh().lathe(step(0, FOOT), REPEATS).lathe(step(BAND, WOOD), REPEATS)
    band = Mesh().lathe(step(FOOT, BAND, 0.0016), REPEATS)
    trim = Mesh()
    for y0, y1, lift in ((FOOT, FOOT, 0), (BAND, BAND, 0)):  # the band stands a little proud: close its edges
        r = slope(y0)
        trim.lathe([(r, y0, 0), (r + 0.0016, y0, 0)] if y0 == FOOT else [(r + 0.0016, y0, 0), (r, y0, 0)])
    trim.lathe([(slope(WOOD), WOOD, 0), (slope(WOOD) + 0.0012, WOOD + 0.001, 0), (slope(RIM) + 0.0012, RIM - 0.0012, 0), (TOP_R - 0.001, HEIGHT, 0), (TOP_R - 0.006, HEIGHT, 0)])
    deck = Mesh().lathe([(TOP_R - 0.006, HEIGHT, 0), (LIGHT[1], HEIGHT, 0)], flat=True).lathe([(LIGHT[0], HEIGHT, 0), (0.09, HEIGHT, 0), (0.0, HEIGHT, 0)], flat=True)
    light = Mesh().lathe([(LIGHT[1], HEIGHT, 0), (LIGHT[0], HEIGHT, 1)])
    names, images = ["wood", "wood_normal", "brass", "brass_normal", "platform", "platform_normal"], []
    for name, image in zip(names, (*wood_textures(), *brass_textures(), *platform_textures())):
        images.append((name, jpeg(image)))
    textured = lambda name, k, metal, rough, strength: {"name": name, "pbrMetallicRoughness": {"baseColorTexture": {"index": k}, "metallicFactor": metal, "roughnessFactor": rough},
                                                        "normalTexture": {"index": k + 1, "scale": strength}}
    materials = [
        textured("wood", 0, 0.0, 0.5, 0.7),
        textured("brass", 2, 0.7, 0.34, 0.6),
        textured("white metal", 4, 0.35, 0.33, 0.6),
        {"name": "dark metal", "pbrMetallicRoughness": {"baseColorFactor": [0.12, 0.115, 0.11, 1], "metallicFactor": 0.6, "roughnessFactor": 0.4}},
        {"name": "light", "pbrMetallicRoughness": {"baseColorFactor": [0.62, 0.66, 0.68, 1], "metallicFactor": 0.0, "roughnessFactor": 0.25}, "emissiveFactor": [0, 0, 0]},
    ]
    write_glb({"wood": (wood, 0), "designation": (band, 1), "platform": (deck, 2), "collar": (trim, 3), "light": (light, 4)}, materials, images, OUT,
              {"diameter_m": 2 * BASE_R, "platform_diameter_m": 2 * TOP_R, "height_m": HEIGHT, "designation": {"repeats": REPEATS, "aspect": BAND_ASPECT}})
    print("wrote", OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
