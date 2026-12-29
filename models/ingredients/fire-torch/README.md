# Fire torch

The torch on the wall, about 1 m, with its bracket. Fracto's own design, made from nothing by `python scripts/generate_torch.py` (asset server), which
writes this one and [hand-torch](../hand-torch/README.md) together. No outside model, picture or texture is used.

The Mandelbrot set standing on its needle: a bowl of iron, eight open ribs of bronze (the eight torches) that complete the main cardioid, the bulb of
period 2 beneath it, the needle as the handle and a small set at its end; the bulbs of period 3 are the studs below the brim. The plate on the wall is
a cardioid, the arm carries a spiral.

Meters, Y up, front +Z. The wall is the plane z = 0, and y = 0 the height it is placed at. It leans out by 24 degrees. The flame is told in `asset.json`
(`effects`) and copied into the GLB: run the script after changing it, then pin the new revision where the torch is used (blueprint `torch-wall`).

The id was that of a bought model until 2026-12-29 (root ADR-0040).
