# Admin Forms — parity record (Slice A)

## Slice A — All Submissions

Tested 2026-12-06 on `alluwal-dev` with the dev test admin and seeded fake data: 2 teachers
(one with `role`, one with only `user_type`), 2 linked shifts, a map-fields template, a
list-fields template, a legacy `form` doc and 12 responses (daily reports with and without a
shift, weekly, monthly, an accepted leave with an admin note, an "Untitled Form" title, a
legacy-form answer, a public-link submission, one without `yearMonth`, November and October
months). Every write was read back with the admin SDK. Unit tests:
`apps/web/src/lib/__tests__/adminSubmissions.test.ts` and `adminSubmissionsExport.test.ts`;
switch test `test/features/forms/admin_forms_submissions_web_cutover_test.dart`.

| ID | Result | Evidence |
|---|---|---|
| F-001 | pass | Same `isCurrentUserAdmin` check as the other admin pages; switch `off` → "Open All Submissions from the dashboard menu."; `allowlist` with the admin → page opens. Outside the dashboard frame the page goes to `/app/` |
| F-002 | pass | `?teacher=…&month=2026-11` opened with the teacher picked and November loaded; `back=1` shows the back arrow, which posts `close` to Flutter (checked in an iframe harness) |
| F-003 | pass | Prefs doc read on open; with `defaultShowAllMonths: true` the page opened in All Time |
| F-004 | improved | Picker includes `user_type == 'teacher'` users as well as `role == 'teacher'` (the user_type-only test teacher was missing in Flutter) |
| F-005 | pass | Dec 2026: 8 submissions, newest first; paged 500 |
| F-006 | pass | Doc without `yearMonth` is placed by `submittedAt` |
| F-007 | improved | All Time reads every submission, newest first, page by page with "Loading more submissions…"; no "Load other forms" / "Load more" buttons to press. 17 of 17 seeded docs shown |
| F-008 | pass | Stored title used; "Untitled Form" falls back to the template name; legacy doc titled from `form/{id}` |
| F-009 | pass | Public submission shows "Guest Visitor"; unknown submitter fetched by uid |
| F-010 | pass | Form chips/keys ordered daily, weekly, monthly, then title |
| F-011 | pass | "8 total · 4 teachers · 6 done · 2 pending" for December |
| F-012 | pass | Search by teacher name, form title and phone number each narrowed the list; 300 ms debounce |
| F-013 | improved | Search filters live; Select All / Clear All; star saves prefs; "Apply (1 selected)" |
| F-014 | pass | All Time + 25 months, "Current" badge; choosing reloads |
| F-015 | pass | Pending → 2; Accepted → the accepted leave; Not reviewed → the rest |
| F-016 | pass | Chip "Daily Class Report, ZZ Leave Request +1" |
| F-017 | improved | Clear resets filters and reloads All Time (Flutter switched the mode without loading the extra months) |
| F-018 | improved | Arrows step one calendar month (Nov ← Dec, next disabled at the current month); "N submission(s)"; View All |
| F-019 | pass | "View Audit" appears with exactly one teacher; posts `openTeacherAudit {teacherId, yearMonth}` (harness) |
| F-020 | improved | Save wrote `admin_preferences/{uid}` `{favoriteTeacherIds, defaultViewMode, defaultShowAllMonths, updatedAt}` (read back); "Preferences saved"; the page now switches to the chosen default right away |
| F-021 | pass | Spinner + messages cycling every 1.6 s |
| F-022 | differs on purpose | "No submissions found" / "Try adjusting your filters" shows when filters match nothing (Flutter could show an empty teacher list instead); load error → "Error loading data" |
| F-023 | pass | Favourite first, then by name; count, star, chevron |
| F-024 | improved | Popup grouped by form; daily reports by first student, "General / Unknown" last; uses the looked-up title when the doc has none |
| F-025 | pass | 375 px: sheet "4 submissions" → "Daily class report · 3 submissions · 2 completed" → list → details |
| F-026 | pass | Shift box: Students, Subject, Schedule, Duration (1 hour), Teacher |
| F-027 | pass | Labels in template order for map fields, list fields and the legacy form; "Question N" for numeric ids |
| F-028 | improved | Long answers shown in full (Flutter cut at 4 lines); lists as "a, b"; uploaded files as links |
| F-029 | pass | Live doc; five chips with the Flutter colours |
| F-030 | pass | Accepted → `reviewStatus`, `reviewedAt`, `reviewedBy`; Not reviewed → all three deleted; "Status updated to …" |
| F-031 | pass | Teacher submission accepted → `reviewNotificationAttemptedAt`, `reviewNotifiedStatus`, no `reviewNotifiedAt` (visible only, no device token) and "Decision saved. It is now visible to the teacher."; public submission rejected → no notification fields |
| F-032 | pass | "Accepted by {admin} · {date}" |
| F-033 | pass | Note saved trimmed with `adminNoteAt`, `adminNoteBy`; "Note by …"; incoming change replaces the box unless typing |
| F-034 | pass | Tri-state teacher boxes, Select All / Clear All, "{n} / {m} forms" |
| F-035 | pass | Wide: detail panel + "View Form Details"; 375 px: tapping an item opens a sheet |
| F-036 | improved | Valid .xlsx `admin_submissions_export_2026-12-06_20-10-16.xlsx`, one sheet per form, same columns; answer columns follow the question order instead of alphabetical keys |
| F-037 | improved | Valid PDF `admin_submissions_export_2026-12-06_20-10-19.pdf`: summary page with links, one section per form, footer, French strings in fr; adds PDF bookmarks and question-order answers. Differs on purpose: letters outside Latin-1 print without accents or as "?" (the Flutter font also lacked Arabic) |
| F-038 | pass | Progress dialog with phases; nothing selected → nothing exported |
| F-039 | differs on purpose | Leaving review mode refreshes the current view in place (Flutter jumped back to the current month) |
| F-040 | pass | Only `kIsWeb` reads the switch (Dart unit test) |

Other improvements: badges in the list update as soon as a decision is saved; the review-mode
list keeps the same submissions while you review (Flutter could drop a reviewed item when a
status filter was on); save errors say what failed instead of the raw error; Escape closes only
the top dialog.

Not tested here: the Flutter iframe entry inside a Flutter web build (same pattern as the live
Users / Teacher Applicants entries; the messages were checked in an iframe harness). Check it in
production with the switch on `allowlist` for the owner before `all`.

### Switch
`settings/admin_forms_submissions_web_cutover` = `{mode: 'off' | 'allowlist' | 'all', adminIds: []}`.
Missing doc or any error = Flutter. Rollback = `mode: 'off'`.
