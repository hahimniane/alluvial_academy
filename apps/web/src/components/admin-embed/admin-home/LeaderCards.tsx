"use client";

import { CalendarCheck, CalendarDays, CalendarX, CircleCheck, Clock, RefreshCw, Timer, Users, type LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { tr } from "@/lib/i18n";
import {
  ADMIN_HOME_SCREENS,
  LEADER_STATE_COLORS,
  LEADER_STATE_LABELS,
  leaderInitials,
  leaderScheduleLine,
  leaderTileWidth,
  myLeaderMetrics,
  type LeaderSummary,
} from "@/lib/adminHome";
import type { LeaderLoad, Navigate } from "./AdminHomeAdmin";
import { useElementWidth } from "../public-site-cms/cmsUi";

const CARD = "w-full rounded-xl border border-black/[0.12] bg-white p-5 shadow-[0_4px_12px_rgba(0,0,0,0.05)]";

function Progress() {
  return (
    <div className="h-[3px] w-full overflow-hidden rounded bg-[#DBEAFE]" role="progressbar" aria-label={tr("Loading")}>
      <div className="h-full w-1/3 animate-pulse bg-[#0386FF]" />
    </div>
  );
}

function CardHeader({ icon: Icon, color, title, subtitle, action }: { icon: LucideIcon; color: string; title: string; subtitle: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-[10px]" style={{ backgroundColor: `${color}1F`, color }}>
        <Icon size={22} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-[17px] font-bold text-[#111827]">{title}</h2>
        <p className="mt-1 text-[13px] text-[#111827]/70">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function TimeClockButton({ navigate }: { navigate: Navigate }) {
  return (
    <button
      type="button"
      onClick={() => navigate(ADMIN_HOME_SCREENS.timeClock)}
      className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-3 text-sm font-medium text-[#0386FF] hover:bg-[#0386FF]/[0.06]"
    >
      <Timer size={18} aria-hidden />
      {tr("Open time clock")}
    </button>
  );
}

function MetricTile({ width, label, value, icon: Icon, color }: { width: number; label: string; value: number; icon: LucideIcon; color: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-[10px] p-3.5" style={{ width, backgroundColor: `${color}14` }}>
      <Icon size={19} style={{ color }} className="shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[19px] font-extrabold leading-tight text-[#111827]">{value}</p>
        <p className="mt-0.5 line-clamp-2 text-xs text-[#111827]/[0.72]">{label}</p>
      </div>
    </div>
  );
}

/** "Scheduled work": the signed-in admin's own leader duties this month. */
export function LeaderWorkSummaryCard({ uid, load, isMobile, navigate }: { uid: string; load: LeaderLoad; isMobile: boolean; navigate: Navigate }) {
  const [measure, width] = useElementWidth<HTMLDivElement>();
  let body: React.ReactNode;
  if (load.state === "loading") body = <Progress />;
  else if (load.state === "error") body = <p className="text-[13px] text-[#B3261E]">{tr("Could not load scheduled work metrics.")}</p>;
  else {
    const mine = myLeaderMetrics(load.summaries, uid);
    const tile = width > 0 ? leaderTileWidth(width) : 120;
    body = (
      <div className="flex flex-wrap gap-3">
        <MetricTile width={tile} label={tr("Scheduled|leader work")} value={mine.scheduledShifts} icon={CalendarDays} color="#0386FF" />
        <MetricTile width={tile} label={tr("Completed")} value={mine.completedShifts} icon={CircleCheck} color="#10B981" />
        <MetricTile width={tile} label={tr("Absences|leader work")} value={mine.absences} icon={CalendarX} color="#EF4444" />
        <MetricTile width={tile} label={tr("Late clock-ins")} value={mine.lateClockIns} icon={Clock} color="#F59E0B" />
      </div>
    );
  }
  return (
    <section className={CARD}>
      <CardHeader
        icon={CalendarCheck}
        color="#059669"
        title={tr("Scheduled work")}
        subtitle={tr("Your month-to-date clock-in status for assigned leader duties.")}
        action={isMobile ? undefined : <TimeClockButton navigate={navigate} />}
      />
      {isMobile ? (
        <div className="mt-3">
          <TimeClockButton navigate={navigate} />
        </div>
      ) : null}
      <div ref={measure} className="mt-[18px]">
        {body}
      </div>
    </section>
  );
}

function Count({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-[5px]">
      <span className="text-sm font-extrabold" style={{ color }}>
        {value}
      </span>
      <span className="text-[11px] text-[#111827]/[0.72]">{label}</span>
    </span>
  );
}

function scheduleText(summary: LeaderSummary): string {
  const line = leaderScheduleLine(summary);
  if (line.key === "until") return tr("Scheduled until {time}", { time: line.time });
  if (line.key === "shiftAt") return tr("Next/current shift: {time}", { time: line.time });
  return tr("No remaining shift this month");
}

function LeaderRow({ summary, narrow }: { summary: LeaderSummary; narrow: boolean }) {
  const color = LEADER_STATE_COLORS[summary.liveState];
  const identity = (
    <div className="flex min-w-0 items-center">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-bold" style={{ backgroundColor: `${color}1F`, color }}>
        {leaderInitials(summary.leaderName)}
      </span>
      <div className="ml-3 min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-[#111827]">{summary.leaderName}</p>
        <p className="mt-[3px] text-xs text-[#111827]/70">{scheduleText(summary)}</p>
      </div>
      <span className="ml-2 shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-bold" style={{ backgroundColor: `${color}1F`, color }}>
        {tr(LEADER_STATE_LABELS[summary.liveState])}
      </span>
    </div>
  );
  const details = (
    <div className="flex flex-wrap gap-x-[18px] gap-y-2">
      <Count label={tr("Scheduled|leader work")} value={summary.scheduledShifts} color="#0386FF" />
      <Count label={tr("Late clock-ins")} value={summary.lateClockIns} color="#F59E0B" />
      <Count label={tr("Absences|leader work")} value={summary.absences} color="#EF4444" />
    </div>
  );
  if (narrow) {
    return (
      <div>
        {identity}
        <div className="mt-3">{details}</div>
      </div>
    );
  }
  return (
    <div className="flex items-center">
      <div className="min-w-0" style={{ flex: 3 }}>
        {identity}
      </div>
      <div className="w-6 shrink-0" />
      <div className="min-w-0" style={{ flex: 2 }}>
        {details}
      </div>
    </div>
  );
}

/** "Leader attendance": every leader's live state and month so far, the most urgent first. */
export function LeaderAttendanceOverviewCard({ load, onRefresh }: { load: LeaderLoad; onRefresh: () => void }) {
  const [measure, width] = useElementWidth<HTMLDivElement>();
  let body: React.ReactNode;
  if (load.state === "loading") body = <Progress />;
  else if (load.state === "error") body = <p className="text-[13px] text-[#B3261E]">{tr("Could not load leader attendance.")}</p>;
  else if (load.summaries.length === 0) body = <p className="text-[13px] text-[#111827]/[0.72]">{tr("No leader duties are scheduled this month.")}</p>;
  else {
    const narrow = width > 0 && width < 640;
    body = (
      <div>
        {load.summaries.map((summary, index) => (
          <Fragment key={summary.leaderId}>
            <LeaderRow summary={summary} narrow={narrow} />
            {index < load.summaries.length - 1 ? <hr className="my-3 border-black/[0.08]" /> : null}
          </Fragment>
        ))}
      </div>
    );
  }
  return (
    <section className={CARD}>
      <CardHeader
        icon={Users}
        color="#7C3AED"
        title={tr("Leader attendance")}
        subtitle={tr("Live schedule status and month-to-date attendance for all leaders.")}
        action={
          <button type="button" onClick={onRefresh} title={tr("Refresh")} aria-label={tr("Refresh")} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#49454F] hover:bg-black/[0.05]">
            <RefreshCw size={22} aria-hidden />
          </button>
        }
      />
      <div ref={measure} className="mt-[18px]">
        {body}
      </div>
    </section>
  );
}
