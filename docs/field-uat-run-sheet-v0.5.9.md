# Field & Physical-Device UAT Run Sheet (Step 4 — v0.5.9 / `75f9751`)

**Target Commit:** `75f9751d8e12191fe5841f0616549ec34e90e8d8`  
**Target Supabase Project:** `btdavpeyxtirtshovjdu`  
**Private UAT Record:** `output/uat-private/ocr-device-uat.json` (gitignored; validate with `npm run validate:ocr-device-uat -- output/uat-private/ocr-device-uat.json`)  
**Policy Reference:** [OCR-3 Signed-Device UAT Gate](ocr-device-uat.md)

> **Privacy Rule:** Never record emails, passwords, PINs, ID numbers, tokens, raw OCR strings, `file://` URIs, or device serials/IMEIs/UDIDs in this sheet or in `output/uat-private/ocr-device-uat.json`. Use safe aliases and relative evidence paths only.

---

## 1. Site Manager 5-Step Shift Flow & Mobile Ergonomics (390 px / 44 px)

Execute on one physical Android device and one physical iOS device in realistic South African field conditions (Welkom / Free State signal drop, glare/low light, power interruption).

| Step | Tab / Control | Field Verification Steps | Pass Criteria |
|---|---|---|---|
| **1. Site Setup** | `1. Site Setup` (`setup`) | Select authorized site, review live site readiness (`ready`/`warning`/`blocked`), enter planned targets, capture GPS location, confirm setup. | Only authorized sites appear; `blocked` state prevents shift start with clear reason; touch targets >= 44 px and no horizontal scroll at 390 px. |
| **2. Safety Talk** | `2. Safety Talk` (`safety`) | Select/manage toolbox talk topic, review/add notes, confirm briefing banner updates. | Safety briefing banner persists across tab switches; controls usable at 390 px. |
| **3. Attendance** | `3. Attendance` (`attendance`) | Mark crew `Present` / `Absent` with reason (`Sick`, `Family`, `AWOL`, `Confirm in Office`), capture photo evidence under low light, verify GPS warning handling. | All rows update cleanly; cancelled or denied camera permission does not crash or corrupt attendance state. |
| **4. Field Ops** | `4. Field Ops` (`operations`) | Log trip (`assetId`, `km`, `reason`, GPS location), switch `Manager Control Loop` (`Site`/`Workshop`), save shift intention/blockers/work packages. | Stale-version or server errors surface `managerControlError` without silent overwrite (#150); workshop `in_progress` gate enforces 6 readiness checks + present assignee. |
| **5. Sign-Off** | `5. Sign-Off` (`signoff`) | Capture signature on canvas, trigger `Sync Now` (`handleSync()`), inspect `Attendance delivery` status card. | Signature SHA-256 reference generated; delivery status transitions cleanly (`accepted` or `retryable`) with audit trail confirmation. |

---

## 2. Offline Durable Outbox, Idempotency & Snapshot Retry (#150)

| Check | Fault Injection (SA Field Condition) | Expected Behaviour | Stop Trigger |
|---|---|---|---|
| **Offline Queueing** | Toggle Airplane Mode / drop cellular signal before tapping `Sync Now`. | Submission remains visibly `UNSYNCED` / `retryable` with attempt count and error message (`StaffDataService.submitAttendance`, idempotency key `attendance:<siteId>:<workDate>`). | Silent data loss or UI claiming `Synced` while offline. |
| **Reconnect & Retry** | Restore weak 3G/LTE signal, tap `Retry delivery` (`retryAttendanceDelivery`). | Outbox delivers once using the same idempotency key; `delivery.outcome === 'accepted'`; `unsyncedChanges` clears. | Duplicate attendance/sync rows created on reconnect. |
| **Double-Tap / Flaky Signal** | Tap `Retry delivery` or re-submit during slow network response. | Button disables while busy (`deliveryBusy()`); idempotency key prevents duplicate server records. | Multiple conflicting submissions or unhandled promise rejection. |
| **Manager Snapshot Retry (#150)** | Edit Manager Control Loop while offline or with stale concurrent tab open. | Server rejects stale version without overwriting newer state; reload + retry preserves user edits cleanly. | Silent overwrite of newer shift handover or lost blocker edits. |

---

## 3. Device-First OCR & Camera Fallback (25 Required `ocr-device-uat.json` Cases)

Run on **signed** Android and iOS builds across the 5 access variants (`site_owner`, `site_peer`, `office`, `director`, `cross_org`).

### Mobile Capture Matrix (9 cases x 2 platforms = 18 results, `site_owner`)
1. `permission_allow` — Grant camera permission and confirm viewfinder initializes.
2. `permission_deny` — Deny camera permission; verify graceful fallback to file upload without crash or permission loop.
3. `capture_cancel` — Open camera and cancel; verify no orphan draft evidence row or storage object is created.
4. `native_capture` — Capture SA vehicle licence disc / number plate in normal daylight; verify preview and metadata attachment.
5. `process_interruption_cleanup` — Background/kill app mid-capture or mid-upload; verify temp native files are cleaned up on resume.
6. `low_light_review` — Capture SA licence disc / plate in dusk or cab shadow; verify OCR review state (`review_required` or manual entry fallback).
7. `rotated_review` — Capture document rotated 90°/180°; verify orientation handling and human review prompt.
8. `human_apply_gate` — Confirm detected OCR fields **never** auto-overwrite authoritative asset fields without explicit human `Apply` action.
9. `upload_rollback` — Force network drop during storage upload or `ready` finalisation (`asset_registration_evidence`); verify `rollbackPendingEvidence` deletes both storage object and `pending_upload` row.

### Backend & Access Matrix (7 results)
10. `site_owner_create` (`site_owner`) — Owner creates asset draft + attaches evidence at assigned site.
11. `site_peer_denied` (`site_peer`) — Peer at a different site in the same org is denied read/write on owner's draft/asset.
12. `office_review` (`office`) — Office Admin in same org can review attached evidence.
13. `director_review` (`director`) — Director in same org has read review without mutation bypass.
14. `cross_org_denied` (`cross_org`) — User in a different organization is denied all read/write access.
15. `ready_evidence_immutable` (`office`) — Once `storage_state = 'ready'`, evidence row/payload cannot be mutated.
16. `audit_log_redaction` (`office`) — `admin_activity_log` / audit records contain only safe metadata (`detectedFields`, `ocrEngine`, `captureSource`) and zero raw OCR text or private file paths.

---

## 4. Validation Command Before Closing Step 4

Update outcomes in `output/uat-private/ocr-device-uat.json` (changing `blocked` -> `pass` with controlled evidence references) and verify:

```powershell
npm run validate:ocr-device-uat -- output/uat-private/ocr-device-uat.json
```

All 25 outcomes must be `pass` with `"releaseReady": true` before Step 4 is marked GO.
