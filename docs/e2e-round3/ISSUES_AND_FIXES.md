# SehatKosh E2E Round 3: issues and fixes
Environment: local backend + Postgres on the laptop, doctor-web on localhost, phone via adb reverse. Avi/Scribe offline (not tested).

| ID | Sev | Area | Repro (1-2 lines) | Root cause (file:line) | Fix | Status | Verified by |
|----|-----|------|-------------------|------------------------|-----|--------|-------------|
| P3-1 | High | backend | With S3/LocalStack off, POST /api/v1/attachments/upload returns 201 and stores an attachment row for a file that was never saved | services/backend/app/services/vault.py:124 swallows all upload errors and returns True | vault.upload_attachment_to_vault returns False on S3 error; upload route answers 503 before inserting the row (FQ-3) | NEEDS-DEPLOY | pytest + live curl: owner upload 503, clinical_attachments rows 0 -> 0, Phase 5 |
| P3-2 | High | backend | Anonymous POST /api/v1/attachments/upload (no identity headers) succeeds for any encounter id; role is always DOCTOR | services/backend/app/api/v1/attachments.py:46,131 no require_profile | require_profile(patient, doctor) + owner/active-consent check; uploaded_by_role and audit actor from caller (FQ-4). doctor-web uploadAttachment now sends identity headers | NEEDS-DEPLOY | pytest + live curl: anon 401, other patient 403, doctor w/o consent 403, Phase 5 |
| P4-1 | High | web | Doctor patient page crashed (SoapViewer TypeError) or showed demo text for live records: phone notes dropped, every record labelled "Scanned Prescription / Unverified OCR" | apps/doctor-web/hooks/usePatient.ts mapped only soap_notes and hard-coded type "prescription"; SoapViewer expects the demo object shape | Map soap_subjective/objective/plan, type, verification_status, source_type; plain-text SOAP branch in SoapViewer | FIXED | Playwright: 553-char note md5 identical DB vs web, Phase 4 DI-1 |
| P4-2 | High | web | Web invented "500mg / 1-0-1 / 5 days" for every medication of the selected encounter | apps/doctor-web/app/(portals)/doctor/patients/[id]/page.tsx hard-coded dosage values | Use the stored FHIR dosageInstruction text, blank otherwise | FIXED | Playwright: "Augmentin 625mg — 625mg — 1+0+1 — 5 days — after meals", Phase 4 DI-2 |
| P4-6 | High | backend | Anonymous POST /api/v1/encounters creates finalized, clinician-verified records for any patient; audit actor is free-text physician_name | services/backend/app/api/v1/encounters.py:26,85 | require_profile(patient, doctor); patients only for themselves, doctors need active consent; patient callers cannot set CLINICIAN_VERIFIED; audit actor = caller id (FQ-7). Auto-register branch left as is | NEEDS-DEPLOY | pytest + live curl: anon 401, other patient 403, doctor w/o consent 403, Phase 5 |
| P4-8 | High | backend | GET /fhir/R4/Patient/{id} returns patient demographics with no identity headers | FHIR Patient read route has no auth dependency | Patient read route now calls require_active_consent like MedicationRequest (FQ-9) | NEEDS-DEPLOY | pytest + live curl: anon 401, owner 200, other patient 403, Phase 5 |
| P5-1 | High | backend | Anonymous GET /api/v1/queue/active?physician_id=<any> lists that doctor's queue (names, masked CNIC, consent ids) | services/backend/app/api/v1/queue.py:26 no identity dependency | require_profile(doctor) and 403 unless caller.id == physician_id (FQ-1) | NEEDS-DEPLOY | pytest + live curl: anon 401, registrar/admin/other doctor 403, self 200, Phase 5 |
| P5-2 | High | backend | Anonymous GET /api/v1/patients/search?cnic= returns name, MRN, masked CNIC | services/backend/app/api/v1/patients.py:59 no identity dependency | require_profile(registrar, doctor, hospital_admin, super_admin) (FQ-2) | NEEDS-DEPLOY | pytest + live curl: anon 401, patient 403, registrar/doctor/admin 200, Phase 5 |
| P5-3 | High | mobile | Shared record with a photo synced while the document vault is down: the encounter syncs, the photo upload fails (now 503) and the photo is dropped with no retry | apps/mobile/services/recordSyncQueue.ts:47-60 catches the attachment error, then patches attachment: null and syncState synced | Proposed in FQ-10 | OPEN | code review, Phase 5 |
| P4-3 | Medium | web | Lab results (HbA1c) in a live encounter were not shown on the web; encounter dates were parsed as UTC midnight (shown as 5:00 AM PKT, would be the previous day west of UTC) | usePatient.ts ignored Observation entries; new Date("YYYY-MM-DD") is UTC | Added a lab list; date parsed as local day, time taken from created_at only on the same day | FIXED | Playwright: "HbA1c 6.1 % (ref 4.0-5.6)", card times 3:22/3:47 AM PKT, Phase 4 DI-2/DI-4 |
| P4-7 | Medium | backend | Replaying the same encounter upload creates a duplicate row | encounters.py:20 has no idempotency key | Proposed in FQ-8 (needs a migration) | NEEDS-DECISION | SQL count 2, Phase 4 DI-5 |
| P3-3 | Low | mobile | Backend down, save + share a record: Records header still says "Server connected" until the list refetches | apps/mobile/app/(tabs)/records.tsx:156 status only set by fetch | saveRecordLocally now applies the sync run result (offline -> "offline", synced -> "online") (FQ-5) | FIXED | tsc + phone, Phase 5 |
| P4-4 | Low | web | Phone and wearable records showed source "Hospital EMR" | ProvenanceBadge had no PATIENT_SELF_LOG / WEARABLE_BLE case | Added "Patient App" / "Wearable" labels | FIXED | Playwright, Phase 4 DI-1 |
| P4-5 | Low | mobile | Phone drops medication instructions ("after meals") and parses dosage text by position | apps/mobile/services/apiClient.ts:349 | Map dosage text by position only with 3+ parts and keep parts 3+ (instructions) in duration; with fewer parts show the stored text as is (FQ-6). Structured FHIR timing still NEEDS-DECISION | FIXED | tsc + phone, Phase 5 |

## Environment and tools used
- Laptop (Windows 11 + WSL2 Ubuntu). Backend: FastAPI under uvicorn on 127.0.0.1:8000 in WSL, Python 3.11 from a Miniforge env (`sk311`), mock OCR/FHIR engines, `APP_ENV=development`. Database: throwaway Docker container `sehatkosh-local-pg` (postgres:16-alpine, 127.0.0.1:5432), alembic head `0007_telemetry_daily_unique`, 13 seeded demo profiles.
- doctor-web: Next.js 14 dev server (`next dev -H 127.0.0.1 -p 3000`), same-origin rewrites to the backend (`BACKEND_URL=http://127.0.0.1:8000`).
- Phone: Pixel 6a over USB with `adb reverse tcp:8000`, Records URL set to `http://localhost:8000/api/v1` during the run. Driven with adb (uiautomator dump, input, logcat).
- Browser level for web testing: level 2, headless Playwright/Chromium scripts (not saved in the repo), plus level 3 HTTP checks with curl. Claude in Chrome was not used.
- Data checks: psql against the local container. Backend checks: pytest (187 passed after Phase 5) and flake8 (rc 0) on the changed files. Web: tsc on the changed files (the app has no lint/typecheck script). Mobile: `tsc --noEmit`.
- S3/LocalStack was off for the whole run, so the vault was down.

## Test results summary
| Phase | Scope | pass | fail | fixed | blocked | Notes |
|-------|-------|------|------|-------|---------|-------|
| 1 | Backend + DB setup | 8 | 0 | 0 | 0 | |
| 2 | Web app | n/a | n/a | n/a | n/a | Results table was never filled in (`phase2.md` stops at the header). Fixes from this phase were committed as c2ce0b0 (11 doctor-web files) but have no rows in this log |
| 3 | Phone <-> backend | 8 | 1 | 0 | 0 | M-8 attachment upload failed (P3-1, P3-2) |
| 4 | Web <-> phone integrity | 5 | 2 | 3 | 4 | DI-6, DI-9, DI-12 not run, DI-10 partial (turn budget) |
| 5 | Backend + mobile fixes | n/a | n/a | 8 | 0 | No `phase5.md` was written. From this log: FQ-1 to FQ-7 and FQ-9 fixed (P3-1/2/3, P4-5/6/8, P5-1/2) and verified by pytest + live curl or on the phone; P5-3 found and left OPEN |
| 6 | Docs + restore | see Restore log | | | | |

Issues by severity: High 9, Medium 2, Low 3 (14 total). By status: FIXED 6, NEEDS-DEPLOY 6, NEEDS-DECISION 1, OPEN 1.

## Not tested
- Avi assistant (:10000) and Scribe OCR (:10001): offline and out of scope for this round. That also skips OCR scanning and Avi chat.
- Camera capture: not driven. The only photo path tried was the gallery (Phase 3 M-8), and it stopped at "OCR service offline".
- S3 / attachments: LocalStack was off. Only the failure path was tested: upload answers 503 and writes no row. A successful upload and download were not tested.
- Phase 3 M-3 Urdu text typed on the phone: BLOCKED, because adb `input text` can't type non-ASCII. Urdu text sent through the API was checked in DI-3.
- Phase 4 DI-6 consent lifecycle (grant, expiry, revoke, break-glass), DI-9 edit/delete propagation, DI-12 concurrency: not run, turn budget. DI-10 audit for consent and break-glass was not covered either.
- Phase 4 DI-8: the second telemetry sync from the phone was not re-run (DB check only).
- Phase 2 web results: not recorded (see above).

## Open items and decisions
- P5-3 (OPEN, High, mobile): if the encounter syncs but the photo upload fails, the photo is dropped with no retry. Proposed fix in the fix queue (FQ-10): keep the attachment and its pending state, and retry it on the next sync.
- P4-7 (NEEDS-DECISION, Medium, backend): POST /encounters has no idempotency key, so a replayed request makes a duplicate row. A real fix needs a client request id plus a unique index, which means a new alembic migration (not allowed this round). The phone's own retry path already produces only one row.
- P4-5: dosage is still a free-text FHIR `dosageInstruction.text`. Moving to structured FHIR timing needs a decision.
- P4-6: the encounter auto-register branch was left as is. Decide whether a patient profile should be created implicitly on encounter create.
- Phase 2: confirm what c2ce0b0 fixed and add rows for it to this log, or rerun Phase 2.
- DI-13: one `patient_profiles` row has no matching `profiles` row (looks like an auto-registered or seed patient). Not investigated.
- Synthetic test records were left only in the throwaway local DB, which has now been removed. The phone still has local records "Dr SyncTest", "Dr OfflineQueue" (shared) and "Dr AttachTest" (local OCR queue item). Delete them if you don't want them.

## Deploy notes (lab PC, backend changes)
The NEEDS-DEPLOY items (P3-1, P3-2, P4-6, P4-8, P5-1, P5-2) are backend code changes only (commit 534cd55). There is no new alembic migration and no new dependency.
1. On the lab PC: `git fetch && git checkout fix/e2e-round3 && git pull` (or merge it into the branch the lab runs).
2. Restart the Records backend the way the lab runs it. If it is the compose `full` profile: `docker compose -f infra/docker/docker-compose.yml --profile full up -d --build backend`. If it is plain uvicorn: stop it, then from `services/backend` run `uvicorn app.main:app --host 0.0.0.0 --port 8000`.
3. `alembic current` should still show `0007_telemetry_daily_unique (head)`. Nothing to upgrade.
4. Deploy the doctor-web build from the same branch at the same time. Its attachment upload now sends identity headers (ab63a91), and the backend now rejects uploads that have none.
5. The phone app already sends identity headers (`apps/mobile/services/apiClient.ts` `identityHeaders()`). Install a release build that includes 29705df to get the P3-3 and P4-5 mobile fixes.
6. Smoke checks from another machine (replace ids):
   - `curl -s http://172.17.170.87:8000/health` -> `{"status":"ok",...}`
   - `curl -s -o /dev/null -w "%{http_code}" "http://172.17.170.87:8000/api/v1/queue/active?physician_id=<doctor-id>"` -> 401
   - `curl -s -o /dev/null -w "%{http_code}" "http://172.17.170.87:8000/api/v1/patients/search?cnic=<cnic>"` -> 401
   - `curl -s -o /dev/null -w "%{http_code}" http://172.17.170.87:8000/fhir/R4/Patient/<patient-id>` -> 401
   - In the web app, log in as a doctor: the queue and patient pages load. On the phone: Settings > Server Connection > Test shows "Records: Connected".
7. If the lab has no S3/LocalStack, attachment upload now returns 503 instead of a fake 201. That is expected.

## Restore log (Phase 6, 2026-12-08)
| Item | Result |
|------|--------|
| `apps/doctor-web/.env.local` from `.e2e/doctor_web_env.bak` | RESTORED (byte-identical) |
| Phone Records URL -> `http://172.17.170.87:8000/api/v1` | RESTORED (saved in Settings > Server Connection, re-opened to confirm; Avi/Scribe URLs were already the lab values) |
| `adb reverse --remove-all` | DONE (`reverse --list` empty) |
| `adb shell svc power stayon false` | DONE (`stay_on_while_plugged_in` = 0) |
| uvicorn + web dev server | Already stopped: WSL restarted just before Phase 6, and nothing was listening on :8000 or :3000 (WSL or Windows). PIDs 1356/5868 not running |
| `sehatkosh-local-pg` container | REMOVED with its anonymous volume (`docker rm -v`). Created by this run (2026-12-07 21:44 UTC = run start) |
| Containers this run had stopped | `nvda-23i-0553-grafana-1` and `nvda-23i-0553-api-1` started again. `sehatkosh-postgres` was already back up on its own (restart=always) |
| `services/backend/.env` from `.e2e/backend.env.bak` | RESTORED (byte-identical) |
| Still running (not part of this run) | `sehatkosh-postgres` (0.0.0.0:5432), nvda-23i-0553 prometheus/alertmanager/grafana/api, `palantir-collector` |
