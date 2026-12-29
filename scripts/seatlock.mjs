import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { boxPolicy, buildBox, exportBox, loadBoxConfig } from "@knolo/box";
import { openKnowledgeImageV5 } from "@knolo/core";
import { analyze, replay } from "../solver.mjs";
import { query, retrieve } from "./mcp.mjs";

const exec = promisify(execFile);
const load = async path => JSON.parse(await readFile(path, "utf8"));
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");

async function build(dist, work) {
  const config = await loadBoxConfig("box.config.json", {});
  config.output = join(work, "box");
  assert.deepEqual(config.scopes.files.roots, [resolve("knowledge")]);
  for (const scope of ["skills", "memory", "transcripts"]) {
    assert.deepEqual(config.scopes[scope].roots, []);
  }
  const pins = await buildBox(config);
  assert.deepEqual(pins.skipped, []);
  const out = join(work, "public");
  const result = await exportBox({ config, out, scopes: ["files"], license: "Apache-2.0" });
  assert(result.ok, JSON.stringify(result.findings));
  const [{ sha256, stateRoot }] = result.images;
  await mkdir(dist);
  await copyFile(join(out, "files.v5"), join(dist, "seatlock.v5"));
  await copyFile(join(config.output, "policy.json"), join(dist, "policy.json"));
  await save(join(dist, "pin.json"), { sha256, stateRoot });
}

function solve(record, image) {
  const object = image.getObject(record.objectId);
  assert.equal(object?.kind, "chunk");
  assert.equal(record.kind, object.kind, "Returned kind differs from pinned object");
  const text = new TextDecoder().decode(object.bytes);
  assert.equal(record.content, text, "Returned text differs from pinned object");
  assert.equal(record.start, 0);
  assert.equal(record.end, text.length);
  const blocks = [...record.content.matchAll(/^```json\n([^\n]+)\n```$/gm)];
  assert.equal(blocks.length, 1, "Expected exactly one plan per hit");
  const plan = JSON.parse(blocks[0][1]);
  assert.equal(plan.policy, "any");
  const scenarios = {};
  for (const policy of ["any", "fifo", "child-first"]) {
    const input = policy === plan.policy ? plan : { ...plan, policy };
    const result = analyze(input);
    if (result.finish) assert.equal(replay(input, result.finish).at(-1).ready.length, 0);
    if (result.stall) {
      const stop = replay(input, result.stall).at(-1);
      assert(stop.ready.length && stop.held.length === input.slots);
      result.waiting = { held: stop.held, ready: stop.ready };
    }
    scenarios[policy] = result;
  }
  return [object.meta.path, { objectId: object.id, slots: plan.slots, scenarios }];
}

async function run(dir, work) {
  const dist = join(dir, "dist");
  const proof = join(dir, "proof");
  const pack = join(dist, "seatlock.v5");
  const policyPath = join(dist, "policy.json");
  const pin = await load(join(dist, "pin.json"));
  const bytes = await readFile(pack);
  const image = openKnowledgeImageV5(bytes);
  const policy = await load(policyPath);
  assert.deepEqual(policy, boxPolicy());
  assert.deepEqual(pin, {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    stateRoot: image.stateRoot,
  });
  const bundle = join(proof, "bundle.json");
  const get = join(proof, "get.json");
  async function cli(...args) {
    const { stdout } = await exec(process.execPath, [
      "node_modules/@knolo/cli/bin/knolo.mjs", "receipt", ...args,
    ], { timeout: 30000 });
    return stdout;
  }

  if (work) {
    await mkdir(proof);
    const config = join(work, "mcp.json");
    const auditDir = join(work, "audit");
    await mkdir(auditDir);
    await save(config, {
      agentId: "seatlock", sessionId: "public-example", auditDir,
      mounts: [{
        id: "seatlock", path: pack, ...pin, policyPath,
        agents: ["seatlock"], principal: "box:reader",
      }],
    });
    const { receiptId, records } = await retrieve(config, pin);
    await cli("export", receiptId, "--config", config, "--out", bundle, "--redact");
    await save(get, records);
  }

  const verify = JSON.parse(await cli("verify", bundle, "--pack", pack));
  const cite = JSON.parse(await cli("cite", bundle, "--pack", pack));
  const { receipt, policy: recordedPolicy } = await load(bundle);
  assert.deepEqual(recordedPolicy, policy);
  assert(verify.ok && verify.redactedCaller && verify.decision === "allow");
  assert.equal(verify.integrity, "record-and-replay");
  assert.equal(verify.receiptId, receipt.receiptId);
  assert.equal(verify.byteSha256, pin.sha256);
  assert.equal(verify.stateRoot, pin.stateRoot);
  assert.deepEqual(cite.pack, { byteSha256: pin.sha256, stateRoot: pin.stateRoot });
  assert.equal(receipt.imageId, "seatlock");
  assert.equal(receipt.query, query);

  // The receipt replays the search. Separately bind each get to the returned
  // interval and to the full chunk bytes before interpreting the data.
  const records = await load(get);
  assert.deepEqual(records.map(({ objectId, start, end }) => ({ objectId, start, end })),
    receipt.returned);
  const report = Object.fromEntries(records.map(record => {
    assert.equal(record.stateRoot, pin.stateRoot);
    assert.equal(record.imageId, receipt.imageId);
    return solve(record, image);
  }));
  assert.equal(records.length, 3);
  assert.deepEqual(Object.keys(report).sort(), [
    "knowledge/concentrated.md", "knowledge/distributed.md", "knowledge/pair.md",
  ]);
  for (const [name, data] of Object.entries({ verify, cite, report })) {
    const path = join(proof, name + ".json");
    if (work) await save(path, data);
    else assert.deepEqual(await load(path), data, `${path} differs from replay`);
  }
  console.log(`Verified ${verify.receiptId}  ${verify.integrity}  caller redacted`);
  console.log(JSON.stringify(pin, null, 2));
  for (const [name, { slots, scenarios }] of Object.entries(report)) {
    const { verdict, minimumSlots, finish, stall } = scenarios.any;
    console.log(`\n${name} at ${slots} slots: any ${verdict}, FIFO ${scenarios.fifo.verdict}, child-first ${scenarios["child-first"].verdict}`);
    console.log(`  Any-order guarantee: ${minimumSlots}   finish: ${finish?.join(" ") ?? "-"}   stall: ${stall?.join(" ") ?? "-"}`);
  }
  console.log(`\nEvidence: ${dir}`);
}

const [mode, path] = process.argv.slice(2);
if (mode === "verify") {
  await run(resolve(path ?? "."));
} else if (["build", "demo"].includes(mode) && !path) {
  const dir = await mkdtemp(join(tmpdir(), "seatlock-"));
  const work = join(dir, "work");
  try {
    await mkdir(work);
    const dist = join(dir, "dist");
    if (mode === "build") await build(dist, work);
    else await cp("dist", dist, { recursive: true });
    await run(dir, work);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
} else {
  throw new Error("Usage: node scripts/seatlock.mjs build | demo | verify [directory]");
}
