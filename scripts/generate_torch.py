"""The torch of the torch rooms, on the wall and in a docent's hand: one design, made here from nothing.

    python scripts/generate_torch.py        (needs numpy and Pillow)

Writes models/ingredients/fire-torch/runtime/fire_torch.glb (with its bracket, leaning out from the wall) and
models/ingredients/hand-torch/runtime/hand_torch.glb (without it, upright, in the size of the kit's hand).

The design is the Mandelbrot set standing on its needle. The head is the main cardioid turned around its axis: below a bowl of iron,
above it eight open ribs, for the eight torches, which bend in toward the cusp, and the fire burns inside. Under it hangs the bulb of
period 2, and the needle is the handle, with a small set of its own at the end, as the needle has. Between the ribs, below the brim,
sit the bulbs of period 3 at their true height and size.
The plate on the wall is the cardioid once more.

Hand torch: meters, Y up, the origin in the middle of the grip, as thick there as the kit's hand closes around
(`hands.handles.grip.radius`). Everything else of it is `HELD` times the design, the size of the torches in the torch rooms, so the
handle is drawn in where the hand lies. Wall torch: meters, Y up, front +Z, the wall is the plane z = 0 and y = 0 the height it is placed at.
The flames are told in the two `asset.json` (`effects`) and copied into the files: run this after changing them.

Design and making: Claude Opus 5.6 (claude-opus-5-6), for Mike Hall. No outside model, picture or texture is used.
"""
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

MODELS = Path(__file__).resolve().parents[1] / "models" / "ingredients"
RADIUS = 0.016  # of the handle in the grip
BOWL, CUSP = 0.0955, 0.212  # meters to one unit of the complex plane; height of the cusp above the grip
SMALL, SMALL_CUSP = 0.030, -0.098  # the same of the set at the end of the needle
RIBS = 8
BRIM, TIPS, COALS = 1.95, 0.95, -0.22  # along the cardioid: the edge of the bowl, the ends of the ribs; the height of the coals in it
WALL, LEAN, FOOT, GRIP = 2.77, np.radians(24), 0.117, 0.28  # size to the hand torch; its axis: from the wall at y 0; the grip on it
HELD = 1.4225  # the hand torch to the design: WALL times `torch_scale` of the rooms' layouts (game/worlds/build_manifest.py)
TILE = 0.12  # meters of the hand torch to one width of a texture
PIXELS = 512
MATERIALS = {"bronze": (0.8, 0.95), "iron": (0.65, 1.0), "cord": (0.0, 1.0)}  # metallic, roughness (times the texture)


def cardioid(t):
    """The edge of the main cardioid: how far from the axis, and where along it (cusp at 0.25)."""
    return np.sin(t) / 2 - np.sin(2 * t) / 4, np.cos(t) / 2 - np.cos(2 * t) / 4


def unit(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-12)


def grid(places, normals, uv, flip=False):
    """A sheet of rows by columns as triangles, without those that have no area."""
    rows, columns = places.shape[:2]
    a = (np.arange(rows - 1)[:, None] * columns + np.arange(columns - 1)).ravel()
    faces = np.concatenate([np.stack([a, a + columns, a + 1], 1), np.stack([a + 1, a + columns, a + columns + 1], 1)])
    p = places.reshape(-1, 3)
    if flip:
        faces = faces[:, ::-1]
    area = np.linalg.norm(np.cross(p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]]), axis=1)
    return p, normals.reshape(-1, 3), uv.reshape(-1, 2), faces[area > 1e-11]


def turned(profile, around=32, twist=0.0):
    """A profile (radius, height), from the top down, turned around Y. Its corners stay sharp where they are."""
    profile = np.array(profile, float)
    steps = np.diff(profile, axis=0)
    long = np.linalg.norm(steps, axis=1)
    out = unit(np.stack([-steps[:, 1], steps[:, 0]], 1))
    run = np.concatenate([[0], np.cumsum(long)]) / TILE
    rows = []
    for k in range(len(profile)):
        before, after = out[max(k - 1, 0)], out[min(k, len(out) - 1)]
        smooth = unit(before + after)
        rows += [(k, smooth)] if before @ after > 0.75 else [(k, before), (k, after)]
    turn = np.linspace(0, 2 * np.pi, around + 1)
    at = np.array([profile[k] for k, _ in rows])
    n = np.array([m for _, m in rows])
    wide = max(1, round(2 * np.pi * profile[:, 0].max() / TILE))
    places = np.stack([at[:, :1] * np.sin(turn), np.repeat(at[:, 1:], around + 1, 1), at[:, :1] * np.cos(turn)], -1)
    normals = np.stack([n[:, :1] * np.sin(turn), np.repeat(n[:, 1:], around + 1, 1), n[:, :1] * np.cos(turn)], -1)
    v = np.array([run[k] for k, _ in rows])[:, None] + twist * turn / (2 * np.pi)
    uv = np.stack([np.broadcast_to(turn / (2 * np.pi) * wide, v.shape), v], -1)
    return grid(places, normals, uv)


def tube(path, wide, high, side, around=8):
    """Along a path; `side`: the direction of its width, `wide` and `high` its half axes, each one number or one per point."""
    path = np.array(path, float)
    ahead = unit(np.gradient(path, axis=0))
    side = unit(np.broadcast_to(side, path.shape) - ahead * np.sum(ahead * side, axis=-1, keepdims=True))
    up = np.cross(side, ahead)
    wide, high = (np.broadcast_to(x, len(path)).astype(float)[:, None, None] for x in (wide, high))
    turn = np.linspace(0, 2 * np.pi, around + 1)[None, :, None]
    c, s = np.cos(turn), np.sin(turn)
    places = path[:, None] + side[:, None] * c * wide + up[:, None] * s * high
    normals = unit(side[:, None] * c * high + up[:, None] * s * wide)
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]) / TILE
    uv = np.stack(np.broadcast_arrays(turn[..., 0] / (2 * np.pi) * 0.25, run[:, None]), -1)
    return grid(places, normals, uv)


def ball(centre, radius, around=12, rows=8):
    t = np.linspace(0, np.pi, rows + 1)
    p, n, uv, f = turned(np.stack([np.sin(t) * radius, np.cos(t) * radius], 1), around)
    return p + centre, n, uv, f


def plate(half, deep, rim):
    """The cardioid as a plate on the wall, its cusp up: in x and y, from z 0 to `deep`."""
    t = np.linspace(0, 2 * np.pi, 49)
    r, h = cardioid(t)
    size = half / 0.6495
    edge = np.stack([r, h + 0.19], 1) * size
    rings = [(1, 0), (1, deep - rim), (1 - rim / half, deep), (1 - 4 * rim / half, deep), (1 - 5 * rim / half, deep - rim), (0, deep - rim)]
    parts = []
    for (a, za), (b, zb) in zip(rings, rings[1:]):
        p = np.stack([np.column_stack([edge * k, np.full(len(t), z)]) for k, z in ((a, za), (b, zb))])
        way = np.column_stack([np.gradient(edge[:, 1]), -np.gradient(edge[:, 0])])
        way = unit(way * -np.sign(np.sum(way * edge, 1).mean()))
        slope = np.array([zb - za, (a - b) * half])
        slope = slope / np.linalg.norm(slope)
        n = np.column_stack([-way * slope[0], np.full(len(t), slope[1])])
        parts.append(turn_out(*grid(p, np.stack([n, n]), p[..., :2] / TILE)))
    return parts


def turn_out(p, n, uv, f):
    """Every triangle wound so that it faces where its normals point."""
    facing = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    wrong = np.sum(facing * n[f].mean(1), 1) < 0
    f = f.copy()
    f[wrong] = f[wrong][:, ::-1]
    return p, n, uv, f


def bowl(size, cusp, steps):
    r, h = cardioid(np.linspace(0, np.pi, steps))
    return np.stack([r * size, cusp + (h - 0.25) * size], 1)


def coals(floor, radius):
    """What burns in the bowl: rough lumps on its floor."""
    make = np.random.default_rng(2)
    for k in range(9):
        far, a = (0 if k == 0 else radius * 0.55), 2.4 * k
        p, n, uv, f = ball((0, 0, 0), 1, 7, 5)
        p = p * (0.012, 0.008, 0.011) * make.uniform(0.8, 1.25, 3)
        yield "iron", (p + (np.sin(a) * far, floor + 0.004, np.cos(a) * far), n, uv, f)


def torch(held=1):
    """What both have in common: a list of (material, part). `held`: made that much larger, but not in the grip."""
    r, h = cardioid(np.linspace(BRIM, np.pi, 16))
    outside = np.stack([r * BOWL, CUSP + (h - 0.25) * BOWL], 1)
    (wide, brim), wall = outside[0], 0.004
    inside = [(0, CUSP + (COALS - 0.25) * BOWL), *((max(x - wall, 0), y) for x, y in outside[::-1] if y > CUSP + (COALS - 0.25) * BOWL)]
    lip = [(wide - wall, brim + 0.002), (wide + 0.001, brim + 0.002), (wide + 0.0025, brim), (wide + 0.0025, brim - 0.004), (wide, brim - 0.006)]
    parts = [("iron", turned([*inside, *lip, *outside[2:]], 40)), *coals(CUSP + (COALS - 0.25) * BOWL, wide - 2 * wall)]
    r, h = cardioid(np.linspace(TIPS, np.pi - 0.12, 22))
    thin = np.sin(np.linspace(0.6, np.pi - 0.25, 22)) ** 0.5
    for k in range(RIBS):
        a = 2 * np.pi * k / RIBS
        out, side = np.array([np.sin(a), 0, np.cos(a)]), np.array([np.cos(a), 0, -np.sin(a)])
        path = out * (r * BOWL)[:, None] + np.array([0, 1, 0]) * (CUSP + (h - 0.25) * BOWL)[:, None]
        parts.append(("bronze", tube(path, 0.0042 * thin, 0.0034 * thin, side)))
        b = a + np.pi / RIBS
        parts.append(("bronze", ball(path[0], 0.0045, 10, 8)))
        x, y, radius = -0.1226, 0.7449 - 0.03, 0.0943  # the bulb of period 3, let into the bowl
        parts.append(("bronze", ball(np.array([np.sin(b) * y, 0, np.cos(b) * y]) * BOWL + (0, CUSP + (x - 0.25) * BOWL, 0), radius * BOWL)))
    bulb = CUSP - 1.25 * BOWL
    parts += [
        ("bronze", ball((0, bulb, 0), BOWL / 4, 32, 16)),
        ("iron", turned([(0.0, bulb + 0.0275), (0.0125, bulb + 0.0275), (0.0145, bulb + 0.0245), (0.0125, bulb + 0.0215), (0, bulb + 0.0215)])),
    ]
    low = bulb - BOWL / 4
    # collar, shaft, collar, needle
    slim = RADIUS / held
    grip = [(RADIUS, 0.0535), *([(RADIUS, 0.0515), ((RADIUS + slim) / 2, 0.0455), (slim, 0.0395)] if held > 1 else []), (slim, 0.02)]
    parts += [
        ("iron", turned([(0, low + 0.008), (0.0125, low + 0.008), (0.0185, low + 0.004), (0.0195, low), (0.0185, low - 0.004), (0.0145, low - 0.007)])),
        ("bronze", turned([(0.0145, low - 0.006), (0.0145, -0.062)], 24)),
        ("cord", turned([(0.0145, 0.0555), *grip, *((r, -y) for r, y in grip[::-1]), (0.0145, -0.0555)], 24, twist=1 / 12)),
        ("iron", turned([(0.0145, -0.058), (0.018, -0.061), (0.019, -0.065), (0.018, -0.069), (0.0125, -0.073), (0.0085, -0.08),
                         (0.0065, -0.09), (0.0055, SMALL_CUSP - 0.004)], 24)),
        ("bronze", turned(bowl(SMALL, SMALL_CUSP, 17), 24)),
        ("bronze", ball((0, SMALL_CUSP - 1.25 * SMALL, 0), SMALL / 4, 16, 10)),
    ]
    return [(material, (p * held, n, uv, f)) for material, (p, n, uv, f) in parts]


def on_the_wall(parts):
    """Larger, leaning out from the wall, with a ring, an arm and a plate."""
    c, s = np.cos(LEAN), np.sin(LEAN)
    lean = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])  # y goes to (0, c, s)
    foot = np.array([0, 0, FOOT])
    axis = lambda d: foot + d * np.array([0, c, s])
    done = [(m, ((p * WALL + (0, GRIP, 0)) @ lean.T + foot, n @ lean.T, uv, f)) for m, (p, n, uv, f) in parts]
    ring_at, hold = 0.458, 0.0145 * WALL
    p, n, uv, f = turned([(hold, 0.026), (hold + 0.009, 0.026), (hold + 0.015, 0.02), (hold + 0.015, -0.02), (hold + 0.009, -0.026), (hold, -0.026)], 32)
    done.append(("iron", ((p + (0, ring_at, 0)) @ lean.T + foot, n @ lean.T, uv / WALL, f)))
    held, middle = axis(ring_at) - np.array([0, 0, 1]) * (hold + 0.008) / c, np.array([0, 0.40, 0.012])
    # the arm swings down from the plate and up to the ring
    t = np.linspace(0, 1, 18)[:, None]
    a, b = middle + (0, -0.075, 0.13), held + (0, -0.055, -0.10)
    path = (1 - t) ** 3 * middle + 3 * t * (1 - t) ** 2 * a + 3 * t**2 * (1 - t) * b + t**3 * held
    done.append(("iron", tube(path, 0.017 - 0.005 * t[:, 0], 0.012 - 0.002 * t[:, 0], (1, 0, 0), 12)))
    # under it a spiral, as the seahorses' tails
    turn = np.linspace(0, 3.4 * np.pi, 44)
    far = 0.052 * np.exp(-0.17 * turn)
    centre = path[7] + (0, -0.0605, 0)
    curl = centre + np.stack([0 * turn, np.cos(turn) * far, np.sin(turn) * far], 1)
    done.append(("bronze", tube(curl, 0.0085 * np.exp(-0.05 * turn), 0.0065 * np.exp(-0.05 * turn), (1, 0, 0), 8)))
    done.append(("bronze", ball(curl[-1], 0.0105)))
    for p, n, uv, f in plate(0.105, 0.024, 0.006):
        done.append(("iron", (p + (0, middle[1], 0), n, uv / WALL, f)))
    for x, y in ((-0.066, 0.02), (0.066, 0.02), (0, -0.074)):
        done.append(("bronze", ball((x, middle[1] + y, 0.018), 0.012)))
    return done


# ---- textures ---------------------------------------------------------------------------------------------------------------------------

def noise(seed, roughest, layers=5):
    """Clouds that repeat at the edges, from 0 to 1."""
    make, sum_ = np.random.default_rng(seed), np.zeros((PIXELS, PIXELS))
    for k in range(layers):
        n = roughest * 2**k
        dots = make.random((n, n))
        at = np.arange(PIXELS) * n / PIXELS
        i, part = at.astype(int), at % 1
        part = part * part * (3 - 2 * part)
        rows = dots[i % n] * (1 - part[:, None]) + dots[(i + 1) % n] * part[:, None]
        sum_ += (rows[:, i % n] * (1 - part) + rows[:, (i + 1) % n] * part) / 2**k
    low, high = np.percentile(sum_, (0.5, 99.5))
    return np.clip((sum_ - low) / (high - low), 0, 1)


def hammered(seed, blows):
    """Heights of a surface beaten with a round hammer: repeats at the edges."""
    y, x = np.mgrid[0:PIXELS, 0:PIXELS] / PIXELS
    height = np.full((PIXELS, PIXELS), 1.0)
    for cx, cy, size in np.random.default_rng(seed).random((blows, 3)):
        dx, dy = (abs(x - cx) + 0.5) % 1 - 0.5, (abs(y - cy) + 0.5) % 1 - 0.5
        height = np.minimum(height, (dx**2 + dy**2) / (0.075 + 0.05 * size) ** 2)
    return np.sqrt(height)


def bumps(height, strength):
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = unit(np.stack([-gx, gy, np.ones_like(gx)], -1))
    return n * 0.5 + 0.5


def mix(a, b, k):
    return np.array(a) / 255 * (1 - k[..., None]) + np.array(b) / 255 * k[..., None]


def textures():
    """By material: color, bumps, roughness (as glTF wants it: in green, metal in blue)."""
    out = {}
    cloud, fine, beaten = noise(3, 4), noise(4, 32, 4), hammered(5, 150)
    green = np.clip((cloud - 0.62) * 3.2, 0, 1) * (0.5 + 0.5 * fine)  # what age has left in the hollows
    color = mix((176, 116, 58), (120, 72, 34), 0.75 * cloud + 0.25 * fine)
    out["bronze"] = (color * (1 - 0.65 * green[..., None]) + np.array((74, 104, 84)) / 255 * 0.65 * green[..., None],
                     bumps(0.5 * fine + 0.5 * cloud, 1.2), 0.32 + 0.22 * fine + 0.3 * green, 1 - 0.6 * green)
    rust = np.clip((noise(8, 5) - 0.7) * 3, 0, 1) * fine
    color = mix((62, 62, 66), (38, 37, 40), cloud) * (0.8 + 0.25 * np.clip(beaten, 0, 1))[..., None]
    out["iron"] = (color * (1 - 0.5 * rust[..., None]) + np.array((98, 58, 36)) / 255 * 0.5 * rust[..., None],
                   bumps(beaten + 0.12 * fine, 5.0), 0.42 + 0.2 * fine + 0.25 * rust, 1 - 0.5 * rust)
    # cord wound around the grip: twelve turns to a tile, each lying a little askew
    y, x = np.mgrid[0:PIXELS, 0:PIXELS] / PIXELS
    turn = (y * 24) % 1
    round_ = np.sqrt(np.clip(1 - (2 * turn - 1) ** 2, 0, 1))
    strand = 0.5 + 0.5 * np.sin(2 * np.pi * (x * 26 + turn * 1.0))
    color = mix((44, 25, 17), (112, 68, 42), np.clip(round_ * (0.55 + 0.3 * strand + 0.25 * fine), 0, 1))
    out["cord"] = (color, bumps(round_ + 0.18 * strand * round_, 4.0), 0.72 + 0.2 * fine, np.zeros_like(fine))
    return out


# ---- file -------------------------------------------------------------------------------------------------------------------------------

def write(asset, parts, pictures):
    out = MODELS / asset / "runtime" / f"{asset.replace('-', '_')}.glb"
    blob, views, accessors, meshes, materials, images = bytearray(), [], [], [], [], []

    def view(data, target=None):
        blob.extend(b"\0" * (-len(blob) % 4))
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), **({"target": target} if target else {})})
        blob.extend(data)
        return len(views) - 1

    def accessor(a, kind, component, target, bounds=False):
        accessors.append({"bufferView": view(a.tobytes(), target), "componentType": component, "count": len(a), "type": kind,
                          **({"min": a.min(0).tolist(), "max": a.max(0).tolist()} if bounds else {})})
        return len(accessors) - 1

    def picture(a, name, quality):
        data = io.BytesIO()
        Image.fromarray((np.clip(a, 0, 1) * 255).round().astype("uint8"), "RGB").save(data, "JPEG", quality=quality, subsampling=0)
        images.append({"bufferView": view(data.getvalue()), "mimeType": "image/jpeg", "name": name})
        return {"index": len(images) - 1}

    low, high, total = np.full(3, np.inf), np.full(3, -np.inf), 0
    for name, (metal, rough) in MATERIALS.items():
        mine = [turn_out(*part) for material, part in parts if material == name]
        start = np.cumsum([0] + [len(p) for p, *_ in mine])
        p, n, uv = (np.concatenate([part[k] for part in mine]).astype("<f4") for k in range(3))
        f = np.concatenate([part[3] + s for part, s in zip(mine, start)])
        used, f = np.unique(f, return_inverse=True)
        p, n, uv = p[used], unit(n[used]).astype("<f4"), uv[used]
        assert len(p) < 65536
        meshes.append({"name": name, "primitives": [{"attributes": {
            "POSITION": accessor(p, "VEC3", 5126, 34962, True), "NORMAL": accessor(n, "VEC3", 5126, 34962),
            "TEXCOORD_0": accessor(uv, "VEC2", 5126, 34962)},
            "indices": accessor(f.reshape(-1).astype("<u2"), "SCALAR", 5123, 34963), "material": len(materials)}]})
        color, bump, roughness, metalness = pictures[name]
        color = np.where(color <= 0.0, 0, color)
        materials.append({"name": name, "pbrMetallicRoughness": {
            "baseColorTexture": picture(color, name, 86), "metallicFactor": metal, "roughnessFactor": rough,
            "metallicRoughnessTexture": picture(np.stack([np.ones_like(roughness), roughness, metalness], -1), f"{name} surface", 80)},
            "normalTexture": picture(bump, f"{name} bumps", 88)})
        low, high, total = np.minimum(low, p.min(0)), np.maximum(high, p.max(0)), total + f.size // 3
    blob.extend(b"\0" * (-len(blob) % 4))
    doc = {"asset": {"version": "2.0", "generator": "generate_torch.py", "copyright": "Fracto, CC BY 4.0",
                     "extras": {"grip_radius_m": RADIUS, "effects": json.loads((out.parents[1] / "asset.json").read_text())["effects"]}}, "scene": 0,
           "scenes": [{"nodes": [len(meshes)]}],
           "nodes": [*({"name": m["name"], "mesh": k} for k, m in enumerate(meshes)), {"name": out.stem, "children": list(range(len(meshes)))}],
           "meshes": meshes, "materials": materials, "textures": [{"source": k, "sampler": 0} for k in range(len(images))], "images": images,
           "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
           "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text
                    + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))
    print(out.name, total, "triangles", out.stat().st_size, "bytes, from", low.round(4), "to", high.round(4))


def main():
    pictures = textures()
    write("hand-torch", torch(HELD), pictures)
    write("fire-torch", on_the_wall(torch()), pictures)


if __name__ == "__main__":
    main()
