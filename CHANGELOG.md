# Changelog

## Unreleased

- Credited Matt Pocock's `mattpocock/skills` (MIT) for the vendored `grilling`
  and `grill-me` skills in `THIRD_PARTY_NOTICES.md`, the README, and each
  skill's frontmatter. The skill bodies are unchanged from upstream.
- Made the work-package briefing configurable through `.ratchet/config.yaml`
  and `RATCHET_WP_*` environment variables (ADR 009). The default is now a
  summary with the next three ready packages and their open blockers, about
  a tenth of the previous briefing; it escalates to the full listing on a
  package's branch or during a `swe-loop`. Untracked GitHub issues are opt-in,
  and the standing rules moved from the briefing into the `work-packages`
  skill. **Behavior change:** set `briefing: full` and
  `untracked_issues: true` to keep the previous output.
- Derived the status of started work packages from their PR or branch:
  merged PRs count as done, closed PRs and idle branches show as `stale?`.
  Added `skills/work-packages/scripts/sync.mjs` to write merged statuses back
  and archive finished lanes.
- `gh pr create` now requires a work-package status change, not just an edit
  to the ledger, and a branch that belongs to a package must change that
  package. `pr_gate: false` turns the gate off.
- Fixed active `swe-loop` detection for state files that record
  `Status: in progress`, as the template does.
- Added `node:test` coverage for the hooks and the sync script.
- `swe-loop`: added an implementation decision ledger (`decisions.md`)
  presented first at Gate B; a fresh-context Phase 6 design drift check;
  per-pass reviewer harness and model selection with cross-provider defaults;
  an adversarial executable review pass; deduplicated, severity-sorted
  findings; and mechanical check candidates for recurring findings, also in
  `consolidate`, which gains a repo-wide mode.
- `swe-loop`: moved author-specific conventions (integration branch override,
  documentation sources, cloud CLIs) into an optional `~/.ratchet/profile.md`.

## 0.6.0 (2026-11-08)

- Added standalone `frontend-quality` with a brand-neutral rubric, canonical
  query policy, throttled browser checks, deliberate failure fixtures and
  fresh-agent evaluation scenarios. Frontend work in every `swe-loop` profile
  uses the shipped skill for contracts, verification and evidence review.

## 0.5.0 (2026-11-02)

- Added `work-packages` skill and `.ratchet/` templates (`work-packages.yaml`,
  `human-dependencies.md`) with `SessionStart` and `PreToolUse` hooks for
  multi-session dark-launched delivery, untracked GitHub issue detection, active
  `swe-loop` cursor recovery, `workspace`-mode commit blocking, and `gh pr create`
  gating.
- Added `consolidate` skill and Phase 4 pre-review consolidation pass to remove
  prompt echoing, transition narration, and transitional scaffolding before
  review.
- Expanded `test-plan.md` and Phase 4/5/6 contracts to require defect, level,
  boundary, independent oracle, and failure proof per test.
- Added Phase 0 product/parity inventory for rebuilds and upstream preflight for
  external open-source contributions.
- Replaced `write-as-dejan` with `writing-house-style` and register-specific
  references (`documentation.md`, `pr-descriptions.md`, `messages.md`).
- Added standalone `grill-me` and `grilling` skills.

## 0.4.0 (2026-09-03)

- Added the explicitly invoked `diagram-loop` skill for phase-gated architecture
  diagrams and explainers with deterministic geometry and reviewable run state.
- Added a locked, isolated TypeScript renderer that emits a final PNG, boundary
  review frames, contact sheets, and optional MP4/WebM exports.
- Added mechanical validation for scene, asset, rendering, review, and provenance
  contracts, plus local and CI media-smoke coverage.

## 0.3.0 (2026-07-24)

- Added separate structural and narrative Mermaid conventions, five
  repository-grounded canonical examples, and an opt-in icon rendering track.
- Added a locked local Mermaid renderer with deterministic dark/light output,
  source-to-artifact checks, local Iconify data, and CI diagnostics for render
  drift.
- Reduced `state.md` to the current execution cursor, exact gate authority,
  task status, active exceptions, reviewed revision, and evidence references.
  Detailed design, test, review, verification, and delivery records now stay
  in the artifact that owns them.
- Replaced Phase 4's mandatory conversation pause with a persisted ordering
  boundary: write `test-plan.md`, record the completed boundary in `state.md`,
  then edit test code. The bugfix profile keeps red-before-green.
- Removed author-local loop paths from new committed ADR metadata.
- Added structural validation for the compact-state, test-intent ordering, and
  durable ADR template contracts.

## 0.1.0 (2026-07-19)

Initial release. Bootstraps the repo per ADR 001 (single skills tree, dual
native manifests, no build step).

- Added `swe-loop` skill, verbatim from `~/.claude/skills/swe-loop/`, plus an
  additive Harness notes section for Codex parity (invocation syntax,
  memory-file target, inline fallbacks for Claude-only built-in delegates).
- Added `write-as-dejan` skill, verbatim from
  `~/.claude/skills/write-as-dejan/`.
- Added Claude Code plugin and marketplace manifests, validated with
  `claude plugin validate .`.
- Added Codex plugin and marketplace manifests, grounded in published docs;
  not yet verified against a real Codex install.
- Added a structural CI validator (`tools/validate.py`, stdlib only) and a
  GitHub Actions workflow running it on push and PR.
- Added version-stamped transcripts of the Claude Code built-in `verify`,
  `code-review`, and `simplify` skills under `docs/reference/`, for human
  reading and upgrade-diffing only.
