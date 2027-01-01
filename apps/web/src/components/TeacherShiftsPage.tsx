"use client";

import Link from "next/link";
import { onAuthStateChanged, type User } from "firebase/auth";
import { addDoc, collection, doc, getDocs, limit, query, runTransaction, serverTimestamp, Timestamp, updateDoc, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  CalendarCheck,
  CalendarDays,
  Clock,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  FileCheck2,
  Info,
  List,
  Menu,
  PanelTop,
  RefreshCw,
  Settings,
  Shuffle,
  Timer,
  Video,
  X,
} from "lucide-react";
import { auth, db } from "@/lib/firebase";
import { fetchTeacherShiftDocs } from "@/lib/teacherShiftQueries";
import { getCurrentUserRecord, isCurrentUserTeacher } from "@/lib/userRoles";
import { TeacherAccessPrompt, TeacherShell, openTeacherMobileMenu } from "@/components/TeacherDashboardHome";
import { tr, dateLocale} from "@/lib/i18n";
import { openClockIn } from "@/lib/clockSections";
import { useNow } from "@/lib/useNow";
import { syncServerClock, trueNow } from "@/lib/serverClock";
import { TeacherMakeupRequestDialog } from "@/components/TeacherMakeupRequestDialog";
import { canRequestMakeup, isShiftAfterStrictPolicy, latestRequestByShift, type MakeupRequest, type MakeupSourceShift } from "@/lib/makeupRequests";
import { loadTeacherMakeupRequests } from "@/lib/makeupRequestsClient";
import { PAUSE_REASONS, canRequestPause, latestPauseRequestByShift, pauseDays, pauseQuickPicks, pauseSelection, pauseStateFor, pendingPauseShiftIds, type PauseRequest, type PauseState } from "@/lib/pauseRequests";
import { loadTeacherPauseRequests, requestClassPause, reviewPauseRequest } from "@/lib/pauseRequestsClient";
import { OFFER_WINDOW_DAYS, canOfferShift, canWithdrawOffer, offerQuickPicks, offerReportNotes, offerSelection, sameSelection, seriesOfferDays, seriesIdOf, type OfferFailure, type SeriesShift } from "@/lib/shiftTrading";
import { setShiftOffers } from "@/lib/shiftTradingClient";

type AccessState = "checking" | "signedOut" | "allowed" | "denied";
type UserRecord = Record<string, unknown>;

type TeacherSummary = {
  displayName: string;
  firstName: string;
  initials: string;
};

type TeacherShift = {
  id: string;
  title: string;
  studentNames: string[];
  studentIds: string[];
  start: Date | null;
  end: Date | null;
  status: string;
  subject: string;
  subjectName: string;
  subjectId: string;
  subjectDisplayName: string;
  teacherTimezone: string;
  category: string;
  leaderRole: string;
  teacherName: string;
  teacherId: string;
  hourlyRate: number;
  clockInTime: Date | null;
  clockOutTime: Date | null;
  formResponseId: string;
  isPublished: boolean;
  templateId: string;
  /** Cancelled by a pause, not by an ordinary cancellation. */
  paused: boolean;
  /** The teacher asked to pause it and an admin has not answered yet. */
  pauseWaiting: boolean;
};

export function TeacherShiftsPage() {
  const [access, setAccess] = useState<AccessState>("checking");
  const [summary, setSummary] = useState<TeacherSummary>({ displayName: "Teacher", firstName: "Teacher", initials: "TE" });
  const [loadedShifts, setShifts] = useState<TeacherShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [rangeMode, setRangeMode] = useState<"day" | "week" | "month">("week");
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedShift, setSelectedShift] = useState<TeacherShift | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [issueShift, setIssueShift] = useState<TeacherShift | null>(null);
  const [timezoneOpen, setTimezoneOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [clockBusyShiftId, setClockBusyShiftId] = useState<string | null>(null);
  const [makeupRequests, setMakeupRequests] = useState<Map<string, MakeupRequest>>(() => new Map());
  const [makeupShift, setMakeupShift] = useState<TeacherShift | null>(null);
  const [offerBusyShiftId, setOfferBusyShiftId] = useState<string | null>(null);
  const [pauseRequests, setPauseRequests] = useState<PauseRequest[]>([]);
  const [pauseBusy, setPauseBusy] = useState(false);
  // Opens the issue dialog straight on the pause option.
  const [issueStart, setIssueStart] = useState<"pause" | null>(null);
  const pauseByShift = useMemo(() => latestPauseRequestByShift(pauseRequests), [pauseRequests]);
  const pausePendingIds = useMemo(() => pendingPauseShiftIds(pauseRequests), [pauseRequests]);
  const shifts = useMemo(
    () => loadedShifts.map((shift) => (pausePendingIds.has(shift.id) ? { ...shift, pauseWaiting: true } : shift)),
    [loadedShifts, pausePendingIds],
  );

  const refreshPauseRequests = async (uid: string) => {
    try {
      setPauseRequests(await loadTeacherPauseRequests(uid));
    } catch {
      // The schedule works without them; a retry happens on the next load.
    }
  };

  const refreshMakeupRequests = async (uid: string) => {
    try {
      setMakeupRequests(latestRequestByShift(await loadTeacherMakeupRequests(uid)));
    } catch {
      // Without requests the dialog still shows the class; a retry happens on the next load.
    }
  };

  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3000);
  };

  const handleClockAction = async (shift: TeacherShift) => {
    if (!currentUser || clockBusyShiftId) return;
    setClockBusyShiftId(shift.id);
    try {
      await syncServerClock();
      const action = clockAction(shift);
      if (action.kind === "disabled") {
        showNotice(action.disabledMessage);
        return;
      }
      const location = await getBrowserLocation();
      const result = action.kind === "clockOut"
        ? await clockOutOfShift(currentUser, shift, location)
        : await clockInToShift(currentUser, shift, location);
      showNotice(result.message);
      const loaded = await loadTeacherShifts(currentUser.uid);
      setShifts(loaded);
      setSelectedShift((current) => current ? loaded.find((nextShift) => nextShift.id === current.id) ?? current : current);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not update this shift.");
    } finally {
      setClockBusyShiftId(null);
    }
  };

  const handleWithdrawPause = async (request: PauseRequest) => {
    if (!currentUser || pauseBusy) return;
    setPauseBusy(true);
    try {
      await reviewPauseRequest({ requestId: request.id, decision: "withdraw" });
      showNotice(tr("Pause request withdrawn. The class stays on your schedule."));
      await refreshPauseRequests(currentUser.uid);
    } catch (error) {
      showNotice(error instanceof Error && error.message ? tr(error.message) : tr("Could not withdraw this request. Try again."));
    } finally {
      setPauseBusy(false);
    }
  };

  const handleWithdrawOffer = async (shift: TeacherShift) => {
    if (!currentUser || offerBusyShiftId) return;
    setOfferBusyShiftId(shift.id);
    try {
      const outcome = await setShiftOffers([shift.id], false);
      showNotice(outcome.failures.length ? tr(outcome.failures[0].text) : tr("Offer taken back. The class stays yours."));
      const loaded = await loadTeacherShifts(currentUser.uid);
      setShifts(loaded);
      setSelectedShift((current) => current ? loaded.find((nextShift) => nextShift.id === current.id) ?? current : current);
    } catch {
      showNotice(tr("Could not take this offer back. Try again."));
    } finally {
      setOfferBusyShiftId(null);
    }
  };

  useEffect(() => {
    let mounted = true;
    return onAuthStateChanged(auth, async (nextUser) => {
      if (!mounted) return;
      if (!nextUser) {
        setCurrentUser(null);
        setAccess("signedOut");
        setLoading(false);
        return;
      }

      setCurrentUser(nextUser);
      setAccess("checking");
      setLoading(true);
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
        const loaded = await loadTeacherShifts(nextUser.uid);
        if (mounted) setShifts(loaded);
        if (mounted) void refreshMakeupRequests(nextUser.uid);
        if (mounted) void refreshPauseRequests(nextUser.uid);
      } catch {
        if (mounted) setAccess("denied");
      } finally {
        if (mounted) setLoading(false);
      }
    });
  }, []);

  useEffect(() => {
    if (!shifts.length || typeof window === "undefined") return;
    const requestedId = new URLSearchParams(window.location.search).get("shift")?.trim() ?? "";
    if (!requestedId) return;
    const requested = shifts.find((shift) => shift.id === requestedId);
    if (!requested) return;
    setSelectedShift((current) => current?.id === requestedId ? current : requested);
    if (requested.start) setAnchorDate(requested.start);
  }, [shifts]);

  const weekStart = useMemo(() => startOfWeekSunday(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const weekEnd = useMemo(() => addDays(weekStart, 7), [weekStart]);
  const weekShifts = useMemo(
    () => shifts.filter((shift) => shift.start && shift.start >= weekStart && shift.start < weekEnd),
    [shifts, weekEnd, weekStart],
  );
  const dayShifts = useMemo(
    () => shifts.filter((shift) => isSameDay(shift.start, anchorDate)),
    [anchorDate, shifts],
  );
  const monthDays = useMemo(() => buildMonthDays(anchorDate), [anchorDate]);
  // Re-read as the time passes, so a clock-in opens on the page when it opens
  // for real and the buttons on each class follow.
  const now = useNow();
  const activeSessionShift = useMemo(() => findActiveSessionShift(shifts, now), [shifts, now]);

  if (access !== "allowed") return <TeacherAccessPrompt access={access} />;

  return (
    <TeacherShell activeLabel="My Shifts" breadcrumb="Work / My Shifts" summary={summary}>
      <main className="min-h-[calc(100vh-56px)] overflow-y-auto bg-[#F1F5F9] text-[#111827]">
        <MobileTeacherTopBar summary={summary} />
        <ScheduleToolbar
          rangeMode={rangeMode}
          onRangeModeChange={setRangeMode}
          summary={summary}
          onSettings={() => setSettingsOpen(true)}
        />

        <section className="px-3 pb-20 pt-0 lg:px-3 lg:pb-8">
          {activeSessionShift ? (
            <ActiveSessionCard
              shift={activeSessionShift}
              busy={clockBusyShiftId === activeSessionShift.id}
              onView={setSelectedShift}
              onClockAction={handleClockAction}
            />
          ) : null}
          <div className="py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
              <h1 className="text-[22px] font-black leading-tight text-[#111827] lg:text-[22px]">{tr("Weekly Calendar")}</h1>
              <p className="mt-1 text-[13px] font-medium leading-5 text-[#64748B] lg:text-[13px]">
                {tr("Grid shows three days at a time; list shows your agenda.")}
              </p>
              </div>
              <ViewModeToggle value={viewMode} onChange={setViewMode} />
            </div>
          </div>

          {rangeMode === "day" ? (
            <DaySchedule anchorDate={anchorDate} shifts={dayShifts} loading={loading} onSelectDate={setAnchorDate} onSelectShift={setSelectedShift} onClockAction={handleClockAction} clockBusyShiftId={clockBusyShiftId} onWithdrawOffer={handleWithdrawOffer} offerBusyShiftId={offerBusyShiftId} />
          ) : rangeMode === "month" ? (
            <MonthSchedule days={monthDays} anchorDate={anchorDate} shifts={shifts} loading={loading} onSelectDate={(date) => { setAnchorDate(date); setRangeMode("day"); }} onSelectShift={setSelectedShift} />
          ) : (
            <>
              <WeekNavigator
                weekStart={weekStart}
                onPrevious={() => setAnchorDate(addDays(anchorDate, -7))}
                onToday={() => setAnchorDate(new Date())}
                onNext={() => setAnchorDate(addDays(anchorDate, 7))}
              />

              {viewMode === "list" ? (
                <WeeklyList days={weekDays} shifts={weekShifts} loading={loading} onSelectShift={setSelectedShift} />
              ) : (
                <WeeklyGrid days={weekDays.slice(0, 3)} shifts={weekShifts} loading={loading} onSelectShift={setSelectedShift} />
              )}
            </>
          )}
        </section>
        {notice ? <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-[#111827] px-4 py-3 text-sm font-semibold text-white shadow-lg">{notice}</div> : null}
        {selectedShift ? (
          <ShiftDetailsDialog
            shift={selectedShift}
            busy={clockBusyShiftId === selectedShift.id}
            onClockAction={handleClockAction}
            onClose={() => setSelectedShift(null)}
            onReportIssue={() => {
              setIssueStart(null);
              setIssueShift(selectedShift);
              setSelectedShift(null);
            }}
            pauseRequest={pauseByShift.get(selectedShift.id)}
            pauseBusy={pauseBusy}
            onRequestPause={() => {
              setIssueStart("pause");
              setIssueShift(selectedShift);
              setSelectedShift(null);
            }}
            onWithdrawPause={handleWithdrawPause}
            makeupRequest={makeupRequests.get(selectedShift.id)}
            onRequestMakeup={() => setMakeupShift(selectedShift)}
            offerBusy={offerBusyShiftId === selectedShift.id}
            onWithdrawOffer={handleWithdrawOffer}
          />
        ) : null}
        {makeupShift && currentUser ? (
          <TeacherMakeupRequestDialog
            shift={makeupSourceFor(makeupShift, currentUser.uid)}
            teacherShifts={shifts}
            onClose={() => setMakeupShift(null)}
            onSubmitted={(message) => {
              showNotice(message);
              void refreshMakeupRequests(currentUser.uid);
            }}
          />
        ) : null}
        {settingsOpen ? (
          <ScheduleSettingsDialog
            shifts={dayShifts}
            onClose={() => setSettingsOpen(false)}
            onReportShift={(shift) => {
              setSettingsOpen(false);
              setIssueStart(null);
              setIssueShift(shift);
            }}
            onTimezoneOnly={() => {
              setSettingsOpen(false);
              setTimezoneOpen(true);
            }}
          />
        ) : null}
        {issueShift && currentUser ? (
          <ReportScheduleIssueDialog
            shift={issueShift}
            user={currentUser}
            startOn={issueStart}
            pausePendingIds={pausePendingIds}
            onClose={() => setIssueShift(null)}
            onSubmitted={(message) => {
              showNotice(message);
              void loadTeacherShifts(currentUser.uid).then(setShifts).catch(() => undefined);
              void refreshPauseRequests(currentUser.uid);
            }}
          />
        ) : null}
        {timezoneOpen && currentUser ? (
          <TimezoneDialog
            user={currentUser}
            onClose={() => setTimezoneOpen(false)}
            onSaved={(message) => {
              showNotice(message);
            }}
          />
        ) : null}
      </main>
    </TeacherShell>
  );
}

function MobileTeacherTopBar({ summary }: { summary: TeacherSummary }) {
  return (
    <header className="grid min-h-[68px] grid-cols-[56px_1fr_96px] items-center bg-white px-4 lg:hidden">
      <button type="button" aria-label={tr("Open teacher menu")} onClick={openTeacherMobileMenu} className="grid h-11 w-11 place-items-center rounded-xl text-[#111827]">
        <Menu size={28} />
      </button>
      <div className="min-w-0 text-center text-[20px] font-black text-[#111827]">{tr("Alluwal Education Hub")}</div>
      <div className="flex items-center justify-end gap-3">
        <button type="button" aria-label={tr("Open teacher account options")} onClick={openTeacherMobileMenu} className="grid h-11 w-11 place-items-center rounded-xl text-[#111827]"><Shuffle size={24} /></button>
        <span className="grid h-11 w-11 place-items-center rounded-full bg-[#009688] text-base font-black text-white">{summary.initials}</span>
      </div>
    </header>
  );
}

function ScheduleToolbar({
  rangeMode,
  onRangeModeChange,
  onSettings,
}: {
  rangeMode: "day" | "week" | "month";
  onRangeModeChange: (mode: "day" | "week" | "month") => void;
  summary: TeacherSummary;
  onSettings: () => void;
}) {
  return (
    <div className="flex min-h-[88px] items-center gap-2 bg-white px-3 lg:min-h-14 lg:border-b lg:border-black/5">
      <Link href="/teacher/" aria-label={tr("Back to teacher dashboard")} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-[#475569] hover:bg-[#F8FAFC]">
        <ArrowLeft size={24} />
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-[21px] font-black text-[#111827] lg:text-[22px]">{tr("Schedule")}</h1>
      <div className="flex shrink-0 items-center gap-1 lg:gap-2">
        <RangeButton icon={PanelTop} label="Day" active={rangeMode === "day"} onClick={() => onRangeModeChange("day")} />
        <RangeButton icon={List} label="Week" active={rangeMode === "week"} onClick={() => onRangeModeChange("week")} />
        <RangeButton icon={CalendarDays} label="Month" active={rangeMode === "month"} onClick={() => onRangeModeChange("month")} />
        <button type="button" aria-label={tr("Schedule settings")} onClick={onSettings} className="grid h-11 w-11 place-items-center rounded-xl text-[#64748B] hover:bg-[#F8FAFC]">
          <Settings size={22} />
        </button>
      </div>
    </div>
  );
}

function RangeButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof PanelTop;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-black lg:px-3 ${
        active ? "bg-[#0D8BFF] text-white shadow-sm" : "text-[#64748B] hover:bg-[#F1F5F9]"
      }`}
    >
      <Icon size={18} />
      <span>{tr(label)}</span>
    </button>
  );
}

function ActiveSessionCard({
  shift,
  busy,
  onView,
  onClockAction,
}: {
  shift: TeacherShift;
  busy: boolean;
  onView: (shift: TeacherShift) => void;
  onClockAction: (shift: TeacherShift) => void;
}) {
  const action = clockAction(shift);
  const isActive = action.kind === "clockOut";
  return (
    <article
      className={`mt-3 rounded-[20px] p-5 text-white shadow-[0_8px_15px_rgba(14,114,237,0.3)] ${
        isActive ? "bg-gradient-to-br from-[#10B981] to-[#059669]" : "bg-gradient-to-br from-[#0E72ED] to-[#0386FF]"
      }`}
    >
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/20">
          {isActive ? <Clock size={20} /> : <Timer size={20} />}
        </span>
        <p className="min-w-0 flex-1 text-sm font-semibold text-white/90">{isActive ? tr("Active Session") : tr("Upcoming Session")}</p>
        <span className="rounded-full bg-white/20 px-3 py-1 text-[10px] font-black uppercase">{isActive ? tr("In Progress") : tr("Ready")}</span>
      </div>
      <h2 className="mt-4 line-clamp-2 text-lg font-bold">{shift.studentNames.join(", ") || shift.title}</h2>
      <p className="mt-2 text-sm text-white/80">{formatTimeRange(shift.start, shift.end)}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onView(shift)}
          className="min-h-11 rounded-xl border border-white bg-transparent text-sm font-semibold text-white hover:bg-white/10"
        >
          {tr("View Session")}
        </button>
        <button
          type="button"
          disabled={busy || action.kind === "disabled"}
          onClick={() => onClockAction(shift)}
          className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold ${
            isActive ? "text-[#EF4444]" : "text-[#0E72ED]"
          } disabled:opacity-70`}
        >
          <Clock size={18} />
          {busy ? tr("Updating...") : action.kind === "clockOut" ? tr("Clock Out") : tr("Clock In")}
        </button>
      </div>
    </article>
  );
}

function ViewModeToggle({ value, onChange }: { value: "grid" | "list"; onChange: (value: "grid" | "list") => void }) {
  return (
    <div className="inline-grid w-fit grid-cols-2 rounded-2xl border border-[#E2E8F0] bg-white p-1 shadow-sm">
      <button
        type="button"
        onClick={() => onChange("grid")}
        className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-xl px-3 text-sm font-black ${
          value === "grid" ? "bg-[#E6F3FF] text-[#0386FF]" : "text-[#94A3B8]"
        }`}
      >
        <Grid2X2 size={18} />
        {tr("Grid")}
      </button>
      <button
        type="button"
        onClick={() => onChange("list")}
        className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-xl px-3 text-sm font-black ${
          value === "list" ? "bg-[#DDEEFF] text-[#0386FF]" : "text-[#94A3B8]"
        }`}
      >
        <List size={18} />
        {tr("List")}
      </button>
    </div>
  );
}

function WeekNavigator({
  weekStart,
  onPrevious,
  onToday,
  onNext,
}: {
  weekStart: Date;
  onPrevious: () => void;
  onToday: () => void;
  onNext: () => void;
}) {
  return (
    <div className="mb-3 grid min-h-10 grid-cols-[1fr_80px_1fr] items-center rounded-xl border border-[#DDE6F0] bg-white shadow-sm">
      <button type="button" aria-label={tr("Previous week")} onClick={onPrevious} className="grid h-10 place-items-center rounded-l-xl text-[#475569] hover:bg-[#F8FAFC]">
        <ChevronLeft size={24} />
      </button>
      <button type="button" aria-label={tr("Current week {range}", { range: formatWeekRange(weekStart) })} onClick={onToday} className="mx-auto grid h-10 w-12 place-items-center rounded-full bg-[#DFF0FF] text-[#0386FF]">
        <CalendarCheck size={24} />
      </button>
      <button type="button" aria-label={tr("Next week")} onClick={onNext} className="grid h-10 place-items-center rounded-r-xl text-[#475569] hover:bg-[#F8FAFC]">
        <ChevronRight size={24} />
      </button>
    </div>
  );
}

function WeeklyList({ days, shifts, loading, onSelectShift }: { days: Date[]; shifts: TeacherShift[]; loading: boolean; onSelectShift: (shift: TeacherShift) => void }) {
  const hasShifts = shifts.length > 0;
  const firstDay = days[0];
  return (
    <section className="min-h-[590px] rounded-2xl bg-white shadow-sm lg:min-h-[828px]">
      <div className="border-b border-[#EEF2F7] px-6 py-7 text-center lg:hidden">
        <h2 className="text-[22px] font-medium text-[#9CA3AF]">{formatWeekRange(firstDay)}</h2>
      </div>
      {loading ? (
        <div className="grid min-h-[360px] place-items-center text-sm font-bold text-[#64748B]">{tr("Loading schedule...")}</div>
      ) : hasShifts ? (
        <div className="divide-y divide-[#EEF2F7]">
          {days.map((day) => (
            <DayAgenda key={day.toISOString()} day={day} shifts={shifts.filter((shift) => isSameDay(shift.start, day))} onSelectShift={onSelectShift} />
          ))}
        </div>
      ) : (
        <NoEventsDay day={firstDay} />
      )}
    </section>
  );
}

function WeeklyGrid({ days, shifts, loading, onSelectShift }: { days: Date[]; shifts: TeacherShift[]; loading: boolean; onSelectShift: (shift: TeacherShift) => void }) {
  return (
    <section className="grid min-h-[590px] grid-cols-1 overflow-hidden rounded-2xl bg-white shadow-sm lg:min-h-[828px] lg:grid-cols-3">
      {loading ? (
        <div className="col-span-full grid min-h-[360px] place-items-center text-sm font-bold text-[#64748B]">{tr("Loading schedule...")}</div>
      ) : (
        days.map((day) => (
          <div key={day.toISOString()} className="border-b border-[#EEF2F7] p-5 lg:border-b-0 lg:border-r lg:last:border-r-0">
            <p className="text-xs font-black uppercase text-[#D8F0FF]">{weekdayLabel(day)}</p>
            <div className="mt-2 flex items-center gap-4">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-[#E1F2FF] text-xl font-black text-[#0386FF]">{day.getDate()}</span>
              <div className="min-w-0 flex-1">
                {shifts.filter((shift) => isSameDay(shift.start, day)).length ? (
                  shifts.filter((shift) => isSameDay(shift.start, day)).map((shift) => <ShiftPill key={shift.id} shift={shift} onSelect={onSelectShift} />)
                ) : (
                  <p className="text-base font-medium text-[#9CA3AF]">{tr("No events")}</p>
                )}
              </div>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

function DayAgenda({ day, shifts, onSelectShift }: { day: Date; shifts: TeacherShift[]; onSelectShift: (shift: TeacherShift) => void }) {
  return (
    <div className="grid min-h-[88px] grid-cols-[96px_1fr] items-start gap-5 px-6 py-5">
      <DayBadge day={day} />
      <div className="pt-4">
        {shifts.length ? shifts.map((shift) => <ShiftPill key={shift.id} shift={shift} onSelect={onSelectShift} />) : <p className="text-base font-medium text-[#9CA3AF]">{tr("No events")}</p>}
      </div>
    </div>
  );
}

function NoEventsDay({ day }: { day: Date }) {
  return (
    <div className="grid min-h-[88px] grid-cols-[96px_1fr] items-start gap-5 border-b border-[#EEF2F7] px-6 py-5 lg:grid-cols-[128px_1fr]">
      <DayBadge day={day} />
      <p className="pt-4 text-base font-medium text-[#9CA3AF]">{tr("No events")}</p>
    </div>
  );
}

function DayBadge({ day }: { day: Date }) {
  return (
    <div className="flex items-center gap-3 lg:justify-center">
      <span className="grid h-11 w-11 place-items-center rounded-full bg-[#E1F2FF] text-xl font-black text-[#0386FF]">{day.getDate()}</span>
      <span className="hidden text-[10px] font-black uppercase text-[#D8F0FF] lg:inline">{monthDayTiny(day)}</span>
      <span className="text-xs font-black uppercase text-[#D8F0FF] lg:hidden">{weekdayLabel(day)}</span>
    </div>
  );
}

function ShiftPill({ shift, onSelect }: { shift: TeacherShift; onSelect: (shift: TeacherShift) => void }) {
  return (
    <button type="button" onClick={() => onSelect(shift)} className="mb-2 block w-full rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-left text-sm text-[#1E3A8A] hover:border-[#60A5FA]">
      <p className="flex items-center gap-2 font-black">
        <span className="min-w-0 truncate">{shift.title}</span>
        {canWithdrawOffer(shift) ? <span className="shrink-0 rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-700">{tr("Offered")}</span> : null}
        {shift.pauseWaiting ? <span className="shrink-0 rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase text-amber-700">{tr("Pause requested")}</span> : null}
      </p>
      <p className="mt-1 text-xs font-semibold text-[#2563EB]">{formatTimeRange(shift.start, shift.end)}</p>
      {shift.studentNames.length ? <p className="mt-1 truncate text-xs font-medium text-[#64748B]">{shift.studentNames.join(", ")}</p> : null}
    </button>
  );
}

function DaySchedule({
  anchorDate,
  shifts,
  loading,
  onSelectDate,
  onSelectShift,
  onClockAction,
  clockBusyShiftId,
  onWithdrawOffer,
  offerBusyShiftId,
}: {
  anchorDate: Date;
  shifts: TeacherShift[];
  loading: boolean;
  onSelectDate: (date: Date) => void;
  onSelectShift: (shift: TeacherShift) => void;
  onClockAction: (shift: TeacherShift) => void;
  clockBusyShiftId: string | null;
  onWithdrawOffer: (shift: TeacherShift) => void;
  offerBusyShiftId: string | null;
}) {
  const stripStart = addDays(anchorDate, -2);
  const stripDays = Array.from({ length: 15 }, (_, index) => addDays(stripStart, index));
  return (
    <section>
      <div className="mb-3 rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-black text-[#1E293B]">{anchorDate.toLocaleDateString(dateLocale(), { month: "long", year: "numeric" })}</h2>
          <Calendar size={22} className="text-[#64748B]" />
        </div>
        <div className="flex gap-3 overflow-x-auto pb-1">
          {stripDays.map((day) => {
            const active = isSameDay(day, anchorDate);
            return (
              <button key={day.toISOString()} type="button" onClick={() => onSelectDate(day)} className={`grid min-h-[58px] min-w-[58px] place-items-center rounded-2xl border px-3 ${active ? "border-[#0386FF] bg-[#0386FF] text-white" : "border-[#E5E7EB] bg-white text-[#1E293B]"}`}>
                <span className={`text-[10px] font-black uppercase ${active ? "text-white/80" : "text-[#94A3B8]"}`}>{weekdayLabel(day)}</span>
                <span className="text-lg font-black">{day.getDate()}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="mb-0 flex items-center gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3">
        <Calendar size={18} className="text-[#64748B]" />
        <h2 className="text-sm font-bold text-[#334155]">{anchorDate.toLocaleDateString(dateLocale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</h2>
        {shifts.length ? <span className="ml-auto rounded-full bg-[#DFF0FF] px-3 py-1 text-xs font-bold text-[#0386FF]">{shifts.length} shift{shifts.length === 1 ? "" : "s"}</span> : null}
      </div>
      <div className="min-h-[540px] rounded-b-2xl bg-white p-5 shadow-sm">
        {loading ? (
          <div className="grid min-h-[260px] place-items-center text-sm font-bold text-[#64748B]">{tr("Loading schedule...")}</div>
        ) : shifts.length === 0 ? (
          <div className="grid min-h-[360px] place-items-center text-center">
            <div>
              <CalendarCheck size={60} className="mx-auto text-[#CBD5E1]" />
              <h3 className="mt-4 text-lg font-bold text-[#9CA3AF]">{tr("No Shifts Today")}</h3>
              <p className="mt-2 text-sm text-[#9CA3AF]">{tr("Enjoy your free time!")}</p>
            </div>
          </div>
        ) : (
          shifts.map((shift, index) => <TimelineShiftCard key={shift.id} shift={shift} isLast={index === shifts.length - 1} onSelect={onSelectShift} onClockAction={onClockAction} busy={clockBusyShiftId === shift.id} onWithdrawOffer={onWithdrawOffer} offerBusy={offerBusyShiftId === shift.id} />)
        )}
      </div>
    </section>
  );
}

function TimelineShiftCard({
  shift,
  isLast,
  onSelect,
  onClockAction,
  busy,
  onWithdrawOffer,
  offerBusy,
}: {
  shift: TeacherShift;
  isLast: boolean;
  onSelect: (shift: TeacherShift) => void;
  onClockAction: (shift: TeacherShift) => void;
  busy: boolean;
  onWithdrawOffer: (shift: TeacherShift) => void;
  offerBusy: boolean;
}) {
  const config = shiftVisualConfig(shift);
  const action = clockAction(shift);
  const isDisabled = action.kind === "disabled" || busy;
  return (
    <div className="grid grid-cols-[72px_28px_1fr] items-stretch gap-2">
      <div className="pt-1 text-right">
        <p className="text-sm font-semibold text-[#1E293B]">{shift.start ? formatTime24(shift.start) : "--:--"}</p>
        <p className="text-xs text-[#94A3B8]">{shift.end ? formatTime24(shift.end) : "--:--"}</p>
      </div>
      <div className="flex flex-col items-center">
        <span className="mt-1 h-3 w-3 rounded-full border-[3px] border-[#0386FF] bg-white" />
        {!isLast ? <span className="mt-1 h-8 w-0.5 bg-[#E5E7EB]" /> : null}
      </div>
      <article className="mb-6 rounded-2xl border-l-4 bg-white p-4 shadow-[0_4px_12px_rgba(100,116,139,0.08)]" style={{ borderLeftColor: config.color }}>
        <button type="button" onClick={() => onSelect(shift)} className="block w-full text-left">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-[#1E293B]">{shift.studentNames.join(", ") || shift.title}</h3>
              <p className="mt-1 text-sm font-medium text-[#64748B]">{shift.subject || shift.title}</p>
            </div>
            <span className="flex flex-col items-end gap-1">
              <span className={`rounded-md px-2 py-1 text-[10px] font-black uppercase ${config.badge}`}>{config.label}</span>
              {shift.isPublished ? <span className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-black uppercase text-emerald-700">{tr("Offered")}</span> : null}
              {shift.pauseWaiting ? <span className="rounded-md bg-amber-50 px-2 py-1 text-[10px] font-black uppercase text-amber-700">{tr("Pause requested")}</span> : null}
            </span>
          </div>
          <p className="mt-3 inline-flex items-center gap-1 text-sm text-[#64748B]">
            <Timer size={16} />
            {shiftDuration(shift)}
          </p>
        </button>
        <button
          type="button"
          disabled={isDisabled}
          onClick={() => onClockAction(shift)}
          className={`mt-4 inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-lg text-sm font-bold ${
            isDisabled
              ? "bg-[#E2E8F0] text-[#94A3B8]"
              : action.kind === "clockOut"
                ? "bg-[#EF4444] text-white hover:bg-[#DC2626]"
                : "bg-[#10B981] text-white hover:bg-[#059669]"
          }`}
        >
          <Clock size={16} />
          {busy ? tr("Updating...") : tr(action.label)}
        </button>
        {canWithdrawOffer(shift) ? (
          <button
            type="button"
            disabled={offerBusy}
            onClick={() => onWithdrawOffer(shift)}
            className="mt-2 inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-emerald-200 text-sm font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-70"
          >
            {offerBusy ? tr("Updating...") : tr("Take offer back")}
          </button>
        ) : null}
      </article>
    </div>
  );
}

function MonthSchedule({ days, anchorDate, shifts, loading, onSelectDate, onSelectShift }: { days: Date[]; anchorDate: Date; shifts: TeacherShift[]; loading: boolean; onSelectDate: (date: Date) => void; onSelectShift: (shift: TeacherShift) => void }) {
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="mb-4 text-lg font-black text-[#1E293B]">{anchorDate.toLocaleDateString(dateLocale(), { month: "long", year: "numeric" })}</h2>
      {loading ? <div className="grid min-h-[320px] place-items-center text-sm font-bold text-[#64748B]">{tr("Loading schedule...")}</div> : null}
      <div className="grid grid-cols-7 gap-2">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => <p key={label} className="py-2 text-center text-xs font-black uppercase text-[#94A3B8]">{label}</p>)}
        {days.map((day) => {
          const dayShifts = shifts.filter((shift) => isSameDay(shift.start, day));
          const inMonth = day.getMonth() === anchorDate.getMonth();
          return (
            <button key={day.toISOString()} type="button" onClick={() => dayShifts[0] ? onSelectShift(dayShifts[0]) : onSelectDate(day)} className={`min-h-[94px] rounded-xl border p-2 text-left ${inMonth ? "border-[#E5E7EB] bg-white" : "border-[#F1F5F9] bg-[#F8FAFC] text-[#CBD5E1]"}`}>
              <span className="text-sm font-black">{day.getDate()}</span>
              {dayShifts.slice(0, 2).map((shift) => <span key={shift.id} className="mt-1 block truncate rounded-md bg-[#EFF6FF] px-2 py-1 text-[11px] font-bold text-[#2563EB]">{shift.studentNames[0] || shift.title}</span>)}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ShiftDetailsDialog({
  shift,
  busy,
  onClockAction,
  onClose,
  onReportIssue,
  pauseRequest,
  pauseBusy,
  onRequestPause,
  onWithdrawPause,
  makeupRequest,
  onRequestMakeup,
  offerBusy,
  onWithdrawOffer,
}: {
  shift: TeacherShift;
  busy: boolean;
  onClockAction: (shift: TeacherShift) => void;
  onClose: () => void;
  onReportIssue: () => void;
  pauseRequest: PauseRequest | undefined;
  pauseBusy: boolean;
  onRequestPause: () => void;
  onWithdrawPause: (request: PauseRequest) => void;
  makeupRequest: MakeupRequest | undefined;
  onRequestMakeup: () => void;
  offerBusy: boolean;
  onWithdrawOffer: (shift: TeacherShift) => void;
}) {
  const action = clockAction(shift);
  const canAct = action.kind !== "disabled";
  const now = new Date();
  const joinable = shift.category.toLowerCase() === "teaching" && Boolean(shift.start && shift.end && now >= new Date(shift.start.getTime() - 10 * 60_000) && now <= new Date(shift.end.getTime() + 10 * 60_000));
  const reportStatus = shift.status.toLowerCase().replace(/[_\s-]+/g, "");
  // From the cutoff a missed class is made up through a request, not a report.
  const makeupFlow = reportStatus === "missed" && isShiftAfterStrictPolicy(shift.start);
  const reportRequired = !makeupFlow && (["completed", "fullycompleted", "partiallycompleted", "missed"].includes(reportStatus) || Boolean(shift.end && shift.end < now));
  const offered = canWithdrawOffer(shift, now);
  const upcoming = shift.status === "scheduled" && Boolean(shift.start && shift.start > now);
  const answer = pauseStateFor(pauseRequest, shift.id, shift.status);
  // A declined request is worth showing only while the class is still ahead.
  const pauseState = answer === "declined" && !upcoming ? null : answer;
  const canAskPause = canRequestPause(shift, now, pauseState === "waiting");
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 px-4">
      <section className="w-full max-w-[560px] rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-black text-[#111827]">{shift.studentNames.join(", ") || shift.title}</h2>
            <p className="mt-1 text-sm font-semibold text-[#64748B]">{shift.subject || shift.title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Close shift details")} className="grid h-9 w-9 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]">
            <X size={18} />
          </button>
        </div>
        <div className="mt-5 grid gap-3 text-sm">
          <InfoRow label="Date" value={shift.start ? shift.start.toLocaleDateString(dateLocale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "Date TBD"} />
          <InfoRow label="Time" value={formatTimeRange(shift.start, shift.end)} />
          <InfoRow label="Teacher" value={shift.teacherName || "Teacher"} />
          <InfoRow label="Students" value={shift.studentNames.join(", ") || "No students listed"} />
          <InfoRow label="Status" value={shiftVisualConfig(shift).label} />
        </div>
        {makeupFlow ? (
          <MakeupStatusPanel
            request={makeupRequest}
            canRequest={canRequestMakeup(shift.status, shift.start, makeupRequest)}
            onRequest={onRequestMakeup}
          />
        ) : null}
        {offered ? (
          <p className="mt-4 rounded-xl bg-[#F0FDF4] px-3 py-2 text-xs font-medium text-[#166534]">{tr("Other teachers can claim this class. It stays yours until someone does.")}</p>
        ) : null}
        {pauseState && pauseRequest ? <PauseStatusPanel state={pauseState} request={pauseRequest} busy={pauseBusy} onWithdraw={() => onWithdrawPause(pauseRequest)} /> : null}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          {canAskPause ? (
            <button id="ask-to-pause" type="button" onClick={onRequestPause} className="inline-flex items-center gap-2 rounded-xl border border-amber-200 px-4 py-2 text-sm font-bold text-amber-700 hover:bg-amber-50">
              {tr("Ask to pause")}
            </button>
          ) : null}
          {offered ? (
            <button type="button" disabled={offerBusy} onClick={() => onWithdrawOffer(shift)} className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 px-4 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-70">
              {offerBusy ? tr("Updating...") : tr("Take offer back")}
            </button>
          ) : null}
          {joinable ? <Link href={`/teacher/classroom/?shiftId=${encodeURIComponent(shift.id)}`} className="inline-flex items-center gap-2 rounded-xl bg-[#0E72ED] px-4 py-2 text-sm font-bold text-white"><Video size={16} />{tr("Join Class")}</Link> : null}
          {reportRequired ? shift.formResponseId ? <Link href="/teacher/form-submissions/" className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 px-4 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50"><FileCheck2 size={16} />{tr("View Class Report")}</Link> : <Link href={`/teacher/submit-form/?shift=${encodeURIComponent(shift.id)}`} className="inline-flex items-center gap-2 rounded-xl border border-[#BFDBFE] px-4 py-2 text-sm font-bold text-[#0369F6] hover:bg-[#EFF6FF]"><FileCheck2 size={16} />{tr("Fill Class Report")}</Link> : null}
          <button type="button" onClick={onReportIssue} className="inline-flex items-center gap-2 rounded-xl border border-orange-200 px-4 py-2 text-sm font-bold text-orange-700 hover:bg-orange-50">
            <Info size={16} />
            {tr("Report Issue")}
          </button>
          {canAct ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onClockAction(shift)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-70 ${
                action.kind === "clockOut" ? "bg-[#EF4444] hover:bg-[#DC2626]" : "bg-[#10B981] hover:bg-[#059669]"
              }`}
            >
              <Clock size={16} />
              {busy ? tr("Updating...") : action.kind === "clockOut" ? tr("Clock Out") : tr("Clock In")}
            </button>
          ) : null}
          <button type="button" onClick={onClose} className="rounded-xl bg-[#0386FF] px-5 py-2 text-sm font-bold text-white">{tr("Done")}</button>
        </div>
      </section>
    </div>
  );
}

/** What the teacher's pause request did to this class. */
function PauseStatusPanel({ state, request, busy, onWithdraw }: { state: PauseState; request: PauseRequest; busy: boolean; onWithdraw: () => void }) {
  if (state === "waiting") {
    return (
      <div id="pause-request-status" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3">
        <p className="text-sm font-semibold text-[#92400E]">{tr("Pause request waiting for an admin")}</p>
        <button type="button" disabled={busy} onClick={onWithdraw} className="rounded-lg border border-[#FCD34D] px-3 py-1.5 text-xs font-bold text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-70">
          {busy ? tr("Updating...") : tr("Withdraw request")}
        </button>
      </div>
    );
  }
  if (state === "paused") {
    return (
      <div id="pause-request-status" className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3">
        <p className="text-sm font-semibold text-[#15803D]">{tr("This class is paused. An admin approved your request.")}</p>
      </div>
    );
  }
  if (state === "declined") {
    return (
      <div id="pause-request-status" className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3">
        <p className="text-[13px] font-semibold text-[#991B1B]">{tr("Your pause request was declined.")}</p>
        {request.declineReason ? <p className="mt-1 text-[13px] text-[#B91C1C]">{request.declineReason}</p> : null}
      </div>
    );
  }
  return null;
}

function formatMakeupTime(date: Date) {
  return date.toLocaleString(dateLocale(), { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The makeup state the Flutter shift details shows for a missed class. */
function MakeupStatusPanel({ request, canRequest, onRequest }: { request: MakeupRequest | undefined; canRequest: boolean; onRequest: () => void }) {
  if (request?.status === "pending") {
    return (
      <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] p-4">
        <Timer className="mt-0.5 shrink-0 text-[#D97706]" size={20} />
        <div>
          <p className="text-sm font-semibold text-[#92400E]">{tr("Makeup request pending admin review")}</p>
          {request.proposedStart ? <p className="mt-1 text-[13px] text-[#B45309]">{formatMakeupTime(request.proposedStart)}</p> : null}
        </div>
      </div>
    );
  }
  if (request?.status === "approved") {
    return (
      <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#BBF7D0] bg-[#DCFCE7] p-4">
        <CalendarCheck className="mt-0.5 shrink-0 text-[#15803D]" size={20} />
        <div>
          <p className="text-sm font-semibold text-[#15803D]">{tr("Makeup class approved and scheduled")}</p>
          {request.approvedStart ? <p className="mt-1 text-[13px] text-[#166534]">{tr("Makeup class: {date}", { date: formatMakeupTime(request.approvedStart) })}</p> : null}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4">
      {request?.status === "declined" ? (
        <div className="mb-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5">
          <p className="text-[13px] font-semibold text-[#991B1B]">{tr("Your makeup request was declined.")}</p>
          {request.declineReason ? <p className="mt-0.5 text-xs text-[#B91C1C]">{tr("Reason: {reason}", { reason: request.declineReason })}</p> : null}
        </div>
      ) : null}
      <div className="flex items-start gap-3">
        <Info className="mt-0.5 shrink-0 text-[#1D4ED8]" size={20} />
        <div>
          <p className="text-sm font-semibold text-[#1D4ED8]">{tr("Request Makeup Class")}</p>
          <p className="mt-1 text-[13px] text-[#1E40AF]">{tr("This class was missed. To teach and be paid for this session, request a makeup class.")}</p>
        </div>
      </div>
      {canRequest ? (
        <button type="button" onClick={onRequest} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0386FF] py-2.5 text-sm font-bold text-white hover:bg-[#0271d6]">
          <RefreshCw size={16} />
          {tr("Request Makeup Class")}
        </button>
      ) : null}
    </div>
  );
}

function makeupSourceFor(shift: TeacherShift, uid: string): MakeupSourceShift {
  return {
    id: shift.id,
    teacherId: uid,
    teacherName: shift.teacherName,
    subject: shift.subjectName,
    subjectId: shift.subjectId,
    subjectDisplayName: shift.subjectDisplayName,
    studentIds: shift.studentIds,
    studentNames: shift.studentNames,
    teacherTimezone: shift.teacherTimezone,
    start: shift.start,
    end: shift.end,
  };
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 rounded-xl bg-[#F8FAFC] px-4 py-3">
      <span className="font-semibold text-[#64748B]">{label}</span>
      <span className="text-right font-bold text-[#111827]">{value}</span>
    </div>
  );
}

function ScheduleSettingsDialog({ shifts, onClose, onReportShift, onTimezoneOnly }: { shifts: TeacherShift[]; onClose: () => void; onReportShift: (shift: TeacherShift) => void; onTimezoneOnly: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 px-4">
      <section className="w-full max-w-[380px] rounded-3xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <h2 className="text-2xl font-black text-[#111827]">{tr("Report Schedule Issue")}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close settings")} className="grid h-8 w-8 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]"><X size={17} /></button>
        </div>
        <p className="mt-4 text-center text-sm text-[#334155]">{tr("Select a shift to report an issue")}</p>
        <div className="mt-5 grid gap-2">
          {shifts.map((shift) => (
            <button key={shift.id} type="button" onClick={() => onReportShift(shift)} className="flex items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#F8FAFC]">
              <Calendar className="text-[#0386FF]" size={22} />
              <span>
                <span className="block text-sm font-semibold text-[#1E293B]">{shift.title}</span>
                <span className="block text-xs text-[#64748B]">{formatTimeRange(shift.start, shift.end)}</span>
              </span>
            </button>
          ))}
          <button type="button" onClick={onTimezoneOnly} className="flex items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#F8FAFC]">
            <Clock className="text-[#F59E0B]" size={22} />
            <span>
              <span className="block text-sm font-bold text-[#1E293B]">{tr("Fix My Timezone Only")}</span>
              <span className="block text-xs text-[#64748B]">{tr("Update timezone without reporting a shift")}</span>
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}

function seriesShiftOf(shift: TeacherShift): SeriesShift {
  return { id: shift.id, seriesId: shift.templateId, isPublished: shift.isPublished, status: shift.status, start: shift.start, end: shift.end, teacherId: shift.teacherId };
}

function formatOfferDay(date: Date) {
  return date.toLocaleDateString(dateLocale(), { weekday: "short", month: "short", day: "numeric" });
}

function ReportScheduleIssueDialog({ shift, user, startOn, pausePendingIds, onClose, onSubmitted }: { shift: TeacherShift; user: User; startOn: "pause" | null; pausePendingIds: ReadonlySet<string>; onClose: () => void; onSubmitted: (message: string) => void }) {
  const offerable = canOfferShift(shift);
  const pausable = canRequestPause(shift, new Date(), pausePendingIds.has(shift.id));
  const issueOptions = [
    ["timezone", "My timezone is wrong"],
    ["incorrect_time", "Shift time is incorrect"],
    ...(offerable ? [["publish", "Offer shift to other teachers"]] : []),
    ...(pausable ? [["pause", "Ask to pause this class"]] : []),
    ["other", "Other issue"],
  ];
  const [issueType, setIssueType] = useState(startOn === "pause" && pausable ? "pause" : "timezone");
  const [pauseTicked, setPauseTicked] = useState<string[]>([shift.id]);
  const [pauseReason, setPauseReason] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The other days of the same recurring class, so several can be given away at once.
  const [seriesShifts, setSeriesShifts] = useState<TeacherShift[]>([]);
  const [ticked, setTicked] = useState<string[]>([shift.id]);
  const [justOffered, setJustOffered] = useState<string[]>([]);
  const [failures, setFailures] = useState<OfferFailure[]>([]);

  useEffect(() => {
    if (!(offerable || pausable) || !shift.templateId) return;
    let live = true;
    void fetchTeacherShiftDocs(user.uid, { daysBack: 0, daysForward: OFFER_WINDOW_DAYS }).then((docs) => {
      if (live) setSeriesShifts(docs.map((entry) => normalizeShift(entry.id, entry.data() as Record<string, unknown>)));
    }).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [offerable, pausable, shift.templateId, user.uid]);

  const days = useMemo(() => {
    const offeredHere = (entry: TeacherShift) => (justOffered.includes(entry.id) ? { ...entry, isPublished: true } : entry);
    return seriesOfferDays(seriesShiftOf(offeredHere(shift)), seriesShifts.map((entry) => seriesShiftOf(offeredHere(entry))));
  }, [justOffered, seriesShifts, shift]);
  const quickPicks = useMemo(() => offerQuickPicks(days, shift.id), [days, shift.id]);
  const selection = offerSelection(days, ticked);
  const pauseDayList = useMemo(() => pauseDays(seriesShiftOf(shift), seriesShifts.map(seriesShiftOf), pausePendingIds), [pausePendingIds, seriesShifts, shift]);
  const pausePicks = useMemo(() => pauseQuickPicks(pauseDayList, shift.id), [pauseDayList, shift.id]);
  const pauseIds = pauseSelection(pauseDayList, pauseTicked);
  const pauseReady = pauseIds.length > 0 && Boolean(pauseReason) && (pauseReason !== "other" || Boolean(notes.trim()));
  const dayLabel = (shiftId: string) => {
    const day = days.find((entry) => entry.id === shiftId);
    return day ? `${formatOfferDay(day.start)}, ${formatTime(day.start)}` : tr("Class");
  };

  const fileReport = (offeredCount: number) =>
    addDoc(collection(db, "schedule_issue_reports"), {
      shift_id: shift.id,
      shiftId: shift.id,
      teacher_id: user.uid,
      teacherId: user.uid,
      reportedBy: user.uid,
      teacher_name: shift.teacherName,
      teacherName: shift.teacherName,
      issue_type: issueType,
      issueType,
      notes: issueType === "publish" ? offerReportNotes(notes, offeredCount) : notes.trim(),
      reported_at: serverTimestamp(),
      reportedAt: serverTimestamp(),
    });

  const submitOffer = async () => {
    let outcome: Awaited<ReturnType<typeof setShiftOffers>>;
    try {
      outcome = await setShiftOffers(selection, true);
    } catch {
      setError(tr("Could not offer this class. Try again."));
      return;
    }
    if (selection.length === 1 && outcome.failures.length) {
      setError(tr(outcome.failures[0].text));
      return;
    }
    setFailures(outcome.failures);
    if (!outcome.okIds.length) return;
    // The classes are offered whether or not the note to the admins goes through.
    await fileReport(outcome.okIds.length).catch(() => undefined);
    const message = outcome.okIds.length === 1 ? tr("Shift offered to other teachers!") : tr("{count} classes offered to other teachers!", { count: outcome.okIds.length });
    onSubmitted(message);
    if (!outcome.failures.length) {
      onClose();
      return;
    }
    // Some days were refused: stay open to show which, with the rest marked as offered.
    setJustOffered((current) => [...current, ...outcome.okIds]);
    setTicked((current) => current.filter((id) => !outcome.okIds.includes(id)));
  };

  const submit = async () => {
    setSaving(true);
    setError("");
    setFailures([]);
    try {
      if (issueType === "publish") {
        await submitOffer();
        return;
      }
      if (issueType === "pause") {
        await requestClassPause({ shiftIds: pauseIds, reasonCategory: pauseReason, notes: notes.trim() });
        onSubmitted(tr("Pause request sent. An admin will review it."));
        onClose();
        return;
      }
      await fileReport(0);
      onSubmitted(tr("Issue reported! Admin will review and fix it."));
      onClose();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Could not submit this report.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 px-4">
      <section className="max-h-[calc(100vh-32px)] w-full max-w-[420px] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-black text-[#1E293B]">{tr("Report Schedule Issue")}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close report issue")} className="grid h-8 w-8 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]"><X size={17} /></button>
        </div>
        <p className="mt-4 text-sm font-bold text-[#374151]">{tr("What’s the issue?")}</p>
        <div className="mt-2 grid gap-2">
          {issueOptions.map(([value, label]) => (
            <button key={value} type="button" onClick={() => setIssueType(value)} className={`rounded-xl border px-3 py-3 text-left text-sm font-semibold ${issueType === value ? "border-[#0386FF] bg-[#EFF6FF] text-[#1D4ED8]" : "border-[#E5E7EB] text-[#334155]"}`}>{tr(label)}</button>
          ))}
        </div>
        {issueType === "publish" ? (
          <p className="mt-3 rounded-xl bg-[#F0FDF4] px-3 py-2 text-xs font-medium text-[#166534]">{tr("Other teachers can claim this class. It stays yours until someone does.")}</p>
        ) : null}
        {issueType === "publish" && days.length > 1 ? (
          <div className="mt-4">
            <p className="text-sm font-bold text-[#374151]">{tr("Days to give away")}</p>
            {quickPicks.length > 1 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {quickPicks.map((pick) => (
                  <button
                    key={pick.kind}
                    type="button"
                    onClick={() => setTicked(pick.ids)}
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${sameSelection(selection, pick.ids) ? "border-[#0386FF] bg-[#EFF6FF] text-[#1D4ED8]" : "border-[#E5E7EB] text-[#334155]"}`}
                  >
                    {tr(pick.label, pick.vars)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="mt-2 grid max-h-[216px] gap-1 overflow-y-auto">
              {days.map((day) => {
                const alreadyOffered = day.state === "offered";
                return (
                  <label key={day.id} className={`flex items-center gap-3 rounded-xl border border-[#E5E7EB] px-3 py-2 text-sm ${alreadyOffered ? "text-[#94A3B8]" : "cursor-pointer text-[#334155]"}`}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#0386FF]"
                      checked={alreadyOffered || ticked.includes(day.id)}
                      disabled={alreadyOffered}
                      onChange={(event) => setTicked((current) => (event.target.checked ? [...current, day.id] : current.filter((id) => id !== day.id)))}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{formatOfferDay(day.start)}</span>
                      <span className="text-[#64748B]"> · {formatTimeRange(day.start, day.end ?? day.start)}</span>
                    </span>
                    {alreadyOffered ? <span className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-black uppercase text-emerald-700">{tr("Offered")}</span> : null}
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
        {issueType === "pause" ? (
          <p id="pause-request-note" className="mt-3 rounded-xl bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E]">{tr("An admin reviews your request. The class stays on your schedule until it is approved.")}</p>
        ) : null}
        {issueType === "pause" && pauseDayList.length > 1 ? (
          <div className="mt-4">
            <p className="text-sm font-bold text-[#374151]">{tr("Days to pause")}</p>
            {pausePicks.length > 1 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {pausePicks.map((pick) => (
                  <button
                    key={pick.kind}
                    type="button"
                    onClick={() => setPauseTicked(pick.ids)}
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${sameSelection(pauseIds, pick.ids) ? "border-[#0386FF] bg-[#EFF6FF] text-[#1D4ED8]" : "border-[#E5E7EB] text-[#334155]"}`}
                  >
                    {tr(pick.label, pick.vars)}
                  </button>
                ))}
              </div>
            ) : null}
            <div id="pause-days" className="mt-2 grid max-h-[216px] gap-1 overflow-y-auto">
              {pauseDayList.map((day) => {
                const waiting = day.state === "requested";
                return (
                  <label key={day.id} className={`flex items-center gap-3 rounded-xl border border-[#E5E7EB] px-3 py-2 text-sm ${waiting ? "text-[#94A3B8]" : "cursor-pointer text-[#334155]"}`}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#0386FF]"
                      checked={waiting || pauseTicked.includes(day.id)}
                      disabled={waiting}
                      onChange={(event) => setPauseTicked((current) => (event.target.checked ? [...current, day.id] : current.filter((id) => id !== day.id)))}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{formatOfferDay(day.start)}</span>
                      <span className="text-[#64748B]"> · {formatTimeRange(day.start, day.end ?? day.start)}</span>
                    </span>
                    {waiting ? <span className="rounded-md bg-amber-50 px-2 py-1 text-[10px] font-black uppercase text-amber-700">{tr("Requested")}</span> : null}
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
        {issueType === "pause" ? (
          <>
            <label htmlFor="pause-reason" className="mt-4 block text-sm font-bold text-[#374151]">{tr("Reason")}</label>
            <select id="pause-reason" value={pauseReason} onChange={(event) => setPauseReason(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm outline-none focus:border-[#0386FF]">
              <option value="">{tr("Choose a reason")}</option>
              {PAUSE_REASONS.map((reason) => <option key={reason.value} value={reason.value}>{tr(reason.label)}</option>)}
            </select>
          </>
        ) : null}
        <label className="mt-4 block text-sm font-bold text-[#374151]">{issueType === "pause" && pauseReason === "other" ? tr("Notes") : tr("Additional Notes (Optional)")}</label>
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder={tr("Explain the issue")} className="mt-2 w-full rounded-xl border border-[#E5E7EB] p-3 text-sm outline-none focus:border-[#0386FF]" />
        {error ? <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p> : null}
        {failures.length ? (
          <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            <p className="font-semibold">{tr("Some days could not be offered:")}</p>
            <ul className="mt-1 grid gap-0.5">
              {failures.map((failure) => <li key={failure.shiftId}>{dayLabel(failure.shiftId)}: {tr(failure.text)}</li>)}
            </ul>
          </div>
        ) : null}
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-bold text-[#64748B]">{tr("Cancel")}</button>
          <button type="button" onClick={submit} disabled={saving || (issueType === "publish" && !selection.length) || (issueType === "pause" && !pauseReady)} className="rounded-xl bg-[#0386FF] px-5 py-2 text-sm font-bold text-white disabled:bg-[#93C5FD]">{saving ? tr("Submitting...") : tr("Submit")}</button>
        </div>
      </section>
    </div>
  );
}

function TimezoneDialog({ user, onClose, onSaved }: { user: User; onClose: () => void; onSaved: (message: string) => void }) {
  const [timezone, setTimezone] = useState("America/New_York");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await updateDoc(doc(db, "users", user.uid), {
        timezone,
        timezone_updated_at: serverTimestamp(),
      });
      onSaved(tr("Timezone updated to {zone}", { zone: timezone }));
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 px-4">
      <section className="w-full max-w-[400px] rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-black text-[#1E293B]">{tr("Fix Timezone")}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close timezone")} className="grid h-8 w-8 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]"><X size={17} /></button>
        </div>
        <label className="mt-4 block text-sm font-bold text-[#374151]">{tr("Select your correct timezone")}</label>
        <select value={timezone} onChange={(event) => setTimezone(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm outline-none focus:border-[#0386FF]">
          {["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "UTC", "Africa/Conakry"].map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-bold text-[#64748B]">{tr("Cancel")}</button>
          <button type="button" onClick={save} disabled={saving} className="rounded-xl bg-[#0386FF] px-5 py-2 text-sm font-bold text-white disabled:bg-[#93C5FD]">{saving ? tr("Updating...") : tr("Update")}</button>
        </div>
      </section>
    </div>
  );
}

async function loadTeacherShifts(uid: string) {
  const docs = await fetchTeacherShiftDocs(uid, { daysBack: 120, daysForward: 180, cap: 800 });
  const byId = new Map<string, TeacherShift>();
  docs.forEach((entry) => byId.set(entry.id, normalizeShift(entry.id, entry.data() as Record<string, unknown>)));
  return Array.from(byId.values()).sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}

function normalizeShift(id: string, data: Record<string, unknown>): TeacherShift {
  const studentNames = arrayOfStrings(data.student_names ?? data.studentNames);
  const subject = stringValue(data.subject_display_name ?? data.subjectDisplayName ?? data.subject);
  const title =
    stringValue(data.custom_name ?? data.customName) ||
    stringValue(data.auto_generated_name ?? data.autoGeneratedName) ||
    subject ||
    "Teaching Shift";
  return {
    id,
    title,
    studentNames,
    studentIds: arrayOfStrings(data.student_ids ?? data.studentIds),
    start: dateValue(data.shift_start ?? data.shiftStart ?? data.start_time ?? data.startTime),
    end: dateValue(data.shift_end ?? data.shiftEnd ?? data.end_time ?? data.endTime),
    status: stringValue(data.status) || "scheduled",
    subject,
    subjectName: stringValue(data.subject),
    subjectId: stringValue(data.subject_id ?? data.subjectId),
    subjectDisplayName: stringValue(data.subject_display_name ?? data.subjectDisplayName),
    teacherTimezone: stringValue(data.teacher_timezone ?? data.teacherTimezone),
    category: stringValue(data.shift_category ?? data.shiftCategory) || "teaching",
    leaderRole: stringValue(data.leader_role ?? data.leaderRole),
    teacherName: stringValue(data.teacher_name ?? data.teacherName),
    teacherId: stringValue(data.teacher_id ?? data.teacherId),
    hourlyRate: numberValue(data.hourly_rate ?? data.hourlyRate),
    clockInTime: dateValue(data.clock_in_time ?? data.clockInTime),
    clockOutTime: dateValue(data.clock_out_time ?? data.clockOutTime),
    formResponseId: stringValue(data.form_response_id ?? data.formResponseId),
    isPublished: data.is_published === true,
    templateId: seriesIdOf(data),
    paused: stringValue(data.status) === "cancelled" && Boolean(stringValue(data.pre_pause_status) || stringValue(data.pause_request_id)),
    pauseWaiting: false,
  };
}

type BrowserLocation = {
  latitude: number;
  longitude: number;
  address: string;
  neighborhood: string;
};

async function clockInToShift(user: User, shift: TeacherShift, location: BrowserLocation) {
  if (!canClockInNow(shift)) {
    throw new Error(tr("Shift not found or not valid for clock-in right now"));
  }
  const openEntry = await findOpenTimesheetEntry(user.uid, shift.id);
  if (openEntry) {
    throw new Error(tr("You are already clocked in to this shift"));
  }
  // The real time, not the computer's.
  const now = trueNow();
  const payRateSource = shift.hourlyRate > 0 ? "teaching_shift_rate" : "timesheet_fallback_rate";
  const timesheetRef = doc(collection(db, "timesheet_entries"));
  const shiftRef = doc(db, "teaching_shifts", shift.id);
  const timesheetData = {
    teacher_id: user.uid,
    teacher_email: user.email,
    teacher_name: shift.teacherName,
    shift_id: shift.id,
    shift_category: shift.category,
    leader_role: shift.leaderRole || null,
    date: formatTimesheetDate(now),
    student_name: shift.category === "teaching" && shift.studentNames.length ? shift.studentNames.join(", ") : shift.title,
    start_time: formatClockTime(now),
    end_time: "",
    total_hours: "00:00",
    hourly_rate: shift.hourlyRate,
    pay_rate_source: payRateSource,
    is_subject_billable: shift.category === "teaching",
    description: `Teaching session: ${shift.subject || shift.title} - ${shift.title}`,
    status: "pending",
    source: "shift_clock_in",
    completion_method: "pending",
    clock_in_timestamp: Timestamp.fromDate(now),
    clock_in_status: clockDeviationStatus(now, shift.start),
    clock_in_deviation_minutes: clockDeviationMinutes(now, shift.start),
    clock_in_platform: "web",
    clock_in_latitude: location.latitude,
    clock_in_longitude: location.longitude,
    clock_in_address: location.address,
    clock_in_neighborhood: location.neighborhood,
    clock_out_latitude: null,
    clock_out_longitude: null,
    clock_out_address: null,
    clock_out_neighborhood: null,
    shift_title: shift.title,
    shift_type: buildShiftTypeString(shift),
    scheduled_start: shift.start ? Timestamp.fromDate(shift.start) : null,
    scheduled_end: shift.end ? Timestamp.fromDate(shift.end) : null,
    scheduled_duration_minutes: scheduledDurationMinutes(shift),
    employee_notes: "",
    manager_notes: "",
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  };
  await runTransaction(db, async (transaction) => {
    const shiftSnap = await transaction.get(shiftRef);
    if (!shiftSnap.exists()) throw new Error(tr("This shift is no longer available."));
    const current = shiftSnap.data() as Record<string, unknown>;
    const currentClockIn = dateValue(current.clock_in_time ?? current.clockInTime);
    const currentClockOut = dateValue(current.clock_out_time ?? current.clockOutTime);
    if (currentClockIn && !currentClockOut) throw new Error(tr("You are already clocked in to this shift"));
    transaction.set(timesheetRef, timesheetData);
    transaction.update(shiftRef, {
      last_modified: Timestamp.fromDate(now),
      status: "active",
      clock_out_time: null,
      clock_in_time: Timestamp.fromDate(now),
      last_clock_in_platform: "web",
    });
  });
  return { message: tr("Successfully clocked in to {name}", { name: shift.title }) };
}

async function clockOutOfShift(user: User, shift: TeacherShift, location: BrowserLocation) {
  const openEntry = await findOpenTimesheetEntry(user.uid, shift.id);
  if (!openEntry) {
    throw new Error(tr("No active clock-in found for this shift."));
  }
  const now = trueNow();
  const clockIn = dateValue(openEntry.data.clock_in_timestamp) ?? shift.clockInTime ?? shift.start ?? now;
  const effectiveStart = shift.start && clockIn < shift.start ? shift.start : clockIn;
  const effectiveEnd = shift.end && now > shift.end ? shift.end : now;
  const rawDurationMs = effectiveEnd.getTime() - effectiveStart.getTime();
  const scheduledMs = shift.start && shift.end ? shift.end.getTime() - shift.start.getTime() : rawDurationMs;
  const validMs = Math.max(0, Math.min(rawDurationMs, Math.max(0, scheduledMs)));
  const hoursWorked = validMs / 36e5;
  const calculatedPay = hoursWorked * shift.hourlyRate;
  const clockOutStatus = clockDeviationStatus(now, shift.end);
  const clockOutDeviation = clockDeviationMinutes(now, shift.end);
  const shiftRef = doc(db, "teaching_shifts", shift.id);
  const entryUpdate = {
    end_time: formatClockTime(effectiveEnd),
    total_hours: formatDurationHms(validMs),
    clock_out_timestamp: Timestamp.fromDate(now),
    effective_end_timestamp: Timestamp.fromDate(effectiveEnd),
    total_pay: calculatedPay,
    payment_amount: calculatedPay,
    hourly_rate: shift.hourlyRate,
    pay_rate_source: shift.hourlyRate > 0 ? "teaching_shift_rate" : "timesheet_fallback_rate",
    is_subject_billable: shift.category === "teaching",
    status: "pending",
    completion_method: "manual",
    clock_out_status: clockOutStatus,
    clock_out_deviation_minutes: clockOutDeviation,
    requires_clock_out_note: isLeadershipShift(shift) && clockOutStatus !== "on_time",
    clock_out_latitude: location.latitude,
    clock_out_longitude: location.longitude,
    clock_out_address: location.address,
    clock_out_neighborhood: location.neighborhood,
    clock_out_platform: "web",
    updated_at: serverTimestamp(),
  };
  await runTransaction(db, async (transaction) => {
    const entrySnap = await transaction.get(openEntry.ref);
    if (!entrySnap.exists()) throw new Error(tr("No active clock-in found for this shift."));
    const entry = entrySnap.data() as Record<string, unknown>;
    if (dateValue(entry.clock_out_timestamp) || stringValue(entry.end_time)) {
      throw new Error(tr("This shift has already been clocked out."));
    }
    const shiftSnap = await transaction.get(shiftRef);
    if (!shiftSnap.exists()) throw new Error(tr("This shift is no longer available."));
    transaction.update(openEntry.ref, entryUpdate);
    transaction.update(shiftRef, {
      last_modified: Timestamp.fromDate(now),
      clock_out_time: Timestamp.fromDate(now),
    });
  });
  return { message: tr("Successfully clocked out from {name}", { name: shift.title }) };
}

async function findOpenTimesheetEntry(teacherId: string, shiftId: string) {
  const base = [where("teacher_id", "==", teacherId), where("shift_id", "==", shiftId), limit(1)] as const;
  const empty = await getDocs(query(collection(db, "timesheet_entries"), where("end_time", "==", ""), ...base));
  const docSnap = empty.docs[0];
  if (docSnap) return { ref: docSnap.ref, data: docSnap.data() as Record<string, unknown> };
  const nullResult = await getDocs(query(collection(db, "timesheet_entries"), where("end_time", "==", null), ...base));
  const nullDoc = nullResult.docs[0];
  return nullDoc ? { ref: nullDoc.ref, data: nullDoc.data() as Record<string, unknown> } : null;
}

async function getBrowserLocation(): Promise<BrowserLocation> {
  if (!("geolocation" in navigator)) {
    throw new Error(tr("Location access is required to clock in or out. Enable location services and try again."));
  }
  try {
    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });
    const { latitude, longitude } = position.coords;
    return {
      latitude,
      longitude,
      address: `Location: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
      neighborhood: "GPS coordinates",
    };
  } catch {
    throw new Error(tr("Location access is required to clock in or out. Allow location access and try again."));
  }
}

function isLeadershipShift(shift: TeacherShift) {
  return ["leadership", "meeting", "training"].includes(shift.category.toLowerCase());
}

function clockDeviationMinutes(actual: Date, scheduled: Date | null) {
  return scheduled ? Math.trunc((actual.getTime() - scheduled.getTime()) / 60000) : 0;
}

function clockDeviationStatus(actual: Date, scheduled: Date | null) {
  const minutes = clockDeviationMinutes(actual, scheduled);
  if (minutes < -5) return "early";
  if (minutes > 5) return "late";
  return "on_time";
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

function startOfWeekSunday(date: Date) {
  const normalized = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  normalized.setDate(normalized.getDate() - normalized.getDay());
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

function arrayOfStrings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => stringValue(item)).filter(Boolean);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function buildMonthDays(anchor: Date) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeekSunday(first);
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

function shiftDuration(shift: TeacherShift) {
  if (!shift.start || !shift.end) return "Duration TBD";
  const hours = shift.end.getTime() - shift.start.getTime();
  return `${Math.max(0, hours / 36e5).toFixed(1)} hrs`;
}

function formatTime24(date: Date) {
  return date.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit", hour12: false });
}

type ClockAction =
  | { kind: "clockIn"; label: string }
  | { kind: "clockOut"; label: string }
  | { kind: "disabled"; label: string; disabledMessage: string };

function clockAction(shift: TeacherShift): ClockAction {
  const now = trueNow();
  if (isClockedIn(shift)) return { kind: "clockOut", label: "Clock Out" };
  if (canClockInNow(shift)) return { kind: "clockIn", label: "Clock In Now" };
  if (shift.start && shift.start > now) return { kind: "disabled", label: "Clock In (Not Yet)", disabledMessage: "Too early to clock in. Please wait until the shift starts." };
  return { kind: "disabled", label: "View Details", disabledMessage: "This shift is not available for clock-in." };
}

function canClockInNow(shift: TeacherShift) {
  if (!shift.start || !shift.end || isClockedIn(shift)) return false;
  // A cancelled class is not taught, so it is never clocked into.
  if (shift.status.trim().toLowerCase() === "cancelled") return false;
  const now = trueNow();
  const clockInWindowStart = new Date(shift.start.getTime() - 60_000);
  return now >= clockInWindowStart && now <= shift.end;
}

function isClockedIn(shift: TeacherShift) {
  return Boolean(shift.clockInTime && !shift.clockOutTime && shift.status === "active");
}

function findActiveSessionShift(shifts: TeacherShift[], now: Date) {
  // A session on a class that is over has been closed for the teacher; a page
  // that still shows it open must not hide the class that is starting.
  const clockedIn = shifts.find((shift) => isClockedIn(shift) && (!shift.end || now <= shift.end));
  return clockedIn ?? openClockIn(shifts, now);
}

function shiftVisualConfig(shift: TeacherShift) {
  const now = new Date();
  if (isClockedIn(shift)) return { label: "In Progress", color: "#10B981", badge: "bg-green-100 text-green-700" };
  if (["completed", "fullyCompleted"].includes(shift.status)) return { label: "Completed", color: "#8B5CF6", badge: "bg-purple-100 text-purple-700" };
  if (shift.status === "partiallyCompleted") return { label: "Partial", color: "#F59E0B", badge: "bg-orange-100 text-orange-700" };
  if (shift.clockInTime && shift.clockOutTime) return { label: "Completed", color: "#8B5CF6", badge: "bg-purple-100 text-purple-700" };
  if (shift.status === "missed" || (shift.end && shift.end < now && shift.status === "scheduled")) return { label: "Missed", color: "#EF4444", badge: "bg-red-100 text-red-700" };
  if (shift.status === "cancelled" && shift.paused) return { label: "Paused", color: "#D97706", badge: "bg-amber-100 text-amber-700" };
  if (shift.status === "cancelled") return { label: "Cancelled", color: "#9CA3AF", badge: "bg-gray-100 text-gray-700" };
  if (shift.start && shift.start <= now && shift.end && shift.end > now) return { label: "Ready", color: "#10B981", badge: "bg-green-100 text-green-700" };
  return { label: "Upcoming", color: "#0386FF", badge: "bg-blue-100 text-blue-700" };
}

function scheduledDurationMinutes(shift: TeacherShift) {
  if (!shift.start || !shift.end) return 0;
  return Math.max(0, Math.round((shift.end.getTime() - shift.start.getTime()) / 60000));
}

function buildShiftTypeString(shift: TeacherShift) {
  const subject = shift.subject || shift.title || "Teaching Shift";
  const duration = scheduledDurationMinutes(shift);
  return duration ? `${subject} (${duration} min)` : subject;
}

function formatTimesheetDate(date: Date) {
  return date.toLocaleDateString(dateLocale(), { month: "short", day: "2-digit", year: "numeric" });
}

function formatClockTime(date: Date) {
  return date.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit", hour12: true });
}

function formatDurationHms(durationMs: number) {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function initialsFromName(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] ?? "T").concat(parts[1]?.[0] ?? parts[0]?.[1] ?? "E").toUpperCase();
}

function formatWeekRange(start: Date) {
  const end = addDays(start, 6);
  return `${shortMonth(start)} ${start.getDate()} - ${end.getDate()}`;
}

function weekdayLabel(date: Date) {
  return date.toLocaleDateString(dateLocale(), { weekday: "short" });
}

function monthDayTiny(date: Date) {
  return date.toLocaleDateString(dateLocale(), { month: "short", weekday: "short" }).replace(",", "");
}

function shortMonth(date: Date) {
  return date.toLocaleDateString(dateLocale(), { month: "short" });
}

function formatTimeRange(start: Date | null, end: Date | null) {
  if (!start || !end) return "Time TBD";
  return `${formatTime(start)} - ${formatTime(end)}`;
}

function formatTime(date: Date) {
  return date.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" });
}
