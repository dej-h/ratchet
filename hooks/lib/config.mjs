import fs from 'node:fs';
import path from 'node:path';

export const CONFIG_FILE = 'config.yaml';

export const DEFAULT_CONFIG = Object.freeze({
  briefing: 'summary',
  untrackedIssues: false,
  prGate: true,
  staleDays: 14,
});

const BRIEFING_LEVELS = new Set(['off', 'summary', 'full']);

/** Config keys as written in `.ratchet/config.yaml`, with their env override. */
const KEYS = {
  briefing: { file: 'briefing', env: 'RATCHET_WP_BRIEFING', parse: parseBriefing },
  untrackedIssues: {
    file: 'untracked_issues',
    env: 'RATCHET_WP_UNTRACKED_ISSUES',
    parse: parseBoolean,
  },
  prGate: { file: 'pr_gate', env: 'RATCHET_WP_PR_GATE', parse: parseBoolean },
  staleDays: { file: 'stale_days', env: 'RATCHET_WP_STALE_DAYS', parse: parsePositiveInt },
};

function parseBriefing(raw) {
  const value = String(raw).trim().toLowerCase();
  return BRIEFING_LEVELS.has(value) ? value : undefined;
}

function parseBoolean(raw) {
  const value = String(raw).trim().toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(value)) return true;
  if (['false', 'no', 'off', '0'].includes(value)) return false;
  return undefined;
}

function parsePositiveInt(raw) {
  const value = Number.parseInt(String(raw).trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/** Parse flat `key: value` lines; comments and unknown keys are ignored. */
export function parseConfigText(text) {
  const raw = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const withoutComment = line.replace(/(^|\s)#.*$/, '');
    const match = withoutComment.match(/^([a-z_]+)\s*:\s*(.*?)\s*$/);
    if (!match) continue;
    raw[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return raw;
}

/**
 * Resolve the effective configuration: environment variables override
 * `.ratchet/config.yaml`, which overrides the defaults. Invalid values fall
 * through to the next source.
 */
export function loadConfig(ratchetDir, env = process.env) {
  let fileValues = {};
  if (ratchetDir) {
    const configPath = path.join(ratchetDir, CONFIG_FILE);
    try {
      fileValues = parseConfigText(fs.readFileSync(configPath, 'utf8'));
    } catch {
      fileValues = {};
    }
  }

  const config = { ...DEFAULT_CONFIG };
  for (const [name, spec] of Object.entries(KEYS)) {
    const fromFile = fileValues[spec.file] !== undefined ? spec.parse(fileValues[spec.file]) : undefined;
    const fromEnv = env[spec.env] !== undefined ? spec.parse(env[spec.env]) : undefined;
    if (fromEnv !== undefined) config[name] = fromEnv;
    else if (fromFile !== undefined) config[name] = fromFile;
  }
  if (env.RATCHET_SKIP_GH_ISSUES === '1') {
    config.untrackedIssues = false;
  }
  return config;
}
