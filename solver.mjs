// Each dispatch consumes one free slot. A job gives it back once its entire
// subtree has started, since leaves and newly unblocked ancestors finish at once.
const MAX_JOBS = 12;

function fields(value, path, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(`${path} must be an object`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (!allowed.includes(key)) throw new TypeError(`Unsupported field ${path}.${String(key)}`);
  }
}

function list(value, path) {
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array`);
  if (value.length > MAX_JOBS) throw new RangeError(`At most ${MAX_JOBS} jobs are supported`);
  if (Reflect.ownKeys(value).length !== value.length + 1 ||
      Array.from(value.keys()).some(i => !Object.hasOwn(value, i))) {
    throw new TypeError(`${path} must be a dense array without extra fields`);
  }
  return value;
}

function compile(input) {
  fields(input, "input", ["slots", "policy", "roots"]);
  const { slots, policy, roots } = input;
  if (!Number.isSafeInteger(slots) || slots < 1) {
    throw new RangeError("slots must be a positive safe integer");
  }
  if (!["any", "fifo", "child-first"].includes(policy)) {
    throw new TypeError("policy must be any, fifo or child-first");
  }
  if (!list(roots, "roots").length) throw new RangeError("roots must not be empty");

  const jobs = [];
  const ids = new Set();
  function visit(node, path) {
    if (jobs.length >= MAX_JOBS) throw new RangeError(`At most ${MAX_JOBS} jobs are supported`);
    fields(node, path, ["id", "children"]);
    const { id } = node;
    if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(id)) {
      throw new TypeError(`${path}.id must match [A-Za-z][A-Za-z0-9_-]{0,23}`);
    }
    if (ids.has(id)) throw new TypeError(`Duplicate job id: ${id}`);
    ids.add(id);

    const bit = 1 << jobs.length;
    const job = { id, bit, subtree: bit, children: [] };
    jobs.push(job);
    if (Object.hasOwn(node, "children")) {
      const children = list(node.children, `${path}.children`);
      children.forEach((child, i) => {
        const next = visit(child, `${path}.children[${i}]`);
        job.children.push(next);
        job.subtree |= next.subtree;
      });
    }
    return job;
  }
  const ready = roots.map((node, i) => visit(node, `roots[${i}]`));
  return { jobs, policy, slots, initial: { mask: 0, ready } };
}

function dispatch({ mask, ready }, job, policy) {
  const pending = ready.filter(other => other !== job);
  return {
    mask: mask | job.bit,
    ready: policy === "child-first" ? job.children.concat(pending) : pending.concat(job.children),
  };
}

function holding(jobs, mask) {
  return jobs.filter(job => (mask & job.bit) && (mask & job.subtree) !== job.subtree);
}

function guaranteedSlots({ jobs, initial, policy }) {
  // Any-order can start all parents before the first leaf. No leaf can
  // retain a slot, so one more than the parent count is also sufficient.
  if (policy === "any") return 1 + jobs.filter(job => job.children.length).length;

  // For a fixed queue policy, capacity only truncates the unique order.
  // Measure the demand just before every start on the uncapped run.
  let peak = 0;
  let state = initial;
  while (state.ready.length) {
    peak = Math.max(peak, holding(jobs, state.mask).length + 1);
    state = dispatch(state, state.ready[0], policy);
  }
  return peak;
}

/** Find shortest terminal traces, breaking ties in ready queue order. */
export function analyze(input) {
  const model = compile(input);
  const { initial, jobs, policy, slots } = model;
  const queue = [{ state: initial, trace: [] }];
  const seen = new Set([0]);
  let finish = null;
  let stall = null;
  for (let head = 0; head < queue.length && !(finish && stall); head++) {
    const { state, trace } = queue[head];
    if (!state.ready.length) {
      finish ??= trace;
    } else if (holding(jobs, state.mask).length >= slots) {
      stall ??= trace;
    } else {
      const choices = policy === "any" ? state.ready : [state.ready[0]];
      for (const job of choices) {
        const next = dispatch(state, job, policy);
        // The started set fixes all held slots and all ready jobs. Queue
        // order is irrelevant for any-order and unique for fixed policies.
        if (seen.has(next.mask)) continue;
        seen.add(next.mask);
        queue.push({ state: next, trace: trace.concat(job.id) });
      }
    }
  }
  return {
    verdict: !stall ? "safe" : finish ? "fragile" : "blocked",
    minimumSlots: guaranteedSlots(model),
    finish,
    stall,
  };
}

/** Validate a dispatch prefix and return the initial and post-dispatch states. */
export function replay(input, trace) {
  const { initial, jobs, policy, slots } = compile(input);
  list(trace, "trace");
  let state = initial;
  function snapshot(started) {
    const { ready, mask } = state;
    return {
      ready: ready.map(job => job.id),
      held: holding(jobs, mask).map(job => job.id),
      done: jobs.filter(job => (mask & job.subtree) === job.subtree).map(job => job.id),
      started,
    };
  }
  const history = [snapshot(null)];
  trace.forEach((id, i) => {
    const job = state.ready.find(candidate => candidate.id === id);
    if (!job) throw new TypeError(`trace[${i}] must name a ready job`);
    if (history[i].held.length >= slots) throw new RangeError(`trace[${i}] has no free slot`);
    if (policy !== "any" && job !== state.ready[0]) {
      throw new TypeError(`trace[${i}] must dispatch ${state.ready[0].id} under ${policy}`);
    }
    state = dispatch(state, job, policy);
    history.push(snapshot(id));
  });
  return history;
}
