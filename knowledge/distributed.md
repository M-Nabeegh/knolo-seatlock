# Nested worker starvation example | Three delegating branches

Moving b to B and c to C changes who waits. At three slots R, A, B
can fill the pool. Even four slots can stall on R, A, B, C. Five
guarantee completion under arbitrary dispatch. At three, try
R, A, a, B, b, C, c. Finishing each branch releases its parent slot.

```json
{"slots":3,"policy":"any","roots":[{"id":"R","children":[{"id":"A","children":[{"id":"a"}]},{"id":"B","children":[{"id":"b"}]},{"id":"C","children":[{"id":"c"}]}]}]}
```
