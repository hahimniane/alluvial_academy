import test from "node:test";
import assert from "node:assert/strict";
import {
  QUIZ_REVIEW_CALLABLES,
  flutterErrorText,
  quizCategoryChip,
  quizDifficultyColor,
  quizReviewQueueFromMap,
  rejectionReasonOrNull,
  reviewQuestionPayload,
  reviewerCandidates,
  toggleReviewer,
} from "../adminQuizReview.ts";

test("queue reads the callable's answer like QuizReviewQueue.fromMap and the card", () => {
  const queue = quizReviewQueueFromMap({
    questions: [
      { id: "q2", question: "Second?", options: ["a", "b", "c", "d"], correctAnswer: 2, explanation: "why", difficulty: "hard", category: "prophets", created_at: { _seconds: 5, _nanoseconds: 0 } },
      { id: "q1", question: "First?", options: ["x", "y"], created_at: { _seconds: 9, _nanoseconds: 0 } },
      "not a map",
    ],
    recentReviews: [{ question: "Old?", status: "approved", reviewerName: "Zed Teacher", reviewerRole: "teacher" }, null],
    canManageReviewers: true,
    reviewerTeacherIds: ["t1", 2],
  });
  // Callable order kept: the Flutter created_at sort only applies to Timestamp values.
  assert.deepEqual(
    queue.questions.map((q) => q.id),
    ["q2", "q1"],
  );
  assert.deepEqual(queue.questions[1], { id: "q1", question: "First?", options: ["x", "y"], correctAnswer: 0, explanation: "", difficulty: "easy", category: "" });
  assert.equal(queue.questions[0].correctAnswer, 2);
  assert.equal(queue.recentReviews.length, 1);
  assert.equal(queue.canManageReviewers, true);
  assert.deepEqual(queue.reviewerTeacherIds, ["t1", "2"]);
});

test("empty or odd answers fail soft, and only a literal true can manage", () => {
  const queue = quizReviewQueueFromMap(null);
  assert.deepEqual(queue, { questions: [], recentReviews: [], canManageReviewers: false, reviewerTeacherIds: [] });
  assert.equal(quizReviewQueueFromMap({ canManageReviewers: "true" }).canManageReviewers, false);
  assert.equal(quizReviewQueueFromMap({ questions: [{ correctAnswer: 1.5, difficulty: 3 }] }).questions[0].correctAnswer, 0);
  assert.equal(quizReviewQueueFromMap({ questions: [{ difficulty: 3 }] }).questions[0].difficulty, "easy");
});

test("categories and difficulty colours match the app", () => {
  assert.deepEqual(quizCategoryChip("seerah"), { name: "Life of the Prophet", color: "#009688" });
  assert.deepEqual(quizCategoryChip("zz_new"), { name: "zz_new", color: "#607D8B" });
  assert.equal(quizDifficultyColor("hard"), "#EF4444");
  assert.equal(quizDifficultyColor("medium"), "#F59E0B");
  assert.equal(quizDifficultyColor("easy"), "#10B981");
  assert.equal(quizDifficultyColor("anything"), "#10B981");
});

test("review payload only carries a reason when one is given", () => {
  assert.deepEqual(reviewQuestionPayload("q1", "approved"), { questionId: "q1", status: "approved" });
  assert.deepEqual(reviewQuestionPayload("q1", "rejected", "duplicate"), { questionId: "q1", status: "rejected", rejectionReason: "duplicate" });
  assert.equal(rejectionReasonOrNull("   "), null);
  assert.equal(rejectionReasonOrNull("  unclear "), "unclear");
  assert.equal(QUIZ_REVIEW_CALLABLES.generate, "generateQuizQuestionsNow");
});

test("reviewer list: inactive skipped, names from non-blank parts, email only when a string", () => {
  const list = reviewerCandidates([
    { id: "t1", data: { first_name: "Ada", last_name: "Zee", email: "ada@test.invalid" } },
    { id: "t2", data: { first_name: "  ", last_name: "Only", "e-mail": "x@test.invalid" } },
    { id: "t3", data: { is_active: false, first_name: "Gone" } },
    { id: "t4", data: { first_name: 7, is_active: true, email: 5 } },
  ]);
  assert.deepEqual(list, [
    { id: "t1", name: "Ada Zee", email: "ada@test.invalid" },
    { id: "t2", name: "Only", email: null },
    { id: "t4", name: "t4", email: null },
  ]);
});

test("ticking reviewers keeps first-ticked order", () => {
  let ids = ["t2"];
  ids = toggleReviewer(ids, "t1", true);
  ids = toggleReviewer(ids, "t2", true);
  assert.deepEqual(ids, ["t2", "t1"]);
  assert.deepEqual(toggleReviewer(ids, "t2", false), ["t1"]);
});

test("error text reads like Dart's FirebaseFunctionsException", () => {
  assert.equal(flutterErrorText({ code: "functions/failed-precondition", message: "Question is no longer awaiting review" }), "[firebase_functions/failed-precondition] Question is no longer awaiting review");
  assert.equal(flutterErrorText(new Error("plain")), "plain");
  assert.equal(flutterErrorText("x"), "x");
});
