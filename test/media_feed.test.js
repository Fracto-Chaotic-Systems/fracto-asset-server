import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import express from "express";
import {
  create_media_feeds,
  create_media_runtime_router,
} from "../environment/media_feed.js";

const sha = (value) => createHash("sha256").update(value).digest("hex");

async function library(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "fracto-media-feed-"));
  t.after(async () => {
    assert.ok(path.basename(directory).startsWith("fracto-media-feed-"));
    await rm(directory, { recursive: true, force: true });
  });
  const assets = [];
  const add = async (id, folder_path, bytes, extra = {}) => {
    const file = `files/${id}.png`;
    await mkdir(path.join(directory, "media", id, "files"), { recursive: true });
    await writeFile(path.join(directory, "media", id, file), bytes);
    await writeFile(
      path.join(directory, "media", id, "asset.json"),
      JSON.stringify({
        schema_version: 1,
        id,
        name: id,
        model_category: "media",
        folder_path,
        sources: [{ path: file, format: "png", sha256: sha(bytes), bytes: bytes.length }],
        runtime: { path: file, format: "png", files: [file] },
        media: {
          schema_version: 1,
          type: "image",
          format: "png",
          width: 2,
          height: 2,
          duration_s: null,
          frame_rate: null,
          video_codec: null,
          audio_codec: null,
        },
        ...extra,
      }),
    );
    assets.push({ id, record: `media/${id}/asset.json` });
  };
  await add("screen-a", "tv screens", "aaa");
  await add("screen-b", "tv screens/later", "bbb");
  await add("screen-archived", "tv screens", "ccc", { archived: true });
  await add("other-image", "posters", "ddd");
  await writeFile(path.join(directory, "catalog.json"), JSON.stringify({ assets }));
  await writeFile(
    path.join(directory, "media", "feeds.json"),
    JSON.stringify({
      schema_version: 1,
      feeds: {
        "tv-screens": {
          folder: "tv screens",
          include_subfolders: true,
          hints: { "screen-a": { zoom_out: { x: 0.4, y: 0.2, width: 0.25 } } },
        },
      },
    }),
  );
  return { directory, add, assets };
}

test("a feed is its folder's current media, subfolders included, archived excluded", async (t) => {
  const { directory, add, assets } = await library(t);
  const feeds = create_media_feeds({ directory });
  const feed = await feeds.feed("tv-screens");
  assert.deepEqual(
    feed.items.map((i) => [i.id, i.file, i.hints]),
    [
      ["screen-a", `files/screen-a/${sha("aaa")}.png`, { zoom_out: { x: 0.4, y: 0.2, width: 0.25 } }],
      ["screen-b", `files/screen-b/${sha("bbb")}.png`, {}],
    ],
  );
  // Media catalogued into the folder later joins the feed with no code change.
  await add("screen-c", "tv screens", "eee");
  await writeFile(path.join(directory, "catalog.json"), JSON.stringify({ assets }));
  assert.deepEqual(
    (await feeds.feed("tv-screens")).items.map((i) => i.id),
    ["screen-a", "screen-b", "screen-c"],
  );
  await assert.rejects(feeds.feed("posters"), /not_found/);
});

test("the public route serves feeds and only current feed files, read-only", async (t) => {
  const { directory } = await library(t);
  const app = express();
  app.use("/media-runtime", create_media_runtime_router({ feeds: create_media_feeds({ directory }) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/media-runtime/feeds/tv-screens`;
  const listing = await fetch(base);
  assert.equal(listing.headers.get("cache-control"), "no-cache");
  const feed = await listing.json();
  assert.equal(
    (await fetch(base, { headers: { "If-None-Match": listing.headers.get("etag") } })).status,
    304,
  );
  const file = await fetch(`${base}/${feed.items[0].file}`);
  assert.equal(await file.text(), "aaa");
  assert.match(file.headers.get("cache-control"), /immutable/);
  for (const url of [
    `${base}/files/screen-a/${sha("old")}.png`,
    `${base}/files/other-image/${sha("ddd")}.png`,
    `${base}/files/screen-archived/${sha("ccc")}.png`,
    `${base.replace("tv-screens", "nope")}`,
  ])
    assert.equal((await fetch(url)).status, 404, url);
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
});

test("the library's tv-screens feed lists the catalogued TV media", async () => {
  const feed = await create_media_feeds().feed("tv-screens");
  assert.ok(feed.items.length >= 17);
  assert.deepEqual(
    feed.items.find((i) => i.id === "screen-are-we-not-mad").hints,
    { zoom_out: { x: 0.4, y: 0.2, width: 0.25 } },
  );
  assert.ok(feed.items.some((i) => i.type === "video"));
});
