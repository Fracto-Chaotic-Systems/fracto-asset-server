import { inspect_environment_import } from "./prepare_import.js";
import { create_model_management } from "./management.js";
import express from "express";
import {
  create_environment_catalog,
  environment_catalog_directory,
} from "./catalog.js";
import { import_environment_asset } from "./import.js";
import { import_midi_asset } from "./midi_import.js";
import {
  create_expression_asset,
  update_expression,
  set_expression_thumbnail,
  MAX_EXPRESSION_THUMBNAIL_BYTES,
} from "./expression_catalog.js";
import {
  set_midi_programs,
  set_midi_channels,
  replace_midi_working_copy,
} from "./midi_edit.js";
import { MAX_MIDI_BYTES } from "@fracto/sdk/music/MidiValidation.js";
import { require_enabled_user_if_configured } from "@fracto/sdk/utils/ServiceAuthorization.js";
import { trusted_mutation_origin } from "@fracto/sdk/utils/AuthRequestOrigin.js";
import { create_environment_asset_registry } from "./registry_client.js";
import { create_population_router } from "./populations.js";

export function create_environment_catalog_router({
  store = create_environment_catalog({
    registry: create_environment_asset_registry(),
  }),
  authorize = require_enabled_user_if_configured,
  inspector = inspect_environment_import,
  importer = (body) =>
    import_environment_asset(environment_catalog_directory(), body),
  midi_importer = (upload) =>
    import_midi_asset(environment_catalog_directory(), upload),
  expression_creator = (body, read_parent) =>
    create_expression_asset(environment_catalog_directory(), body, {
      read_parent,
    }),
  populations = create_population_router(),
} = {}) {
  const router = express.Router();
  const manage = create_model_management(store);
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!trusted_mutation_origin(req, res)) return;
    authorize(req, res, next);
  });
  const respond = (operation) => async (req, res) => {
    try {
      res.json(await operation(req));
    } catch (error) {
      const known = [
        "folder_not_empty",
        "folder_not_found",
        "folder_conflict",
        "invalid_asset",
        "invalid_record",
        "invalid_material_metadata",
        "invalid_material_query",
        "material_search_changed",
        "material_revision_changed",
        "invalid_folder",
        "invalid_url",
        "file_conflict",
        "asset_not_found",
        "catalog_path",
        "unsafe_path",
        "duplicate_path",
        "import_too_large",
        "archive_depth",
        "no_model",
        "invalid_import",
        "invalid_provenance",
        "invalid_archive",
        "import_busy",
        "blender_unavailable",
        "blender_missing_textures",
        "blender_no_mesh",
        "blender_conversion_failed",
        "invalid_midi",
        "invalid_midi_name",
        "invalid_midi_edit",
        "invalid_midi_record",
        "invalid_expression",
      ];
      res
        .status(known.includes(error.message) ? error.status || 400 : 503)
        .json({
          error: known.includes(error.message)
            ? error.message
            : "catalog_unavailable",
        });
    }
  };
  router.use("/populations", populations);
  router.get(
    "/",
    respond((req) => store.list(req.query.category)),
  );
  router.get(
    "/materials/search",
    respond((req) => store.search(req.query)),
  );
  router.get(
    "/:id/construction",
    respond((req) => store.get_construction(req.params.id)),
  );
  router.get(
    "/:id/construction/runtime",
    respond((req) => {
      if (
        Object.keys(req.query).length !== 1 ||
        typeof req.query.revision !== "string"
      )
        throw Object.assign(new Error("invalid_record"), { status: 400 });
      return store.get_construction_runtime(req.params.id, req.query.revision);
    }),
  );
  router.post(
    "/import/inspect",
    express.raw({ type: "application/zip", limit: "128mb" }),
    respond((req) => {
      if (!Buffer.isBuffer(req.body))
        throw Object.assign(new Error("invalid_import"), { status: 400 });
      return inspector(req.body);
    }),
  );
  router.post(
    "/import",
    express.raw({ type: "application/zip", limit: "128mb" }),
    respond(async (req) => {
      if (!Buffer.isBuffer(req.body))
        throw Object.assign(new Error("invalid_import"), { status: 400 });
      const result = await importer(req.body);
      await store.get(result.id);
      return result;
    }),
  );
  // One MIDI file per request, raw bytes; the file name and target folder are
  // query parameters. Shares the library publishing step with 3D imports.
  router.post(
    "/midi/import",
    express.raw({ type: () => true, limit: MAX_MIDI_BYTES }),
    respond(async (req) => {
      const { file_name, folder_path = "" } = req.query;
      if (
        !Buffer.isBuffer(req.body) ||
        typeof file_name !== "string" ||
        typeof folder_path !== "string" ||
        Object.keys(req.query).some(
          (key) => !["file_name", "folder_path"].includes(key),
        )
      )
        throw Object.assign(new Error("invalid_midi"), { status: 400 });
      const result = await midi_importer({
        file_name,
        folder_path,
        bytes: req.body,
      });
      await store.get(result.id);
      return result;
    }),
  );
  // Undo/redo of a MIDI edit: raw bytes of the working copy's earlier
  // content, with the record revision and the reason in the query.
  router.post(
    "/:id/midi/working",
    express.raw({ type: () => true, limit: MAX_MIDI_BYTES }),
    respond((req) => {
      const { revision, reason, description } = req.query;
      if (
        Object.keys(req.query).some(
          (key) => !["revision", "reason", "description"].includes(key),
        )
      )
        throw Object.assign(new Error("invalid_midi_edit"), { status: 400 });
      return replace_midi_working_copy(store, req.params.id, {
        revision,
        reason,
        description,
        bytes: req.body,
      });
    }),
  );
  // An expression's thumbnail: raw PNG bytes, the record revision in the query.
  router.post(
    "/:id/expression/thumbnail",
    express.raw({ type: () => true, limit: MAX_EXPRESSION_THUMBNAIL_BYTES }),
    respond((req) => {
      if (
        Object.keys(req.query).length !== 1 ||
        typeof req.query.revision !== "string"
      )
        throw Object.assign(new Error("invalid_expression"), { status: 400 });
      return set_expression_thumbnail(store, req.params.id, {
        revision: req.query.revision,
        bytes: req.body,
      });
    }),
  );
  router.get("/:id/files/*file", async (req, res) => {
    try {
      res.set("Content-Security-Policy", "sandbox; default-src 'none'");
      res.set("X-Content-Type-Options", "nosniff");
      res.sendFile(await store.file(req.params.id, req.params.file.join("/")));
    } catch {
      res.status(404).json({ error: "asset_not_found" });
    }
  });
  router.use(express.json({ limit: "128kb", strict: true }));
  // Edits to a MIDI record's working copy (the imported file never changes).
  router.post(
    "/:id/midi/programs",
    respond((req) =>
      set_midi_programs(store, req.params.id, {
        revision: req.body?.revision,
        programs: req.body?.programs,
      }),
    ),
  );
  // Instruments and mixer settings together, as one edit.
  router.post(
    "/:id/midi/channels",
    respond((req) => {
      if (
        !req.body ||
        Object.keys(req.body).some(
          (key) => !["revision", "programs", "mix"].includes(key),
        )
      )
        throw Object.assign(new Error("invalid_midi_edit"), { status: 400 });
      return set_midi_channels(store, req.params.id, {
        revision: req.body.revision,
        programs: req.body.programs,
        mix: req.body.mix,
      });
    }),
  );
  // Facial expressions: a recipe of ARKit blendshape weights, optionally a
  // variant of another expression (parent_id).
  router.post(
    "/expressions",
    respond(async (req) => {
      const result = await expression_creator(req.body, (id) =>
        store.get_expression(id),
      );
      await store.get(result.id);
      return result;
    }),
  );
  router.patch(
    "/:id/expression",
    respond((req) => update_expression(store, req.params.id, req.body)),
  );
  router.patch(
    "/:id/construction",
    respond((req) => store.update_construction(req.params.id, req.body)),
  );
  router.post(
    "/manage",
    respond((req) => manage(req.body)),
  );
  router.get(
    "/folders",
    respond((req) => store.folders(req.query.category)),
  );
  router.post(
    "/folders",
    respond((req) => {
      if (
        !req.body ||
        Object.keys(req.body).some(
          (key) => !["category", "folder_path"].includes(key),
        )
      )
        throw new Error("invalid_record");
      return store.folders(req.body.category, req.body.folder_path ?? "");
    }),
  );
  router.get(
    "/:id",
    respond((req) => store.get(req.params.id)),
  );
  router.patch(
    "/:id",
    respond((req) => store.update(req.params.id, req.body)),
  );
  router.use((error, req, res, next) => {
    if (!error) return next();
    res
      .status(error.type === "entity.too.large" ? 413 : 400)
      .json({ error: "invalid_record" });
  });
  return router;
}
