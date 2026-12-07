# Quiz Review — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data and the dev switch docs were deleted afterwards. Production was only read (firebase-admin, no writes, no callables).

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

The quiz-review callables were deployed to `alluwal-dev` for this test (`getQuizReviewQueue`, `reviewQuizQuestion`, `setQuizReviewers`, `sendQuizReviewBatchNow`, `sendQuizStudentApprovalBatchNow`). The same action was done once in Flutter and once in Next on twin seeded questions, and the resulting Firestore documents were compared field by field (ids and timestamps aside). `generateQuizQuestionsNow` needs the `GEMINI_API_KEY` secret, which `alluwal-dev` does not have, so it was not deployed.

| ID | Result | Notes |
|---|---|---|
| Q-1 | pass | unit: callable names and arguments. Production read: 300 pending questions, 3 recent decisions, parsed into the same fields. |
| Q-2 | pass | Production read: the 300 questions keep the callable's order, as Flutter web shows them. |
| Q-3 | pass | "5 pending" → "3 pending" → "1 pending" as questions were reviewed, in both. Error state: "0 pending" in both. |
| Q-4 | pass | All four buttons, same order and size (desktop density). |
| Q-5 | pass |  |
| Q-6 | pass | Same message in both before the callables were on dev. |
| Q-7 | not tested | One seeded question stayed pending on purpose, so the empty state never showed. |
| Q-8 | pass | Category chips (incl. an unknown id shown raw), difficulty colours, correct-answer check, explanation. Production read: 0 unknown categories, every correct-answer index matches. The green check also carries a screen-reader label "Correct answer". |
| Q-9 | pass | Same lines, newest first, in both. |
| Q-10 | pass | Question doc: 21 fields, 0 differences; `review_history` entry identical. Same snack. |
| Q-11 | pass | Reason typed with spaces round it: question doc 18 fields, 0 differences (reason trimmed in both); `review_history` identical. |
| Q-12 | pass | unit: same "[firebase_functions/code] message" text Dart prints. |
| Q-13 | pass | Failure path only: both show "Action failed: [firebase_functions/internal] internal" (callable not on dev, see above). |
| Q-14 | pass | Same `students_notified_at` / `student_notification_*` fields written; no student on dev has a device token, so nobody was notified. |
| Q-15 | pass | Same rows, same order. Ticking B then A writes `reviewer_teacher_ids: [B, A]` + `updated_by` + `updated_at` in both; the follow-up batch marks the remaining pending question the same way. |
| Q-16 | pass | French strings taken from the Flutter French file. |

**Totals:** 15 pass · 0 differs · 1 not tested.

Dialogs dim the page area only; Flutter's also dimmed the sidebar.
