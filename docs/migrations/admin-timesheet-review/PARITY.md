# Admin Timesheet Review — parity record

Tested 2026-12-07 on `alluwal-dev` with seeded fake teachers, a leader, 10 timesheets
(plain, clock-in, edited with and without `original_data`, incomplete, grouped sessions
of one shift, leadership) and one audit doc, using the dev test admin. The Next page was
checked inside the Flutter web dashboard (dev build, real sidebar) with the switch on, and
the same views were compared against the Flutter screen with the switch off. Unit tests:
`apps/web/src/lib/__tests__/adminTimesheets.test.ts` (34), `shiftSessionAggregator.test.ts`
(13), `dartSort.test.ts` (3); `test/features/time_clock/admin_timesheet_review_web_cutover_test.dart`.
All seed data was deleted afterwards.

## Money check (production, read-only)

The Flutter row builder (the real Dart code) and the new TypeScript ran over the same
read-only dump of production `timesheet_entries`, `users` and `teaching_shifts`
(+ archive). For November 2026 every view (All / Pending / Approved / Rejected / Draft,
Teachers and Leaders) gave the same rows, hours and pay on both sides, including every
per-teacher total. Over the whole collection every row matched field by field, in the
same order. Reading the shift archive changes no compared field; it only fills the
schedule of 3 old rows. (Totals were reported privately, not recorded here.)

## Behaviour

| ID | Result | Evidence |
|---|---|---|
| T-101 | pass | Pending default; chips re-query; dev: Pending 7 rows, same rows and order as Flutter |
| T-102 | pass | Unit (rate timesheet → teacher → 4); dev rows show the same names and pay |
| T-103 | differs on purpose | Reads `teaching_shifts`, then `teaching_shifts_archive` for ids not found. Flutter reads only the live collection, so classes archived after 60 days lost their schedule (money-reads-all-shifts rule) |
| T-104 | pass | Probe docs on dev: explicit-cast failures dropped in both; a non-text value in a text field is kept and shown in both (the Flutter web build does not check implicit casts), priced at 0 |
| T-105 | pass | Unit + dev: "ZZ Group (2 sessions)", status precedence, first start → last end |
| T-106 | pass | Unit (13 aggregator tests incl. strict clock cutoff 2026-11-01 New York) + November check |
| T-107 | pass | Dart's own sort ported (`dartSort.ts`) so equal dates keep Flutter's order; 0 order mismatches over the collection |
| T-108 | pass | Unit + dev (approve wrote 5, edit-approve 9) |
| T-109 | differs on purpose | Same 12 s "Still loading…" + Retry; a listener error also shows the banner with Retry instead of an endless spinner |
| T-110 | pass | Same icon, title and hint |
| T-201 | pass | Screenshot |
| T-202 | pass | Dev: Teachers (15) / Leaders (1) both sides; switching clears teacher filter + selection |
| T-203 | pass | Dev All + This Month: All 15 / Pending 7 / Approved 4 / Rejected 3 / Draft 1, "8 shown", both sides |
| T-204 | pass | Unit (name, email, normalised phone, ids, student, title, date) |
| T-205 | pass | Unit (visible pending ids) |
| T-206 | differs on purpose | Same presets, labels, snacks and padding; the range picker is the browser's date inputs instead of Flutter's calendar dialog |
| T-207 | pass | Unit (six date formats, one day of slack each side) |
| T-208 | differs on purpose | Same sheet. "All teachers"/"All leaders" now clears the filter (in Flutter it was a no-op once a teacher was picked); dev confirmed |
| T-209 | pass | Unit |
| T-301 | pass | Same columns and order; tri-state header (unit) |
| T-302 | differs on purpose | Same tooltips, tint and preview text (shown as the row's hover title); row actions appear on hover as well as the menu |
| T-303 | pass | Dev: teacher filter → 12.50 from the seeded audit; unit for month choice |
| T-304 | pass | Screenshot |
| T-305 | pass | Dev |
| T-306 | differs on purpose | "Column visibility — Coming soon" (disabled) left out (no build-status copy) |
| T-307 | differs on purpose | Sortable headers with an always-visible sort icon; text columns compare locale-aware instead of Syncfusion's default |
| T-401 | differs on purpose | Same drawer; a grouped row's sessions open that session (in Flutter the tiles did nothing) |
| T-402 | pass | Dev: edited banner, original vs current, "Original data not available" |
| T-403 | pass | Dev: consolidated dialog; sessions open |
| T-501 | pass | Dev Firestore: `status`, `approved_at`, `payment_amount` 5, `updated_at` only |
| T-502 | pass | Dev Firestore: edit fields set, `original_data`/`employee_notes` deleted; "Timesheet and edit approved successfully! Payment: $9.00" |
| T-503 | pass | Code: each session's own approve flow, as Flutter (unit covers the expansion) |
| T-504 | pass | Dev: plain reject fields; decline restored times, status pending, `edit_rejection_reason`, pay 6, `effective_end` |
| T-505 | pass | Dev: revert with original restored times, status untouched; without original "Cannot revert: Original data not found" |
| T-506 | pass | Dev: both sessions rejected with the reason |
| T-507 | pass | Same English error text |
| T-601 | pass | Dev bulk bar; grouped rows count as sessions (unit) |
| T-602 | pass | Dev: complete row approved at 3.75; incomplete row stayed pending, `approved_at` null, pay 0 |
| T-603 | pass | Same code path as T-506 (unit + dev grouped reject) |
| T-701 | pass | Code: "No data to export" when nothing is shown, else the Excel/CSV dialog |
| T-702 | untested in browser | Unit: columns, order, sheet name and file names; the download itself was not exercised |
| T-801 | pass | Dev Flutter build: switch `all` → Next in the content area with the real sidebar; `off` → Flutter. Phones/native unchanged (unit) |
| T-802 | pass | `useEmbeddedAdmin` + `AccessPrompt`, as the other admin pages |

Also differs on purpose:
- Teacher and shift documents are read once per listener and reused, instead of on every snapshot.
- A grouped row with a non-text hours value counts that session as 0 hours; in the Flutter web build that value made the whole list fail to load.
- French: wording follows `app_fr.arb` except strings that were wrong there; the title is "Revue des feuilles de temps" (Flutter showed "Révision du calendrier").

## Writes, field by field

Every write goes to `timesheet_entries/{id}` only and is the same set of fields with the
same values as Flutter (unit tests compare each builder against the Dart fields; dev
Firestore checked after each action above):

| Action | Fields |
|---|---|
| Approve | `status:'approved'`, `approved_at`, `payment_amount`, `updated_at` |
| Approve edit | above (status `pending` and `approved_at` null when incomplete) + `edit_approved:true`, `edit_approved_at`, `is_edited:false`, delete `original_data`, `employee_notes` |
| Reject | `status:'rejected'`, `rejected_at`, `rejection_reason`, `updated_at` |
| Decline edit | from `original_data`: `clock_in_timestamp`, `clock_out_timestamp`, `start_time`, `end_time`, `total_hours`, `effective_end_timestamp` (deleted when absent), `payment_amount`/`total_pay` when present; `status` = `previous_status` ?? pending, `edit_rejection_reason`, `is_edited:false`, `edit_approved:false`, `edit_reverted_at`, `updated_at`; delete `original_data`, `rejection_reason`, `rejected_at` |
| Revert | the same restored fields (`effective_end_timestamp` only when present), `is_edited:false`, `edit_approved:false`, `edit_reverted_at`, `updated_at`, delete `original_data`; status untouched |
| Bulk approve / reject | per document as above; approve in one batch, reject every 400 |

## Switch
`settings/admin_timesheet_review_web_cutover` = `{mode: 'off' | 'allowlist' | 'all', adminIds: []}`.
Missing doc or any error = Flutter. Rollback = `mode: 'off'`.
