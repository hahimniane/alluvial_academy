# Student Attendance — Flutter inventory

Source: `lib/features/student/screens/admin_student_attendance_screen.dart` (`AdminStudentAttendanceScreen`, dashboard case 34), service `lib/features/student/services/admin_student_attendance_service.dart`, model `lib/features/student/models/student_attendance_overview.dart`.
Who reaches case 34: only the admin sidebar (People → Student Attendance). Teachers, parents and students have no item for it.
Next route: `/admin/student-attendance` (embedded, `?embed=1`), switch `settings/admin_student_attendance_web_cutover`.
Next port: `apps/web/src/components/admin-embed/student-attendance/StudentAttendanceAdmin.tsx`, rules in `apps/web/src/lib/adminStudentAttendance.ts`.

| ID | Flutter behaviour (web) |
|---|---|
| A-1 | Data: callable `getAdminStudentAttendanceOverview` with `{periodType: 'weekly'\|'monthly', referenceDate: <UTC ISO>, forceRefresh}`. The server reads cached `student_attendance_reports` (current version) for the period, generating them on a cache miss or a forced refresh; every count is the server's. |
| A-2 | Opens on **Weekly**, reference date = now. |
| A-3 | Header: title "Student attendance & class time", subtitle; Weekly / Monthly tonal buttons (selected = blue), refresh icon (tooltip "Refresh attendance"). Header stacks under 760 px of content. |
| A-4 | Picking the other period resets the reference date to now and reloads; picking the current one does nothing. |
| A-5 | Refresh icon reloads with `forceRefresh: true`. |
| A-6 | Period row: previous / next chevrons (tooltips "Previous period" / "Next period") and the label between them. Previous = 7 days back, or the 1st of the previous local month. |
| A-7 | Next is disabled once the next week would pass now (weekly) or the reference month is the current month (monthly). |
| A-8 | Label: `MMM d, yyyy – MMM d, yyyy` from the answer's `period_start` and `period_end − 1 day`, both in local time (west of UTC both read a day earlier, since the server's periods start at UTC midnight). Empty until the first answer; while a new period loads it keeps the previous label. Month names follow the app language. |
| A-9 | While loading: spinner below the header. |
| A-10 | Error (any failed call): icon, "Could not load student attendance. Please try again.", **Retry** (reloads without forcing). |
| A-11 | Four summary cards from the totals: Class time (`(minutes/60).toStringAsFixed(1)` + " h"), Attended, Missed, Late. 4 / 2 / 1 columns at ≥960 / ≥520 / smaller. |
| A-12 | "{count} students tracked" counts every student in the answer (not the filtered list). |
| A-13 | Search box (330 px; full width under 640 px): AppSearch over name, e-mail, phone, id. The text is kept across period changes. |
| A-14 | Student cards in the server's order (most class time first, then name): avatar initial, name, e-mail if any; metrics Class time, Attended, Missed, Late, Attendance (`round(rate × 100)%`). Card stacks under 760 px. |
| A-15 | No student after filtering (or none at all): "No attendance data yet" + "Attendance will appear after scheduled classes have been processed." |
| A-16 | Pull-to-refresh (touch only) reloads with force. |
| A-17 | French: every text above comes from `app_fr.arb` (`studentAttendance*`, `commonRetry`). |
| A-18 | Access: admins on web only get the Next page, and only when the switch names them; everyone else, and phones, keep Flutter. |
