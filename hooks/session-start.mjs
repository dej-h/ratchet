import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import {
  ACTIVE_STATUSES,
  currentBranch,
  deriveStatuses,
  lastCommitTime,
  packageMatchesBranch,
  resolvePrStates,
} from './lib/status.mjs';

const WORK_PACKAGES_FILE = 'work-packages.yaml';
const HUMAN_DEPS_FILE = 'human-dependencies.md';

/**
 * Walk upward from startDir looking for `.ratchet/work-packages.yaml`.
 * Returns the `.ratchet` directory path, or null when absent.
 */
export function findRatchetDir(startDir) {
  let current = path.resolve(startDir);
  while (true) {
    const candidate = path.join(current, '.ratchet');
    const wpPath = path.join(candidate, WORK_PACKAGES_FILE);
    if (fs.existsSync(wpPath) && fs.statSync(wpPath).isFile()) {
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function findRepoRoot(startDir) {
  let current = path.resolve(startDir);
  while (true) {
    if (
      fs.existsSync(path.join(current, '.git')) ||
      fs.existsSync(path.join(current, '.ratchet'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

function readStateField(stateText, fieldName) {
  const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^-\\s*\\*\\*${escaped}:\\*\\*\\s*(.+)$`, 'im');
  const match = stateText.match(re);
  return match ? match[1].trim() : '';
}

/**
 * Find active swe-loop state.md files for the repository at startDir.
 */
export function findActiveSweLoops(startDir) {
  const repoRoot = findRepoRoot(startDir);
  const repoBase = path.basename(repoRoot);
  const loopsRoot =
    process.env.RATCHET_SWE_LOOPS_ROOT ||
    path.join(os.homedir(), '.claude', 'swe-loops');
  const repoLoopsDir = path.join(loopsRoot, repoBase);
  if (!fs.existsSync(repoLoopsDir) || !fs.statSync(repoLoopsDir).isDirectory()) {
    return [];
  }

  const activeLoops = [];
  for (const entry of fs.readdirSync(repoLoopsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const statePath = path.join(repoLoopsDir, entry.name, 'state.md');
    if (!fs.existsSync(statePath) || !fs.statSync(statePath).isFile()) {
      continue;
    }
    const text = fs.readFileSync(statePath, 'utf8');
    const status = readStateField(text, 'Status').toLowerCase().replace(/\s+/g, '_');
    if (status === 'active' || status === 'in_progress') {
      activeLoops.push({
        slug: entry.name,
        statePath,
        status,
        profile: readStateField(text, 'Profile'),
        mode: readStateField(text, 'Mode').toLowerCase(),
        currentPhase: readStateField(text, 'Current phase'),
        currentBoundary: readStateField(text, 'Current boundary'),
        currentTask: readStateField(text, 'Current task'),
        nextAction: readStateField(text, 'Next action'),
      });
    }
  }
  return activeLoops;
}

export function buildSweLoopBriefing(activeLoops) {
  if (!activeLoops.length) {
    return '';
  }
  const lines = ['<ratchet-swe-loop>'];
  for (const loop of activeLoops) {
    lines.push(
      `Active swe-loop '${loop.slug}' (${loop.statePath}): mode=${loop.mode || 'unknown'}, profile=${loop.profile || 'feature'}, phase=${loop.currentPhase || 'unknown'}, boundary=${loop.currentBoundary || 'none'}, task=${loop.currentTask || 'none'}.`
    );
    if (loop.nextAction) {
      lines.push(`  Next action: ${loop.nextAction}`);
    }
  }
  lines.push('</ratchet-swe-loop>', '');
  return lines.join('\n');
}

function stripScalar(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseListValue(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return [];
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) {
    return [];
  }
  return inner
    .split(',')
    .map((item) => stripScalar(item))
    .filter(Boolean);
}

function splitTopLevelFields(flowContent) {
  const fields = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < flowContent.length; i += 1) {
    const ch = flowContent[i];
    if (quote) {
      if (ch === quote && flowContent[i - 1] !== '\\') {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ']' || ch === '}') {
      depth -= 1;
    } else if (
      ch === ',' &&
      depth === 0 &&
      /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:/.test(flowContent.slice(i + 1))
    ) {
      fields.push(flowContent.slice(start, i));
      start = i + 1;
    }
  }
  fields.push(flowContent.slice(start));
  return fields;
}

function stripTrailingComment(rawLine) {
  let quote = null;
  let braceDepth = 0;
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    if (quote) {
      if (ch === quote && rawLine[i - 1] !== '\\') {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{' || ch === '[') {
      braceDepth += 1;
    } else if (ch === '}' || ch === ']') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (
      ch === '#' &&
      braceDepth === 0 &&
      (i === 0 || /\s/.test(rawLine[i - 1]))
    ) {
      return rawLine.slice(0, i);
    }
  }
  return rawLine;
}

function normalizeWorkPackage(rawObj) {
  return {
    id: String(rawObj.id ?? ''),
    lane: String(rawObj.lane ?? 'default'),
    title: String(rawObj.title ?? ''),
    ref: rawObj.ref && rawObj.ref !== 'null' ? String(rawObj.ref) : null,
    depends_on: Array.isArray(rawObj.depends_on) ? rawObj.depends_on : [],
    blocked_by: Array.isArray(rawObj.blocked_by) ? rawObj.blocked_by : [],
    human_gate: rawObj.human_gate === true || rawObj.human_gate === 'true',
    status: String(rawObj.status ?? 'todo'),
    owner:
      rawObj.owner && rawObj.owner !== 'null' ? String(rawObj.owner) : null,
  };
}

function parseFlowMapping(flowText) {
  const inner = flowText.trim().replace(/^\{/, '').replace(/\}$/, '');
  const obj = {};
  for (const part of splitTopLevelFields(inner)) {
    const colonIndex = part.indexOf(':');
    if (colonIndex === -1) {
      continue;
    }
    const key = part.slice(0, colonIndex).trim();
    const rawVal = part.slice(colonIndex + 1).trim();
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      obj[key] = parseListValue(rawVal);
    } else if (rawVal === 'true' || rawVal === 'false') {
      obj[key] = rawVal === 'true';
    } else if (rawVal === 'null' || rawVal === '~' || rawVal === '') {
      obj[key] = null;
    } else {
      obj[key] = stripScalar(rawVal);
    }
  }
  return normalizeWorkPackage(obj);
}

/**
 * Parse `.ratchet/work-packages.yaml` without external dependencies.
 * Supports flow-mapping items (`- { id: WP-1.1, ... }`) and block items.
 */
export function parseWorkPackages(yamlText) {
  const items = [];
  let inWorkPackages = false;
  let currentBlock = null;

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = stripTrailingComment(rawLine);
    if (!line.trim()) {
      continue;
    }

    if (/^work_packages\s*:/.test(line.trim()) && !line.startsWith(' ')) {
      inWorkPackages = true;
      continue;
    }
    if (!line.startsWith(' ') && !line.startsWith('-') && line.includes(':')) {
      if (currentBlock) {
        items.push(normalizeWorkPackage(currentBlock));
        currentBlock = null;
      }
      inWorkPackages = false;
      continue;
    }
    if (!inWorkPackages) {
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.startsWith('-')) {
      if (currentBlock) {
        items.push(normalizeWorkPackage(currentBlock));
        currentBlock = null;
      }
      const afterDash = trimmed.slice(1).trim();
      if (afterDash.startsWith('{') && afterDash.endsWith('}')) {
        items.push(parseFlowMapping(afterDash));
      } else if (afterDash.includes(':')) {
        currentBlock = {};
        const colon = afterDash.indexOf(':');
        const key = afterDash.slice(0, colon).trim();
        const val = afterDash.slice(colon + 1).trim();
        currentBlock[key] = val.startsWith('[')
          ? parseListValue(val)
          : stripScalar(val);
      }
    } else if (currentBlock && trimmed.includes(':')) {
      const colon = trimmed.indexOf(':');
      const key = trimmed.slice(0, colon).trim();
      const val = trimmed.slice(colon + 1).trim();
      currentBlock[key] = val.startsWith('[')
        ? parseListValue(val)
        : stripScalar(val);
    }
  }

  if (currentBlock) {
    items.push(normalizeWorkPackage(currentBlock));
  }
  return items.filter((item) => item.id);
}

/**
 * Parse `.ratchet/human-dependencies.md` Markdown table rows keyed by ID (`HD-xx` / `Q-xx`).
 */
export function parseHumanDependencies(markdownText) {
  const deps = new Map();
  if (!markdownText) {
    return deps;
  }
  const lines = markdownText.split(/\r?\n/);
  let headers = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
      continue;
    }
    const cells = trimmed
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
    if (cells.every((c) => /^[-:]+$/.test(c))) {
      continue;
    }
    if (!headers) {
      headers = cells.map((h) => h.toLowerCase());
      continue;
    }
    const idIndex = headers.findIndex((h) => h === 'id');
    if (idIndex === -1 || !cells[idIndex]) {
      continue;
    }
    const id = cells[idIndex].replace(/`/g, '').trim();
    const whatIndex = headers.findIndex(
      (h) => h.startsWith('what') || h.startsWith('question')
    );
    const unblockIndex = headers.findIndex((h) => h.startsWith('unblock'));
    const statusIndex = headers.findIndex((h) => h.startsWith('status'));

    deps.set(id, {
      id,
      what: whatIndex !== -1 ? cells[whatIndex] ?? '' : '',
      unblockWith: unblockIndex !== -1 ? cells[unblockIndex] ?? '' : '',
      status: statusIndex !== -1 ? cells[statusIndex] ?? '' : 'Open',
    });
  }
  return deps;
}

function isDependencyDone(depStatus) {
  return /^done\b/i.test(String(depStatus ?? '').trim());
}

/**
 * Extract all `#<number>` references mentioned in `.ratchet/` files.
 */
export function extractReferencedNumbers(yamlText, hdText = '') {
  const refs = new Set();
  const combined = `${yamlText}\n${hdText}`;
  for (const match of combined.matchAll(/#(\d+)\b/g)) {
    refs.add(Number(match[1]));
  }
  return refs;
}

function fetchOpenGitHubIssues(repoRoot) {
  if (process.env.RATCHET_SKIP_GH_ISSUES === '1') {
    return [];
  }
  if (process.env.RATCHET_MOCK_GH_ISSUES_JSON) {
    try {
      return JSON.parse(process.env.RATCHET_MOCK_GH_ISSUES_JSON);
    } catch {
      return [];
    }
  }
  try {
    const raw = execFileSync(
      'gh',
      ['api', 'repos/{owner}/{repo}/issues?state=open&per_page=50'],
      { cwd: repoRoot, encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((item) => !item.pull_request)
          .map((item) => ({ number: item.number, title: item.title }))
      : [];
  } catch {
    return [];
  }
}

function statusOf(wp) {
  return wp.effectiveStatus ?? wp.status;
}

function openBlockersNote(wp, humanDeps) {
  const openBlockers = wp.blocked_by
    .map((id) => humanDeps.get(id) ?? { id, unblockWith: '', status: 'Open' })
    .filter((dep) => !isDependencyDone(dep.status));
  if (!openBlockers.length) return '';
  return ` | Open blockers: ${openBlockers
    .map((d) => (d.unblockWith ? `${d.id} (Unblock-with: ${d.unblockWith})` : d.id))
    .join('; ')}`;
}

/** Group packages by their effective (evidence-derived) status. */
export function classifyWorkPackages(workPackages) {
  const doneIds = new Set(
    workPackages.filter((wp) => statusOf(wp) === 'done').map((wp) => wp.id)
  );
  return {
    doneIds,
    active: workPackages.filter((wp) => ACTIVE_STATUSES.has(statusOf(wp))),
    stale: workPackages.filter((wp) => statusOf(wp) === 'stale?'),
    lagging: workPackages.filter((wp) => wp.derived === 'merged'),
    ready: workPackages.filter(
      (wp) => statusOf(wp) === 'todo' && wp.depends_on.every((depId) => doneIds.has(depId))
    ),
    blocked: workPackages.filter((wp) => statusOf(wp) === 'blocked'),
  };
}

function buildSummary(groups, humanDeps, untrackedIssues) {
  const counts = [
    `${groups.active.length} active`,
    `${groups.ready.length} ready`,
    `${groups.blocked.length} blocked`,
  ];
  if (groups.stale.length) counts.push(`${groups.stale.length} stale?`);
  if (groups.lagging.length) counts.push(`${groups.lagging.length} merged but not marked done`);
  if (untrackedIssues.length) counts.push(`${untrackedIssues.length} untracked GitHub issues`);
  const lines = [
    '<ratchet-work-packages>',
    `Ratchet ledger: ${counts.join(', ')}. Run /ratchet:work-packages for details.`,
  ];
  if (groups.ready.length) {
    lines.push('Next ready:');
    for (const wp of groups.ready.slice(0, 3)) {
      const gateTag = wp.human_gate ? ' [human_gate]' : '';
      lines.push(`  - ${wp.id}: ${wp.title}${gateTag}${openBlockersNote(wp, humanDeps)}`);
    }
  }
  lines.push('</ratchet-work-packages>', '');
  return lines.join('\n');
}

/**
 * Build the `<ratchet-work-packages>` briefing injected at session start.
 * `level: 'summary'` emits counts plus the next three ready packages with
 * their open blockers; `level: 'full'` lists every unfinished package.
 * Packages carrying `effectiveStatus` (see `deriveStatuses`) are grouped by
 * that status instead of the ledger's.
 */
export function buildBriefing(
  ratchetDir,
  workPackages,
  humanDeps,
  untrackedIssues = [],
  options = {}
) {
  if (!workPackages.length && !untrackedIssues.length) {
    return '';
  }
  const groups = classifyWorkPackages(workPackages);
  if ((options.level ?? 'full') === 'summary') {
    return buildSummary(groups, humanDeps, untrackedIssues);
  }

  const lines = [
    '<ratchet-work-packages>',
    `Repository work-package ledger loaded from ${path.join(ratchetDir, WORK_PACKAGES_FILE)} (${groups.doneIds.size}/${workPackages.length} done).`,
  ];

  if (untrackedIssues.length) {
    lines.push(
      'Untracked Open GitHub Issues (not yet in .ratchet/work-packages.yaml; triage into a lane when starting work):'
    );
    for (const issue of untrackedIssues) {
      lines.push(`  - #${issue.number}: ${issue.title}`);
    }
  }

  if (groups.active.length) {
    lines.push('Active / In Review:');
    for (const wp of groups.active) {
      const gateTag = wp.human_gate ? ' [human_gate]' : '';
      const ownerTag = wp.owner ? ` (owner: ${wp.owner})` : '';
      lines.push(
        `  - ${wp.id} [${wp.lane}] (${wp.status}): ${wp.title}${gateTag}${ownerTag}`
      );
    }
  }

  if (groups.stale.length) {
    lines.push('Stale? (the ledger says unfinished; confirm and update the ledger):');
    for (const wp of groups.stale) {
      lines.push(`  - ${wp.id} [${wp.lane}] (${wp.status}): ${wp.title} (${wp.staleReason})`);
    }
  }

  if (groups.lagging.length) {
    lines.push('Merged but not marked done (counted as done; run the work-packages sync):');
    for (const wp of groups.lagging) {
      lines.push(`  - ${wp.id} [${wp.lane}] (${wp.status}, ${wp.ref} merged): ${wp.title}`);
    }
  }

  if (groups.ready.length) {
    lines.push('Ready Next (all depends_on done):');
    for (const wp of groups.ready) {
      const gateTag = wp.human_gate ? ' [human_gate]' : '';
      lines.push(
        `  - ${wp.id} [${wp.lane}]: ${wp.title}${gateTag}${openBlockersNote(wp, humanDeps)}`
      );
    }
  }

  if (groups.blocked.length) {
    lines.push('Blocked:');
    for (const wp of groups.blocked) {
      const blockers = wp.blocked_by.join(', ') || 'unspecified';
      lines.push(`  - ${wp.id} [${wp.lane}]: ${wp.title} (blocked_by: ${blockers})`);
    }
  }

  lines.push('</ratchet-work-packages>', '');
  return lines.join('\n');
}

/**
 * Read the ledger, derive statuses from PR and branch evidence, and return
 * packages annotated with `effectiveStatus`. Shared by the hook and sync.
 */
export async function loadDerivedLedger(ratchetDir, options = {}) {
  const env = options.env ?? process.env;
  const config = options.config ?? loadConfig(ratchetDir, env);
  const repoRoot = path.dirname(ratchetDir);
  const yamlText = fs.readFileSync(path.join(ratchetDir, WORK_PACKAGES_FILE), 'utf8');
  const hdPath = path.join(ratchetDir, HUMAN_DEPS_FILE);
  const hdText = fs.existsSync(hdPath) ? fs.readFileSync(hdPath, 'utf8') : '';
  const workPackages = parseWorkPackages(yamlText);
  const prStates = await resolvePrStates(
    repoRoot,
    workPackages.filter((wp) => ACTIVE_STATUSES.has(wp.status) && wp.ref).map((wp) => wp.ref),
    { env, useCache: options.useCache ?? true }
  );
  const derived = deriveStatuses(workPackages, prStates, {
    staleDays: config.staleDays,
    now: options.now,
    branchTime: (branch) => lastCommitTime(repoRoot, branch),
  });
  return { config, repoRoot, yamlText, hdText, workPackages: derived, prStates };
}

export async function runSessionStart(startDir, env = process.env) {
  const activeLoops = findActiveSweLoops(startDir);
  const sweLoopBlock = buildSweLoopBriefing(activeLoops);
  const ratchetDir = findRatchetDir(startDir);
  if (!ratchetDir) {
    return sweLoopBlock;
  }
  const config = loadConfig(ratchetDir, env);
  if (config.briefing === 'off') {
    return sweLoopBlock;
  }
  const { repoRoot, yamlText, hdText, workPackages, prStates } = await loadDerivedLedger(
    ratchetDir,
    { env, config }
  );
  const humanDeps = parseHumanDependencies(hdText);

  let untrackedIssues = [];
  if (config.untrackedIssues) {
    const referencedNumbers = extractReferencedNumbers(yamlText, hdText);
    untrackedIssues = fetchOpenGitHubIssues(repoRoot).filter(
      (issue) =>
        typeof issue?.number === 'number' && !referencedNumbers.has(issue.number)
    );
  }

  let level = config.briefing;
  if (level === 'summary') {
    const branch = currentBranch(repoRoot);
    const onPackageBranch = workPackages.some(
      (wp) => wp.effectiveStatus !== 'done' && packageMatchesBranch(wp, branch, prStates)
    );
    if (activeLoops.length || onPackageBranch) {
      level = 'full';
    }
  }

  const wpBlock = buildBriefing(ratchetDir, workPackages, humanDeps, untrackedIssues, {
    level,
  });
  return `${sweLoopBlock}${wpBlock}`;
}

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const targetDir =
    process.argv[2] || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  try {
    const output = await runSessionStart(targetDir);
    if (output) {
      process.stdout.write(output);
    }
  } catch {
    // Never block session start on a malformed local file.
  }
}
