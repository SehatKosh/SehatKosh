# SehatKosh E2E Round 3: issues and fixes
Environment: local backend + Postgres on the laptop, doctor-web on localhost, phone via adb reverse. Avi/Scribe offline (not tested).

| ID | Sev | Area | Repro (1-2 lines) | Root cause (file:line) | Fix | Status | Verified by |
|----|-----|------|-------------------|------------------------|-----|--------|-------------|
| P3-1 | High | backend | With S3/LocalStack off, POST /api/v1/attachments/upload returns 201 and stores an attachment row for a file that was never saved | services/backend/app/services/vault.py:124 swallows all upload errors and returns True | Proposed: return 503 and skip the DB row (FQ-3) | NEEDS-DECISION | curl + backend.log warning, Phase 3 M-8 |
| P3-2 | High | backend | Anonymous POST /api/v1/attachments/upload (no identity headers) succeeds for any encounter id; role is always DOCTOR | services/backend/app/api/v1/attachments.py:46,131 no require_profile | Proposed: require_profile + ownership/consent check (FQ-4) | OPEN | curl, Phase 3 M-8 |
| P3-3 | Low | mobile | Backend down, save + share a record: Records header still says "Server connected" until the list refetches | apps/mobile/app/(tabs)/records.tsx:156 status only set by fetch | Proposed: mark offline on a failed upload (FQ-5) | OPEN | adb uiautomator, Phase 3 M-7 |
