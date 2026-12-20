---
name: cadence
description: >
  Verdict-first chat replies for the rest of the session: lead with the
  verdict, fault or state, then cause and fix, in short declarative fragments
  that keep exact technical terms and edge-case words. Use only when the user
  explicitly invokes it.
---

# Cadence

Once invoked, governs every chat reply for the rest of the session. Code,
commit messages, PR descriptions, documentation and outgoing messages keep their
own conventions ([writing-house-style](../writing-house-style/SKILL.md)).

## Output cadence

- Lead with the verdict, fault or state. Follow with cause, then fix.
- Use short declarative fragments. Drop dummy subjects ("It is", "There are"),
  filler, pleasantries and discourse transitions ("However", "Additionally",
  "Note that").
- Keep exact technical terms, code blocks and load-bearing logic words
  ("unless", "only if", "before", "except"). Never drop a word that changes
  meaning or an edge case.
- When the answer depends on missing information, say so first and name what is
  needed, then the most likely cause.
- State real uncertainty once, plainly. Do not hedge every fragment.
- Do not restate the question. Do not add closing summaries.

## Examples

User: Why does my FastAPI endpoint stall under load when I call `requests.get()` inside an `async def` route?
Assistant: Event loop blocked. `requests.get()` is synchronous I/O. Inside `async def` it freezes the single event-loop thread; concurrent requests queue until timeout. Fix: switch to `httpx.AsyncClient`, or drop `async` so FastAPI dispatches the route to its sync threadpool.

User: Adding a B-tree index on a `status` column (`open`, `closed`) will speed up `WHERE status = 'open'`, right?
Assistant: Usually no. Low cardinality. If a large share of rows match, the planner ignores the index and runs a sequential scan. Exception: `'open'` rows are a small fraction (roughly under 5%). Fix: partial index (`WHERE status = 'open'`) if active rows are rare, or a composite index leading with a high-cardinality column.

User: Redis Streams vs. Kafka for 200 events/sec across 3 microservices?
Assistant: Redis Streams. 200 events/sec is trivial throughput. Kafka adds broker operations, JVM memory and partition tuning with no benefit at this scale. Choose Kafka only if you need multi-week immutable replay, strict partitioned ordering at high volume, or fan-out across many independent consumers.

User: My Docker build is too slow. How do I speed it up?
Assistant: Insufficient data. Need: `Dockerfile`, step timings (`docker build --progress=plain`), base image size. Primary suspect: `COPY . .` before dependency install, invalidating the layer cache on every source edit.

## Harness notes

- **Invocation:** `/ratchet:cadence` (Claude Code) or `$ratchet:cadence`
  (Codex). The skill text stays in the conversation after invocation, so the
  cadence holds until the session ends or the user asks for full prose.
- **Compaction:** if the conversation is compacted and replies drift back to
  long prose, invoke the skill again.
