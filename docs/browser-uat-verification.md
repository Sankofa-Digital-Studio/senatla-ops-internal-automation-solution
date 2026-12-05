# Senatla Ops browser UAT

**Starting status for this checklist: Not tested.** Record what actually happened against the build you opened.

## Start here

1. Open [Senatla Ops UAT](https://senatla-ops-uat.vercel.app/login) in your browser. Use your assigned corporate UAT sign-in. Finish first-time password setup if prompted.
2. Open **UAT feedback and reports** from the signed-in menu and choose one check. Read its steps and what counts as a pass.
3. Use the check's workspace link and explore in the same tab. Use the signed-in menu to return. Draft answers and the selected check stay in the same browser.
4. Enter what happened, what you saw, whether it repeated, and your device/browser. Use only designated test records. Add a safe test reference where available.
5. Select **Review report**, correct any answer if needed, then select **Confirm and send**. Keep the report reference. After an uncertain submission, resume the existing draft and select **Retry submission**.

## Role checks

| Case | Run the check | Pass when | Evidence to record | Initial status |
| --- | --- | --- | --- | --- |
| `director-summary` | In Director, pick a designated item from a summary or the decision queue and open its detail. | The detail opens. Its reference and status agree with the summary. | Summary and detail status, plus a safe test reference. | Not tested |
| `director-office-access` | As Executive Director, open **Review Office Admin** and expand an available test site, asset or approval. Look for edit, delete and save. | The signed-in session continues. The record is available for review and the review screen has no management actions. | Section, safe record reference, visible status and available actions. | Not tested |
| `director-status` | Open a known pending test item or a view with no matching test items. | The known pending or empty state is stated clearly. | Known state and exact safe message. | Not tested |
| `office-test-record` | In Office Admin, find and open a designated test record. Compare the list and its detail. | The detail matches the list reference and status. | Screen, safe record reference, and the two values. | Not tested |
| `office-no-match` | Search a supported list for an absent synthetic reference, then clear it. | The list describes the empty result. Clearing restores the previous results. | Synthetic search text, empty message, and restored result. | Not tested |
| `office-status` | Open a designated incomplete or restricted test record. Check the status and available actions. | The screen shows the correct state and only the actions available for that record. | Expected state, visible wording and actions. | Not tested |

## Browser and feedback acceptance

| Case | Run the check | Pass when | Evidence to record | Initial status |
| --- | --- | --- | --- | --- |
| Sign-in | Open the UAT link in a signed-out browser and use the assigned UAT account. | The Senatla sign-in loads. After completing account setup, the assigned workspace opens. | Browser, device, visible workspace and any safe error reference. Keep credentials private. | Not tested |
| Resume | Open a check, enter a short synthetic note, explore a workspace, then return. Refresh and open the same check again. | Selected check and answers survive navigation and refresh. No extra tab is required. | Check ID and which fields returned. | Not tested |
| Review | Choose an observation and open **Review report**. Edit one answer, then review again. | The plain-language answer and structured fields match the edited answers. | Changed field and observed result code. | Not tested |
| Receipt | Send one completed report. If the connection interrupts the response, resume and retry the same submission. | A saved report shows one receipt in recent reports. An uncertain request shows retry without claiming it saved. | Report reference and any safe error text. | Not tested |

**Passed** means the stated acceptance condition was observed. **Issue found** means the outcome differed. **Could not test** means a prerequisite was unavailable. Record the missing prerequisite. Keep employee details, real asset identifiers, passwords and PINs out of evidence.
