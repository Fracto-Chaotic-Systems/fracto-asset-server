import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { create_instrument_router } from "../handlers/instruments.js";
import { create_grandb_store } from "../instruments/grandb_samples.js";

const audio = Buffer.from("ID3 stored piano sample fixture");
const logger = { info() {}, error() {} };
const relative = "grandb/samples/mf/GrandB_mf_060_mono.mp3";

async function fixture(t, fetch_sample) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "fracto-grandb-"));
  const app = express();
  app.use(
    "/api/asset/instruments",
    create_instrument_router({ directory, fetch_sample, logger }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("fracto-grandb-"));
    await fsp.rm(directory, { recursive: true, force: true });
  });
  return {
    directory,
    url: `http://127.0.0.1:${server.address().port}/api/asset/instruments/grandb/samples/mf/GrandB_mf_060_mono.mp3`,
  };
}

test("concurrent cold requests import once; cached samples and a new store never contact S3", async (t) => {
  let imports = 0;
  const { directory, url } = await fixture(t, async (source, options) => {
    imports++;
    assert.equal(
      source,
      "https://mikehallstudio.s3.amazonaws.com/tone-gallery/instruments/GrandB/mf/GrandB_mf_060_mono.mp3",
    );
    assert.equal(options.redirect, "error");
    return new Response(audio, {
      headers: { "content-length": String(audio.length) },
    });
  });
  const results = await Promise.all(
    Array.from({ length: 8 }, async () => {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "audio/mpeg");
      assert.match(response.headers.get("cache-control"), /max-age=86400/);
      return Buffer.from(await response.arrayBuffer());
    }),
  );
  results.forEach((bytes) => assert.deepEqual(bytes, audio));
  assert.equal(imports, 1);
  assert.deepEqual(await fsp.readFile(path.join(directory, relative)), audio);
  const restarted = create_grandb_store(directory, {
    fetch_sample: () => {
      throw new Error("Cached playback must work offline");
    },
    logger,
  });
  assert.equal(
    await restarted.ensure("mf", "GrandB_mf_060_mono.mp3"),
    path.join(directory, relative),
  );
  const ranged = await fetch(url, { headers: { Range: "bytes=0-2" } });
  assert.equal(ranged.status, 206);
  assert.equal(await ranged.text(), "ID3");
  const head = await fetch(url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers.get("content-length")), audio.length);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  const conditional = await fetch(url, {
    headers: {
      "If-None-Match": head.headers.get("etag"),
      "Cache-Control": "max-age=0",
    },
  });
  assert.equal(conditional.status, 304);
  const invalid_range = await fetch(url, {
    headers: { Range: "bytes=999999-" },
  });
  assert.equal(invalid_range.status, 416);
  assert.equal(invalid_range.headers.get("content-range"), `bytes */${audio.length}`);
  assert.equal(imports, 1);
});

test("invalid pitches, layers and filenames never fetch upstream", async (t) => {
  let imports = 0;
  const { url } = await fixture(t, () => {
    imports++;
    throw new Error("Unexpected download");
  });
  for (const suffix of [
    "mf/GrandB_mf_020_mono.mp3",
    "mf/GrandB_mf_109_mono.mp3",
    "ff/GrandB_ff_060_mono.mp3",
    "mf/GrandB_p_060_mono.mp3",
    "mf/other.mp3",
  ]) {
    const response = await fetch(
      url.replace("mf/GrandB_mf_060_mono.mp3", suffix),
    );
    assert.equal(response.status, 404);
    await response.arrayBuffer();
  }
  assert.equal(imports, 0);
});

test("failed imports return 503 without a redirect, partial file, or immediate retry storm", async (t) => {
  let imports = 0;
  const { directory, url } = await fixture(t, async () => {
    imports++;
    return new Response(audio, {
      headers: { "content-length": String(audio.length + 1) },
    });
  });
  for (let i = 0; i < 2; i++) {
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("cache-control"), "no-store");
    await response.arrayBuffer();
  }
  assert.equal(imports, 1);
  assert.deepEqual(await fsp.readdir(directory), []);
});

test("non-audio and oversized responses are never published", async (t) => {
  for (const make_response of [
    () => new Response("<html>error</html>"),
    () =>
      new Response(audio, {
        headers: { "content-length": String(4 * 1024 * 1024 + 1) },
      }),
    () => new Response(Buffer.alloc(4 * 1024 * 1024 + 1)),
    () => new Response("missing", { status: 404 }),
  ]) {
    const { directory, url } = await fixture(t, make_response);
    const response = await fetch(url);
    assert.equal(response.status, 503);
    await response.arrayBuffer();
    assert.deepEqual(await fsp.readdir(directory), []);
  }
});
