import express from "express";
import fs from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve_fixture } from "@fracto/sdk/testing/ServiceFixture.js";
import { AssetFileTransferStore } from "../environment/file_transfer_store.js";
import { build_asset_file_package } from "../environment/file_transfer_package.js";
import { create_asset_file_transfer_router } from "../handlers/asset_file_transfer.js";

if (process.argv.includes("--serve-fixture")) {
  const options = JSON.parse(process.env.FRACTO_TEST_FIXTURE_OPTIONS || "{}");
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "asset-http-fixture-"),
  );
  if (options.source) {
    await fs.mkdir(path.join(directory, "media/test-media/runtime"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(directory, "catalog.json"),
      JSON.stringify({
        schema_version: 1,
        assets: [{ id: "test-media", record: "media/test-media/asset.json" }],
      }),
    );
    await fs.writeFile(
      path.join(directory, "media/test-media/asset.json"),
      JSON.stringify({
        schema_version: 1,
        id: "test-media",
        runtime: { path: "runtime/media.mp4" },
        sources: [],
      }),
    );
    await fs.writeFile(
      path.join(directory, "media/test-media/runtime/media.mp4"),
      "synthetic-media",
    );
    await fs.writeFile(
      path.join(directory, "media/test-media/runtime/empty.txt"),
      "",
    );
  }
  const store = new AssetFileTransferStore({
    directory,
    persistent: true,
    storage: async () => ({ ready: true, free_bytes: 64 * 1024 ** 3 }),
  });
  const app = express();
  app.use(
    "/internal/asset-file-transfer",
    create_asset_file_transfer_router({
      store,
      authorize: (req, res, next) =>
        req.get("x-fracto-service-token") === options.internal
          ? next()
          : res.sendStatus(403),
    }),
  );
  await serve_fixture(app, express, {
    inventory: async () => await build_asset_file_package(directory),
  });
  process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
}
