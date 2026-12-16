# Implementation decisions: <slug>

Choices made during Phase 3 that the approved ADR does not cover. Append one
row per choice while implementing; Gate B presents this ledger before the
diff. A choice that contradicts the ADR is not an entry: stop and apply
non-negotiable 6 (return to Phase 0).

Record a choice when another competent implementer could reasonably have
chosen differently: an error-handling or retry style, a data or schema shape,
a new dependency, a new configuration key or environment variable, a new
public name or API surface, a persistence or caching choice, a concurrency
model, or a deviation from an existing repository convention.

| ID | Task | Decision | Rejected alternative | Why | ADR relation |
|---|---|---|---|---|---|
| D1 | T1 | | | | not covered / refines <ADR section> |

If a task made no such choice, record `none` against that task in
`state.md`'s task status, not here.
