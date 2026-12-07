# Class Presence (No-Show Alerts) — Flutter inventory

Flutter: `NoShowAlertsScreen` (`lib/features/no_show/screens/no_show_alerts_screen.dart`), `NoShowService`, `NoShowReport`, `ReviewDialog` (`lib/core/widgets/review_dialog.dart`), `ConnectionOverviewCard(filling: true)` and `PresenceReportService` (`lib/core/widgets/connection_report_card.dart`, `lib/core/services/presence_report_service.dart`). Dashboard case 32.

Next: `/admin/no-show-alerts/?embed=1`, switch `settings/admin_no_show_alerts_web_cutover`. Pure logic in `apps/web/src/lib/adminNoShow.ts` (tests: `adminNoShow.test.ts`), IO in `apps/web/src/components/admin-embed/no-show/noShowIo.ts`.

Data touched — reads: `no_show_reports`, `class_attendance_alerts`, `teaching_shifts`, `teaching_shifts_archive`, `livekit_sessions`, `users`; writes: review fields on the alert's own doc; callables: `getPresenceOverview`, `reviewPresenceDrop`. Nothing about classes, shifts or Zoom is changed.

## N-1xx — shell, loading, month picker

| ID | Flutter behaviour |
|---|---|
| N-101 | App bar title "Class Presence"; refresh button (tooltip "Refresh"), disabled while loading; reloads the alerts view (current month choice kept). |
| N-102 | View switcher under the app bar: "Did not show up" / "Dropped out"; selected tab blue, bold, 2.5px underline. Switching keeps the alerts state; the dropped-out view starts fresh each time it is opened. |
| N-103 | Latest load: `no_show_reports` orderBy `createdAt` desc limit 120 and `class_attendance_alerts` orderBy `first_detected_at` desc limit 120, merged, sorted by `when` (timestamp ?? createdAt; alerts: first_detected_at ?? last_alert_at ?? updated_at) newest first, undated last, first 120 kept. |
| N-104 | Month load: both collections `>= month start` and `< next month start` (local), no cap, same sort. |
| N-105 | While loading: full-page spinner (band, filters and list hidden). |
| N-106 | Load error: red error icon, "Couldn't load no-show alerts", outlined "Retry". |
| N-107 | Background people load (only while the teacher list is empty): `users` `user_type == role && is_active` (falls back to no `is_active` when empty or failing) plus `secondary_roles array-contains role && is_active` (same fallback); deduped; sorted by lower-cased "first last". Teachers and students. |
| N-108 | Background history (latest view only): the same two queries at limit 500, merged; replaces the list but keeps detail already measured and keeps a local review newer than the stored one. |
| N-109 | Background enrichment of the loaded rows: shift meta from `teaching_shifts` (documentId `in`, chunks of 10), missing ids from `teaching_shifts_archive` (errors ignored); sessions from `livekit_sessions` `shift_id in` chunks of 10. `enriching` flag on while it runs (only when there are rows). |
| N-110 | Enrichment per row: class start/end from the shift (else the alert's); "detected after" = alert's own minutes or minutes from start to `when` (never negative); teacher = shift teacher id/name (else alert teacher id, name from alert or the class name's first " - " part); students = shift `student_ids`/`student_names` paired by index (else alert names, no ids). |
| N-111 | Presence per person: sessions matched by user id, or (no id) by role (`teacher`; `student`/`participant`); windows from `presence_windows` (join/leave, leave fallback to session `left_at` when later) or `joined_at`/`left_at`; open windows run to now; clipped to the class; overlapping/touching windows merged; minutes = seconds ÷ 60 rounded **up**; join offset = first join − class start in whole minutes (truncated); join count = `join_count` or number of windows. |
| N-112 | A newer load (refresh/month change) discards the answers of every older background pass. |
| N-113 | Month picker button (tooltip "Month"): "Latest" or "December 2026"-style label, blue when a month is chosen; menu "Latest", divider, the last 12 months newest first. |
| N-114 | Choosing a month (different from the current) reloads; a past month resets non-custom date filters to "All dates". Choosing "Latest" keeps the filters. |

## N-2xx — filters, search, patterns band

| ID | Flutter behaviour |
|---|---|
| N-201 | Search box (hint "Search teacher, reporter, or class"). A row matches when a loaded teacher/student matching the query (AppSearch over names both orders, email, phones, id/student code/kiosk code) is its teacher id, reporter or a student presence; otherwise AppSearch over teacher/reporter/student names, reviewer email, ids (report, shift, reporter, teacher, reviewer, student presences) and the class name. |
| N-202 | "Filters"/"Hide" toggle button for the advanced panel; blue when an advanced filter is active (teacher, student, attendance, or a custom date range). |
| N-203 | "All" chip: selected when no filter is on; resets type, status, date, attendance, teacher, student, from/to (search and month untouched). |
| N-204 | Type chips "Teacher no-show" / "Student no-show" (set, not toggle). |
| N-205 | Status chips "Needs review" / "Reviewed" (toggle back to all). |
| N-206 | Date chips "All dates" always; "Today", "Last 7 days", "Last 30 days" only on the latest view (inclusive local days). |
| N-207 | Advanced: teacher and student picker buttons (label, "All" or the person's name/email, clear ×); open only when the list is loaded. |
| N-208 | Picker dialog: title "Select Teacher"/"Select Student", search (AppSearch), rows with initial avatar (blue when selected), name or email, students show "ID: code" in green, email; check on the selected; tap picks and closes; "No users found"; Cancel. |
| N-209 | From/To date buttons ("From"/"To" or "Dec 6"); picker bounded 1 Jan 2024 – now + 30 days; initial from ?? today / to ?? from ?? today; picking sets range custom and keeps from ≤ to. |
| N-210 | Attendance chips: "All attendance", "Never joined" (any target never joined), "Joined late" (offset > 0), "Had presence" (> 0 min). Targets: teacher only for the teacher type; the picked student; all students for the student type; otherwise the alert's relevant people. |
| N-211 | While enriching, rows with no measurement yet pass the teacher/student/attendance filters. |
| N-212 | Date range filter compares the row's `when` with start-of-from / end-of-to (local). Rows with no date are hidden once a range is set. |
| N-213 | Patterns band over the filtered rows: Total, Teacher no-shows, Student no-shows, Needs review (tinted metric chips); "Most no-shows: Name n  ·  Name n" for the top 3 teachers with teacher no-shows (grouped by teacher id, else name; ranked by teacher no-shows then total); small spinner while enriching. |
| N-214 | Empty list: calendar icon + "No no-show alerts". |

## N-3xx — alert card, copy, review

| ID | Flutter behaviour |
|---|---|
| N-301 | Card header: tinted icon (red teacher / amber student), class name (2 lines), "MMM d, yyyy · h:mm a" of `when`, status badge "Reviewed" (green) / "Needs review" (amber). |
| N-302 | Pills "Teacher no-show"/"Student no-show"; tags "Reported by {name}", "Teacher: {name}". |
| N-303 | Tags "Scheduled: {start}-{end time}" and "Flagged after {n} min" when known. |
| N-304 | Presence rows: teacher (if measured) then students (only the picked student when one is picked): "Teacher: name"/"Student: name" (role label when nameless) and "Joined 9:05 AM · 5 min late · Present 25 min" / "No join recorded · Present 0 min" ("min early", "On time"). |
| N-305 | Review details (reviewed rows): "Reviewed by {name or email or uid}", action labels (stored keys re-read in the reader's language, stored label as fallback), "Note: …" box (3 lines). |
| N-306 | "Copy summary": clipboard text (Class / Alert / Scheduled / Detected / Teacher / Student lines / Status / Reviewed by / Actions / Note), green floating snackbar "No-show summary copied". |
| N-307 | "Mark reviewed" (unreviewed only; spinner and disabled while saving) opens the review dialog with the class name as subject. |
| N-308 | Review dialog: title "Review no-show alert", close ×, subject, "Actions taken" — ten toggle chips with icons (keys `contacted_teacher`, `contacted_student_parent`, `confirmed_teacher_late`, `confirmed_student_late`, `excused_absence`, `rescheduled_class`, `technical_issue_followup`, `payroll_billing_followup`, `escalated_to_admin`, `false_alarm`), note field "Other action or note" (hint), Cancel, "Submit review" enabled only with an action or a note. |
| N-309 | Saving: `update()` on the alert's own collection doc: `status: 'reviewed'`, `reviewed_at: serverTimestamp`, `review_actions`, `review_action_labels` (trimmed, empties dropped), `reviewed_by` (uid), `reviewed_by_name`, `reviewed_by_email` (from the users doc: display_name / first+last / name, email / personal_email, falling back to the auth profile, name finally the email or uid), `review_note` or delete it when empty. |
| N-310 | After saving the row shows as reviewed locally (no reload); failure: red snackbar with the error. |
| N-311 | Pull-to-refresh on the list reloads (same as the app bar refresh). |

## N-4xx — "Dropped out" view

| ID | Flutter behaviour |
|---|---|
| N-401 | Header: tethering icon, "Teacher connections", Week/Month segmented toggle — "This week"/"This month" on the current period, "Weekly"/"Monthly" on a past one; changing it resets to the current period and reloads. |
| N-402 | Period row: ‹ previous (tooltip "Previous week"/"Previous month"), label ("Nov 30 – Dec 6" / "December 2026", read in UTC), › next (disabled on the current period); both disabled while loading. Subtitle "Who is dropping out of class, and how much lesson time it costs." |
| N-403 | Period start in UTC: Monday of the week / first of the month, stepped back; calls `getPresenceOverview {periodType, referenceDate: start + 12h as UTC ISO}`. Any failure or odd shape reads as nobody. |
| N-404 | Loading spinner; "No connection problems recorded for this period." when nobody had a drop. |
| N-405 | Scoreboard (teachers with drops): Teachers affected, Times dropped, Lesson time lost (formatDuration), Never got back. |
| N-406 | Search (hint "Search by teacher, class or student", clear ×): teacher name (or uid), any class name or student, case-insensitive. |
| N-407 | Staff picker (shown when the teacher+admin list loaded): "Select Teacher" or the picked name; "Everyone" clears; shared EmployeeSelectionDialog (first+last name, initial of first name, "ID:" for students, "No users found"). |
| N-408 | Filter chips with counts: Everyone (n), Never got back, Left a student waiting, Needs review, More than once (≥ 2 drops); zero-count chips disabled except Everyone. |
| N-409 | List of teachers with drops, unfiltered by any cap: name (or uid), "{n} classes" (+ " · did not get back into {n}"), drops, time lost, chevron. "Nobody matches “{query}”." when the filters leave nobody. |
| N-410 | Tap opens the teacher's classes dialog: name, "{n} classes · {drops} times dropped · {time}", close ×; each class: "Mon 30 Nov, 9:05 am", "{n} drop(s) · {time}", review badge, "Class ran 9:00 am – 10:00 am", class name, "With A and B" / "A, B and N more", spell lines ("9:14 am — back after 1m 15s" / "did not get back in" / "— our side"), "{students} was left waiting" (amber) or "nobody was left in the room". |
| N-411 | Platform note in the dialog: "A further {n} interruption(s) came from the classroom system itself…" (`by_cause.platform` + `by_cause.simultaneous` drops). |
| N-412 | "Mark reviewed" per class (with a shift id) → same review dialog (subject "when · class") → `reviewPresenceDrop {shiftId, reviewerName: auth displayName trimmed, actions, actionLabels, note}`; shows the verdict in place (reviewer, labels or keys as chips, note); red snackbar on failure. |
| N-413 | A stored verdict (`review.status == 'reviewed'`) shows the same way. |
