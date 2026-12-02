import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { verify_model_checkout } from "../scripts/verify_model_checkout.js";

function fixture(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "fracto-model-checkout-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync("git", args, {
      cwd: directory,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git("init", "--quiet");
  fs.mkdirSync(path.join(directory, "models/runtime"), { recursive: true });
  fs.writeFileSync(
    path.join(directory, ".gitattributes"),
    "models/*.json text eol=lf\nmodels/runtime/* -text\n",
  );
  fs.writeFileSync(
    path.join(directory, "models/catalog.json"),
    '{"assets":[]}\n',
  );
  const relative = "models/runtime/model texture ü.bin";
  fs.writeFileSync(
    path.join(directory, relative),
    Buffer.from([0, 1, 13, 10, 255]),
  );
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.test",
    "commit",
    "--quiet",
    "-m",
    "Model release",
  );
  return { directory, git, relative };
}

test("release verification includes binary resources and paths with spaces and Unicode", (t) => {
  const f = fixture(t);
  assert.equal(verify_model_checkout(f.directory).files, 2);
});
test("release verification rejects missing skip-worktree files even when git diff is clean", (t) => {
  const f = fixture(t);
  f.git("update-index", "--skip-worktree", f.relative);
  fs.unlinkSync(path.join(f.directory, f.relative));
  assert.equal(f.git("diff", "--name-only").trim(), "");
  assert.throws(
    () => verify_model_checkout(f.directory),
    /Model release file is missing/,
  );
});
test("release verification rejects altered assume-unchanged binaries even when git diff is clean", (t) => {
  const f = fixture(t);
  f.git("update-index", "--assume-unchanged", f.relative);
  fs.writeFileSync(path.join(f.directory, f.relative), "different bytes");
  assert.equal(f.git("diff", "--name-only").trim(), "");
  assert.throws(
    () => verify_model_checkout(f.directory),
    /Model checkout differs/,
  );
});
