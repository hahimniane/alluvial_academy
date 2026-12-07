# Quiz Review — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data and the dev switch docs were deleted afterwards. Production was only read (firebase-admin, no writes, no callables).

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

`alluwal-dev` has no quiz-review callables deployed (only the competition ones), so both apps show the error state there; the rows that need a working queue are covered by unit tests and the production read-only comparison instead.

| ID | Result | Notes |
|---|---|---|
| Q-1 | pass | unit: callable names and arguments. Production read: 300 pending questions, 3 recent decisions, parsed into the same fields. |
| Q-2 | pass | Production read: the 300 questions keep the callable's order, as Flutter web shows them. |
| Q-3 | pass | Error state: "0 pending" in both. |
| Q-4 | not tested | Buttons appear only with a working queue. The full-screen hand-off to the Flutter competition screen uses the same bridge verified on Settings and Bayanah. |
| Q-5 | pass |  |
| Q-6 | pass | Same message in both on dev. |
| Q-7 | not tested | Needs the queue callable. |
| Q-8 | not tested | unit: category chip names/colours, unknown id fallback, difficulty colours. Production read: 0 unknown categories, every correct-answer index matches. The green check also carries a screen-reader label "Correct answer". |
| Q-9 | not tested | Production read: 3 decisions parsed with the same text. |
| Q-10 | not tested | unit: payload. |
| Q-11 | not tested | unit: payload, trim, 500 limit, empty-reason check. |
| Q-12 | pass | unit: same "[firebase_functions/code] message" text Dart prints. |
| Q-13 | not tested | Needs the callable. |
| Q-14 | not tested | Needs the callable. |
| Q-15 | not tested | unit: candidate list and toggling. Production read: 45 reviewer rows in both, same order. |
| Q-16 | pass | French strings taken from the Flutter French file. |

**Totals:** 7 pass · 0 differs · 9 not tested (dev has no quiz-review callables).
