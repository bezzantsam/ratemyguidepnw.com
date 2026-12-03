import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBackendReadiness, REQUIRED_BACKEND_GATES } from '../scripts/backend-readiness-preflight.mjs';

const now = new Date('2026-12-03T12:00:00.000Z');

function completeEvidence() {
  return {
    projectStatus: 'active',
    buildPassed: true,
    gates: Object.fromEntries(REQUIRED_BACKEND_GATES.map((gateId) => [gateId, {
      result: 'verified',
      observedAt: '2026-12-03T11:00:00.000Z',
      evidenceRef: `synthetic:${gateId}`,
      reviewer: 'synthetic-reviewer',
    }])),
  };
}

test('a green site build and missing backend evidence remain blocked', () => {
  const result = evaluateBackendReadiness({ buildPassed: true }, { now });
  assert.equal(result.status, 'blocked');
  assert.equal(result.canEnableSubmissions, false);
  assert.ok(result.blockers.some((item) => item.startsWith('schema_inventory:')));
  assert.ok(result.blockers.some((item) => item.startsWith('rls_and_grants:')));
});

test('inactive and unknown project states fail closed', () => {
  for (const projectStatus of ['inactive', 'unknown', undefined]) {
    const result = evaluateBackendReadiness({ ...completeEvidence(), projectStatus }, { now });
    assert.equal(result.status, 'blocked');
    assert.equal(result.canEnableSubmissions, false);
    assert.ok(result.blockers.some((item) => item.startsWith('project_status:')));
  }
});

test('complete recent evidence permits preflight review but never enables submissions', () => {
  const result = evaluateBackendReadiness(completeEvidence(), { now });
  assert.deepEqual(result, { status: 'preflight_complete', canEnableSubmissions: false, blockers: [] });
});

test('stale, future-dated, or unattributed evidence fails closed', () => {
  const stale = completeEvidence();
  stale.gates.schema_inventory.observedAt = '2026-11-02T11:00:00.000Z';
  assert.ok(evaluateBackendReadiness(stale, { now }).blockers.some((item) => item.includes('older than')));

  const future = completeEvidence();
  future.gates.rls_and_grants.observedAt = '2026-12-04T00:00:00.000Z';
  assert.ok(evaluateBackendReadiness(future, { now }).blockers.some((item) => item.includes('future')));

  const unattributed = completeEvidence();
  delete unattributed.gates.migration_history.evidenceRef;
  assert.ok(evaluateBackendReadiness(unattributed, { now }).blockers.some((item) => item.includes('evidence reference')));
});
