import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { normalize_model_folder } from "@fracto/sdk/FractoEnvironmentCatalog.js";
import {
  canonical_expression,
  expression_signature,
} from "@fracto/sdk/FractoExpressionCatalog.js";
import { publish_library_record } from "./library_publish.js";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const ID = /^[a-z][a-z0-9-]{0,63}$/;
export const MAX_EXPRESSION_THUMBNAIL_BYTES = 4 * 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const text = (value, max, { required = false } = {}) => {
  if (value === undefined || value === null) {
    if (required) fail("invalid_expression");
    return null;
  }
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) ||
    (required && !value.trim())
  )
    fail("invalid_expression");
  return value.trim();
};

/**
 * Validates a request to create an expression record: a name, the expression
 * section, and optionally a folder, a description and the expression it is a
 * variant of (`parent_id`).
 */
export function validate_expression_create(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (key) =>
        ![
          "name",
          "folder_path",
          "description",
          "parent_id",
          "expression",
        ].includes(key),
    )
  )
    fail("invalid_expression");
  const name = text(body.name, 255, { required: true });
  const description = text(body.description, 10000);
  if (
    body.parent_id !== undefined &&
    body.parent_id !== null &&
    (typeof body.parent_id !== "string" || !ID.test(body.parent_id))
  )
    fail("invalid_expression");
  return {
    name,
    description,
    folder_path: normalize_model_folder(body.folder_path ?? ""),
    parent_id: body.parent_id ?? null,
    expression: canonical_expression(body.expression),
  };
}

/**
 * Adds one expression to the catalog's `expression` category. A record with
 * the same rig and weights is reported as a duplicate. A variant's parent must
 * be an active expression record (`read_parent(id)` resolves its record).
 */
export async function create_expression_asset(
  directory,
  body,
  { read_parent, now = () => new Date() } = {},
) {
  const request = validate_expression_create(body);
  let parent = null;
  if (request.parent_id) {
    try {
      parent = await read_parent(request.parent_id);
    } catch {
      fail("invalid_expression");
    }
    if (parent?.model_category !== "expression") fail("invalid_expression");
  }
  const signature = sha(expression_signature(request.expression));
  return publish_library_record(directory, {
    category: "expression",
    name: request.name,
    signature,
    fingerprint_of: (record) =>
      record.model_category === "expression"
        ? sha(expression_signature(record.expression))
        : null,
    write: async (stage, id) => {
      await mkdir(path.join(stage, "files"));
      const day = now().toISOString().slice(0, 10);
      return {
        schema_version: 1,
        id,
        version: "1.0.0",
        name: request.name,
        description:
          request.description ||
          (parent
            ? `Variant of ${parent.name}.`
            : "Facial expression recipe (ARKit blendshape weights)."),
        category: "face",
        model_category: "expression",
        tags: [],
        parent_id: request.parent_id,
        imported_on: day,
        import_fingerprint: signature,
        attribution: {
          status: "unresolved",
          creator_name: null,
          creator_profile_url: null,
          source_url: null,
          license_name: null,
          license_file: null,
          credit_text: null,
          modification_conditions: null,
          redistribution_conditions: null,
          notes: "Created in Fracto as an original expression recipe.",
        },
        sources: [],
        working_files: [],
        preview: null,
        runtime: { path: null, format: null, status: "catalogued", files: [] },
        expression: request.expression,
        construction: null,
        history: [
          {
            date: day,
            action: "create-expression",
            description: parent
              ? `Created as a variant of ${parent.name} (${parent.id}).`
              : "Created the expression recipe.",
          },
        ],
        folder_path: request.folder_path,
      };
    },
  });
}

const expression_record = (record) => {
  if (record.model_category !== "expression") fail("asset_not_found", 404);
  return record;
};

/** Replaces an expression's weights (or family), revision-checked. */
export async function update_expression(
  store,
  id,
  body,
  { now = () => new Date() } = {},
) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !["revision", "expression"].includes(key))
  )
    fail("invalid_expression");
  const expression = canonical_expression(body.expression);
  return store.edit(id, body.revision, async (record) => {
    expression_record(record);
    if (JSON.stringify(record.expression) === JSON.stringify(expression))
      return { record };
    record.expression = expression;
    record.history.push({
      date: now().toISOString().slice(0, 10),
      action: "update-expression",
      description: "Updated the expression's blendshape weights.",
    });
    return { record };
  });
}

/**
 * Sets the expression's thumbnail (a PNG rendering of it on a character). The
 * picture is its only file, served as the record's runtime file.
 */
export async function set_expression_thumbnail(
  store,
  id,
  { revision, bytes },
  { now = () => new Date() } = {},
) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 64 ||
    bytes.length > MAX_EXPRESSION_THUMBNAIL_BYTES ||
    !bytes.subarray(0, 8).equals(PNG)
  )
    fail("invalid_expression");
  const relative = `files/thumbnail-${sha(bytes).slice(0, 12)}.png`;
  return store.edit(id, revision, async (record) => {
    expression_record(record);
    record.runtime = {
      path: relative,
      format: "png",
      status: "catalogued",
      files: [relative],
    };
    record.preview = relative;
    record.history.push({
      date: now().toISOString().slice(0, 10),
      action: "set-thumbnail",
      description: "Set the expression's thumbnail picture.",
    });
    return { record, files: [{ relative, bytes }] };
  });
}
