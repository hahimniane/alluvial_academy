/**
 * Admin Quiz Review (AdminQuizReviewScreen + QuizReviewService) — pure logic.
 * Every read and write goes through the same callables the Flutter screen uses;
 * the only direct read is the teacher list for "Review teachers".
 */

type Data = Record<string, unknown>;

export type ReviewQuestion = {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
  difficulty: string;
  category: string;
};

export type RecentReview = { question: string; status: string; reviewerName: string; reviewerRole: string };

export type ReviewQueue = {
  questions: ReviewQuestion[];
  recentReviews: RecentReview[];
  canManageReviewers: boolean;
  reviewerTeacherIds: string[];
};

export const QUIZ_REVIEW_CALLABLES = {
  load: "getQuizReviewQueue",
  review: "reviewQuizQuestion",
  setReviewers: "setQuizReviewers",
  sendReviewBatch: "sendQuizReviewBatchNow",
  sendStudentBatch: "sendQuizStudentApprovalBatchNow",
  generate: "generateQuizQuestionsNow",
} as const;

const isMap = (v: unknown): v is Data => typeof v === "object" && v !== null && !Array.isArray(v);
/** Dart `as String? ?? fallback`: only a real string counts. */
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
/** Dart `as int? ?? fallback`: only a whole number counts. */
const int = (v: unknown, fallback: number) => (typeof v === "number" && Number.isInteger(v) ? v : fallback);

/**
 * QuizReviewQueue.fromMap plus the field reads of _buildQuestionCard. The
 * order is the callable's (Firestore's): the screen's created_at sort only
 * applies to Timestamp values, and through a callable those arrive as plain
 * maps, so it never reorders anything.
 */
export function quizReviewQueueFromMap(raw: unknown): ReviewQueue {
  const data = isMap(raw) ? raw : {};
  const maps = (key: string) => (Array.isArray(data[key]) ? (data[key] as unknown[]).filter(isMap) : []);
  return {
    questions: maps("questions").map((q) => ({
      id: str(q.id),
      question: str(q.question),
      options: Array.isArray(q.options) ? q.options.map((o) => String(o)) : [],
      correctAnswer: int(q.correctAnswer, 0),
      explanation: str(q.explanation),
      difficulty: str(q.difficulty, "easy"),
      category: str(q.category),
    })),
    recentReviews: maps("recentReviews").map((r) => ({
      question: str(r.question),
      status: str(r.status),
      reviewerName: str(r.reviewerName),
      reviewerRole: str(r.reviewerRole),
    })),
    canManageReviewers: data.canManageReviewers === true,
    reviewerTeacherIds: Array.isArray(data.reviewerTeacherIds) ? data.reviewerTeacherIds.map((uid) => String(uid)) : [],
  };
}

/** QuizCategory.defaultCategories: id → name and colour. */
export const QUIZ_CATEGORIES: Record<string, { name: string; color: string }> = {
  five_pillars: { name: "Five Pillars", color: "#4CAF50" },
  prophets: { name: "Prophets", color: "#2196F3" },
  quran_basics: { name: "Quran Basics", color: "#9C27B0" },
  daily_duas: { name: "Daily Duas", color: "#FF9800" },
  islamic_history: { name: "Islamic History", color: "#795548" },
  arabic_basics: { name: "Arabic Letters", color: "#00BCD4" },
  seerah: { name: "Life of the Prophet", color: "#009688" },
  sahaba: { name: "The Companions", color: "#3F51B5" },
  islamic_manners: { name: "Islamic Manners", color: "#E91E63" },
};

/** Unknown categories show their raw id in blue-grey (Colors.blueGrey). */
export function quizCategoryChip(categoryId: string): { name: string; color: string } {
  return QUIZ_CATEGORIES[categoryId] ?? { name: categoryId, color: "#607D8B" };
}

export function quizDifficultyColor(difficulty: string): string {
  if (difficulty === "hard") return "#EF4444";
  if (difficulty === "medium") return "#F59E0B";
  return "#10B981";
}

/** reviewQuestion's payload: rejectionReason only when given. */
export function reviewQuestionPayload(questionId: string, status: "approved" | "rejected", rejectionReason?: string) {
  return { questionId, status, ...(rejectionReason != null ? { rejectionReason } : {}) };
}

export type ReviewerCandidate = { id: string; name: string; email: string | null };

/**
 * The "Review teachers" dialog list: users with user_type teacher, in query
 * order, without the inactive ones. Name = first and last name (non-blank
 * strings) joined by a space, else the id; the email line only when `email` is
 * a string.
 */
export function reviewerCandidates(docs: { id: string; data: Data }[]): ReviewerCandidate[] {
  return docs
    .filter((d) => d.data.is_active !== false)
    .map((d) => {
      const name = [d.data.first_name, d.data.last_name]
        .filter((part): part is string => typeof part === "string" && part.trim() !== "")
        .join(" ");
      return { id: d.id, name: name || d.id, email: typeof d.data.email === "string" ? d.data.email : null };
    });
}

/** Ticking/unticking keeps first-ticked order, like the Dart Set. */
export function toggleReviewer(selected: string[], id: string, checked: boolean): string[] {
  if (checked) return selected.includes(id) ? selected : [...selected, id];
  return selected.filter((x) => x !== id);
}

/**
 * The text the Flutter screen puts after "Action failed:" — Dart's toString of
 * a FirebaseFunctionsException, `[firebase_functions/<code>] <message>`.
 */
export function flutterErrorText(error: unknown): string {
  if (isMap(error) || error instanceof Error) {
    const e = error as { code?: unknown; message?: unknown };
    const code = typeof e.code === "string" ? e.code.replace(/^functions\//, "") : "";
    const message = typeof e.message === "string" ? e.message : String(error);
    return code ? `[firebase_functions/${code}] ${message}` : message;
  }
  return String(error);
}

/** Rejection reason: trimmed, required, at most 500 characters (the field's maxLength). */
export const REJECTION_REASON_MAX = 500;
export function rejectionReasonOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
