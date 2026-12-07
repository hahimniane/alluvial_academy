# Class Recordings — Flutter inventory

Source: `lib/features/recordings/screens/class_recordings_screen.dart` (`ClassRecordingsScreen`, dashboard case 26), service `lib/features/recordings/services/class_recording_service.dart`, player `lib/features/surah_podcast/widgets/video_player_widget.dart`.
Who reaches case 26: admins (Communication → Recordings), teachers and students (their Recordings items), and the screen is also pushed from the teacher home, student classes, Classes/Zoom screens and the parent layout. Only case 26 inside the dashboard is switched, and only for admins: every other role and every other entry keeps Flutter.
Next route: `/admin/recordings` (embedded, `?embed=1`), switch `settings/admin_class_recordings_web_cutover`.
Next port: `apps/web/src/components/admin-embed/recordings/ClassRecordingsAdmin.tsx`; the admin-only Teachers level in `apps/web/src/lib/adminRecordings.ts`; the levels below it reuse the parent area's port of the same screen (`apps/web/src/lib/parentRecordings.ts`, `ParentRecordingsPage.tsx`, `ParentRecordingPlayer.tsx`). How recordings are produced (LiveKit egress) is untouched.

| ID | Flutter behaviour (web) |
|---|---|
| R-1 | List: callable `listClassRecordings` with `{limit: 200, activeRole: <active role>}` (the server caps it at 100, newest first; failed and expired recordings are left out). Items without an id or a file path are dropped. |
| R-2 | Names: `users` read by document id, ten at a time, for every teacher and student id; name = first + last, else name/displayName, else e-mail, else the id; also indexed by uid/auth ids for search. |
| R-3 | Loading: blue spinner on the whole page. |
| R-4 | Error: card with the callable's message (or "Failed to load recordings") and **Try Again** (localized). |
| R-5 | Levels for an admin answer (`role` admin/super_admin): Teachers → Students → Dates → Shifts → Fragments. |
| R-6 | Header: back arrow when a level is chosen, title and subtitle per level ("Teachers / N teachers", "Students / N students", "Dates / N dates with recordings", "Shifts / N shifts on this date", class name / "N fragments · date"), refresh icon. |
| R-7 | Refresh reloads everything and returns to the first level, clearing the search, the player and cached links. |
| R-8 | Search bar (not on Fragments, not when there are no recordings) with the level's hint: "Search teacher...", "Search student...", "Search date...", "Search class or subject...". Picking a card or going back clears the query. |
| R-9 | Teachers: grouped by teacher id, else "name:<stored name>", else "unknown_teacher"; card = name, "N students · M recordings", "Latest: MMM d, yyyy"; newest first, undated last, then name. Search: name, e-mail, phone, id. Empty: "No teachers found / Try a different search term." |
| R-10 | Students (of the chosen teacher): one card per student id (a recording with none goes under "Unknown Student"), "N recordings", "Latest: …"; same sort; search name/e-mail/phone/id. Empty: "No students found". |
| R-11 | Dates: one card per local day "EEEE, MMM d, yyyy" (or "Unknown date"), "N recordings", newest first; search matches the long or short date. Empty: "No recording dates found". |
| R-12 | Shifts: one card per shift id (or per recording without one), class name (else "Class Recording"), "N fragments · Ready: K · subject", date-time; search teacher name/e-mail/phone, class/teacher id, class name, subject. Empty: "No shifts found". |
| R-13 | Fragments: summary card (class name, "N fragments", "K ready", subject, date-time), then one card per fragment oldest first: number, "Fragment n" / "Full Recording", date-time, status chip (Ready / Processing / Failed / raw status), retention chip ("Auto-deletes in …" · date, colour by time left), error text if any. |
| R-14 | Play button: "Play Recording" when playable, "Processing..." / "Not Ready Yet" disabled otherwise, "Loading..." while the link is fetched. |
| R-15 | Playback: callable `getClassRecordingPlaybackUrl` `{recordingId, activeRole}` → short-lived signed URL of the stored file; cached per recording for the page's life; failure → red snackbar with the message. No download control. |
| R-16 | Player: in-card video with ±10 s, seek bar, times, full screen; "Close Player" folds it; one player open at a time. |
| R-17 | No recordings at all: "No recordings yet / Class recordings will appear here after sessions are recorded." Shift gone after a reload: "Shift not found / Refresh and try again." |
| R-18 | Texts are hard-coded English in Flutter except **Try Again**. |
| R-19 | Access: admins on web only get the Next page, and only when the switch names them; everyone else, and phones, keep Flutter. |
