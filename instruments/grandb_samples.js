import { telemetry_fetch as fetch } from "@fracto/sdk/utils/TelemetryFetch.js";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { safe_transfer_path } from "./transfer_files.js";

// Only the asset service contacts S3. These stable, legacy recordings are
// imported lazily into the persistent instrument volume, never proxied live.
const SOURCE =
  "https://mikehallstudio.s3.amazonaws.com/tone-gallery/instruments/GrandB";
const MAX_BYTES = 4 * 1024 * 1024;
const is_mp3 = (bytes) =>
  bytes.length >= 3 &&
  (bytes.subarray(0, 3).toString() === "ID3" ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));

export function valid_grandb_sample(layer, filename) {
  if (!["p", "mp", "mf", "f"].includes(layer)) return false;
  const match = /^GrandB_(p|mp|mf|f)_(\d{3})_mono\.mp3$/.exec(filename);
  return (
    !!match &&
    match[1] === layer &&
    Number(match[2]) >= 21 &&
    Number(match[2]) <= 108
  );
}

export function create_grandb_store(
  directory,
  { fetch_sample = fetch, logger = console } = {},
) {
  const pending = new Map();
  const failures = new Map();
  let active = 0;
  const waiters = [];
  async function local(relative) {
    const filename = await safe_transfer_path(directory, relative);
    let handle;
    try {
      handle = await fsp.open(filename, "r");
      const stat = await handle.stat();
      const header = Buffer.alloc(3);
      await handle.read(header, 0, 3, 0);
      if (
        !stat.isFile() ||
        stat.size < 3 ||
        stat.size > MAX_BYTES ||
        !is_mp3(header)
      )
        throw new Error("Invalid stored GrandB sample");
      return filename;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    } finally {
      await handle?.close();
    }
  }
  async function download(relative, layer, filename) {
    if (active >= 4) await new Promise((resolve) => waiters.push(resolve));
    else active++;
    let temporary;
    try {
      // A concurrent publisher may have completed while this request waited.
      const existing = await local(relative);
      if (existing) return existing;
      const response = await fetch_sample(`${SOURCE}/${layer}/${filename}`, {
        signal: AbortSignal.timeout(60000),
        redirect: "error",
      });
      try {
        if (!response.ok)
          throw new Error(`GrandB import returned HTTP ${response.status}`);
        const declared = Number(response.headers.get("content-length"));
        if (declared > MAX_BYTES)
          throw new Error("GrandB sample exceeds import limit");
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.byteLength;
          if (size > MAX_BYTES)
            throw new Error("GrandB sample exceeds import limit");
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        if ((declared && size !== declared) || !is_mp3(bytes))
          throw new Error("GrandB import is incomplete or is not MP3 audio");
        const destination = await safe_transfer_path(directory, relative);
        await fsp.mkdir(path.dirname(destination), { recursive: true });
        await safe_transfer_path(directory, relative);
        temporary = `${destination}.${randomUUID()}.part`;
        await fsp.writeFile(temporary, bytes, { flag: "wx" });
        // Publish only a complete file, without overwriting another importer.
        try {
          await fsp.link(temporary, destination);
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
        logger.info?.(
          `[instruments] Imported GrandB ${layer}/${filename} (${size} bytes)`,
        );
        return await local(relative);
      } finally {
        if (!response.bodyUsed) await response.body?.cancel();
      }
    } finally {
      if (temporary) await fsp.unlink(temporary).catch(() => {});
      const next = waiters.shift();
      if (next) next();
      else active--;
    }
  }
  return {
    async ensure(layer, filename) {
      if (!valid_grandb_sample(layer, filename))
        throw new Error("Invalid GrandB sample");
      const relative = `grandb/samples/${layer}/${filename}`;
      const existing = await local(relative);
      if (existing) return existing;
      if (pending.has(relative)) return pending.get(relative);
      if (Date.now() - (failures.get(relative) ?? 0) < 10000)
        throw new Error("GrandB import temporarily unavailable");
      const job = download(relative, layer, filename)
        .catch((error) => {
          failures.set(relative, Date.now());
          throw error;
        })
        .finally(() => pending.delete(relative));
      pending.set(relative, job);
      return job;
    },
  };
}
