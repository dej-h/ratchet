import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { parseWorkPackages } from '../session-start.mjs';
import { ledger, makeRepo, runSessionStart, runSync, wp } from './helpers.mjs';

let fixture;
afterEach(() => fixture?.cleanup());

const PRS = JSON.stringify({
  '#10': { state: 'closed', merged_at: '2026-11-01T00:00:00Z' },
  '#11': { state: 'closed', merged_at: null },
});

function repo() {
  fixture = makeRepo({
    '.ratchet/work-packages.yaml': ledger([
      '  # Lane LOGS',
      wp({ id: 'WP-LOGS.1', lane: 'logs', status: 'done' }),
      wp({ id: 'WP-LOGS.2', lane: 'logs', status: 'in_review', ref: '#10' }),
      wp({ id: 'WP-KV.1', lane: 'kv', status: 'in_review', ref: '#11' }),
      wp({ id: 'WP-KV.2', lane: 'kv', depends_on: '[WP-LOGS.2, WP-KV.1]' }),
    ]),
  });
  return fixture;
}

test('sync writes merged statuses back and archives the finished lane', () => {
  repo();
  const report = runSync(fixture, [], { RATCHET_MOCK_GH_PRS_JSON: PRS });
  assert.match(report, /WP-LOGS\.2: in_review -> done \(#10 merged\)/);
  assert.match(report, /WP-KV\.1: #11 closed without merging \(left as in_review/);
  assert.match(report, /lane logs \(2 packages\) -> \.ratchet\/archive\/work-packages-logs\.yaml/);

  const remaining = parseWorkPackages(fixture.read('.ratchet/work-packages.yaml'));
  assert.deepEqual(remaining.map((p) => p.id), ['WP-KV.1', 'WP-KV.2']);
  assert.equal(remaining[0].status, 'in_review', 'stale packages are reported, not rewritten');
  assert.deepEqual(remaining[1].depends_on, ['WP-KV.1'], 'archived dependencies are dropped');

  const archived = parseWorkPackages(fixture.read('.ratchet/archive/work-packages-logs.yaml'));
  assert.deepEqual(archived.map((p) => [p.id, p.status]), [['WP-LOGS.1', 'done'], ['WP-LOGS.2', 'done']]);

  const briefing = runSessionStart(fixture, { RATCHET_WP_BRIEFING: 'full', RATCHET_MOCK_GH_PRS_JSON: PRS });
  assert.doesNotMatch(briefing, /WP-LOGS/, 'the hook never reads the archive');

  assert.match(runSync(fixture, [], { RATCHET_MOCK_GH_PRS_JSON: PRS }), /Stale\?/);
});

test('sync --dry-run reports without writing', () => {
  repo();
  const before = fixture.read('.ratchet/work-packages.yaml');
  const report = runSync(fixture, ['--dry-run'], { RATCHET_MOCK_GH_PRS_JSON: PRS });
  assert.match(report, /\[dry run\] Status updates/);
  assert.equal(fixture.read('.ratchet/work-packages.yaml'), before);
  assert.equal(fixture.exists('.ratchet/archive'), false);
});

test('sync leaves the ledger untouched when gh cannot resolve refs', () => {
  repo();
  const before = fixture.read('.ratchet/work-packages.yaml');
  const report = runSync(fixture, [], { RATCHET_MOCK_GH_PRS_JSON: '{}' });
  assert.match(report, /Ledger already matches/);
  assert.equal(fixture.read('.ratchet/work-packages.yaml'), before);
});
