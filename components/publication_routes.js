import express from "express";
import { require_enabled_user_if_configured } from "@fracto/sdk/utils/ServiceAuthorization.js";
import { trusted_mutation_origin } from "@fracto/sdk/utils/AuthRequestOrigin.js";
import { find_publication, publish_for_play } from "./publications.js";

const KNOWN = new Set([
  "invalid_component_id",
  "invalid_publication_message",
  "invalid_publication_key",
  "publication_key_taken",
  "already_published",
  "variant_no_longer_applies",
  "publication_component_changed",
]);

// Authoring route: publish a saved component for play (a lab step, no extra
// confirmation beyond the user's publish message) and read its release log.
export function create_component_publication_router({
  authorize = require_enabled_user_if_configured,
  publish = publish_for_play,
  find = find_publication,
} = {}) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!trusted_mutation_origin(req, res)) return;
    authorize(req, res, next);
  });
  router.use(express.json({ limit: "4kb" }));
  const respond = (operation) => async (req, res) => {
    try {
      res.json(await operation(req));
    } catch (error) {
      const known = KNOWN.has(error.message);
      if (!known) console.error("component publication failed", error);
      res.status(known ? error.status || 400 : 503).json({
        error: known ? error.message : "publication_unavailable",
        ...(known && error.detail ? { detail: error.detail } : {}),
      });
    }
  };
  router.get(
    "/",
    respond(async (req) => {
      const id = req.query.component_id;
      if (typeof id !== "string" || Object.keys(req.query).length !== 1)
        throw Object.assign(new Error("invalid_component_id"), { status: 400 });
      return { log: await find(id) };
    }),
  );
  router.post(
    "/",
    respond(async (req) => {
      const body = req.body;
      if (
        !body ||
        typeof body !== "object" ||
        Object.keys(body).some((k) => !["component_id", "message"].includes(k))
      )
        throw Object.assign(new Error("invalid_publication_message"), {
          status: 400,
        });
      return publish({ component_id: body.component_id, message: body.message });
    }),
  );
  return router;
}
