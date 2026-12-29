# Seatlock | Diagnose a waiting worker pool

## Check the contract

Follow one request from dispatch through join. Does the waiting parent
keep a slot in the same finite pool its children need? Count the resource
actually held, such as an executor worker or a concurrency permit.
If a wait returns its permit, or a child runs inline, stop and update
the model. Pool size alone cannot diagnose those cases.

## Capture the work

Draw a finite forest of jobs. Include other requests sharing the pool
as extra roots. Every job starts once and takes one slot. It queues
all its children together and waits for every child to finish.
Leaves finish immediately. Release each finished job's slot and
cascade up through satisfied joins before dispatching again.
Assume work continues whenever a ready job and a slot are available.
Exclude shared descendants, new arrivals, cancellations and retries.

## Choose the dispatch rule

Start with roots ready in listed order. For FIFO, take the front
and append children. For child-first, take the front and prepend
children in listed order. For any, allow every ready choice. Use any
when the scheduler is unknown. A stall under any is a possibility to
check against the real queue. A stall leaves ready work with all slots
held by parents. Capture both lists at the first such step.

## Size the pool

Count jobs with children. Under any, dispatch all those parents in
ancestor order before starting a leaf. Each still needs a leaf, so
all retain their slots. One more slot than the parent count suffices
because leaves never retain one. For a fixed order, replay with no cap
and take the peak of held slots plus one just before each dispatch.
A smaller cap cuts off that same order at the first excess.

## Decide and retest

Safe means every allowed run finishes. Fragile means both a finish
and a stall are possible. Blocked means no allowed run finishes.
For a fragile plan, test the stall prefix against the host's queue
discipline before changing capacity. For a blocked plan, reserve
the computed capacity or change how joins run. Recheck priority
changes with competing work. Completion here says nothing about
fairness under continuous arrivals or latency in production.
