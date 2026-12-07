# Quiz Review — Flutter inventory

Source: `lib/features/quiz/screens/admin_quiz_review_screen.dart`, `lib/features/quiz/services/quiz_review_service.dart`, `lib/features/quiz/models/quiz_category.dart` (dashboard case 35; teachers reach the same index).
Next route: `/admin/quiz-review` (embedded), switch `settings/admin_quiz_review_web_cutover`. Port: `apps/web/src/components/admin-embed/quiz/QuizReviewAdmin.tsx`, logic `apps/web/src/lib/adminQuizReview.ts`.
Backend: `functions/handlers/quiz_review.js`, `functions/handlers/quiz_generation.js` — unchanged; the repo copy equals the newest deployed source (checked 2026-12-07).

| ID | Flutter behaviour |
|---|---|
| Q-1 | Data: callable `getQuizReviewQueue` (us-central1) → `{questions, recentReviews, canManageReviewers, reviewerTeacherIds}`. Loaded once on open and again after every action. |
| Q-2 | Order: the screen sorts by `created_at` desc only when both values are `Timestamp`; through a callable they arrive as plain maps, so the callable's order is shown (Flutter web sorts with the stable JS sort). |
| Q-3 | Header: "AI Quiz Question Review" (22 bold) and "{count} pending" (pending = questions in the answer). While a reload runs, the previous answer stays in the header. |
| Q-4 | Header buttons, only when `canManageReviewers`: Generate questions (indigo, spinner while running), Send student batch (outlined, spinner), Review teachers (outlined), Bayannah Competition (outlined, pushes `AdminQuizCompetitionScreen` full screen). |
| Q-5 | Loading: centred spinner in the body. |
| Q-6 | Error (any callable failure): grey centred "Your administrator must add you as a quiz reviewer before you can review questions."; header shows 0 pending and no buttons. |
| Q-7 | Empty: fact-check icon, "No pending questions to review.", then "Recent decisions" and one small line per decision when there are any. |
| Q-8 | Question card: category chip (default categories' name/colour; unknown id raw in blue-grey), difficulty chip (raw value; hard red, medium amber, else green), question text, options with a green check on `correctAnswer` and grey circles elsewhere, italic explanation when not empty, Reject (red outlined) and Approve (green) bottom-right. |
| Q-9 | Under the cards: "Recent decisions" heading and a dense row per decision: question, "{status} by {name} ({role})". |
| Q-10 | Approve: `reviewQuizQuestion {questionId, status:'approved'}` → snack "Question approved", reload. |
| Q-11 | Reject: dialog "Why reject this question?" with a multi-line field (label "Rejection reason", hint, max 500 with counter, autofocus), Cancel / "Reject question"; empty → red "Please provide a reason before rejecting."; confirmed → `reviewQuizQuestion {questionId, status:'rejected', rejectionReason}` (trimmed) → "Question rejected", reload. Barrier tap / Esc cancels. |
| Q-12 | Any action failure: snack "Action failed: {error}" (Dart exception text). |
| Q-13 | Generate: `generateQuizQuestionsNow` → "Generating new questions… they will appear here in a minute." No reload. |
| Q-14 | Send student batch: `sendQuizStudentApprovalBatchNow` → "The approved-question batch was sent to students." |
| Q-15 | Review teachers: reads `users` where `user_type == 'teacher'` first, then a dialog (420 wide) of checkbox rows (inactive skipped; name = first + last, else uid; email subtitle when `email` is a string) pre-ticked from `reviewerTeacherIds`; Cancel / Save reviewers → `setQuizReviewers {reviewerTeacherIds}` then `sendQuizReviewBatchNow` → "Review teachers saved and notified about the pending batch.", reload. |
| Q-16 | Texts localized (en/fr `quizReview*`); category names and difficulty values are not. |
