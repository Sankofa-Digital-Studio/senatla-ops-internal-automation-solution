import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const secretChecks = [
  ['server credential identifier', /SUPABASE_SERVICE_ROLE_KEY/i],
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]+/],
  ['private key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
];

function secretKind(content) {
  for (const [kind, pattern] of secretChecks) if (pattern.test(content)) return kind;
  // A Supabase public anon JWT is permissible. Inspect the decoded role, not
  // a hard-coded JWT value, and never echo credential bytes.
  for (const match of content.matchAll(/eyJ[A-Za-z0-9_-]*\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+/g)) {
    try {
      if (JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8')).role === 'service_role') {
        return 'Supabase privileged JWT';
      }
    } catch { /* Non-JWT text or invalid base64/JSON. */ }
  }
  return null;
}

export async function scanClientBundle(root) {
  const absoluteRoot = resolve(root);
  // Reject absent, non-directory and symlink roots.
  if (!(await lstat(absoluteRoot)).isDirectory()) throw new Error('Client artifact is not a directory.');
  const files = [];
  async function visit(current) {
    for (const item of (await readdir(current, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
      const path = join(current, item.name);
      if (item.isDirectory()) await visit(path);
      else if (item.isFile()) files.push(path);
      else throw new Error('Client artifact contains a non-regular entry.');
    }
  }
  await visit(absoluteRoot);
  if (!files.length) throw new Error('Client artifact is empty.');
  const manifest = [];
  let indexPresent = false;
  let executablePresent = false;
  let violations = 0;
  const kinds = new Set();
  for (const path of files) {
    const name = relative(absoluteRoot, path).split('\\').join('/');
    const content = await readFile(path);
    indexPresent ||= /(^|\/)index\.html$/.test(name) && content.length > 0;
    executablePresent ||= /\.(?:m?js)$/.test(name) && content.length > 0;
    const kind = secretKind(name) ?? secretKind(content.toString('utf8'));
    if (kind) { violations++; kinds.add(kind); }
    manifest.push({ path: name, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') });
  }
  if (!indexPresent || !executablePresent) throw new Error('Client artifact lacks a non-empty index.html or executable JavaScript.');
  if (violations) throw new Error(`Client credential scan failed: ${violations} affected file(s); ${[...kinds].sort().join(', ')}. No credential values logged.`);
  manifest.sort((a,b) => a.path.localeCompare(b.path, 'en'));
  return { fileCount: manifest.length, byteCount: manifest.reduce((total,file) => total + file.bytes,0), manifestSha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), manifest };
}

export function verifyBundleManifest(actual, expected, commit) {
  if (!expected || expected.schemaVersion !== 1 || !commit || expected.commit !== commit ||
      expected.manifestSha256 !== actual.manifestSha256 ||
      expected.fileCount !== actual.fileCount || expected.byteCount !== actual.byteCount) {
    throw new Error('Downloaded client artifact does not match the producer manifest and commit.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [root, evidence, expectedManifest] = process.argv.slice(2);
    if (!root || !evidence) throw new Error('Expected artifact directory and evidence output arguments.');
    const result = await scanClientBundle(root);
    if (expectedManifest) verifyBundleManifest(result, JSON.parse(await readFile(expectedManifest, 'utf8')), process.env.GITHUB_SHA);
    await mkdir(dirname(evidence), { recursive: true });
    await writeFile(evidence, JSON.stringify({ schemaVersion: 1, commit: process.env.GITHUB_SHA ?? null, ...result }, null, 2) + '\n', { flag: 'wx' });
    console.log(`Client bundle scanned: ${result.fileCount} files; manifest sha256=${result.manifestSha256}`);
  } catch (error) {
    // Do not echo arbitrary filesystem errors, which might include a hostile filename.
    console.error('Client bundle gate failed:', error.code ? error.code : error.message);
    process.exitCode = 1;
  }
}
