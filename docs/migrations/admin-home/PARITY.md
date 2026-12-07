# Admin home — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, in the Flutter dev build with the switch on, through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data, the test announcement and the dev switch doc were deleted afterwards. Card queries and leader math were also run read-only against production with Flutter's logic and the page's logic side by side; every value matched.

Result key: **pass** = same behaviour; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" = `apps/web/src/lib/__tests__/adminHome.test.ts`; "prod check" = the read-only comparison; "preview" = the page's components rendered with fake data outside the dashboard.

| ID | Result | Notes |
|---|---|---|
| H-1 | pass | Admin gets the Next home; switching the role to Teacher shows the Flutter teacher home, switching back shows the Next home. super_admin header colours: unit. |
| H-2 | pass | Only `UserRoleService.isAdmin()` (active role) + the switch picks the frame. |
| H-3 | pass | `kIsWeb` gate in `AdminHomeEntry`; phones and `MobileDashboardScreen` keep `AdminDashboard`. |
| H-4 | differs | Layout as Flutter. No dark theme: the Next admin pages are light-only. |
| H-5 | differs | Narrow layout as Flutter (preview). No pull-to-refresh: there is no pull gesture inside the embedded frame; the leader card's refresh button reloads both leader cards. |
| H-6 | pass |  |
| H-7 | pass | Page text is selectable. |
| H-8 | pass | "Welcome Back, …", role line and message, purple admin gradient. |
| H-9 | pass | Preview at phone width. |
| H-10 | pass | Prod check 5/5, row strings identical; dev 5 rows; "Timesheet review" → index 7. |
| H-11 | pass | Prod check 1/1; dev 1 row; "Open tasks" switched the sidebar to Tasks. |
| H-12 | pass | Prod check 5/5; dev 5 rows. |
| H-13 | pass | Prod check 5/5; dev 3 rows. |
| H-14 | not tested | Loading/error/empty branches follow Flutter's code one for one, but a failing card query was not produced in the browser. |
| H-15 | pass | Prod check: students 2/2; teachers hidden in both until the `teacher_applications` (status, submitted_at desc) index is deployed (the query fails without it and both apps hide the section; the index is now in `firestore.indexes.json`). Dev: 5 students, teacher section hidden. |
| H-16 | differs | Prod 18/18, dev 1. Counted with `count()` instead of reading the whole collection: same number, one aggregate read. |
| H-17 | pass | Messages carry source + frame + screen index; Flutter checks the origin, frame and a whitelist (3, 6, 7, 11, 16, 17, 24, 28), then calls `_onItemTapped`, so the role refusal is unchanged. |
| H-18 | differs | Same month read of live + archive leader duties (`shift_category in` the non-teaching categories, in both apps) and the same timesheet batches (prod 2026-12-07: 113 documents read instead of 1159; same 113 duties, 8 timesheets and leader rows for December, November and September). The two shift reads and the timesheet batches run in parallel instead of one after another. |
| H-19 | pass | Prod: 7 leaders, completed 7, absences 14, late 4, states 0/0/0/6/1, row order identical; unit. |
| H-20 | pass | Dev values correct; "Open time clock" switched the sidebar to Time Clock. |
| H-21 | pass | Dev: two leader rows with the right lines and pills; stacked layout in the preview. |
| H-22 | pass | Prod check 3/3 (2 pinned, 2 ended, 0 folded). Dev lacks the `announcements` status + `created_at` index, so the list fails there in both apps. |
| H-23 | pass | Dev error line + "Try Again" seen. |
| H-24 | pass | Preview (pinned tile, chips, Show more/less); fold rule unit. |
| H-25 | not tested | Dialog seen in the preview; the write is field for field `AnnouncementService.archive` (status, archived_at server time, archived_by uid) but could not be run on dev because the list does not load there. |
| H-26 | differs | Dialog, counters, checkboxes, switches, "Show until" range and label as Flutter. On purpose: a native date input replaces Flutter's calendar dialog; fields use placeholders instead of floating labels; Cancel is disabled while posting; the dialog dims the page frame only, not the Flutter sidebar. |
| H-27 | pass | Order unit; "Ajoutez un titre." and "Choisissez au moins un groupe." seen in French. |
| H-28 | pass | Posted on dev and read back: title, trimmed body, audience `["teacher","admin"]`, pinned true, expires_at 2026-12-20 23:59:59 local, send_push false, status published, created_at server time, created_by uid, created_by_name first + last. "Announcement posted." shown. |

**Totals:** 21 pass · 5 differs on purpose · 2 not tested.

## Writes

| Write | Flutter | Next |
|---|---|---|
| Post | `announcements.add({title, body, audience, pinned, expires_at, send_push, status, created_at, created_by, created_by_name})` | same 10 fields, same values (checked on dev) |
| Remove | `update({status: 'archived', archived_at, archived_by})` | same 3 fields |
