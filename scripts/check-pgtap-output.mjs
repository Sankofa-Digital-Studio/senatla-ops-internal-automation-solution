import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function verifyPgTapOutput(output) {
  const lines = output.split(/\r?\n/).map(line => line.trim());
  const plans = lines.flatMap(line => {
    const match = /^1\.\.([1-9]\d*)$/.exec(line);
    return match ? [Number(match[1])] : [];
  });
  const assertions = lines.flatMap(line => {
    const match = /^ok\s+(\d+)\b/.exec(line);
    return match ? [Number(match[1])] : [];
  });
  if (lines.some(line => /^not ok\b|^Bail out!|looks like you (planned|failed)|no tests run|^(?:not )?ok\s+\d+.*#\s*(?:SKIP|TODO)\b/i.test(line))) return false;
  return plans.length === 1 && Number.isSafeInteger(plans[0]) && assertions.length === plans[0] &&
    assertions.every((number,index) => number === index + 1);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!verifyPgTapOutput(readFileSync(0,'utf8'))) {
    console.error('pgTAP output was missing, incomplete, skipped, out of sequence or failed.');
    process.exitCode = 1;
  } else console.log('pgTAP plan and successful assertions match.');
}
