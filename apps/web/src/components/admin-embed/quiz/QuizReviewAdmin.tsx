"use client";

import { collection, getDocs, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { BellRing, Check, CheckCircle2, Circle, ClipboardCheck, Sparkles, Trophy, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { db, functions } from "@/lib/firebase";
import { tr } from "@/lib/i18n";
import {
  QUIZ_REVIEW_CALLABLES,
  REJECTION_REASON_MAX,
  flutterErrorText,
  quizCategoryChip,
  quizDifficultyColor,
  quizReviewQueueFromMap,
  rejectionReasonOrNull,
  reviewQuestionPayload,
  reviewerCandidates,
  toggleReviewer,
  type ReviewQueue,
  type ReviewQuestion,
  type ReviewerCandidate,
} from "@/lib/adminQuizReview";
import { AccessPrompt } from "../AccessPrompt";
import { openFlutterScreen } from "../flutterBridge";
import { SnackView, useSnack } from "../ui";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { FilledBtn, Modal, OutlinedBtn, Spinner, TextBtn } from "./ui";

/** Quiz Review (AdminQuizReviewScreen) inside the Flutter dashboard. */
export function QuizReviewAdmin() {
  const { access } = useEmbeddedAdmin("quizReview");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("AI Quiz Question Review|admin")} />;
  return <QuizReview />;
}

type Load = { state: "waiting" | "done" | "error"; data: ReviewQueue | null };

function QuizReview() {
  const { snack, say } = useSnack();
  // FutureBuilder: while a reload runs the previous answer stays in the header.
  const [load, setLoad] = useState<Load>({ state: "waiting", data: null });
  const [generating, setGenerating] = useState(false);
  const [sendingBatch, setSendingBatch] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reviewers, setReviewers] = useState<{ teachers: ReviewerCandidate[]; selected: string[] } | null>(null);
  const loadSeq = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoad((prev) => ({ state: "waiting", data: prev.data }));
    try {
      const result = await httpsCallable(functions, QUIZ_REVIEW_CALLABLES.load)();
      if (seq === loadSeq.current) setLoad({ state: "done", data: quizReviewQueueFromMap(result.data) });
    } catch {
      if (seq === loadSeq.current) setLoad({ state: "error", data: null });
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const failed = (error: unknown) => say(tr("Action failed: {error}", { error: flutterErrorText(error) }));

  async function setStatus(questionId: string, status: "approved" | "rejected", rejectionReason?: string) {
    try {
      await httpsCallable(functions, QUIZ_REVIEW_CALLABLES.review)(reviewQuestionPayload(questionId, status, rejectionReason));
      say(status === "approved" ? tr("Question approved") : tr("Question rejected"));
      void reload();
    } catch (error) {
      failed(error);
    }
  }

  async function sendStudentBatch() {
    setSendingBatch(true);
    try {
      await httpsCallable(functions, QUIZ_REVIEW_CALLABLES.sendStudentBatch)();
      say(tr("The approved-question batch was sent to students."));
    } catch (error) {
      failed(error);
    } finally {
      setSendingBatch(false);
    }
  }

  async function generateNow() {
    setGenerating(true);
    try {
      await httpsCallable(functions, QUIZ_REVIEW_CALLABLES.generate)();
      say(tr("Generating new questions… they will appear here in a minute."));
    } catch (error) {
      failed(error);
    } finally {
      setGenerating(false);
    }
  }

  async function openReviewers(currentIds: string[]) {
    // The Flutter screen reads the teachers first, then opens the dialog.
    try {
      const snap = await getDocs(query(collection(db, "users"), where("user_type", "==", "teacher")));
      setReviewers({ teachers: reviewerCandidates(snap.docs.map((d) => ({ id: d.id, data: d.data() }))), selected: [...new Set(currentIds)] });
    } catch {
      // Flutter's read throws uncaught here and nothing opens.
    }
  }

  async function saveReviewers(selected: string[]) {
    setReviewers(null);
    try {
      await httpsCallable(functions, QUIZ_REVIEW_CALLABLES.setReviewers)({ reviewerTeacherIds: selected });
      await httpsCallable(functions, QUIZ_REVIEW_CALLABLES.sendReviewBatch)();
      say(tr("Review teachers saved and notified about the pending batch."));
      void reload();
    } catch (error) {
      failed(error);
    }
  }

  const questions = load.data?.questions ?? [];
  const recent = load.data?.recentReviews ?? [];
  const canManage = load.data?.canManageReviewers ?? false;

  return (
    <main className="flex h-screen flex-col bg-[#F8FAFC] text-[#1F2937]">
      <header className="flex flex-wrap items-center gap-3 p-6">
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] font-bold text-[#1F2937]">{tr("AI Quiz Question Review|admin")}</h1>
          <p className="mt-1 text-sm text-[#757575]">{tr("{count} pending", { count: questions.length })}</p>
        </div>
        {canManage ? (
          <>
            <button
              type="button"
              onClick={() => void generateNow()}
              disabled={generating}
              className="inline-flex items-center gap-2 rounded-full bg-[#6366F1] px-5 py-3.5 text-sm font-medium text-white shadow-sm disabled:bg-[#1D1B20]/10 disabled:text-[#1D1B20]/40 disabled:shadow-none"
            >
              {generating ? <Spinner /> : <Sparkles size={18} aria-hidden />}
              {tr("Generate questions")}
            </button>
            <OutlinedBtn onClick={() => void sendStudentBatch()} disabled={sendingBatch}>
              {sendingBatch ? <Spinner /> : <BellRing size={18} aria-hidden />}
              {tr("Send student batch|admin")}
            </OutlinedBtn>
            <OutlinedBtn onClick={() => void openReviewers(load.data?.reviewerTeacherIds ?? [])}>
              <Users size={18} aria-hidden />
              {tr("Review teachers")}
            </OutlinedBtn>
            <OutlinedBtn onClick={() => openFlutterScreen("quizCompetition")}>
              <Trophy size={18} aria-hidden />
              {tr("Bayannah Competition")}
            </OutlinedBtn>
          </>
        ) : null}
      </header>

      <section className="min-h-0 flex-1 overflow-y-auto">
        {load.state === "waiting" ? (
          <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
            <Spinner size={36} className="border-[4px] border-[#0386FF]" />
          </div>
        ) : load.state === "error" ? (
          <div className="grid h-full place-items-center p-6">
            <p className="max-w-xl text-center text-sm text-[#757575]">
              {tr("Your administrator must add you as a quiz reviewer before you can review questions.")}
            </p>
          </div>
        ) : questions.length === 0 ? (
          <div className="grid h-full place-items-center p-6">
            <div className="flex flex-col items-center text-center">
              <ClipboardCheck size={64} className="text-[#BDBDBD]" aria-hidden />
              <p className="mt-4 text-base text-[#757575]">{tr("No pending questions to review.")}</p>
              {recent.length > 0 ? (
                <>
                  <p className="mt-6 text-sm font-bold">{tr("Recent decisions")}</p>
                  <div className="mt-2">
                    {recent.map((r, i) => (
                      <p key={i} className="text-xs">
                        {tr("{status} by {name} ({role})", { status: r.status, name: r.reviewerName, role: r.reviewerRole })}
                      </p>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="px-6 pb-6">
            {questions.map((q, i) => (
              <QuestionCard key={`${q.id}-${i}`} question={q} onApprove={() => void setStatus(q.id, "approved")} onReject={() => setRejecting(q.id)} />
            ))}
            {recent.length > 0 ? (
              <>
                <h2 className="mt-4 text-base font-bold">{tr("Recent decisions")}</h2>
                <ul className="mt-2">
                  {recent.map((r, i) => (
                    <li key={i} className="px-4 py-1.5">
                      <p className="text-sm text-[#1D1B20]">{r.question}</p>
                      <p className="text-xs text-[#49454F]">
                        {tr("{status} by {name} ({role})", { status: r.status, name: r.reviewerName, role: r.reviewerRole })}
                      </p>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        )}
      </section>

      {rejecting !== null ? (
        <RejectDialog
          onCancel={() => setRejecting(null)}
          onConfirm={(reason) => {
            const id = rejecting;
            setRejecting(null);
            void setStatus(id, "rejected", reason);
          }}
        />
      ) : null}
      {reviewers ? (
        <ReviewersDialog teachers={reviewers.teachers} initial={reviewers.selected} onCancel={() => setReviewers(null)} onSave={(ids) => void saveReviewers(ids)} />
      ) : null}
      <SnackView snack={snack} />
    </main>
  );
}

function Chip({ label, color }: { label: string; color: string }) {
  return (
    <span className="rounded-xl px-2.5 py-1 text-xs font-semibold" style={{ color, backgroundColor: `${color}1A` }}>
      {label}
    </span>
  );
}

function QuestionCard({ question, onApprove, onReject }: { question: ReviewQuestion; onApprove: () => void; onReject: () => void }) {
  const category = quizCategoryChip(question.category);
  return (
    <article className="mb-4 rounded-2xl border border-[#E5E7EB] bg-white p-5">
      <div className="flex items-center gap-2">
        <Chip label={category.name} color={category.color} />
        <Chip label={question.difficulty} color={quizDifficultyColor(question.difficulty)} />
      </div>
      <p className="mt-3 text-base font-semibold text-[#1F2937]">{question.question}</p>
      <ul className="mt-3">
        {question.options.map((option, index) => {
          const correct = index === question.correctAnswer;
          return (
            <li key={index} className="mb-1.5 flex items-center gap-2">
              {correct ? (
                <CheckCircle2 size={18} className="shrink-0 fill-[#10B981] text-white" aria-label={tr("Correct answer")} />
              ) : (
                <Circle size={18} className="shrink-0 text-[#BDBDBD]" aria-hidden />
              )}
              <span className={`text-sm ${correct ? "font-semibold text-[#065F46]" : "text-[#374151]"}`}>{option}</span>
            </li>
          );
        })}
      </ul>
      {question.explanation ? <p className="mt-2 text-[13px] italic text-[#757575]">{question.explanation}</p> : null}
      <div className="mt-4 flex justify-end gap-3">
        <OutlinedBtn onClick={onReject} color="#EF4444">
          <X size={18} aria-hidden />
          {tr("Reject")}
        </OutlinedBtn>
        <button type="button" onClick={onApprove} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#10B981] px-6 text-sm font-medium text-white shadow-sm">
          <Check size={18} aria-hidden />
          {tr("Approve")}
        </button>
      </div>
    </article>
  );
}

function RejectDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [value, setValue] = useState("");
  const [showRequired, setShowRequired] = useState(false);
  const submit = () => {
    const reason = rejectionReasonOrNull(value);
    if (!reason) {
      setShowRequired(true);
      return;
    }
    onConfirm(reason);
  };
  return (
    <Modal
      onDismiss={onCancel}
      title={tr("Why reject this question?")}
      width="max-w-[480px]"
      actions={
        <>
          <TextBtn onClick={onCancel}>{tr("Cancel")}</TextBtn>
          <FilledBtn onClick={submit}>{tr("Reject question")}</FilledBtn>
        </>
      }
    >
      <label className="block">
        <span className={`text-xs ${showRequired ? "text-[#B3261E]" : "text-[#0386FF]"}`}>{tr("Rejection reason")}</span>
        <textarea
          autoFocus
          rows={3}
          maxLength={REJECTION_REASON_MAX}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={tr("For example: duplicate, inaccurate, or unclear|admin")}
          className={`mt-1 block max-h-[9.5rem] min-h-[4.5rem] w-full resize-y border-b-2 bg-transparent py-1 text-base outline-none ${showRequired ? "border-[#B3261E]" : "border-[#0386FF]"}`}
        />
      </label>
      <div className="mt-1 flex justify-between gap-3 text-xs">
        <span className="text-[#B3261E]" role={showRequired ? "alert" : undefined}>
          {showRequired ? tr("Please provide a reason before rejecting.|admin") : ""}
        </span>
        <span className="text-[#49454F]">
          {value.length}/{REJECTION_REASON_MAX}
        </span>
      </div>
    </Modal>
  );
}

function ReviewersDialog({
  teachers,
  initial,
  onCancel,
  onSave,
}: {
  teachers: ReviewerCandidate[];
  initial: string[];
  onCancel: () => void;
  onSave: (ids: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>(initial);
  return (
    <Modal
      onDismiss={onCancel}
      title={tr("Review teachers")}
      width="max-w-[468px]"
      actions={
        <>
          <TextBtn onClick={onCancel}>{tr("Cancel")}</TextBtn>
          <FilledBtn onClick={() => onSave(selected)}>{tr("Save reviewers")}</FilledBtn>
        </>
      }
    >
      <ul>
        {teachers.map((t) => {
          const checked = selected.includes(t.id);
          return (
            <li key={t.id}>
              <label className="flex cursor-pointer items-center gap-4 rounded-lg px-2 py-2 hover:bg-black/[0.03]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-[#1D1B20]">{t.name}</span>
                  {t.email !== null ? <span className="block truncate text-sm text-[#49454F]">{t.email}</span> : null}
                </span>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setSelected((prev) => toggleReviewer(prev, t.id, e.target.checked))}
                  className="h-[18px] w-[18px] accent-[#0386FF]"
                />
              </label>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
