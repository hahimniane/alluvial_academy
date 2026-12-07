"use client";

import { ChevronDown, ChevronLeft, ChevronRight, Eye, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { tr } from "@/lib/i18n";
import { GENERAL_UNKNOWN, formCardGroups, popupGroups, sortNewestFirst, studentGroups, type Submission } from "@/lib/adminSubmissions";
import { loadShifts } from "@/lib/adminSubmissionsData";
import { ReviewBadge, Sheet, Spinner, StatusPill, shortDateTime, useEscape } from "./ui";

type Props = {
  teacherName: string;
  submissions: Submission[];
  titles: Record<string, string>;
  onOpen: (sub: Submission) => void;
  onClose: () => void;
};

function SubmissionRow({ sub, onOpen }: { sub: Submission; onOpen: (sub: Submission) => void }) {
  return (
    <button type="button" onClick={() => onOpen(sub)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#F8FAFC]">
      <span className="w-[150px] shrink-0 truncate text-xs text-[#334155]">{shortDateTime(sub.submittedAtMs)}</span>
      <span className="w-14 shrink-0">
        <StatusPill status={sub.status} />
      </span>
      {sub.reviewStatus ? <ReviewBadge status={sub.reviewStatus} /> : null}
      <span className="flex-1" />
      <Eye size={16} className="shrink-0 text-[#94A3B8]" aria-label={tr("View Form Details")} />
    </button>
  );
}

/** Wide screens: compact panel at the top right (F-024). */
export function TeacherPopup({ teacherName, submissions, titles, onOpen, onClose }: Props) {
  useEscape(onClose);
  const [students, setStudents] = useState<Record<string, string[]> | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const idsKey = submissions.map((sub) => sub.id).join("|");

  useEffect(() => {
    let live = true;
    const ids = submissions.map((sub) => String(sub.data.shiftId ?? sub.data.shift_id ?? "")).filter((id) => id && id !== "N/A");
    loadShifts(ids).then((shifts) => {
      if (!live) return;
      const map: Record<string, string[]> = {};
      for (const [id, shift] of Object.entries(shifts)) map[id] = shift.studentNames;
      setStudents(map);
    });
    return () => {
      live = false;
    };
    // Re-read shifts only when the set of submissions changes, not on review updates.
  }, [idsKey]); // eslint-disable-line

  const groups = useMemo(() => popupGroups(submissions, titles), [submissions, titles]);

  return (
    <div className="fixed inset-0 z-40 bg-black/[0.07]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-label={teacherName} className="absolute right-4 top-[60px] flex max-h-[min(600px,calc(100vh-76px))] w-[360px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_4px_12px_rgba(0,0,0,0.15)]">
        <header className="flex items-center gap-2 border-b border-[#E2E8F0] px-4 py-3">
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#1E293B]">{teacherName}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-7 w-7 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]">
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {students === null ? (
            <div className="grid place-items-center p-5">
              <Spinner size={24} />
            </div>
          ) : (
            groups.map((group) => {
              const open = !collapsed.has(group.title);
              const byStudent = group.isDailyReport && Object.keys(students).length > 0;
              return (
                <div key={group.title}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(group.title)) next.delete(group.title);
                        else next.add(group.title);
                        return next;
                      })
                    }
                    className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-[#F8FAFC]"
                  >
                    <span className="min-w-0 flex-1 text-[13px] font-semibold text-[#1E293B]">{group.title}</span>
                    <ChevronDown size={18} className={`text-[#64748B] transition-transform ${open ? "rotate-180" : ""}`} />
                  </button>
                  {open
                    ? byStudent
                      ? studentGroups(group.submissions, students).map(({ student, submissions: subs }) => {
                          const label = student === GENERAL_UNKNOWN ? tr("General / Unknown") : student;
                          return (
                            <div key={student}>
                              <div className="flex items-center gap-1.5 bg-[#F8FAFC] px-3 py-1.5">
                                <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#CBD5E1] text-[8px] font-bold text-white">
                                  {label ? label[0].toUpperCase() : "?"}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-[#475569]">{label}</span>
                                <span className="text-[10px] text-[#94A3B8]">{subs.length}</span>
                              </div>
                              {subs.map((sub) => (
                                <SubmissionRow key={sub.id} sub={sub} onOpen={onOpen} />
                              ))}
                            </div>
                          );
                        })
                      : group.submissions.map((sub) => <SubmissionRow key={sub.id} sub={sub} onOpen={onOpen} />)
                    : null}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

/** Narrow screens: bottom sheet with one card per form, then that form's list (F-025). */
export function TeacherSheet({ teacherName, submissions, titles, onOpen, onClose }: Props) {
  const cards = useMemo(() => formCardGroups(submissions, titles), [submissions, titles]);
  const [openCard, setOpenCard] = useState<number | null>(null);
  const card = openCard === null ? null : cards[openCard];
  return (
    <Sheet onClose={card ? () => setOpenCard(null) : onClose}>
      <header className="flex items-center gap-2 border-b border-[#E2E8F0] px-4 py-3">
        {card ? (
          <button type="button" onClick={() => setOpenCard(null)} aria-label={tr("Back")} className="grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F5F9]">
            <ChevronLeft size={18} />
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-[#1E293B]">{card ? card.title : teacherName}</h2>
          <p className="text-xs text-[#64748B]">{tr("{count} submissions", { count: card ? card.submissions.length : submissions.length })}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-8 w-8 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]">
          <X size={18} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {submissions.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#64748B]">{tr("No submissions in this period")}</p>
        ) : card ? (
          sortNewestFirst(card.submissions).map((sub) => (
            <button key={sub.id} type="button" onClick={() => onOpen(sub)} className="mb-2 flex w-full items-center gap-2 rounded-lg border border-[#E2E8F0] px-3 py-2.5 text-left hover:bg-[#F8FAFC]">
              <span className="min-w-0 flex-1 truncate text-sm text-[#334155]">{shortDateTime(sub.submittedAtMs)}</span>
              {sub.reviewStatus ? <ReviewBadge status={sub.reviewStatus} /> : null}
              <StatusPill status={sub.status} />
            </button>
          ))
        ) : (
          cards.map((group, index) => (
            <button
              key={`${group.title}-${index}`}
              type="button"
              onClick={() => setOpenCard(index)}
              className="mb-3 flex w-full items-center gap-3 rounded-xl border border-[#E2E8F0] p-4 text-left hover:bg-[#F8FAFC]"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-[#1E293B]">{group.title}</p>
                <p className="text-xs text-[#64748B]">
                  {tr("{count} submissions · {completed} completed", { count: group.submissions.length, completed: group.completed })}
                </p>
              </div>
              <ChevronRight size={18} className="text-[#94A3B8]" />
            </button>
          ))
        )}
      </div>
    </Sheet>
  );
}
