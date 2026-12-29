import { analyze } from "./solver.mjs";

const maxBytes = 16 * 1024;

async function readPlan() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new RangeError();
    chunks.push(chunk);
  }
  const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
    .decode(Buffer.concat(chunks));
  const plan = JSON.parse(json);

  // Now that the grammar is known valid, scan only object braces and quoted
  // strings. A following colon identifies a key. Decode escapes before testing
  // uniqueness, because JSON.parse alone keeps only the last occurrence.
  const scopes = [];
  const tokens = /[{}]|("(?:[^"\\]|\\.)*")(\s*:)?/g;
  for (const [token, quoted, colon] of json.matchAll(tokens)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (colon) {
      const key = JSON.parse(quoted);
      const keys = scopes.at(-1);
      if (keys.has(key)) throw new TypeError();
      keys.add(key);
    }
  }
  return plan;
}

try {
  if (process.argv.length !== 2) throw new TypeError();
  const input = await readPlan();
  const result = analyze(input);
  const comparison = ["any", "fifo", "child-first"].map(policy => {
    const { verdict, minimumSlots } = policy === input.policy
      ? result : analyze({ ...input, policy });
    return { policy, verdict, minimumSlots };
  });
  const report = { policy: input.policy, slots: input.slots, ...result, comparison };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch {
  process.stderr.write("Invalid input. Run node plan.mjs < example.json with one UTF-8 JSON plan (max 16384 bytes, unique keys).\n");
  process.exitCode = 1;
}
