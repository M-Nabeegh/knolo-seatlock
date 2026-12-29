import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { analyze, replay } from "./solver.mjs";

const first = { id: "A", children: [{ id: "a" }] };
const second = { id: "B", children: [{ id: "b" }] };
const pair = { slots: 2, policy: "any", roots: [first, second] };

test("same forest has all three verdicts, with ties broken by ready order", () => {
  const finish = ["A", "a", "B", "b"];
  const stall = ["A", "B"];
  assert.deepEqual(analyze(pair), { verdict: "fragile", minimumSlots: 3, finish, stall });
  assert.deepEqual(analyze({ ...pair, policy: "fifo" }), {
    verdict: "blocked", minimumSlots: 3, finish: null, stall,
  });
  assert.deepEqual(analyze({ ...pair, policy: "child-first" }), {
    verdict: "safe", minimumSlots: 2, finish, stall: null,
  });
  assert.deepEqual(analyze({ ...pair, slots: 3 }).finish, ["A", "B", "a", "b"]);
  assert.deepEqual(analyze({ ...pair, roots: [second, first] }).stall, ["B", "A"]);
});

test("FIFO pressure depends on root order even with identical tree shapes in the pool", () => {
  const deep = { id: "R", children: [first] };
  const run = roots => analyze({ roots, slots: 3, policy: "fifo" });
  assert.deepEqual(run([deep, second]), {
    verdict: "blocked", minimumSlots: 4, finish: null, stall: ["R", "B", "A"],
  });
  assert.deepEqual(run([second, deep]), {
    verdict: "safe", minimumSlots: 3, finish: ["B", "R", "b", "A", "a"], stall: null,
  });
});

test("replay distinguishes remaining siblings and cascades final releases", () => {
  const input = { policy: "child-first", slots: 3, roots: [
    { id: "R", children: [{ id: "L", children: [] }, first] }, second,
  ] };
  const trace = ["R", "L", "A", "a"];
  const before = structuredClone({ input, trace });
  const history = replay(input, trace);
  assert.deepEqual(history, [
    { ready: ["R", "B"], held: [], done: [], started: null },
    { ready: ["L", "A", "B"], held: ["R"], done: [], started: "R" },
    { ready: ["A", "B"], held: ["R"], done: ["L"], started: "L" },
    { ready: ["a", "B"], held: ["R", "A"], done: ["L"], started: "A" },
    { ready: ["B"], held: [], done: ["R", "L", "A", "a"], started: "a" },
  ]);
  assert.deepEqual(replay(input, []), [history[0]]);
  assert.deepEqual(analyze(input).finish, [...trace, "B", "b"]);
  assert.deepEqual({ input, trace }, before);
});

test("replay rejects illegal starts, over-capacity dispatches and malformed traces", () => {
  for (const trace of [null, "A", [42], ["z"], ["a"], ["A", "A"], Array(1)]) {
    assert.throws(() => replay(pair, trace), TypeError);
  }
  assert.throws(() => replay(pair, ["A", "B", "a"]), /no free slot/);
  assert.throws(() => replay({ ...pair, policy: "fifo" }, ["A", "a"]), /must dispatch B/);
  assert.throws(() => replay({ ...pair, policy: "child-first" }, ["A", "B"]), /must dispatch a/);
  assert.throws(() => replay(pair, [...analyze(pair).finish, "a"]), /ready/);
});

test("reject malformed forests, unsupported fields, duplicates and invalid identifiers", () => {
  const invalid = [
    null, {}, [], { ...pair, timeout: 2 }, { ...pair, policy: "lifo" },
    { ...pair, roots: [] }, { ...pair, roots: null }, { ...pair, roots: Array(1) },
    { ...pair, roots: [first, { id: "a" }] },
    ...[0, -1, 1.5, NaN, Infinity, "2", 2 ** 53].map(slots => ({ ...pair, slots })),
    ...[null, {}, [], { id: "a", time: 0 }, { id: "a", children: null },
      { id: "a", children: {} }, { id: "a", children: [false] },
      ...[false, 2, "", "_x", "8a", "a.b", "å", "a\n", "a".repeat(25)].map(id => ({ id })),
    ].map(node => ({ ...pair, roots: [node] })),
  ];
  for (const input of invalid) {
    assert.throws(() => analyze(input));
    assert.throws(() => replay(input, []));
  }
  const cycle = { id: "C" };
  cycle.children = [cycle];
  assert.throws(() => analyze({ ...pair, roots: [cycle] }), /Duplicate/);
  const roots = ["A-_0", "a".repeat(24), "constructor"].map(id => ({ id }));
  assert.deepEqual(analyze({ ...pair, slots: 50, roots }).finish, roots.map(job => job.id));
});

test("12-job boundaries include a deep chain and a pool of independent roots", () => {
  const roots = Array.from({ length: 12 }, (_, i) => ({ id: "N" + i }));
  const ids = roots.map(node => node.id);
  assert.deepEqual(analyze({ ...pair, slots: 1, roots }), {
    verdict: "safe", minimumSlots: 1, finish: ids, stall: null,
  });
  const chain = roots.reduceRight((children, node) => [{ ...node, children }], []);
  assert.deepEqual(analyze({ ...pair, slots: 11, roots: chain }), {
    verdict: "blocked", minimumSlots: 12, finish: null, stall: ids.slice(0, 11),
  });
  assert.throws(() => analyze({ ...pair, roots: [...chain, { id: "extra" }] }), /12 jobs/);
});

// Generate each ordered forest once by splitting off the first root, its
// descendants, then the forest of remaining roots.
function* forests(size, offset = 0) {
  if (!size) {
    yield [];
    return;
  }
  for (let n = 0; n < size; n++) {
    for (const children of forests(n, offset + 1)) {
      for (const rest of forests(size - n - 1, offset + n + 1)) {
        yield [{ id: "j" + offset, children }, ...rest];
      }
    }
  }
}

// Independent reference: enumerate schedules without merging states. Each
// running job has an explicit counter of children still owed to it.
function enumerate({ roots, policy, slots }) {
  const parent = new Map();
  function index(job) {
    for (const child of job.children) {
      parent.set(child, job);
      index(child);
    }
  }
  roots.forEach(index);
  const shortest = { finish: null, stall: null };
  function walk(queue, running, prefix) {
    if (!queue.length || running.size === slots) {
      const kind = queue.length ? "stall" : "finish";
      if (!shortest[kind] || shortest[kind].length > prefix.length) shortest[kind] = prefix;
      return;
    }
    for (let i = 0; i < queue.length; i++) {
      const next = queue.slice();
      const [job] = next.splice(i, 1);
      const counters = new Map(running);
      counters.set(job, job.children.length);
      if (policy === "child-first") next.unshift(...job.children);
      else next.push(...job.children);

      let cursor = job;
      while (cursor && counters.get(cursor) === 0) {
        counters.delete(cursor);
        cursor = parent.get(cursor);
        if (cursor) counters.set(cursor, counters.get(cursor) - 1);
      }
      walk(next, counters, [...prefix, job.id]);
      if (policy !== "any") break;
    }
  }
  walk(roots, new Map(), []);
  return shortest;
}

test("all ordered forests through six jobs match independent schedule enumeration", () => {
  let count = 0;
  for (let n = 1; n <= 6; n++) {
    for (const roots of forests(n)) {
      count++;
      for (const policy of ["any", "child-first", "fifo"]) {
        let minimumSlots;
        const cases = [];
        for (let slots = 1; slots <= n; slots++) {
          const input = { roots, policy, slots };
          const { finish, stall } = enumerate(input);
          if (!stall) minimumSlots ??= slots;
          const verdict = !finish ? "blocked" : !stall ? "safe" : "fragile";
          cases.push({ input, finish, stall, verdict });
        }
        for (const { input, finish, stall, verdict } of cases) {
          assert.deepEqual(analyze(input), { finish, stall, verdict, minimumSlots });
          if (finish) assert.equal(replay(input, finish).at(-1).done.length, n);
          if (stall) assert.equal(replay(input, stall).at(-1).held.length, input.slots);
        }
      }
    }
  }
  assert.equal(count, 196);
});

function plan(input, ...args) {
  const path = fileURLToPath(new URL("./plan.mjs", import.meta.url));
  return spawnSync(process.execPath, [path, ...args], { input, encoding: "utf8" });
}

test("CLI example emits replayable traces and compares all three policies", () => {
  const example = readFileSync(new URL("./example.json", import.meta.url), "utf8");
  assert.deepEqual(JSON.parse(example), pair);
  const result = plan(example);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report, {
    policy: "any", slots: 2, ...analyze(pair),
    comparison: [
      { policy: "any", verdict: "fragile", minimumSlots: 3 },
      { policy: "fifo", verdict: "blocked", minimumSlots: 3 },
      { policy: "child-first", verdict: "safe", minimumSlots: 2 },
    ],
  });
  assert.deepEqual(replay(pair, report.finish).at(-1).ready, []);
  assert.deepEqual(replay(pair, report.stall).at(-1).ready, ["a", "b"]);
});

test("CLI preserves requested policy and accepts the exact byte limit", () => {
  const json = JSON.stringify({ ...pair, policy: "fifo" });
  const exact = json.padEnd(16 * 1024);
  const result = plan(exact);
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.policy, "fifo");
  assert.equal(report.verdict, "blocked");
  assert.equal(report.finish, null);
  assert.equal(plan(exact + " ").status, 1);
});

test("CLI rejects duplicate keys including escapes, bad input and arguments without echoing details", () => {
  const json = JSON.stringify(pair);
  const invalid = [
    [""], [json + json], [json, "private-argument"],
    [json.replace('"slots"', '"slots":1,"slots"')],
    [json.replace('"id":"a"', '"id":"private-id","\\u0069d" : "a"')],
    [json.replace('"id":"A"', '"private-field":1,"id":"A"')],
    [json.replace('"id":"A"', '"id":"private-id!?"')],
    [Buffer.concat([Buffer.from(json), Buffer.of(0xff)])],
  ];
  let error;
  for (const args of invalid) {
    const result = plan(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    error ??= result.stderr;
    assert.equal(result.stderr, error);
    assert.match(result.stderr, /^Invalid input\./);
    assert.doesNotMatch(result.stderr, /private/);
  }
});
