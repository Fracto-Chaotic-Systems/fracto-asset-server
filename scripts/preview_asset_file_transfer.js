import { build_asset_file_package } from "../environment/file_transfer_package.js";
import { environment_catalog_directory } from "../environment/catalog.js";

try {
  const packet = await build_asset_file_package(
    environment_catalog_directory(),
  );
  console.log(
    JSON.stringify(
      {
        files: packet.manifest.files.length,
        bytes: packet.manifest.files.reduce((sum, file) => sum + file.bytes, 0),
        catalog_sha256: packet.manifest.catalog_sha256,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
}
