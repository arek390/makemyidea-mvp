// Historical experiment preparation is retired. Existing manifests, approvals and LIVE data
// remain unchanged; this file must not generate a replacement scope or authorization.
console.error('EXPERIMENT_RETIRED_AFTER_READINESS_ROLLBACK');
process.exitCode = 1;
