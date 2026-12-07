"use client";

import {
  CalendarCheck,
  CalendarDays,
  CalendarX,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Copy,
  GraduationCap,
  MessageSquareText,
  School,
  Search,
  SlidersHorizontal,
  User,
  UserX,
  X,
} from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { tr } from "@/lib/i18n";
import { getLocale } from "@/lib/localeStore";
import {
  cardDateText,
  clearedFilters,
  datePickerBounds,
  filterReports,
  hasAdvancedFilters,
  hasAnyFilters,
  isReviewed,
  monthOptions,
  monthYearLabel,
  patternsBand,
  personName,
  presenceDetail,
  reviewActionLabels,
  reviewKey,
  reviewerLabel,
  scheduleText,
  shortDayText,
  studentPresencesForDisplay,
  summaryText,
  withDateFilter,
  withLocalReview,
  withPickedDate,
  type AttendanceFilter,
  type Filters,
  type NoShowReport,
  type Person,
  type Presence,
  type ReviewDraft,
} from "@/lib/adminNoShow";
import type { SnackTone } from "../ui";
import { PersonPickerDialog, ReviewDialog } from "./dialogs";
import { copyText, errorText, markReviewed } from "./noShowIo";

const RED = "#EF4444";
const AMBER = "#F59E0B";
const SLATE = "#64748B";
const BLUE = "#1a6ef5";

type Props = {
  loading: boolean;
  enriching: boolean;
  error: string | null;
  reports: NoShowReport[];
  teachers: Person[];
  students: Person[];
  month: Date | null;
  filters: Filters;
  setFilters: (update: (f: Filters) => Filters) => void;
  onMonth: (month: Date | null) => void;
  onRetry: () => void;
  patchReport: (match: (r: NoShowReport) => boolean, change: (r: NoShowReport) => NoShowReport) => void;
  say: (text: string, tone?: SnackTone) => void;
};

/** The "Did not show up" view: patterns band, filters, and the alert cards. */
export function AlertsView(props: Props) {
  const { loading, error, onRetry } = props;
  if (loading) {
    return (
      <div className="grid flex-1 place-items-center" role="status" aria-label={tr("Loading")}>
        <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#2563EB]" />
      </div>
    );
  }
  if (error !== null) {
    return (
      <div className="grid flex-1 place-items-center">
        <div className="flex flex-col items-center">
          <CircleAlert size={40} color={RED} aria-hidden />
          <p className="mt-3 text-sm text-[#64748B]">{tr("Couldn't load no-show alerts")}</p>
          <button type="button" onClick={onRetry} className="mt-3 rounded-full border border-[#CBD5E1] px-4 py-1.5 text-sm font-semibold text-[#2563EB] hover:bg-[#EFF6FF]">
            {tr("Retry")}
          </button>
        </div>
      </div>
    );
  }
  return <Loaded {...props} />;
}

function Loaded({ enriching, reports, teachers, students, month, filters, setFilters, onMonth, patchReport, say }: Props) {
  const [advanced, setAdvanced] = useState(false);
  const [picker, setPicker] = useState<"teacher" | "student" | null>(null);
  const [reviewTarget, setReviewTarget] = useState<NoShowReport | null>(null);
  const [reviewing, setReviewing] = useState<Set<string>>(new Set());

  const people = useMemo(() => [...teachers, ...students], [teachers, students]);
  const rows = useMemo(() => filterReports(reports, filters, people, enriching), [reports, filters, people, enriching]);
  const band = patternsBand(rows);
  const selectedTeacher = teachers.find((p) => p.id === filters.teacherId) ?? null;
  const selectedStudent = students.find((p) => p.id === filters.studentId) ?? null;

  const submitReview = async (r: NoShowReport, draft: ReviewDraft) => {
    const key = reviewKey(r);
    setReviewTarget(null);
    setReviewing((s) => new Set(s).add(key));
    try {
      const { uid, reviewer, reviewedAt } = await markReviewed(r, draft);
      patchReport((x) => reviewKey(x) === key, (x) => withLocalReview(x, uid, reviewer, draft, reviewedAt));
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setReviewing((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  };

  const copySummary = async (r: NoShowReport) => {
    await copyText(summaryText(tr, r, filters.studentId));
    say(tr("No-show summary copied"), "ok");
  };

  const chip = (label: string, selected: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${selected ? "border-[#1a6ef5] bg-[#EFF6FF] text-[#1a6ef5]" : "border-[#E2E8F0] text-[#64748B] hover:bg-[#F8FAFC]"}`}
    >
      {label}
    </button>
  );
  const setAttendance = (attendance: AttendanceFilter) => setFilters((f) => ({ ...f, attendance }));
  const advancedOn = hasAdvancedFilters(filters);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Patterns band */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 bg-white px-3.5 pb-1.5 pt-2">
        <Metric icon={<CalendarX size={14} color={SLATE} />} color={SLATE} label={tr("Total")} value={band.total} />
        <Metric icon={<UserX size={14} color={RED} />} color={RED} label={tr("Teacher no-shows")} value={band.teacher} />
        <Metric icon={<School size={14} color={AMBER} />} color={AMBER} label={tr("Student no-shows")} value={band.student} />
        <Metric icon={<MessageSquareText size={14} color="#3B82F6" />} color="#3B82F6" label={tr("Needs review")} value={band.pending} />
        {band.topText ? <p className="ml-2 max-w-[520px] truncate text-[11px] font-semibold text-[#64748B]">{`${tr("Most no-shows")}: ${band.topText}`}</p> : null}
        {enriching ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#DBEAFE] border-t-[#2563EB]" role="status" aria-label={tr("Loading")} /> : null}
      </div>

      {/* Filters */}
      <div className="bg-white px-3.5 pb-2 pt-1.5">
        <div className="flex items-center gap-2">
          <label className="flex h-[34px] flex-1 items-center gap-2 rounded-lg border border-[#94A3B8] px-2.5 focus-within:border-[#2563EB]">
            <Search size={16} className="text-[#64748B]" aria-hidden />
            <input
              value={filters.search}
              onChange={(e) => {
                const search = e.target.value;
                setFilters((f) => ({ ...f, search }));
              }}
              placeholder={tr("Search teacher, reporter, or class")}
              aria-label={tr("Search teacher, reporter, or class")}
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
            />
          </label>
          <MonthPicker month={month} onMonth={onMonth} />
          <button
            type="button"
            onClick={() => setAdvanced((v) => !v)}
            aria-expanded={advanced}
            className={`inline-flex h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-bold ${advancedOn ? "border-[#1a6ef5] text-[#1a6ef5]" : "border-[#E2E8F0] text-[#64748B]"}`}
          >
            {advanced ? <ChevronUp size={16} aria-hidden /> : <SlidersHorizontal size={16} aria-hidden />}
            <span className="truncate">{advanced ? tr("Hide") : tr("Filters")}</span>
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {chip(tr("All"), !hasAnyFilters(filters), () => setFilters(clearedFilters))}
          {chip(tr("Teacher no-show"), filters.type === "teacher", () => setFilters((f) => ({ ...f, type: "teacher" })))}
          {chip(tr("Student no-show"), filters.type === "student", () => setFilters((f) => ({ ...f, type: "student" })))}
          {chip(tr("Needs review"), filters.status === "pending", () => setFilters((f) => ({ ...f, status: f.status === "pending" ? "all" : "pending" })))}
          {chip(tr("Reviewed"), filters.status === "reviewed", () => setFilters((f) => ({ ...f, status: f.status === "reviewed" ? "all" : "reviewed" })))}
          {chip(tr("All dates"), filters.date === "all", () => setFilters((f) => withDateFilter(f, "all", new Date())))}
          {month === null ? (
            <>
              {chip(tr("Today"), filters.date === "today", () => setFilters((f) => withDateFilter(f, "today", new Date())))}
              {chip(tr("Last 7 days"), filters.date === "7d", () => setFilters((f) => withDateFilter(f, "7d", new Date())))}
              {chip(tr("Last 30 days"), filters.date === "30d", () => setFilters((f) => withDateFilter(f, "30d", new Date())))}
            </>
          ) : null}
        </div>
        {advanced ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-2">
            <PersonButton
              label={tr("Teacher|filter")}
              value={selectedTeacher ? personName(selectedTeacher) : tr("All")}
              icon={<User size={16} />}
              hasValue={selectedTeacher !== null}
              onOpen={() => teachers.length > 0 && setPicker("teacher")}
              onClear={() => setFilters((f) => ({ ...f, teacherId: null }))}
            />
            <PersonButton
              label={tr("Student|filter")}
              value={selectedStudent ? personName(selectedStudent) : tr("All")}
              icon={<GraduationCap size={16} />}
              hasValue={selectedStudent !== null}
              onOpen={() => students.length > 0 && setPicker("student")}
              onClear={() => setFilters((f) => ({ ...f, studentId: null }))}
            />
            <DateButton label={tr("From")} date={filters.from} initial={filters.from} onPick={(d) => setFilters((f) => withPickedDate(f, true, d))} />
            <DateButton label={tr("To")} date={filters.to} initial={filters.to ?? filters.from} onPick={(d) => setFilters((f) => withPickedDate(f, false, d))} />
            {chip(tr("All attendance"), filters.attendance === "all", () => setAttendance("all"))}
            {chip(tr("Never joined"), filters.attendance === "never_joined", () => setAttendance("never_joined"))}
            {chip(tr("Joined late"), filters.attendance === "late", () => setAttendance("late"))}
            {chip(tr("Had presence"), filters.attendance === "present", () => setAttendance("present"))}
          </div>
        ) : null}
      </div>

      {/* List */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <div className="grid h-full place-items-center">
            <div className="flex flex-col items-center">
              <CalendarCheck size={44} className="text-[#E0E0E0]" aria-hidden />
              <p className="mt-3 text-sm text-[#94A3B8]">{tr("No no-show alerts")}</p>
            </div>
          </div>
        ) : (
          <div className="px-3 pb-6 pt-3">
            {rows.map((r) => (
              <AlertCard
                key={reviewKey(r)}
                report={r}
                studentId={filters.studentId}
                busy={reviewing.has(reviewKey(r))}
                onCopy={() => void copySummary(r)}
                onReview={() => setReviewTarget(r)}
              />
            ))}
          </div>
        )}
      </div>

      {picker ? (
        <PersonPickerDialog
          variant="noShow"
          title={picker === "teacher" ? tr("Select Teacher") : tr("Select Student")}
          people={picker === "teacher" ? teachers : students}
          selectedId={picker === "teacher" ? filters.teacherId : filters.studentId}
          onCancel={() => setPicker(null)}
          onPick={(p) => {
            const which = picker;
            setPicker(null);
            setFilters((f) => (which === "teacher" ? { ...f, teacherId: p.id } : { ...f, studentId: p.id }));
          }}
        />
      ) : null}
      {reviewTarget ? <ReviewDialog subject={reviewTarget.shiftName} onCancel={() => setReviewTarget(null)} onSubmit={(draft) => void submitReview(reviewTarget, draft)} /> : null}
    </div>
  );
}

function Metric({ icon, color, label, value }: { icon: ReactNode; color: string; label: string; value: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-[9px] py-1.5" style={{ backgroundColor: `${color}14` }}>
      {icon}
      <span className="text-xs font-extrabold text-[#1E293B]">{value}</span>
      <span className="text-[10px] font-semibold text-[#64748B]">{label}</span>
    </span>
  );
}

function MonthPicker({ month, onMonth }: { month: Date | null; onMonth: (m: Date | null) => void }) {
  const locale = getLocale() === "fr" ? "fr" : "en";
  const options = monthOptions(new Date());
  const active = month !== null;
  const value = month === null ? "-1" : String(options.findIndex((m) => m.getFullYear() === month.getFullYear() && m.getMonth() === month.getMonth()));
  return (
    <label
      title={tr("Month")}
      className={`relative inline-flex h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold ${active ? "border-[#1a6ef5] text-[#1a6ef5]" : "border-[#E2E8F0] text-[#64748B]"}`}
    >
      <CalendarDays size={16} aria-hidden />
      <span>{month === null ? tr("Latest") : monthYearLabel(month, locale)}</span>
      <ChevronDown size={18} aria-hidden />
      <select
        aria-label={tr("Month")}
        value={value}
        onChange={(e) => {
          const i = Number(e.target.value);
          onMonth(i < 0 ? null : options[i]);
        }}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        <option value="-1">{tr("Latest")}</option>
        <option disabled>──────────</option>
        {options.map((m, i) => (
          <option key={i} value={String(i)}>
            {monthYearLabel(m, locale)}
          </option>
        ))}
      </select>
    </label>
  );
}

function PersonButton({ label, value, icon, hasValue, onOpen, onClear }: { label: string; value: string; icon: ReactNode; hasValue: boolean; onOpen: () => void; onClear: () => void }) {
  return (
    <div className={`flex w-[250px] items-center gap-2 rounded-[9px] border bg-white px-2.5 py-2 ${hasValue ? "border-[#1a6ef5]" : "border-[#E2E8F0]"}`}>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <span style={{ color: hasValue ? BLUE : SLATE }}>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[9px] font-bold text-[#94A3B8]">{label}</span>
          <span className="block truncate text-xs font-semibold text-[#1E293B]">{value}</span>
        </span>
        {hasValue ? null : <ChevronDown size={16} color={SLATE} aria-hidden />}
      </button>
      {hasValue ? (
        <button type="button" onClick={onClear} aria-label={tr("Clear")} className="grid h-7 w-7 place-items-center rounded-full hover:bg-[#F1F5F9]">
          <X size={15} color={SLATE} />
        </button>
      ) : null}
    </div>
  );
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function DateButton({ label, date, initial, onPick }: { label: string; date: Date | null; initial: Date | null; onPick: (d: Date) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const bounds = datePickerBounds(new Date());
  const open = () => {
    const el = input.current;
    if (!el) return;
    el.value = isoDay(initial ?? new Date());
    try {
      el.showPicker();
    } catch {
      el.focus();
      el.click();
    }
  };
  return (
    <span className="relative inline-flex">
      <button type="button" onClick={open} className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC]">
        <CalendarIcon size={14} aria-hidden />
        <span className="truncate">{date ? shortDayText(date) : label}</span>
      </button>
      <input
        ref={input}
        type="date"
        tabIndex={-1}
        aria-label={label}
        min={isoDay(bounds.first)}
        max={isoDay(bounds.last)}
        onChange={(e) => {
          const [y, m, d] = e.target.value.split("-").map(Number);
          if (y && m && d) onPick(new Date(y, m - 1, d));
        }}
        className="pointer-events-none absolute bottom-0 left-0 h-0 w-0 opacity-0"
      />
    </span>
  );
}

function Pill({ label, color }: { label: string; color: string }) {
  return (
    <span className="rounded-full px-[9px] py-[3px] text-[11px] font-semibold" style={{ color, backgroundColor: `${color}1F` }}>
      {label}
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="rounded-md bg-[#F1F5F9] px-[9px] py-1 text-[11px] text-[#64748B]">{children}</span>;
}

function PresenceRow({ presence, color }: { presence: Presence; color: string }) {
  const roleLabel = presence.role === "teacher" ? tr("Teacher") : tr("Student");
  const name = presence.name.trim() ? presence.name : roleLabel;
  return (
    <div className="flex items-start gap-2">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px]" style={{ backgroundColor: `${color}1F` }}>
        {presence.role === "teacher" ? <UserX size={14} color={color} /> : <School size={14} color={color} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold text-[#334155]">{presence.role === "teacher" ? tr("Teacher: {name}", { name }) : tr("Student: {name}", { name })}</span>
        <span className="mt-0.5 block text-[11px] text-[#64748B]">{presenceDetail(tr, presence)}</span>
      </span>
    </div>
  );
}

function AlertCard({ report: r, studentId, busy, onCopy, onReview }: { report: NoShowReport; studentId: string | null; busy: boolean; onCopy: () => void; onReview: () => void }) {
  const typeColor = r.isTeacherNoShow ? RED : AMBER;
  const reviewed = isReviewed(r);
  const schedule = scheduleText(r);
  const presences = [...(r.teacherPresence ? [{ p: r.teacherPresence, color: RED }] : []), ...studentPresencesForDisplay(r, studentId).map((p) => ({ p, color: AMBER }))];
  const reviewer = reviewerLabel(r);
  const labels = reviewed ? reviewActionLabels(tr, r) : [];
  const note = r.reviewNote?.trim() ?? "";
  const showReview = reviewed && (reviewer !== "" || labels.length > 0 || note !== "");
  const when = r.occurredAt ?? r.createdAt;

  return (
    <article className="mb-2.5 rounded-xl border border-[#E2E8F0] bg-white p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-lg" style={{ backgroundColor: `${typeColor}1F` }}>
          <CalendarX size={16} color={typeColor} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-[13px] font-bold">{r.shiftName}</h3>
          {when ? <p className="text-[11px] text-[#94A3B8]">{cardDateText(when)}</p> : null}
        </div>
        <span className="rounded-full px-[9px] py-1 text-[10px] font-bold" style={{ color: reviewed ? "#10B981" : AMBER, backgroundColor: reviewed ? "#10B9811F" : `${AMBER}1F` }}>
          {reviewed ? tr("Reviewed") : tr("Needs review")}
        </span>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {r.isTeacherNoShow ? <Pill label={tr("Teacher no-show")} color={RED} /> : null}
        {r.isStudentNoShow ? <Pill label={tr("Student no-show")} color={AMBER} /> : null}
        {r.reporterName ? <Tag>{tr("Reported by {name}", { name: r.reporterName })}</Tag> : null}
        {r.teacherName ? <Tag>{tr("Teacher: {name}", { name: r.teacherName })}</Tag> : null}
      </div>
      {schedule || r.detectedAfterMinutes !== null ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {schedule ? <Tag>{tr("Scheduled: {date}", { date: schedule })}</Tag> : null}
          {r.detectedAfterMinutes !== null ? <Tag>{tr("Flagged after {minutes} min", { minutes: r.detectedAfterMinutes })}</Tag> : null}
        </div>
      ) : null}
      {presences.length ? (
        <div className="mt-2.5 divide-y divide-[#E2E8F0]">
          {presences.map(({ p, color }, i) => (
            <div key={i} className={i > 0 ? "pt-[5px]" : ""} style={i < presences.length - 1 ? { paddingBottom: 5 } : undefined}>
              <PresenceRow presence={p} color={color} />
            </div>
          ))}
        </div>
      ) : null}
      {showReview ? (
        <div className="mt-2.5">
          <div className="flex flex-wrap gap-2">
            {reviewer ? <Tag>{tr("Reviewed by {name}", { name: reviewer })}</Tag> : null}
            {labels.map((label, i) => (
              <Tag key={i}>{label}</Tag>
            ))}
          </div>
          {note ? <p className="mt-2 line-clamp-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-[9px] py-[7px] text-[11px] text-[#64748B]">{tr("Note: {note}", { note })}</p> : null}
        </div>
      ) : null}
      <div className="mt-2.5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCopy} className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#F8FAFC]">
          <Copy size={16} color={SLATE} aria-hidden />
          {tr("Copy summary")}
        </button>
        {!reviewed ? (
          <button
            type="button"
            disabled={busy}
            onClick={onReview}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#F8FAFC] disabled:opacity-60"
          >
            {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#DBEAFE] border-t-[#2563EB]" aria-hidden /> : <Check size={16} color="#10B981" aria-hidden />}
            {tr("Mark reviewed")}
          </button>
        ) : null}
      </div>
    </article>
  );
}

