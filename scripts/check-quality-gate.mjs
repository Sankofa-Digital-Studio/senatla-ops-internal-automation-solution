import { pathToFileURL } from 'node:url';

// Explicit applicability is required, rather than treating a missing job as
// acceptable. A mandatory job must conclude success; cancelled, skipped,
// failure, neutral, absent or unexpected states are rejected.
export function evaluateQualityGate(env) {
  const checks = [
    ['application', 'ENABLE_APPLICATION', 'APPLICATION_RESULT'],
    ['supabase', 'ENABLE_SUPABASE', 'SUPABASE_RESULT'],
    ['responsive-layout', 'ENABLE_RESPONSIVE', 'RESPONSIVE_RESULT'],
    ['security-audit', 'ENABLE_SECURITY_AUDIT', 'SECURITY_AUDIT_RESULT'],
    ['client-bundle-scan', 'ENABLE_SECURITY_AUDIT', 'CLIENT_BUNDLE_RESULT'],
  ];
  const failures = [];
  for (const [name, enabled, result] of checks) {
    const applicable = env[enabled];
    const outcome = env[result];
    if (applicable !== 'true' && applicable !== 'false') failures.push(`${name}: invalid applicability`);
    else if (applicable === 'true' && outcome !== 'success') failures.push(`${name}: required result is not success`);
    else if (applicable === 'false' && outcome !== 'skipped') failures.push(`${name}: disabled job did not report skipped`);
  }
  if (env.ENABLE_SECURITY_AUDIT === 'true' && env.ENABLE_APPLICATION !== 'true') failures.push('client-bundle-scan: application producer is required');
  if (!checks.some(([,enabled]) => env[enabled] === 'true')) failures.push('no applicable quality gates');
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const failures = evaluateQualityGate(process.env);
  if (failures.length) {
    for (const failure of failures) console.error(failure);
    process.exitCode = 1;
  } else console.log('All applicable quality gates passed.');
}
