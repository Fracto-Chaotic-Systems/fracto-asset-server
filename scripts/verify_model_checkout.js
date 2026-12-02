import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DIRECTORY = path.resolve(import.meta.dirname, "..");

/** Verify service-owned release files, including sparse/skip-worktree omissions. */
export function verify_model_checkout(directory = DIRECTORY) {
  const git = (args, input) => {
    const result = spawnSync("git", args, {
      cwd: directory,
      encoding: "utf8",
      input,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      shell: false,
    });
    if (result.error || result.status !== 0)
      throw new Error(
        `Model checkout verification failed: ${result.error?.message || result.stderr.trim()}`,
      );
    return result.stdout;
  };
  const files = git(["ls-tree", "-rz", "--full-tree", "HEAD", "--", "models"])
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf("\t");
      const [mode, type, hash] = entry.slice(0, separator).split(" ");
      const relative = entry.slice(separator + 1);
      if (type !== "blob" || !["100644", "100755"].includes(mode))
        throw new Error(`Model release requires regular files: ${relative}`);
      let stat;
      try {
        stat = fs.lstatSync(path.join(directory, relative));
      } catch {
        throw new Error(
          `Model release file is missing: ${relative}. Restore the full asset repository checkout before deploying.`,
        );
      }
      if (!stat.isFile())
        throw new Error(
          `Model release file is not a regular file: ${relative}`,
        );
      return { relative, hash, bytes: stat.size };
    });
  if (
    !files.length ||
    !files.some((file) => file.relative === "models/catalog.json")
  )
    throw new Error(
      "The asset release must contain tracked models/catalog.json and model files.",
    );
  // Git applies the same attributes/line-ending filters used for checkout. Quoted
  // stdin paths safely support spaces, quotes and non-ASCII resource names.
  const hashes = git(
    ["hash-object", "--stdin-paths"],
    files.map((file) => JSON.stringify(file.relative)).join("\n") + "\n",
  )
    .trim()
    .split(/\r?\n/);
  const changed = files.filter((file, index) => file.hash !== hashes[index]);
  if (hashes.length !== files.length || changed.length)
    throw new Error(
      `Model checkout differs from the asset release: ${changed
        .slice(0, 5)
        .map((file) => file.relative)
        .join(", ")}. Commit or restore authored changes before deploying.`,
    );
  return {
    files: files.length,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const summary = verify_model_checkout();
    console.log(
      `Verified ${summary.files} tracked model files (${summary.bytes} bytes) against the asset release.`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
