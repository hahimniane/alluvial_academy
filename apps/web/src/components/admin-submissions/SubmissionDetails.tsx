"use client";

import { doc, onSnapshot } from "firebase/firestore";
import { ExternalLink, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { auth, db } from "@/lib/firebase";
import { dateLocale, tr } from "@/lib/i18n";
import { orderResponseEntries, type FieldLayout } from "@/lib/formAnswerOrder";
import { normalizeReviewStatus, reviewStatusLabel, type ReviewStatus } from "@/lib/formReview";
import {
  REVIEW_OPTIONS,
  answerView,
  decisionFormTitle,
  durationLabel,
  fallbackFieldLabel,
  resolveShiftId,
  reviewChipColor,
  timestampMillis,
} from "@/lib/adminSubmissions";
import { loadShift, loadSubmissionLayout, notifySubmitter, reviewerName, saveAdminNote, setReviewStatus, type ShiftInfo } from "@/lib/adminSubmissionsData";
import { Dialog, Spinner, shortDateTime, type Toast } from "./ui";

type Data = Record<string, unknown>;

/** Form Details dialog (F-026): 600 × 700, answers + decision panel. */
export function SubmissionDetailsDialog({
  id,
  data,
  showReview,
  onClose,
  onToast,
  onLiveData,
}: {
  id: string;
  data: Data;
  showReview: boolean;
  onClose: () => void;
  onToast: (toast: NonNullable<Toast>) => void;
  onLiveData?: (id: string, data: Data) => void;
}) {
  return (
    <Dialog title={tr("Form Details")} onClose={onClose} width="max-w-[600px]" height="h-[min(700px,90vh)]">
      <SubmissionDetails id={id} data={data} showReview={showReview} onToast={onToast} onLiveData={onLiveData} />
    </Dialog>
  );
}

const weekday = (ms: number) => new Date(ms).toLocaleDateString(dateLocale(), { weekday: "long" });
const hm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const mdy = (ms: number) => new Date(ms).toLocaleDateString(dateLocale(), { month: "short", day: "numeric", year: "numeric" });

export function SubmissionDetails({
  id,
  data,
  showReview,
  onToast,
  onLiveData,
}: {
  id: string;
  data: Data;
  showReview: boolean;
  onToast: (toast: NonNullable<Toast>) => void;
  onLiveData?: (id: string, data: Data) => void;
}) {
  const shiftId = resolveShiftId(data);
  const formId = typeof data.formId === "string" ? data.formId : null;
  const templateId = typeof data.templateId === "string" ? data.templateId : null;
  const [shift, setShift] = useState<ShiftInfo | null>(null);
  const [shiftLoading, setShiftLoading] = useState(Boolean(shiftId));
  const [layout, setLayout] = useState<FieldLayout | null>(null);

  useEffect(() => {
    let live = true;
    setShift(null);
    if (!shiftId) {
      setShiftLoading(false);
      return;
    }
    setShiftLoading(true);
    loadShift(shiftId).then((info) => {
      if (!live) return;
      setShift(info);
      setShiftLoading(false);
    });
    return () => {
      live = false;
    };
  }, [shiftId]);

  useEffect(() => {
    let live = true;
    setLayout(null);
    loadSubmissionLayout(formId, templateId).then((next) => {
      if (live) setLayout(next);
    });
    return () => {
      live = false;
    };
  }, [formId, templateId]);

  const responses = data.responses && typeof data.responses === "object" && !Array.isArray(data.responses) ? (data.responses as Data) : {};
  const entries = orderResponseEntries(responses, layout?.order ?? {});

  function labelFor(fieldId: string) {
    const known = layout?.labels[fieldId];
    if (known) return known;
    const fallback = fallbackFieldLabel(fieldId);
    return fallback.kind === "number" ? tr("Question {number}", { number: fallback.number }) : fallback.text;
  }

  return (
    <div className="p-4 text-[#111827]">
      {shiftId ? (
        shiftLoading ? (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[11px] text-[#4B5563]">
            <Spinner size={14} />
            {tr("Loading Shift Information")}
          </div>
        ) : shift ? (
          <div className="mb-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3">
            <p className="mb-3 text-xs font-bold text-[#1E3A8A]">{tr("Shift Information Autofilled")}</p>
            {shift.studentNames.length > 0 ? <ShiftRow label={tr("Students")} value={shift.studentNames.join(", ")} /> : null}
            {shift.subjectDisplayName ? <ShiftRow label={tr("Subject")} value={shift.subjectDisplayName} /> : null}
            <ShiftRow label={tr("Schedule")} value={`${weekday(shift.startMs)} • ${mdy(shift.startMs)} • ${hm(shift.startMs)} - ${hm(shift.endMs)}`} />
            <ShiftRow label={tr("Duration")} value={durationLabel(shift.startMs, shift.endMs)} />
            <ShiftRow label={tr("Teacher")} value={shift.teacherName} />
          </div>
        ) : null
      ) : null}

      <div className="mt-2 flex items-center gap-2">
        <h3 className="flex-1 text-xs font-bold text-[#111827]">{tr("Form Responses")}</h3>
        {layout === null && entries.length > 0 ? (
          <span className="flex items-center gap-1.5 text-[10px] text-[#4B5563]">
            <Spinner size={12} />
            {tr("Updating labels…")}
          </span>
        ) : null}
      </div>
      <div className="mt-2 space-y-2">
        {layout !== null && entries.length === 0 ? <p className="p-3 text-[11px] text-[#9CA3AF]">{tr("No Responses")}</p> : null}
        {entries.map(([fieldId, value]) => (
          <div key={fieldId} className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
            <p className="text-[11px] font-semibold tracking-[0.2px] text-[#111827]">{labelFor(fieldId)}</p>
            <div className="mt-1.5">
              <AnswerValue value={value} />
            </div>
          </div>
        ))}
      </div>
      {showReview ? <ReviewPanel id={id} onToast={onToast} onLiveData={onLiveData} /> : null}
    </div>
  );
}

function ShiftRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 flex gap-2 text-[11px]">
      <span className="w-20 shrink-0 font-semibold text-[#374151]">{label}</span>
      <span className="min-w-0 flex-1 break-words text-[#111827]">{value}</span>
    </div>
  );
}

function AnswerValue({ value }: { value: unknown }) {
  const view = answerView(value);
  switch (view.kind) {
    case "empty":
      return <p className="text-xs italic text-[#9CA3AF]">{tr("Not provided")}</p>;
    case "bool":
      return (
        <span className={`inline-flex rounded px-2 py-1 text-[11px] font-semibold ${view.value ? "bg-[#F0FDF4] text-[#15803D]" : "bg-[#FEF2F2] text-[#B91C1C]"}`}>
          {view.value ? tr("Yes") : tr("No")}
        </span>
      );
    case "file":
      return (
        <div className="flex flex-col gap-1">
          {view.files.map((file) => (
            <a key={file.url} href={file.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0386FF] hover:underline">
              <FileText size={14} />
              <span className="break-all">{file.name}</span>
              <ExternalLink size={12} />
            </a>
          ))}
        </div>
      );
    case "list":
      return <p className="whitespace-pre-wrap break-words text-xs leading-[1.4] text-[#1F2937]">{view.items.join(", ")}</p>;
    default:
      return <p className="whitespace-pre-wrap break-words text-xs leading-[1.4] text-[#1F2937]">{view.text}</p>;
  }
}

/** Decision + admin note (F-029 – F-033), live on the response document. */
function ReviewPanel({ id, onToast, onLiveData }: { id: string; onToast: (toast: NonNullable<Toast>) => void; onLiveData?: (id: string, data: Data) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [note, setNote] = useState("");
  const savedNote = useRef<string | null>(null);
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const noteRef = useRef(note);
  noteRef.current = note;
  const liveRef = useRef(onLiveData);
  liveRef.current = onLiveData;

  useEffect(() => {
    savedNote.current = null;
    return onSnapshot(
      doc(db, "form_responses", id),
      (snap) => {
        const next = snap.exists() ? snap.data() : null;
        setData(next);
        if (!next) return;
        liveRef.current?.(id, next);
        const incoming = String(next.adminNote ?? "");
        // Take another admin's note as it arrives, unless this admin is typing their own.
        if (savedNote.current === null || (noteRef.current.trim() === savedNote.current && incoming !== savedNote.current)) {
          setNote(incoming);
          savedNote.current = incoming;
        }
      },
      () => setData(null),
    );
  }, [id]);

  const reviewer = String(data?.reviewedBy ?? "");
  const noteAuthor = String(data?.adminNoteBy ?? "");
  useEffect(() => {
    for (const uid of [reviewer, noteAuthor]) {
      if (!uid || uid in names) continue;
      setNames((current) => ({ ...current, [uid]: "" }));
      reviewerName(uid).then((name) => setNames((current) => ({ ...current, [uid]: name })));
    }
  }, [reviewer, noteAuthor, names]);

  if (!data) return null;
  const status = normalizeReviewStatus(data.reviewStatus);
  const noteChanged = note.trim() !== (savedNote.current ?? "");
  const nameOf = (uid: string) => names[uid] || tr("Unknown");
  const when = (value: unknown) => {
    const ms = timestampMillis(value);
    return ms === null ? "" : shortDateTime(ms);
  };

  async function choose(option: ReviewStatus, submission: Data) {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const label = tr(reviewStatusLabel(option));
    setSavingStatus(true);
    try {
      await setReviewStatus(id, option, uid);
    } catch {
      onToast({ text: tr("Could not save the decision. Check your connection and try again."), tone: "error" });
      setSavingStatus(false);
      return;
    }
    if (option === "accepted" || option === "rejected") {
      const delivery = await notifySubmitter({
        responseId: id,
        data: submission,
        status: option,
        adminId: uid,
        title: tr("Form decision: {status}", { status: label }),
        body: tr("Your {formTitle} request was {status}. Open My Form Submissions for details.", { formTitle: decisionFormTitle(submission), status: label }),
      });
      if (delivery === "pushed") onToast({ text: tr("Decision saved and teacher notified."), tone: "ok" });
      else if (delivery === "visibleOnly") onToast({ text: tr("Decision saved. It is now visible to the teacher."), tone: "ok" });
      else if (delivery === "failed") onToast({ text: tr("Decision was saved, but the notification could not be sent."), tone: "error" });
      else onToast({ text: tr("The submitting teacher could not be identified."), tone: "error" });
    } else {
      onToast({ text: tr("Status updated to {status}", { status: label }), tone: "ok" });
    }
    setSavingStatus(false);
  }

  async function saveNote() {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    setSavingNote(true);
    try {
      await saveAdminNote(id, note, uid);
      savedNote.current = note.trim();
      onToast({ text: tr("Note saved"), tone: "ok" });
    } catch {
      onToast({ text: tr("Could not save the note. Check your connection and try again."), tone: "error" });
    }
    setSavingNote(false);
  }

  return (
    <section className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
      <div className="flex items-center">
        <h3 className="flex-1 text-sm font-bold text-[#0F172A]">{tr("Decision")}</h3>
        {savingStatus ? <Spinner size={16} /> : null}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {REVIEW_OPTIONS.map((option) => {
          const selected = status === option;
          const color = reviewChipColor(option);
          return (
            <button
              key={option || "none"}
              type="button"
              aria-pressed={selected}
              disabled={savingStatus}
              onClick={() => {
                if (!selected) void choose(option, data);
              }}
              className="rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:cursor-wait"
              style={selected ? { color, borderColor: `${color}55`, backgroundColor: `${color}26` } : { color: "#475569", borderColor: "#CBD5E1", backgroundColor: "#fff" }}
            >
              {tr(reviewStatusLabel(option))}
            </button>
          );
        })}
      </div>
      {status && reviewer ? (
        <p className="mt-1.5 text-[11px] text-[#64748B]">
          {tr("{status} by {name} · {date}", { status: tr(reviewStatusLabel(status)), name: nameOf(reviewer), date: when(data.reviewedAt) })}
        </p>
      ) : null}
      <label className="mt-3.5 block text-xs font-semibold text-[#1E293B]" htmlFor={`note-${id}`}>
        {tr("Admin note")}
      </label>
      <textarea
        id={`note-${id}`}
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={tr("What was done about this form, e.g. \"Issue resolved\"")}
        className="mt-1.5 max-h-32 min-h-14 w-full resize-y rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs outline-none focus:border-[#0386FF]"
      />
      <div className="mt-1.5 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[11px] text-[#64748B]">
          {String(data.adminNote ?? "") && noteAuthor ? tr("Note by {name} · {date}", { name: nameOf(noteAuthor), date: when(data.adminNoteAt) }) : null}
        </p>
        <button
          type="button"
          disabled={!noteChanged || savingNote}
          onClick={saveNote}
          className="rounded-lg bg-[#0386FF] px-3 py-1.5 text-xs font-semibold text-white disabled:bg-[#CBD5E1]"
        >
          {tr("Save note")}
        </button>
      </div>
    </section>
  );
}
