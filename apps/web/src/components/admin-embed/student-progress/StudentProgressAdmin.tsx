"use client";

import type { User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { ChevronRight, Loader2, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { functions } from "@/lib/firebase";
import { useLocale } from "@/lib/i18n";
import { getCurrentUserRecord } from "@/lib/userRoles";
import {
  DEFAULT_PROGRESS_PERIOD,
  EMPTY_ANALYTICS,
  additionalRows,
  analyticsFromReport,
  classRowSubtitle,
  classSheetHeader,
  classTitle,
  fmtMins,
  progressDisplayName,
  rejoinNote,
  reportFromCallable,
  reportRequest,
  statusBreakdown,
  statusStyle,
  timeOrDash,
  topMetrics,
  type ClassAttendance,
  type ProgressAnalytics,
  type ProgressPeriod,
} from "@/lib/adminStudentProgress";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";

/**
 * Progress (StudentProgressScreen, dashboard case 25) inside the Flutter
 * dashboard. Opened with no student, the Flutter screen shows the signed-in
 * account's own attendance report, so this page does the same.
 */
export function StudentProgressAdmin() {
  const { access, user } = useEmbeddedAdmin("studentProgress");
  if (access !== "allowed" || !user) return <AccessPrompt access={access === "allowed" ? "checking" : access} screenTitle="Progress" />;
  return <StudentProgress user={user} />;
}

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; analytics: ProgressAnalytics };

/** `getStudentAttendanceReport` as ParentService calls it; any failure is "no report". */
async function fetchReport(studentId: string, period: ProgressPeriod, forceRefresh: boolean) {
  try {
    const result = await httpsCallable(functions, "getStudentAttendanceReport")(reportRequest(studentId, period, forceRefresh));
    return reportFromCallable(result.data);
  } catch {
    return null;
  }
}

function StudentProgress({ user }: { user: User }) {
  const fr = useLocale() === "fr";
  const [profile, setProfile] = useState<{ id: string; name: string } | null>(null);
  const [period, setPeriod] = useState<ProgressPeriod>(DEFAULT_PROGRESS_PERIOD);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [openClass, setOpenClass] = useState<ClassAttendance | null>(null);
  const run = useRef(0);

  const loadAnalytics = useCallback(async (studentId: string, next: ProgressPeriod, forceRefresh = false) => {
    const mine = ++run.current;
    setLoad({ state: "loading" });
    const report = await fetchReport(studentId, next, forceRefresh);
    if (mine !== run.current) return;
    try {
      setLoad({ state: "ready", analytics: report ? analyticsFromReport(report) : EMPTY_ANALYTICS });
    } catch (error) {
      setLoad({ state: "error", message: `Failed to load attendance analytics: ${error instanceof Error ? error.message : String(error)}` });
    }
  }, []);

  // _bootstrap: the signed-in account and its name, then the report.
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const record = await getCurrentUserRecord(user).catch(() => null);
      if (!mounted) return;
      const id = user.uid.trim();
      setProfile({ id, name: progressDisplayName(record) });
      if (id) void loadAnalytics(id, DEFAULT_PROGRESS_PERIOD);
    })();
    return () => {
      mounted = false;
    };
  }, [user, loadAnalytics]);

  if (!profile) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#F0F4F8]" role="status" aria-label="Loading">
        <Loader2 size={36} className="animate-spin text-[#0E72ED]" />
      </div>
    );
  }

  if (!profile.id) {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <p className="text-base font-semibold text-[#374151]">Unable to load student profile.</p>
      </div>
    );
  }

  const changePeriod = (next: ProgressPeriod) => {
    if (next === period) return;
    setPeriod(next);
    void loadAnalytics(profile.id, next);
  };

  return (
    <div className="min-h-screen bg-[#F0F4F8] p-4 text-[#0F172A]">
      <header className="rounded-2xl bg-gradient-to-br from-[#0F2B57] to-[#1659B7] p-4">
        <h1 className="text-xl font-extrabold text-white">Progress</h1>
        <p className="mt-1.5 text-[13px] font-medium text-white/[0.88]">{`Attendance and punctuality insights for ${profile.name}.`}</p>
      </header>

      <div className="mt-4 flex rounded-xl bg-[#E5E7EB] p-1" role="group" aria-label="Period">
        {(["weekly", "monthly"] as const).map((value) => {
          const selected = period === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              onClick={() => changePeriod(value)}
              className={`flex-1 rounded-[10px] py-2.5 text-[13px] ${selected ? "bg-white font-bold text-[#111827]" : "font-medium text-[#6B7280] hover:bg-white/40"}`}
            >
              {value === "weekly" ? "Weekly" : "Monthly"}
            </button>
          );
        })}
      </div>

      <div className="mt-3">
        {load.state === "loading" ? (
          <Card className="grid place-items-center p-6">
            <Loader2 size={32} className="animate-spin text-[#0E72ED]" aria-label="Loading" />
          </Card>
        ) : load.state === "error" ? (
          <div className="rounded-[14px] border border-[#FECACA] bg-white p-4 text-[13px] font-semibold text-[#B91C1C]" role="alert">
            {load.message}
          </div>
        ) : !load.analytics.hasReport ? (
          <Card className="flex flex-col items-center p-4 text-center">
            <TrendingUp size={30} className="text-[#6B7280]" />
            <p className="mt-2 text-sm font-bold text-[#111827]">No attendance analytics yet</p>
            <p className="mt-1 text-[12.5px] font-medium text-[#6B7280]">Attendance insights will appear once your class attendance is tracked.</p>
          </Card>
        ) : (
          <Analytics analytics={load.analytics} period={period} fr={fr} onOpen={setOpenClass} />
        )}
      </div>

      {openClass ? <ClassSheet c={openClass} onClose={() => setOpenClass(null)} /> : null}
    </div>
  );
}

function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={`rounded-[14px] border border-[#E5E7EB] bg-white ${className}`}>{children}</section>;
}

function Analytics({ analytics, period, fr, onOpen }: { analytics: ProgressAnalytics; period: ProgressPeriod; fr: boolean; onOpen: (c: ClassAttendance) => void }) {
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-1 gap-2.5 min-[300px]:grid-cols-3 min-[300px]:gap-2">
        {topMetrics(analytics, period, fr).map((m) => (
          <Card key={m.label} className="p-3.5">
            <p className="text-[12.5px] font-bold text-[#6B7280]">{m.label}</p>
            <p className="mt-2 text-[22px] font-extrabold" style={{ color: m.color }}>
              {m.value}
            </p>
            <p className="mt-1 text-[11.5px] font-semibold text-[#6B7280]">{m.helper}</p>
          </Card>
        ))}
      </div>

      <Card className="p-3.5">
        <h2 className="text-sm font-extrabold text-[#111827]">Class by class</h2>
        <div className="mt-2.5">
          {analytics.classes.length === 0 ? (
            <p className="text-[13px] font-semibold text-[#94A3B8]">No class history in this period yet.</p>
          ) : (
            <div className="grid gap-2">
              {analytics.classes.map((c, index) => {
                const s = statusStyle(c.status);
                return (
                  <button
                    key={`${c.shiftId}-${index}`}
                    type="button"
                    onClick={() => onOpen(c)}
                    className="flex w-full items-center rounded-xl border border-[#E5E7EB] bg-white px-3 py-2.5 text-left hover:bg-[#F8FAFC]"
                  >
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.dot }} />
                    <span className="ml-3 min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold text-[#0F172A]">{classTitle(c.subject)}</span>
                      <span className="mt-0.5 block truncate text-xs font-semibold text-[#64748B]">{classRowSubtitle(c)}</span>
                    </span>
                    <span className="ml-2 shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold" style={{ backgroundColor: s.bg, color: s.fg }}>
                      {s.label}
                    </span>
                    <ChevronRight size={18} className="shrink-0 text-[#CBD5E1]" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      <Card className="p-3.5">
        <h2 className="text-sm font-extrabold text-[#111827]">Class Status Breakdown</h2>
        <div className="mt-2.5 grid grid-cols-4">
          {statusBreakdown(analytics).map((m) => (
            <div key={m.label}>
              <p className="text-lg font-extrabold" style={{ color: m.color }}>
                {m.value}
              </p>
              <p className="text-[11.5px] font-semibold text-[#6B7280]">{m.label}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-3.5">
        <h2 className="text-sm font-extrabold text-[#111827]">Additional Information</h2>
        <div className="mt-2.5 grid gap-2">
          {additionalRows(analytics).map(([label, value]) => (
            <div key={label} className="flex items-center text-[12.5px]">
              <span className="flex-1 font-semibold text-[#374151]">{label}</span>
              <span className="font-bold text-[#111827]">{value}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** The class detail bottom sheet (`_classDetailSheet`). */
function ClassSheet({ c, onClose }: { c: ClassAttendance; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const note = rejoinNote(c.sessions.length);
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={classTitle(c.subject)}
        className="max-h-[90vh] w-full max-w-[640px] overflow-y-auto rounded-t-[20px] bg-white px-4 pb-6 pt-3"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-sm bg-[#E2E8F0]" />
        <h2 className="text-lg font-extrabold text-[#0F172A]">{classTitle(c.subject)}</h2>
        <p className="mt-0.5 text-xs font-semibold text-[#64748B]">{classSheetHeader(c)}</p>
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <StatTile label="First joined" value={timeOrDash(c.firstJoin)} />
          <StatTile label="Last left" value={timeOrDash(c.lastLeave)} />
          <StatTile label="Time in class" value={fmtMins(c.presenceMinutes)} />
          <StatTile label="Time with teacher" value={fmtMins(c.teacherOverlapMinutes)} />
          <StatTile label="Times joined" value={String(c.joinCount)} />
          <StatTile label="Teacher present" value={c.teacherPresent ? "Yes" : "No"} />
        </div>
        <h3 className="mt-4 text-sm font-extrabold text-[#0F172A]">Sessions</h3>
        <div className="mt-2">
          {c.sessions.length === 0 ? (
            <p className="text-[13px] font-semibold text-[#94A3B8]">This student never joined this class.</p>
          ) : (
            c.sessions.map((s, i) => (
              <div key={i} className="mb-2 flex items-center rounded-xl bg-[#F8FAFC] px-3 py-2.5">
                <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-[#DBEAFE] text-xs font-extrabold text-[#1D4ED8]">{i + 1}</span>
                <span className="ml-3 flex-1 text-sm font-bold text-[#0F172A]">{`${timeOrDash(s.join)} → ${timeOrDash(s.leave)}`}</span>
                <span className="text-xs font-extrabold text-[#64748B]">{fmtMins(s.minutes)}</span>
              </div>
            ))
          )}
          {note ? <p className="mt-1 text-xs font-semibold text-[#64748B]">{note}</p> : null}
        </div>
      </div>
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5">
      <p className="text-[10px] font-extrabold uppercase tracking-[0.5px] text-[#94A3B8]">{label}</p>
      <p className="mt-0.5 text-sm font-extrabold text-[#0F172A]">{value}</p>
    </div>
  );
}
