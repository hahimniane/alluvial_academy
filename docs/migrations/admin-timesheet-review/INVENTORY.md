# Timesheet Review — Flutter inventory

Flutter: `AdminTimesheetReview` (`lib/features/time_clock/screens/admin_timesheet_review.dart`) with `TimesheetAdminRepository`, `TimesheetReviewController`, `TimesheetReviewViewModel`, `TimesheetFilterState`, `TimesheetEntry`, `TimesheetPaymentService`, `TimesheetBulkActionsService`, `TimesheetEntryReviewFlags`, `TimesheetAdminPreviewText`, `timesheet_hh_mm.dart`, the review toolbar / grid / data source / bulk bar / detail panel / export dialog widgets, `TimesheetExportBuilder` (screen preset) and `ShiftSessionAggregator`. Dashboard case 7 (sidebar "Timesheets").

Next: `/admin/timesheets/?embed=1`, switch `settings/admin_timesheet_review_web_cutover`. Pure logic in `apps/web/src/lib/adminTimesheets.ts`, `shiftSessionAggregator.ts` and `dartSort.ts` (tests in `apps/web/src/lib/__tests__/`), IO in `apps/web/src/lib/adminTimesheetsData.ts`, UI in `apps/web/src/components/admin-embed/timesheets/`. The old `/admin/timesheets` prototype (`TimesheetsAdmin.tsx`) is removed.

Data touched — reads: `timesheet_entries` (live listener), `users` (the timesheet's teacher), `teaching_shifts` (+ `teaching_shifts_archive` on the web, see PARITY), `teacher_audits/{teacherId}_{yyyy-MM}`; writes: `timesheet_entries` only (fields listed in T-5xx/T-6xx). No pay policy, class, shift or Zoom data is changed.

## T-1xx — loading and rows

| ID | Flutter behaviour |
|---|---|
| T-101 | Live listener on `timesheet_entries`; the status chip is a server query (`status == pending` etc., "All" = whole collection). Default status: Pending. |
| T-102 | Each document: teacher read from `users/{teacher_id}` (cached per snapshot); rate = timesheet `hourly_rate` ?? teacher `hourly_rate` ?? 4; name = "first last". |
| T-103 | When the document lacks scheduled start, end or length and has a shift id (`shift_id` ?? `shiftId`, trimmed), `teaching_shifts/{id}` fills the schedule (length = end − start in minutes). |
| T-104 | A document whose fields don't have the expected types is skipped (Dart cast fails); a failure before the shift lookup means that shift is never read. |
| T-105 | Documents sharing a shift id become one grouped row: `consolidated_<shiftId>`, "Student (N sessions)", first session's date/teacher/rate, first start → last end (sessions sorted by start text), status pending > draft > rejected > approved, source shown as manual. |
| T-106 | Grouped hours/pay: `ShiftSessionAggregator.computeSession(shift, sessions, [])` when that shift was read in this snapshot (overlap groups, survivor rule, cap at scheduled hours and scheduled × rate, strict clock policy from Nov 2026); otherwise the sum of the sessions' `total_hours` and stored pay. Hours shown as HH:MM:SS of the rounded seconds. |
| T-107 | List sorted by the date text, newest first (text comparison, Dart's sort). |
| T-108 | Payment per row: stored `payment_amount` (?? `total_pay`) when > 0, else hours (HH:MM[:SS] or decimal, "hrs" etc. stripped) × rate. |
| T-109 | Loading spinner; after 12 s without data, "Still loading…" with explanation and Retry (restarts the listener). |
| T-110 | Empty: clock icon, "No timesheets found", "Try changing the filter or check back later." |

## T-2xx — toolbar and filters

| ID | Flutter behaviour |
|---|---|
| T-201 | Title "Timesheet Review"; "Filters" button (bottom sheet); Export button. |
| T-202 | Teachers (n) / Leaders (n) switch: leaders = non-teaching `shift_category` (grouped rows use the first session); counts over the loaded rows. Switching clears the teacher filter and the selection. |
| T-203 | Status chips All / Pending / Approved / Rejected / Draft with counts in the current area; choosing one re-queries and clears the selection. "{n} shown" under the chips. |
| T-204 | Search (AppSearch): teacher name, email, phone (normalised), document / teacher / shift ids, student, shift title, date. |
| T-205 | "Select all pending (visible)" adds every visible pending row to the selection (snack "No timesheets found" when none). |
| T-206 | Presets This Week / Last week / This Month (Monday weeks); date-range button (picker; label "MMM dd – MMM dd, yyyy" when set); clear × ("Date filter cleared"). After picking: "Showing N timesheets from MMM dd - MMM dd, yyyy". |
| T-207 | Date filter keeps rows whose parsed date (MMM dd, yyyy / EEE MM/dd/yyyy / EEE MM/dd / MM/dd/yyyy / MM/dd / yyyy-MM-dd) is within start − 1 day … end + 1 day (exclusive). |
| T-208 | Filters sheet: teacher/leader picker ("All teachers"/"All leaders" + names in the area, case-insensitive order), "Edited only" (unapproved edits), "Needs attention" (pending and incomplete, or clock-in without form, or unapproved edit). |
| T-209 | Rows that leave the view leave the selection. |

## T-3xx — grid

| ID | Flutter behaviour |
|---|---|
| T-301 | Columns: checkbox, Teacher, Date, Student, Hours, Audit hours (month), Payment, Source, Status, Actions. Header checkbox is tri-state over visible pending rows. |
| T-302 | Hours and Payment header tooltips; row tint by status; hover card with the preview text (shift, ids, clock in/out, total, schedule, duration, status, source/form, reported hours, edit state, notes, attention flags). |
| T-303 | Audit hours (month): with a teacher filter, `teacher_audits/{id}_{yyyy-MM}.totalWorkedHours` (2 decimals) for the month of the date filter start, else the first shown row, else the first loaded row, else today; "—" otherwise. |
| T-304 | Source pill "Clock In" (green) / "Unclocked" (blue). |
| T-305 | Actions: view; approve and reject on pending rows. Row tap opens the details drawer. |
| T-306 | Grid menu: "Export…", "Select all pending", "Column visibility — Coming soon" (disabled). |
| T-307 | Sortable column headers. |

## T-4xx — details

| ID | Flutter behaviour |
|---|---|
| T-401 | Drawer: teacher, date, student; grouped rows list their sessions (start → end · hours, document id); single rows show start, end, total hours, description. |
| T-402 | Drawer: edited banner, description, employee notes, edit information (original vs current table, or "Original data not available" with the edit time), manager notes; Close, and Reject / Approve on pending rows. |
| T-403 | View on a grouped row: "Shift details (consolidated)" dialog with total entries and each session ("{hours} hours • $amount"), tapping a session opens it. |

## T-5xx — single-row actions (writes)

| ID | Flutter behaviour |
|---|---|
| T-501 | Approve: confirmation (teacher, date, student, hours, rate, payment) → `{status:'approved', approved_at, payment_amount, updated_at}`; snack "Timesheet approved successfully! Payment: $X". |
| T-502 | Approve with an unapproved edit: edit dialog (reason, original vs edited in UTC, notes) when `original_data` exists, then the approval dialog → status approved (or pending when incomplete), approved_at (or null), payment_amount, updated_at, edit_approved:true, edit_approved_at, is_edited:false, original_data/employee_notes deleted. |
| T-503 | Approve on a grouped row: "This will approve all N entries…" with total, then each session's own approve flow in turn. |
| T-504 | Reject: reason dialog; the document is re-read: with `original_data` the edit is declined (times restored, status back to `previous_status` ?? pending, edit_rejection_reason, rejection fields deleted, effective_end and pay restored) and "Edit declined — …"; otherwise `{status:'rejected', rejected_at, rejection_reason, updated_at}` and "Timesheet rejected with feedback sent to user". |
| T-505 | Reject with an unapproved edit: choose "Revert to original" (restore times, status untouched, "Timesheet reverted to original data") or reject. Revert without original data: "Cannot revert: Original data not found". |
| T-506 | Reject on a grouped row: one reason, every session rejected as in T-504 (batches of 400); "Rejected N session(s) for this shift." |
| T-507 | Error snacks keep the English "Error … : <cause>" text. |

## T-6xx — bulk

| ID | Flutter behaviour |
|---|---|
| T-601 | Bulk bar: "{n} selected", "Total pay: $X" (+ " • MMM dd-MMM dd" with a date filter), Approve All, Reject All, Clear. Grouped rows count as their sessions. |
| T-602 | Approve All: warning listing edited rows (when any), then the bulk confirmation; one batch: per row status approved (pending when incomplete), approved_at (or null), payment_amount, updated_at, plus the edit fields of T-502 for edited rows. "Approved N timesheets. Total payment: $X"; selection cleared. |
| T-603 | Reject All: "You are about to reject N timesheet(s)." + reason; each document handled as T-504, committed every 400; "Rejected N timesheets with feedback"; selection cleared. |

## T-7xx — export

| ID | Flutter behaviour |
|---|---|
| T-701 | "No data to export" when nothing is shown; otherwise the export dialog (Excel or CSV) for the shown rows. |
| T-702 | Seven columns: Teacher name, Date (yyyy-MM-dd), Student / subject, Hours, Total pay (2 decimals), Source, Status; rows by teacher name then date. Excel: one sheet "Detail", `<base>.xlsx`; CSV: comma + CRLF, `<base>_table.csv`; base `timesheet_export_<start>_to_<end>` or `_<status>`, then `_<today>`. |

## T-8xx — switch

| ID | Flutter behaviour |
|---|---|
| T-801 | Flutter web, admin named by the switch (`mode` all, or allowlist with the uid): case 7 shows the Next page in the content area with the real sidebar. Missing doc / off / unknown mode / any error / non-admin / phones: Flutter screen. |
| T-802 | The Next page sends a direct visit to `/app/`, checks sign-in, admin role and the switch (fails closed) and follows the Flutter app's language. |
