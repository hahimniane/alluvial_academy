# Admin Classes — Flutter inventory

Inventory of the live Flutter UI behind the admin sidebar item **Classes** ("Cours"), dashboard case 12, as an admin sees it, taken before the Next.js migration. Labels are the English text with the French in parentheses. "hardcoded" means an English literal with no French version. **[junk]** means the l10n key name is shown as the label.

## Flutter files

- `lib/features/zoom/screens/zoom_screen.dart` (`ZoomScreen`): the whole screen, its filter dialog, the class card, the presence row and the participants dialog.
- `lib/features/zoom/widgets/admin_class_roster_contacts.dart` and `lib/features/zoom/services/class_roster_contact_service.dart`: each student's ID and parents' phones.
- `lib/features/shift_management/services/shift_service.dart`: `getAllShifts()` (admin stream), `getStudentShifts`, `getTeacherShifts`, `getAvailableTeachers()`.
- `lib/features/shift_management/models/teaching_shift.dart`: `TeachingShift.fromFirestore`, `hasVideoCall`, `usesZoom`, `usesLiveKit`, `displayName`, `effectiveSubjectDisplayName`.
- `lib/core/services/class_video_service.dart` (exported as `video_call_service.dart`): `canJoinClass`, `joinClass`, `copyJoinLink`, `getRoomPresence`.
- `lib/features/livekit/services/livekit_service.dart`: `LiveKitService.getRoomPresence` (wraps the above).
- `lib/features/shift_management/widgets/create_shift_dialog.dart`: only `EmployeeSelectionDialog` (the teacher picker). The screen has no create-class button.
- `lib/features/recordings/screens/class_recordings_screen.dart`: pushed by the app bar button.
- Server: callables `getRealtimeKitRoomPresence` (presence), `getZoomJoinInfo` / `getRealtimeKitJoinToken` (join), all unchanged.

## Entry points and roles

- E-1: Dashboard case 12, sidebar item "Classes" for admins, teachers and students (`sidebar_config.dart`).
- E-2: The role is the active role (`UserRoleService.getCurrentUserRole`). Admin / super_admin: every teaching class (`getAllShifts()`). Teacher: own classes. Student: own classes, title "My Classes". Other roles: empty list.
- E-3: A role switch clears the dashboard's screen cache, so the screen is rebuilt for the new role.
- E-4: Only teaching classes are listed (leader duty, meeting and training shifts are dropped).

## Screen (S)

- S-1: App bar, white, title "Classes" ("Cours") 20 px semibold.
- S-2: App bar action: icon button "Class Recordings" (hardcoded tooltip) → pushes `ClassRecordingsScreen` full screen.
- S-3: Loading: centred spinner until the role and first snapshot arrive.
- S-4: Stream error: centred text "Unable To Load Classes NMessage" ("Impossible de charger les classes NMessage") **[junk]**.
- S-5: Not signed in: "Please Sign In To View Your" **[junk]** (unreachable for a signed-in dashboard).
- S-6: Window: classes that have not ended (`shift_end > now`) and start within 365 days. Classes that ended are never listed.
- S-7: The clock ticks every 10 seconds (rebuild), only while the app is visible (stops when the tab is hidden).
- S-8: Data is live (Firestore snapshot stream of the whole `teaching_shifts` collection for admins).

## Search and filters (F) — admins only

- F-1: Search field, hint "Search Classes Teacher Student Subject" ("Classes de recherche Enseignant Sujet étudiant") **[junk]**, search icon, clear (X) button "Clear Search" when not empty. Filters as you type.
- F-2: Search matches (lower-case, trimmed, contains) the class display name, teacher name, student names, cached subject name, effective subject name and the class id.
- F-3: "Filters" button ("Filtres"); with N active filters "Filters (N)" ("Filtres (N)"). Search does not count.
- F-4: "Clear" ("Effacer") text button when search or any filter is active: clears search and filters.
- F-5: Results line: "N results" / "1 result" ("N résultats" / "1 résultat"), or "0 Results" ("0 Résultats") when empty.
- F-6: Filter dialog (not dismissible by tapping outside), max 560 px wide: title "Filters", "Clear" (resets the dialog's own values), close (X) "Close".
- F-7: "Time" ("Heure du cours") chips, in order: All (Tous), Joinable (Disponibles), Active (Actifs), Upcoming (À venir), Past (Passés). Default **Active**.
  - All: no filter. Joinable: in the join window and has students. Active: started and not ended. Upcoming: not started. Past: ended — always empty because of S-6.
- F-8: "Date Range" ("Gamme de dates"): "Any" ("Tous") or "start → end" (Material short dates), "Select" ("Sélectionner") opens Material's date range picker (last 365 days to next 730 days). Range matches classes starting on those local days.
- F-9: "Teacher" ("Professeur"): a picker field showing "Any" or "First Last"; tap loads `getAvailableTeachers()` (spinner in the field) and opens `EmployeeSelectionDialog` "Select Teacher" ("Sélectionner l'enseignant") with search; picking one closes it. X "Clear Teacher Filter" clears. Matches the class teacher id against the teacher's id or email, else the class teacher name contains "First Last".
- F-10: "Subject" ("Matière") text field, hint "Filter By Subject" ("Filtrer par sujet"): the cached subject name (or the effective name when it is blank) contains the text.
- F-11: Footer "Cancel" ("Annuler") and "Apply" ("Appliquer", blue). Apply sets all values; an empty subject is no filter.

## List (L)

- L-1: Order: joinable classes first; then classes not ended; then by start, soonest first. Classes with the same start keep the stream's order after Dart's sort.
- L-2: Header card: video icon, "Your classes" ("Vos cours"), "Join your classes directly in the app. The Join button becomes active 10 minutes before the class starts." (French from the ARB).
- L-3: Date sections (hardcoded English titles): "Today", "Tomorrow", "This Week" (before today + 7 days, including a class that started on an earlier day and is still on), "Upcoming".
- L-4: Empty, no search/filter active: card "No active classes right now" / "Switch the Time filter to Upcoming or All to browse other classes." (French from the ARB), no button.
- L-5: Empty with search/filters: "No classes match your filters" / "Try adjusting your filters or clearing them." when the window has classes, else "No classes found" / "Try clearing filters or coming back later."; button "Clear Filters" ("Effacer les filtres").

## Class card (C)

- C-1: Left icon: green play (joinable), amber warning (no students and not ended), grey clock (otherwise).
- C-2: Teacher name, or "No teacher assigned" (hardcoded).
- C-3: "Beta" ("Bêta") badge when the class's provider is LiveKit.
- C-4: Admin, Zoom class: badge "Bot N" with tooltip "Hub controller bot N" (hardcoded) — the hub lane hash of the teacher id, two lanes.
- C-5: Subject line (book icon): effective subject name.
- C-6: Students line (people icon): "No students" (hardcoded), one name, two names, or "A, B +N".
- C-7: Admin, class names any student: roster block (R).
- C-8: Time line (clock icon): "Today" / "Tomorrow" (hardcoded; "tomorrow" is today's day + 1 in the same month) or `MMM d` (English), then start – end in the Material time format (English "9:05 AM", French "09:05").
- C-9: No students and not ended: "Meeting Is Not Ready Yet Contact" ("La réunion n'est pas encore prête Contact") **[junk]** in amber.
- C-10: Admin, Zoom or LiveKit class in its join window: presence row (P).
- C-11: Copy button (link icon), tooltip "Copy Class Link" ("Copier le lien de classe"): copies the guest link (the Flutter page address with only `?guestShift=<id>`) and shows "Guest Class Link Copied" ("Lien de classe invité copié").
- C-12: Join button (provider icon) with label:
  - "Join" ("Rejoindre"), blue — has students and within 10 minutes before start to 10 minutes after end;
  - "Meeting not ready" ("Réunion pas prête"), slate — no students, in the window: tap shows "This Class Does Not Have A" ("Cette classe n'a pas de") **[junk]**;
  - "Join (2h 5m)" ("Rejoindre (…)"), disabled — before the window (time text hardcoded English: "45m", "2h", "2h 5m", "1 day", "2 days 3h");
  - "Ended" ("Terminé"), disabled.
- C-13: Join runs `VideoCallService.joinClass(context, shift, isTeacher: true)`: role check, "Connecting to class" loading dialog, `getZoomJoinInfo` (Zoom; reconnecting waiting room when the hub is coming back) or `getRealtimeKitJoinToken`, then pushes `ZoomMeetingScreen` / `RealtimeKitMeetingScreen` full screen in the same tab; errors as red snackbars.
- C-14: Window narrower than 430 px: copy and join stacked as 36 px icon buttons (join label as tooltip).

## Presence row (P) — admins

- P-1: Asked once per class when the row first shows (`getRealtimeKitRoomPresence`); the first 25 rows (in list order) are asked again every 10 seconds.
- P-2: While asking: "Checking who’s in the room…" (English in both) + refresh.
- P-3: Error: "Unable to load participants" (English in both) and the error text ("<code>: <message>") + refresh.
- P-4: Answer: "In class now: N" ("En classe maintenant : N"); subtitle "Available when the class is joinable" when the answer is not marked in the join window, "No one has joined yet" when 0, else up to three "Role: Name" then "+N".
- P-5: N > 0: the row and a "View" ("Voir") button open the participants dialog; refresh icon "Refresh" ("Actualiser").
- P-6: Participants dialog: "Participants (N)", each participant (name or identity) with an icon and role (Teacher / Student / Administrator, or the raw role), or "No One Is In The Room" ("Personne n'est dans la chambre") **[junk]**; "Close".

## Roster block (R) — admins

- R-1: Spinner while loading; "Contact details unavailable" ("Coordonnées indisponibles") on failure or no students.
- R-2: Per student: name (or "Unknown Student"), "Student ID: X" ("ID élève : X", or "N/A" / "Sans objet").
- R-3: Parents from `guardian_ids` / `guardianIds` / `guardian_id` / `guardianId` / `parent_id` / `parentId`, else users whose `children_ids` / `childrenIds` contain the student; sorted by name.
- R-4: Per parent: "Parent: Name" and "Phone: …" or "No phone number" (amber). No parent: "No parent linked" (italic amber). A failed lookup adds "Contact details unavailable".

## Writes

- W-1: The screen itself writes nothing. Joining writes only through the join callables (server side), unchanged.
