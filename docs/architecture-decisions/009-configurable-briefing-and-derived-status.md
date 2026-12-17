# ADR 009: Configurable work-package briefing and evidence-derived status

- **Status:** accepted
- **Date:** 2026-12-17
- **Amends:** [ADR 008](008-always-on-work-packages.md) (briefing content and
  status source)

## Context

ADR 008 injects a `<ratchet-work-packages>` briefing on every `startup`,
`resume`, `clear`, and `compact` in a repository with
`.ratchet/work-packages.yaml`. The briefing lists every active, ready, and
blocked package, up to 50 untracked GitHub issue titles, and a paragraph of
standing rules. Measured with the Claude tokenizer on the two repositories
that commit a ledger on their default branch, that is 2,068 tokens for a
102-package ledger and 1,715 tokens for a 117-package ledger, paid again after
each compaction and resume. Most sessions in those repositories are not about
the ledger.

The briefing is also wrong in a way that costs more than tokens. Completion
depends on an agent remembering to set `status: done`. PRs merged in the
GitHub UI, closed, or abandoned never update the ledger. In the 102-package
ledger, 11 packages were listed as active; of the 7 whose PRs could be
checked, 4 had merged (one in July) and 1 had been closed unmerged. Every new
session was told that work was in progress when it was not.

ADR 008 rejected GitHub as the work-package store (Option B) because it
requires network access at session start and cannot be updated atomically with
the code. That reasoning still holds for the store. It does not rule out
reading PR state as evidence about entries the ledger already holds.

## Options considered

### Option A — Keep the full briefing; fix status by convention

Leave the injection as is and strengthen the skill's instruction to update the
ledger.

- Pros: no behavior change; ADR 008 stands unchanged.
- Cons: the instruction already exists and is not followed for PRs merged
  outside an agent session. Token cost grows with the ledger.
- Future-feature fit: poor; staleness compounds over time.

### Option B — One-line summary by default; evidence-derived status (chosen)

Add `.ratchet/config.yaml` (`briefing: off | summary | full`,
`untracked_issues`, `pr_gate`, `stale_days`) with environment overrides. The
default summary carries counts plus the next three ready packages with their
open blockers and `Unblock-with` defaults, and escalates to `full` on a branch
that belongs to an unfinished package or while a `swe-loop` is active. For
started packages, a PR `ref` is resolved with `gh` (cached, with a fallback to
the ledger status) and a branch's last commit time is read from git; merged
means done, closed unmerged or idle beyond `stale_days` means `stale?`. A sync
script writes merged statuses back and archives finished lanes.

- Pros: 186 and 598 tokens on the two measured ledgers instead of 2,068 and
  1,715, while the `Unblock-with` defaults for the work an agent is most likely
  to pick up stay in view. Active entries reflect PR state.
- Cons: a session that starts a new package on a fresh branch sees the summary,
  not every package, until the branch carries the package ID or the ledger
  names the branch. The hook makes network calls when PR refs exist.
- Future-feature fit: the same evidence drives the PR gate and the sync.

### Option C — Summary without blockers

The brief's original summary: counts and three package IDs.

- Pros: about 110 to 130 tokens.
- Cons: drops the `Unblock-with` defaults that ADR 008 put in the briefing so
  agents build the safe default instead of stalling on an open blocker.

## Decision

Choose Option B.

- `briefing` defaults to `summary`. `off` injects no ledger block; the
  `<ratchet-swe-loop>` cursor briefing is always injected because loop
  recovery depends on it. `full` is the ADR 008 listing plus `Stale?` and
  `Merged but not marked done` sections.
- The standing rules move from the injected briefing into the
  `work-packages` skill; they are instructions, not state.
- `untracked_issues` defaults to off. When on, `summary` reports a count and
  `full` reports titles. Issues are read with the REST API (`gh api`), which
  also works where GraphQL is unavailable.
- Evidence is read only for packages the ledger marks as started (`claimed`,
  `in_progress`, `in_review`). On a `todo` package a `ref` is context: in the
  measured ledgers several `todo` packages point at the source PR their lane
  was split from, and treating that merged PR as delivery would mark unstarted
  work done.
- PR state is cached under `~/.cache/ratchet/` (10 minutes for open, 6 hours
  for closed, 30 days for merged). Lookups run in parallel with a per-call
  timeout so the hook stays inside its 10-second budget. Any failure leaves
  the ledger status in place; the ledger stays the store.
- `gh pr create` is gated on a package status change rather than any edit to
  the file. When packages belong to the branch (by `ref` or by package ID as a
  whole token in the branch name), one of them must change. `pr_gate: false`
  disables this gate and keeps the workspace-mode commit/push block.
- `skills/work-packages/scripts/sync.mjs` rewrites merged packages to `done`,
  reports `stale?` packages without changing them, moves lanes whose packages
  are all done to `.ratchet/archive/work-packages-<lane>.yaml`, and removes
  archived IDs from remaining `depends_on` lists. The hooks never read
  `archive/`.

## Acceptance criteria (EARS)

- WHEN `.ratchet/config.yaml` is absent THE SYSTEM SHALL inject the summary
  briefing: counts of active, ready, and blocked packages and the next three
  ready packages with their open blockers' `Unblock-with` defaults.
- WHEN `briefing` is `off` THE SYSTEM SHALL inject no ledger content and SHALL
  still inject an active `swe-loop` cursor.
- WHEN the current branch belongs to an unfinished package or a `swe-loop` is
  active THE SYSTEM SHALL escalate `summary` to `full`.
- WHEN an environment variable sets a configuration key THE SYSTEM SHALL use
  it over `.ratchet/config.yaml`, and the file over the default; an invalid
  value SHALL fall through to the next source.
- WHEN a started package's PR `ref` is merged THE SYSTEM SHALL count it as done
  and SHALL NOT list it as active.
- WHEN a started package's PR `ref` is closed without merging, or its branch
  has no commits for `stale_days`, THE SYSTEM SHALL show it as `stale?`.
- WHEN `gh` fails or times out THE SYSTEM SHALL use the ledger status.
- WHEN a branch changes no package status THE SYSTEM SHALL block
  `gh pr create`, unless `pr_gate` is false.
- WHEN the sync runs THE SYSTEM SHALL write merged statuses back, archive
  lanes whose packages are all done, and leave `stale?` packages unchanged.

## Feature overview

```mermaid
graph LR
    Session(["SessionStart / compact"])
    Hook{"hooks/session-start.mjs
    briefing level?"}
    WP[(".ratchet/work-packages.yaml")]
    Config[(".ratchet/config.yaml")]
    GH["GitHub PR state
    (cached)"]
    Summary["Summary briefing
    counts + next 3 + blockers"]
    Full["Full briefing"]
    Sync["work-packages sync"]
    Archive[(".ratchet/archive/")]

    Session -->|"① trigger"| Hook
    Hook -->|"② read level"| Config
    Hook -->|"③ read ledger"| WP
    Hook -->|"④ resolve started refs"| GH
    Hook -->|"⑤ default"| Summary
    Hook -->|"⑤ package branch or swe-loop"| Full
    Sync -->|"⑥ write merged as done"| WP
    Sync -->|"⑦ move finished lanes"| Archive

    class Hook decision
    class Summary,Full success
    class GH transport

    classDef success   fill:#d3f9d8,stroke:#2f9e44,color:#1a3620
    classDef transport fill:#d0ebff,stroke:#1971c2,color:#0b3866
    classDef protocol  fill:#fff3bf,stroke:#e8a400,color:#5c4500
    classDef blocked   fill:#ffe3e3,stroke:#e03131,color:#5c1a1a
    classDef decision  fill:#e5dbff,stroke:#7048e8,color:#2c1a5c
```

## Consequences

Sessions that are not about the ledger carry about a tenth of the previous
briefing, and no session is told that merged or abandoned work is in progress.
The ledger still needs a `ref` or a package ID in the branch name for the hooks
to connect a branch to its package; packages without one keep their ledger
status. Repositories that relied on the full listing or on untracked issue
titles set `briefing: full` or `untracked_issues: true`.
