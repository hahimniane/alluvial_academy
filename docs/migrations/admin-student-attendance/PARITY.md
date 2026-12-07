# Student Attendance — parity results

Tested 2026-12-07 with the dev test admin, Next page at `/admin/student-attendance/?embed=1` (Next dev server against `alluwal-dev`). `getAdminStudentAttendanceOverview` is not deployed on `alluwal-dev` (404), so the browser run answered the callable in the page with fake `zz_` data and recorded every request; the counts themselves were compared against production read-only (below). The Flutter screen was not run side by side; Flutter behaviour comes from the Dart source, and the Flutter model itself was run (`dart run`) on the production answers.

Result key: **pass** = same behaviour; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" = `apps/web/src/lib/__tests__/adminStudentAttendance.test.ts`.

| ID | Result | Notes |
|---|---|---|
| A-1 | pass | Same callable; payloads recorded: `{periodType:"weekly", referenceDate:"…Z", forceRefresh:false}`; prod comparison below. |
| A-2 | pass |  |
| A-3 | pass | Stacking uses the same 760 px rule on the content width (by code, not resized in the browser). |
| A-4 | pass | Monthly → reference reset to now; clicking the selected period sent nothing. |
| A-5 | pass | `forceRefresh:true` recorded. |
| A-6 | pass | Previous month sent `2026-11-01T04:00:00.000Z` (local midnight Nov 1, as Dart `DateTime(y, m-1, 1).toUtc()`); unit for weekly. |
| A-7 | pass | Disabled on the current week/month, enabled after going back; unit for edges. |
| A-8 | pass | "Dec 6, 2026 – Dec 12, 2026" for the week starting Dec 7 UTC (same one-day-earlier reading as Flutter in New York); "déc. 6, 2026 – déc. 12, 2026" in French. |
| A-9 | pass |  |
| A-10 | pass | Seen on dev (callable missing there) in both languages; Retry reloaded. |
| A-11 | pass | "3.8 h / 6 / 4 / 2" from the fake totals. |
| A-12 | pass | Count stayed "2 students tracked" while the search showed one. |
| A-13 | pass | Name filter seen; e-mail / phone / id: unit. Search text kept across Monthly + Previous. |
| A-14 | pass | Server order kept (prod comparison: 0 row differences including order). |
| A-15 | pass | unit (empty answer) — same text as Flutter. |
| A-16 | differs | No pull-to-refresh; a mouse cannot pull in Flutter web either, and the refresh icon does the same forced reload. |
| A-17 | pass | French seen in the browser (title, buttons, cards, "1 élèves suivis" as in the ARB, error text). |
| A-18 | pass | Switch off → "Open Student attendance & class time from the dashboard menu."; no `embed` → `/app/`. Teachers/students/parents never reach case 34; `AdminWebPageEntry` keeps non-admins on Flutter. |

**Totals:** 17 pass · 1 differs on purpose · 0 not tested.

## Production read-only check (2026-12-07)

The script rebuilt exactly what the callable returns (cached current-version reports + `users` docs + the server's own `buildAdminStudentAttendanceOverview`), then ran the Flutter model (`StudentAttendanceOverview.fromMap` + the screen's hour/percent formatting, via `dart run`) and the Next reader on the same answers.

| Period | Students (Flutter / Next) | Attended | Missed | Late | Class time | Row differences |
|---|---|---|---|---|---|---|
| November 2026 (monthly) | 142 / 142 | 645 / 645 | 711 / 711 | 221 / 221 | 612.3 h / 612.3 h | 0 |
| October 2026 (monthly) | 154 / 154 | 658 / 658 | 862 / 862 | 221 / 221 | 631.3 h / 631.3 h | 0 |
| Current week | 127 / 127 | 0 / 0 | 0 / 0 | 0 / 0 | 0.0 h / 0.0 h | 0 |

Per-student present / absent / late, hours text and percentage matched for every row, in the same order.
