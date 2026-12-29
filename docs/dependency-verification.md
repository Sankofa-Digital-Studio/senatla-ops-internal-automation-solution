# Dependency verification

Start in a clean checkout at the reviewed commit. Use the Node version in the workflows. Record the Git SHA and Node and npm versions with the evidence.

```sh
set -eu
git rev-parse HEAD
node --version
npm --version
test -z "$(git status --porcelain)"
npm ci
npm ls --all domutils postcss-selector-parser
npm audit --audit-level=high
npm audit --audit-level=moderate
node --test scripts/dependency-compat.test.mjs
npm run verify
test -z "$(git status --porcelain)"
```

Review every installed copy and its consumer constraints. The moderate check supplements both existing high-severity audit gates. A production-only audit excludes build tools. Preserve all overrides, standard workflows and existing release checks.

For lock changes, record the application, Supabase, responsive, independent audit, quality audit, Android, iOS and aggregate job URLs. Require a real built client artifact for the bundle scan. A cancelled or abandoned simulator job leaves native acceptance outstanding. A skipped dev APK publication on a PR is expected.

Recheck the exact integrated commit after any merge. Follow [the release checklist](release-checklist.md) and [contribution policy](../CONTRIBUTING.md). Record independent review, commit and tree identities, authorized smoke checks, rollback evidence and each deployment result. A dev push that changes the lock can publish a debug prerelease independently of the iOS result. Obtain approval before starting publication or deployment.
