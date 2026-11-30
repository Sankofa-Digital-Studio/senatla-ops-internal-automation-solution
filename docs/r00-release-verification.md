# R00 release verification evidence

Baseline is main at 7ff7e64b5f690ddd8bf3eefed543c7e57764cdb9 on 24 November 2026. Production deployment dpl_No4s1RSV75T6UTk6YqAuw1Sieg1F was READY for this commit.

| Check | Result | Evidence |
|---|---|---|
| Local release gate | Passed | npm run verify completed at 10:09 SAST, including 349 ChromeHeadless tests. |
| Recovery handler contract | Passed | node --test scripts/recovery-pin-contract.test.mjs ran five assertions covering format, save, reuse, verification and availability. |
| Hosted recovery | Unverified | The Windows runner could not resolve the production hostname. The hosted response was unavailable from the alternate public fetch. |
| Clean database reset | Blocked | npm run supabase:start stopped in docker:ensure. The Docker CLI and Docker Desktop executable were unavailable. Reset and pgTAP never started. The exact-SHA GitHub workflow lookup returned no runs. |

## Fresh database verification

On a disposable runner with Docker and repository dependencies available, check out the SHA under test. Confirm that the stack has no local data you need to preserve before resetting.

1. Run npm run supabase:start.
2. Run npm run supabase:reset. Require exit code zero and successful migration and seed output.
3. Run npm run supabase:test. Record the file and assertion counts, any skips, and exit code. Include the manager control and Office workspace snapshot contracts.
4. Save the commit SHA and sanitized command output. Keep the shared hosted database outside this procedure.

## Hosted recovery verification

1. Confirm the production alias still points to the SHA and deployment under test. GET https://senatla-ops.vercel.app/api/auth/recovery-pin should return HTTP 405 with a JSON response. Record status, content type and deployment ID.
2. Use an approved test account whose current recovery PIN is known. Open https://senatla-ops.vercel.app/login, enter its identifier, choose **Forgot password?**, and follow the PIN prompt. Confirm the correct PIN advances to the reset form.
3. Set a new password and an eligible replacement PIN. Confirm successful sign-in with the new password. Record the prior password rejection and any unexpected recovery response without retaining passwords, PINs, tokens or account identifiers in the evidence.
4. Record the timestamp, deployment ID, observed status and tester. Escalate a route 404 or HTML response as a routing issue. Keep R00 open until both hosted recovery and the clean reset have passing evidence.

GitHub #166 was confirmed as the Angular CLI bump. The issue and PR searches did not identify #167 through #169 in this repository. This report is tracked under R00 pending verified ticket mappings.
