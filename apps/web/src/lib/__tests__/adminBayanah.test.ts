import test from "node:test";
import assert from "node:assert/strict";
import {
  answersHidden,
  autoRevealDelayMs,
  batchPayload,
  bayanahDateRange,
  bayanahDateString,
  bayanahEventFromDoc,
  bayanahImageContentType,
  bayanahImagePath,
  bayanahImageTooBigMessage,
  bayanahPlayerFromDoc,
  bayanahQuestionFromDoc,
  bayanahStatusColor,
  callableMessage,
  canRevealNow,
  choiceSlots,
  createEventPayload,
  dartRound,
  draftView,
  draftsFromResult,
  initialSeconds,
  questionDraftError,
  questionOpen,
  questionSummary,
  revealShare,
  saveQuestionPayload,
  secondsLeft,
} from "../adminBayanah.ts";

const ts = (ms: number) => ({ toMillis: () => ms });

test("event, question and player docs read with the Dart defaults", () => {
  const empty = bayanahEventFromDoc("e1", {});
  assert.deepEqual(empty, {
    id: "e1",
    title: "Bayanah",
    status: "draft",
    joinCode: "",
    eventDate: null,
    playerCount: 0,
    questionCount: 0,
    currentIndex: -1,
    currentQuestion: null,
    questionStartedAtMs: null,
    reveal: null,
  });
  const live = bayanahEventFromDoc("e2", {
    title: "ZZ Game",
    status: "live",
    join_code: 123456,
    event_date: "2026-12-07",
    player_count: 3,
    question_count: 4,
    current_index: 1,
    current_question: { question_id: "q1", question: "Q?", options: ["a", "b"], duration_ms: 15000, index: 1, total: 4 },
    question_started_at: ts(1000),
    reveal: { question_id: "q1", correct_index: 1, counts: [2, 1] },
  });
  assert.equal(live.joinCode, "123456");
  assert.equal(live.currentQuestion?.prepMs, 1500);
  assert.equal(live.currentQuestion?.points, 1000);
  assert.equal(live.questionStartedAtMs, 1000);
  assert.deepEqual(live.reveal, { questionId: "q1", correctIndex: 1, counts: [2, 1], explanation: null });

  assert.deepEqual(bayanahQuestionFromDoc("q", {}), { id: "q", order: 0, question: "", options: [], correctIndex: 0, durationMs: 20000, points: 1000, explanation: null, imageUrl: null });
  assert.deepEqual(bayanahPlayerFromDoc("u", {}), { uid: "u", displayName: "Student", totalPoints: 0, bonusPoints: 0 });
  assert.equal(bayanahStatusColor("live"), "#16A34A");
  assert.equal(bayanahStatusColor("lobby"), "#0E7490");
  assert.equal(bayanahStatusColor("ended"), "#64748B");
  assert.equal(bayanahStatusColor("draft"), "#94A3B8");
});

test("create dialog: today, a year either side, and the payload", () => {
  assert.equal(bayanahDateString(new Date(2026, 0, 5)), "2026-01-05");
  const range = bayanahDateRange(new Date(2026, 11, 7, 12));
  assert.equal(range.min, "2025-12-07");
  assert.equal(range.max, "2027-12-07");
  assert.deepEqual(createEventPayload("  ZZ Night ", "2026-12-07", false), { title: "ZZ Night", eventDate: "2026-12-07", bonusEnabled: false });
  assert.deepEqual(createEventPayload("ZZ", null, true), { title: "ZZ", bonusEnabled: true });
});

const liveEvent = (over: Partial<ReturnType<typeof bayanahEventFromDoc>> = {}) => ({
  ...bayanahEventFromDoc("e", {
    status: "live",
    current_question: { question_id: "q1", question: "Q", options: ["a", "b", "c"], duration_ms: 20000, prep_ms: 1500 },
    question_started_at: ts(0),
  }),
  ...over,
});

test("host clock: countdown, reveal gate and the auto-reveal moment", () => {
  const e = liveEvent();
  assert.equal(questionOpen(e), true);
  // 1.5 s prep, then 20 s.
  assert.equal(secondsLeft(e, 1500), 20);
  assert.equal(secondsLeft(e, 1501), 20);
  assert.equal(secondsLeft(e, 2500), 19);
  assert.equal(secondsLeft(e, 21500), 0);
  assert.equal(canRevealNow(e, 21499), false);
  assert.equal(canRevealNow(e, 21500), true);
  assert.equal(autoRevealDelayMs(e, 0), 21900);
  assert.equal(autoRevealDelayMs(e, 30000), 0);
  const revealed = liveEvent({ reveal: { questionId: "q1", correctIndex: 0, counts: [] , explanation: null } });
  assert.equal(questionOpen(revealed), false);
  assert.equal(autoRevealDelayMs(revealed, 0), null);
  assert.equal(autoRevealDelayMs(liveEvent({ questionStartedAtMs: null }), 0), null);
  assert.equal(secondsLeft(liveEvent({ currentQuestion: null }), 0), null);
});

test("answers hide themselves while the game can be projected, until the host picks", () => {
  assert.equal(answersHidden("draft", null), false);
  assert.equal(answersHidden("lobby", null), true);
  assert.equal(answersHidden("live", null), true);
  assert.equal(answersHidden("ended", null), false);
  assert.equal(answersHidden("live", false), false);
  assert.equal(answersHidden("draft", true), true);
});

test("question row summary and reveal bars", () => {
  const q = bayanahQuestionFromDoc("q", { options: ["Musa", "Isa"], correct_index: 1, duration_ms: 22500, points: 1000 });
  assert.equal(questionSummary(q, false), "✓ Isa  ·  23s  ·  1000 pts");
  assert.equal(questionSummary(q, true), "✓ answer hidden  ·  23s  ·  1000 pts");
  assert.equal(questionSummary({ ...q, correctIndex: 5 }, false), "✓ —  ·  23s  ·  1000 pts");
  const reveal = { questionId: "q", correctIndex: 0, counts: [3, 1], explanation: null };
  assert.deepEqual(revealShare(reveal, 0), { count: 3, share: 0.75 });
  assert.deepEqual(revealShare(reveal, 3), { count: 0, share: 0 });
  assert.deepEqual(revealShare({ ...reveal, counts: [] }, 0), { count: 0, share: 0 });
});

test("question editor: checks, prefill and the save payload", () => {
  assert.equal(questionDraftError("ab", ["a", "b"], 0), "Write the question first.");
  assert.equal(questionDraftError("Who?", ["a", " ", "", ""], 0), "Give at least two answer choices.");
  assert.equal(questionDraftError("Who?", ["a", "", "b", ""], 2), "Pick which choice is the correct one.");
  assert.equal(questionDraftError("Who?", ["a", "", "b", ""], 1), null);
  const existing = bayanahQuestionFromDoc("q9", { options: ["x", "y", "z"], duration_ms: 22000 });
  assert.deepEqual(choiceSlots(existing), ["x", "y", "z", ""]);
  assert.deepEqual(choiceSlots(null), ["", "", "", ""]);
  assert.equal(initialSeconds(existing, 30000), 22);
  assert.equal(initialSeconds(null, 30000), 30);
  assert.equal(dartRound(20.5), 21);
  assert.deepEqual(
    saveQuestionPayload({ eventId: "e", questionId: null, question: "  Who? ", choices: [" a ", "", "b", ""], correctIndex: 1, seconds: 22, explanation: "  ", imageUrl: null }),
    { eventId: "e", question: "Who?", options: ["a", "b"], correctIndex: 1, durationMs: 22000, points: 1000 },
  );
  assert.deepEqual(
    saveQuestionPayload({ eventId: "e", questionId: "q9", question: "Who?", choices: ["a", "b", "", ""], correctIndex: 0, seconds: 15, explanation: " because ", imageUrl: "https://img.test/x.png" }),
    { eventId: "e", questionId: "q9", question: "Who?", options: ["a", "b"], correctIndex: 0, durationMs: 15000, points: 1000, explanation: "because", imageUrl: "https://img.test/x.png" },
  );
});

test("picture upload path, type and size message", () => {
  assert.equal(bayanahImagePath("my photo (1).PNG", 42), "bayanah_images/42_my_photo__1_.PNG");
  assert.equal(bayanahImageContentType("a.PNG"), "image/png");
  assert.equal(bayanahImageContentType("a.webp"), "image/webp");
  assert.equal(bayanahImageContentType("a.gif"), "image/gif");
  assert.equal(bayanahImageContentType("a.jpeg"), "image/jpeg");
  assert.equal(bayanahImageContentType("noext"), "image/jpeg");
  assert.equal(bayanahImageTooBigMessage(3 * 1048576 + 100000), "That image is 3.1MB. Please use one under 2MB so it loads instantly for every student.");
});

test("AI drafts: only ticked ones, in list order, with the carried-over timer", () => {
  const drafts = draftsFromResult({ drafts: [{ question: "A?", options: ["1", "2"], correctIndex: 1, explanation: "" }, { question: "B?", options: ["3", "4"], correctIndex: 0, explanation: "since" }, "junk"] });
  assert.equal(drafts.length, 2);
  assert.deepEqual(batchPayload("e", drafts, new Set([1, 0]), 25000), {
    eventId: "e",
    questions: [
      { question: "A?", options: ["1", "2"], correctIndex: 1, durationMs: 25000 },
      { question: "B?", options: ["3", "4"], correctIndex: 0, durationMs: 25000, explanation: "since" },
    ],
  });
  assert.deepEqual(draftView(drafts[0]), { question: "A?", options: ["1", "2"], correct: 1 });
  assert.deepEqual(draftView({}), { question: "null", options: [], correct: 0 });
  assert.deepEqual(draftsFromResult(null), []);
});

test("callable errors show the server message, anything else the fallback", () => {
  assert.equal(callableMessage({ code: "functions/failed-precondition", message: "Still 5s on the clock" }, "Something went wrong"), "Still 5s on the clock");
  assert.equal(callableMessage(new Error("network"), "Something went wrong"), "Something went wrong");
});
