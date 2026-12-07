"use client";

import { ArrowRight, CircleCheckBig, ClipboardList, Clock, ReceiptText, School, User, UserRound, Users, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { tr } from "@/lib/i18n";
import {
  ACTION_CARD_LIMIT,
  ADMIN_HOME_SCREENS,
  overdueTaskLines,
  pendingTimesheetLine,
  studentApplicantLines,
  submissionLine,
  teacherApplicantLine,
  upcomingShiftLine,
} from "@/lib/adminHome";
import type { Navigate } from "./AdminHomeAdmin";
import {
  countTeamMembers,
  listenOverdueTasks,
  listenPendingEnrollments,
  listenPendingTeacherApplications,
  listenPendingTimesheets,
  listenRecentSubmissions,
  listenUpcomingShifts,
  type Rows,
} from "./adminHomeIo";

/** AdminActionCardShell: white card, tinted border, icon chip, title, content, "view all". */
export function CardShell({
  title,
  icon: Icon,
  accent,
  children,
  onViewAll,
  viewAllLabel,
}: {
  title: string;
  icon: LucideIcon;
  accent: string;
  children: ReactNode;
  onViewAll?: () => void;
  viewAllLabel?: string;
}) {
  return (
    <section className="rounded-2xl border bg-white p-4" style={{ borderColor: `${accent}2E` }}>
      <div className="flex items-center gap-2.5">
        <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-xl" style={{ backgroundColor: `${accent}1F`, color: accent }}>
          <Icon size={18} aria-hidden />
        </span>
        <h2 className="line-clamp-2 min-w-0 flex-1 text-sm font-bold text-[#111827]">{title}</h2>
      </div>
      <div className="mt-3">{children}</div>
      {onViewAll ? (
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={onViewAll} className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-xs font-semibold hover:bg-black/[0.04]" style={{ color: accent }}>
            <ArrowRight size={18} className="text-[#0386FF]" aria-hidden />
            {viewAllLabel ?? tr("View all")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function LoadingTiles({ count = ACTION_CARD_LIMIT }: { count?: number }) {
  return (
    <div aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-2.5 py-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#E5E7EB]" />
          <span className="h-2.5 flex-1 rounded-md bg-[#E5E7EB]" />
        </div>
      ))}
    </div>
  );
}

export function EmptyNote({ text }: { text: string }) {
  return <p className="py-2 text-xs font-medium text-[#6B7280]">{text}</p>;
}

function DotLines({ lines, accent }: { lines: string[]; accent: string }) {
  return (
    <ul>
      {lines.map((line, index) => (
        <li key={index} className="flex items-center gap-2.5 py-1.5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: `${accent}40` }} />
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#374151]">{line}</span>
        </li>
      ))}
    </ul>
  );
}

function useRows(subscribe: (onRows: (rows: Rows) => void) => () => void): Rows {
  const [rows, setRows] = useState<Rows>({ state: "loading" });
  // The subscription is fixed for the card's life, like the Flutter stream.
  const [start] = useState(() => subscribe);
  useEffect(() => start(setRows), [start]);
  return rows;
}

/** A card listing rows of one live query, with Flutter's loading/error/empty states. */
function ListCard({
  title,
  icon,
  accent,
  viewAllLabel,
  onViewAll,
  rows,
  errorText,
  emptyText,
  toLines,
}: {
  title: string;
  icon: LucideIcon;
  accent: string;
  viewAllLabel: string;
  onViewAll: () => void;
  rows: Rows;
  errorText: string;
  emptyText: string;
  toLines: (rows: Record<string, unknown>[]) => string[];
}) {
  let body: ReactNode;
  if (rows.state === "loading") body = <LoadingTiles />;
  else if (rows.state === "error") body = <EmptyNote text={errorText} />;
  else {
    const lines = toLines(rows.rows);
    body = lines.length === 0 ? <EmptyNote text={emptyText} /> : <DotLines lines={lines} accent={accent} />;
  }
  return (
    <CardShell title={title} icon={icon} accent={accent} viewAllLabel={viewAllLabel} onViewAll={onViewAll}>
      {body}
    </CardShell>
  );
}

export function PendingTimesheetsCard({ navigate }: { navigate: Navigate }) {
  const rows = useRows(listenPendingTimesheets);
  return (
    <ListCard
      title={tr("Pending timesheets")}
      icon={ReceiptText}
      accent="#8B5CF6"
      viewAllLabel={tr("Timesheet review")}
      onViewAll={() => navigate(ADMIN_HOME_SCREENS.timesheetReview)}
      rows={rows}
      errorText={tr("Error loading pending timesheets")}
      emptyText={tr("No pending timesheets")}
      toLines={(docs) => docs.map(pendingTimesheetLine)}
    />
  );
}

export function OverdueTasksCard({ navigate }: { navigate: Navigate }) {
  const rows = useRows((onRows) => listenOverdueTasks(new Date(), onRows));
  return (
    <ListCard
      title={tr("Overdue tasks")}
      icon={CircleCheckBig}
      accent="#14B8A6"
      viewAllLabel={tr("Open tasks")}
      onViewAll={() => navigate(ADMIN_HOME_SCREENS.tasks)}
      rows={rows}
      errorText={tr("Error loading tasks")}
      emptyText={tr("No overdue tasks")}
      toLines={(docs) => overdueTaskLines(docs)}
    />
  );
}

export function RecentSubmissionsCard({ navigate }: { navigate: Navigate }) {
  const rows = useRows(listenRecentSubmissions);
  return (
    <ListCard
      title={tr("Recent submissions")}
      icon={ClipboardList}
      accent="#0EA5E9"
      viewAllLabel={tr("All submissions")}
      onViewAll={() => navigate(ADMIN_HOME_SCREENS.allSubmissions)}
      rows={rows}
      errorText={tr("Error loading submissions")}
      emptyText={tr("No submissions yet")}
      toLines={(docs) => docs.map(submissionLine)}
    />
  );
}

export function UpcomingShiftsCard({ navigate }: { navigate: Navigate }) {
  const rows = useRows((onRows) => listenUpcomingShifts(new Date(), onRows));
  return (
    <ListCard
      title={tr("Upcoming shifts")}
      icon={Clock}
      accent="#F59E0B"
      viewAllLabel={tr("Open shifts")}
      onViewAll={() => navigate(ADMIN_HOME_SCREENS.shifts)}
      rows={rows}
      errorText={tr("Error loading upcoming shifts")}
      emptyText={tr("No upcoming shifts")}
      toLines={(docs) => docs.map(upcomingShiftLine)}
    />
  );
}

const APPLICANT_RED = "#DC2626";

function MiniHeader({ icon: Icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <Icon size={16} className="text-[#DC2626]/85" aria-hidden />
      <h3 className="text-xs font-extrabold text-[#DC2626]">{title}</h3>
    </div>
  );
}

function ApplicantSection({ icon, title, lines, emptyText, linkLabel, onLink }: { icon: LucideIcon; title: string; lines: string[]; emptyText: string; linkLabel: string; onLink: () => void }) {
  if (lines.length === 0) return <EmptyNote text={emptyText} />;
  return (
    <div>
      <MiniHeader icon={icon} title={title} />
      <ul>
        {lines.map((line, index) => (
          <li key={index} className="truncate py-1.5 text-xs font-semibold text-[#374151]">
            {line}
          </li>
        ))}
      </ul>
      <div className="mt-1.5 flex justify-end">
        <button type="button" onClick={onLink} className="min-h-10 rounded-full px-3 text-xs font-bold hover:bg-black/[0.04]" style={{ color: APPLICANT_RED }}>
          {linkLabel}
        </button>
      </div>
    </div>
  );
}

/** ApplicantsToReviewCard: pending student enrollments, then pending teacher applications. */
export function ApplicantsToReviewCard({ navigate }: { navigate: Navigate }) {
  const students = useRows(listenPendingEnrollments);
  const teachers = useRows(listenPendingTeacherApplications);
  return (
    <CardShell
      title={tr("Applicants to review")}
      icon={School}
      accent={APPLICANT_RED}
      viewAllLabel={tr("Review applications")}
      onViewAll={() => navigate(ADMIN_HOME_SCREENS.studentApplicants)}
    >
      {/* Like the Flutter StreamBuilders, a section shows nothing until its data arrives (or when it fails). */}
      {students.state === "ready" ? (
        <ApplicantSection
          icon={UserRound}
          title={tr("Students")}
          lines={studentApplicantLines(students.rows)}
          emptyText={tr("No student applicants")}
          linkLabel={tr("View students")}
          onLink={() => navigate(ADMIN_HOME_SCREENS.studentApplicants)}
        />
      ) : null}
      <div className="h-2.5" />
      {teachers.state === "ready" ? (
        <ApplicantSection
          icon={User}
          title={tr("Teachers")}
          lines={teachers.rows.slice(0, ACTION_CARD_LIMIT).map(teacherApplicantLine)}
          emptyText={tr("No teacher applicants")}
          linkLabel={tr("View teachers")}
          onLink={() => navigate(ADMIN_HOME_SCREENS.teacherApplicants)}
        />
      ) : null}
    </CardShell>
  );
}

/** PublicWebsiteToolsCard: what the editor changes, and how many people are on the Team page. */
export function PublicWebsiteToolsCard({ navigate }: { navigate: Navigate }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void countTeamMembers().then((n) => active && setCount(n));
    return () => {
      active = false;
    };
  }, []);
  return (
    <CardShell
      title={tr("Public pricing & team")}
      icon={Users}
      accent="#059669"
      viewAllLabel={tr("Open editor")}
      onViewAll={() => navigate(ADMIN_HOME_SCREENS.publicSiteCms)}
    >
      <p className="text-xs font-medium text-[#6B7280]">{tr("Change landing prices, bullet lines, and who appears on the Team page.")}</p>
      <div className="mt-3">
        {count === null ? (
          <div className="py-2">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#BFDBFE] border-t-[#0386FF]" aria-label={tr("Loading")} />
          </div>
        ) : (
          <p className="text-xs font-semibold text-[#374151]">
            {tr("Team on website")}: {count}
          </p>
        )}
      </div>
    </CardShell>
  );
}
