import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOKS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SESSION_START = path.join(HOOKS_DIR, 'session-start.mjs');
export const PRE_TOOL_USE = path.join(HOOKS_DIR, 'pre-tool-use.mjs');
export const SYNC = path.resolve(HOOKS_DIR, '..', 'skills', 'work-packages', 'scripts', 'sync.mjs');

export const DAY_SECONDS = 24 * 60 * 60;

/** A one-line flow-mapping ledger entry with defaults for unspecified fields. */
export function wp(fields) {
  const merged = {
    id: fields.id,
    lane: 'core',
    title: `"${fields.id} title"`,
    depends_on: '[]',
    blocked_by: '[]',
    human_gate: 'false',
    status: 'todo',
    owner: 'null',
    ...fields,
  };
  const parts = Object.entries(merged).map(([key, value]) =>
    key === 'ref' ? `ref: "${value}"` : `${key}: ${value}`
  );
  return `  - { ${parts.join(', ')} }`;
}

export function ledger(entries) {
  return ['# fixture ledger', 'work_packages:', ...entries, ''].join('\n');
}

function git(cwd, args, env = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  }).trim();
}

/**
 * A temporary git repository on `main` with the given `.ratchet/` files
 * committed. Returns helpers bound to it; call `cleanup()` when done.
 */
export function makeRepo(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ratchet-hook-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['config', 'user.email', 'test@example.invalid']);
  git(repo, ['config', 'user.name', 'Test']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  const write = (relative, text) => {
    const full = path.join(repo, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };
  for (const [relative, text] of Object.entries(files)) write(relative, text);
  fs.writeFileSync(path.join(repo, 'README.md'), 'fixture\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'init']);

  return {
    root,
    repo,
    write,
    read: (relative) => fs.readFileSync(path.join(repo, relative), 'utf8'),
    exists: (relative) => fs.existsSync(path.join(repo, relative)),
    git: (...args) => git(repo, args),
    /** Commit all changes, optionally back-dated by `daysAgo`. */
    commit(message, daysAgo = 0) {
      git(repo, ['add', '-A']);
      const date = `@${Math.floor(Date.now() / 1000) - daysAgo * DAY_SECONDS} +0000`;
      git(repo, ['commit', '-q', '--allow-empty', '-m', message], {
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      });
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

/** Environment isolating a hook from the user's machine and from `gh`. */
export function hookEnv(fixture, overrides = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('RATCHET_') || key === 'CLAUDE_PROJECT_DIR') delete env[key];
  }
  return {
    ...env,
    HOME: fixture.root,
    RATCHET_SWE_LOOPS_ROOT: path.join(fixture.root, 'swe-loops'),
    RATCHET_CACHE_DIR: path.join(fixture.root, 'cache'),
    RATCHET_MOCK_GH_PRS_JSON: '{}',
    RATCHET_MOCK_GH_ISSUES_JSON: '[]',
    ...overrides,
  };
}

export function runSessionStart(fixture, env = {}) {
  return execFileSync('node', [SESSION_START, fixture.repo], {
    encoding: 'utf8',
    env: hookEnv(fixture, env),
  });
}

export function runPreToolUse(fixture, command, env = {}) {
  const out = execFileSync('node', [PRE_TOOL_USE], {
    cwd: fixture.repo,
    encoding: 'utf8',
    input: JSON.stringify({ cwd: fixture.repo, tool_input: { command } }),
    env: hookEnv(fixture, env),
  });
  return out ? JSON.parse(out) : null;
}

export function runSync(fixture, args = [], env = {}) {
  return execFileSync('node', [SYNC, ...args, fixture.repo], {
    encoding: 'utf8',
    env: hookEnv(fixture, env),
  });
}

/** Register an active swe-loop for the fixture repository. */
export function activateSweLoop(fixture, mode = 'branch') {
  const dir = path.join(fixture.root, 'swe-loops', path.basename(fixture.repo), 'demo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'state.md'),
    `- **Status:** in progress\n- **Mode:** ${mode}\n- **Current phase:** 3 Implement\n`
  );
}
