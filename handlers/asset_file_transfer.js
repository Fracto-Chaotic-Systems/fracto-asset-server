import { create_instrument_transfer_router } from "./instrument_transfer.js";
import { AssetFileTransferStore } from "../environment/file_transfer_store.js";

export const create_asset_file_transfer_router = ({
  store = new AssetFileTransferStore(),
  ...options
} = {}) =>
  create_instrument_transfer_router({
    store,
    allow_empty_files: true,
    ...options,
  });
