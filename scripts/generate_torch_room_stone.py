"""Generate the granite of the torch rooms: seamless pictures for `generate_torch_rooms.js`.

    python scripts/generate_torch_room_stone.py        (needs numpy and Pillow)

Writes scripts/torch-room-stone/granite.jpg (4 m across), pale_granite.jpg for the frame of the
doorway, granite_normal.jpg and granite_roughness.jpg (2 m across). The relief is that of hewn stone, for torchlight to rake over: shallow facets a hand wide,
pits, grain; the roughness has crystals in it that glint. It is the
weathered granite of the stone wall blocks (generate_stone_materials.py), with one difference: nothing
in it is large or striking enough to be recognized. Every block takes its own piece, turned its own way;
its broad patches of grime and its shade are not in the picture but on the block itself (SDK
`game/TorchRoomMasonry.js`). So no two blocks look alike. Deterministic for a version of NumPy.

Making: Claude Opus 5.6 (claude-opus-5-6), for Mike Hall. No outside picture is used.
"""
from pathlib import Path

import numpy as np
from PIL import Image

from generate_stone_materials import filtered_noise

OUT = Path(__file__).resolve().parent / "torch-room-stone"


def even(field, scale, size):
    """The field without what is larger than `scale` pixels, so that no place stands out."""
    f = np.hypot(np.fft.fftfreq(size)[:, None], np.fft.fftfreq(size)[None, :])
    kept = np.real(np.fft.ifft2(np.fft.fft2(field) * (1 - np.exp(-((f * scale) ** 2) * 2))))
    return kept / (kept.std() + 1e-9)


def save(array, name, quality):
    image = Image.fromarray((np.clip(array, 0, 1) * 255).round().astype(np.uint8), "RGB")
    image.save(OUT / name, "JPEG", quality=quality, optimize=True)


def colour(name, seed, base, stains, size):
    """`stains`: how much lichen, pale spots and cracks there are."""
    rng = np.random.default_rng(seed)
    noise = lambda scale, stretch=1.0: filtered_noise(rng, scale, stretch, size)
    mid, fine, grain, speck = noise(17), noise(4), noise(1.1), noise(1.4)
    value = 1 + 0.075 * even(noise(45), 260, size) + 0.075 * mid + 0.055 * fine + 0.05 * grain
    rgb = value[..., None] * np.array(base)
    rgb = rgb * (1 - 0.45 * np.clip(speck - 1.6, 0, 1))[..., None] + 0.25 * np.clip(-speck - 1.9, 0, 1)[..., None]
    # Lichen and pale spots: many and small, spread evenly.
    lichen = np.clip((even(noise(15), 150, size) + 0.45 * noise(4) - 1.75) * 1.5, 0, 1)[..., None] * 0.55 * stains
    rgb = rgb * (1 - lichen) + lichen * np.array([0.66, 0.67, 0.56]) * (1 + 0.1 * fine[..., None])
    pale = np.clip((even(noise(8), 100, size) + 0.3 * fine - 1.95) * 2, 0, 1)[..., None] * 0.5 * stains
    rgb = rgb * (1 - pale) + pale * np.array([0.80, 0.79, 0.75])
    # Fine cracks, short, all over.
    crack = np.exp(-(((noise(45, 0.5) + 0.3 * noise(5)) / 0.03) ** 2)) * np.clip((even(noise(60), 300, size) - 1.0) * 1.5, 0, 1)
    save(rgb * (1 - 0.4 * stains * crack)[..., None], name, 84)


def relief(size=1024):
    rng = np.random.default_rng(72)
    noise = lambda scale, stretch=1.0: filtered_noise(rng, scale, stretch, size)
    # Where the mason's strokes met: ridges between hollows, drawn out a little one way.
    ridges = sum(weight * -np.abs(even(noise(scale, 0.7), 260, size)) for scale, weight in ((30, 3.4), (17, 1.7)))
    pits = -np.clip(noise(6) - 1.3, 0, 1.2)
    height = ridges + 0.9 * even(noise(30), 200, size) + 0.5 * noise(10) + 1.3 * pits + 0.28 * noise(3.5) + 0.12 * noise(1.2)
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / 2
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / 2
    n = np.dstack([-dx * 1.5, dy * 1.5, np.ones_like(height)])
    save(n / np.linalg.norm(n, axis=2, keepdims=True) * 0.5 + 0.5, "granite_normal.jpg", 86)
    # Worn smoother on the ridges, dull in the hollows; crystals here and there.
    worn = np.clip((ridges - ridges.mean()) / ridges.std(), -1, 1)
    crystal = np.clip((noise(1.3) - 2.0) * 2.5, 0, 1)
    rough = np.clip(0.76 - 0.12 * worn + 0.05 * noise(4) - 0.45 * crystal, 0.22, 1)
    save(np.dstack([np.ones_like(rough), rough, np.zeros_like(rough)]), "granite_roughness.jpg", 85)  # glTF: G roughness, B metal


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    colour("granite.jpg", 71, (0.60, 0.585, 0.55), 1, 2048)
    # The frame of the doorway: paler and cleaner, so that it stands out from the wall (2 m across).
    colour("pale_granite.jpg", 73, (0.80, 0.785, 0.745), 0.25, 1024)
    relief()
    for file in sorted(OUT.glob("*.jpg")):
        print(file.name, file.stat().st_size // 1024, "KiB")
