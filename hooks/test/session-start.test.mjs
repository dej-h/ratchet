import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { loadConfig, parseConfigText } from '../lib/config.mjs';
import { packageMatchesBranch, parseRef } from '../lib/status.mjs';
import {
  activateSweLoop,
  ledger,
  makeRepo,
  runSessionStart,
  wp,
} from './helpers.mjs';

const HUMAN_DEPS = [
  '| ID | What | Unblock-with | Status |',
  '|---|---|---|---|',
  '| HD-01 | Vault access | Ship behind a disabled flag | Open |',
  '',
].join('\n');

const BASE_LEDGER = ledger([
  wp({ id: 'WP-CORE.1', status: 'done' }),
  wp({ id: 'WP-CORE.2', status: 'in_review', ref: '#12' }),
  wp({ id: 'WP-CORE.3', depends_on: '[WP-CORE.1]', blocked_by: '[HD-01]' }),
  wp({ id: 'WP-CORE.4', depends_on: '[WP-CORE.1]' }),
  wp({ id: 'WP-CORE.5', depends_on: '[WP-CORE.1]' }),
  wp({ id: 'WP-CORE.6', depends_on: '[WP-CORE.1]' }),
  wp({ id: 'WP-CORE.7', status: 'blocked', blocked_by: '[HD-01]' }),
]);

let fixture;
afterEach(() => fixture?.cleanup());

function repoWith(extra = {}) {
  fixture = makeRepo({
    '.ratchet/work-packages.yaml': BASE_LEDGER,
    '.ratchet/human-dependencies.md': HUMAN_DEPS,
    ...extra,
  });
  return fixture;
}

test('without config the briefing is a summary with the next three ready packages and their open blockers', () => {
  const out = runSessionStart(repoWith());
  assert.match(out, /Ratchet ledger: 1 active, 4 ready, 1 blocked\. Run \/ratchet:work-packages/);
  assert.match(out, /WP-CORE\.3: WP-CORE\.3 title \| Open blockers: HD-01 \(Unblock-with: Ship behind a disabled flag\)/);
  assert.match(out, /WP-CORE\.5/);
  assert.doesNotMatch(out, /WP-CORE\.6/, 'only the first three ready packages are named');
  assert.doesNotMatch(out, /Standing rules/);
});

test('briefing: full lists every section and omits the standing rules', () => {
  const out = runSessionStart(repoWith({ '.ratchet/config.yaml': 'briefing: full\n' }));
  for (const heading of ['Active / In Review:', 'Ready Next', 'Blocked:']) {
    assert.ok(out.includes(heading), heading);
  }
  assert.match(out, /WP-CORE\.6/);
  assert.doesNotMatch(out, /Standing rules/);
});

test('briefing: off injects no ledger but keeps the swe-loop cursor', () => {
  const repo = repoWith({ '.ratchet/config.yaml': 'briefing: off\n' });
  assert.equal(runSessionStart(repo), '');
  activateSweLoop(repo);
  const out = runSessionStart(repo);
  assert.match(out, /<ratchet-swe-loop>/);
  assert.doesNotMatch(out, /<ratchet-work-packages>/);
});

test('environment overrides the config file, which overrides the defaults', () => {
  const repo = repoWith({ '.ratchet/config.yaml': 'briefing: off # quiet repo\npr_gate: false\n' });
  assert.equal(runSessionStart(repo), '');
  assert.match(runSessionStart(repo, { RATCHET_WP_BRIEFING: 'full' }), /Ready Next/);
  assert.equal(runSessionStart(repo, { RATCHET_WP_BRIEFING: 'loud' }), '', 'invalid env falls back to the file');

  assert.deepEqual(loadConfig(null, {}), {
    briefing: 'summary',
    untrackedIssues: false,
    prGate: true,
    staleDays: 14,
  });
  assert.equal(loadConfig(null, { RATCHET_WP_PR_GATE: 'false' }).prGate, false);
  assert.deepEqual(parseConfigText('briefing: "full"  # comment\nunknown: 1\n'), {
    briefing: 'full',
    unknown: '1',
  });
});

test('summary escalates to full on a branch that belongs to an unfinished package', () => {
  const repo = repoWith();
  repo.git('checkout', '-q', '-b', 'feat/wp-core.4-schema');
  assert.match(runSessionStart(repo), /Ready Next/);

  repo.git('checkout', '-q', '-b', 'feat/wp-core.40');
  assert.doesNotMatch(runSessionStart(repo), /Ready Next/, 'WP-CORE.40 is not WP-CORE.4');

  repo.git('checkout', '-q', '-b', 'review-fixes');
  const viaPrHead = runSessionStart(repo, {
    RATCHET_MOCK_GH_PRS_JSON: JSON.stringify({ '#12': { state: 'open', head: { ref: 'review-fixes' } } }),
  });
  assert.match(viaPrHead, /Ready Next/, 'an open PR whose head is this branch maps it to WP-CORE.2');
});

test('summary escalates to full while a swe-loop is active for the repository', () => {
  const repo = repoWith();
  activateSweLoop(repo);
  const out = runSessionStart(repo);
  assert.match(out, /<ratchet-swe-loop>/);
  assert.match(out, /Ready Next/);
});

test('untracked GitHub issues are opt-in: a count in summary, titles in full', () => {
  const issues = JSON.stringify([
    { number: 12, title: 'tracked by WP-CORE.2' },
    { number: 40, title: 'Flaky login' },
    { number: 41, title: 'Slow export' },
  ]);
  const repo = repoWith();
  assert.doesNotMatch(runSessionStart(repo, { RATCHET_MOCK_GH_ISSUES_JSON: issues }), /untracked/i);

  const summary = runSessionStart(repo, {
    RATCHET_MOCK_GH_ISSUES_JSON: issues,
    RATCHET_WP_UNTRACKED_ISSUES: 'true',
  });
  assert.match(summary, /2 untracked GitHub issues/);
  assert.doesNotMatch(summary, /Flaky login/);

  const full = runSessionStart(repo, {
    RATCHET_MOCK_GH_ISSUES_JSON: issues,
    RATCHET_WP_UNTRACKED_ISSUES: 'true',
    RATCHET_WP_BRIEFING: 'full',
  });
  assert.match(full, /#40: Flaky login/);
  assert.doesNotMatch(full, /#12:/);

  const legacySkip = runSessionStart(repo, {
    RATCHET_MOCK_GH_ISSUES_JSON: issues,
    RATCHET_WP_UNTRACKED_ISSUES: 'true',
    RATCHET_SKIP_GH_ISSUES: '1',
  });
  assert.doesNotMatch(legacySkip, /untracked/i);
});

test('PR evidence overrides a lagging ledger: merged is done, closed is stale, missing falls back', () => {
  fixture = makeRepo({
    '.ratchet/work-packages.yaml': ledger([
      wp({ id: 'WP-A.1', status: 'in_review', ref: '#1' }),
      wp({ id: 'WP-A.2', depends_on: '[WP-A.1]' }),
      wp({ id: 'WP-B.1', status: 'in_progress', ref: 'other-repo#2' }),
      wp({ id: 'WP-C.1', status: 'in_review', ref: 'https://github.com/acme/web/pull/3' }),
      wp({ id: 'WP-D.1', status: 'claimed', ref: '#4' }),
      wp({ id: 'WP-E.1', status: 'todo', ref: '#1' }),
    ]),
  });
  const prs = JSON.stringify({
    '#1': { state: 'closed', merged_at: '2026-10-01T00:00:00Z' },
    'other-repo#2': { state: 'closed', merged_at: null },
    'acme/web#3': { state: 'open' },
    '#4': 'error',
  });
  const out = runSessionStart(fixture, { RATCHET_MOCK_GH_PRS_JSON: prs, RATCHET_WP_BRIEFING: 'full' });

  assert.match(out, /Merged but not marked done[^\n]*\n {2}- WP-A\.1 \[core\] \(in_review, #1 merged\)/);
  assert.match(out, /Ready Next[^\n]*\n {2}- WP-A\.2/, 'a derived done unlocks dependents');
  assert.match(out, /Stale\?[^\n]*\n {2}- WP-B\.1 [^\n]*other-repo#2 closed without merging/);
  const active = out.split('Active / In Review:')[1].split(/\n(?! {2}-)/)[0];
  assert.match(active, /WP-C\.1/, 'an open PR keeps the ledger status');
  assert.match(active, /WP-D\.1/, 'an unresolvable PR falls back to the ledger status');
  assert.doesNotMatch(active, /WP-A\.1|WP-B\.1/, 'stale and merged packages are never shown as active');
  assert.match(out, /- WP-E\.1/, "a todo package's ref is context, not delivery");
  assert.doesNotMatch(out, /WP-E\.1[^\n]*merged/);

  const summary = runSessionStart(fixture, { RATCHET_MOCK_GH_PRS_JSON: prs });
  assert.match(summary, /2 active, 2 ready, 0 blocked, 1 stale\?, 1 merged but not marked done/);
});

test('an active package whose branch has no commits for stale_days is stale?', () => {
  fixture = makeRepo({
    '.ratchet/work-packages.yaml': ledger([
      wp({ id: 'WP-OLD.1', status: 'in_progress', ref: 'branch:feat/old' }),
      wp({ id: 'WP-NEW.1', status: 'in_progress', ref: 'feat/new' }),
      wp({ id: 'WP-NOBRANCH.1', status: 'in_progress', ref: 'docs/design.md' }),
    ]),
  });
  fixture.git('checkout', '-q', '-b', 'feat/old');
  fixture.commit('old work', 20);
  fixture.git('checkout', '-q', 'main');
  fixture.git('checkout', '-q', '-b', 'feat/new');
  fixture.commit('recent work', 2);
  fixture.git('checkout', '-q', 'main');

  const out = runSessionStart(fixture, { RATCHET_WP_BRIEFING: 'full' });
  assert.match(out, /Stale\?[^\n]*\n {2}- WP-OLD\.1 [^\n]*no commits on feat\/old for 20 days/);
  assert.doesNotMatch(out, /WP-NEW\.1[^\n]*stale|no commits on feat\/new/);
  assert.match(out, /Active[^\n]*\n(?: {2}-[^\n]*\n)* {2}- WP-NOBRANCH\.1/, 'a ref that is not a branch is not evidence');

  const lenient = runSessionStart(fixture, { RATCHET_WP_BRIEFING: 'full', RATCHET_WP_STALE_DAYS: '30' });
  assert.doesNotMatch(lenient, /Stale\?/);
});

test('ref parsing and branch matching cover the ledger ref forms', () => {
  assert.deepEqual(parseRef('#12'), { kind: 'pr', repo: null, number: 12, key: '#12' });
  assert.equal(parseRef('template-ai-starter#27').key, 'template-ai-starter#27');
  assert.equal(parseRef('acme/web#3').repo, 'acme/web');
  assert.equal(parseRef('https://github.com/acme/web/pull/3/files').key, 'acme/web#3');
  assert.deepEqual(parseRef('branch:feat/x'), { kind: 'branch', name: 'feat/x' });
  assert.deepEqual(parseRef('fix/digest'), { kind: 'branch', name: 'fix/digest' });
  for (const inert of ['operator:runbook', 'frontend/README.md#styling', 'two words', '', null]) {
    assert.equal(parseRef(inert), null, String(inert));
  }
  const pkg = { id: 'WP-KV.1', ref: 'branch:feat/vault' };
  assert.ok(packageMatchesBranch(pkg, 'feat/vault', null));
  assert.ok(packageMatchesBranch(pkg, 'WP-KV.1', null));
  assert.ok(!packageMatchesBranch(pkg, 'feat/wp-kv.10', null));
  assert.ok(!packageMatchesBranch(pkg, null, null));
});
