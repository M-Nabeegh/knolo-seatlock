import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);

// A genuine bundle can sit beside altered text or a fabricated answer.
// Exercise those boundaries separately from the upstream CLI's checks.
test("keep the receipt intact and tamper with the side files", async t => {
  const dir = await mkdtemp(join(tmpdir(), "seatlock-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ["proof", "dist"]) await cp(name, join(dir, name), { recursive: true });
  const verify = () => exec(process.execPath, ["scripts/seatlock.mjs", "verify", dir]);
  await verify();

  async function rejectEdit(name, edit, message) {
    const path = join(dir, "proof", name);
    const original = await readFile(path);
    const value = JSON.parse(original);
    edit(value);
    await writeFile(path, JSON.stringify(value));
    await assert.rejects(verify(), error => error.code === 1 && message.test(error.stderr));
    await writeFile(path, original);
  }
  await rejectEdit("get.json", rows => {
    rows[0].kind = "source";
  }, /Returned kind differs from pinned object/);
  await rejectEdit("get.json", rows => {
    const pair = rows.find(row => row.content.includes("knowledge/pair.md"));
    pair.content = pair.content.replace('"slots":2', '"slots":3');
  }, /Returned text differs from pinned object/);
  await rejectEdit("report.json", report => {
    report["knowledge/pair.md"].scenarios.any.verdict = "safe";
  }, /report.json differs from replay/);
  await rejectEdit("cite.json", cite => {
    cite.bundleSha256 = "sha256-" + "0".repeat(64);
  }, /cite.json differs from replay/);
});
