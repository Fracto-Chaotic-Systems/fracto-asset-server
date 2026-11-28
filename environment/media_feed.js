import express from "express";
import { readFile, realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  media_feed_contains,
  media_feed_file,
  validate_media_feed,
  validate_media_feed_key,
  validate_media_feeds_config,
} from "@fracto/sdk/FractoMediaFeed.js";
import { validate_media_metadata } from "@fracto/sdk/FractoMediaMetadata.js";
import { environment_catalog_directory } from "./catalog.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inside = (root, file) => {
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
    throw new Error("not_found");
  return file;
};

// Read-only playback feeds over the media catalog's files. No registry,
// database or authoring routes: a feed is its folder's current media records.
export function create_media_feeds({
  directory = environment_catalog_directory(),
} = {}) {
  const verified = new Map();
  const config = async (root) =>
    validate_media_feeds_config(
      JSON.parse(
        await readFile(
          inside(root, await realpath(path.join(root, "media", "feeds.json"))),
          "utf8",
        ),
      ),
    );
  const media_records = async (root) => {
    const catalog = JSON.parse(
      await readFile(path.join(root, "catalog.json"), "utf8"),
    );
    const records = [];
    for (const entry of catalog.assets) {
      if (!entry.record.startsWith("media/")) continue;
      const file = inside(root, await realpath(path.resolve(root, entry.record)));
      const record = JSON.parse(await readFile(file, "utf8"));
      if (record.id !== entry.id || record.model_category !== "media") continue;
      if (record.archived) continue;
      const source = (record.sources || []).find(
        (s) => s.path === record.runtime?.path,
      );
      if (!source) continue;
      records.push({ record, directory: path.dirname(file), source });
    }
    return records;
  };
  const feed_items = async (key) => {
    validate_media_feed_key(key);
    const root = await realpath(directory);
    const feed = (await config(root)).feeds[key];
    if (!feed) throw new Error("not_found");
    const records = (await media_records(root)).filter(({ record }) =>
      media_feed_contains(feed, record.folder_path),
    );
    return { root, feed, records };
  };
  return {
    async feed(key) {
      const { feed, records } = await feed_items(key);
      return validate_media_feed({
        schema_version: 1,
        feed: key,
        folder: feed.folder,
        items: records
          .map(({ record, source }) => {
            const media = validate_media_metadata(record.media);
            return {
              id: record.id,
              name: record.name,
              type: media.type,
              format: media.format,
              sha256: source.sha256,
              width: media.width,
              height: media.height,
              duration_s: media.duration_s,
              file: media_feed_file(record.id, source.sha256, media.format),
              hints: feed.hints[record.id] ?? {},
            };
          })
          .sort((a, b) => a.id.localeCompare(b.id)),
      });
    },
    // A feed file: only a current item of that feed, by its content hash.
    async file(key, id, name) {
      const { root, records } = await feed_items(key);
      const entry = records.find(({ record }) => record.id === id);
      if (!entry || name !== `${entry.source.sha256}.${entry.record.media.format}`)
        throw new Error("not_found");
      const full = inside(
        root,
        await realpath(path.resolve(entry.directory, entry.record.runtime.path)),
      );
      const cache_key = `${full}:${entry.source.sha256}`;
      if (!verified.has(cache_key)) {
        const pending = (async () => {
          if (
            (await stat(full)).size !== entry.source.bytes ||
            sha(await readFile(full)) !== entry.source.sha256
          )
            throw new Error("corrupt");
          return full;
        })();
        verified.set(cache_key, pending);
        pending.catch(() => verified.delete(cache_key));
      }
      return verified.get(cache_key);
    },
  };
}

// Public, read-only. Feed lists revalidate on every load; files are immutable
// because their URL carries the content hash.
export function create_media_runtime_router({ feeds = create_media_feeds() } = {}) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method))
      return res.status(405).set("Allow", "GET, HEAD").end();
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });
  const failed = (res, error) =>
    res
      .status(
        ["not_found", "invalid_media_feed_key"].includes(error.message) ||
          error.code === "ENOENT"
          ? 404
          : 503,
      )
      .set("Cache-Control", "no-store")
      .json({ error: "media_feed_unavailable" });
  router.get("/feeds/:feed", async (req, res) => {
    try {
      const json = JSON.stringify(await feeds.feed(req.params.feed));
      const tag = `"${sha(json)}"`;
      res.set("Cache-Control", "no-cache").set("ETag", tag);
      if (req.headers["if-none-match"] === tag) return res.status(304).end();
      res.type("json").send(json);
    } catch (error) {
      failed(res, error);
    }
  });
  router.get("/feeds/:feed/files/:id/:name", async (req, res) => {
    try {
      const full = await feeds.file(
        req.params.feed,
        req.params.id,
        req.params.name,
      );
      res.set("Cache-Control", "public, max-age=31536000, immutable");
      res.sendFile(full, (error) => {
        if (error && !res.headersSent) res.status(404).end();
      });
    } catch (error) {
      failed(res, error);
    }
  });
  return router;
}
