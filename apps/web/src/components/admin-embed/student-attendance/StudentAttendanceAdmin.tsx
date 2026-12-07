"use client";

import { httpsCallable } from "firebase/functions";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CalendarCheck, CalendarX, ChevronLeft, ChevronRight, Clock, Presentation, RefreshCw, Search, Timer, type LucideIcon } from "lucide-react";
import { functions } from "@/lib/firebase";
import { useLocale } from "@/lib/i18n";
import {
  attendanceWords,
  canMoveNext,
  filterStudents,
  hoursValue,
  initialOf,
  movedReference,
  overviewRequest,
  parseOverview,
  periodLabel,
  ratePercent,
  type AttendanceOverview,
  type AttendanceRow,
  type AttendanceWords,
  type Period,
} from "@/lib/adminStudentAttendance";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";

type Load = { state: "loading"; previous: AttendanceOverview | null } | { state: "error" } | { state: "ready"; overview: AttendanceOverview };

/**
 * Student Attendance (AdminStudentAttendanceScreen, dashboard case 34) for
 * admins inside the Flutter dashboard. Same callable, same period stepping,
 * same cards and search.
 */
export function StudentAttendanceAdmin() {
  const { access } = useEmbeddedAdmin("studentAttendance");
  const words = attendanceWords(useLocale() === "fr" ? "fr" : "en");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={words.title} />;
  return <StudentAttendancePage />;
}

function StudentAttendancePage() {
  const locale = useLocale() === "fr" ? "fr" : "en";
  const words = attendanceWords(locale);
  const [period, setPeriod] = useState<Period>("weekly");
  const [reference, setReference] = useState<Date>(() => new Date());
  const [load, setLoad] = useState<Load>({ state: "loading", previous: null });
  const [search, setSearch] = useState("");
  const [width, setWidth] = useState(1200);
  const run = useRef(0);
  const shown = useRef<AttendanceOverview | null>(null);

  const fetchOverview = useCallback(async (nextPeriod: Period, nextReference: Date, forceRefresh: boolean) => {
    const mine = ++run.current;
    // While a new answer loads, the header keeps the last one (FutureBuilder keeps its data).
    setLoad({ state: "loading", previous: shown.current });
    try {
      const result = await httpsCallable(functions, "getAdminStudentAttendanceOverview")(overviewRequest(nextPeriod, nextReference, forceRefresh));
      if (mine !== run.current) return;
      const overview = parseOverview(result.data);
      shown.current = overview;
      setLoad({ state: "ready", overview });
    } catch {
      if (mine !== run.current) return;
      shown.current = null;
      setLoad({ state: "error" });
    }
  }, []);

  useEffect(() => {
    void fetchOverview("weekly", reference, false);
    // First load only; later loads go through the handlers below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchOverview]);

  useEffect(() => {
    const measure = () => setWidth(window.innerWidth);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const choosePeriod = (next: Period) => {
    if (next === period) return;
    const now = new Date();
    setPeriod(next);
    setReference(now);
    void fetchOverview(next, now, false);
  };

  const move = (direction: number) => {
    const next = movedReference(period, reference, direction);
    setReference(next);
    void fetchOverview(period, next, false);
  };

  const reload = (forceRefresh: boolean) => void fetchOverview(period, reference, forceRefresh);

  const headerOverview = load.state === "ready" ? load.overview : load.state === "loading" ? load.previous : null;
  const nextEnabled = canMoveNext(period, reference, new Date());

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F7FB] text-[#0F172A]">
      <header className="border-b border-[#E2E8F0] bg-white px-6 pb-[18px] pt-5">
        {/* Flutter lays the header out inside 24px padding: narrow under 760px of content. */}
        <div className={width - 48 < 760 ? "flex flex-col items-start gap-4" : "flex items-center gap-5"}>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-extrabold text-[#0F172A]">{words.title}</h1>
            <p className="mt-[5px] text-[13px] text-[#64748B]">{words.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PeriodButton label={words.weekly} selected={period === "weekly"} onClick={() => choosePeriod("weekly")} />
            <PeriodButton label={words.monthly} selected={period === "monthly"} onClick={() => choosePeriod("monthly")} />
            <button
              type="button"
              title={words.refresh}
              aria-label={words.refresh}
              onClick={() => reload(true)}
              className="grid h-10 w-10 place-items-center rounded-full bg-[#E3E8F4] text-[#334155] hover:bg-[#D6DEEE]"
            >
              <RefreshCw size={22} />
            </button>
          </div>
        </div>
        <div className="mt-4 flex items-center">
          <button type="button" title={words.previous} aria-label={words.previous} onClick={() => move(-1)} className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-black/5">
            <ChevronLeft size={24} />
          </button>
          <p className="min-w-0 flex-1 text-center text-sm font-bold text-[#334155]">{periodLabel(headerOverview, locale)}</p>
          <button
            type="button"
            title={words.next}
            aria-label={words.next}
            disabled={!nextEnabled}
            onClick={() => move(1)}
            className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-black/5 disabled:cursor-default disabled:text-[#CBD5E1] disabled:hover:bg-transparent"
          >
            <ChevronRight size={24} />
          </button>
        </div>
      </header>

      <main className="flex flex-1 flex-col">
        {load.state === "loading" ? (
          <div className="grid flex-1 place-items-center py-16" role="status" aria-label="Loading">
            <div className="h-9 w-9 animate-spin rounded-full border-4 border-[#BFDBFE] border-t-[#2563EB]" />
          </div>
        ) : load.state === "error" ? (
          <ErrorState words={words} onRetry={() => reload(false)} />
        ) : (
          <Overview overview={load.overview} words={words} width={width} search={search} onSearch={setSearch} />
        )}
      </main>
    </div>
  );
}

function PeriodButton({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`h-10 rounded-full px-6 text-sm font-medium ${selected ? "bg-[#DBEAFE] text-[#1D4ED8]" : "bg-[#F1F5F9] text-[#475569]"} hover:brightness-95`}
    >
      {label}
    </button>
  );
}

function Overview({ overview, words, width, search, onSearch }: { overview: AttendanceOverview; words: AttendanceWords; width: number; search: string; onSearch: (value: string) => void }) {
  const students = useMemo(() => filterStudents(overview.students, search), [overview.students, search]);
  const narrow = width - 48 < 640;
  return (
    <div className="p-6">
      <Summary overview={overview} words={words} width={width} />
      <div className={`mt-5 ${narrow ? "flex flex-col items-start gap-3" : "flex items-center"}`}>
        <p className="flex-1 text-[15px] font-bold text-[#334155]">{words.tracked(overview.students.length)}</p>
        <label className={`relative block ${narrow ? "w-full" : "w-[330px]"}`}>
          <Search size={22} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={words.searchHint}
            aria-label={words.searchHint}
            className="h-14 w-full rounded-xl border border-[#E2E8F0] bg-white pl-11 pr-3 text-base outline-none placeholder:text-[#64748B] focus:border-2 focus:border-[#2563EB]"
          />
        </label>
      </div>
      <div className="mt-3.5 grid gap-2.5">
        {students.length === 0 ? <EmptyState words={words} /> : students.map((student) => <StudentCard key={student.studentId || student.studentName} student={student} words={words} wide={width - 82 >= 760} />)}
      </div>
    </div>
  );
}

function Summary({ overview, words, width }: { overview: AttendanceOverview; words: AttendanceWords; width: number }) {
  // The page is the content area minus 24px padding on both sides.
  const inner = width - 48;
  const columns = inner >= 960 ? "grid-cols-4" : inner >= 520 ? "grid-cols-2" : "grid-cols-1";
  const totals = overview.totals;
  return (
    <div className={`grid gap-3 ${columns}`}>
      <SummaryCard icon={Clock} label={words.classTime} value={hoursValue(totals.totalPresenceMinutes)} color="#2563EB" />
      <SummaryCard icon={Presentation} label={words.attended} value={String(totals.attendedClasses)} color="#059669" />
      <SummaryCard icon={CalendarX} label={words.missed} value={String(totals.absentClasses)} color="#DC2626" />
      <SummaryCard icon={Timer} label={words.late} value={String(totals.lateClasses)} color="#D97706" />
    </div>
  );
}

function SummaryCard({ icon: Icon, label, value, color }: { icon: LucideIcon; label: string; value: string; color: string }) {
  return (
    <div className="flex items-center gap-3.5 rounded-2xl border border-[#E2E8F0] bg-white p-[18px]">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={{ backgroundColor: `${color}1C`, color }}>
        <Icon size={24} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[22px] font-extrabold leading-tight text-[#0F172A]">{value}</p>
        <p className="text-xs font-semibold text-[#64748B]">{label}</p>
      </div>
    </div>
  );
}

function StudentCard({ student, words, wide }: { student: AttendanceRow; words: AttendanceWords; wide: boolean }) {
  return (
    <div className={`flex rounded-[14px] border border-[#E2E8F0] bg-white p-4 ${wide ? "flex-row items-center gap-[18px]" : "flex-col gap-3.5"}`}>
      <div className={`flex min-w-0 items-center gap-3 ${wide ? "w-[260px] shrink-0" : ""}`}>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#DBEAFE] text-base text-[#1D4ED8]">{initialOf(student.studentName)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-[#0F172A]">{student.studentName}</p>
          {student.studentEmail ? <p className="truncate text-[11px] text-[#94A3B8]">{student.studentEmail}</p> : null}
        </div>
      </div>
      <div className="flex flex-1 flex-wrap gap-x-3.5 gap-y-2.5">
        <Metric label={words.classTime} value={hoursValue(student.totalPresenceMinutes)} color="#2563EB" />
        <Metric label={words.attended} value={String(student.attendedClasses)} color="#059669" />
        <Metric label={words.missed} value={String(student.absentClasses)} color="#DC2626" />
        <Metric label={words.late} value={String(student.lateClasses)} color="#D97706" />
        <Metric label={words.rate} value={ratePercent(student.attendanceRate)} color="#7C3AED" />
      </div>
    </div>
  );
}

function Metric({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="w-[92px]">
      <p className="text-[15px] font-extrabold" style={{ color }}>
        {value}
      </p>
      <p className="truncate text-[10.5px] font-semibold text-[#64748B]">{label}</p>
    </div>
  );
}

function EmptyState({ words }: { words: AttendanceWords }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-[#E2E8F0] bg-white px-6 py-[60px] text-center">
      <CalendarCheck size={42} className="text-[#94A3B8]" />
      <p className="mt-3 text-[17px] font-bold">{words.noDataTitle}</p>
      <p className="mt-1.5 text-[#64748B]">{words.noDataBody}</p>
    </div>
  );
}

function ErrorState({ words, onRetry }: { words: AttendanceWords; onRetry: () => void }): ReactNode {
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="flex flex-col items-center text-center" role="alert">
        <AlertCircle size={44} className="text-[#DC2626]" />
        <p className="mt-3 font-semibold">{words.loadError}</p>
        <button type="button" onClick={onRetry} className="mt-3.5 inline-flex items-center gap-2 rounded-full bg-[#2563EB] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8]">
          <RefreshCw size={18} />
          {words.retry}
        </button>
      </div>
    </div>
  );
}
