"use client";

import type { User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, BookOpen, CalendarDays, Clapperboard, GraduationCap, Loader2, RefreshCw, Search, SearchX, UserRound, VideoOff, X } from "lucide-react";
import { functions } from "@/lib/firebase";
import { useLocale } from "@/lib/i18n";
import { activeRoleOf } from "@/lib/roles";
import { storedActiveRole } from "@/lib/parentCutover";
import { getCurrentUserRecord } from "@/lib/userRoles";
import { useNow } from "@/components/ParentUi";
import { EmptyState, Fragments, LevelCard, List, resolvePeople } from "@/components/ParentRecordingsPage";
import { parentLearningText } from "@/lib/parentLearning";
import {
  callableErrorText,
  dateBuckets,
  dateTime,
  longDate,
  readListAnswer,
  readPlaybackAnswer,
  recordingCountText,
  recordingsForDate,
  recordingsForStudent,
  shiftBuckets,
  shiftSubtitle,
  shortDate,
  studentBuckets,
  type ParentRecording,
  type People,
} from "@/lib/parentRecordings";
import {
  adminActiveRole,
  adminHeaderSubtitle,
  adminHeaderTitle,
  adminLevelOf,
  adminSearchHint,
  backOneLevel,
  canGoBack,
  isAdminRole,
  recordingsForTeacher,
  teacherBuckets,
  teacherSubtitle,
  type Selection,
} from "@/lib/adminRecordings";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; recordings: ParentRecording[]; people: People; role: string | null };

const NONE: Selection = { teacherKey: null, studentId: null, dateKey: null, shiftKey: null };

/**
 * Class Recordings (ClassRecordingsScreen, dashboard case 26) for admins
 * inside the Flutter dashboard: Teachers → Students → Dates → Shifts →
 * Fragments. The list comes only from `listClassRecordings` and each link
 * only from `getClassRecordingPlaybackUrl`, asked with the admin's active
 * role, exactly as Flutter asks.
 */
export function ClassRecordingsAdmin() {
  const { access, user } = useEmbeddedAdmin("classRecordings");
  if (access !== "allowed" || !user) return <AccessPrompt access={access === "allowed" ? "checking" : access} screenTitle="Recordings" />;
  return <ClassRecordingsPage user={user} />;
}

function ClassRecordingsPage({ user }: { user: User }) {
  const words = parentLearningText(useLocale() === "fr");
  const now = useNow(60_000);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [search, setSearch] = useState("");
  const [sel, setSel] = useState<Selection>(NONE);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [snack, setSnack] = useState<string | null>(null);
  const run = useRef(0);
  const role = useRef<string | null>(null);

  /** The active role Flutter would send (asked once per page). */
  const activeRole = useCallback(async () => {
    if (role.current) return role.current;
    const record = await getCurrentUserRecord(user).catch(() => null);
    role.current = adminActiveRole(record ? activeRoleOf(record, storedActiveRole()) : null);
    return role.current;
  }, [user]);

  // Load (or reload) everything and go back to the first level.
  const reload = useCallback(async () => {
    const mine = ++run.current;
    setLoad({ state: "loading" });
    let outcome: ReturnType<typeof readListAnswer>;
    try {
      const result = await httpsCallable(functions, "listClassRecordings")({ limit: 200, activeRole: await activeRole() });
      outcome = readListAnswer(result.data);
    } catch (error) {
      outcome = { ok: false, error: callableErrorText(error, "list") };
    }
    if (mine !== run.current) return;
    if (!outcome.ok) {
      setLoad({ state: "error", message: outcome.error });
      return;
    }
    const people = await resolvePeople(outcome.recordings);
    if (mine !== run.current) return;
    setLoad({ state: "ready", recordings: outcome.recordings, people, role: outcome.role });
    setSel(NONE);
    setSearch("");
    setExpandedId(null);
    setLoadingId(null);
    setUrls({});
  }, [activeRole]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!snack) return;
    const timer = window.setTimeout(() => setSnack(null), 4000);
    return () => window.clearTimeout(timer);
  }, [snack]);

  const recordings = load.state === "ready" ? load.recordings : [];
  const people = load.state === "ready" ? load.people : {};
  const showTeachers = load.state === "ready" && isAdminRole(load.role);
  const level = adminLevelOf(sel, showTeachers);
  const teachers = useMemo(() => teacherBuckets(recordings, people, level === "teachers" ? search : ""), [recordings, people, level, search]);
  const forTeacher = useMemo(() => recordingsForTeacher(recordings, sel.teacherKey, showTeachers), [recordings, sel.teacherKey, showTeachers]);
  const students = useMemo(() => studentBuckets(forTeacher, people, level === "students" ? search : ""), [forTeacher, people, level, search]);
  const forStudent = useMemo(() => recordingsForStudent(forTeacher, sel.studentId), [forTeacher, sel.studentId]);
  const dates = useMemo(() => dateBuckets(forStudent, level === "dates" ? search : ""), [forStudent, level, search]);
  const forDate = useMemo(() => recordingsForDate(forStudent, sel.dateKey), [forStudent, sel.dateKey]);
  const shifts = useMemo(() => shiftBuckets(forDate, people, level === "shifts" ? search : ""), [forDate, people, level, search]);
  const selectedShift = sel.shiftKey ? shifts.find((s) => s.key === sel.shiftKey) ?? null : null;

  const back = () => {
    if (sel.shiftKey !== null) setExpandedId(null);
    setSel(backOneLevel(sel));
    setSearch("");
  };

  const pick = (next: Partial<Selection>) => {
    setSel((current) => ({ ...current, ...next }));
    setSearch("");
  };

  // Fetch the link once, then open it in the card.
  const togglePlayer = async (recording: ParentRecording) => {
    if (expandedId === recording.recordingId) {
      setExpandedId(null);
      return;
    }
    if (urls[recording.recordingId]) {
      setExpandedId(recording.recordingId);
      return;
    }
    setLoadingId(recording.recordingId);
    let outcome: ReturnType<typeof readPlaybackAnswer>;
    if (!recording.recordingId.trim()) outcome = { ok: false, error: "Invalid recording ID" };
    else {
      try {
        const result = await httpsCallable(functions, "getClassRecordingPlaybackUrl")({ recordingId: recording.recordingId.trim(), activeRole: await activeRole() });
        outcome = readPlaybackAnswer(result.data);
      } catch (error) {
        outcome = { ok: false, error: callableErrorText(error, "playback") };
      }
    }
    setLoadingId(null);
    if (!outcome.ok) {
      setSnack(outcome.error || "Unable to load recording");
      return;
    }
    const url = outcome.url;
    setUrls((current) => ({ ...current, [recording.recordingId]: url }));
    setExpandedId(recording.recordingId);
  };

  if (load.state === "loading") {
    return (
      <div className="grid min-h-screen place-items-center bg-[#F8FAFC]" role="status" aria-label="Loading recordings">
        <Loader2 size={36} className="animate-spin text-[#0E72ED]" />
      </div>
    );
  }

  if (load.state === "error") {
    return (
      <div className="grid min-h-screen place-items-center bg-[#F8FAFC] p-6">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-[0_4px_10px_rgba(0,0,0,0.04)]" role="alert">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#EF4444]/10 text-[#EF4444]">
            <AlertCircle size={28} />
          </span>
          <p className="mt-4 text-[15px] font-semibold text-[#374151]">{load.message}</p>
          <button type="button" onClick={() => void reload()} className="mt-4 inline-flex items-center gap-2 rounded-[10px] bg-[#0E72ED] px-6 py-3 text-sm text-white hover:bg-[#0C63CF]">
            <RefreshCw size={18} />
            {words.tryAgain}
          </button>
        </div>
      </div>
    );
  }

  const title = adminHeaderTitle(level, selectedShift);
  const subtitle = adminHeaderSubtitle(level, { teachers: teachers.length, students: students.length, dates: dates.length, shifts: shifts.length }, selectedShift);
  const showSearch = recordings.length > 0 && level !== "fragments";

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="flex items-center bg-white px-2 pb-2.5 pt-1.5">
        {canGoBack(sel, showTeachers) ? (
          <button type="button" onClick={back} aria-label="Back" className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-[#1E293B] hover:bg-black/5">
            <ArrowLeft size={24} />
          </button>
        ) : (
          <span className="w-12 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold text-[#0F172A]">{title}</h1>
          {subtitle ? <p className="text-xs text-[#64748B]">{subtitle}</p> : null}
        </div>
        <button type="button" onClick={() => void reload()} aria-label="Refresh" className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-[#64748B] hover:bg-black/5">
          <RefreshCw size={22} />
        </button>
      </header>

      {showSearch ? (
        <div className="px-4 pb-2 pt-2.5">
          <label className="relative block">
            <Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={adminSearchHint(level)}
              aria-label={adminSearchHint(level)}
              className="h-12 w-full rounded-xl border border-[#E2E8F0] bg-white pl-11 pr-3.5 text-sm outline-none placeholder:text-[#94A3B8] focus:border-[1.5px] focus:border-[#0E72ED]"
            />
          </label>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col">
        {recordings.length === 0 ? (
          <EmptyState icon={Clapperboard} title="No recordings yet" subtitle="Class recordings will appear here after sessions are recorded." />
        ) : level === "fragments" ? (
          selectedShift ? (
            <Fragments shift={selectedShift} now={now} expandedId={expandedId} loadingId={loadingId} urls={urls} onToggle={(r) => void togglePlayer(r)} onClose={() => setExpandedId(null)} />
          ) : (
            <EmptyState icon={VideoOff} title="Shift not found" subtitle="Refresh and try again." />
          )
        ) : level === "shifts" ? (
          shifts.length === 0 ? (
            <EmptyState icon={SearchX} title="No shifts found" subtitle="Try a different search term." />
          ) : (
            <List>
              {shifts.map((shift) => (
                <LevelCard key={shift.key} title={shift.shiftName} subtitle={shiftSubtitle(shift)} tertiary={shift.date ? dateTime(shift.date) : null} icon={BookOpen} color="#7C3AED" onClick={() => pick({ shiftKey: shift.key })} />
              ))}
            </List>
          )
        ) : level === "dates" ? (
          dates.length === 0 ? (
            <EmptyState icon={SearchX} title="No recording dates found" subtitle="Try a different search term." />
          ) : (
            <List>
              {dates.map((bucket) => (
                <LevelCard
                  key={bucket.key}
                  title={bucket.date ? longDate(bucket.date) : "Unknown date"}
                  subtitle={recordingCountText(bucket.recordings.length)}
                  icon={CalendarDays}
                  color="#0E7490"
                  onClick={() => pick({ dateKey: bucket.key, shiftKey: null })}
                />
              ))}
            </List>
          )
        ) : level === "teachers" ? (
          teachers.length === 0 ? (
            <EmptyState icon={SearchX} title="No teachers found" subtitle="Try a different search term." />
          ) : (
            <List>
              {teachers.map((teacher) => (
                <LevelCard
                  key={teacher.key}
                  title={teacher.name}
                  subtitle={teacherSubtitle(teacher)}
                  tertiary={teacher.latestDate ? `Latest: ${shortDate(teacher.latestDate)}` : null}
                  icon={UserRound}
                  color="#0E72ED"
                  onClick={() => pick({ teacherKey: teacher.key, studentId: null, dateKey: null, shiftKey: null })}
                />
              ))}
            </List>
          )
        ) : students.length === 0 ? (
          <EmptyState icon={SearchX} title="No students found" subtitle="Try a different search term." />
        ) : (
          <List>
            {students.map((student) => (
              <LevelCard
                key={student.id}
                title={student.name}
                subtitle={recordingCountText(student.recordings.length)}
                tertiary={student.latestDate ? `Latest: ${shortDate(student.latestDate)}` : null}
                icon={GraduationCap}
                color="#2563EB"
                onClick={() => pick({ studentId: student.id, dateKey: null, shiftKey: null })}
              />
            ))}
          </List>
        )}
      </div>

      {snack ? (
        <div role="alert" className="fixed bottom-6 left-1/2 z-[120] flex w-[min(560px,calc(100%-32px))] -translate-x-1/2 items-center gap-3 rounded-[10px] bg-[#EF4444] px-4 py-3 text-sm text-white shadow-xl">
          <p className="min-w-0 flex-1">{snack}</p>
          <button type="button" onClick={() => setSnack(null)} aria-label="Dismiss" className="grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-white/15">
            <X size={16} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
