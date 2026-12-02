import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { AssetFileTransferStore } from "../environment/file_transfer_store.js";
import { build_asset_file_package } from "../environment/file_transfer_package.js";
import { validate_asset_package } from "@fracto/sdk/utils/AssetFileTransfer.js";
import { transfer_hash } from "@fracto/sdk/utils/InstrumentTransfer.js";

const owner = transfer_hash("asset-test"),
  storage = async () => ({ ready: true, free_bytes: 64 * 1024 ** 3 });
function fixture(t, populated = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fracto-asset-transfer-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(
      path.join(root, file),
      typeof value === "object" && !Buffer.isBuffer(value)
        ? JSON.stringify(value)
        : value,
    );
  };
  const catalog = {
    schema_version: 1,
    assets: [
      { id: "test-model", record: "ingredients/test-model/asset.json" },
      { id: "test-media", record: "media/test-media/asset.json" },
    ],
  };
  if (populated) {
    write("catalog.json", catalog);
    write("ingredients/test-model/asset.json", {
      schema_version: 1,
      id: "test-model",
      runtime: {
        path: "runtime/model.gltf",
        files: ["runtime/textures/base color.png"],
      },
      sources: [
        {
          path: "source/original.zip",
          sha256: transfer_hash("original"),
          bytes: 8,
        },
      ],
      working_files: [],
    });
    write("ingredients/test-model/runtime/model.gltf", "model");
    write("ingredients/test-model/runtime/textures/base color.png", "texture");
    write("ingredients/test-model/source/original.zip", "original");
    write("ingredients/test-model/runtime/empty.txt", Buffer.alloc(0));
    write("media/test-media/asset.json", {
      schema_version: 1,
      id: "test-media",
      runtime: { path: "runtime/movie.mp4" },
      sources: [],
    });
    write("media/test-media/runtime/movie.mp4", "media");
    write("ingredients/test-model/.private", "excluded");
    write("unregistered/secret.txt", "excluded");
  }
  return { root, write, catalog };
}
const store = (root) =>
  new AssetFileTransferStore({ directory: root, persistent: true, storage });
async function preview(t, modify = () => {}) {
  const source = fixture(t),
    target = fixture(t, false);
  modify(target);
  const packet = await build_asset_file_package(source.root),
    receiver = store(target.root);
  await receiver.initialize();
  const entry = receiver.start_session(
    owner,
    packet.manifest,
    packet.catalog_text,
    "source",
  );
  await entry.work;
  return { source, target, packet, receiver, entry };
}

test("inventory bundles models, textures, media, metadata and sources, excluding private/unregistered files", async (t) => {
  const f = fixture(t),
    packet = await build_asset_file_package(f.root);
  assert.equal(packet.manifest.files.length, 8);
  assert.ok(
    packet.manifest.files.some((file) =>
      file.relative_path.endsWith("base color.png"),
    ),
  );
  assert.ok(packet.manifest.files.some((file) => file.bytes === 0));
  assert.ok(
    !packet.manifest.files.some(
      (file) =>
        file.relative_path.includes("private") ||
        file.relative_path.includes("secret"),
    ),
  );
  const escaped = structuredClone(packet.manifest);
  escaped.files[1].relative_path = "../secret";
  assert.throws(() => validate_asset_package(escaped, packet.catalog_text), {
    code: "instrument_transfer_invalid_path",
  });
  const foreign = structuredClone(packet.manifest);
  foreign.files[1].relative_path = "unregistered/secret.txt";
  foreign.files[1].file_id = transfer_hash(foreign.files[1].relative_path);
  assert.throws(() => validate_asset_package(foreign, packet.catalog_text), {
    code: "instrument_transfer_invalid_manifest",
  });
});

test("missing dependencies and modified source originals stop export", async (t) => {
  const f = fixture(t);
  fs.unlinkSync(
    path.join(f.root, "ingredients/test-model/runtime/textures/base color.png"),
  );
  await assert.rejects(build_asset_file_package(f.root), {
    code: "instrument_transfer_source_incomplete",
  });
  f.write("ingredients/test-model/runtime/textures/base color.png", "texture");
  f.write("ingredients/test-model/source/original.zip", "modified");
  await assert.rejects(build_asset_file_package(f.root), {
    code: "instrument_transfer_source_incomplete",
  });
});

test("destination-only catalog entries require an explicit manual merge and preview never writes", async (t) => {
  const f = await preview(t, (target) =>
    target.write("catalog.json", {
      schema_version: 1,
      assets: [
        { id: "destination-only", record: "media/destination-only/asset.json" },
      ],
    }),
  );
  assert.equal(f.entry.state, "blocked");
  assert.equal(f.entry.error.code, "instrument_transfer_manual_merge_required");
  assert.equal(
    fs.existsSync(path.join(f.target.root, ".instrument-transfer")),
    false,
  );
});

test("streamed publication preserves exact bytes, repairs differing files, retains backups and recovers receipts", async (t) => {
  const f = await preview(t, (target) => {
    target.write("catalog.json", { schema_version: 1, assets: [] });
    target.write("ingredients/test-model/runtime/model.gltf", "old");
    target.write("other.txt", "retain");
  });
  assert.equal(f.entry.state, "ready", JSON.stringify(f.entry.error));
  const identity = {
    protocol_version: 1,
    manifest_sha256: f.entry.manifest_sha256,
    plan_sha256: "a".repeat(64),
  };
  f.receiver.prepare(f.entry, {
    ...identity,
    target_snapshot_sha256: f.entry.target_snapshot_sha256,
  });
  await f.entry.work;
  assert.equal(f.entry.state, "transferring", JSON.stringify(f.entry.error));
  for (const file of f.packet.manifest.files)
    await f.receiver.receive(
      f.entry,
      file.file_id,
      Readable.from([
        fs.readFileSync(path.join(f.source.root, file.relative_path)),
      ]),
      file.bytes,
    );
  f.receiver.finish_staging(f.entry, identity);
  await f.entry.work;
  assert.equal(f.entry.state, "staged", JSON.stringify(f.entry.error));
  f.receiver.finalize(f.entry, identity);
  await f.entry.work;
  assert.equal(f.entry.state, "completed", JSON.stringify(f.entry.error));
  for (const file of f.packet.manifest.files)
    assert.deepEqual(
      fs.readFileSync(path.join(f.target.root, file.relative_path)),
      fs.readFileSync(path.join(f.source.root, file.relative_path)),
    );
  assert.equal(
    fs.readFileSync(path.join(f.target.root, "other.txt"), "utf8"),
    "retain",
  );
  assert.equal(
    fs.readFileSync(
      path.join(
        f.target.root,
        `.instrument-transfer/backups/${f.entry.id}/ingredients/test-model/runtime/model.gltf`,
      ),
      "utf8",
    ),
    "old",
  );
  const restarted = store(f.target.root);
  await restarted.initialize();
  const recovered = await restarted.lookup(
    restarted.sessions,
    f.entry.id,
    owner,
  );
  assert.equal(restarted.status(recovered).state, "completed");
  const retry = restarted.start_session(
    owner,
    f.packet.manifest,
    f.packet.catalog_text,
    "source",
  );
  await retry.work;
  assert.equal(retry.summary.missing_files, 0);
  assert.equal(retry.summary.conflict_files, 0);
});
