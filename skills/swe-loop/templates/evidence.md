# Loop evidence: <slug>

Optional detail that has no more specific owner. `state.md` references the
relevant evidence ID instead of copying this content.

## Diagram inspections

| ID | Artifact | Purpose | Archetype / mode | Source | Dark | Light | Self-check | Revision |
|---|---|---|---|---|---|---|---|---|
| D1 | | | structural / narrative; GitHub-native / icon | | | | | |

## Reviewers

One row per Phase 5 pass and for the Phase 6 design drift check, per reviewed
revision.

| Pass | Harness | Model | Inputs given | Reviewed revision |
|---|---|---|---|---|
| standards | Claude Code / Codex | | | |

## Review findings

One triaged list across all passes: merge findings that share a root cause
(list every reporting pass), then sort by severity.

| ID | Severity | Pass(es) | Finding | Disposition | Evidence | Reviewed revision |
|---|---|---|---|---|---|---|
| R1 | blocking / major / minor / nit | standards / correctness / adversarial / frontend / zoom-out | | fixed / waived | | |

## Design drift check

Phase 6 fresh-context cross-check of the diff against the ADR and its EARS
criteria. The reviewer receives only those three inputs.

| ID | ADR section or EARS criterion | Result | Evidence | Revision |
|---|---|---|---|---|
| DD1 | | matches / drift / not implemented | | |

## Future-loop candidates

Non-blocking zoom-out observations only. Anything required for the approved
design remains a review finding and must be fixed or explicitly waived.

| ID | Observation | Expected benefit | Why deferred | Evidence |
|---|---|---|---|---|
| F1 | | | outside the approved change boundary | |

## Mechanical check candidates

Finding classes that recurred within this loop or across this repository's
earlier loops. Each candidate names a check that would catch the class without
a reviewer: a lint rule, an import or architecture contract, or a test.

| ID | Finding class | Occurrences | Proposed check | Tool |
|---|---|---|---|---|
| M1 | | R1, <earlier loop>/R3 | | ESLint / ruff / import-linter / architecture test |

## Verification

Summarize observed results and link durable output. Do not paste long command
logs that already exist in CI or another artifact.

| ID | Check | Result | Evidence | Revision |
|---|---|---|---|---|
| V1 | | PASS / FAIL / BLOCKED / SKIP | | |
