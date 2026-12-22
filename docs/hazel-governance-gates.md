# Hazel governance gate remediation

## Scope, provenance and policy
This candidate addresses the 22 December 2026 governance audit of Dependabot PR #223 (Playwright 1.66.1). It starts at current DEV `e2b13611d45c832b295d575cb7c43a7ea4ccca3c`; the old PR and all long-lived branches are retained. The dependency hunks preserve the existing DOMPurify/unzipper overrides, glob compatibility and corrected scoped site-manager pgTAP assertions. No migrations or runtime application behavior are changed.

## Evidence expected
- **Application:** the original deterministic application gate plus mocked password, provisioning, PWA, release-health, recovery and batch export contracts. The Karma runner must exit zero without signal, produce a positive test summary, and not time out. A test count alone is not enough.
- **Database:** clean local reset and all pgTAP contracts, including cross-tenant / archived-site denial. Reject zero/incomplete/misordered TAP assertions and skipped tests, checking each plan. Test results must identify the reviewed integration.
- **Dependency security:** existing high-severity npm audit, independent from artifact scanning.
- **Client bundle:** scan before uploading client bytes; include hidden files, then download the exact successful application job artifact and compare its commit and manifest hash in an independent job from the same workflow run. Fail if missing, empty, incomplete, symlinked or containing a server credential marker, secret key or privileged JWT. Record commit and manifest hash, file counts and per-file hashes. This is a targeted distribution check, not a comprehensive scanner or proof of deployed secrets.
- **Responsive:** preserve the original 360px and desktop viewport paths; cover 390px in Chromium, Firefox and WebKit. Browser emulation is not physical-device acceptance. Desktop-only startup and focused mobile/desktop conditions remain explicit; the suite uses the isolated CI Supabase stack. Config and setup reject noncanonical hosted API destinations before mutating synthetic Auth users. CI report checks minimum executed coverage and bounded intentional skips per project, rejects flaky results, and forbids focused-only tests.
- **Aggregate:** `quality-required` always checks its required upstream jobs, rejects missing, skipped, neutral, cancelled or failed applicable checks, and rejects all-disabled configuration. A successful aggregate is NOT yet a GitHub required status check.

## Administrative gate (owner action after candidate CI)
Do not change branch rules merely by merging this document. Review effective organization/repository rules, codeowner eligibility and bypass actors. On dev, preview and main, require a reviewed PR, independent CODEOWNER/equivalent approval, stale-review dismissal, latest-push approval, strict/up-to-date branch evidence and these exact discovered CI contexts (confirm names on successful run before configuring):
- `quality-gate / quality-required` (Senatla Ops quality gates);
- `native-required` (Senatla Ops native platform gates);
- applicable completed security/static analysis (configure CodeQL for JavaScript/TypeScript only after checking the existing default setup policy; neutral missing configurations are not a pass).

Require independent eligible CODEOWNER approval for workflow files AND their gate scripts; a candidate-controlled check name alone cannot establish trusted enforcement. Prefer a separately maintained organization-required workflow where supported. Protect preview and main from deletion and non-fast-forward updates; restrict direct pushes and avoid bypasses. Check names and applicability for every protected-branch PR, as path-filtered checks can remain absent. The aggregate includes dependency audit on every PR; the separate scheduled/path-filtered audit is supplementary.

Demonstrate actual enforcement in a disposable repository or isolated branch/ruleset with synthetic fixtures: failed/skipped mandatory job, stale integration, missing approval, unauthorized direct push and a clean candidate. Do not attempt forbidden writes or promote production. Capture branch rule IDs, approval, check provenance, observed denial and exact clean commit. Inherited or plan-limited settings require an owner decision, not a claimed success.

## Promotion evidence (separate from DEV acceptance)
Preserve old PRs and reconcile divergent preview/dev/main using reviewed promotion PRs and the repository's ancestry policy. Use `docs/release-checklist.md`, appropriately authorized hosted smoke, exact reviewed alias/SHA/project binding, physical Android/iOS and accessibility, isolated synthetic data, verified backup and rollback evidence, and Operations/Finance signoff. The documented shared UAT/production database requires explicit safeguards; do not use real production data as QA fixtures. No deployment or branch promotion is authorized by this remediation.
