# R00 release verification evidence

Baseline is main at 7ff7e64b5f690ddd8bf3eefed543c7e57764cdb9 on 24 November 2026. Production deployment dpl_No4s1RSV75T6UTk6YqAuw1Sieg1F was READY for this commit.

| Check | Result | Evidence |
|---|---|---|
| Local release gate | Passed | npm run verify completed at 10:09 SAST, including 349 ChromeHeadless tests. |
| Recovery handler contract | Passed | node --test scripts/recovery-pin-contract.test.mjs ran five assertions covering format, save, reuse, verification and availability. |
| Hosted recovery | Unverified | The Windows runner could not resolve the production hostname. The hosted response was unavailable from the alternate public fetch. |
| Clean database reset | Blocked | npm run supabase:start stopped in docker:ensure. The Docker CLI and Docker Desktop executable were unavailable. Reset and pgTAP never started. The exact-SHA GitHub workflow lookup returned no runs. |

## Current production verification

On 1 December 2026 SAST, the production alias reported Supabase mode, project `btdavpeyxtirtshovjdu` and commit `72844262afc25c26b18dd52a5c7f524adf677c9d`. Vercel deployment [`dpl_BGBK5YYxyeZHuSUDdmSu4fLeX7Ap`](https://vercel.com/ohhttooexcivs-projects/senatla-ops/BGBK5YYxyeZHuSUDdmSu4fLeX7Ap) was Ready. The unauthenticated recovery endpoint returned HTTP 405 JSON. The [exact-SHA main CI run](https://github.com/Sankofa-Digital-Studio/senatla-ops-internal-automation-solution/actions/runs/46403008839) passed application, responsive, security and [clean database reset plus pgTAP](https://github.com/Sankofa-Digital-Studio/senatla-ops-internal-automation-solution/actions/runs/46403008839/job/141794038339). A local application gate also passed all 359 ChromeHeadless tests.

| Remaining gate | Findings | Completion evidence |
|---|---|---|
| Authenticated hosted recovery | The HTTP method guard passed. A full recovery transaction requires a dedicated test account with a known current PIN. | Use the approved QA account on its approved deployment. Reset the password and replace the PIN, then verify that sign-in accepts the new password and rejects the old one. Record the deployment, tester, status and timestamp. Keep credentials and PINs out of evidence. |
| Workspace snapshot rollout ([#160](https://github.com/Sankofa-Digital-Studio/senatla-ops-internal-automation-solution/issues/160)) | Production catalog confirmed both prerequisite migration versions, `issues.version`, `issue_events`, and authenticated column-level read privilege on all 271 projected fields. Version `20261117134629` and the snapshot function are both absent. | Capture the verified backup/restore checkpoint in the [backup record](deployment-records/v0.5.9-75f9751-backup-rollback-record.md), then apply the single reviewed snapshot migration using its original version. Preserve the recorded `20260627` history entry. Verify grants and role-scoped hydration before closing the issue. |
| Authenticated role smoke ([#136](https://github.com/Sankofa-Digital-Studio/senatla-ops-internal-automation-solution/issues/136)) | Historical smoke failed on Office authentication. Site and Director credentials were unwired. | Refresh the Office QA credentials in the GitHub Preview environment, configure the Site and Director QA pairs, and run the workflow against an exact reviewed preview using these synthetic accounts. |
| Signed physical OCR UAT ([#169](https://github.com/Sankofa-Digital-Studio/senatla-ops-internal-automation-solution/issues/169)) | Awaiting physical-device results and sign-off. | Complete the [device run sheet](field-uat-run-sheet-v0.5.9.md) for the actual candidate and validate the sanitized results with `npm run validate:ocr-device-uat`. |
