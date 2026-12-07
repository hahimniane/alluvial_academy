# Bayanah Live — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data and the dev switch docs were deleted afterwards. Production was only read (firebase-admin, no writes, no callables).

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

`alluwal-dev` has no Bayanah callables deployed, so host actions, saves and AI drafts return an error there in both apps; screens, states and validation were compared on seeded events (draft, lobby, live with an open question, live after a reveal, ended with no questions).

| ID | Result | Notes |
|---|---|---|
| B-1 | differs | Title is left-aligned on every computer; Flutter centres it only on Mac browsers. |
| B-2 | pass | 5 seeded events, same order. Production read: 9 events listed in both. |
| B-3 | not tested | Dev and production both have events. |
| B-4 | pass | Tapping a card opens the event full screen over the dashboard, as Flutter does; Back returns to the list. |
| B-5 | differs | Day uses the browser's date picker; the dialog dims only the page area, not the sidebar. Create itself needs the callable (not on dev). |
| B-6 | pass |  |
| B-7 | pass | Hidden in lobby/live, shown in draft/ended, eye toggles. |
| B-8 | pass | Wide layout compared; the narrow one-column layout uses the same 880 px rule but was not viewed. |
| B-9 | pass |  |
| B-10 | pass | Production read: 66 questions parsed with the same fields. |
| B-11 | pass |  |
| B-12 | pass | Draft shows "Open lobby"; ended with no questions shows "Add a question first", disabled. |
| B-13 | pass |  |
| B-14 | pass | Open question ("time's up"), revealed question with answer shares. |
| B-15 | pass | unit: delay, once-per-question arming, reveal gate. |
| B-16 | pass | Next on dev showed the server message ("internal"), as Flutter's handler does. |
| B-17 | pass | Production read: 15 leaderboard rows parsed the same. |
| B-18 | pass |  |
| B-19 | not tested | Upload not exercised (save needs the callable). unit: path, content type, 2 MB message. |
| B-20 | pass | Starts at 20 s; unit: 5–60 s steps. |
| B-21 | pass |  |
| B-22 | pass | "Write the question first." seen; unit: other checks and payload (1000 points). |
| B-23 | pass |  |
| B-24 | not tested | Needs the callable. unit: payload and draft parsing. |
| B-25 | not tested | Needs the callable. unit: batch payload. |

**Totals:** 18 pass · 2 differs · 5 not tested (dev has no Bayanah callables).
