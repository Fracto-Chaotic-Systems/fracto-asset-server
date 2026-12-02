import fsp from "node:fs/promises";
import {
  asset_catalog,
  validate_asset_package,
} from "@fracto/sdk/utils/AssetFileTransfer.js";
import {
  transfer_error,
  public_transfer_error,
  TRANSFER_LIMITS,
} from "@fracto/sdk/utils/InstrumentTransfer.js";
import { InstrumentTransferStore } from "../instruments/transfer_store.js";
import {
  observe_transfer_file,
  safe_transfer_path,
} from "../instruments/transfer_files.js";
import {
  build_asset_file_package,
  validate_asset_directory,
} from "./file_transfer_package.js";
import { environment_catalog_directory } from "./catalog.js";

export class AssetFileTransferStore extends InstrumentTransferStore {
  constructor({
    directory = environment_catalog_directory(),
    persistent = process.env.FRACTO_ASSET_FILE_TRANSFER_PERSISTENT === "true",
    ...options
  } = {}) {
    super({
      directory,
      persistent,
      ...options,
      build_package: build_asset_file_package,
      validate_manifest: validate_asset_package,
      publication: {
        validate: validate_asset_directory,
        invalidate: () => {},
        publication_order: (files) =>
          [...files].sort(
            (a, b) => Number(a.kind === "index") - Number(b.kind === "index"),
          ),
        verify_library: async () => {},
      },
    });
    // The route guard stops new catalog writers during reservations. Refuse to
    // publish while a folder import that started earlier still holds its lock.
    const publish = this.publisher.publish.bind(this.publisher);
    this.publisher.publish = async (entry) => {
      const filename = await safe_transfer_path(
        directory,
        ".catalog-import.lock",
      );
      try {
        await fsp.access(filename);
        throw transfer_error("busy");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      return publish(entry);
    };
  }
  async capabilities() {
    return { ...(await super.capabilities()), package_kind: "asset-library" };
  }
  async scan_receiver(entry, manifest) {
    await super.scan_receiver(entry, manifest);
    const previous = await observe_transfer_file(
      this.directory,
      "catalog.json",
      {
        signal: entry.signal,
        max_bytes: TRANSFER_LIMITS.manifest_bytes,
        text: true,
      },
    );
    if (previous) {
      const source = new Set(
        asset_catalog(entry.package.catalog_text).assets.map((item) => item.id),
      );
      const target = asset_catalog(previous.text);
      if (target.assets.some((item) => !source.has(item.id))) {
        entry.state = "blocked";
        entry.error = public_transfer_error(
          transfer_error("manual_merge_required"),
        );
      }
    }
  }
}
