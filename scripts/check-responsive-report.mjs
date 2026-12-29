import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Explicit floor established from the previous 28 executed / 26 intentional
// skips, and three additional mobile projects that run the same eight journeys.
// Raise floors or change skip allowances only when reviewing the test scope.
export const projectExpectations = {
  mobile: [8,1],
  'mobile-390': [8,1],
  'mobile-firefox': [8,1],
  'mobile-webkit': [8,1],
  tablet: [3,6],
  'mini-pc': [3,6],
  laptop: [3,6],
  desktop: [8,1],
  tv: [3,6],
};
export function verifyResponsiveReport(report) {
  const evidence = Object.fromEntries(Object.keys(projectExpectations).map(name => [name,{passed:0,skipped:0}]));
  const failures = [];
  function visit(suite) {
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) {
      const stats = evidence[test.projectName];
      if (!stats) { failures.push('Unexpected project in responsive report.'); continue; }
      if (test.status === 'skipped') stats.skipped++;
      else if (test.status === 'expected' && test.expectedStatus === 'passed' && test.results?.length === 1 && test.results[0].status === 'passed') stats.passed++;
      else failures.push(`${test.projectName}: failed, flaky, retried, interrupted, or non-passing test.`);
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  if (!Array.isArray(report?.suites) || !report.suites.length) failures.push('Missing responsive test suites.');
  else report.suites.forEach(visit);
  if (report?.errors?.length) failures.push('Responsive runner reported errors.');
  for (const [name,[minimum,maximumSkipped]] of Object.entries(projectExpectations)) {
    if(evidence[name].passed < minimum || evidence[name].skipped > maximumSkipped) failures.push(`${name}: executed coverage below required floor or unexpected skips.`);
  }
  return { evidence, failures };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result=verifyResponsiveReport(JSON.parse(readFileSync(process.argv[2],'utf8')));
    console.log(JSON.stringify(result.evidence));
    if(result.failures.length) {
      console.error(result.failures.join('\n')); process.exitCode=1;
    }
  } catch { console.error('Responsive report missing or invalid.'); process.exitCode=1; }
}
