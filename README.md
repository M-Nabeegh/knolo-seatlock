# Seatlock

**Can an agent finish the checks it delegates?** Two reviewers share two worker slots. Each launches one citation check and holds its slot until the check returns. Start both reviewers first and their checks wait forever. Start the first check before the second reviewer and everyone finishes.

[Download the ZIP](https://github.com/M-Nabeegh/knolo-seatlock/archive/refs/heads/main.zip), extract it and open `seatlock.html` in a browser. It runs offline. Switch between the two schedules, then change the queue policy or add a slot.

![Seatlock replay of a nested agent workflow](preview.png)

The browser replay also has **Analyze a local plan**. Paste one plan JSON object and choose **Analyze pasted plan** to inspect its result, policy comparison and finish/stall traces without uploading or saving it. Custom plans use the `slots` and `policy` in the pasted object; the preset controls remain available for the three shipped examples. The editor applies the same 16 KiB, unique-key, 1–12-job and identifier checks as `plan.mjs`.

## Test a plan without installing packages

Use Node 22 from the repository root.

```sh
node plan.mjs < example.json
npm test
```

In [the example](example.json), A and B are reviewers. Lowercase a and b are their respective checks. The solver returns dispatch sequences you can replay, plus the smallest capacity that guarantees completion.

| Queue policy | Two slots | Example dispatch order | Slots for a guarantee |
| --- | --- | --- | ---: |
| Any ready job | Fragile | A → B stalls. A → a → B → b finishes. | 3 |
| First in, first out | Blocked | A → B stalls. Both checks are still queued. | 3 |
| Children first | Safe | A → a → B → b finishes. | 2 |

Safe means all permitted schedules finish. Blocked means none finish. Fragile means both outcomes are possible. In each case the guarantee depends on the [worker contract](knowledge/playbook.md). A job takes one slot, queues its children together, and waits for all of them. A leaf finishes immediately. Before the next dispatch, release all slots whose work is complete. The model assumes a finite batch and no idle time when work can start.

### Immediate-child dispatch and proof scope

Dispatching a job makes **only its immediate `children`** eligible; a grandchild cannot skip its parent. The parent keeps its slot while its descendants run and releases it after its last child completes, before the next dispatch. This is the worker contract being replayed, not a universal agent-runtime rule. Shared children, retries, cancellations, timeouts, new arrivals, and parents that release early are outside the model.

The solver tests exhaustively enumerate ordered forests through six jobs under all three queue policies and capacities, plus explicit 12-job boundaries. That evidence covers this finite scheduling model only. A Knolo receipt proves the integrity of the recorded image and retrieval; it does not prove a custom plan, a production worker implementation, or the solver's general correctness.

To check your own batch, replace the roots in the example. Give each job a unique ID of 1–24 characters starting with an ASCII letter, followed by letters, digits, underscores or hyphens. Use optional nested `children` arrays, 1–12 jobs total, a positive safe integer for `slots`, and `any`, `fifo` or `child-first` for `policy`. Supply one UTF-8 JSON object up to 16 KiB with unique keys. Keep stdout private if job names are sensitive. The calculation runs locally.

**Check your host before acting.** A parent that gives back its slot while waiting changes the answer. The model excludes shared children, retries, cancellations and new arrivals. It predicts neither latency nor production fairness.

## Replay the Knolo evidence

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
npm run test:proof
npm run demo
node_modules/.bin/knolo receipt verify proof/bundle.json --pack dist/seatlock.v5
node_modules/.bin/knolo receipt cite proof/bundle.json --pack dist/seatlock.v5
```

The [pinned image](dist/pin.json) contains the playbook and three synthetic plans. A local MCP search retrieves the examples. The solver reads the plans from the retrieved passages. Compare [one delegating branch](knowledge/concentrated.md) with [three](knowledge/distributed.md). Both have seven jobs and level widths of 1, 3, 3. Yet an arbitrary scheduler needs **three slots for one and five for the other** to guarantee completion.

[Retrieval](proof/get.json) · [Decisions](proof/report.json) · [Receipt](proof/bundle.json) · [Verification](proof/verify.json) · [Citation](proof/cite.json)

The shipped [verification output](proof/verify.json) reports `"ok": true` for `qr_77554dd3562f40029c7028d2` with caller redaction.

```text
sha256     ae938b0fd93fdad5aac21ee78962af133e09672fb550df47feae96dc2c9a4f44
stateRoot  sha256-44a36bde246af655edf48a9c1eb9d8ed64af4f1b20821fe228d55bf0d138b5b1
```

`npm run verify` checks the shipped evidence. `npm run test:proof` checks that edited records, decisions and citations fail verification. `npm run demo` runs a fresh search on the shipped image. `npm run build` first builds a new image from `knowledge/`. Both fresh runs print a temporary directory with their own pins and evidence. If the viewer falls out of sync with the solver or template, `npm test` fails. To rebuild it, run `npm run viewer`.

The receipt shows the recorded search replays against the pinned image. The verifier separately compares every retrieved passage with the image and reruns the calculation. An independent simulator enumerates schedules for every ordered forest of one to six jobs, across three policies and every capacity from one to the job count. That gives 3,234 comparisons. No private plan is sent to MCP.

## License and authorship

[Apache-2.0](LICENSE). OpenAI Codex agents designed, implemented and tested Seatlock. Claude Opus 5.6 provided a static review. Codex handled submission. All example workflows are synthetic.
