"""Package a preserved PBR texture archive (ambientCG layout) as a floor surface material.

Writes into models/ingredients/<id>/runtime/:
  <stem>_color.<ext>  the archive's color map, unchanged (the floor texture_file)
  <stem>.glb          a flat square preview of one texture tile (color, OpenGL normal and
                      roughness maps embedded) for the materials page

    python servers/fracto-asset-server/scripts/package_surface_archive.py \\
        ground-079s source/files/Ground079S_1K-JPG.zip Ground079S_1K-JPG --meters 1
"""
import argparse
import io
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

from generate_stone_materials import MODELS, write_glb


def plane(size):
    half = size / 2
    positions = np.array([[-half, 0, -half], [half, 0, -half], [half, 0, half], [-half, 0, half]], np.float32)
    normals = np.tile(np.array([0, 1, 0], np.float32), (4, 1))
    uvs = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], np.float32)
    indices = np.array([[0, 2, 1], [0, 3, 2]], np.uint32)
    return positions, normals, uvs, indices


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("asset_id")
    parser.add_argument("archive", help="archive path relative to the asset folder")
    parser.add_argument("prefix", help="map file prefix inside the archive")
    parser.add_argument("--meters", type=float, default=1.0, help="physical size of one tile")
    args = parser.parse_args()
    base = MODELS / args.asset_id
    stem = args.asset_id.replace("-", "_")
    with zipfile.ZipFile(base / args.archive) as zipped:
        names = zipped.namelist()
        color_name = next(n for n in names if n.startswith(f"{args.prefix}_Color."))
        color = zipped.read(color_name)
        normal = zipped.read(f"{args.prefix}_NormalGL.jpg")
        rough = zipped.read(f"{args.prefix}_Roughness.jpg")
    extension = color_name.rsplit(".", 1)[1].lower()
    (base / "runtime").mkdir(exist_ok=True)
    (base / "runtime" / f"{stem}_color.{extension}").write_bytes(color)
    r = np.asarray(Image.open(io.BytesIO(rough)).convert("L"), float) / 255
    mr = np.dstack([np.ones_like(r), r, np.zeros_like(r)])  # glTF: G roughness, B metal
    buffer = io.BytesIO()
    Image.fromarray((mr * 255).round().astype(np.uint8), "RGB").save(buffer, "JPEG", quality=90)
    textures = {"base": (color, None), "normal": (normal, None), "roughness": (buffer.getvalue(), None)}
    write_glb(base / "runtime" / f"{stem}.glb", stem, plane(args.meters), textures, args.asset_id)
    print(f"{args.asset_id}: runtime/{stem}_color.{extension}, runtime/{stem}.glb ({args.meters} m tile)")


if __name__ == "__main__":
    main()
