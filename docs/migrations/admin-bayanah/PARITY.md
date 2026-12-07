# Bayanah Live — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data and the dev switch docs were deleted afterwards. Production was only read (firebase-admin, no writes, no callables).

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

Screens and states were first compared on seeded events (draft, lobby, live with an open question, live after a reveal, ended with no questions). Then the Bayanah callables were deployed to `alluwal-dev` (`createBayanahEvent`, `setBayanahStatus`, `nextBayanahQuestion`, `revealBayanahAnswer`, `saveBayanahQuestion`, `deleteBayanahQuestion`, `saveBayanahQuestionsBatch`) and the same script was run in Flutter on one empty event and in Next on its twin: add a question with a picture, hit the correct-choice check, edit it (picture removed, time changed, explanation cleared), add two more (one with a picture), open the lobby, start, let the automatic reveal fire, next question, end, delete a question. After each step the event and its questions were compared field by field (ids, picture file names and timestamps aside): 0 differences at every step. `draftBayanahQuestions` needs the `GEMINI_API_KEY` secret, which `alluwal-dev` does not have, so it was not deployed.

| ID | Result | Notes |
|---|---|---|
| B-1 | differs | Title is left-aligned on every computer; Flutter centres it only on Mac browsers. |
| B-2 | pass | 5 seeded events, same order. Production read: 9 events listed in both. |
| B-3 | not tested | Dev and production both have events. |
| B-4 | pass | Tapping a card opens the event full screen over the dashboard, as Flutter does; Back returns to the list. |
| B-5 | differs | Day uses the browser's date picker. Create was not run (both events were seeded). |
| B-6 | pass |  |
| B-7 | pass | Hidden in lobby/live, shown in draft/ended, eye toggles. |
| B-8 | pass | Wide layout compared; the narrow one-column layout uses the same 880 px rule but was not viewed. |
| B-9 | pass |  |
| B-10 | pass | Production read: 66 questions parsed with the same fields. |
| B-11 | pass |  |
| B-12 | pass | Draft shows "Open lobby"; ended with no questions shows "Add a question first", disabled. Open lobby writes the same event fields. |
| B-13 | pass | Same `current_question` / `question_started_at` / status written. |
| B-14 | pass | Countdown, "Reveal (wait)", answer shares after the reveal. |
| B-15 | pass | Fired on its own once time was up, in both; same `reveal` map written. |
| B-16 | pass | Failures show the server message ("internal" before the callables were on dev) in both. |
| B-17 | pass | Production read: 15 leaderboard rows parsed the same. |
| B-18 | pass |  |
| B-19 | pass | Same Storage path pattern `bayanah_images/{ms}_{name}`, `image/png`, same `image_url` form; 2.5 MB file refused with the same message before any upload. |
| B-20 | differs | Same 5–60 s steps and "last time used" default (10 s carried to the next question in both); the slider has no tick marks or value bubble. |
| B-21 | pass |  |
| B-22 | pass | Same three checks, including Flutter's rule that the ticked circle counts among filled choices only (choice 4 ticked with choice 3 empty is refused in both). Saved docs: 9–10 fields, 0 differences, text trimmed, cleared explanation stored as null. |
| B-23 | pass | Same dialog. |
| B-24 | not tested | Callable needs `GEMINI_API_KEY` (absent on dev). Failure path same in both ("internal"). unit: payload and draft parsing. |
| B-25 | not tested | Reachable only after drafts. Callable deployed; unit: batch payload. |

**Totals:** 19 pass · 3 differs · 3 not tested.

Dialogs dim the page area only; Flutter's also dimmed the sidebar.
