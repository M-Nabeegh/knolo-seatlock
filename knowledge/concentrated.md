# Nested worker starvation example | One delegating branch

Compare with three delegating branches. Both plans have seven jobs,
level widths 1, 3, 3 and depth three counting the root. Here B and C
do the work themselves. Only R and A can hold slots across dispatches.
Three slots guarantee progress even when A starts immediately after R.

```json
{"slots":3,"policy":"any","roots":[{"id":"R","children":[{"id":"A","children":[{"id":"a"},{"id":"b"},{"id":"c"}]},{"id":"B"},{"id":"C"}]}]}
```
