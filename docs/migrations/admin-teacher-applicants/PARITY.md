# Admin Teacher Applicants — parity record

Tested 2026-12-06 on `alluwal-dev` with 7 seeded fake applications (lower/upper-case
pending, approved, rejected, reviewed with an ISO-string date, an unknown status,
English subjects, partial Islamic fields) using the dev test admin, plus unit tests
(`apps/web/src/lib/__tests__/teacherApplicants.test.ts`, 11 tests;
`test/features/teacher_applications/admin_teacher_applicants_web_cutover_test.dart`).

| ID | Result | Evidence |
|---|---|---|
| TA-001 | pass | Same `isCurrentUserAdmin` helper as Users/Student applicants; switch off → page refuses ("Open Teacher Applicants from the dashboard menu") |
| TA-002 | pass | A doc added from the admin SDK appeared without refresh (8 → 9 total); order identical to the Flutter query (Firestore type order puts the string-dated doc first in both) |
| TA-003 | pass | Unit tests; string-dated doc shows Dec 2, 2026 |
| TA-004 | pass | Spinner before first snapshot |
| TA-005 | pass | "8 total applications" with the Pending filter showing 3 |
| TA-010 | pass | Pending showed `pending` + `Pending`; All showed 8 |
| TA-011 | pass | Code + unit; selection cleared on filter change |
| TA-020 | differs on purpose | Dec 1–3 kept Dec 1 09:00, Dec 2, Dec 3 23:00 and dropped Nov 30 23:00 and Dec 4 00:00. Flutter padded the range by a day on each side (it also showed Nov 30); the new screen keeps exactly the days picked |
| TA-021 | pass | Clear restored the full list |
| TA-025 | pass | Rejected + Dec 1–3 → "No Applications Found" |
| TA-026 | pass | Screenshot |
| TA-030 | pass | `on_hold` grey, others as listed |
| TA-031 | pass | Approve on a row → Firestore: `status: Approved`, `reviewed_by` = admin uid, `reviewed_at` Timestamp, no `review_notes`, other fields untouched |
| TA-032 | pass | Green "Status updated to Approved" |
| TA-040 | pass | Two rows ticked; select-all wired to visible rows |
| TA-041 | pass | Bulk Mark As Reviewed → both docs `Reviewed` with reviewer + timestamp; selection cleared |
| TA-050 | pass | CSV captured: same headers/rows, local times, `teacher_applications_20261206.csv`; Excel captured: valid .xlsx (zip) `teacher_applications_20261206.xlsx` |
| TA-060–074 | pass | Dialog text checked for an Islamic applicant (all three rows), a partial one (Tajwid only), and an English one (English Subjects shown) |
| TA-090 | pass | Only `kIsWeb` switches (unit test: off the web the switch is never read) |

Also unchanged on purpose: the Student Applicants Excel export keeps its own teacher
sheet loader (moved to `apps/web/src/lib/teacherApplicationsExport.ts` without changes).

Not tested here: the Flutter iframe entry inside the Flutter web build (same code as the
live Users entry). It is checked in production with the switch on `allowlist` for the
owner only before `all`.

## Switch
`settings/admin_teacher_applicants_web_cutover` = `{mode: 'off' | 'allowlist' | 'all', adminIds: []}`.
Missing doc or any error = Flutter. Rollback = `mode: 'off'`.
