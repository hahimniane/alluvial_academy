"use client";

import {
  CalendarCheck,
  CircleCheck,
  CircleCheckBig,
  Headset,
  History,
  MessageSquareText,
  MessagesSquare,
  Phone,
  Receipt,
  Search,
  SearchCheck,
  TriangleAlert,
  UserSearch,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useEscape } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import { REVIEW_ACTIONS, canSubmitReview, personCode, personMatches, reviewDraft, type Person, type ReviewDraft } from "@/lib/adminNoShow";

const ACTION_ICONS: Record<string, LucideIcon> = {
  contacted_teacher: Phone,
  contacted_student_parent: MessagesSquare,
  confirmed_teacher_late: UserSearch,
  confirmed_student_late: SearchCheck,
  excused_absence: CalendarCheck,
  rescheduled_class: History,
  technical_issue_followup: Headset,
  payroll_billing_followup: Receipt,
  escalated_to_admin: TriangleAlert,
  false_alarm: CircleCheckBig,
};

function Shell({ onClose, width, height, children }: { onClose: () => void; width: string; height?: string; children: React.ReactNode }) {
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" className={`flex w-full ${width} ${height ?? "max-h-[86vh]"} flex-col overflow-hidden rounded-2xl bg-white p-6 shadow-xl`}>
        {children}
      </section>
    </div>
  );
}

/** ReviewDialog: what happened, and what was done. Nothing ticked and nothing typed cannot be sent. */
export function ReviewDialog({ subject, onCancel, onSubmit }: { subject: string; onCancel: () => void; onSubmit: (draft: ReviewDraft) => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const ready = canSubmitReview(selected, note);
  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <Shell onClose={onCancel} width="max-w-[560px]">
      <div className="flex items-center">
        <h2 className="flex-1 text-lg font-bold text-[#1E293B]">{tr("Review no-show alert")}</h2>
        <button type="button" onClick={onCancel} aria-label={tr("Close")} className="grid h-9 w-9 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]">
          <X size={20} />
        </button>
      </div>
      <p className="line-clamp-2 text-xs text-[#64748B]">{subject}</p>
      <p className="mt-[18px] text-xs font-bold text-[#334155]">{tr("Actions taken")}</p>
      <div className="mt-2.5 min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-wrap gap-2">
          {REVIEW_ACTIONS.map((action) => {
            const on = selected.has(action.key);
            const Icon = ACTION_ICONS[action.key];
            return (
              <button
                key={action.key}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(action.key)}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${on ? "border-[#BFDBFE] bg-[#DBEAFE] text-[#1E3A8A]" : "border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"}`}
              >
                {on ? <CircleCheck size={16} aria-hidden /> : <Icon size={16} aria-hidden />}
                <span className="truncate">{tr(action.label)}</span>
              </button>
            );
          })}
        </div>
      </div>
      <label className="mt-4 block">
        <span className="mb-1 block text-xs font-medium text-[#475569]">{tr("Other action or note")}</span>
        <textarea
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tr("Type what was done if it is not listed")}
          className="w-full resize-y rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
        />
      </label>
      <div className="mt-[18px] flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#2563EB] hover:bg-[#EFF6FF]">
          {tr("Cancel")}
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={() => onSubmit(reviewDraft(tr, selected, note))}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:bg-[#E2E8F0] disabled:text-[#94A3B8]"
        >
          <MessageSquareText size={16} aria-hidden />
          {tr("Submit review")}
        </button>
      </div>
    </Shell>
  );
}

/**
 * Choosing one person. `variant: "noShow"` is the alerts view's own dialog
 * (name or email, initial of either); `"staff"` is the shared
 * EmployeeSelectionDialog the dropped-out view uses (first and last name,
 * initial of the first name).
 */
export function PersonPickerDialog({
  title,
  people,
  selectedId,
  variant,
  onCancel,
  onPick,
}: {
  title: string;
  people: Person[];
  selectedId: string | null;
  variant: "noShow" | "staff";
  onCancel: () => void;
  onPick: (person: Person) => void;
}) {
  const [search, setSearch] = useState("");
  const shown = useMemo(() => (variant === "staff" && !search ? people : people.filter((p) => personMatches(p, search))), [people, search, variant]);
  return (
    <Shell onClose={onCancel} width="max-w-[500px]" height="h-[600px] max-h-[92vh]">
      <div className="flex items-center">
        <h2 className="flex-1 text-xl font-bold">{title}</h2>
        <button type="button" onClick={onCancel} aria-label={tr("Close")} className="grid h-9 w-9 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]">
          <X size={20} />
        </button>
      </div>
      <label className="mt-4 flex items-center gap-3 rounded-lg border border-[#CBD5E1] px-4 focus-within:border-[#2563EB]">
        <Search size={20} className="text-[#64748B]" aria-hidden />
        <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Search")} aria-label={tr("Search")} className="h-11 flex-1 bg-transparent text-sm outline-none" />
      </label>
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <p className="grid h-full place-items-center text-sm text-[#9CA3AF]">{tr("No users found")}</p>
        ) : (
          <ul>
            {shown.map((p) => {
              const selected = p.id === selectedId;
              const fullName = `${p.firstName} ${p.lastName}`;
              const name = fullName.trim();
              const title = variant === "staff" ? fullName : name || p.email;
              const initialSource = variant === "staff" ? p.firstName : name;
              const isStudent = p.userType.trim().toLowerCase() === "student";
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => onPick(p)} className="flex w-full items-center gap-4 rounded-lg py-2 text-left hover:bg-[#F8FAFC]">
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${selected ? "bg-[#0386FF] text-white" : "bg-[#F3F4F6] text-[#6B7280]"}`} aria-hidden>
                      {initialSource ? initialSource[0].toUpperCase() : "?"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{title}</span>
                      {isStudent ? (
                        <span className="block text-xs font-semibold text-[#059669]">{tr("ID: {studentCode}", { studentCode: personCode(p) })}</span>
                      ) : null}
                      <span className="block truncate text-xs text-[#6B7280]">{p.email}</span>
                    </span>
                    {selected ? <CircleCheck size={22} className="shrink-0 text-[#0386FF]" aria-label={tr("Selected")} /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="mt-4 flex justify-end">
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#2563EB] hover:bg-[#EFF6FF]">
          {tr("Cancel")}
        </button>
      </div>
    </Shell>
  );
}
