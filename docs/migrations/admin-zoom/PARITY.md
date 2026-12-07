# Admin Classes — parity

IDs refer to [INVENTORY.md](INVENTORY.md).

| Screen | Next route | Switch doc |
|---|---|---|
| Classes (dashboard case 12, `ZoomScreen`) | `/admin/classes/?embed=1` inside the Flutter content area | `settings/admin_zoom_web_cutover` |

Flutter entry: `AdminZoomEntry` (case 12). Web + active role admin + switch on
→ `AdminZoomWebFrame`; anything else → `ZoomScreen`, unchanged. Teachers and
students reaching case 12, admins who switched to another role, and every
native build keep `ZoomScreen`. A role switch clears the dashboard's screen
cache (E-3), so the decision is made again for the new role.

## How the work is split

- **Native in Next**: the list (window, search, filters, sort, sections), the
  cards, the roster block, the presence row and participants dialog, the copy
  link, the filter dialog itself. Pure logic in `apps/web/src/lib/adminClasses.ts`
  (tests in `apps/web/src/lib/__tests__/adminClasses.test.ts`), reads in
  `apps/web/src/lib/adminClassesData.ts`, words in
  `apps/web/src/lib/adminClassesText.ts`.
- **Runs the Flutter code, in the Flutter frame** (`postMessage`,
  `source: alluwal-admin-classes`):
  - `join` → `VideoCallService.joinClass(context, shift, isTeacher: true)` on the
    class read from Firestore by id. Same role check, loading dialog,
    callables, reconnecting waiting room, snackbars, and the same full-screen
    `ZoomMeetingScreen` / `RealtimeKitMeetingScreen` route in the same tab.
  - `openRecordings` → pushes `ClassRecordingsScreen`, as the app bar did.
  - `pickTeacher` → `ShiftService.getAvailableTeachers()` + `EmployeeSelectionDialog`.
  - `pickDateRange` → `showDateRangePicker` with the same bounds; the label
    ("start → end") is formatted by Flutter's `MaterialLocalizations`.
- While a Flutter dialog, picker or class is on top, the iframe takes no
  clicks (`pointer-events: none`, the fix from the Audits move).

### Joining from inside the iframe

The class is never opened inside the iframe, so the iframe needs no
`allow="camera; microphone; …"` and COEP `credentialless` on
`/admin/classes/` cannot affect Zoom or RealtimeKit: the join runs in the
Flutter document, exactly as today. `admin_web_page_frame_web.dart` is not
changed.

## Counts

| | IDs |
|---|---|
| Same, native | 47 |
| Same, Flutter code in the frame | 4 |
| Differs on purpose | 2 (+ icons, not an ID) |
| Untested | 0 |
| Total | 53 |

## Same, native

E-1 to E-4 (the decision is made in `AdminZoomEntry`; a role switch rebuilds
it), S-1, S-2 (the button), S-3 to S-8, F-1 to F-7, F-8 and F-9 (the fields,
"Any", the stored label, the clear button), F-10, F-11, L-1 to L-5, C-1, C-2,
C-4 to C-12, C-14, P-1 to P-6, R-2 to R-4, W-1.

- Order (L-1): the page streams the whole `teaching_shifts` collection, as
  `getAllShifts()` does, parses with the same failure rules as
  `TeachingShift.fromFirestore`, and sorts with a line-for-line port of Dart's
  `List.sort` (`dartSort`). This is what keeps classes that start at the same
  minute in Flutter's order; a narrower `shift_end > now` query reorders them
  (see the production check).
- Words: the screen's labels come from a page table that copies
  `app_en.arb` / `app_fr.arb`, junk keys included (F-1, S-4, C-9, C-12, P-6),
  and the hardcoded English strings stay English in French (L-3, C-2, C-6,
  C-8, P-2, P-3, S-2 tooltip, C-4 tooltip). They are not added to the shared
  `fr.ts`: most are bare short labels ("Any", "Select", "Join", "View") whose
  French is specific to this screen.
- Times (C-8): English `h:mm AM`, French `HH:mm`, matching `TimeOfDay.format`;
  the month stays English (`DateFormat('MMM d')` with the default locale).
- Copy link (C-11): the page builds the same address Flutter's
  `JoinLinkService.buildGuestJoinUri` builds from the Flutter page's own URL
  (`https://<host>/app/?guestShift=<id>#`) and copies it from the iframe.
- Compact actions (C-14): measured on the browser window (the Flutter
  `MediaQuery`), not the iframe.

## Same, Flutter code in the frame

S-2 (the pushed Class Recordings screen), F-8 (the date range picker and its
label), F-9 (the teacher list and dialog), C-13 (join, including the role
check, loading dialog, callables and meeting screen).

## Differs on purpose

| ID | Flutter | Next | Why |
|---|---|---|---|
| C-3 | "Beta" badge on LiveKit classes | no badge | The interface never narrates build state. No upcoming production class uses LiveKit (0 in the window), so nobody sees a difference today. |
| R-1 | Every card's roster lookup starts when the list is built (with the All filter: every class in the next year) | starts when the card first scrolls into view | Same text and spinner for whatever the admin looks at; far fewer user reads. |
| Icons | Material icons | Lucide equivalents (play, clock, warning, book, people, link, video, bot) | No Material icon font on the Next site. |

## Production check (read-only)

`teaching_shifts` read with firebase-admin, no writes. The page's TypeScript
(`classesFromDocs` + `buildClassesView` + `cardState`) was compared with the
real Dart code (`TeachingShift.fromFirestore`, the screen's filter and sort,
run as a throwaway Dart test outside the repo) for three clock times (a weekday
morning, a Saturday 11:00, a Friday 17:30) × ten filter sets (default Active,
All, Joinable, Upcoming, Past, search, teacher, subject, date range,
combined): 30 of 30 scenarios match on count, order, sections, buttons,
tones, presence rows, roster rows, teacher, subject, students, English and
French time lines and bot lane.

| | Flutter | Next |
|---|---|---|
| Documents in the collection | 5,171 | 5,171 |
| Dropped by the parser | 135 | the same 135 |
| Teaching classes | 4,486 | 4,486 |
| Window, weekday morning (All) | 2,174 (Today 23, Tomorrow 16, This Week 210, Upcoming 1,925) | same |
| Saturday 11:00: window / Active / Joinable / presence rows | 2,300 / 3 / 7 / 3 | same |
| Friday 17:30: window / Active / Joinable | 2,329 / 3 / 3 | same |

With a narrower `shift_end > now` query the same classes come back but 16 of
the 30 scenarios list them in a different order (classes sharing a start
minute), the default Saturday view included, so the page keeps the full
stream: the same reads as the Flutter screen today. Presence counts come from
the same callable as Flutter; it was not invoked on production.

## Browser check (dev)

Flutter dev web build and the Next dev server on one origin, dev test admin,
seeded dev classes (running Zoom, running LiveKit, no students, starting soon,
later today, tomorrow, this week with no teacher, next week with four
students, a leader duty, a class with a malformed `created_at`), switch on
`allowlist` for the test admin, then `off` for the Flutter side. Seed data and
the switch doc were deleted afterwards.

- List: same 3 results (Active) and 8 results (All) in the same order and
  sections; leader duty and malformed class absent on both; same bot badges,
  roster blocks, "No parent linked", "+2" student line, "Join (2h 47m)",
  "Join (1 day)", "Meeting not ready" card. Wide (sidebar) and narrow (drawer)
  layouts.
- Filters: dialog, chips, Clear, Apply, "Filters (1)" + Clear button. The
  teacher picker and the date range picker open in Flutter over the iframe,
  take clicks, and fill the page's dialog ("Dec 7, 2026 → Dec 31, 2026").
- Copy link: "Guest Class Link Copied" snackbar.
- Class Recordings: the Flutter screen is pushed full screen; browser back
  returns to the page.
- Join, LiveKit: Flutter's "Connecting to class" dialog, then the RealtimeKit
  meeting screen connected to the dev room (1 participant, timer running);
  Leave works. Camera and microphone prompts come from the Flutter page, not
  the iframe (the test browser blocks devices on both sides).
- Join, Zoom: same as the Flutter screen on dev: the loading dialog, the Zoom
  meeting screen with "Open in Zoom" / "Join Class", then back to the list.
- Presence: "In class now: 0 / No one has joined yet"; with the test admin in
  the LiveKit room from a second tab, "In class now: 1 / Teacher: …" and the
  participants dialog, identical to Flutter.
- French: header, search hint, results line, roster, presence row, time line
  ("Today 12:03 - 13:03") and "Rejoindre" identical to Flutter in French.
