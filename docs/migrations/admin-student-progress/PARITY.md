# Student Progress — parity results

Tested 2026-12-07 on `alluwal-dev` with the dev test admin: the Next page at `/admin/student-progress/?embed=1` (Next dev server), with a fake `zz_` report seeded for that admin (five classes covering every status, a three-session class) and deleted afterwards. The Flutter screen was not run side by side; Flutter behaviour comes from reading the Dart source line by line, and the report mapping was compared against production data (below).

Result key: **pass** = same behaviour; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/adminStudentProgress.test.ts`.

| ID | Result | Notes |
|---|---|---|
| P-1 | pass | Header showed the dev admin's own name; unit for the "Student" fallback. |
| P-2 | pass | Spinner seen; the no-uid text cannot happen inside the signed-in frame (kept for parity). |
| P-3 | pass |  |
| P-4 | pass | Opens on Monthly; Weekly reloaded and showed the weekly report. |
| P-5 | pass | Same callable and payload (unit). |
| P-6 | pass |  |
| P-7 | pass | unit (failed call → empty analytics). |
| P-8 | pass | unit-equivalent: only reachable on a mapping exception, as in Flutter. |
| P-9 | pass | unit + prod comparison. |
| P-10 | pass | "1.6 h / Monthly", "50% / 2/4 classes", "50% / 1/2 attended". |
| P-11 | pass | Five seeded rows newest first. |
| P-12 | pass | All five statuses seen. |
| P-13 | pass | "Thu, Dec 3 · 10:00 AM · Joined 9 min late" for an 8.5 min offset (Dart rounding); time uses the same narrow space as Flutter's `DateFormat.jm()`. |
| P-14 | pass | Sheet with three sessions, "Left and rejoined 2 times", 10.5 min → "11 min". Shown as a bottom sheet (max 640 px wide, like Material 3 on wide screens); Escape or a tap outside closes it. |
| P-15 | pass |  |
| P-16 | pass |  |
| P-17 | differs | No pull-to-refresh: a mouse cannot pull on Flutter web either, so desktop admins have no refresh there today; the period toggle reloads. |
| P-18 | pass | unit (French tiles); browser not switched to French. |
| P-19 | pass | Allowlisted dev admin got the page. Who reaches index 25: students only (sidebar); `AdminWebPageEntry` keeps every non-admin on Flutter. |

**Totals:** 18 pass · 1 differs on purpose · 0 not tested.

## Production read-only comparison

`student_attendance_reports` (current `_v3` docs) read with the Admin SDK, each report passed through the Next mapping and through an independent JS transcription of Dart `_loadAnalytics`; every headline number, every class row's status and session count compared.

| Period | Reports | Mismatches | Scheduled | Attended | Absent | Late | On time | Class rows |
|---|---|---|---|---|---|---|---|---|
| November 2026 (monthly) | 142 | 0 | 1356 | 645 | 711 | 221 | 424 | 1369 |
| October 2026 (monthly) | 154 | 0 | 1520 | 658 | 862 | 221 | 437 | 1520 |
