// Build a self-contained file that also works when opened directly from disk.
import { readFile, writeFile } from "node:fs/promises";

const local = name => new URL(name, import.meta.url);
const template = await readFile(local("viewer.template.html"), "utf8");
const solver = await readFile(local("solver.mjs"), "utf8");
const marker = "/* EMBED_SOLVER */";
if (template.split(marker).length !== 2 || /<\/script/i.test(solver)) {
  throw new Error("Cannot safely embed the solver in the viewer template");
}
const html = template.replace(marker, () => solver);
const target = local("seatlock.html");
if (process.argv.length === 2) {
  await writeFile(target, html);
} else if (process.argv.length === 3 && process.argv[2] === "--check") {
  if (await readFile(target, "utf8") !== html) {
    throw new Error("Offline replay is stale. Run npm run viewer.");
  }
} else {
  throw new Error("Usage: node render.mjs [--check]");
}
