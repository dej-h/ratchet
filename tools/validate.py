"""Structural CI validator for the ratchet plugin repo.

Checks the things that are cheap to check deterministically and stdlib-only:
manifests parse, the four manifests agree on plugin name and version, every
shipped SKILL.md carries the required frontmatter, no component is
Claude-Code-only, the SWE-loop workflow keeps
its persisted ordering and artifact-ownership contracts, diagram-loop ships
its fixed package boundary, and registered canonical Mermaid sources, guide
projections, and committed icon renders honor their restricted contract.

This is deliberately NOT a substitute for the real per-harness validators.
Run ``claude plugin validate .`` locally before tagging a release - it is
the authoritative check for the Claude Code side and catches things this
script does not (e.g. it rejected root-level ``$schema``/``description`` in
marketplace.json during this repo's own bootstrap). There is no known
equivalent Codex CLI check available yet; the Codex manifests here are
schema-grounded but unverified against a real Codex install.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import posixpath
import re
import sys
from pathlib import Path, PurePosixPath
from typing import Any, Literal

REPO_ROOT = Path(__file__).resolve().parent.parent

MANIFEST_PATHS = {
    "claude_plugin": Path(".claude-plugin") / "plugin.json",
    "claude_marketplace": Path(".claude-plugin") / "marketplace.json",
    "codex_plugin": Path(".codex-plugin") / "plugin.json",
    "codex_marketplace": Path(".agents") / "plugins" / "marketplace.json",
}

CANONICAL_REGISTRY_PATH = Path("docs/diagrams/canonical-examples.json")
SWE_LOOP_SKILL_PATH = Path("skills/swe-loop/SKILL.md")
STATE_TEMPLATE_PATH = Path("skills/swe-loop/templates/state.md")
TEST_PLAN_TEMPLATE_PATH = Path("skills/swe-loop/templates/test-plan.md")
EVIDENCE_TEMPLATE_PATH = Path("skills/swe-loop/templates/evidence.md")
ADR_TEMPLATE_PATH = Path("skills/swe-loop/templates/adr.md")
PR_DESCRIPTION_TEMPLATE_PATH = Path("skills/swe-loop/templates/pr-description.md")

ADR_PATH_RESOLUTION_MARKERS: tuple[str, ...] = (
    "1. **Explicit direction** — follow a repository instruction or user choice.",
    "2. **Existing convention** — inspect repository ADRs and preserve their",
    "3. **Descriptive fallback** — when no ADR convention exists, create",
    "`docs/architecture-decisions/<slug>.md`. Do not introduce a sequence number.",
)

PR_AUTOMATION_OWNERSHIP_MARKERS: tuple[str, ...] = (
    "CI is the published source of automated check status",
    "do not copy those details into the PR description",
    "only when hands-on verification produced evidence CI cannot expose",
    "omit that section otherwise",
)

PR_DESCRIPTION_HEADINGS: tuple[str, ...] = (
    "# <imperative title — what this change does>",
    "## What changed",
    "## Architecture",
    "## Manual testing",
    "## Review guide",
    "## Notes",
)

AUTOMATED_PR_EVIDENCE_RE = re.compile(
    r"(?im)(?:"
    r"`?(?:uv run )?(?:pytest|ruff|mypy|pyright)\b|"
    r"`?npm (?:test|run (?:build|lint|test))\b|"
    r"\b(?:all tests?|tests?) passed\b|"
    r"\b\d+\s+passed\b|"
    r"\bfull[- ]suite(?: result)?\b"
    r")"
)

SWE_LOOP_ACTIVATION_CONCEPTS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("explicit invocation", ("/swe-loop", "$swe-loop")),
    ("autonomous delivery", ("autonomous", "end-to-end")),
    ("focused-work opt-out", ("focused changes",)),
    ("ambiguous-intent check", ("ambiguous", "before creating loop artifacts")),
)

SWE_LOOP_BROAD_ACTIVATION_RE = re.compile(
    r"(?:any\s+substantive\s+implementation\s+task|"
    r"any\s+change\s+that\s+ends\s+in\s+a\s+commit\s+or\s+pr)",
    re.IGNORECASE,
)

DIAGRAM_LOOP_ROOT = Path("skills/diagram-loop")
DIAGRAM_LOOP_REQUIRED_FILES: tuple[Path, ...] = tuple(
    DIAGRAM_LOOP_ROOT / relative
    for relative in (
        "SKILL.md",
        "references/asset-policy.md",
        "references/diagram-archetypes.md",
        "references/review-rubric.md",
        "references/visual-language.md",
        "templates/assets.yaml",
        "templates/intent.md",
        "templates/render-plan.md",
        "templates/result.md",
        "templates/review.md",
        "templates/scene.yaml",
        "templates/state.md",
        "templates/storyboard.md",
        "scripts/run-renderer.mjs",
        "renderer/.node-version",
        "renderer/package.json",
        "renderer/package-lock.json",
        "renderer/src/cli.ts",
        "renderer/src/compile.ts",
        "renderer/src/composition.tsx",
        "renderer/src/render.ts",
        "renderer/src/schema.ts",
        "renderer/src/state.ts",
        "renderer/src/verify.ts",
    )
)
DIAGRAM_LOOP_REQUIRED_DEPENDENCIES: tuple[str, ...] = (
    "@fontsource/inter",
    "@iconify-json/logos",
    "@iconify-json/lucide",
    "@napi-rs/canvas",
    "@remotion/bundler",
    "@remotion/renderer",
    "elkjs",
    "react",
    "remotion",
    "tsx",
    "yaml",
    "zod",
)
DIAGRAM_LOOP_REQUIRED_SCRIPTS: tuple[str, ...] = (
    "diagram",
    "typecheck",
    "test",
    "test:media",
)

HOOKS_MANIFEST_PATH = Path("hooks/hooks.json")
SESSION_START_HOOK_PATH = Path("hooks/session-start.mjs")
PRE_TOOL_USE_HOOK_PATH = Path("hooks/pre-tool-use.mjs")
WORK_PACKAGES_SKILL_PATH = Path("skills/work-packages/SKILL.md")
CONSOLIDATE_SKILL_PATH = Path("skills/consolidate/SKILL.md")
WORK_PACKAGES_TEMPLATE_PATH = Path("skills/work-packages/templates/work-packages.yaml")
HUMAN_DEPS_TEMPLATE_PATH = Path("skills/work-packages/templates/human-dependencies.md")
WORK_PACKAGES_REQUIRED_FILES: tuple[Path, ...] = (
    HOOKS_MANIFEST_PATH,
    SESSION_START_HOOK_PATH,
    PRE_TOOL_USE_HOOK_PATH,
    WORK_PACKAGES_SKILL_PATH,
    CONSOLIDATE_SKILL_PATH,
    WORK_PACKAGES_TEMPLATE_PATH,
    HUMAN_DEPS_TEMPLATE_PATH,
)

Archetype = Literal["structural", "narrative"]
RenderingMode = Literal["github-native", "icon"]

SEMANTIC_PALETTE: dict[str, dict[str, str]] = {
    "success": {"fill": "#d3f9d8", "stroke": "#2f9e44", "color": "#1a3620"},
    "transport": {"fill": "#d0ebff", "stroke": "#1971c2", "color": "#0b3866"},
    "protocol": {"fill": "#fff3bf", "stroke": "#e8a400", "color": "#5c4500"},
    "blocked": {"fill": "#ffe3e3", "stroke": "#e03131", "color": "#5c1a1a"},
    "decision": {"fill": "#e5dbff", "stroke": "#7048e8", "color": "#2c1a5c"},
}

CIRCLED_STEP_NUMBER = {
    character: index
    for index, character in enumerate("①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳", 1)
}

FLOW_HEADER_RE = re.compile(r"^(?:graph|flowchart) (?:LR|TB)$")
EDGE_RE = re.compile(
    r'^\s*([A-Za-z][A-Za-z0-9_]*)\s+(-->|-\.->)\|"([^"]+)"\|\s+'
    r"([A-Za-z][A-Za-z0-9_]*)\s*$"
)
EDGE_OPERATOR_RE = re.compile(
    r"(?P<operator>(?=[<>=.~ox-]*[<>=.~-])[<>=.~ox-]{2,})"
)
NODE_DECLARATION_RE = re.compile(r"^\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:@\{|\[|\(|\{)")
CLASS_DEF_RE = re.compile(r"^\s*classDef\s+([A-Za-z][A-Za-z0-9_]*)\s+(.+?)\s*$")
CLASS_ASSIGNMENT_RE = re.compile(
    r"^\s*class\s+([A-Za-z][A-Za-z0-9_,]*)\s+([A-Za-z][A-Za-z0-9_]*)\s*$"
)
ICON_NODE_RE = re.compile(r"^\s*([A-Za-z][A-Za-z0-9_]*)@\{\s*(.+)\s*\}\s*$")
ICON_NODE_CANDIDATE_RE = re.compile(r"^\s*([A-Za-z][A-Za-z0-9_]*)@\{")
ICON_ATTRIBUTE_RE = re.compile(r'([A-Za-z][A-Za-z0-9_]*)\s*:\s*"([^"]*)"')
REVISION_RE = re.compile(r"^[0-9a-f]{40}$")
UNRESOLVED_ICON_SVG_RE = re.compile(
    r"<tspan\b[^>]*>\s*\?\s*</tspan>", re.IGNORECASE
)
class ValidationError(Exception):
    """Raised for any failed check; the message is the failure reason."""


@dataclass(frozen=True)
class EvidenceReference:
    """Immutable source snapshot that grounds one canonical example."""

    repository: str
    revision: str
    paths: tuple[PurePosixPath, ...]


@dataclass(frozen=True)
class GuideProjection:
    """Location where a canonical source is presented in the Mermaid guide."""

    path: PurePosixPath
    marker: str


@dataclass(frozen=True)
class ThemePaths:
    """Dark and light repository paths for config or generated output."""

    dark: PurePosixPath
    light: PurePosixPath


@dataclass(frozen=True)
class CanonicalExample:
    """Validated registry entry for one deliberately constrained example."""

    identifier: str
    archetype: Archetype
    rendering: RenderingMode
    source: PurePosixPath
    guide: GuideProjection
    evidence: tuple[EvidenceReference, ...]
    required_classes: frozenset[str]
    icon_packs: tuple[str, ...]
    configs: ThemePaths | None
    renders: ThemePaths | None


def load_json(path: Path, repo_root: Path) -> dict[str, Any]:
    """Parse a manifest file as JSON, raising ValidationError on failure."""
    full_path = repo_root / path
    if not full_path.exists():
        raise ValidationError(f"missing manifest: {path}")
    try:
        loaded = json.loads(full_path.read_text())
    except json.JSONDecodeError as exc:
        raise ValidationError(f"invalid JSON in {path}: {exc}") from exc
    if not isinstance(loaded, dict):
        raise ValidationError(f"{path}: top-level JSON value must be an object")
    return loaded


def required_field(manifest: dict[str, Any], field: str, path: Path) -> str:
    """Read a required string field from a manifest, raising ValidationError if absent."""
    value = manifest.get(field)
    if not isinstance(value, str) or not value:
        raise ValidationError(f"{path}: missing or empty required field '{field}'")
    return value


def plugin_entry(marketplace: dict[str, Any], plugin_name: str, path: Path) -> dict[str, Any]:
    """Find a plugin's entry inside a marketplace.json's plugins array."""
    for entry in marketplace.get("plugins", []):
        if isinstance(entry, dict) and entry.get("name") == plugin_name:
            return entry
    raise ValidationError(f"{path}: no plugins[] entry named '{plugin_name}'")


def check_manifests_consistent(repo_root: Path) -> list[str]:
    """Verify all four manifests parse and agree on name and version."""
    findings: list[str] = []
    manifests = {key: load_json(path, repo_root) for key, path in MANIFEST_PATHS.items()}

    cc_plugin = manifests["claude_plugin"]
    cc_name = required_field(cc_plugin, "name", MANIFEST_PATHS["claude_plugin"])
    cc_entry = plugin_entry(
        manifests["claude_marketplace"], cc_name, MANIFEST_PATHS["claude_marketplace"]
    )
    cx_plugin = manifests["codex_plugin"]
    cx_name = required_field(cx_plugin, "name", MANIFEST_PATHS["codex_plugin"])
    cx_entry = plugin_entry(
        manifests["codex_marketplace"], cx_name, MANIFEST_PATHS["codex_marketplace"]
    )

    names = {cc_name, cc_entry.get("name"), cx_name, cx_entry.get("name")}
    if len(names) != 1:
        findings.append(f"plugin name mismatch across manifests: {sorted(str(n) for n in names)}")

    versions = {
        required_field(cc_plugin, "version", MANIFEST_PATHS["claude_plugin"]),
        cc_entry.get("version"),
        required_field(cx_plugin, "version", MANIFEST_PATHS["codex_plugin"]),
        cx_entry.get("version"),
    }
    if len(versions) != 1:
        findings.append(
            f"plugin version mismatch across manifests: {sorted(str(v) for v in versions)}"
        )

    return findings


def _is_yaml_ish(line: str) -> bool:
    """True when a line plausibly belongs inside a frontmatter block."""
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return True
    if line.startswith((" ", "\t")):
        return True  # continuation of a folded/indented value
    key = line.partition(":")[0].strip()
    return ":" in line and bool(key) and " " not in key


def parse_frontmatter(text: str) -> dict[str, str] | None:
    """Extract YAML-ish frontmatter as a flat key mapping, or None if malformed.

    Line-based on purpose. The closing delimiter must be a line that is
    exactly ``---`` (trailing whitespace allowed), AND every line between the
    delimiters must plausibly be YAML (key/value, indented continuation,
    comment, or blank). That second condition is what stops a never-closed
    frontmatter from borrowing a markdown horizontal rule further down the
    body as its "closing" delimiter: the prose between them fails the
    YAML-ish test and the whole block is rejected as malformed.
    """
    lines = text.splitlines()
    if not lines or lines[0].rstrip() != "---":
        return None
    for index, line in enumerate(lines[1:], start=1):
        if line.rstrip() == "---":
            block = lines[1:index]
            if not all(_is_yaml_ish(raw) for raw in block):
                return None
            keys: dict[str, str] = {}
            for position, raw in enumerate(block):
                if ":" in raw and not raw.startswith((" ", "\t", "#")):
                    key, _, value = raw.partition(":")
                    value = value.strip()
                    if value in {">", "|", ">-", "|-", ">+", "|+"}:
                        continuation = []
                        for follower in block[position + 1 :]:
                            if follower.startswith((" ", "\t")):
                                continuation.append(follower.strip())
                            elif follower.strip():
                                break
                        value = " ".join(continuation)
                    keys[key.strip()] = value
            return keys
    return None


def check_skill_frontmatter(repo_root: Path) -> list[str]:
    """Verify every skills/*/SKILL.md has name + description frontmatter."""
    findings: list[str] = []
    skill_files = sorted((repo_root / "skills").glob("*/SKILL.md"))
    if not skill_files:
        return ["no skills/*/SKILL.md files found"]

    for skill_file in skill_files:
        rel = skill_file.relative_to(repo_root)
        frontmatter = parse_frontmatter(skill_file.read_text())
        if frontmatter is None:
            findings.append(f"{rel}: frontmatter missing or never closed with a '---' line")
            continue
        for field in ("name", "description"):
            if not frontmatter.get(field, "").strip():
                findings.append(f"{rel}: frontmatter missing '{field}'")

    return findings


CLAUDE_ONLY_COMPONENT_DIRS: tuple[str, ...] = ("output-styles", "commands", "agents")
CLAUDE_ONLY_MANIFEST_FIELDS: tuple[str, ...] = ("outputStyles", "commands", "agents")


def check_harness_parity(repo_root: Path) -> list[str]:
    """Reject plugin components that only Claude Code can load.

    The Codex manifest ships ``skills`` alone, so behavior must live in the
    shared skills tree (ADR 001). Output styles, slash commands and subagents
    would silently exist for one harness only.
    """
    findings: list[str] = []
    for name in CLAUDE_ONLY_COMPONENT_DIRS:
        if (repo_root / name).exists():
            findings.append(
                f"{name}/: Claude-Code-only component; ship it as a skill under skills/"
            )
    manifest_path = repo_root / MANIFEST_PATHS["claude_plugin"]
    try:
        manifest = json.loads(manifest_path.read_text())
    except (OSError, json.JSONDecodeError):
        return findings  # check_manifests_consistent owns unreadable manifests.
    for field in CLAUDE_ONLY_MANIFEST_FIELDS:
        if field in manifest:
            findings.append(
                f"{MANIFEST_PATHS['claude_plugin']}: '{field}' has no Codex counterpart; "
                "ship it as a skill under skills/"
            )
    return findings


def check_adr_exists(repo_root: Path) -> list[str]:
    """Sanity check: at least one ADR exists (this repo should never ship without one)."""
    adr_dir = repo_root / "docs" / "architecture-decisions"
    if not adr_dir.exists() or not list(adr_dir.glob("*.md")):
        return ["no ADR found under docs/architecture-decisions/"]
    return []


def _read_contract_document(repo_root: Path, path: Path) -> str:
    """Read one required workflow document with a path-specific failure."""
    full_path = repo_root / path
    if not full_path.is_file():
        raise ValidationError(f"{path}: required SWE-loop contract document is missing")
    return full_path.read_text(encoding="utf-8")


def _markdown_lines_outside_fences(text: str) -> list[tuple[int, str]]:
    """Return non-code Markdown lines with their zero-based source positions."""
    visible_lines: list[tuple[int, str]] = []
    fence_character: str | None = None
    fence_length = 0
    for index, line in enumerate(text.splitlines()):
        stripped = line.lstrip(" ")
        indentation = len(line) - len(stripped)
        if indentation > 3:
            continue

        if fence_character is not None:
            closing = re.fullmatch(
                rf"{re.escape(fence_character)}{{{fence_length},}}\s*",
                stripped,
            )
            if closing:
                fence_character = None
                fence_length = 0
            continue

        opening = re.match(r"(`{3,}|~{3,})", stripped)
        if opening:
            fence_character = opening.group(1)[0]
            fence_length = len(opening.group(1))
            continue

        visible_lines.append((index, line))
    return visible_lines


def _markdown_headings(text: str) -> list[tuple[int, str]]:
    """Return normalized ATX headings outside fenced or indented code blocks."""
    headings: list[tuple[int, str]] = []
    for index, line in _markdown_lines_outside_fences(text):
        stripped = line.lstrip(" ")
        match = re.match(
            r"^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$",
            stripped,
        )
        if match:
            headings.append((index, f"{match.group(1)} {match.group(2)}"))
    return headings


def _markdown_section(text: str, heading: str, path: Path) -> str:
    """Return one normalized Markdown section, bounded by its next peer."""
    lines = text.splitlines()
    headings = _markdown_headings(text)
    matches = [index for index, normalized in headings if normalized == heading]
    if len(matches) != 1:
        raise ValidationError(
            f"{path}: contract section '{heading}' must appear exactly once, found {len(matches)}"
        )

    start = matches[0]
    heading_level = len(heading.partition(" ")[0])
    end = len(lines)
    for index, normalized in headings:
        if index > start and len(normalized.partition(" ")[0]) == heading_level:
            end = index
            break
    return "\n".join(lines[start:end])


def _check_unique_fields(
    text: str,
    path: Path,
    contract_prefix: str,
    required_fields: tuple[str, ...],
) -> list[str]:
    """Require each named field exactly once inside its owning section."""
    names = [
        name
        for line in text.splitlines()
        if (name := _markdown_field_name(line)) is not None
    ]
    return [
        f"{path}: contract '{contract_prefix}."
        f"{re.sub(r'[^a-z0-9]+', '-', field.casefold()).strip('-')}' "
        f"requires field '{field}' exactly once, "
        f"found {names.count(field.casefold())}"
        for field in required_fields
        if names.count(field.casefold()) != 1
    ]


def _markdown_table(text: str) -> list[list[str]]:
    """Parse the first simple pipe table in a Markdown section."""
    rows: list[list[str]] = []
    started = False
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped.startswith("|"):
            if started:
                break
            continue
        started = True
        rows.append([cell.strip() for cell in stripped.strip("|").split("|")])
    return rows


def _check_table_schema(
    text: str,
    path: Path,
    contract_id: str,
    expected_header: tuple[str, ...],
    expected_rows: tuple[tuple[str, ...], ...],
) -> list[str]:
    """Validate one fixed template table, including separator and row shape."""
    rows = _markdown_table(text)
    findings: list[str] = []
    if not rows or tuple(rows[0]) != expected_header:
        found = tuple(rows[0]) if rows else ()
        findings.append(
            f"{path}: contract '{contract_id}.header' requires "
            f"{expected_header}, found {found}"
        )
    column_count = len(expected_header)
    separator_valid = (
        len(rows) >= 2
        and len(rows[1]) == column_count
        and all(re.fullmatch(r":?-{3,}:?", cell) for cell in rows[1])
    )
    if not separator_valid:
        findings.append(
            f"{path}: contract '{contract_id}.separator' requires "
            f"{column_count} Markdown separator cells"
        )

    data_rows = rows[2:] if len(rows) >= 2 else []
    invalid_widths = [
        index for index, row in enumerate(data_rows, start=1)
        if len(row) != column_count
    ]
    if invalid_widths:
        findings.append(
            f"{path}: contract '{contract_id}.columns' requires "
            f"{column_count} cells in data rows {invalid_widths}"
        )
    actual_rows = tuple(tuple(row) for row in data_rows)
    if actual_rows != expected_rows:
        findings.append(
            f"{path}: contract '{contract_id}.rows' requires exactly "
            f"{expected_rows}, found {actual_rows}"
        )
    return findings


def _markdown_field_name(line: str) -> str | None:
    """Return a normalized Markdown field name from one colon-delimited line."""
    field, separator, _ = line.partition(":")
    if not separator:
        return None
    field = re.sub(r"^\s*[-*+]\s+", "", field)
    normalized = field.strip().strip("*_`").strip().casefold()
    return normalized or None


def _metadata_field_names(metadata: str) -> set[str]:
    """Normalize plain and Markdown-decorated field names before comparison."""
    return {
        name
        for line in metadata.splitlines()
        if (name := _markdown_field_name(line)) is not None
    }


def _missing_contract_markers(
    document: str,
    required_markers: tuple[str, ...],
) -> tuple[str, ...]:
    """Return required wording that a Markdown document no longer contains.

    Markdown wrapping does not change a sentence's meaning, so compare a
    whitespace-normalized document against equally normalized contract markers.
    """
    normalized_document = " ".join(document.split())
    return tuple(
        marker
        for marker in required_markers
        if " ".join(marker.split()) not in normalized_document
    )


def _check_adr_template_contract(adr_template: str) -> list[str]:
    """Reject template defaults that impose a numbered ADR convention."""
    findings: list[str] = []
    if "# ADR: <title>" not in adr_template:
        findings.append(
            f"{ADR_TEMPLATE_PATH}: contract 'adr.convention-neutral-title' requires "
            "'# ADR: <title>'"
        )
    if re.search(r"\bNNN\b", adr_template):
        findings.append(
            f"{ADR_TEMPLATE_PATH}: contract 'adr.no-imposed-number' forbids "
            "numbered placeholders"
        )
    return findings


def _check_pr_description_contract(pr_description: str) -> list[str]:
    """Validate the published PR template's evidence-ownership boundary."""
    findings: list[str] = []
    headings = tuple(heading for _, heading in _markdown_headings(pr_description))
    if headings != PR_DESCRIPTION_HEADINGS:
        findings.append(
            f"{PR_DESCRIPTION_TEMPLATE_PATH}: contract 'pr.sections' requires "
            f"{PR_DESCRIPTION_HEADINGS}, found {headings}"
        )
    if "ADR: <link to resolved ADR path>" not in pr_description:
        findings.append(
            f"{PR_DESCRIPTION_TEMPLATE_PATH}: contract 'pr.resolved-adr-reference' "
            "requires a convention-neutral ADR placeholder"
        )
    manual_testing_omission = "Delete this section entirely when no hands-on verification was"
    if manual_testing_omission not in pr_description:
        findings.append(
            f"{PR_DESCRIPTION_TEMPLATE_PATH}: contract 'pr.manual-testing-omission' "
            "requires conditional omission guidance"
        )
    automated_evidence = AUTOMATED_PR_EVIDENCE_RE.findall(pr_description)
    if automated_evidence:
        findings.append(
            f"{PR_DESCRIPTION_TEMPLATE_PATH}: contract 'pr.no-automated-test-evidence' "
            f"forbids CI-owned commands or results, found {tuple(automated_evidence)}"
        )
    return findings


def _check_swe_loop_activation_contract(skill: str) -> list[str]:
    """Keep SWE-loop opt-in and autonomous instead of size-triggered."""
    frontmatter = parse_frontmatter(skill)
    if frontmatter is None:
        return []  # check_skill_frontmatter owns malformed frontmatter.

    description = " ".join(frontmatter.get("description", "").casefold().split())
    findings: list[str] = []
    for concept, terms in SWE_LOOP_ACTIVATION_CONCEPTS:
        missing = tuple(term for term in terms if term not in description)
        if missing:
            findings.append(
                f"{SWE_LOOP_SKILL_PATH}: contract 'activation.explicit-autonomy' "
                f"requires {concept}; missing {missing}"
            )
    if SWE_LOOP_BROAD_ACTIVATION_RE.search(description):
        findings.append(
            f"{SWE_LOOP_SKILL_PATH}: contract 'activation.no-size-trigger' "
            "forbids activating from a broad substantive-change rule"
        )
    return findings


def check_swe_loop_contract(repo_root: Path) -> list[str]:
    """Validate stable structure for the SWE-loop documentation contracts."""
    skill = _read_contract_document(repo_root, SWE_LOOP_SKILL_PATH)
    state = _read_contract_document(repo_root, STATE_TEMPLATE_PATH)
    _read_contract_document(repo_root, TEST_PLAN_TEMPLATE_PATH)
    _read_contract_document(repo_root, EVIDENCE_TEMPLATE_PATH)
    adr_template = _read_contract_document(repo_root, ADR_TEMPLATE_PATH)
    pr_description = _read_contract_document(repo_root, PR_DESCRIPTION_TEMPLATE_PATH)

    findings: list[str] = []
    findings.extend(_check_swe_loop_activation_contract(skill))

    expected_state_headings = (
        "# Loop state: <slug>",
        "## Cursor", "## Gate authority", "### Gate A", "### Gate B",
        "## Phase status", "## Task status", "## Active exceptions",
        "## Evidence references", "## Compaction rule",
    )
    actual_state_headings = tuple(
        heading
        for _, heading in _markdown_headings(state)
    )
    if actual_state_headings != expected_state_headings:
        findings.append(
            f"{STATE_TEMPLATE_PATH}: contract 'state.sections' requires "
            f"{expected_state_headings}, found {actual_state_headings}"
        )
        return findings

    cursor_fields = (
        "Profile", "Mode", "Repo / branch", "Worktree", "Started", "Status",
        "Current phase", "Current boundary", "Current task", "Next action", "ADR",
        "Test intent", "Bugfix reproduction", "Last reviewed revision",
        "Review evidence",
    )
    cursor = _markdown_section(state, "## Cursor", STATE_TEMPLATE_PATH)
    findings.extend(
        _check_unique_fields(
            cursor,
            STATE_TEMPLATE_PATH,
            "state.cursor",
            cursor_fields,
        )
    )

    gate_authority = _markdown_section(state, "## Gate authority", STATE_TEMPLATE_PATH)
    for gate in ("A", "B"):
        gate_section = _markdown_section(
            gate_authority,
            f"### Gate {gate}",
            STATE_TEMPLATE_PATH,
        )
        findings.extend(
            _check_unique_fields(
                gate_section,
                STATE_TEMPLATE_PATH,
                f"state.gate-{gate.lower()}",
                ("Status", "Date", "Approved revision", "Exact user wording"),
            )
        )
        gate_lines = gate_section.splitlines()
        opening = [index for index, line in enumerate(gate_lines) if line == "```text"]
        closing = [index for index, line in enumerate(gate_lines) if line == "```"]
        wording = [
            index
            for index, line in enumerate(gate_lines)
            if line.startswith("- **Exact user wording:**")
        ]
        fence_valid = (
            len(wording) == len(opening) == len(closing) == 1
            and wording[0] < opening[0] < closing[0]
            and any(
                line.strip()
                for line in gate_lines[opening[0] + 1 : closing[0]]
            )
        )
        if not fence_valid:
            findings.append(
                f"{STATE_TEMPLATE_PATH}: contract 'state.gate-{gate.lower()}.wording-block' "
                "requires one ordered, non-empty text fence after its field"
            )

    table_contracts = (
        (
            "## Phase status",
            "state.phase-status",
            ("Phase", "Status", "Result / evidence reference"),
            tuple(
                (phase, "pending / active / blocked / done", "")
                for phase in (
                    "0 Design", "1 Plan", "2 Context", "3 Implement", "4 Test",
                    "5 Review", "6 Verify", "7 Deliver",
                )
            ) + (("Close", "pending / done", ""),),
        ),
        (
            "## Task status",
            "state.task-status",
            ("ID", "Status", "Result / evidence reference"),
            (("T1", "pending / active / blocked / done", ""),),
        ),
        (
            "## Active exceptions",
            "state.active-exceptions",
            ("ID", "Kind", "Status", "Summary", "Evidence reference"),
            (("", "finding / waiver", "unresolved / waived", "", ""),),
        ),
        (
            "## Evidence references",
            "state.evidence-references",
            ("Ref", "Owner / purpose", "Path or URL"),
            (
                ("ADR", "approved design", ""),
                ("PLAN", "tasks, coverage, reuse inventory", "`plan.md`"),
                ("TEST", "test intent and results", "`test-plan.md`"),
                (
                    "EVIDENCE",
                    "optional diagram, review, and verification detail",
                    "`evidence.md` or n/a",
                ),
                (
                    "DELIVERY",
                    "reviewer-facing summary",
                    "PR URL or `pr-description.md`",
                ),
            ),
        ),
    )
    for heading, contract_id, header, expected_rows in table_contracts:
        section = _markdown_section(state, heading, STATE_TEMPLATE_PATH)
        findings.extend(
            _check_table_schema(
                section,
                STATE_TEMPLATE_PATH,
                contract_id,
                header,
                expected_rows,
            )
        )

    phase_four = _markdown_section(skill, "### Phase 4 — Test with intent", SWE_LOOP_SKILL_PATH)
    phase_four_steps: list[tuple[int, str]] = []
    for _, line in _markdown_lines_outside_fences(phase_four):
        match = re.match(r"^(\d+)\.\s+\*\*([^*]+)\*\*", line.lstrip(" "))
        if match:
            phase_four_steps.append(
                (int(match.group(1)), match.group(2).removesuffix("."))
            )
    required_steps = [
        (1, "Plan test intent"),
        (2, "Persist test intent"),
        (3, "Record the boundary"),
        (4, "Edit tests"),
    ]
    if phase_four_steps != required_steps:
        findings.append(
            f"{SWE_LOOP_SKILL_PATH}: contract 'phase4.persisted-test-intent' "
            f"requires ordered steps {required_steps}, found {phase_four_steps}"
        )

    missing_adr_path_markers = _missing_contract_markers(
        skill,
        ADR_PATH_RESOLUTION_MARKERS,
    )
    if missing_adr_path_markers:
        findings.append(
            f"{SWE_LOOP_SKILL_PATH}: contract 'adr.path-resolution' requires "
            "explicit direction, existing-convention, and descriptive-fallback "
            f"guidance; missing {missing_adr_path_markers}"
        )

    findings.extend(_check_adr_template_contract(adr_template))
    findings.extend(_check_pr_description_contract(pr_description))

    phase_seven = _markdown_section(skill, "### Phase 7 — Deliver & close", SWE_LOOP_SKILL_PATH)
    missing_delivery_markers = _missing_contract_markers(
        phase_seven,
        PR_AUTOMATION_OWNERSHIP_MARKERS,
    )
    if missing_delivery_markers:
        findings.append(
            f"{SWE_LOOP_SKILL_PATH}: contract 'pr.automation-ownership' requires "
            f"CI-owned automation and conditional manual-testing guidance; missing "
            f"{missing_delivery_markers}"
        )

    adr_metadata = adr_template.partition("## Context")[0]
    metadata_fields = _metadata_field_names(adr_metadata)
    if "loop" in metadata_fields:
        findings.append(
            f"{ADR_TEMPLATE_PATH}: contract 'adr.no-loop-field' forbids a Loop metadata field"
        )
    normalized_metadata = adr_metadata.replace("\\", "/").casefold()
    local_loop_path = re.compile(
        r"(?:\.claude/swe-loops|docs/loops)(?![a-z0-9_.-])"
    )
    if local_loop_path.search(normalized_metadata):
        findings.append(
            f"{ADR_TEMPLATE_PATH}: contract 'adr.no-local-loop-reference' "
            "forbids author-local loop paths in ADR metadata"
        )

    return findings


def check_diagram_loop_package(repo_root: Path) -> list[str]:
    """Verify the premium renderer is complete, isolated, and reproducibly locked."""
    findings: list[str] = []
    for relative_path in DIAGRAM_LOOP_REQUIRED_FILES:
        full_path = repo_root / relative_path
        if not full_path.is_file() or full_path.stat().st_size == 0:
            findings.append(f"diagram-loop required file is missing or empty: {relative_path}")

    package_path = DIAGRAM_LOOP_ROOT / "renderer/package.json"
    lock_path = DIAGRAM_LOOP_ROOT / "renderer/package-lock.json"
    node_path = DIAGRAM_LOOP_ROOT / "renderer/.node-version"
    mermaid_node_path = Path("tools/diagrams/.node-version")
    if findings:
        return findings

    package = load_json(package_path, repo_root)
    if package.get("private") is not True:
        findings.append(f"{package_path}: renderer package must remain private")
    dependencies = package.get("dependencies")
    if not isinstance(dependencies, dict):
        findings.append(f"{package_path}: dependencies must be an object")
    else:
        for dependency in DIAGRAM_LOOP_REQUIRED_DEPENDENCIES:
            if not isinstance(dependencies.get(dependency), str):
                findings.append(f"{package_path}: missing runtime dependency '{dependency}'")
    scripts = package.get("scripts")
    if not isinstance(scripts, dict):
        findings.append(f"{package_path}: scripts must be an object")
    else:
        for script in DIAGRAM_LOOP_REQUIRED_SCRIPTS:
            if not isinstance(scripts.get(script), str):
                findings.append(f"{package_path}: missing script '{script}'")

    lock = load_json(lock_path, repo_root)
    lock_packages = lock.get("packages")
    root_lock = lock_packages.get("") if isinstance(lock_packages, dict) else None
    if not isinstance(root_lock, dict):
        findings.append(f"{lock_path}: root package lock entry is missing")
    else:
        for field in ("name", "version"):
            if root_lock.get(field) != package.get(field):
                findings.append(f"{lock_path}: root '{field}' does not match package.json")

    premium_node = (repo_root / node_path).read_text().strip()
    mermaid_node = (repo_root / mermaid_node_path).read_text().strip()
    if premium_node != mermaid_node:
        findings.append(
            f"{node_path}: Node version must match {mermaid_node_path} ({mermaid_node})"
        )
    return findings


def check_work_packages_contract(repo_root: Path) -> list[str]:
    """Verify the always-on .ratchet/ SessionStart hook and work-packages templates."""
    findings: list[str] = []
    for relative_path in WORK_PACKAGES_REQUIRED_FILES:
        full_path = repo_root / relative_path
        if not full_path.is_file() or full_path.stat().st_size == 0:
            findings.append(f"work-packages required file is missing or empty: {relative_path}")
    if findings:
        return findings

    hooks_manifest = load_json(HOOKS_MANIFEST_PATH, repo_root)
    hooks_obj = hooks_manifest.get("hooks")
    session_start = hooks_obj.get("SessionStart") if isinstance(hooks_obj, dict) else None
    if not isinstance(session_start, list) or not session_start:
        findings.append(f"{HOOKS_MANIFEST_PATH}: missing hooks.SessionStart array")
    else:
        entry = session_start[0] if isinstance(session_start[0], dict) else {}
        matcher = str(entry.get("matcher", ""))
        for required_event in ("startup", "compact"):
            if required_event not in matcher:
                findings.append(
                    f"{HOOKS_MANIFEST_PATH}: SessionStart matcher must cover '{required_event}'"
                )
        inner_hooks = entry.get("hooks")
        command = (
            inner_hooks[0].get("command", "")
            if isinstance(inner_hooks, list) and inner_hooks and isinstance(inner_hooks[0], dict)
            else ""
        )
        if "hooks/session-start.mjs" not in str(command):
            findings.append(
                f"{HOOKS_MANIFEST_PATH}: SessionStart command must invoke hooks/session-start.mjs"
            )

    pre_tool_use = hooks_obj.get("PreToolUse") if isinstance(hooks_obj, dict) else None
    if not isinstance(pre_tool_use, list) or not pre_tool_use:
        findings.append(f"{HOOKS_MANIFEST_PATH}: missing hooks.PreToolUse array")
    else:
        entry = pre_tool_use[0] if isinstance(pre_tool_use[0], dict) else {}
        inner_hooks = entry.get("hooks")
        command = (
            inner_hooks[0].get("command", "")
            if isinstance(inner_hooks, list) and inner_hooks and isinstance(inner_hooks[0], dict)
            else ""
        )
        if "hooks/pre-tool-use.mjs" not in str(command):
            findings.append(
                f"{HOOKS_MANIFEST_PATH}: PreToolUse command must invoke hooks/pre-tool-use.mjs"
            )

    wp_template = (repo_root / WORK_PACKAGES_TEMPLATE_PATH).read_text(encoding="utf-8")
    if "work_packages:" not in wp_template or "human_gate:" not in wp_template:
        findings.append(
            f"{WORK_PACKAGES_TEMPLATE_PATH}: template must declare work_packages and human_gate"
        )

    hd_template = (repo_root / HUMAN_DEPS_TEMPLATE_PATH).read_text(encoding="utf-8")
    if "Unblock-with" not in hd_template or "HD-01" not in hd_template:
        findings.append(
            f"{HUMAN_DEPS_TEMPLATE_PATH}: template must include HD-01 and Unblock-with column"
        )
    return findings


def _require_mapping(value: object, context: str) -> dict[str, object]:
    """Narrow untrusted JSON to a string-keyed mapping at the parse boundary."""
    if not isinstance(value, dict) or not all(isinstance(key, str) for key in value):
        raise ValidationError(f"{context}: expected a JSON object")
    return {str(key): item for key, item in value.items()}


def _require_list(value: object, context: str) -> list[object]:
    """Narrow untrusted JSON to a list at the parse boundary."""
    if not isinstance(value, list):
        raise ValidationError(f"{context}: expected a JSON array")
    return list(value)


def _require_string(mapping: dict[str, object], field: str, context: str) -> str:
    """Read a non-empty string field from parsed JSON."""
    value = mapping.get(field)
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"{context}: '{field}' must be a non-empty string")
    return value


def _parse_repo_path(value: object, context: str) -> PurePosixPath:
    """Parse one normalized, relative, path-safe repository path."""
    if not isinstance(value, str) or not value:
        raise ValidationError(f"{context}: expected a non-empty path string")
    path = PurePosixPath(value)
    if (
        path.is_absolute()
        or path.as_posix() in {"", "."}
        or ".." in path.parts
        or path.as_posix() != value
    ):
        raise ValidationError(f"{context}: path must be normalized and repo-relative: {value}")
    return path


def _parse_string_tuple(value: object, context: str) -> tuple[str, ...]:
    """Parse a JSON array whose values are unique non-empty strings."""
    values = _require_list(value, context)
    parsed: list[str] = []
    for index, item in enumerate(values):
        if not isinstance(item, str) or not item:
            raise ValidationError(f"{context}[{index}]: expected a non-empty string")
        parsed.append(item)
    if len(parsed) != len(set(parsed)):
        raise ValidationError(f"{context}: values must be unique")
    return tuple(parsed)


def _parse_evidence(value: object, context: str) -> tuple[EvidenceReference, ...]:
    """Parse immutable external evidence references."""
    references: list[EvidenceReference] = []
    for index, item in enumerate(_require_list(value, context)):
        item_context = f"{context}[{index}]"
        mapping = _require_mapping(item, item_context)
        revision = _require_string(mapping, "revision", item_context)
        if not REVISION_RE.fullmatch(revision):
            raise ValidationError(f"{item_context}: 'revision' must be a 40-character SHA")
        paths = tuple(
            _parse_repo_path(path, f"{item_context}.paths[{path_index}]")
            for path_index, path in enumerate(
                _require_list(mapping.get("paths"), f"{item_context}.paths")
            )
        )
        if not paths:
            raise ValidationError(f"{item_context}: 'paths' must not be empty")
        references.append(
            EvidenceReference(
                repository=_require_string(mapping, "repository", item_context),
                revision=revision,
                paths=paths,
            )
        )
    return tuple(references)


def _parse_theme_paths(value: object, context: str) -> ThemePaths:
    """Parse dark/light paths from one registry object."""
    mapping = _require_mapping(value, context)
    return ThemePaths(
        dark=_parse_repo_path(mapping.get("dark"), f"{context}.dark"),
        light=_parse_repo_path(mapping.get("light"), f"{context}.light"),
    )


def _parse_example(value: object, index: int) -> CanonicalExample:
    """Parse and type one canonical-example registry entry."""
    context = f"{CANONICAL_REGISTRY_PATH}.examples[{index}]"
    mapping = _require_mapping(value, context)
    identifier = _require_string(mapping, "id", context)
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", identifier):
        raise ValidationError(f"{context}: 'id' must be kebab-case")

    archetype_value = _require_string(mapping, "archetype", context)
    if archetype_value not in {"structural", "narrative"}:
        raise ValidationError(f"{context}: unsupported archetype '{archetype_value}'")
    archetype: Archetype = archetype_value

    rendering_value = _require_string(mapping, "rendering", context)
    if rendering_value not in {"github-native", "icon"}:
        raise ValidationError(f"{context}: unsupported rendering mode '{rendering_value}'")
    rendering: RenderingMode = rendering_value

    guide_mapping = _require_mapping(mapping.get("guide"), f"{context}.guide")
    required_classes = frozenset(
        _parse_string_tuple(mapping.get("required_classes", []), f"{context}.required_classes")
    )
    unknown_required = required_classes.difference(SEMANTIC_PALETTE)
    if unknown_required:
        raise ValidationError(
            f"{context}: unknown required semantic classes: {sorted(unknown_required)}"
        )

    configs_value = mapping.get("configs")
    renders_value = mapping.get("renders")
    return CanonicalExample(
        identifier=identifier,
        archetype=archetype,
        rendering=rendering,
        source=_parse_repo_path(mapping.get("source"), f"{context}.source"),
        guide=GuideProjection(
            path=_parse_repo_path(guide_mapping.get("path"), f"{context}.guide.path"),
            marker=_require_string(guide_mapping, "marker", f"{context}.guide"),
        ),
        evidence=_parse_evidence(mapping.get("evidence"), f"{context}.evidence"),
        required_classes=required_classes,
        icon_packs=_parse_string_tuple(mapping.get("icon_packs", []), f"{context}.icon_packs"),
        configs=(
            _parse_theme_paths(configs_value, f"{context}.configs")
            if configs_value is not None
            else None
        ),
        renders=(
            _parse_theme_paths(renders_value, f"{context}.renders")
            if renders_value is not None
            else None
        ),
    )


def load_canonical_examples(repo_root: Path) -> tuple[CanonicalExample, ...]:
    """Load the versioned canonical-example registry into typed entries."""
    loaded = load_json(CANONICAL_REGISTRY_PATH, repo_root)
    registry = _require_mapping(loaded, str(CANONICAL_REGISTRY_PATH))
    if registry.get("schema_version") != 1:
        raise ValidationError(f"{CANONICAL_REGISTRY_PATH}: unsupported schema_version")
    examples = tuple(
        _parse_example(item, index)
        for index, item in enumerate(
            _require_list(registry.get("examples"), f"{CANONICAL_REGISTRY_PATH}.examples")
        )
    )
    if not examples:
        raise ValidationError(f"{CANONICAL_REGISTRY_PATH}: examples must not be empty")
    return examples


def _full_repo_path(repo_root: Path, path: PurePosixPath) -> Path:
    """Resolve a prevalidated registry path below the repository root."""
    full_path = (repo_root / Path(path.as_posix())).resolve()
    if not full_path.is_relative_to(repo_root.resolve()):
        raise ValidationError(f"path escapes repository root: {path}")
    return full_path


def _parse_class_definitions(source: str) -> dict[str, dict[str, str]]:
    """Extract classDef CSS properties from the canonical restricted grammar."""
    definitions: dict[str, dict[str, str]] = {}
    for line in source.splitlines():
        match = CLASS_DEF_RE.fullmatch(line)
        if match is None:
            continue
        properties: dict[str, str] = {}
        for declaration in match.group(2).split(","):
            key, separator, value = declaration.strip().partition(":")
            if not separator or not key or not value:
                properties["<malformed>"] = declaration.strip()
                continue
            properties[key] = value.lower()
        definitions[match.group(1)] = properties
    return definitions


def _parse_class_assignments(source: str) -> dict[str, set[str]]:
    """Return semantic class to assigned node IDs for canonical sources."""
    assignments: dict[str, set[str]] = {}
    for line in source.splitlines():
        match = CLASS_ASSIGNMENT_RE.fullmatch(line)
        if match is None:
            continue
        assignments.setdefault(match.group(2), set()).update(match.group(1).split(","))
    return assignments


def _mask_quoted_text(source: str) -> list[str]:
    """Preserve source layout while hiding text that cannot contain an edge."""
    masked_lines: list[str] = []
    inside_quote = False
    for line in source.splitlines():
        masked_line: list[str] = []
        index = 0
        while index < len(line):
            if not inside_quote and line.startswith("%%", index):
                masked_line.extend(" " * (len(line) - index))
                break
            character = line[index]
            if character == '"':
                inside_quote = not inside_quote
                masked_line.append(" ")
            elif inside_quote:
                masked_line.append(" ")
            else:
                masked_line.append(character)
            index += 1
        masked_lines.append("".join(masked_line))
    return masked_lines


def _check_source_contract(example: CanonicalExample, source: str) -> list[str]:
    """Validate one canonical source against the intentionally small grammar."""
    prefix = f"{example.source}"
    findings: list[str] = []
    significant_lines = [line.strip() for line in source.splitlines() if line.strip()]
    if not significant_lines or not FLOW_HEADER_RE.fullmatch(significant_lines[0]):
        findings.append(f"{prefix}: first significant line must be graph/flowchart LR or TB")

    forbidden_tokens = ("C4Context", "C4Container", "architecture-beta")
    for token in forbidden_tokens:
        if token in source:
            findings.append(f"{prefix}: unsupported Mermaid syntax '{token}'")

    declarations = {
        match.group(1)
        for line in source.splitlines()
        if (match := NODE_DECLARATION_RE.match(line)) is not None
    }
    connected_nodes: set[str] = set()
    step_numbers: set[int] = set()
    edge_count = 0
    masked_lines = _mask_quoted_text(source)
    for line_number, (line, masked_line) in enumerate(
        zip(source.splitlines(), masked_lines, strict=True), 1
    ):
        if EDGE_OPERATOR_RE.search(masked_line) is None:
            continue
        match = EDGE_RE.fullmatch(line)
        if match is None:
            findings.append(
                f"{prefix}:{line_number}: edge must be one labeled unidirectional source line"
            )
            continue
        edge_count += 1
        connected_nodes.update((match.group(1), match.group(4)))
        if example.archetype == "narrative":
            step = CIRCLED_STEP_NUMBER.get(match.group(3)[0])
            if step is None:
                findings.append(
                    f"{prefix}:{line_number}: narrative edge label must start with ① through ⑳"
                )
            else:
                step_numbers.add(step)

    for line_number, line in enumerate(source.splitlines(), 1):
        if ":::" in line:
            findings.append(
                f"{prefix}:{line_number}: inline class syntax is outside the canonical grammar"
            )
        if line.lstrip().startswith("class ") and CLASS_ASSIGNMENT_RE.fullmatch(line) is None:
            findings.append(
                f"{prefix}:{line_number}: class assignment must name nodes and one class"
            )
        if ICON_NODE_CANDIDATE_RE.match(line) and ICON_NODE_RE.fullmatch(line) is None:
            findings.append(
                f"{prefix}:{line_number}: icon node must use one standalone canonical declaration"
            )

    if not edge_count:
        findings.append(f"{prefix}: canonical example must contain at least one edge")
    undeclared = connected_nodes.difference(declarations)
    if undeclared:
        findings.append(f"{prefix}: edge references undeclared nodes: {sorted(undeclared)}")
    if len(connected_nodes) > 12:
        findings.append(f"{prefix}: connected node count {len(connected_nodes)} exceeds 12")
    if example.archetype == "narrative" and step_numbers:
        expected_steps = set(range(1, max(step_numbers) + 1))
        if step_numbers != expected_steps:
            findings.append(
                f"{prefix}: narrative step numbers must be contiguous from ①; "
                f"found {sorted(step_numbers)}"
            )

    icon_matches = [
        match
        for line in source.splitlines()
        if (match := ICON_NODE_RE.fullmatch(line)) is not None
    ]
    if example.rendering == "github-native" and icon_matches:
        findings.append(f"{prefix}: GitHub-native example must not contain icon syntax")
    if example.rendering == "icon" and not icon_matches:
        findings.append(f"{prefix}: icon example must contain at least one icon node")

    prefixes: set[str] = set()
    for match in icon_matches:
        attributes = dict(ICON_ATTRIBUTE_RE.findall(match.group(2)))
        if "shape: icon" not in match.group(2):
            findings.append(f"{prefix}: icon node {match.group(1)} must declare shape: icon")
        if not attributes.get("label", "").strip():
            findings.append(f"{prefix}: icon node {match.group(1)} must have a text label")
        icon_name = attributes.get("icon", "")
        icon_prefix, separator, local_name = icon_name.partition(":")
        if not separator or not icon_prefix or not local_name:
            findings.append(f"{prefix}: icon node {match.group(1)} has invalid icon '{icon_name}'")
        else:
            prefixes.add(icon_prefix)

    expected_packs = {f"@iconify-json/{icon_prefix}" for icon_prefix in prefixes}
    if expected_packs != set(example.icon_packs):
        findings.append(
            f"{prefix}: icon_packs must exactly match used prefixes; "
            f"expected {sorted(expected_packs)}, found {sorted(example.icon_packs)}"
        )

    if example.archetype == "narrative":
        definitions = _parse_class_definitions(source)
        if definitions != SEMANTIC_PALETTE:
            findings.append(f"{prefix}: narrative classDef palette differs from the fixed contract")
        assignments = _parse_class_assignments(source)
        assigned_classes = set(assignments)
        missing_required = example.required_classes.difference(assigned_classes)
        if missing_required:
            findings.append(
                f"{prefix}: required semantic classes are unused: {sorted(missing_required)}"
            )
        unknown_assigned = assigned_classes.difference(SEMANTIC_PALETTE)
        if unknown_assigned:
            findings.append(
                f"{prefix}: unknown semantic classes assigned: {sorted(unknown_assigned)}"
            )
        assigned_nodes = set().union(*assignments.values()) if assignments else set()
        unknown_nodes = assigned_nodes.difference(declarations)
        if unknown_nodes:
            findings.append(
                f"{prefix}: classes assigned to undeclared nodes: {sorted(unknown_nodes)}"
            )

    return findings


def _extract_marked_projection(guide: str, marker: str, rendering: RenderingMode) -> str | None:
    """Extract the native fence or icon picture immediately following a marker."""
    marker_line = f"<!-- canonical-mermaid: {marker} -->"
    if guide.count(marker_line) != 1:
        return None
    remainder = guide.split(marker_line, 1)[1].lstrip()
    if rendering == "github-native":
        opening = "```mermaid\n"
        if not remainder.startswith(opening) or "\n```" not in remainder:
            return None
        return remainder[len(opening) :].split("\n```", 1)[0] + "\n"
    if not remainder.startswith("<picture>") or "</picture>" not in remainder:
        return None
    return remainder.split("</picture>", 1)[0] + "</picture>"


def _check_guide_projection(
    example: CanonicalExample, source: str, repo_root: Path
) -> list[str]:
    """Check that the guide projection is unique and current."""
    guide_path = _full_repo_path(repo_root, example.guide.path)
    if not guide_path.is_file():
        return [f"{example.guide.path}: guide projection file is missing"]
    guide = guide_path.read_text(encoding="utf-8")
    projection = _extract_marked_projection(guide, example.guide.marker, example.rendering)
    if projection is None:
        return [
            f"{example.guide.path}: marker '{example.guide.marker}' must have one valid projection"
        ]
    if example.rendering == "github-native":
        if projection != source:
            return [
                f"{example.guide.path}: marker '{example.guide.marker}' differs "
                f"from {example.source}"
            ]
        return []

    if example.renders is None:
        return [f"{example.identifier}: icon projection requires render paths"]
    guide_directory = example.guide.path.parent.as_posix()
    expected_dark = posixpath.relpath(example.renders.dark.as_posix(), guide_directory)
    expected_light = posixpath.relpath(example.renders.light.as_posix(), guide_directory)
    findings: list[str] = []
    if f'srcset="{expected_dark}"' not in projection:
        findings.append(f"{example.guide.path}: icon projection has wrong dark render path")
    if f'src="{expected_light}"' not in projection:
        findings.append(f"{example.guide.path}: icon projection has wrong light render path")
    if re.search(r'alt="[^"]+"', projection) is None:
        findings.append(f"{example.guide.path}: icon projection requires non-empty alt text")
    return findings


def _check_declared_files(example: CanonicalExample, repo_root: Path) -> list[str]:
    """Check mode-specific config and generated-artifact declarations."""
    findings: list[str] = []
    if example.rendering == "github-native":
        if example.icon_packs or example.configs is not None or example.renders is not None:
            findings.append(
                f"{example.identifier}: GitHub-native example must not declare icon artifacts"
            )
        return findings

    if example.configs is None or example.renders is None:
        return [f"{example.identifier}: icon example requires configs and renders"]
    for kind, paths in (("config", example.configs), ("render", example.renders)):
        for theme, path in (("dark", paths.dark), ("light", paths.light)):
            full_path = _full_repo_path(repo_root, path)
            if not full_path.is_file():
                findings.append(f"{example.identifier}: missing {theme} {kind}: {path}")
                continue
            if kind == "render":
                rendered_svg = full_path.read_text(encoding="utf-8", errors="ignore")
                if not rendered_svg.lstrip().startswith("<svg"):
                    findings.append(f"{example.identifier}: {theme} render is not an SVG: {path}")
                elif UNRESOLVED_ICON_SVG_RE.search(rendered_svg):
                    findings.append(
                        f"{example.identifier}: {theme} render contains an unresolved "
                        f"icon placeholder: {path}"
                    )
    return findings


def check_canonical_diagrams(repo_root: Path) -> list[str]:
    """Validate only the registered canonical examples and their projections."""
    examples = load_canonical_examples(repo_root)
    findings: list[str] = []
    identifiers = [example.identifier for example in examples]
    if len(identifiers) != len(set(identifiers)):
        findings.append(f"{CANONICAL_REGISTRY_PATH}: example IDs must be unique")
    sources = [example.source for example in examples]
    if len(sources) != len(set(sources)):
        findings.append(f"{CANONICAL_REGISTRY_PATH}: source paths must be unique")
    markers = [example.guide.marker for example in examples]
    if len(markers) != len(set(markers)):
        findings.append(f"{CANONICAL_REGISTRY_PATH}: guide markers must be unique")

    for example in examples:
        source_path = _full_repo_path(repo_root, example.source)
        if not source_path.is_file():
            findings.append(f"{example.source}: canonical source is missing")
            continue
        source = source_path.read_text(encoding="utf-8")
        findings.extend(_check_source_contract(example, source))
        findings.extend(_check_guide_projection(example, source, repo_root))
        findings.extend(_check_declared_files(example, repo_root))
    return findings


def run_checks(repo_root: Path) -> list[str]:
    """Run all checks against a repo root and return the combined findings."""
    findings: list[str] = []
    for check in (
        check_manifests_consistent,
        check_skill_frontmatter,
        check_harness_parity,
        check_adr_exists,
        check_swe_loop_contract,
        check_diagram_loop_package,
        check_work_packages_contract,
        check_canonical_diagrams,
    ):
        try:
            findings.extend(check(repo_root))
        except ValidationError as exc:
            findings.append(str(exc))
    return findings


def main() -> int:
    """Run all checks, print a PASS/FAIL report, return the process exit code."""
    findings = run_checks(REPO_ROOT)

    if findings:
        print("FAIL")
        for finding in findings:
            print(f"  - {finding}")
        return 1

    print(
        "PASS: manifests, skills, SWE-loop contracts, ADRs, diagram-loop, and "
        "canonical diagrams are structurally valid."
    )
    print("Reminder: run 'claude plugin validate .' locally for the authoritative")
    print("Claude Code check - this script does not replace it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
