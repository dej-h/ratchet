import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { activateSweLoop, ledger, makeRepo, runPreToolUse, wp } from './helpers.mjs';

const LEDGER = ledger([
  wp({ id: 'WP-CORE.1', status: 'done' }),
  wp({ id: 'WP-CORE.2', ref: 'branch:feat/core-2' }),
  wp({ id: 'WP-CORE.3' }),
]);

let fixture;
afterEach(() => fixture?.cleanup());

function onBranch(branch, extra = {}) {
  fixture = makeRepo({ '.ratchet/work-packages.yaml': LEDGER, ...extra });
  fixture.git('checkout', '-q', '-b', branch);
  return fixture;
}

function setStatus(id, status) {
  const text = fixture.read('.ratchet/work-packages.yaml');
  const line = text.split('\n').find((l) => l.includes(`id: ${id},`));
  fixture.write('.ratchet/work-packages.yaml', text.replace(line, line.replace(/status: \w+/, `status: ${status}`)));
}

const denied = (decision) => decision?.hookSpecificOutput?.permissionDecision === 'deny';

test('gh pr create is denied when no package changed status, even if the file changed', () => {
  onBranch('feat/misc');
  assert.ok(denied(runPreToolUse(fixture, 'gh pr create --fill')));
  fixture.write('.ratchet/work-packages.yaml', `${LEDGER}# comment only\n`);
  fixture.commit('touch ledger');
  const decision = runPreToolUse(fixture, 'gh pr create --fill');
  assert.ok(denied(decision));
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /no work package changed status/);
});

test("a branch that belongs to a package must change that package's status", () => {
  onBranch('feat/core-2');
  setStatus('WP-CORE.3', 'done');
  fixture.commit('wrong package');
  const decision = runPreToolUse(fixture, 'gh pr create --fill');
  assert.ok(denied(decision));
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /WP-CORE\.2/);

  setStatus('WP-CORE.2', 'done');
  fixture.commit('deliver WP-CORE.2');
  assert.equal(runPreToolUse(fixture, 'gh pr create --fill'), null);
});

test('a branch that belongs to no package passes once any package changed status', () => {
  onBranch('chore/ledger');
  setStatus('WP-CORE.3', 'in_progress');
  fixture.commit('claim');
  assert.equal(runPreToolUse(fixture, 'gh pr create --fill'), null);
});

test('uncommitted ledger edits are still denied', () => {
  onBranch('feat/core-2');
  setStatus('WP-CORE.2', 'done');
  const decision = runPreToolUse(fixture, 'gh pr create');
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /uncommitted changes/);
});

test('pr_gate: false skips the gh pr create gate but keeps the workspace commit block', () => {
  onBranch('feat/core-2', { '.ratchet/config.yaml': 'pr_gate: false\n' });
  assert.equal(runPreToolUse(fixture, 'gh pr create --fill'), null);
  assert.ok(denied(runPreToolUse(fixture, 'gh pr create --fill', { RATCHET_WP_PR_GATE: 'true' })));

  activateSweLoop(fixture, 'workspace');
  const decision = runPreToolUse(fixture, 'git commit -m wip');
  assert.ok(denied(decision));
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /workspace mode/);
});
