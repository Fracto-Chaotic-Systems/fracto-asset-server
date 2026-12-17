import { telemetry_fetch as fetch } from "@fracto/sdk/utils/TelemetryFetch.js";
import { validate_model_management } from "@fracto/sdk/FractoModelManagement.js";
import {
  environment_registration,
  validate_model_category,
  normalize_model_folder,
  validate_model_asset_page,
} from "@fracto/sdk/FractoEnvironmentCatalog.js";
import { internal_service_headers } from "@fracto/sdk/utils/ServiceAuthorization.js";

// Database connections and SQL belong exclusively to the data service.
export function create_environment_asset_registry({ request = fetch } = {}) {
  return {
    async folders(category, folder_path) {
      if (typeof category !== "string") throw new Error("invalid_record");
      validate_model_category(category);
      const creating = folder_path !== undefined;
      if (creating && !normalize_model_folder(folder_path))
        throw new Error("invalid_folder");
      const response = await request(
        `http://127.0.0.1:${Number(process.env.FRACTO_DATA_PORT || 3002)}/internal/environment-assets/folders?category=${encodeURIComponent(category)}`,
        {
          method: creating ? "POST" : "GET",
          headers: internal_service_headers({
            "Content-Type": "application/json",
          }),
          ...(creating
            ? {
                body: JSON.stringify({
                  category,
                  folder_path: normalize_model_folder(folder_path),
                }),
              }
            : {}),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!response.ok) throw new Error("catalog_unavailable");
      const result = await response.json();
      if (creating) {
        if (result.folder_path !== normalize_model_folder(folder_path))
          throw new Error("catalog_unavailable");
      } else if (
        !Array.isArray(result.folders) ||
        result.folders.length > 1000 ||
        result.folders.some((path) => !normalize_model_folder(path))
      )
        throw new Error("catalog_unavailable");
      return result;
    },
    async list(category, { max_assets = Infinity, signal } = {}) {
      if (category !== undefined) validate_model_category(category);
      const assets = [];
      let after = "";
      do {
        const query = new URLSearchParams({ limit: "200" });
        if (category) query.set("category", category);
        if (after) query.set("after", after);
        const response = await request(
          `http://127.0.0.1:${Number(process.env.FRACTO_DATA_PORT || 3002)}/internal/environment-assets?${query}`,
          {
            headers: internal_service_headers(),
            signal: signal
              ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
              : AbortSignal.timeout(15000),
          },
        );
        if (!response.ok) throw new Error("catalog_unavailable");
        const page = validate_model_asset_page(await response.json(), category);
        if (
          page.assets.some(
            (asset, i) => asset.id <= (i ? page.assets[i - 1].id : after),
          ) ||
          (page.next_cursor && page.next_cursor !== page.assets.at(-1)?.id)
        )
          throw new Error("catalog_unavailable");
        assets.push(...page.assets);
        if (assets.length > max_assets) throw new Error("catalog_unavailable");
        after = page.next_cursor;
      } while (after);
      return assets;
    },
    async sync(record, revision, { signal } = {}) {
      const port = Number(process.env.FRACTO_DATA_PORT || 3002);
      const response = await request(
        `http://127.0.0.1:${port}/internal/environment-assets/${encodeURIComponent(record.id)}`,
        {
          method: "PUT",
          headers: internal_service_headers({
            "Content-Type": "application/json",
          }),
          body: JSON.stringify(environment_registration(record, revision)),
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
            : AbortSignal.timeout(15000),
        },
      );
      if (!response.ok) throw new Error("catalog_unavailable");
      const saved = await response.json();
      if (saved.id !== record.id || saved.revision !== revision)
        throw new Error("catalog_unavailable");
    },
    async manage_folder(body) {
      const validated = validate_model_management(body);
      const { target, ...request_body } = validated;
      void target;
      const response = await request(
        `http://127.0.0.1:${Number(process.env.FRACTO_DATA_PORT || 3002)}/internal/environment-assets/folders/manage`,
        {
          method: "POST",
          headers: internal_service_headers({
            "Content-Type": "application/json",
          }),
          body: JSON.stringify(request_body),
          signal: AbortSignal.timeout(15000),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          ["folder_not_empty", "folder_conflict", "folder_not_found"].includes(
            result.error,
          )
            ? result.error
            : "catalog_unavailable",
        );
      if (result.folder_path !== validated.folder_path)
        throw new Error("catalog_unavailable");
      return result;
    },
    async close() {},
  };
}
