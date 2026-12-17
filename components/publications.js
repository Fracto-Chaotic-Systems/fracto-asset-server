import { telemetry_fetch as fetch } from "@fracto/sdk/utils/TelemetryFetch.js";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { component_document_json } from "@fracto/sdk/FractoComponentDocument.js";
import { preview_component_variant } from "@fracto/sdk/FractoComponentVariant.js";
import {
  current_publication,
  publication_key_from_name,
  publication_log_json,
  rebase_component_variant,
  validate_publication_key,
  validate_publication_log,
  validate_publication_message,
} from "@fracto/sdk/FractoComponentPublication.js";
import { internal_service_headers } from "@fracto/sdk/utils/ServiceAuthorization.js";
import { publish_component, published_directory } from "./publish.js";
import { optimize_component_release } from "./optimize_release.js";
import { optimize_glb } from "./optimize_glb.js";

const LOG_FILE = "publications.json";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (code, status = 400) => {
  throw Object.assign(new Error(code), { status });
};

export async function read_publication_log(key, root = published_directory) {
  validate_publication_key(key);
  try {
    return validate_publication_log(
      JSON.parse(await fs.readFile(path.join(root, key, LOG_FILE), "utf8")),
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Replace the log atomically so readers never see a partial file.
export async function write_publication_log(log, root = published_directory) {
  const json = publication_log_json(log);
  const directory = path.join(root, validate_publication_key(log.key));
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${LOG_FILE}.${randomUUID()}`);
  await fs.writeFile(temporary, json, { flag: "wx" });
  try {
    await fs.rename(temporary, path.join(directory, LOG_FILE));
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

// The component's publication key: from its existing log, else its name.
export async function find_publication(component_id, root = published_directory) {
  let entries = [];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name))
      continue;
    const log = await read_publication_log(entry.name, root);
    if (log?.component_id === component_id) return log;
  }
  return null;
}

const SKIPPED_OPTIMIZATION = new Set([
  "unsupported_optimization_glb",
  "unsupported_optimization_layout",
  "optimization_no_savings",
]);
// Materials whose GLB gains from the lossless Meshopt step (large, single
// buffer, self-contained); others are left unchanged.
async function optimizable_materials(directory) {
  const manifest = JSON.parse(
    await fs.readFile(path.join(directory, "manifest.json"), "utf8"),
  );
  const ids = [];
  for (const descriptor of manifest.materials) {
    if (descriptor.runtime.format !== "glb") continue;
    const file = manifest.files.find(
      (f) => f.path === descriptor.file_paths[descriptor.runtime.model],
    );
    if (!file || file.bytes < 1024 * 1024) continue;
    try {
      await optimize_glb(
        await fs.readFile(path.join(directory, ...file.path.split("/"))),
      );
      ids.push(descriptor.material.id);
    } catch (error) {
      if (!SKIPPED_OPTIMIZATION.has(error.message)) throw error;
    }
  }
  return ids;
}

let queue = Promise.resolve();
// One publish at a time; each waits for the previous one to finish.
const exclusive = (operation) => {
  const run = queue.then(operation, operation);
  queue = run.catch(() => {});
  return run;
};

// Publish the component's saved revision for play: package it, apply the
// lossless optimization, carry every authored variant forward to the new
// revision (each must still apply) and record the decision in the log.
export function publish_for_play({
  component_id,
  message,
  root = published_directory,
  data_origin = `http://127.0.0.1:${Number(process.env.FRACTO_DATA_PORT || 3002)}`,
  catalog_url = `http://127.0.0.1:${Number(process.env.FRACTO_ASSET_PORT || 3003)}/environment-catalog`,
  request = (url, options = {}) =>
    fetch(url, { ...options, headers: internal_service_headers(options.headers) }),
  now = () => new Date(),
}) {
  return exclusive(async () => {
    message = validate_publication_message(message);
    if (
      typeof component_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        component_id,
      )
    )
      fail("invalid_component_id");
    const get = async (url) => {
      const response = await request(url, {
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) fail("publication_source_unavailable", 503);
      return response.json();
    };
    const component_url = `${data_origin}/component-documents/${component_id}`;
    const authored = await get(component_url);
    const log = await find_publication(component_id, root);
    const key = log?.key ?? publication_key_from_name(authored.document.name);
    if (!log) {
      const other = await read_publication_log(key, root);
      if (other && other.component_id !== component_id)
        fail("publication_key_taken", 409);
    }
    const previous = current_publication(log);
    const source_document_sha256 = sha(
      component_document_json(authored.document),
    );
    if (previous?.source_document_sha256 === source_document_sha256)
      fail("already_published", 409);
    const { variants } = await get(`${component_url}/variants`);
    const carried = variants.map((variant) => {
      const rebased = rebase_component_variant(variant, authored.revision);
      try {
        preview_component_variant(authored.document, rebased, authored.revision);
      } catch {
        throw Object.assign(new Error("variant_no_longer_applies"), {
          status: 409,
          detail: variant.name,
        });
      }
      return rebased;
    });
    const packaged = await publish_component({
      key,
      component_url,
      catalog_url,
      root,
      request,
    });
    if (
      packaged.source_revision !== authored.revision
    )
      fail("publication_component_changed", 409);
    const materials = await optimizable_materials(
      path.join(root, key, packaged.release),
    );
    const release = materials.length
      ? (
          await optimize_component_release({
            key,
            release: packaged.release,
            material_ids: materials,
            root,
          })
        ).release
      : packaged.release;
    const entry = {
      release,
      source_revision: authored.revision,
      source_document_sha256,
      previous_release: previous?.release ?? null,
      published_at: now().toISOString(),
      message,
      variants: carried,
    };
    const next = {
      schema_version: 1,
      key,
      component_id,
      entries: [entry, ...(log?.entries ?? [])],
    };
    await write_publication_log(next, root);
    return { key, entry, unoptimized_release: packaged.release, optimized: materials };
  });
}
