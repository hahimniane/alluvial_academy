# Bayanah Live — Flutter inventory

Source: `lib/features/quiz/screens/bayanah_admin_screen.dart` (`BayanahAdminScreen`, `BayanahEventScreen`, `_QuestionDialog`, `_AiDraftDialog`), `lib/features/quiz/services/bayanah_service.dart` (dashboard case 38, admins only).
Next route: `/admin/bayanah` (embedded) and `/admin/bayanah/?view=event&eventId=…` (the event, opened full screen by Flutter), switch `settings/admin_bayanah_web_cutover`. Port: `apps/web/src/components/admin-embed/quiz/Bayanah*.tsx`, logic `apps/web/src/lib/adminBayanah.ts`.
Backend: `functions/handlers/bayanah.js` — unchanged; the repo copy equals the newest deployed source (checked 2026-12-07). Scoring, timing, reveal gating and head-start rules live there and are not touched.
The Flutter screen is English only (no l10n).

## Event list

| ID | Flutter behaviour |
|---|---|
| B-1 | App bar "Bayanah live game" (w800) with a "New event" add icon. |
| B-2 | Live stream `bayanah_events` orderBy `created_at` desc limit 25; spinner while waiting. |
| B-3 | Empty: trophy icon, "No Bayanah events yet", "Create one, add your questions, then run it on the day.", teal "Create event". |
| B-4 | Card per event: title (w800), status chip (UPPERCASE; live green, lobby teal, ended slate, else grey), "Code {join}", "{n} questions", "{n} players", event date when set, chevron. Tap pushes the event screen full screen. |
| B-5 | New event dialog: Title (default "Bayanah Competition"), "Event day" with a date button (default today, picker ±365 days, label yyyy-MM-dd), "Starting points" radio rows (Head start from the monthly quiz — default / Everyone starts at 0), Cancel / Create (teal). Create → `createBayanahEvent {title (trimmed), eventDate, bonusEnabled}`; failures are not shown. |

## Event screen

| ID | Flutter behaviour |
|---|---|
| B-6 | Live streams: the event doc, `questions` orderBy `order`, `players` orderBy `total_points` desc limit 50. Spinner until the event arrives. App bar: back, title (or "Bayanah"), eye button, "Code {join}" in teal. |
| B-7 | Eye button: answers hide themselves while status is lobby/live and show in draft/ended, until the host taps it; then the host's choice wins. Tooltips "Answers hidden — safe to share your screen" / "Answers visible — hide before sharing your screen"; teal when hidden, red when visible. |
| B-8 | Layout: wider than 880 px → questions (3/5) left, host panel (2/5) right; else one column, host panel first. |
| B-9 | Floating buttons bottom-right: "Draft with AI" (purple) and "Add question" (teal). |
| B-10 | Questions panel: "No questions yet — add your first one." or "{n} questions" and rows: number circle (order+1), optional thumbnail, question (2 lines), "✓ {answer}" or "✓ answer hidden" (italic) · "{s}s" · "{points} pts", Edit and Delete (red) icons. Delete → `deleteBayanahQuestion {eventId, questionId}` straight away (no confirmation). |
| B-11 | Host panel header "Host controls" and "{n} joined". |
| B-12 | draft/ended: "Open lobby" (teal; "Add a question first" and disabled with no questions) → `setBayanahStatus {status:'lobby'}`. |
| B-13 | lobby: "Start first question" (green) → `nextBayanahQuestion {eventId}`. |
| B-14 | live: "Ready" or "Question {i} of {n}", countdown chip while open ("{n}s left" green / "time's up" red, counted from `question_started_at` + prep), question text, optional picture, "Reveal automatically when time is up" switch (default on), Reveal / "Reveal (wait)" (enabled only after prep + duration), Next (snack "Game finished 🎉" when the server says finished), per-choice reveal bars with counts after a reveal, "End game" → `setBayanahStatus {status:'ended'}`. |
| B-15 | Automatic reveal: armed once per open question for prep + duration + 400 ms; calls `revealBayanahAnswer` and ignores errors; turning the switch off cancels it. The panel repaints every second. |
| B-16 | Host actions run one at a time (buttons disabled while busy); a failure shows the server message or "Something went wrong". |
| B-17 | Leaderboard panel: "Leaderboard", "Nobody has joined yet." or rows: rank (top 3 teal), name, "+{bonus}" (amber, tooltip "Head start from playing this month") when > 0, total points. |

## Question dialog

| ID | Flutter behaviour |
|---|---|
| B-18 | "New question" / "Edit question"; Question field; "Answer choices — tap the circle to mark the correct one"; four choice fields (Choice 1, Choice 2, Choice 3 (optional), Choice 4 (optional)) each with a tap-to-mark circle. |
| B-19 | Picture: "Add a picture (optional)" → file picker (images) → over 2 MB: "That image is {x}MB. Please use one under 2MB so it loads instantly for every student."; else upload to Storage `bayanah_images/{ms}_{safe name}` with an extension-based content type, show the thumbnail, "Picture added — students see it with the question.", Remove. Errors "Upload failed: …". |
| B-20 | "Time to answer" slider 5–60 s in 5 s steps; starts at the question's time or the last time used on this screen (20 s at first). |
| B-21 | "Explanation shown after the reveal (optional)". |
| B-22 | Save checks: "Write the question first." (< 3 chars), "Give at least two answer choices.", "Pick which choice is the correct one."; then `saveBayanahQuestion {eventId, questionId?, question, options (non-empty, trimmed), correctIndex, durationMs, points: 1000, explanation?, imageUrl?}`; remembers the time; snack "Question saved". Failure: server message or "Could not save the question.". |

## AI draft dialog

| ID | Flutter behaviour |
|---|---|
| B-23 | Topic field (hint "e.g. the life of Prophet Ibrahim, for our Bayanah"), count (3/5/8/10/12/15, default 8), age (Ages 5–8 / Ages 8–12 default / Teens / Adults), difficulty (Easy default / Medium / Hard), Generate ("Writing…" with spinner). Topic < 3 chars: "Say what the questions should be about.". |
| B-24 | `draftBayanahQuestions {eventId, topic, count, ageGroup, difficulty}` → every draft ticked; "{k} of {n} selected", Select all / Clear all, draft cards (✓ on the correct choice). Failure: server message, or "The AI could not draft questions right now. Try again.". |
| B-25 | "Add {k} question(s)" → `saveBayanahQuestionsBatch {eventId, questions:[{question, options, correctIndex, durationMs (last time used), explanation?}]}` in list order → snack "Added {k} questions". Failure: server message or "Could not save those questions.". |
