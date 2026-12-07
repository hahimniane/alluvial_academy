# Admin Teacher Applicants — Flutter inventory

Source: `lib/features/teacher_applications/screens/teacher_application_management_screen.dart`
and its model `lib/features/website/models/teacher_application.dart`.
New screen: `apps/web/src/components/TeacherApplicantsAdmin.tsx` + `apps/web/src/lib/teacherApplicants.ts`.

| ID | Feature (Flutter today) |
|---|---|
| TA-001 | Access: admin or super_admin (current role or any available role); others see "Access Restricted" |
| TA-002 | Live list of every `teacher_applications` doc, `orderBy(submitted_at desc)`, no limit; updates without refresh |
| TA-003 | Field mapping: snake_case first, camelCase fallback; status defaults to `pending`; submitted date Timestamp or ISO string, unreadable → now |
| TA-004 | Loading spinner while the first snapshot loads |
| TA-005 | Header: icon, "Teacher Applicants", "N total applications" (all docs, not the filtered count) |
| TA-010 | Status chips All / Pending / Reviewed / Approved / Rejected; Pending selected by default; case-insensitive match |
| TA-011 | Changing the filter clears the selection |
| TA-020 | Date range picker (2020 → today) filters by submitted date; shows "MMM d - MMM d" |
| TA-021 | "Clear" next to the picker removes the range |
| TA-025 | Empty state "No Applications Found" |
| TA-026 | Grid columns: checkbox, Name, Programs, Languages, Location, Status, Submitted (MMM d, yyyy), Actions |
| TA-030 | Status pill colours: pending orange, reviewed blue, approved green, rejected red, other grey |
| TA-031 | Row menu: Mark As Reviewed / Approve / Reject / Mark As Pending → `update({status, reviewed_by: uid, reviewed_at: serverTimestamp})` |
| TA-032 | Success message "Status updated to X" (green); failure "Error updating status" (red); signed out → "You must be logged in" |
| TA-040 | Row checkboxes + header select-all (selects every visible row) |
| TA-041 | With a selection, "Mark As Reviewed" button marks each selected row Reviewed (same write), then clears the selection |
| TA-050 | Export button → dialog with Excel (.xlsx) and CSV (.csv); rows = filtered list; headers ID, Name, Email, Phone, Location, Nationality, Programs, Languages, Status, Submitted At (yyyy-MM-dd HH:mm:ss); file `teacher_applications_yyyyMMdd`; empty list → "No data found to export" |
| TA-060 | Eye button → Application Details dialog with close (X) and Close buttons |
| TA-061 | Personal Info: Name, Email, Phone, Location, Nationality, Gender, Status (current status) |
| TA-062 | Teaching Program: Programs, English Subjects (only when non-empty), Languages |
| TA-071 | Islamic Studies section only when programs contain `islamic_studies`; Tajwid / Quran Memorization / Arabic rows only when the field exists |
| TA-072 | Experience & Commitment: Time Discipline, Schedule Balance, Electricity Access, Teaching Comfort, Start Date |
| TA-073 | Technical: Device, Internet |
| TA-074 | Motivation: interest reason in a boxed paragraph |
| TA-090 | Phones (native app) keep the Flutter screen |
