"use client";

import Link from "next/link";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { collection, doc, getDocs, limit, query, runTransaction, serverTimestamp, Timestamp, where } from "firebase/firestore";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  Bot,
  Briefcase,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  CircleUserRound,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  DollarSign,
  ExternalLink,
  FileText,
  GraduationCap,
  Grid3X3,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Podcast,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Star,
  TimerReset,
  Video,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { resetTeacherCutoverCache } from "@/lib/teacherCutover";
import { AnnouncementsCard } from "@/components/AnnouncementsCard";
import { ClassContactsCard } from "@/components/ClassContactsCard";
import { auth, db } from "@/lib/firebase";
import { fetchTeacherShiftDocs } from "@/lib/teacherShiftQueries";
import { getCurrentUserRecord, isCurrentUserTeacher, rolesForUserRecord } from "@/lib/userRoles";
import { applyLocale, useT, tr, dateLocale, markLocaleHydrated } from "@/lib/i18n";
import { clockSectionOf, openClockIn, sectionLabel, type ClockSection } from "@/lib/clockSections";
import { useNow } from "@/lib/useNow";
import { syncServerClock, trueNow } from "@/lib/serverClock";

type AccessState = "checking" | "signedOut" | "allowed" | "denied";
type UserRecord = Record<string, unknown>;

type TeacherShift = {
  id: string;
  title: string;
  studentNames: string[];
  start: Date | null;
  end: Date | null;
  status: string;
  isClockedIn: boolean;
  clockInTime: Date | null;
  clockOutTime: Date | null;
  subject: string;
  category: string;
  leaderRole: string;
  teacherName: string;
  hourlyRate: number;
};

type TeacherTask = {
  id: string;
  title: string;
  dueDate: Date | null;
  status: string;
};

type TeacherTimesheet = {
  id: string;
  date: Date | null;
  hours: number;
  pay: number;
  status: string;
  /** Teaching or leadership: the two are never added together. */
  section: ClockSection;
};

type TeacherHomeData = {
  shifts: TeacherShift[];
  tasks: TeacherTask[];
  timesheets: TeacherTimesheet[];
  completedFormShiftIds: Set<string>;
};

type TeacherSummary = {
  displayName: string;
  firstName: string;
  initials: string;
};

type SidebarItem = {
  label: string;
  icon: LucideIcon;
  href: string;
  color: string;
};

type SidebarSection = {
  title: string;
  items: SidebarItem[];
};

const teacherSections: SidebarSection[] = [
  {
    title: "Overview",
    items: [{ label: "Dashboard", icon: LayoutDashboard, href: "/teacher/", color: "#0386FF" }],
  },
  {
    title: "Work",
    items: [
      { label: "My Shifts", icon: Clock3, href: "/teacher/shifts/", color: "#10B981" },
      { label: "Available Shifts", icon: CalendarPlus, href: "/teacher/available-shifts/", color: "#10B981" },
      { label: "Time Clock", icon: TimerReset, href: "/teacher/time-clock/", color: "#EF4444" },
      { label: "Tasks", icon: CheckCircle2, href: "/teacher/tasks/", color: "#14B8A6" },
      { label: "Job Board", icon: Briefcase, href: "/teacher/job-board/", color: "#3B82F6" },
    ],
  },
  {
    title: "Communication",
    items: [
      { label: "Chat", icon: MessageSquare, href: "/teacher/chat/", color: "#A646F2" },
      { label: "Classes", icon: Video, href: "/teacher/classes/", color: "#2D8CFF" },
      { label: "Recordings", icon: Video, href: "/teacher/recordings/", color: "#0E72ED" },
      { label: "Surah Podcasts", icon: Podcast, href: "/teacher/surah-podcasts/", color: "#0E72ED" },
      { label: "Quran", icon: BookMarked, href: "/teacher/quran/", color: "#0F766E" },
      { label: "Curriculum Books", icon: BookOpen, href: "/teacher/curriculum-books/", color: "#0F766E" },
      { label: "Quiz Review", icon: ClipboardCheck, href: "/teacher/quiz-review/", color: "#7C3AED" },
    ],
  },
  {
    title: "Forms",
    items: [
      { label: "Submit Form", icon: FileText, href: "/teacher/submit-form/", color: "#EC4899" },
      { label: "My Form Submissions", icon: RotateCcw, href: "/teacher/form-submissions/", color: "#64748B" },
    ],
  },
  {
    title: "Reports",
    items: [{ label: "My Report", icon: BarChart3, href: "/teacher/report/", color: "#DC2626" }],
  },
];

const quickAccess = [
  { label: "Schedule", icon: CalendarClock, href: "/teacher/shifts/", color: "#0386FF" },
  { label: "Trading", icon: CheckCircle2, href: "/teacher/available-shifts/", color: "#10B981" },
  { label: "Forms", icon: FileText, href: "/teacher/submit-form/", color: "#F59E0B" },
  { label: "My Form Submissions", icon: RotateCcw, href: "/teacher/form-submissions/", color: "#64748B" },
  { label: "Assignments", icon: ClipboardList, href: "/teacher/assignments/", color: "#8B5CF6" },
];

const islamicResources = [
  { label: "Surah Podcasts", icon: Podcast, href: "/teacher/surah-podcasts/", color: "#0E72ED", internal: true },
  { label: "Quran.com - Recitation & Translation", icon: BookOpen, href: "https://quran.com", color: "#10B981" },
  { label: "Sunnah.com - Hadith Collections", icon: BookOpen, href: "https://sunnah.com", color: "#3B82F6" },
  { label: "Islamic Finder - Prayer Times", icon: Clock3, href: "https://www.islamicfinder.org", color: "#EF4444" },
  { label: "IslamQA.info - Q&A", icon: MessageSquare, href: "https://islamqa.info", color: "#8B5CF6" },
  { label: "Bayyinah Institute", icon: GraduationCap, href: "https://bayyinah.com", color: "#F59E0B" },
  { label: "SeekersGuidance - Courses", icon: Video, href: "https://seekersguidance.org", color: "#06B6D4" },
];

const TEACHER_MOBILE_MENU_EVENT = "alluwal:open-teacher-mobile-menu";

export function openTeacherMobileMenu() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(TEACHER_MOBILE_MENU_EVENT));
}

export function TeacherDashboardHome() {
  const [access, setAccess] = useState<AccessState>("checking");
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<TeacherSummary>({ displayName: "Teacher", firstName: "Teacher", initials: "TE" });
  const [data, setData] = useState<TeacherHomeData>({ shifts: [], tasks: [], timesheets: [], completedFormShiftIds: new Set() });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let mounted = true;
    return onAuthStateChanged(auth, async (nextUser) => {
      if (!mounted) return;
      setUser(nextUser);
      if (!nextUser) {
        setAccess("signedOut");
        setLoading(false);
        return;
      }

      setAccess("checking");
      setLoading(true);
      setLoadError("");
      try {
        const allowed = await isCurrentUserTeacher(nextUser);
        if (!mounted) return;
        if (!allowed) {
          setAccess("denied");
          setLoading(false);
          return;
        }
        const userRecord = await getCurrentUserRecord(nextUser);
        if (!mounted) return;
        setSummary(summaryForUser(nextUser, userRecord));
        setAccess("allowed");
        const loaded = await loadTeacherHomeData(nextUser.uid);
        if (mounted) {
          setData(loaded.data);
          setLoadError(homeLoadError(loaded.failed));
        }
      } catch {
        if (mounted) setAccess("denied");
      } finally {
        if (mounted) setLoading(false);
      }
    });
  }, []);

  if (access !== "allowed") return <TeacherAccessPrompt access={access} />;

  const retryLoad = async () => {
    if (!user || loading) return;
    setLoading(true);
    setLoadError("");
    try {
      const loaded = await loadTeacherHomeData(user.uid);
      setData(loaded.data);
      setLoadError(homeLoadError(loaded.failed));
    } finally {
      setLoading(false);
    }
  };

  return (
    <TeacherShell activeLabel="Dashboard" breadcrumb="Overview / Dashboard" summary={summary}>
      <TeacherHomeContent data={data} loading={loading} loadError={loadError} onRetry={() => void retryLoad()} summary={summary} user={user} />
    </TeacherShell>
  );
}

function TeacherHomeContent({
  data,
  loading,
  loadError,
  onRetry,
  summary,
  user,
}: {
  data: TeacherHomeData;
  loading: boolean;
  loadError: string;
  onRetry: () => void;
  summary: TeacherSummary;
  user: User | null;
}) {
  const [pendingFormsOpen, setPendingFormsOpen] = useState(false);
  const [clockBusy, setClockBusy] = useState(false);
  const [clockNotice, setClockNotice] = useState("");
  // Kept current, so the clock card offers a class when its clock-in opens
  // and not only when the page happens to be loaded at that moment.
  const now = useNow();
  const weekStart = startOfWeek(now);
  const weekEnd = addDays(weekStart, 7);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const nextClass = data.shifts
    .filter((shift) => shift.end && shift.end > now && !isClosedStatus(shift.status) && !shift.isClockedIn)
    .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0))[0];
  // The cards count the classes taught. Leadership duties have their own block below.
  const classes = data.shifts.filter((shift) => clockSectionOf(shift.category) === "teaching");
  const teaching = data.timesheets.filter((entry) => entry.section === "teaching");
  const leadership = data.timesheets.filter((entry) => entry.section === "leadership");
  const hasLeadership = leadership.length > 0 || data.shifts.some((shift) => clockSectionOf(shift.category) === "leadership");
  const inWeek = (entry: TeacherTimesheet) => Boolean(entry.date && entry.date >= weekStart && entry.date < weekEnd);
  const inMonth = (entry: TeacherTimesheet) => Boolean(entry.date && entry.date >= monthStart);
  const weekTimesheets = teaching.filter(inWeek);
  const monthTimesheets = teaching.filter(inMonth);
  const completedThisWeek = classes.filter((shift) => shift.start && shift.start >= weekStart && shift.start < weekEnd && isCompletedStatus(shift.status)).length;
  const weekHours = weekTimesheets.reduce((sum, entry) => sum + entry.hours, 0);
  const weekPay = weekTimesheets.reduce((sum, entry) => sum + entry.pay, 0);
  const monthPay = monthTimesheets.reduce((sum, entry) => sum + entry.pay, 0);
  const todayPay = teaching.filter((entry) => isSameDay(entry.date, now)).reduce((sum, entry) => sum + entry.pay, 0);
  const monthAbsences = classes.filter((shift) => shift.start && shift.start >= monthStart && isMissedStatus(shift.status)).length;
  const monthLate = teaching.filter((entry) => entry.date && entry.date >= monthStart && entry.status.includes("late")).length;
  const leadershipWeek = leadership.filter(inWeek);
  const leadershipMonth = leadership.filter(inMonth);
  const openAssignments = data.tasks.filter((task) => task.status !== "done").length;
  const recentTasks = [...data.tasks].sort((a, b) => (a.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER)).slice(0, 3);
  const pendingFormShifts = data.shifts
    .filter((shift) => shift.end && shift.end < now && isFormRequiredStatus(shift.status) && !data.completedFormShiftIds.has(shift.id))
    .sort((a, b) => (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0));
  // The running session, unless its class is over (it has been closed for the
  // teacher); otherwise the class a clock-in goes to: the one that is starting,
  // not the one with a minute left.
  const clockShiftAt = (at: Date) =>
    data.shifts.find((shift) => isDashboardClockedIn(shift) && (!shift.end || at <= shift.end)) ??
    openClockIn(data.shifts.filter(canDashboardClockIn), at);
  const activeShift = clockShiftAt(now);

  const performClockAction = async () => {
    if (!activeShift || !user || clockBusy) return;
    setClockBusy(true); setClockNotice("");
    try {
      await syncServerClock();
      const location = await getDashboardLocation();
      // Settled at the moment it is acted on: a class may have opened since
      // the card was drawn.
      const target = clockShiftAt(trueNow()) ?? activeShift;
      const result = isDashboardClockedIn(target) ? await dashboardClockOut(user, target, location) : await dashboardClockIn(user, target, location);
      setClockNotice(result);
      onRetry();
    } catch (cause) { setClockNotice(clockError(cause)); }
    finally { setClockBusy(false); }
  };

  return (
    <main className="min-h-[calc(100vh-56px)] overflow-y-auto bg-[#F5F5F5] px-5 pb-20 pt-0 text-[#111827] lg:px-5 lg:pb-8">
      <header className="lg:hidden">
        <div className="grid min-h-14 grid-cols-[44px_1fr_48px] items-center bg-white text-[#0F172A]">
          <button type="button" aria-label={tr("Open teacher menu")} onClick={openTeacherMobileMenu} className="grid h-11 w-11 place-items-center rounded-xl">
            <Menu size={22} />
          </button>
          <div className="min-w-0 text-center text-base font-bold">{tr("Alluwal Education Hub")}</div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[#009688] text-xs font-black text-white">{summary.initials}</span>
        </div>
      </header>

      {loadError ? (
        <section className="mt-4 flex flex-col gap-3 rounded-2xl border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E] sm:flex-row sm:items-center" role="alert">
          <p className="min-w-0 flex-1 font-semibold">{loadError}</p>
          <button type="button" onClick={onRetry} disabled={loading} className="min-h-10 rounded-xl bg-[#92400E] px-4 text-xs font-bold text-white disabled:opacity-60">{loading ? tr("Retrying...") : tr("Try again")}</button>
        </section>
      ) : null}

      <section className="grid grid-cols-3 gap-2 pt-0 lg:gap-3 lg:pt-9">
        <MetricCard icon={Clock3} iconColor="#10B981" value={`${formatNumber(weekHours)}h`} label="This Week" loading={loading} />
        <MetricCard icon={GraduationCap} iconColor="#8B5CF6" value={String(completedThisWeek)} label="Completed" loading={loading} />
        <MetricCard icon={DollarSign} iconColor="#10B981" value={money(weekPay)} label="Earnings" loading={loading} />
        <MetricCard icon={CalendarCheck} iconColor="#EF4444" value={String(monthAbsences)} label="Absences (month)" loading={loading} />
        <MetricCard icon={ClipboardCheck} iconColor="#6366F1" value={String(openAssignments)} label="Assessments & assignments (month)" loading={loading} />
        <MetricCard icon={Clock3} iconColor="#F59E0B" value={String(monthLate)} label="Late clock-ins (month)" loading={loading} />
      </section>

      <section className="mt-2 grid grid-cols-3 overflow-hidden rounded-xl bg-[#0789F8] text-white shadow-[0_8px_18px_rgba(3,134,255,0.22)]">
        <EarningCell label="Today" value={money(todayPay)} />
        <EarningCell label="Week" value={money(weekPay)} />
        <EarningCell label="Month" value={money(monthPay)} />
      </section>

      {hasLeadership ? (
        <section id="leadership-hours" aria-label={tr("Leadership hours")} className="mt-2 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-sm">
          <h2 className="border-b border-[#E2E8F0] px-4 py-2 text-[11px] font-bold uppercase tracking-[0.05em] text-[#475569]">{tr("Leadership hours")}</h2>
          <div className="grid grid-cols-2 divide-x divide-[#E2E8F0]">
            <LeadershipCell label="This week" hours={leadershipWeek.reduce((sum, entry) => sum + entry.hours, 0)} pay={leadershipWeek.reduce((sum, entry) => sum + entry.pay, 0)} loading={loading} />
            <LeadershipCell label="This month" hours={leadershipMonth.reduce((sum, entry) => sum + entry.hours, 0)} pay={leadershipMonth.reduce((sum, entry) => sum + entry.pay, 0)} loading={loading} />
          </div>
        </section>
      ) : null}

      <AnnouncementsCard role="teacher" className="mt-4" />

      {pendingFormShifts.length ? <button type="button" onClick={() => setPendingFormsOpen(true)} className="mt-4 flex min-h-20 w-full items-center gap-4 rounded-2xl bg-gradient-to-br from-[#F59E0B] to-[#EF4444] p-4 text-left text-white shadow-[0_8px_18px_rgba(245,158,11,0.28)]"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-white/20"><ClipboardList size={25} /></span><span className="min-w-0 flex-1"><span className="block font-extrabold">{pendingFormShifts.length === 1 ? tr("{n} Readiness Form Required", { n: pendingFormShifts.length }) : tr("{n} Readiness Forms Required", { n: pendingFormShifts.length })}</span><span className="mt-1 block text-sm text-white/90">{tr("Complete a report for each completed or missed class.")}</span></span><span aria-hidden="true" className="text-2xl">›</span></button> : null}

      {activeShift ? <ActiveSessionCard shift={activeShift} kind={hasLeadership ? sectionLabel(clockSectionOf(activeShift.category)) : ""} busy={clockBusy} notice={clockNotice} onClockAction={() => void performClockAction()} /> : null}

      <section className="mt-5">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-[21px] font-black text-[#111827]">{tr("Next Class")}</h1>
          <Link href="/teacher/shifts/" className="text-sm font-bold text-[#0386FF]">
            {tr("See All")}
          </Link>
        </div>
        {nextClass ? <NextClassCard shift={nextClass} /> : <EmptyNextClass />}
        <Link
          href="/teacher/shifts/"
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#0386FF] bg-white px-4 text-sm font-medium text-[#0369F6]"
        >
          <CalendarClock size={17} />
          {tr("View Full Schedule")}
        </Link>
      </section>

      <ClassContactsCard variant="teacher" />

      <section className="mt-6">
        {recentTasks.length ? <div className="mb-6" aria-labelledby="teacher-recent-tasks"><div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-red-50 text-[#EF4444]"><CheckCircle2 size={20} /></span><h2 id="teacher-recent-tasks" className="text-xl font-black text-[#1F2937]">{tr("My Tasks")}</h2></div><Link href="/teacher/tasks/" className="text-sm font-bold text-[#0386FF]">{tr("See All")}</Link></div><div className="grid gap-3">{recentTasks.map((task) => <DashboardTaskCard key={task.id} task={task} />)}</div></div> : null}
        <div className="mb-4 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#DBEAFE] text-[#0386FF]">
            <Grid3X3 size={21} />
          </span>
          <h2 className="text-xl font-black text-[#1F2937]">{tr("Quick Access")}</h2>
        </div>
        <div className="grid grid-cols-4 gap-3 lg:grid-cols-5">
          {quickAccess.map((item) => (
            <QuickAccessCard key={item.label} item={item} />
          ))}
        </div>
      </section>
      <section className="mt-6 rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-sm" aria-labelledby="teacher-islamic-resources"><div className="mb-4 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-pink-50 text-[#EC4899]"><Landmark size={21} /></span><h2 id="teacher-islamic-resources" className="text-xl font-black text-[#1F2937]">{tr("Islamic Resources")}</h2></div><div className="grid gap-1">{islamicResources.map((resource) => { const Icon = resource.icon; const content = <><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ color: resource.color, backgroundColor: `${resource.color}16` }}><Icon size={18} /></span><span className="min-w-0 flex-1 text-sm font-semibold text-[#374151]">{tr(resource.label)}</span>{resource.internal ? <span aria-hidden="true" className="text-[#94A3B8]">›</span> : <ExternalLink size={15} className="text-[#94A3B8]" />}</>; return resource.internal ? <Link key={resource.label} href={resource.href} className="flex min-h-12 items-center gap-3 rounded-xl px-2 hover:bg-[#F8FAFC]">{content}</Link> : <a key={resource.label} href={resource.href} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center gap-3 rounded-xl px-2 hover:bg-[#F8FAFC]">{content}</a>; })}</div></section>
      {pendingFormsOpen ? <PendingFormsDialog shifts={pendingFormShifts} onClose={() => setPendingFormsOpen(false)} /> : null}
    </main>
  );
}

function DashboardTaskCard({ task }: { task: TeacherTask }) { const normalized = task.status.toLowerCase().replace(/[_\s-]+/g, ""); const done = normalized === "done" || normalized === "completed"; const inProgress = normalized === "inprogress"; const overdue = Boolean(task.dueDate && task.dueDate < new Date() && !done); return <Link href={`/teacher/tasks/?task=${encodeURIComponent(task.id)}`} className={`flex min-h-16 items-center gap-3 rounded-xl border bg-white p-4 shadow-sm ${overdue ? "border-red-200" : "border-[#E2E8F0]"}`}><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${done ? "bg-emerald-50 text-emerald-600" : inProgress ? "bg-amber-50 text-amber-600" : "bg-blue-50 text-[#0386FF]"}`}><CheckCircle2 size={19} /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-[#1E293B]">{task.title}</span><span className={`mt-1 block text-xs ${overdue ? "font-bold text-red-600" : "text-[#64748B]"}`}>{task.dueDate ? `Due ${new Intl.DateTimeFormat(dateLocale(), { month: "short", day: "numeric" }).format(task.dueDate)}` : tr("No due date")}</span></span><span aria-hidden="true" className="text-[#94A3B8]">›</span></Link>; }

function ActiveSessionCard({ shift, kind, busy, notice, onClockAction }: { shift: TeacherShift; kind: string; busy: boolean; notice: string; onClockAction: () => void }) {
  const clockedIn = isDashboardClockedIn(shift);
  const elapsed = clockedIn ? elapsedLabel(shift.clockInTime && shift.start && shift.clockInTime < shift.start ? shift.start : shift.clockInTime ?? shift.start) : "";
  return <section className={`mt-4 rounded-3xl bg-gradient-to-br p-5 text-white shadow-lg ${clockedIn ? "from-[#10B981] to-[#059669]" : "from-[#0E72ED] to-[#0386FF]"}`} aria-label={tr("Active teacher session")}><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-white/20"><Clock3 size={21} /></span><p className="min-w-0 flex-1 text-sm font-bold text-white/90">{clockedIn ? tr("Active Session") : tr("Upcoming Session")}{kind ? <span className="ml-2 rounded-full border border-white/40 px-2 py-0.5 text-[11px] font-extrabold">{tr(kind)}</span> : null}</p><span className="rounded-full bg-white/20 px-3 py-1 text-xs font-extrabold">{clockedIn ? tr("In Progress") : tr("Ready")}</span></div><h2 className="mt-4 text-xl font-extrabold">{shift.title}</h2><p className="mt-1 text-sm text-white/80">{formatDateTimeRange(shift.start, shift.end)}</p>{elapsed ? <p className="mt-3 rounded-xl border border-white/20 bg-white/15 p-3 font-bold">{tr("Elapsed time:")} {elapsed}</p> : null}<div className="mt-4 grid grid-cols-2 gap-3"><Link href={`/teacher/shifts/?shift=${encodeURIComponent(shift.id)}`} className="flex min-h-11 items-center justify-center rounded-xl border border-white font-bold">{tr("View Session")}</Link><button type="button" disabled={busy} onClick={onClockAction} className={`min-h-11 rounded-xl bg-white font-extrabold disabled:opacity-60 ${clockedIn ? "text-[#EF4444]" : "text-[#0E72ED]"}`}>{busy ? tr("Working…") : clockedIn ? tr("Clock Out") : tr("Clock In")}</button></div>{notice ? <p role="status" className={`mt-3 rounded-xl px-3 py-2 text-sm font-semibold ${/^Successfully/.test(notice) ? "bg-white/15 text-white" : "bg-red-950/25 text-white"}`}>{notice}</p> : null}</section>;
}

function PendingFormsDialog({ shifts, onClose }: { shifts: TeacherShift[]; onClose: () => void }) {
  return <section className="fixed inset-0 z-[90] grid items-end bg-black/45 sm:place-items-center" role="dialog" aria-modal="true" aria-label={tr("Pending readiness forms")}><div className="max-h-[78vh] w-full overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-xl sm:rounded-3xl"><header className="flex items-center gap-3 border-b border-[#E2E8F0] p-5"><span className="grid h-11 w-11 place-items-center rounded-xl bg-amber-100 text-amber-600"><ClipboardList size={22} /></span><div className="min-w-0 flex-1"><h2 className="text-lg font-extrabold text-[#111827]">{tr("Pending Readiness Forms")}</h2><p className="text-sm text-[#64748B]">{tr("Select a class to complete its report.")}</p></div><button type="button" aria-label={tr("Close pending forms")} onClick={onClose} className="grid h-10 w-10 place-items-center rounded-xl text-[#64748B] hover:bg-[#F1F5F9]"><X size={20} /></button></header><div className="max-h-[calc(78vh-84px)] divide-y divide-[#E2E8F0] overflow-y-auto">{shifts.map((shift) => <div key={shift.id} className="flex flex-wrap items-center gap-3 p-5"><div className="min-w-0 flex-1"><p className="truncate font-bold text-[#334155]">{shift.title}</p><p className="mt-1 text-sm text-[#64748B]">{formatDateTimeRange(shift.start, shift.end)}</p><span className={`mt-2 inline-flex rounded-full px-2 py-1 text-xs font-bold ${isMissedStatus(shift.status) ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>{isMissedStatus(shift.status) ? tr("Missed") : tr("Completed")}</span></div><Link href={`/teacher/submit-form/?shift=${encodeURIComponent(shift.id)}`} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#0386FF] px-4 text-sm font-bold text-white">{tr("Fill Form")}</Link></div>)}</div></div></section>;
}

export function TeacherShell({
  activeLabel,
  breadcrumb,
  summary,
  children,
}: {
  activeLabel: string;
  breadcrumb: string;
  summary: TeacherSummary;
  children: ReactNode;
}) {
  const t = useT();
  // Hydration is done by the time effects run; let tr() start translating and
  // re-render the tree below in one pass.
  useEffect(() => markLocaleHydrated(), []);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [favoritedItems, setFavoritedItems] = useState<Set<string>>(new Set());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [canSwitchToAdmin, setCanSwitchToAdmin] = useState(false);
  const [notificationCount, setNotificationCount] = useState(0);
  const [aiTutorEnabled, setAiTutorEnabled] = useState(false);
  const [tontineEnabled, setTontineEnabled] = useState(false);
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const availableSidebarSections = useMemo(() => tontineEnabled ? [...teacherSections, { title: "Savings", items: [{ label: "Circles", icon: Landmark, href: "/teacher/circles/", color: "#0F766E" }] }] : teacherSections, [tontineEnabled]);
  const allSidebarItems = useMemo(() => availableSidebarSections.flatMap((section) => section.items), [availableSidebarSections]);
  const favoriteSidebarItems = allSidebarItems.filter((item) => favoritedItems.has(item.label));
  const visibleSidebarSections = useMemo(() => {
    if (!normalizedSearch) return availableSidebarSections;
    return availableSidebarSections
      .map((section) => {
        const titleMatches = section.title.toLowerCase().includes(normalizedSearch);
        const matchedItems = section.items.filter((item) => item.label.toLowerCase().includes(normalizedSearch));
        if (!titleMatches && matchedItems.length === 0) return null;
        return { ...section, items: titleMatches ? section.items : matchedItems };
      })
      .filter((section): section is SidebarSection => section !== null);
  }, [availableSidebarSections, normalizedSearch]);

  function toggleSection(title: string) {
    setCollapsedSections((current) => {
      const next = new Set(current);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  }

  function toggleFavoriteItem(label: string) {
    setFavoritedItems((current) => {
      const next = new Set(current);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  function resetSidebarLayout() {
    setSearchQuery("");
    setCollapsedSections(new Set());
    setFavoritedItems(new Set());
  }

  useEffect(() => {
    const openMenu = () => setMobileMenuOpen(true);
    window.addEventListener(TEACHER_MOBILE_MENU_EVENT, openMenu);
    return () => window.removeEventListener(TEACHER_MOBILE_MENU_EVENT, openMenu);
  }, []);

  useEffect(() => {
    try {
      const collapsed = JSON.parse(window.localStorage.getItem("teacher-sidebar-collapsed") || "[]");
      const favorites = JSON.parse(window.localStorage.getItem("teacher-sidebar-favorites") || "[]");
      if (Array.isArray(collapsed)) setCollapsedSections(new Set(collapsed.filter((item): item is string => typeof item === "string")));
      if (Array.isArray(favorites)) setFavoritedItems(new Set(favorites.filter((item): item is string => typeof item === "string")));
    } catch {}
    const user = auth.currentUser;
    if (user) {
      void getCurrentUserRecord(user).then((record) => {
        if (!record) return;
        const roles = rolesForUserRecord(record);
        // One language per person: the same `language_preference` the Flutter
        // app and the student dashboard read and write.
        applyLocale(String((record as Record<string, unknown>).language_preference ?? "") === "fr" ? "fr" : "en");
        setCanSwitchToAdmin(roles.has("admin") || roles.has("super_admin"));
        setAiTutorEnabled(record.ai_tutor_enabled === true);
        setTontineEnabled(record.tontine_enabled === true);
      });
      void getDocs(query(collection(db, "audit_notifications"), where("teacherId", "==", user.uid), where("read", "==", false), limit(100))).then((snapshot) => setNotificationCount(snapshot.size)).catch(() => setNotificationCount(0));
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem("teacher-sidebar-collapsed", JSON.stringify(Array.from(collapsedSections)));
  }, [collapsedSections]);

  useEffect(() => {
    window.localStorage.setItem("teacher-sidebar-favorites", JSON.stringify(Array.from(favoritedItems)));
  }, [favoritedItems]);

  const logout = async () => {
    await signOut(auth);
    // Never /login/ — that route forwards to the Flutter app, and teachers have
    // been moved off it. resetTeacherCutoverCache so the next person to sign in
    // on this tab is placed by their own answer, not the one just cached.
    resetTeacherCutoverCache();
    window.location.assign("/teacher/login/");
  };

  return (
    <main className={`h-screen overflow-hidden bg-[#F5F5F5] text-[#0F172A] ${activeLabel === "Settings" ? "teacher-settings" : ""}`}>
      <div className="flex h-screen overflow-hidden">
        <aside className="hidden h-screen w-[260px] shrink-0 flex-col border-r border-[#D7DEE8] bg-white shadow-[4px_0_18px_rgba(15,23,42,0.04)] lg:flex">
          <div className="flex min-h-14 items-center justify-center border-b border-black/5 px-4">
            <img src="/assets/Alluwal_Education_Hub_Logo.png" alt={tr("Alluwal Education Hub")} className="h-12 w-auto object-contain" />
          </div>
          <div className="flex items-center justify-between border-b border-black/10 px-4 py-3">
            <p className="text-[21px] font-black text-[#0F172A]">{t("Menu")}</p>
            <span className="text-[#64748B]">‹</span>
          </div>
          <div className="px-3 py-3">
            <label className="sr-only" htmlFor="teacher-shell-search">
              {t("Search dashboard")}
            </label>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" size={16} />
              <input
                id="teacher-shell-search"
                placeholder={tr("Search...")}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="h-10 w-full rounded-xl border border-black/10 bg-white px-9 text-sm text-[#334155] outline-none focus:border-[#0386FF]"
              />
              {searchQuery.trim() ? (
                <button
                  type="button"
                  aria-label={tr("Clear search")}
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-[#94A3B8] hover:bg-black/5 hover:text-[#334155]"
                >
                  <X size={15} />
                </button>
              ) : null}
            </div>
          </div>
          <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label={tr("Teacher dashboard navigation")}>
            {favoriteSidebarItems.length > 0 ? (
              <SidebarFavorites
                items={favoriteSidebarItems}
                favoritedItems={favoritedItems}
                activeLabel={activeLabel}
                onToggleFavorite={toggleFavoriteItem}
              />
            ) : null}
            {visibleSidebarSections.map((section) => {
              const isCollapsed = !normalizedSearch && collapsedSections.has(section.title);
              return (
                <div key={section.title} className="mb-3">
                  <button
                    type="button"
                    onClick={() => toggleSection(section.title)}
                    className="flex min-h-9 w-full items-center gap-2 rounded-xl px-2 text-left text-[10px] font-black uppercase tracking-[0.14em] text-[#94A3B8] hover:bg-[#F8FAFC]"
                    aria-expanded={!isCollapsed}
                    aria-label={`${isCollapsed ? tr("Expand") : tr("Collapse")} ${section.title}`}
                  >
                    <Grid3X3 size={14} />
                    <span className="min-w-0 flex-1 truncate">{t(section.title)}</span>
                    <span>{isCollapsed ? "⌄" : "⌃"}</span>
                  </button>
                  {!isCollapsed ? (
                    <SidebarItems
                      items={section.items}
                      favoritedItems={favoritedItems}
                      activeLabel={activeLabel}
                      onToggleFavorite={toggleFavoriteItem}
                    />
                  ) : null}
                </div>
              );
            })}
          </nav>
          <div className="border-t border-black/10 bg-[#F8FAFC] px-3 py-3">
            <button
              type="button"
              onClick={resetSidebarLayout}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[#94A3B8] hover:bg-white hover:text-[#334155]"
            >
              <RotateCcw size={15} />
              {t("Reset Layout")}
            </button>
          </div>
        </aside>

        <section className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden">
          <header className="hidden min-h-14 shrink-0 items-center justify-between border-b border-black/5 bg-white px-4 lg:flex">
            <p className="text-sm font-bold text-[#64748B]">{breadcrumb.split(" / ").map((part) => tr(part)).join(" / ")}</p>
            <div className="flex items-center gap-3">
              <span className="inline-flex min-h-9 items-center rounded-full bg-[#0386FF] px-4 text-xs font-black text-white">{tr("Teacher")}</span>
              <Link href="/teacher/report/" aria-label={notificationCount ? `${notificationCount} unread report notification${notificationCount === 1 ? "" : "s"}` : tr("Open report notifications")} className="relative grid h-11 w-11 place-items-center rounded-xl text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0386FF]"><Bell size={20} />{notificationCount ? <span className="absolute right-1 top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-black text-white">{notificationCount > 99 ? "99+" : notificationCount}</span> : null}</Link>
              <div className="relative">
                <button type="button" aria-label={tr("Open teacher account menu")} aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen((current) => !current)} className="flex min-h-11 items-center gap-3 rounded-xl px-2 hover:bg-[#F8FAFC]">
                  <span className="max-w-[240px] truncate text-sm font-semibold text-[#2563EB]">{summary.displayName}</span>
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-[#009688] text-sm font-black text-white">{summary.initials}</span>
                </button>
                {accountMenuOpen ? (
                  <div className="absolute right-0 top-12 z-50 w-56 rounded-2xl border border-[#E2E8F0] bg-white p-2 shadow-xl" role="menu" aria-label={tr("Teacher account menu")}>
                    <Link href="/teacher/profile/" role="menuitem" className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-bold text-[#334155] hover:bg-[#F1F5F9]"><CircleUserRound size={18} />{tr("View Profile")}</Link>
                    <Link href="/teacher/settings/" role="menuitem" className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-bold text-[#334155] hover:bg-[#F1F5F9]"><Settings size={18} />{tr("Settings")}</Link>
                    {canSwitchToAdmin ? <Link href="/admin/" role="menuitem" className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-bold text-[#334155] hover:bg-[#F1F5F9]"><ShieldCheck size={18} />{tr("Switch to Admin")}</Link> : null}
                    <button type="button" role="menuitem" onClick={() => void logout()} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold text-[#DC2626] hover:bg-[#FEF2F2]"><LogOut size={18} />{tr("Log out")}</button>
                  </div>
                ) : null}
              </div>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto" aria-label={tr("Teacher page content")}>{children}</div>
        </section>
      </div>
      {mobileMenuOpen ? (
        <TeacherMobileMenu
          activeLabel={activeLabel}
          summary={summary}
          canSwitchToAdmin={canSwitchToAdmin}
          tontineEnabled={tontineEnabled}
          onLogout={() => void logout()}
          onClose={() => setMobileMenuOpen(false)}
        />
      ) : null}
      {aiTutorEnabled ? <Link href="/teacher/tutor/" aria-label={tr("Open AI Tutor")} className="fixed bottom-5 right-5 z-40 inline-flex min-h-12 items-center gap-2 rounded-full bg-[#0E72ED] px-5 font-extrabold text-white shadow-xl hover:bg-[#075FC9]"><Bot size={20} />{tr("AI Tutor")}</Link> : null}
    </main>
  );
}

function TeacherMobileMenu({
  activeLabel,
  summary,
  canSwitchToAdmin,
  tontineEnabled,
  onLogout,
  onClose,
}: {
  activeLabel: string;
  summary: TeacherSummary;
  canSwitchToAdmin: boolean;
  tontineEnabled: boolean;
  onLogout: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <section className="fixed inset-0 z-[80] lg:hidden" aria-label={tr("Teacher mobile menu")}>
      <button type="button" aria-label={tr("Close teacher menu backdrop")} onClick={onClose} className="absolute inset-0 bg-black/40" />
      <aside className="absolute inset-y-0 left-0 flex w-[310px] max-w-[86vw] flex-col bg-white shadow-2xl">
        <div className="flex min-h-16 items-center gap-3 border-b border-black/10 px-4">
          <img src="/assets/Alluwal_Education_Hub_Logo.png" alt={tr("Alluwal Education Hub")} className="h-11 w-auto object-contain" />
          <button type="button" aria-label={tr("Close teacher menu")} onClick={onClose} className="ml-auto grid h-10 w-10 place-items-center rounded-xl text-[#64748B] hover:bg-[#F8FAFC]">
            <X size={20} />
          </button>
        </div>
        <div className="flex items-center gap-3 border-b border-black/10 px-4 py-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-[#009688] text-sm font-black text-white">{summary.initials}</span>
          <div className="min-w-0">
            <p className="truncate text-sm font-black text-[#0F172A]">{summary.displayName}</p>
            <p className="text-xs font-bold text-[#64748B]">{tr("Teacher")}</p>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label={tr("Teacher mobile navigation")}>
          {teacherSections.map((section) => (
            <div key={section.title} className="mb-5">
              <p className="mb-2 flex items-center gap-2 px-2 text-[10px] font-black uppercase tracking-[0.14em] text-[#94A3B8]">
                <Grid3X3 size={14} />
                {t(section.title)}
              </p>
              <div className="grid gap-1">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.label === activeLabel;
                  return (
                    <Link
                      key={item.label}
                      href={item.href}
                      onClick={onClose}
                      className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-bold ${
                        isActive ? "bg-[#E6EEF8] text-[#001E4E]" : "text-[#334155] hover:bg-[#F1F4F8]"
                      }`}
                    >
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#F8FAFC]">
                        <Icon size={19} style={{ color: item.color }} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
          {tontineEnabled ? <div className="mb-5"><p className="mb-2 flex items-center gap-2 px-2 text-[10px] font-black uppercase tracking-[0.14em] text-[#94A3B8]"><Grid3X3 size={14} />{tr("Savings")}</p><Link href="/teacher/circles/" onClick={onClose} className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-bold ${activeLabel === "Circles" ? "bg-[#E6EEF8] text-[#001E4E]" : "text-[#334155] hover:bg-[#F1F4F8]"}`}><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#F8FAFC] text-[#0F766E]"><Landmark size={19} /></span>{tr("Circles")}</Link></div> : null}
        </nav>
        <div className="border-t border-black/10 p-3">
          <Link href="/teacher/profile/" onClick={onClose} className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-bold text-[#334155] hover:bg-[#F1F5F9]"><CircleUserRound size={19} />{tr("View Profile")}</Link>
          <Link href="/teacher/settings/" onClick={onClose} className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-bold text-[#334155] hover:bg-[#F1F5F9]"><Settings size={19} />{tr("Settings")}</Link>
          {canSwitchToAdmin ? <Link href="/admin/" onClick={onClose} className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-bold text-[#334155] hover:bg-[#F1F5F9]"><ShieldCheck size={19} />{tr("Switch to Admin")}</Link> : null}
          <button type="button" onClick={onLogout} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold text-[#DC2626] hover:bg-[#FEF2F2]"><LogOut size={19} />{tr("Log out")}</button>
        </div>
      </aside>
    </section>
  );
}

function MetricCard({
  icon: Icon,
  iconColor,
  value,
  label,
  loading,
}: {
  icon: LucideIcon;
  iconColor: string;
  value: string;
  label: string;
  loading: boolean;
}) {
  return (
    <div className="grid min-h-[72px] place-items-center rounded-lg bg-white px-1 py-2 shadow-sm lg:px-3 lg:py-3">
      <Icon size={17} style={{ color: iconColor }} />
      <div className="text-center">
        <p className="text-base font-black text-[#111827]">{loading ? "..." : value}</p>
        <p className="max-w-full truncate text-[10px] font-medium text-[#64748B] lg:text-[11px]">{tr(label)}</p>
      </div>
    </div>
  );
}

function LeadershipCell({ label, hours, pay, loading }: { label: string; hours: number; pay: number; loading: boolean }) {
  return (
    <div className="px-4 py-3 text-center">
      <p className="text-base font-black text-[#111827]">{loading ? "..." : `${formatNumber(hours)}h`}</p>
      <p className="mt-0.5 text-[11px] font-semibold text-[#64748B]">{tr(label)}{loading ? "" : ` · ${money(pay)}`}</p>
    </div>
  );
}

function EarningCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-h-[52px] place-items-center border-r border-white/20 px-2 py-2 last:border-r-0">
      <div className="text-center">
        <p className="text-sm font-black">{value}</p>
        <p className="mt-0.5 text-[10px] font-bold">{tr(label)}</p>
      </div>
    </div>
  );
}

function EmptyNextClass() {
  return (
    <div className="grid min-h-[192px] w-full max-w-[240px] place-items-center rounded-xl border border-[#E2E8F0] bg-white px-5 text-center shadow-sm lg:min-h-[192px]">
      <div>
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#F1F5F9] text-[#94A3B8]">
          <CalendarCheck size={32} />
        </span>
        <h2 className="mt-5 text-lg font-black text-[#64748B]">{tr("No Upcoming Classes")}</h2>
        <p className="mt-2 text-sm font-medium text-[#94A3B8]">{tr("Enjoy your free time!")}</p>
      </div>
    </div>
  );
}

function NextClassCard({ shift }: { shift: TeacherShift }) {
  return (
    <Link href={`/teacher/shifts/?shift=${encodeURIComponent(shift.id)}`} aria-label={`View ${shift.title} session details`} className="block w-full max-w-[420px] rounded-xl border border-[#BFDBFE] bg-white p-5 shadow-sm hover:border-[#0386FF] hover:shadow-md">
      <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#0386FF]">{tr("Upcoming class")}</p>
      <h2 className="mt-2 text-lg font-black text-[#111827]">{shift.title}</h2>
      <p className="mt-2 text-sm font-semibold text-[#64748B]">{shift.studentNames.join(", ") || "Students"}</p>
      <p className="mt-3 text-sm font-medium text-[#334155]">{formatDateTimeRange(shift.start, shift.end)}</p>
    </Link>
  );
}

function QuickAccessCard({ item }: { item: { label: string; icon: LucideIcon; href: string; color: string } }) {
  const t = useT();
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      className="grid min-h-[78px] place-items-center rounded-xl border border-[#E2E8F0] bg-white px-1 py-3 text-center shadow-sm lg:min-h-[270px] lg:px-2"
    >
      <span className="grid h-11 w-11 place-items-center rounded-full bg-[#F1F5F9]" style={{ color: item.color }}>
        <Icon size={22} />
      </span>
      <span className="mt-2 max-w-full truncate text-[11px] font-semibold text-[#475569] lg:text-xs">{t(item.label)}</span>
    </Link>
  );
}

function SidebarFavorites({
  items,
  favoritedItems,
  activeLabel,
  onToggleFavorite,
}: {
  items: SidebarItem[];
  favoritedItems: Set<string>;
  activeLabel: string;
  onToggleFavorite: (label: string) => void;
}) {
  const t = useT();
  return (
    <div aria-label={tr("Pinned dashboard items")} className="mb-3 rounded-2xl border border-black/10 bg-[#F8FAFC] p-3">
      <div className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-[#64748B]">
        <Star size={14} className="fill-[#F59E0B] text-[#F59E0B]" />
        {tr("Favorites")}
      </div>
      <SidebarItems items={items} favoritedItems={favoritedItems} activeLabel={activeLabel} onToggleFavorite={onToggleFavorite} />
    </div>
  );
}

function SidebarItems({
  items,
  favoritedItems,
  activeLabel,
  onToggleFavorite,
}: {
  items: SidebarItem[];
  favoritedItems: Set<string>;
  activeLabel: string;
  onToggleFavorite: (label: string) => void;
}) {
  const t = useT();
  return (
    <div className="grid gap-1">
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = item.label === activeLabel;
        return (
          <div key={item.label} className="flex min-h-10 items-center gap-2">
            <Link
              href={item.href}
              className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 text-sm font-bold ${
                isActive ? "bg-[#E6EEF8] text-[#001E4E]" : "text-[#334155] hover:bg-[#F1F4F8]"
              }`}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#F8FAFC]">
                <Icon size={18} style={{ color: item.color }} />
              </span>
              <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
            </Link>
            <button
              type="button"
              aria-label={`${favoritedItems.has(item.label) ? tr("Unpin") : tr("Pin")} ${item.label}`}
              onClick={() => onToggleFavorite(item.label)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[#94A3B8] hover:bg-[#F8FAFC] hover:text-[#F59E0B]"
            >
              <Star size={17} className={favoritedItems.has(item.label) ? "fill-[#F59E0B] text-[#F59E0B]" : ""} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function TeacherAccessPrompt({ access }: { access: AccessState }) {
  const checking = access === "checking";
  return (
    <main className="grid min-h-screen place-items-center bg-[#F5F8FB] px-4 py-10 text-[#0F172A]">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#E6F3FF] text-[#0386FF]">
          <LayoutDashboard size={24} />
        </div>
        <h1 className="mt-4 text-2xl font-black">{checking ? tr("Checking teacher access") : access === "signedOut" ? tr("Teacher sign-in required") : tr("Teacher access required")}</h1>
        <p className="mt-2 text-sm leading-6 text-[#64748B]">
          {checking ? tr("Please wait while we verify your account.") : tr("Sign in with a teacher account to open the teacher dashboard.")}
        </p>
        {!checking ? (
          <Link href="/teacher/login/" className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#0386FF] px-5 text-sm font-bold text-white">
            {tr("Go to login")}
          </Link>
        ) : null}
      </section>
    </main>
  );
}

async function loadTeacherHomeData(uid: string): Promise<{data: TeacherHomeData; failed: string[]}> {
  const results = await Promise.allSettled([loadTeacherShifts(uid), loadTeacherTasks(uid), loadTeacherTimesheets(uid), loadTeacherFormShiftIds(uid)]);
  const labels = ["class schedule", "tasks", "timesheets", "form status"];
  return {
    data: {
      shifts: results[0].status === "fulfilled" ? results[0].value : [],
      tasks: results[1].status === "fulfilled" ? results[1].value : [],
      timesheets: results[2].status === "fulfilled" ? results[2].value : [],
      completedFormShiftIds: results[3].status === "fulfilled" ? results[3].value : new Set(),
    },
    failed: results.flatMap((result, index) => result.status === "rejected" ? [labels[index]] : []),
  };
}

async function loadTeacherFormShiftIds(uid: string) {
  const snapshots = await Promise.all(["userId", "submittedBy", "submitted_by"].map((field) => getDocs(query(collection(db, "form_responses"), where(field, "==", uid), limit(200))).catch(() => null)));
  const ids = new Set<string>();
  snapshots.flatMap((snapshot) => snapshot?.docs ?? []).forEach((entry) => {
    const data = entry.data() as Record<string, unknown>;
    const shiftId = stringValue(data.shiftId ?? data.shift_id ?? data.linked_shift_id);
    if (shiftId) ids.add(shiftId);
  });
  return ids;
}

function homeLoadError(failed: string[]) {
  if (!failed.length) return "";
  return `Some dashboard data could not be refreshed: ${failed.join(", ")}. Existing values for those sections may be incomplete.`;
}

async function loadTeacherShifts(uid: string) {
  const docs = await fetchTeacherShiftDocs(uid, { daysBack: 60, daysForward: 60, cap: 600 });
  const byId = new Map<string, TeacherShift>();
  docs.forEach((entry) => byId.set(entry.id, normalizeShift(entry.id, entry.data() as Record<string, unknown>)));
  return Array.from(byId.values());
}

async function loadTeacherTasks(uid: string) {
  const byAssignee = await getDocs(query(collection(db, "tasks"), where("assignedTo", "array-contains", uid), limit(50)));
  return byAssignee.docs.map((entry) => normalizeTask(entry.id, entry.data() as Record<string, unknown>));
}

async function loadTeacherTimesheets(uid: string) {
  // Every timesheet since the start of the earlier of this week and this
  // month (a day earlier for clock-ins near midnight). The cards add these up,
  // so a cap here silently drops pay.
  const now = new Date();
  const from = new Date(Math.min(startOfWeek(now).getTime(), new Date(now.getFullYear(), now.getMonth(), 1).getTime()) - 86400000);
  const snap = await getDocs(
    query(collection(db, "timesheet_entries"), where("teacher_id", "==", uid), where("created_at", ">=", Timestamp.fromDate(from))),
  );
  return snap.docs
    .map((entry) => normalizeTimesheet(entry.id, entry.data() as Record<string, unknown>))
    .filter((entry) => entry.status !== "rejected");
}

function normalizeShift(id: string, data: Record<string, unknown>): TeacherShift {
  const studentNames = arrayOfStrings(data.student_names ?? data.studentNames);
  const title =
    stringValue(data.custom_name ?? data.customName) ||
    stringValue(data.auto_generated_name ?? data.autoGeneratedName) ||
    stringValue(data.subject_display_name ?? data.subjectDisplayName ?? data.subject) ||
    "Teaching Shift";
  return {
    id,
    title,
    studentNames,
    start: dateValue(data.shift_start ?? data.shiftStart ?? data.start_time ?? data.startTime),
    end: dateValue(data.shift_end ?? data.shiftEnd ?? data.end_time ?? data.endTime),
    status: stringValue(data.status) || "scheduled",
    isClockedIn: data.is_clocked_in === true || data.isClockedIn === true,
    clockInTime: dateValue(data.clock_in_time ?? data.clockInTime),
    clockOutTime: dateValue(data.clock_out_time ?? data.clockOutTime),
    subject: stringValue(data.subject_display_name ?? data.subjectDisplayName ?? data.subject),
    category: stringValue(data.shift_category ?? data.shiftCategory ?? data.category) || "teaching",
    leaderRole: stringValue(data.leader_role ?? data.leaderRole),
    teacherName: stringValue(data.teacher_name ?? data.teacherName),
    hourlyRate: numberValue(data.hourly_rate ?? data.hourlyRate, 0),
  };
}

function normalizeTask(id: string, data: Record<string, unknown>): TeacherTask {
  return {
    id,
    title: stringValue(data.title) || "Untitled Task",
    dueDate: dateValue(data.dueDate ?? data.due_date),
    status: stringValue(data.status).replace("TaskStatus.", "") || "todo",
  };
}

function normalizeTimesheet(id: string, data: Record<string, unknown>): TeacherTimesheet {
  const date = dateValue(data.clock_in_timestamp ?? data.clockInTimestamp ?? data.created_at ?? data.createdAt ?? data.date);
  const hours = timesheetHours(data);
  const pay = numberValue(data.payment_amount ?? data.paymentAmount ?? data.total_pay ?? data.totalPay, hours * numberValue(data.hourly_rate ?? data.hourlyRate, 0));
  return {
    id,
    date,
    hours,
    pay,
    status: stringValue(data.status).toLowerCase(),
    section: clockSectionOf(data.shift_category ?? data.shiftCategory),
  };
}

/** Hours from the clock-in/out times; total_hours is stored as text ("02:00:00"). */
function timesheetHours(data: Record<string, unknown>): number {
  const start = dateValue(data.clock_in_timestamp ?? data.clockInTimestamp);
  const end = dateValue(data.effective_end_timestamp ?? data.clock_out_timestamp ?? data.clockOutTimestamp);
  if (start && end && end > start) return (end.getTime() - start.getTime()) / 3600000;
  const raw = data.total_hours ?? data.totalHours ?? data.hours;
  if (typeof raw === "string" && /^\d+:\d{1,2}(:\d{1,2})?$/.test(raw.trim())) {
    const [h, m, sec] = raw.trim().split(":").map(Number);
    return h + (m || 0) / 60 + (sec || 0) / 3600;
  }
  return numberValue(raw, 0);
}

function summaryForUser(user: User, data: UserRecord | null): TeacherSummary {
  const displayName =
    data
      ? [stringValue(data.first_name ?? data["first-name"]), stringValue(data.last_name ?? data["last-name"])].filter(Boolean).join(" ")
      : "";
  const fallback = user.displayName?.trim() || user.email?.replace(/@.*/, "") || "Teacher";
  const name = displayName || fallback;
  return {
    displayName: name,
    firstName: name.split(/\s+/)[0] || "Teacher",
    initials: initialsFromName(name),
  };
}

function arrayOfStrings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => stringValue(item)).filter(Boolean);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown, fallback: number) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && !Number.isNaN(Number(value))) return Number(value);
  return fallback;
}

function dateValue(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    const parsed = value.toDate();
    return parsed instanceof Date && !Number.isNaN(parsed.getTime()) ? parsed : null;
  }
  return null;
}

function startOfWeek(date: Date) {
  const normalized = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = normalized.getDay() === 0 ? 6 : normalized.getDay() - 1;
  normalized.setDate(normalized.getDate() - offset);
  return normalized;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function isSameDay(value: Date | null, day: Date) {
  return Boolean(value && value.getFullYear() === day.getFullYear() && value.getMonth() === day.getMonth() && value.getDate() === day.getDate());
}

function isClosedStatus(status: string) {
  return ["cancelled", "completed", "fullycompleted", "fully_completed", "missed"].includes(status.toLowerCase().replace(/\s+/g, ""));
}

function isCompletedStatus(status: string) {
  return ["completed", "fullycompleted", "fully_completed", "partiallycompleted", "partially_completed"].includes(status.toLowerCase().replace(/\s+/g, ""));
}

function isMissedStatus(status: string) {
  return ["missed", "no_show", "noshow"].includes(status.toLowerCase().replace(/\s+/g, ""));
}

function isFormRequiredStatus(status: string) { return isCompletedStatus(status) || isMissedStatus(status); }

function isDashboardClockedIn(shift: TeacherShift) { return Boolean((shift.isClockedIn || shift.status.toLowerCase() === "active") && shift.clockInTime && !shift.clockOutTime); }
function canDashboardClockIn(shift: TeacherShift) { if (!shift.start || !shift.end || isDashboardClockedIn(shift) || isClosedStatus(shift.status)) return false; const now = trueNow(); return now >= new Date(shift.start.getTime() - 60_000) && now <= shift.end; }
function elapsedLabel(start: Date | null) { const milliseconds = start ? Math.max(0, Date.now() - start.getTime()) : 0; const hours = Math.floor(milliseconds / 3_600_000); const minutes = Math.floor(milliseconds % 3_600_000 / 60_000); return `${hours}h ${String(minutes).padStart(2, "0")}m`; }

type DashboardLocation = { latitude: number; longitude: number; address: string; neighborhood: string };
async function getDashboardLocation(): Promise<DashboardLocation> { if (!("geolocation" in navigator)) throw new Error(tr("Location access is required to clock in or out.")); try { const position = await new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 })); const { latitude, longitude } = position.coords; return { latitude, longitude, address: `Location: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`, neighborhood: "GPS coordinates" }; } catch { throw new Error(tr("Location access is required to clock in or out. Allow location access and try again.")); } }

async function dashboardClockIn(user: User, shift: TeacherShift, location: DashboardLocation) {
  if (!canDashboardClockIn(shift)) throw new Error(tr("This shift is not available for clock-in right now."));
  if (await findDashboardOpenEntry(user.uid, shift.id)) throw new Error(tr("You are already clocked in to this shift."));
  const now = trueNow(); const timesheetRef = doc(collection(db, "timesheet_entries")); const shiftRef = doc(db, "teaching_shifts", shift.id);
  await runTransaction(db, async (transaction) => {
    const currentSnap = await transaction.get(shiftRef); if (!currentSnap.exists()) throw new Error(tr("This shift is no longer available."));
    const current = currentSnap.data() as Record<string, unknown>; if (dateValue(current.clock_in_time ?? current.clockInTime) && !dateValue(current.clock_out_time ?? current.clockOutTime)) throw new Error(tr("You are already clocked in to this shift."));
    transaction.set(timesheetRef, { teacher_id: user.uid, teacher_email: user.email, teacher_name: shift.teacherName, shift_id: shift.id, shift_category: shift.category, leader_role: shift.leaderRole || null, date: dashboardDate(now), student_name: shift.studentNames.join(", ") || shift.title, start_time: dashboardTime(now), end_time: "", total_hours: "00:00", hourly_rate: shift.hourlyRate, pay_rate_source: shift.hourlyRate > 0 ? "teaching_shift_rate" : "timesheet_fallback_rate", is_subject_billable: shift.category === "teaching", description: clockSectionOf(shift.category) === "leadership" ? `Leadership shift: ${shift.title}` : `Teaching session: ${shift.subject || shift.title} - ${shift.title}`, status: "pending", source: "shift_clock_in", completion_method: "pending", clock_in_timestamp: Timestamp.fromDate(now), clock_in_status: deviationStatus(now, shift.start), clock_in_deviation_minutes: deviationMinutes(now, shift.start), clock_in_platform: "web", clock_in_latitude: location.latitude, clock_in_longitude: location.longitude, clock_in_address: location.address, clock_in_neighborhood: location.neighborhood, shift_title: shift.title, scheduled_start: shift.start ? Timestamp.fromDate(shift.start) : null, scheduled_end: shift.end ? Timestamp.fromDate(shift.end) : null, scheduled_duration_minutes: shift.start && shift.end ? Math.max(0, Math.round((shift.end.getTime() - shift.start.getTime()) / 60_000)) : 0, created_at: serverTimestamp(), updated_at: serverTimestamp() });
    transaction.update(shiftRef, { last_modified: Timestamp.fromDate(now), status: "active", clock_out_time: null, clock_in_time: Timestamp.fromDate(now), last_clock_in_platform: "web" });
  });
  return tr("Successfully clocked in to {name}", { name: shift.title });
}

async function dashboardClockOut(user: User, shift: TeacherShift, location: DashboardLocation) {
  const open = await findDashboardOpenEntry(user.uid, shift.id); if (!open) throw new Error(tr("No active clock-in found for this shift."));
  const now = trueNow(); const clockIn = dateValue(open.data.clock_in_timestamp) ?? shift.clockInTime ?? shift.start ?? now; const effectiveStart = shift.start && clockIn < shift.start ? shift.start : clockIn; const effectiveEnd = shift.end && now > shift.end ? shift.end : now; const duration = Math.max(0, effectiveEnd.getTime() - effectiveStart.getTime()); const hours = duration / 3_600_000; const shiftRef = doc(db, "teaching_shifts", shift.id);
  await runTransaction(db, async (transaction) => { const entrySnap = await transaction.get(open.ref); if (!entrySnap.exists() || dateValue(entrySnap.data().clock_out_timestamp) || stringValue(entrySnap.data().end_time)) throw new Error(tr("This shift has already been clocked out.")); const shiftSnap = await transaction.get(shiftRef); if (!shiftSnap.exists()) throw new Error(tr("This shift is no longer available.")); transaction.update(open.ref, { end_time: dashboardTime(effectiveEnd), total_hours: dashboardDuration(duration), clock_out_timestamp: Timestamp.fromDate(now), effective_end_timestamp: Timestamp.fromDate(effectiveEnd), total_pay: hours * shift.hourlyRate, payment_amount: hours * shift.hourlyRate, status: "pending", completion_method: "manual", clock_out_status: deviationStatus(now, shift.end), clock_out_deviation_minutes: deviationMinutes(now, shift.end), clock_out_latitude: location.latitude, clock_out_longitude: location.longitude, clock_out_address: location.address, clock_out_neighborhood: location.neighborhood, clock_out_platform: "web", updated_at: serverTimestamp() }); transaction.update(shiftRef, { last_modified: Timestamp.fromDate(now), clock_out_time: Timestamp.fromDate(now) }); });
  return `Successfully clocked out from ${shift.title}`;
}

async function findDashboardOpenEntry(uid: string, shiftId: string) { const base = [where("teacher_id", "==", uid), where("shift_id", "==", shiftId), limit(1)] as const; for (const end of ["", null]) { const snapshot = await getDocs(query(collection(db, "timesheet_entries"), where("end_time", "==", end), ...base)); const first = snapshot.docs[0]; if (first) return { ref: first.ref, data: first.data() as Record<string, unknown> }; } return null; }
function deviationMinutes(actual: Date, scheduled: Date | null) { return scheduled ? Math.trunc((actual.getTime() - scheduled.getTime()) / 60_000) : 0; }
function deviationStatus(actual: Date, scheduled: Date | null) { const deviation = deviationMinutes(actual, scheduled); return Math.abs(deviation) <= 5 ? "on_time" : deviation > 5 ? "late" : "early"; }
function dashboardDate(value: Date) { return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`; }
function dashboardTime(value: Date) { return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`; }
function dashboardDuration(ms: number) { const seconds = Math.floor(ms / 1000); return `${String(Math.floor(seconds / 3600)).padStart(2, "0")}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`; }
function clockError(cause: unknown) { const message = cause instanceof Error ? cause.message : "Clock action failed."; return /permission|denied/i.test(message) ? "Clock action failed because your account does not have permission for this shift." : /offline|network|unavailable/i.test(message) ? "Clock action failed. Check your connection and try again." : message; }

function formatNumber(value: number) {
  return value.toFixed(1).replace(/\\.0$/, ".0");
}

function money(value: number) {
  return `$${value.toFixed(2)}`;
}

function formatDateTimeRange(start: Date | null, end: Date | null) {
  if (!start && !end) return "Schedule pending";
  const day = start?.toLocaleDateString(dateLocale(), { weekday: "short", month: "short", day: "numeric" }) ?? "Date pending";
  const startTime = start?.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" }) ?? "-";
  const endTime = end?.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" }) ?? "-";
  return `${day} · ${startTime}-${endTime}`;
}

function initialsFromName(name: string) {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "TE";
}
