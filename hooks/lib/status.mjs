import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ACTIVE_STATUSES = new Set(['claimed', 'in_progress', 'in_review']);

const PR_URL_RE = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i;
const PR_SHORT_RE = /^(?:([\w.-]+)\/)?([\w.-]+)?#(\d+)$/;
const BRANCH_RE = /^[\w.-]+(?:\/[\w.-]+)*$/;

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = {
  open: 10 * 60 * 1000,
  closed: 6 * 60 * 60 * 1000,
  merged: 30 * DAY_MS,
};

/**
 * Classify a work package `ref`.
 * - `#12`, `repo#12`, `owner/repo#12`, or a GitHub pull request URL: a PR.
 * - `branch:<name>`, or a bare token shaped like a branch name: a branch
 *   candidate (file paths also match the shape; they never resolve to a
 *   branch, so they stay inert).
 * - Anything else (other `<kind>:` prefixes, prose, issue URLs): null.
 */
export function parseRef(ref) {
  const value = String(ref ?? '').trim();
  if (!value) return null;
  const url = value.match(PR_URL_RE);
  if (url) {
    return { kind: 'pr', repo: `${url[1]}/${url[2]}`, number: Number(url[3]), key: `${url[1]}/${url[2]}#${url[3]}` };
  }
  const short = value.match(PR_SHORT_RE);
  if (short) {
    const repo = short[1] ? `${short[1]}/${short[2]}` : short[2] || null;
    return { kind: 'pr', repo, number: Number(short[3]), key: `${repo ?? ''}#${short[3]}` };
  }
  if (value.startsWith('branch:')) {
    const name = value.slice('branch:'.length).trim();
    return name ? { kind: 'branch', name } : null;
  }
  if (/^[a-z][\w-]*:/i.test(value)) return null;
  return BRANCH_RE.test(value) ? { kind: 'branch', name: value } : null;
}

function cacheFilePath(env) {
  const base =
    env.RATCHET_CACHE_DIR ||
    (env.XDG_CACHE_HOME ? path.join(env.XDG_CACHE_HOME, 'ratchet') : path.join(os.homedir(), '.cache', 'ratchet'));
  return path.join(base, 'pr-states.json');
}

function readCache(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(file, cache) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache));
  } catch {
    // A missing cache only costs a refetch.
  }
}

function apiPath(parsed) {
  if (!parsed.repo) return `repos/{owner}/{repo}/pulls/${parsed.number}`;
  if (parsed.repo.includes('/')) return `repos/${parsed.repo}/pulls/${parsed.number}`;
  return `repos/{owner}/${parsed.repo}/pulls/${parsed.number}`;
}

function normalizePr(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const merged = Boolean(raw.merged_at ?? raw.mergedAt) || raw.state === 'merged';
  const state = merged ? 'merged' : String(raw.state ?? '').toLowerCase();
  if (!['open', 'closed', 'merged'].includes(state)) return null;
  return {
    state,
    headRef: raw.head?.ref ?? raw.headRef ?? raw.headRefName ?? null,
  };
}

function fetchPr(repoRoot, parsed, timeoutMs) {
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['api', apiPath(parsed)],
      { cwd: repoRoot, encoding: 'utf8', timeout: timeoutMs },
      (error, stdout) => {
        if (error) return resolve(null);
        try {
          resolve(normalizePr(JSON.parse(stdout)));
        } catch {
          resolve(null);
        }
      }
    );
  });
}

/**
 * Resolve PR state for each PR-shaped ref. Returns a Map of ref key to
 * `{ state: 'open'|'closed'|'merged', headRef }`. Refs that cannot be
 * resolved (no `gh`, no network, timeout, unknown PR) are absent from the
 * map, so callers fall back to the ledger's own status.
 *
 * `RATCHET_MOCK_GH_PRS_JSON` replaces `gh` with a JSON object keyed by ref
 * key (`#12`, `repo#3`, `owner/repo#4`); a non-object value means failure.
 */
export async function resolvePrStates(repoRoot, refs, options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  const timeoutMs = options.timeoutMs ?? 4000;
  const useCache = options.useCache ?? true;
  const states = new Map();
  const unique = new Map();
  for (const ref of refs) {
    const parsed = typeof ref === 'string' ? parseRef(ref) : ref;
    if (parsed?.kind === 'pr') unique.set(parsed.key, parsed);
  }
  if (!unique.size) return states;

  if (env.RATCHET_MOCK_GH_PRS_JSON !== undefined) {
    let mock = {};
    try {
      mock = JSON.parse(env.RATCHET_MOCK_GH_PRS_JSON) ?? {};
    } catch {
      mock = {};
    }
    for (const key of unique.keys()) {
      const pr = normalizePr(mock[key]);
      if (pr) states.set(key, pr);
    }
    return states;
  }

  const cacheFile = cacheFilePath(env);
  const cache = useCache ? readCache(cacheFile) : {};
  const pending = [];
  for (const [key, parsed] of unique) {
    const cacheKey = `${repoRoot}|${key}`;
    const hit = cache[cacheKey];
    if (useCache && hit && now - hit.fetchedAt < (CACHE_TTL_MS[hit.state] ?? 0)) {
      states.set(key, { state: hit.state, headRef: hit.headRef ?? null });
      continue;
    }
    pending.push(
      fetchPr(repoRoot, parsed, timeoutMs).then((pr) => {
        if (!pr) return;
        states.set(key, pr);
        cache[cacheKey] = { ...pr, fetchedAt: now };
      })
    );
  }
  if (pending.length) {
    await Promise.all(pending);
    writeCache(cacheFile, cache);
  }
  return states;
}

/** Unix-ms time of the last commit on a local or `origin/` branch, or null. */
export function lastCommitTime(repoRoot, branch) {
  if (!branch) return null;
  for (const candidate of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    try {
      const out = execFileSync('git', ['log', '-1', '--format=%ct', candidate, '--'], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (out) return Number(out) * 1000;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

export function currentBranch(repoRoot) {
  try {
    const out = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out && out !== 'HEAD' ? out : null;
  } catch {
    return null;
  }
}

/** The branch a package's work lives on, when the ledger or its PR names one. */
export function packageBranch(wp, prStates) {
  const parsed = parseRef(wp.ref);
  if (!parsed) return null;
  if (parsed.kind === 'branch') return parsed.name;
  return prStates?.get(parsed.key)?.headRef ?? null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when `branch` belongs to the package: its ref names the branch, its
 * PR's head is the branch, or the branch name contains the package ID as a
 * whole token (`feat/wp-kv.1-schema` matches `WP-KV.1`, not `WP-KV.10`).
 */
export function packageMatchesBranch(wp, branch, prStates) {
  if (!branch) return false;
  if (packageBranch(wp, prStates) === branch) return true;
  if (!wp.id) return false;
  const idPattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(wp.id.toLowerCase())}($|[^a-z0-9])`);
  return idPattern.test(branch.toLowerCase());
}

/**
 * Attach `effectiveStatus` to each package from ground truth. Evidence is
 * read only for started packages (`claimed`, `in_progress`, `in_review`),
 * whose `ref` names the delivering PR or branch. On a `todo` package a `ref`
 * is context (often the source PR a lane was split from), not delivery.
 * - a merged PR ref means `done` (`derived: 'merged'`: the ledger lags);
 * - a closed, unmerged PR ref means `stale?`;
 * - no commits on the package's branch for `staleDays` means `stale?`.
 * Without resolvable evidence the ledger status stands.
 */
export function deriveStatuses(workPackages, prStates, options = {}) {
  const now = options.now ?? Date.now();
  const staleDays = options.staleDays ?? 14;
  const branchTime = options.branchTime ?? (() => null);
  return workPackages.map((wp) => {
    const result = { ...wp, effectiveStatus: wp.status, derived: null, staleReason: null };
    if (!ACTIVE_STATUSES.has(wp.status)) return result;
    const parsed = parseRef(wp.ref);
    const pr = parsed?.kind === 'pr' ? prStates.get(parsed.key) : null;
    if (pr?.state === 'merged') {
      return { ...result, effectiveStatus: 'done', derived: 'merged' };
    }
    if (pr?.state === 'closed') {
      return { ...result, effectiveStatus: 'stale?', staleReason: `${wp.ref} closed without merging` };
    }
    const branch = packageBranch(wp, prStates);
    const last = branch ? branchTime(branch) : null;
    if (last !== null && now - last > staleDays * DAY_MS) {
      const days = Math.floor((now - last) / DAY_MS);
      return { ...result, effectiveStatus: 'stale?', staleReason: `no commits on ${branch} for ${days} days` };
    }
    return result;
  });
}
