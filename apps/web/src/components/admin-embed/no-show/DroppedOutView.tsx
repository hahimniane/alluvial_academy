"use client";

import { ChevronLeft, ChevronRight, Clock, MessageSquareText, RadioTower, Search, UserSearch, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useEscape } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import { getLocale } from "@/lib/localeStore";
import {
  OVERVIEW_FILTERS,
  dropReviewLabels,
  dropReviewer,
  filterCounts,
  formatDuration,
  localDropReview,
  occasionClock,
  occasionStudentLine,
  occasionSubject,
  occasionWhen,
  periodLabel,
  periodStart,
  scoreboard,
  spellLine,
  visibleTeachers,
  withDrops,
  type DropReview,
  type Occasion,
  type OverviewFilter,
  type Period,
  type Person,
  type ReviewDraft,
  type TeacherReport,
} from "@/lib/adminNoShow";
import type { SnackTone } from "../ui";
import { PersonPickerDialog, ReviewDialog } from "./dialogs";
import { errorText, fetchOverview, fetchStaff, reviewDrop } from "./noShowIo";

const FILTER_LABELS: Record<OverviewFilter, string> = {
  all: "Everyone",
  neverReturned: "Never got back",
  leftWaiting: "Left a student waiting",
  needsReview: "Needs review",
  repeated: "More than once",
};

/** ConnectionOverviewCard(filling: true): who dropped out of class, and for how long. */
export function DroppedOutView({ say }: { say: (text: string, tone?: SnackTone) => void }) {
  const [period, setPeriod] = useState<Period>("weekly");
  const [stepsBack, setStepsBack] = useState(0);
  const [loading, setLoading] = useState(true);
  const [teachers, setTeachers] = useState<TeacherReport[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<OverviewFilter>("all");
  const [staff, setStaff] = useState<Person[]>([]);
  const [picked, setPicked] = useState<Person | null>(null);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState<TeacherReport | null>(null);
  const generation = useRef(0);

  const start = periodStart(period, stepsBack, new Date());
  const startMs = start.getTime();

  const load = useCallback(async (p: Period, s: Date) => {
    const gen = ++generation.current;
    setLoading(true);
    const result = await fetchOverview(p, s);
    if (gen !== generation.current) return;
    setTeachers(result);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(period, new Date(startMs));
  }, [load, period, startMs]);

  useEffect(() => {
    fetchStaff()
      .then(setStaff)
      .catch(() => {});
  }, []);

  const step = (delta: number) => {
    const next = stepsBack + delta;
    if (next < 0) return;
    setStepsBack(next);
  };

  const locale = getLocale() === "fr" ? "fr" : "en";
  const dropped = withDrops(teachers);
  const visible = visibleTeachers(teachers, query, filter, picked?.id ?? null);
  const counts = filterCounts(teachers);
  const current = stepsBack === 0;
  const board = scoreboard(dropped);

  return (
    <div className="flex min-h-0 flex-1 flex-col p-5">
      <div className="flex items-center gap-2.5">
        <RadioTower size={22} aria-hidden />
        <h2 className="flex-1 text-base font-bold">{tr("Teacher connections")}</h2>
        <div className="inline-flex overflow-hidden rounded-full border border-[#79747E] text-sm" role="radiogroup">
          {(["weekly", "monthly"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={period === value}
              onClick={() => {
                if (value === period) return;
                setPeriod(value);
                setStepsBack(0);
              }}
              className={`px-3 py-1.5 font-medium ${period === value ? "bg-[#E8DEF8] text-[#1D192B]" : "text-[#49454F] hover:bg-[#F3EDF7]"} ${value === "monthly" ? "border-l border-[#79747E]" : ""}`}
            >
              {value === "weekly" ? (current ? tr("This week") : tr("Weekly")) : current ? tr("This month") : tr("Monthly")}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex items-center">
        <button
          type="button"
          disabled={loading}
          onClick={() => step(1)}
          title={period === "monthly" ? tr("Previous month") : tr("Previous week")}
          aria-label={period === "monthly" ? tr("Previous month") : tr("Previous week")}
          className="grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F5F9] disabled:opacity-40"
        >
          <ChevronLeft size={22} />
        </button>
        <p className="text-sm font-semibold">{periodLabel(period, start, locale)}</p>
        <button
          type="button"
          disabled={loading || current}
          onClick={() => step(-1)}
          title={period === "monthly" ? tr("Next month") : tr("Next week")}
          aria-label={period === "monthly" ? tr("Next month") : tr("Next week")}
          className="grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F5F9] disabled:opacity-40"
        >
          <ChevronRight size={22} />
        </button>
      </div>
      <p className="mt-1 text-xs text-[#64748B]">{tr("Who is dropping out of class, and how much lesson time it costs.")}</p>

      {loading ? (
        <div className="grid place-items-center py-7" role="status" aria-label={tr("Loading")}>
          <span className="h-[22px] w-[22px] animate-spin rounded-full border-[2.5px] border-[#DBEAFE] border-t-[#2563EB]" />
        </div>
      ) : dropped.length === 0 ? (
        <p className="mt-4 text-sm text-[#64748B]">{tr("No connection problems recorded for this period.")}</p>
      ) : (
        <>
          <div className="mt-4 flex rounded-[14px] bg-[#E6E0E9]/50 px-4 py-3.5">
            <Figure value={String(board.affected)} label={tr("Teachers affected")} />
            <Figure value={String(board.drops)} label={tr("Times dropped")} />
            <Figure value={board.timeLost} label={tr("Lesson time lost")} />
            <Figure value={String(board.neverReturned)} label={tr("Never got back")} />
          </div>
          <div className="mt-3.5">
            <label className="flex items-center gap-2 rounded-xl border border-[#79747E] px-3 focus-within:border-[#2563EB]">
              <Search size={20} className="text-[#49454F]" aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search by teacher, class or student")} aria-label={tr("Search by teacher, class or student")} className="h-10 flex-1 bg-transparent text-sm outline-none" />
              {query ? (
                <button type="button" onClick={() => setQuery("")} aria-label={tr("Clear")} className="grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F5F9]">
                  <X size={18} />
                </button>
              ) : null}
            </label>
            {staff.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setPicking(true)} className="inline-flex items-center gap-2 rounded-full border border-[#79747E] px-4 py-2 text-sm font-medium text-[#6750A4] hover:bg-[#F3EDF7]">
                  <UserSearch size={18} aria-hidden />
                  {picked === null ? tr("Select Teacher") : `${picked.firstName} ${picked.lastName}`.trim()}
                </button>
                {picked !== null ? (
                  <button type="button" onClick={() => setPicked(null)} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-[#6750A4] hover:bg-[#F3EDF7]">
                    <X size={16} aria-hidden />
                    {tr("Everyone")}
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="mt-2.5 flex flex-wrap gap-2">
              {OVERVIEW_FILTERS.map((value) => {
                const count = counts[value];
                const disabled = count === 0 && value !== "all";
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={filter === value}
                    disabled={disabled}
                    onClick={() => setFilter(value)}
                    className={`rounded-lg border px-3 py-1 text-sm ${filter === value ? "border-transparent bg-[#E8DEF8] text-[#1D192B]" : "border-[#79747E] text-[#49454F] hover:bg-[#F3EDF7]"} disabled:border-[#1D1B20]/10 disabled:text-[#1D1B20]/40 disabled:hover:bg-transparent`}
                  >
                    {`${tr(FILTER_LABELS[value])} (${count})`}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            {visible.length === 0 ? (
              <p className="py-4 text-sm text-[#64748B]">{tr("Nobody matches “{query}”.", { query })}</p>
            ) : (
              <ul className="divide-y divide-[#CAC4D0]">
                {visible.map((teacher) => (
                  <li key={teacher.uid}>
                    <TeacherRow teacher={teacher} onOpen={() => setOpen(teacher)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {picking ? (
        <PersonPickerDialog
          variant="staff"
          title={tr("Select Teacher")}
          people={staff}
          selectedId={picked?.id ?? null}
          onCancel={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false);
            setPicked(p);
          }}
        />
      ) : null}
      {open ? <TeacherClassesDialog teacher={open} onClose={() => setOpen(null)} say={say} /> : null}
    </div>
  );
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex-1">
      <p className="text-[22px] font-bold">{value}</p>
      <p className="text-xs text-[#64748B]">{label}</p>
    </div>
  );
}

function classesLine(teacher: TeacherReport) {
  const classes = tr("{count} classes", { count: teacher.classes });
  return teacher.counted.neverReturned > 0 ? `${classes} · ${tr("did not get back into {count}", { count: teacher.counted.neverReturned })}` : classes;
}

function TeacherRow({ teacher, onOpen }: { teacher: TeacherReport; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-[#F8FAFC]">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{teacher.name ?? teacher.uid}</span>
        <span className="block truncate text-xs text-[#64748B]">{classesLine(teacher)}</span>
      </span>
      <Stat value={String(teacher.counted.drops)} sub={tr("Times dropped")} />
      <Stat value={formatDuration(teacher.counted.secondsLost)} sub={tr("Lesson time lost")} />
      <ChevronRight size={20} className="text-[#64748B]" aria-hidden />
    </button>
  );
}

function Stat({ value, sub }: { value: string; sub: string }) {
  return (
    <span className="flex flex-col items-end">
      <span className="text-base font-bold">{value}</span>
      <span className="text-xs text-[#64748B]">{sub}</span>
    </span>
  );
}

/** _TeacherClassesDialog: one teacher's classes, each reviewable. */
function TeacherClassesDialog({ teacher, onClose, say }: { teacher: TeacherReport; onClose: () => void; say: (text: string, tone?: SnackTone) => void }) {
  // Reviews made in this dialog show at once, without reloading the period.
  const [justReviewed, setJustReviewed] = useState<Record<string, DropReview>>({});
  const [reviewing, setReviewing] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<Occasion | null>(null);

  useEscape(onClose);

  const reviewFor = (o: Occasion) => justReviewed[o.shiftId ?? ""] ?? o.review;

  const submit = async (o: Occasion, draft: ReviewDraft) => {
    const shiftId = o.shiftId ?? "";
    setTarget(null);
    setReviewing((s) => new Set(s).add(shiftId));
    try {
      const reviewerName = await reviewDrop(shiftId, draft);
      setJustReviewed((m) => ({ ...m, [shiftId]: localDropReview(reviewerName, draft) }));
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setReviewing((s) => {
        const next = new Set(s);
        next.delete(shiftId);
        return next;
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" className="flex max-h-[640px] w-full max-w-[620px] flex-col overflow-hidden rounded-[28px] bg-white p-5 shadow-xl">
        <div className="flex items-start">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold">{teacher.name ?? teacher.uid}</h2>
            <p className="text-xs text-[#64748B]">
              {`${tr("{count} classes", { count: teacher.classes })} · ${teacher.counted.drops} ${tr("Times dropped").toLowerCase()} · ${formatDuration(teacher.counted.secondsLost)}`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F5F9]">
            <X size={20} />
          </button>
        </div>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          {teacher.occasions.map((o, i) => {
            const review = reviewFor(o);
            const students = occasionStudentLine(o);
            const busy = reviewing.has(o.shiftId ?? "");
            return (
              <div key={i} className="mb-2.5 rounded-[14px] border border-[#CAC4D0] p-3.5">
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 font-bold">{occasionWhen(o.startedAt)}</p>
                  <p className="text-xs text-[#64748B]">{`${tr("{count} drop(s)", { count: o.drops })} · ${formatDuration(o.secondsLost)}`}</p>
                  <span className="rounded-full px-[9px] py-1 text-[10px] font-bold" style={{ color: review ? "#10B981" : "#F59E0B", backgroundColor: review ? "#10B9811F" : "#F59E0B1F" }}>
                    {review ? tr("Reviewed") : tr("Needs review")}
                  </span>
                </div>
                {o.endedAt ? (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#64748B]">
                    <Clock size={13} aria-hidden />
                    {tr("Class ran {from} – {to}", { from: occasionClock(o.startedAt ?? o.endedAt), to: occasionClock(o.endedAt) })}
                  </p>
                ) : null}
                {o.className ? <p className="mt-0.5 text-sm">{o.className}</p> : null}
                {students ? <p className="text-xs text-[#64748B]">{tr("With {students}", { students })}</p> : null}
                <div className="mt-2">
                  {o.spells.map((s, j) => (
                    <div key={j} className="pt-[3px]">
                      <p className="text-xs text-[#64748B]">{spellLine(tr, s)}</p>
                      {s.studentsWaiting.length ? (
                        <p className="text-xs font-semibold text-[#FF6F00]">{tr("{students} was left waiting", { students: s.studentsWaiting.join(", ") })}</p>
                      ) : s.roomWasEmpty ? (
                        <p className="text-xs text-[#64748B]">{tr("nobody was left in the room")}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
                {review === null ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => o.shiftId && setTarget(o)}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium text-[#6750A4] hover:bg-[#F3EDF7] disabled:opacity-60"
                  >
                    {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#E8DEF8] border-t-[#6750A4]" aria-hidden /> : <MessageSquareText size={16} aria-hidden />}
                    {tr("Mark reviewed")}
                  </button>
                ) : (
                  <div className="pt-2">
                    {dropReviewer(review) ? <p className="text-xs text-[#64748B]">{tr("Reviewed by {name}", { name: dropReviewer(review) })}</p> : null}
                    {dropReviewLabels(review).length ? (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {dropReviewLabels(review).map((label, k) => (
                          <span key={k} className="rounded-lg border border-[#CAC4D0] px-2 py-0.5 text-xs">
                            {label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {review.note !== null ? <p className="text-xs text-[#64748B]">{tr("Note: {note}", { note: review.note })}</p> : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {teacher.platformDrops > 0 ? (
          <p className="mt-2.5 text-xs text-[#64748B]">
            {tr("A further {count} interruption(s) came from the classroom system itself. Those are ours, and are not counted above.", { count: teacher.platformDrops })}
          </p>
        ) : null}
      </section>
      {target ? <ReviewDialog subject={occasionSubject(target)} onCancel={() => setTarget(null)} onSubmit={(draft) => void submit(target, draft)} /> : null}
    </div>
  );
}
