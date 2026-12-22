import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { scanClientBundle, verifyBundleManifest } from './check-client-bundle.mjs';
import { verifyPgTapOutput } from './check-pgtap-output.mjs';
import { assertIsolatedSupabaseUrl } from './isolated-supabase-url.mjs';
import { projectExpectations, verifyResponsiveReport } from './check-responsive-report.mjs';
import { evaluateQualityGate } from './check-quality-gate.mjs';
import { runStep } from './verify.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'senatla-governance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const encodedJwt = (role) => {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({alg:'HS256',typ:'JWT'})}.${part({role})}.synthetic-signature`;
};
async function cleanBundle(root) {
  await writeFile(join(root,'index.html'), '<html></html>');
  await writeFile(join(root,'main.js'), `const publicToken = "${encodedJwt('anon')}";`);
}

test('scan rejects missing, empty, and incomplete artifacts', async t => {
  const root = await fixture(t);
  await assert.rejects(scanClientBundle(join(root,'missing')), /ENOENT/);
  await assert.rejects(scanClientBundle(root), /empty/);
  await writeFile(join(root,'index.html'), '<html></html>');
  await assert.rejects(scanClientBundle(root), /executable JavaScript/);
});
test('scan accepts public anon JWT and produces deterministic content hashes', async t => {
  const root = await fixture(t);
  await cleanBundle(root);
  const a = await scanClientBundle(root);
  const b = await scanClientBundle(root);
  assert.equal(a.fileCount, 2);
  assert.equal(a.manifestSha256, b.manifestSha256);
  await writeFile(join(root,'main.js'), 'const changed = true;');
  assert.notEqual(a.manifestSha256,(await scanClientBundle(root)).manifestSha256);
});
for (const [name, content, match] of [
  ['role marker','SUPABASE_'+'SERVICE_ROLE_KEY', /server credential identifier/],
  ['secret key','sb_'+'secret_synthetic_test_value', /Supabase secret key/],
  ['privileged JWT',encodedJwt('service_role'), /privileged JWT/],
  ['private key','-----BEGIN '+'PRIVATE KEY-----', /private key/],
]) {
  test(`scan rejects ${name} in nested artifact without echoing the value`, async t => {
    const root = await fixture(t);
    await cleanBundle(root);
    await mkdir(join(root,'assets'));
    await writeFile(join(root,'assets','extra.js.map'), content);
    await assert.rejects(scanClientBundle(root), e => match.test(e.message) && !e.message.includes(content));
  });
}
test('independent scan requires the producer manifest and exact commit', async t => {
  const root = await fixture(t);
  await cleanBundle(root);
  const actual = await scanClientBundle(root);
  const expected = {schemaVersion:1,commit:'synthetic-commit',...actual};
  assert.doesNotThrow(()=>verifyBundleManifest(actual,expected,'synthetic-commit'));
  assert.throws(()=>verifyBundleManifest(actual,expected,'another-commit'),/does not match/);
  assert.throws(()=>verifyBundleManifest(actual,null,'synthetic-commit'),/does not match/);
  await writeFile(join(root,'main.js'),'changed');
  const changed = await scanClientBundle(root);
  assert.throws(()=>verifyBundleManifest(changed,expected,'synthetic-commit'),/does not match/);
});
test('pgTAP requires one positive plan and all ordered passing assertions', () => {
  assert.equal(verifyPgTapOutput(' plan\n 1..2\n ok 1 - invited\n ok 2 - denied\n'),true);
  for (const tap of ['', '1..0', '1..2\nok 1', '1..1\nnot ok 1', '1..2\nok 2\nok 1', '1..1\nok 1 # SKIP unavailable', '1..1\nok 1\n# Looks like you planned 2 tests', '1..1\nok 1\n1..1']) assert.equal(verifyPgTapOutput(tap), false);
});
test('responsive fixture URL fails closed for hosted, redirect-like or noncanonical destinations', () => {
  for(const url of ['https://example.supabase.co','http://127.0.0.1:54322','http://127.0.0.1:54321@external.test','http://127.0.0.1:54321/path','http://localhost:54321','',undefined]) assert.throws(()=>assertIsolatedSupabaseUrl(url),/isolated local/);
  assert.doesNotThrow(()=>assertIsolatedSupabaseUrl('http://127.0.0.1:54321'));
});
test('browser coverage gate rejects missing browsers, unexpected skips and flakes', () => {
  const tests = Object.entries(projectExpectations).flatMap(([projectName,[count,skips]])=>[
    ...Array.from({length:count},()=>({projectName,status:'expected',expectedStatus:'passed',results:[{status:'passed'}]})),
    ...Array.from({length:skips},()=>({projectName,status:'skipped',expectedStatus:'skipped',results:[]})),
  ]);
  const report = (items)=>({suites:[{specs:[{tests:items}]}],errors:[]});
  assert.deepEqual(verifyResponsiveReport(report(tests)).failures,[]);
  assert.notEqual(verifyResponsiveReport(report(tests.filter(t=>t.projectName!=='mobile-webkit'))).failures.length,0);
  assert.notEqual(verifyResponsiveReport(report(tests.map((t,i)=>i===0?{...t,status:'skipped'}:t))).failures.length,0);
  assert.notEqual(verifyResponsiveReport(report(tests.map((t,i)=>i===0?{...t,status:'flaky',results:[{status:'failed'},{status:'passed'}]}:t))).failures.length,0);
});
test('scan rejects nonregular entries', { skip: process.platform === 'win32' }, async t => {
  const root = await fixture(t);
  await cleanBundle(root);
  await symlink(join(root,'main.js'), join(root,'alias.js'));
  await assert.rejects(scanClientBundle(root), /non-regular/);
});
const green = {
  ENABLE_APPLICATION: 'true', ENABLE_SUPABASE: 'true', ENABLE_RESPONSIVE: 'true',
  ENABLE_SECURITY_AUDIT: 'true', APPLICATION_RESULT: 'success', SUPABASE_RESULT: 'success',
  RESPONSIVE_RESULT: 'success', SECURITY_AUDIT_RESULT: 'success', CLIENT_BUNDLE_RESULT: 'success',
};
test('aggregate accepts only explicitly successful applicable checks', () => {
  assert.deepEqual(evaluateQualityGate(green), []);
  for(const name of ['APPLICATION_RESULT','SUPABASE_RESULT','RESPONSIVE_RESULT','SECURITY_AUDIT_RESULT','CLIENT_BUNDLE_RESULT']){
    for(const outcome of ['failure','cancelled','skipped','neutral','',undefined]) assert.notEqual(evaluateQualityGate({...green,[name]:outcome}).length,0);
  }
  assert.notEqual(evaluateQualityGate({...green, ENABLE_APPLICATION:'false', APPLICATION_RESULT:'skipped'}).length,0);
  assert.notEqual(evaluateQualityGate({...green, ENABLE_RESPONSIVE:undefined}).length,0);
  assert.deepEqual(evaluateQualityGate({...green,ENABLE_RESPONSIVE:'false',RESPONSIVE_RESULT:'skipped'}),[]);
  assert.notEqual(evaluateQualityGate({...green, ENABLE_APPLICATION:'false',ENABLE_SUPABASE:'false',ENABLE_RESPONSIVE:'false',ENABLE_SECURITY_AUDIT:'false', APPLICATION_RESULT:'skipped',SUPABASE_RESULT:'skipped',RESPONSIVE_RESULT:'skipped',SECURITY_AUDIT_RESULT:'skipped',CLIENT_BUNDLE_RESULT:'skipped'}).length,0);
});
const runnerCases = [
  ['clean exit and positive summary', 'console.log("TOTAL: 3 SUCCESS");', 2000, true],
  ['nonzero exit with success text', 'console.log("TOTAL: 3 SUCCESS"); process.exit(1);', 2000, false],
  ['zero exit without summary', 'console.log("Not a test run");', 2000,false],
  ['zero tests', 'console.log("TOTAL: 0 SUCCESS");', 2000,false],
  ['mixed failed and success summaries', 'console.log("TOTAL: 1 FAILED"); console.log("TOTAL: 3 SUCCESS");', 2000,false],
  ['failure before rolling output truncation', 'console.log("TOTAL: 1 FAILED"); console.log("x".repeat(300000)); console.log("TOTAL: 3 SUCCESS");', 2000,false],
  ['timeout after success text','console.log("TOTAL: 3 SUCCESS"); setInterval(()=>{},1000);',600,false],
];
for (const [label, contents, timeoutMs, expected] of runnerCases) {
  test(`runner: ${label}`, { timeout: 20000 }, async t => {
    const root = await fixture(t);
    const script = join(root, 'runner.mjs');
    await writeFile(script, contents);
    const passed = await runStep({
      name: 'fixture', script: `"${process.execPath}" "${script}"`, timeoutMs,
      successPattern: /TOTAL:\s+[1-9]\d*\s+SUCCESS\b/, failurePattern: /TOTAL:\s+\d+\s+FAILED\b/i,
    }, { echo: false });
    assert.equal(passed, expected);
  });
}
