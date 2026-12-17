import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { currentBranch, packageMatchesBranch } from './lib/status.mjs';
import { findActiveSweLoops, findRatchetDir, parseWorkPackages } from './session-start.mjs';

const GH_PR_CREATE_RE = /\bgh\s+(?:--?[\w-]+(?:=\S+|\s+\S+)?\s+)*pr\s+create\b/i;
const GIT_COMMIT_OR_PUSH_RE =
  /\bgit\b(?:\s+(?:-[Cc]\s+\S+|--(?:git-dir|work-tree)(?:=\S+|\s+\S+)|--?[\w-]+))*\s+(?:commit|push)\b/i;

function resolveBaseRef(repoRoot) {
  for (const candidate of ['origin/main', 'origin/master', 'main', 'master']) {
    try {
      execFileSync('git', ['rev-parse', '--verify', candidate], {
        cwd: repoRoot,
        stdio: 'ignore',
      });
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

function deny(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

function ledgerAt(repoRoot, revision) {
  try {
    return execFileSync('git', ['show', `${revision}:.ratchet/work-packages.yaml`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

/**
 * Packages whose status differs between two ledger texts, including
 * packages added or removed (archived) on the branch.
 */
export function changedPackageIds(baseText, headText) {
  const base = new Map(parseWorkPackages(baseText ?? '').map((wp) => [wp.id, wp.status]));
  const head = new Map(parseWorkPackages(headText ?? '').map((wp) => [wp.id, wp.status]));
  const changed = new Set();
  for (const [id, status] of head) {
    if (base.get(id) !== status) changed.add(id);
  }
  for (const id of base.keys()) {
    if (!head.has(id)) changed.add(id);
  }
  return changed;
}

/**
 * Evaluate a PreToolUse Bash command.
 * 1. Blocks `git commit` and `git push` when an active swe-loop for the repo is in `mode: workspace`.
 * 2. Gates `gh pr create` inside repositories that contain `.ratchet/work-packages.yaml`
 *    unless `pr_gate` is off: the branch must change the status of a work
 *    package, and of one that belongs to this branch when any does.
 */
export function evaluatePreToolUse(hookInput, fallbackCwd = process.cwd()) {
  const command = String(hookInput?.tool_input?.command ?? '');
  if (!command) {
    return null;
  }

  const startDir = String(
    hookInput?.cwd || process.env.CLAUDE_PROJECT_DIR || fallbackCwd
  );

  if (GIT_COMMIT_OR_PUSH_RE.test(command)) {
    const workspaceLoop = findActiveSweLoops(startDir).find(
      (loop) => loop.mode === 'workspace'
    );
    if (workspaceLoop) {
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `Blocked git commit/push: active swe-loop '${workspaceLoop.slug}' (${workspaceLoop.statePath}) is in workspace mode. Leave changes staged/unstaged in the working tree instead of committing or pushing.`,
        },
      };
    }
  }

  if (!GH_PR_CREATE_RE.test(command)) {
    return null;
  }

  const ratchetDir = findRatchetDir(startDir);
  if (!ratchetDir) {
    return null;
  }
  const repoRoot = path.dirname(ratchetDir);
  if (!loadConfig(ratchetDir).prGate) {
    return null;
  }

  try {
    const uncommitted = execFileSync(
      'git',
      ['status', '--porcelain', '--', '.ratchet/work-packages.yaml', '.ratchet/human-dependencies.md'],
      { cwd: repoRoot, encoding: 'utf8' }
    ).trim();
    if (uncommitted) {
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason:
            'Blocked gh pr create: .ratchet/ has uncommitted changes. Commit and push your updates to .ratchet/work-packages.yaml (and .ratchet/human-dependencies.md if modified) before opening the PR.',
        },
      };
    }

    const baseRef = resolveBaseRef(repoRoot);
    if (baseRef) {
      const mergeBase = execFileSync('git', ['merge-base', baseRef, 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
      }).trim();
      const headText = ledgerAt(repoRoot, 'HEAD') ?? '';
      const changed = changedPackageIds(ledgerAt(repoRoot, mergeBase), headText);
      if (!changed.size) {
        return deny(
          'Blocked gh pr create: no work package changed status in .ratchet/work-packages.yaml on this branch. Set the delivered work package to status: done (so merging the PR updates main atomically) and commit + push before running gh pr create.'
        );
      }
      const branch = currentBranch(repoRoot);
      const owned = parseWorkPackages(headText).filter((wp) =>
        packageMatchesBranch(wp, branch, null)
      );
      if (owned.length && !owned.some((wp) => changed.has(wp.id))) {
        return deny(
          `Blocked gh pr create: work packages matching branch '${branch}' (${owned
            .map((wp) => wp.id)
            .join(', ')}) did not change status on this branch. Set the delivered package to status: done and commit + push before running gh pr create.`
        );
      }
    }
  } catch {
    return null;
  }

  return null;
}

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      const decision = evaluatePreToolUse(parsed);
      if (decision) {
        process.stdout.write(JSON.stringify(decision));
      }
    }
  } catch {
    // Do not block tool execution on malformed hook stdin.
  }
}
