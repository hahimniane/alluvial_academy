/**
 * Bayanah Live admin (BayanahAdminScreen / BayanahEventScreen + BayanahService)
 * — pure logic. Every write goes through the same `*Bayanah*` callables with the
 * same payloads; the game rules (scoring, timing, reveal gating) stay on the
 * server and are not repeated here beyond what the host buttons mirror.
 */

type Data = Record<string, unknown>;

export const BAYANAH_EVENTS = "bayanah_events";
export const BAYANAH_EVENT_LIST_LIMIT = 25;
export const BAYANAH_LEADERBOARD_LIMIT = 50;
export const BAYANAH_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export const BAYANAH_CALLABLES = {
  createEvent: "createBayanahEvent",
  saveQuestion: "saveBayanahQuestion",
  deleteQuestion: "deleteBayanahQuestion",
  draftQuestions: "draftBayanahQuestions",
  saveQuestionsBatch: "saveBayanahQuestionsBatch",
  setStatus: "setBayanahStatus",
  nextQuestion: "nextBayanahQuestion",
  reveal: "revealBayanahAnswer",
} as const;

const isMap = (v: unknown): v is Data => typeof v === "object" && v !== null && !Array.isArray(v);
/** Dart `(x as num?)?.toInt() ?? fallback`. */
const toInt = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : fallback);
/** Dart `'${x ?? fallback}'`. */
const text = (v: unknown, fallback: string) => (v === null || v === undefined ? fallback : String(v));
const optString = (v: unknown) => (typeof v === "string" ? v : null);
const strings = (v: unknown) => (Array.isArray(v) ? v.map((o) => String(o)) : []);

/** A Firestore Timestamp (or anything with toMillis / toDate) as epoch ms. */
export function timestampMs(v: unknown): number | null {
  if (v === null || typeof v !== "object") return null;
  const t = v as { toMillis?: () => number; toDate?: () => Date };
  if (typeof t.toMillis === "function") return t.toMillis();
  if (typeof t.toDate === "function") return t.toDate().getTime();
  return null;
}

export type BayanahQuestion = {
  id: string;
  order: number;
  question: string;
  options: string[];
  correctIndex: number;
  durationMs: number;
  points: number;
  explanation: string | null;
  imageUrl: string | null;
};

export function bayanahQuestionFromDoc(id: string, d: Data): BayanahQuestion {
  return {
    id,
    order: toInt(d.order, 0),
    question: text(d.question, ""),
    options: strings(d.options),
    correctIndex: toInt(d.correct_index, 0),
    durationMs: toInt(d.duration_ms, 20000),
    points: toInt(d.points, 1000),
    explanation: optString(d.explanation),
    imageUrl: optString(d.image_url),
  };
}

export type BayanahLiveQuestion = {
  questionId: string;
  question: string;
  options: string[];
  durationMs: number;
  points: number;
  index: number;
  total: number;
  imageUrl: string | null;
  prepMs: number;
};

export function bayanahLiveQuestionFromMap(m: unknown): BayanahLiveQuestion | null {
  if (!isMap(m)) return null;
  return {
    questionId: text(m.question_id, ""),
    question: text(m.question, ""),
    options: strings(m.options),
    durationMs: toInt(m.duration_ms, 20000),
    points: toInt(m.points, 1000),
    index: toInt(m.index, 0),
    total: toInt(m.total, 0),
    imageUrl: optString(m.image_url),
    prepMs: toInt(m.prep_ms, 1500),
  };
}

export type BayanahReveal = { questionId: string; correctIndex: number; counts: number[]; explanation: string | null };

export function bayanahRevealFromMap(m: unknown): BayanahReveal | null {
  if (!isMap(m)) return null;
  return {
    questionId: text(m.question_id, ""),
    correctIndex: toInt(m.correct_index, -1),
    counts: Array.isArray(m.counts) ? m.counts.map((c) => toInt(c, 0)) : [],
    explanation: optString(m.explanation),
  };
}

export type BayanahStatus = "draft" | "lobby" | "live" | "ended" | string;

export type BayanahEvent = {
  id: string;
  title: string;
  status: BayanahStatus;
  joinCode: string;
  eventDate: string | null;
  playerCount: number;
  questionCount: number;
  currentIndex: number;
  currentQuestion: BayanahLiveQuestion | null;
  questionStartedAtMs: number | null;
  reveal: BayanahReveal | null;
};

export function bayanahEventFromDoc(id: string, d: Data): BayanahEvent {
  return {
    id,
    title: text(d.title, "Bayanah"),
    status: text(d.status, "draft"),
    joinCode: text(d.join_code, ""),
    eventDate: optString(d.event_date),
    playerCount: toInt(d.player_count, 0),
    questionCount: toInt(d.question_count, 0),
    currentIndex: toInt(d.current_index, -1),
    currentQuestion: bayanahLiveQuestionFromMap(d.current_question),
    questionStartedAtMs: timestampMs(d.question_started_at),
    reveal: bayanahRevealFromMap(d.reveal),
  };
}

export type BayanahPlayer = { uid: string; displayName: string; totalPoints: number; bonusPoints: number };

export function bayanahPlayerFromDoc(uid: string, d: Data): BayanahPlayer {
  return {
    uid,
    displayName: text(d.display_name, "Student"),
    totalPoints: toInt(d.total_points, 0),
    bonusPoints: toInt(d.bonus_points, 0),
  };
}

/** Event card status chip colour. */
export function bayanahStatusColor(status: string): string {
  switch (status) {
    case "live":
      return "#16A34A";
    case "lobby":
      return "#0E7490";
    case "ended":
      return "#64748B";
    default:
      return "#94A3B8";
  }
}

/** yyyy-MM-dd from local calendar fields, as the create dialog formats it. */
export function bayanahDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The date picker's window: a year either side of today. */
export function bayanahDateRange(now: Date): { min: string; max: string } {
  return {
    min: bayanahDateString(new Date(now.getTime() - 365 * 86400000)),
    max: bayanahDateString(new Date(now.getTime() + 365 * 86400000)),
  };
}

/** createEvent's payload. */
export function createEventPayload(title: string, eventDate: string | null, bonusEnabled: boolean) {
  return { title: title.trim(), ...(eventDate != null ? { eventDate } : {}), bonusEnabled };
}

// ── Host timing (mirrors what the server enforces) ──

/** Whether a question is on screen and not yet revealed. */
export function questionOpen(e: BayanahEvent): boolean {
  return e.currentQuestion !== null && e.reveal === null;
}

/** Seconds left on the students' clock, rounded up (may be ≤ 0); null when nothing is counting. */
export function secondsLeft(e: BayanahEvent, nowMs: number): number | null {
  const q = e.currentQuestion;
  if (!q || e.questionStartedAtMs === null) return null;
  const elapsed = nowMs - e.questionStartedAtMs - q.prepMs;
  return Math.ceil((q.durationMs - elapsed) / 1000);
}

/** The server refuses an early reveal; the button waits for the clock. */
export function canRevealNow(e: BayanahEvent, nowMs: number): boolean {
  const q = e.currentQuestion;
  if (!q || e.questionStartedAtMs === null) return false;
  return nowMs - e.questionStartedAtMs - q.prepMs >= q.durationMs;
}

/**
 * When to fire the automatic reveal for the open question: just after the
 * students' clock runs out (prep + duration + 400 ms cushion). Null when no
 * question is counting.
 */
export function autoRevealDelayMs(e: BayanahEvent, nowMs: number): number | null {
  const q = e.currentQuestion;
  if (!q || e.reveal !== null || e.questionStartedAtMs === null) return null;
  const wait = q.prepMs + q.durationMs + 400 - (nowMs - e.questionStartedAtMs);
  return wait > 0 ? wait : 0;
}

/** Answers hide themselves while a game can be projected, until the host picks. */
export function answersHidden(status: string, manualChoice: boolean | null): boolean {
  if (manualChoice !== null) return manualChoice;
  return status === "lobby" || status === "live";
}

/** The question row's second line. */
export function questionSummary(q: BayanahQuestion, hidden: boolean): string {
  const answer = hidden
    ? "✓ answer hidden"
    : `✓ ${q.options.length > 0 && q.correctIndex < q.options.length ? q.options[q.correctIndex] : "—"}`;
  return `${answer}  ·  ${Math.round(q.durationMs / 1000)}s  ·  ${q.points} pts`;
}

/** Reveal bar fill (0..1) and count for one choice. */
export function revealShare(reveal: BayanahReveal, index: number): { count: number; share: number } {
  const total = reveal.counts.reduce((a, b) => a + b, 0);
  const count = index < reveal.counts.length ? reveal.counts[index] : 0;
  return { count, share: total === 0 ? 0 : count / total };
}

// ── Question editor ──

/** The first problem with a question draft, or null when it can be saved. */
export function questionDraftError(question: string, choices: string[], correct: number): string | null {
  const options = choices.map((c) => c.trim()).filter((c) => c !== "");
  if (question.trim().length < 3) return "Write the question first.";
  if (options.length < 2) return "Give at least two answer choices.";
  if (correct >= options.length) return "Pick which choice is the correct one.";
  return null;
}

/** saveQuestion's payload (points default 1000; empty explanation/image left out). */
export function saveQuestionPayload(input: {
  eventId: string;
  questionId: string | null;
  question: string;
  choices: string[];
  correctIndex: number;
  seconds: number;
  explanation: string;
  imageUrl: string | null;
}) {
  const options = input.choices.map((c) => c.trim()).filter((c) => c !== "");
  const explanation = input.explanation.trim();
  return {
    eventId: input.eventId,
    ...(input.questionId != null ? { questionId: input.questionId } : {}),
    question: input.question.trim(),
    options,
    correctIndex: input.correctIndex,
    durationMs: Math.round(input.seconds * 1000),
    points: 1000,
    ...(explanation ? { explanation } : {}),
    ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
  };
}

/** The editor's four choice boxes, prefilled from an existing question. */
export function choiceSlots(existing: BayanahQuestion | null): string[] {
  return [0, 1, 2, 3].map((i) => (existing && i < existing.options.length ? existing.options[i] : ""));
}

/** Slider value in seconds (not snapped — an existing 22 s stays 22 s until moved). */
export function initialSeconds(existing: BayanahQuestion | null, defaultDurationMs: number): number {
  return (existing?.durationMs ?? defaultDurationMs) / 1000;
}

/** Dart's `double.round()`: halves away from zero. */
export function dartRound(v: number): number {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

/** Storage path for a question picture: bayanah_images/<ms>_<safe name>. */
export function bayanahImagePath(fileName: string, nowMs: number): string {
  return `bayanah_images/${nowMs}_${fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
}

/** Content type from the file extension, as the dialog picks it. */
export function bayanahImageContentType(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const ext = (dot >= 0 ? fileName.slice(dot + 1) : "jpg").toLowerCase() || "jpg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return "image/jpeg";
}

export function bayanahImageTooBigMessage(bytes: number): string {
  return `That image is ${(bytes / 1048576).toFixed(1)}MB. Please use one under 2MB so it loads instantly for every student.`;
}

// ── AI drafts ──

export const AI_COUNTS = [3, 5, 8, 10, 12, 15] as const;
export const AI_AGES = [
  { value: "children aged 5-8", label: "Ages 5–8" },
  { value: "children aged 8-12", label: "Ages 8–12" },
  { value: "teenagers aged 13-17", label: "Teens" },
  { value: "adults", label: "Adults" },
] as const;
export const AI_DIFFICULTIES = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
] as const;

export type AiDraft = Data;

export function draftQuestionsPayload(eventId: string, topic: string, count: number, ageGroup: string, difficulty: string) {
  return { eventId, topic: topic.trim(), count, ageGroup, difficulty };
}

export function draftsFromResult(data: unknown): AiDraft[] {
  const drafts = isMap(data) && Array.isArray(data.drafts) ? data.drafts : [];
  return drafts.filter(isMap);
}

/** One draft card: its choices as text and which one is correct. */
export function draftView(d: AiDraft): { question: string; options: string[]; correct: number } {
  return { question: String(d.question ?? "null"), options: strings(d.options), correct: toInt(d.correctIndex, 0) };
}

/** saveQuestionsBatch's payload: the ticked drafts in list order, all with the carried-over timer. */
export function batchPayload(eventId: string, drafts: AiDraft[], picked: Iterable<number>, durationMs: number) {
  const chosen = [...picked].sort((a, b) => a - b);
  return {
    eventId,
    questions: chosen.map((i) => {
      const d = drafts[i];
      const explanation = d.explanation === null || d.explanation === undefined ? "" : String(d.explanation);
      return {
        question: d.question,
        options: d.options,
        correctIndex: d.correctIndex,
        durationMs,
        ...(explanation !== "" ? { explanation: d.explanation } : {}),
      };
    }),
  };
}

/** Message from a failed callable, else the screen's fallback text. */
export function callableMessage(error: unknown, fallback: string): string {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (e && typeof e.code === "string" && e.code.startsWith("functions/")) {
    return typeof e.message === "string" && e.message ? e.message : fallback;
  }
  return fallback;
}
