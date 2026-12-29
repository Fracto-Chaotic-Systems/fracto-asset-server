# Hand torch

The torch a docent carries (movement `carry_torch`): the [fire torch](../fire-torch/README.md) without its bracket, upright, 0.37 m long.

Made, not edited by hand: `python scripts/generate_torch.py` (asset server) writes both. Meters, Y up. **The origin is the middle of the grip**; the
handle there is 32 mm thick, which is what the docents' hand closes around (`hands.handles.grip` in `populations/docent/kit/kit.json`). The game scales
it with the hand.

The flame is told in `asset.json` (`effects`) and copied into the GLB: run the script after changing it. In the game it takes the colour of the docent's torch.
