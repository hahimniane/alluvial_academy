# Student Progress — Flutter inventory

Source: `lib/features/student/screens/student_progress_screen.dart` (`StudentProgressScreen`, dashboard case 25).
Next route: `/admin/student-progress` (embedded, `?embed=1`), switch `settings/admin_student_progress_web_cutover`.
Next port: `apps/web/src/components/admin-embed/student-progress/StudentProgressAdmin.tsx`, rules in `apps/web/src/lib/adminStudentProgress.ts`.

**Who reaches index 25:** only the student sidebar has it ("Progress", Learning section). No admin, teacher or parent menu leads to index 25 on the web dashboard. The case is opened with no arguments, so the screen shows the signed-in account's own report. Phones reach the same screen from the student "More" sheet (unchanged, phones keep Flutter).

| ID | Flutter behaviour (web) |
|---|---|
| P-1 | Who: the signed-in account (`UserRoleService.getCurrentUserId()`, i.e. the auth uid); name = `first_name last_name` from the user record, else "Student". |
| P-2 | While the profile resolves: full-page spinner. No uid: "Unable to load student profile." |
| P-3 | Header card (dark-blue gradient): "Progress", "Attendance and punctuality insights for {name}." |
| P-4 | Period toggle "Weekly" / "Monthly" (hardcoded English). Default **Monthly**. Picking the other period reloads (no force refresh); picking the selected one does nothing. |
| P-5 | Data: callable `getStudentAttendanceReport` `{studentId, periodType, forceRefresh}` (no referenceDate → current period). Any failure or `success != true` → no report. |
| P-6 | Loading: white card with a spinner, below the toggle. |
| P-7 | No report: card with insights icon, "No attendance analytics yet", "Attendance insights will appear once your class attendance is tracked." |
| P-8 | Mapping error: red-bordered card "Failed to load attendance analytics: {error}". |
| P-9 | Numbers: metrics as ints/doubles; missing rates fall back to attended/scheduled, on-time/attended, late/attended; all rates clamped 0–1. |
| P-10 | Top tiles, in order: "Your class time" = hours with 1 decimal + " h", helper Weekly/Monthly (purple); "Attendance" = rate %, helper "{attended}/{scheduled} classes" (blue); "On Time" = punctuality %, helper "{onTime}/{attended} attended" (green). Three across; one column under 300 px. |
| P-11 | "Class by class": one row per `shift_breakdown` entry, newest first (undated last). Empty: "No class history in this period yet." |
| P-12 | Row status: cancelled (`cancelled` or status cancelled) → Cancelled; attended → Attended / Late (if `late`); else joined at all (presence > 0, join events > 0 or a join offset) → Left early; else Missed. Dot, pill colours per status. |
| P-13 | Row text: subject or "Class"; second line "EEE, MMM d · h:mm a" then detail ("Joined", "Joined N min late/early", "Joined on time", "Joined N min, left early" (min 1), "Did not join", nothing for cancelled), joined by " · ". |
| P-14 | Tapping a row opens a bottom sheet: title, "EEEE, MMMM d · start – end", tiles First joined / Last left / Time in class / Time with teacher / Times joined / Teacher present (Yes/No), "Sessions" list "join → leave" + minutes, "This student never joined this class." when none, "Left and rejoined once / N times" under several. Minutes: "N min", "H h", "H h M min". |
| P-15 | "Class Status Breakdown": On time, Late, Absent, Attended (counts from metrics). |
| P-16 | "Additional Information" rows in order: Arrived before start (classes), Joined before start (events), Student present / teacher absent, Average join offset ("x.x min"), Presence coverage %, Teacher overlap %, Total presence minutes (1 decimal), Teacher overlap minutes (1 decimal), Late rate %. |
| P-17 | Pull-to-refresh reloads with `forceRefresh: true` (touch drag only). |
| P-18 | French: only "Your class time" (Votre temps de classe), "Attendance" (Présence), the tile helper Weekly/Monthly (Hebdomadaire/Mensuel) and "{hours} h" come from app_fr.arb; everything else stays English. Dates are US English (no Intl default locale). |
| P-19 | Access: admins only get the Next page, and only when the switch names them; everyone else keeps Flutter. |
