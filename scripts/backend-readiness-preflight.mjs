export const REQUIRED_BACKEND_GATES = Object.freeze([
  'project_status',
  'schema_inventory',
  'migration_history',
  'application_schema_crosswalk',
  'rls_and_grants',
  'auth_provider_configuration',
  'storage_inventory',
  'jwt_role_isolation_tests',
  'moderation_and_publication_tests',
  'private_claim_evidence_isolation_tests',
]);

const MAX_EVIDENCE_AGE_DAYS = 30;

/**
 * Evaluate read-only evidence for a future isolated-staging review.
 *
 * This function never connects to Supabase and never enables submissions.
 * A successful site build is deliberately ignored.
 */
export function evaluateBackendReadiness(evidence, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const maxAgeDays = Number.isFinite(options.maxAgeDays)
    ? Math.max(0, options.maxAgeDays)
    : MAX_EVIDENCE_AGE_DAYS;
  const blockers = [];
  const gates = evidence?.gates ?? {};

  if (!evidence || evidence.projectStatus !== 'active') {
    blockers.push('project_status: current project state is not confirmed active');
  }

  for (const gateId of REQUIRED_BACKEND_GATES) {
    const gate = gates[gateId];
    if (gate?.result !== 'verified') {
      blockers.push(`${gateId}: verified evidence is missing`);
      continue;
    }

    const observedAt = typeof gate.observedAt === 'string' ? Date.parse(gate.observedAt) : NaN;
    if (!Number.isFinite(observedAt)) {
      blockers.push(`${gateId}: observedAt must be a valid timestamp`);
      continue;
    }
    if (observedAt > now.getTime()) {
      blockers.push(`${gateId}: evidence timestamp is in the future`);
      continue;
    }
    if (now.getTime() - observedAt > maxAgeDays * 24 * 60 * 60 * 1000) {
      blockers.push(`${gateId}: evidence is older than ${maxAgeDays} days`);
      continue;
    }
    if (typeof gate.evidenceRef !== 'string' || gate.evidenceRef.trim() === '') {
      blockers.push(`${gateId}: reviewer evidence reference is missing`);
      continue;
    }
    if (typeof gate.reviewer !== 'string' || gate.reviewer.trim() === '') {
      blockers.push(`${gateId}: reviewer attribution is missing`);
    }
  }

  return {
    status: blockers.length === 0 ? 'preflight_complete' : 'blocked',
    canEnableSubmissions: false,
    blockers,
  };
}
