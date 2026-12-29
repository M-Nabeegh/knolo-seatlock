# Nested worker starvation example | Two reviewers

Two reviewers each need a checker. At two slots, A then B leaves both
checkers queued and no free slot. A, a, B, b finishes at the same capacity.
FIFO stalls because B was already waiting. Giving children priority lets
a finish before B starts. If dispatch order is unknown, reserve three slots
for this forest to guarantee completion.

```json
{"slots":2,"policy":"any","roots":[{"id":"A","children":[{"id":"a"}]},{"id":"B","children":[{"id":"b"}]}]}
```
