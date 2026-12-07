"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Bot,
  CircleAlert,
  Clock,
  GraduationCap,
  Link as LinkIcon,
  SquarePlay,
  Play,
  RefreshCw,
  Search,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  User,
  UserRound,
  Users,
  Video,
  X,
  ChevronDown,
} from "lucide-react";
import { useLocale } from "@/lib/i18n";
import {
  NO_FILTERS,
  TIME_FILTERS,
  DEFAULT_TIME_FILTER,
  SECTION_TITLES,
  activeFilterCount,
  buildClassesView,
  cardState,
  cardTimeLine,
  effectiveSubjectName,
  formatTimeUntil,
  guestJoinLink,
  hasSearchOrFilters,
  hubControllerLane,
  participantName,
  participantPreview,
  participantRoleKind,
  participantRoleLabel,
  presenceShown,
  rosterKey,
  rosterShown,
  studentNamesLine,
  usesZoom,
  type ClassFilters,
  type ClassShift,
  type Presence,
  type StudentContact,
  type TeacherPick,
  type TimeFilter,
} from "@/lib/adminClasses";
import { classesText, type ClassesText } from "@/lib/adminClassesText";
import { loadPresence, loadRosterContacts, subscribeClasses } from "@/lib/adminClassesData";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { SnackView, useSnack } from "../ui";
import { askFlutter, flutterHref, flutterWindowWidth, useFlutterEvents } from "./bridge";

/** _uiTickInterval: the list re-reads the clock (and admin presence) every 10 seconds. */
const TICK_MS = 10_000;

/**
 * Classes (ZoomScreen, dashboard case 12) for admins inside the Flutter
 * dashboard: every teaching class that has not ended, with search, the same
 * filters (Active now by default), date sections, each class's students and
 * parents' phones, and who is in the room. Joining, Class Recordings and the
 * two pickers run the Flutter code in the frame around the page.
 */
export function ClassesAdmin() {
  const { access, user } = useEmbeddedAdmin("zoom");
  const fr = useLocale() === "fr";
  if (access !== "allowed" || !user) return <AccessPrompt access={access === "allowed" ? "checking" : access} screenTitle={classesText(fr).title} />;
  return <ClassesPage />;
}

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; classes: ClassShift[] };

function ClassesPage() {
  const fr = useLocale() === "fr";
  const t = classesText(fr);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [now, setNow] = useState(() => new Date());
  const [filters, setFilters] = useState<ClassFilters>(NO_FILTERS);
  const [rangeLabel, setRangeLabel] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [participants, setParticipants] = useState<(Presence & { state: "ready" }) | null>(null);
  const [presence, setPresence] = useState<Record<string, Presence>>({});
  const presenceRun = useRef<Record<string, number>>({});
  const { snack, say } = useSnack();
  const compact = useCompact();

  useEffect(() => subscribeClasses((classes) => setLoad({ state: "ready", classes }), () => setLoad({ state: "error" })), []);

  const view = useMemo(() => (load.state === "ready" ? buildClassesView(load.classes, filters, now) : null), [load, filters, now]);

  const fetchPresence = useCallback((shiftId: string) => {
    const run = (presenceRun.current[shiftId] ?? 0) + 1;
    presenceRun.current[shiftId] = run;
    setPresence((current) => ({ ...current, [shiftId]: { state: "loading" } }));
    void loadPresence(shiftId).then((answer) => {
      if (presenceRun.current[shiftId] !== run) return;
      setPresence((current) => ({ ...current, [shiftId]: answer }));
    });
  }, []);

  // A presence row asks once when it first shows (Flutter's putIfAbsent).
  useEffect(() => {
    if (!view) return;
    for (const s of view.classes) {
      if (presenceShown(s, now) && presenceRun.current[s.id] === undefined) fetchPresence(s.id);
    }
  }, [view, now, fetchPresence]);

  // The 10-second tick, only while the page is visible (Flutter stops its
  // ticker when the app is hidden). The first 25 presence rows re-ask.
  const autoIds = useRef<string[]>([]);
  autoIds.current = view?.autoRefreshIds ?? [];
  useEffect(() => {
    let timer: number | null = null;
    const start = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = window.setInterval(() => {
        for (const id of autoIds.current) fetchPresence(id);
        setNow(new Date());
      }, TICK_MS);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fetchPresence]);

  const clearAll = () => {
    setFilters(NO_FILTERS);
    setRangeLabel("");
  };

  const copyLink = async (s: ClassShift) => {
    const link = guestJoinLink(flutterHref(), s.id);
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // Flutter's Clipboard.setData does not report a failure either.
    }
    say(t.linkCopied);
  };

  const join = (s: ClassShift, state: ReturnType<typeof cardState>) => {
    if (state.canJoin) askFlutter({ type: "join", shiftId: s.id });
    else if (state.button === "notReady") say(t.noVideoCall);
  };

  if (load.state === "loading") {
    return (
      <Screen t={t}>
        <div className="grid flex-1 place-items-center" role="status" aria-label={t.title}>
          <Spinner size={36} />
        </div>
      </Screen>
    );
  }
  if (load.state === "error" || !view) {
    return (
      <Screen t={t}>
        <div className="grid flex-1 place-items-center p-6">
          <p className="text-center text-sm leading-[1.4] text-[#64748B]" role="alert">
            {t.loadError}
          </p>
        </div>
      </Screen>
    );
  }

  const filterCount = activeFilterCount(filters);
  const active = hasSearchOrFilters(filters);

  return (
    <Screen t={t}>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="flex items-center gap-3">
          <label className="relative block min-w-0 flex-1">
            <Search size={22} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#49454F]" aria-hidden="true" />
            <input
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              placeholder={t.searchHint}
              aria-label={t.searchHint}
              className="h-12 w-full rounded-[14px] border border-[#E5E7EB] bg-white pl-12 pr-11 text-base! text-[#0F172A] outline-none placeholder:text-[#49454F] focus:border-2 focus:border-[#0386FF]"
            />
            {filters.search.trim() ? (
              <button type="button" onClick={() => setFilters((f) => ({ ...f, search: "" }))} title={t.clearSearch} aria-label={t.clearSearch} className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-[#49454F] hover:bg-black/5">
                <X size={22} />
              </button>
            ) : null}
          </label>
          <button type="button" onClick={() => setFiltersOpen(true)} className="inline-flex h-11 shrink-0 items-center gap-2 rounded-[14px] border border-[#79747E] px-4 text-sm! font-bold! text-[#0386FF] hover:bg-[#0386FF]/5">
            <SlidersHorizontal size={18} />
            {filterCount === 0 ? t.filters : t.filtersCount(filterCount)}
          </button>
          {active ? (
            <button type="button" onClick={clearAll} className="h-11 shrink-0 rounded-full px-3 text-sm! font-bold! text-[#0386FF] hover:bg-[#0386FF]/5">
              {t.clear}
            </button>
          ) : null}
        </div>
        <p className="mt-3 text-xs font-semibold text-[#64748B]">{view.classes.length === 0 ? t.zeroResults : t.resultsCount(view.classes.length)}</p>
        <div className="mt-3">
          <HeaderCard t={t} />
        </div>
        <div className="mt-3">
          {view.classes.length === 0 ? (
            <NoResultsCard
              t={t}
              title={active ? (view.windowCount > 0 ? t.noMatchFilters : t.noClassesFound) : t.noActiveNow}
              subtitle={active ? (view.windowCount > 0 ? t.tryAdjusting : t.tryClearing) : t.switchTimeFilter}
              onClear={active ? clearAll : null}
            />
          ) : (
            view.sections.map((section) => (
              <section key={section.key}>
                <h2 className="pb-2 pt-1 text-sm font-bold text-[#64748B]">{SECTION_TITLES[section.key]}</h2>
                {section.classes.map((s) => (
                  <ClassCard
                    key={s.id}
                    shift={s}
                    now={now}
                    fr={fr}
                    t={t}
                    compact={compact}
                    presence={presenceShown(s, now) ? presence[s.id] ?? { state: "loading" } : null}
                    onRefreshPresence={() => fetchPresence(s.id)}
                    onShowParticipants={setParticipants}
                    onCopy={() => void copyLink(s)}
                    onJoin={(state) => join(s, state)}
                  />
                ))}
              </section>
            ))
          )}
        </div>
      </div>
      {filtersOpen ? (
        <FiltersDialog
          t={t}
          initial={filters}
          initialRangeLabel={rangeLabel}
          onClose={() => setFiltersOpen(false)}
          onApply={(next, label) => {
            setFilters((f) => ({ ...next, search: f.search }));
            setRangeLabel(label);
            setFiltersOpen(false);
          }}
        />
      ) : null}
      {participants ? <ParticipantsDialog t={t} presence={participants} onClose={() => setParticipants(null)} /> : null}
      <SnackView snack={snack} />
    </Screen>
  );
}

/** MediaQuery.sizeOf(context).width < 430: the window, as Flutter measures it. */
function useCompact(): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const update = () => setCompact(flutterWindowWidth() < 430);
    update();
    let parentWindow: Window | null = null;
    try {
      parentWindow = window.parent !== window ? window.parent : null;
    } catch {
      parentWindow = null;
    }
    window.addEventListener("resize", update);
    parentWindow?.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      parentWindow?.removeEventListener("resize", update);
    };
  }, []);
  return compact;
}

function Spinner({ size = 36 }: { size?: number }) {
  return <span className="inline-block animate-spin rounded-full border-4 border-[#0386FF]/20 border-t-[#0386FF]" style={{ width: size, height: size }} />;
}

/** The Scaffold: white app bar with the title and the Class Recordings button. */
function Screen({ t, children }: { t: ClassesText; children: ReactNode }) {
  return (
    <div className="flex h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="flex h-14 shrink-0 items-center bg-white pl-1 pr-1">
        <span className="w-12 shrink-0" aria-hidden />
        <h1 className="min-w-0 flex-1 truncate text-center text-xl font-semibold text-[#111827]">{t.title}</h1>
        <button type="button" onClick={() => askFlutter({ type: "openRecordings" })} title={t.recordingsTooltip} aria-label={t.recordingsTooltip} className="grid h-12 w-12 place-items-center rounded-full text-[#6B7280] hover:bg-black/5">
          <SquarePlay size={24} />
        </button>
      </header>
      {children}
    </div>
  );
}

function HeaderCard({ t }: { t: ClassesText }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-white p-4 shadow-[0_4px_10px_rgba(0,0,0,0.05)]">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0E72ED]/10 text-[#0E72ED]">
        <Video size={24} fill="currentColor" />
      </span>
      <div className="min-w-0">
        <p className="text-base font-bold text-[#1E293B]">{t.headerTitle}</p>
        <p className="mt-1 text-[13px] leading-[1.35] text-[#64748B]">{t.headerBody}</p>
      </div>
    </div>
  );
}

function NoResultsCard({ t, title, subtitle, onClear }: { t: ClassesText; title: string; subtitle: string; onClear: (() => void) | null }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-white p-4 text-center shadow-[0_4px_10px_rgba(0,0,0,0.05)]">
      <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-[#0E72ED]/10 text-[#0E72ED]">
        <SearchX size={34} />
      </span>
      <p className="mt-4 text-base font-bold text-[#1E293B]">{title}</p>
      <p className="mt-1.5 text-[13px] font-medium leading-[1.4] text-[#64748B]">{subtitle}</p>
      {onClear ? (
        <button type="button" onClick={onClear} className="mt-3.5 inline-flex h-11 items-center gap-2 rounded-[14px] border border-[#79747E] px-6 text-sm! font-bold! text-[#0386FF] hover:bg-[#0386FF]/5">
          <X size={18} />
          {t.clearFilters}
        </button>
      ) : null}
    </div>
  );
}

type CardProps = {
  shift: ClassShift;
  now: Date;
  fr: boolean;
  t: ClassesText;
  compact: boolean;
  presence: Presence | null;
  onRefreshPresence: () => void;
  onShowParticipants: (presence: Presence & { state: "ready" }) => void;
  onCopy: () => void;
  onJoin: (state: ReturnType<typeof cardState>) => void;
};

function ClassCard({ shift: s, now, fr, t, compact, presence, onRefreshPresence, onShowParticipants, onCopy, onJoin }: CardProps) {
  const state = cardState(s, now);
  const label =
    state.button === "join" ? t.join : state.button === "notReady" ? t.meetingNotReady : state.button === "joinIn" ? t.joinIn(formatTimeUntil(state.untilJoin ?? 0)) : t.ended;
  const toneBox = state.tone === "join" ? "bg-[#10B981]/[0.12] text-[#10B981]" : state.tone === "notReady" ? "bg-[#F59E0B]/[0.12] text-[#B45309]" : "bg-[#94A3B8]/[0.12] text-[#64748B]";
  const lane = usesZoom(s) ? hubControllerLane(s.teacherId) : null;
  return (
    <article className="mb-2 flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-[0_2px_8px_rgba(0,0,0,0.05)] [content-visibility:auto] [contain-intrinsic-size:auto_150px]">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-[10px] ${toneBox}`}>
        {state.tone === "join" ? <Play size={22} fill="currentColor" /> : state.tone === "notReady" ? <CircleAlert size={22} /> : <Clock size={22} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-[#1E293B]">{s.teacherName || "No teacher assigned"}</p>
          {lane !== null ? (
            <span title={`Hub controller bot ${lane}`} className="inline-flex shrink-0 items-center gap-[3px] rounded border border-[#2563EB]/20 bg-[#2563EB]/10 px-[5px] py-0.5 text-[9px] font-semibold text-[#1D4ED8]">
              <Bot size={10} />
              {t.controllerBot(lane)}
            </span>
          ) : null}
        </div>
        <InfoLine icon={<BookOpen size={14} />} className="mt-1.5 text-[#374151]">
          {effectiveSubjectName(s)}
        </InfoLine>
        <InfoLine icon={<Users size={14} />} className="mt-1 text-[#374151]">
          {studentNamesLine(s.studentNames)}
        </InfoLine>
        {rosterShown(s) ? (
          <div className="mt-[7px]">
            <Roster shift={s} t={t} />
          </div>
        ) : null}
        <InfoLine icon={<Clock size={14} />} className="mt-1 text-[#6B7280]">
          {cardTimeLine(s, now, fr)}
        </InfoLine>
        {!state.hasVideoCall && !state.hasEnded ? <p className="mt-1.5 text-xs font-semibold text-[#B45309]">{t.notReadyContact}</p> : null}
        {presence ? (
          <div className="mt-2">
            <PresenceRow presence={presence} t={t} onRefresh={onRefreshPresence} onShow={onShowParticipants} />
          </div>
        ) : null}
      </div>
      <Actions t={t} label={label} state={state} compact={compact} onCopy={onCopy} onJoin={() => onJoin(state)} />
    </article>
  );
}

function InfoLine({ icon, className, children }: { icon: ReactNode; className: string; children: ReactNode }) {
  return (
    <div className={`flex min-w-0 items-center gap-1 text-xs ${className}`}>
      <span className="shrink-0 text-[#6B7280]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </div>
  );
}

function Actions({ t, label, state, compact, onCopy, onJoin }: { t: ClassesText; label: string; state: ReturnType<typeof cardState>; compact: boolean; onCopy: () => void; onJoin: () => void }) {
  const copy = (
    <button type="button" onClick={onCopy} title={t.copyLink} aria-label={t.copyLink} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E7F3FF] text-[#0E72ED] hover:bg-[#d6eaff]">
      <LinkIcon size={18} />
    </button>
  );
  // An enabled button is blue when joinable, slate otherwise; a disabled one
  // takes Material's disabled colours.
  const tone = !state.buttonEnabled ? "bg-[#1C1B1F]/[0.12] text-[#1C1B1F]/[0.38]" : state.canJoin ? "bg-[#0E72ED] text-white hover:bg-[#0C63CF]" : "bg-[#94A3B8] text-white hover:bg-[#8392a8]";
  if (compact) {
    return (
      <div className="flex shrink-0 flex-col items-center gap-1.5">
        {copy}
        <button type="button" onClick={onJoin} disabled={!state.buttonEnabled} title={label} aria-label={label} className={`grid h-9 w-9 place-items-center rounded-xl ${tone}`}>
          <Video size={17} />
        </button>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-1">
      {copy}
      <button type="button" onClick={onJoin} disabled={!state.buttonEnabled} className={`inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-xl px-2.5 text-xs! font-semibold! ${tone}`}>
        <Video size={16} />
        {label}
      </button>
    </div>
  );
}

/** AdminClassRosterContacts: asked when the card first comes into view. */
const rosterCache = new Map<string, Promise<StudentContact[]>>();

function Roster({ shift, t }: { shift: ClassShift; t: ClassesText }) {
  const key = rosterKey(shift);
  const ref = useRef<HTMLDivElement | null>(null);
  const [result, setResult] = useState<{ key: string; contacts: StudentContact[] | null } | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let cancelled = false;
    const start = () => {
      let pending = rosterCache.get(key);
      if (!pending) {
        pending = loadRosterContacts(shift.studentIds, shift.studentNames);
        rosterCache.set(key, pending);
      }
      pending.then(
        (contacts) => !cancelled && setResult({ key, contacts }),
        () => !cancelled && setResult({ key, contacts: null }),
      );
    };
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect();
        start();
      }
    });
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [key, shift.studentIds, shift.studentNames]);

  const contacts = result && result.key === key ? result.contacts : undefined;
  if (contacts === undefined) {
    return (
      <div ref={ref} className="flex h-[18px] items-center">
        <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#0386FF]/20 border-t-[#0386FF]" />
      </div>
    );
  }
  if (!contacts || contacts.length === 0) return <p className="text-[11px] text-[#B45309]">{t.contactsUnavailable}</p>;
  return (
    <div className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-[7px]">
      {contacts.map((student, index) => (
        <div key={index}>
          {index > 0 ? <hr className="my-[5px] border-[#E5E7EB]" /> : null}
          <RosterStudent student={student} t={t} />
        </div>
      ))}
    </div>
  );
}

function RosterStudent({ student, t }: { student: StudentContact; t: ClassesText }) {
  const warn = "text-[11px] italic text-[#B45309]";
  return (
    <div className="text-[11px]">
      <p className="font-semibold text-[#1E293B]">{student.name.trim() ? student.name : t.unknownStudent}</p>
      <p className="mt-0.5 text-[#475569]">{t.studentId(student.studentId.trim() ? student.studentId : t.notAvailable)}</p>
      {student.parents.length === 0 && student.parentLookupFailed ? (
        <p className={warn}>{t.contactsUnavailable}</p>
      ) : student.parents.length === 0 ? (
        <p className={warn}>{t.noParentLinked}</p>
      ) : (
        student.parents.map((parent, i) => {
          const noPhone = !parent.phone || !parent.phone.trim();
          return (
            <p key={`${parent.id}-${i}`} className="flex flex-wrap gap-x-2 gap-y-px">
              <span className="text-[#475569]">{t.parentName(parent.name)}</span>
              <span className={noPhone ? "text-[#B45309]" : "text-[#475569]"}>{noPhone ? t.noPhone : t.phone(parent.phone!)}</span>
            </p>
          );
        })
      )}
      {student.parents.length > 0 && student.parentLookupFailed ? <p className={warn}>{t.contactsUnavailable}</p> : null}
    </div>
  );
}

function RefreshButton({ t, onClick }: { t: ClassesText; onClick: () => void }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onClick(); }} title={t.refresh} aria-label={t.refresh} className="shrink-0 text-[#64748B] hover:text-[#334155]">
      <RefreshCw size={18} />
    </button>
  );
}

function PresenceRow({ presence, t, onRefresh, onShow }: { presence: Presence; t: ClassesText; onRefresh: () => void; onShow: (p: Presence & { state: "ready" }) => void }) {
  let label: string;
  let subtitle: string | null = null;
  let trailing: ReactNode = <RefreshButton t={t} onClick={onRefresh} />;
  let onTap: (() => void) | null = null;
  if (presence.state === "loading") {
    label = t.checkingRoom;
  } else if (presence.state === "error") {
    label = t.unableParticipants;
    subtitle = presence.message;
  } else {
    label = t.inClassNow(presence.count);
    subtitle = !presence.inJoinWindow ? t.availableWhenJoinable : presence.count === 0 ? t.noOneJoinedYet : participantPreview(presence, t.roles, t.noOneJoinedYet);
    if (presence.count > 0) {
      onTap = () => onShow(presence);
      trailing = (
        <span className="flex shrink-0 items-center">
          <button type="button" onClick={(e) => { e.stopPropagation(); onShow(presence); }} className="rounded-full px-2 py-1.5 text-xs! font-semibold! text-[#0E72ED] hover:bg-[#0E72ED]/5">
            {t.view}
          </button>
          <RefreshButton t={t} onClick={onRefresh} />
        </span>
      );
    }
  }
  const body = (
    <div className="flex items-start gap-2 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-2 text-left">
      <Users size={18} className="shrink-0 text-[#64748B]" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-[#1E293B]">{label}</p>
        {subtitle !== null ? <p className="mt-0.5 line-clamp-2 text-xs leading-[1.25] text-[#64748B]">{subtitle}</p> : null}
      </div>
      {trailing}
    </div>
  );
  if (!onTap) return body;
  return (
    <div role="button" tabIndex={0} onClick={onTap} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onTap?.()} className="cursor-pointer rounded-xl hover:opacity-90">
      {body}
    </div>
  );
}

function ParticipantsDialog({ t, presence, onClose }: { t: ClassesText; presence: Presence & { state: "ready" }; onClose: () => void }) {
  return (
    <Modal onBackdrop={onClose} label={t.participantsCount(presence.count)}>
      <div className="w-[min(560px,calc(100vw-80px))] min-w-[280px] rounded-[28px] bg-[#F7F2FA] p-6">
        <h2 className="text-2xl font-bold text-[#1D1B20]">{t.participantsCount(presence.count)}</h2>
        <div className="mt-4 max-h-[320px] overflow-y-auto">
          {presence.participants.length === 0 ? (
            <p className="text-sm text-[#64748B]">{t.noOneInRoom}</p>
          ) : (
            presence.participants.map((p, i) => {
              const kind = participantRoleKind(p.role);
              const role = participantRoleLabel(p.role, t.roles);
              const icon =
                kind === "teacher" ? <GraduationCap size={24} className="text-[#0E72ED]" /> : kind === "student" ? <User size={24} className="text-[#10B981]" /> : kind !== null ? <ShieldCheck size={24} className="text-[#8B5CF6]" /> : <UserRound size={24} className="text-[#64748B]" />;
              return (
                <div key={`${p.identity}-${i}`} className={`flex items-center gap-4 py-2 ${i > 0 ? "border-t border-[#E5E7EB]" : ""}`}>
                  {icon}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1D1B20]">{participantName(p)}</p>
                    {role !== null ? <p className="text-xs text-[#64748B]">{role}</p> : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="mt-6 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-full px-3 py-2.5 text-sm! font-semibold! text-[#0386FF] hover:bg-[#0386FF]/5">
            {t.close}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Modal({ children, onBackdrop, label }: { children: ReactNode; onBackdrop: (() => void) | null; label: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4 py-6" role="dialog" aria-modal="true" aria-label={label} onClick={onBackdrop ?? undefined}>
      <div onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

function FiltersDialog({
  t,
  initial,
  initialRangeLabel,
  onClose,
  onApply,
}: {
  t: ClassesText;
  initial: ClassFilters;
  initialRangeLabel: string;
  onClose: () => void;
  onApply: (filters: ClassFilters, rangeLabel: string) => void;
}) {
  const [time, setTime] = useState<TimeFilter>(initial.time);
  const [range, setRange] = useState(initial.dateRange);
  const [rangeLabel, setRangeLabel] = useState(initialRangeLabel);
  const [teacher, setTeacher] = useState<TeacherPick | null>(initial.teacher);
  const [subject, setSubject] = useState(initial.subject ?? "");
  const [loadingTeachers, setLoadingTeachers] = useState(false);

  useFlutterEvents((event) => {
    if (event.type === "teachersLoaded") setLoadingTeachers(false);
    else if (event.type === "teacherPicked") setTeacher(event.teacher);
    else if (event.type === "dateRangePicked") {
      setRange({ start: new Date(event.start), end: new Date(event.end) });
      setRangeLabel(event.label);
    }
  });

  const pickTeacher = () => {
    if (loadingTeachers) return;
    if (askFlutter({ type: "pickTeacher", selectedId: teacher?.id ?? "" })) setLoadingTeachers(true);
  };
  const sectionLabel = "text-[13px] font-bold text-[#334155]";

  return (
    <Modal onBackdrop={null} label={t.filters}>
      <div className="flex h-[min(90vh,calc(100vh-48px))] w-[min(560px,calc(100vw-32px))] flex-col rounded-[20px] bg-[#F7F2FA]">
        <div className="flex items-center pb-3 pl-5 pr-3 pt-4">
          <h2 className="flex-1 text-lg font-bold text-[#0F172A]">{t.filters}</h2>
          <button
            type="button"
            onClick={() => {
              setTime(DEFAULT_TIME_FILTER);
              setRange(null);
              setRangeLabel("");
              setTeacher(null);
              setSubject("");
            }}
            className="rounded-full px-3 py-2 text-sm font-semibold text-[#0386FF] hover:bg-[#0386FF]/5"
          >
            {t.clear}
          </button>
          <button type="button" onClick={onClose} title={t.close} aria-label={t.close} className="grid h-10 w-10 place-items-center rounded-full text-[#49454F] hover:bg-black/5">
            <X size={24} />
          </button>
        </div>
        <hr className="border-[#E5E7EB]" />
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <p className={sectionLabel}>{t.time}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {TIME_FILTERS.map((f) => {
              const selected = time === f;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTime(f)}
                  aria-pressed={selected}
                  className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-sm! font-semibold! ${selected ? "border-transparent bg-[#D6E3FF] text-[#001B3E]" : "border-[#79747E] text-[#49454F]"}`}
                >
                  {selected ? <span aria-hidden="true">✓</span> : null}
                  {t.timeFilter[f]}
                </button>
              );
            })}
          </div>
          <p className={`mt-4 ${sectionLabel}`}>{t.dateRange}</p>
          <div className="mt-2 flex items-center">
            <p className="min-w-0 flex-1 text-[13px] font-semibold text-[#475569]">{range ? rangeLabel : t.any}</p>
            <button
              type="button"
              onClick={() => askFlutter({ type: "pickDateRange", start: range ? range.start.getTime() : null, end: range ? range.end.getTime() : null })}
              className="rounded-full px-3 py-2 text-sm! font-semibold! text-[#0386FF] hover:bg-[#0386FF]/5"
            >
              {t.select}
            </button>
          </div>
          <p className={`mt-4 ${sectionLabel}`}>{t.teacher}</p>
          <div className="relative mt-2">
            <button
              type="button"
              onClick={pickTeacher}
              disabled={loadingTeachers}
              className="flex h-12 w-full items-center rounded-xl border border-[#E5E7EB] bg-white pl-3 pr-12 text-left"
            >
              <span className="mr-3 grid h-6 w-6 shrink-0 place-items-center text-[#94A3B8]">{loadingTeachers ? <Spinner size={18} /> : <UserRound size={22} />}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#0F172A]">{teacher ? `${teacher.firstName} ${teacher.lastName}` : t.any}</span>
            </button>
            {teacher ? (
              <button type="button" onClick={() => setTeacher(null)} title={t.clearTeacherFilter} aria-label={t.clearTeacherFilter} className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-[#94A3B8] hover:bg-black/5">
                <X size={22} />
              </button>
            ) : (
              <ChevronDown size={22} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
            )}
          </div>
          <p className={`mt-4 ${sectionLabel}`}>{t.subject}</p>
          <label className="relative mt-2 block">
            <BookOpen size={22} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" aria-hidden="true" />
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={t.filterBySubject}
              aria-label={t.subject}
              className="h-12 w-full rounded-xl border border-[#E5E7EB] bg-white pl-12 pr-3 text-base! text-[#0F172A] outline-none placeholder:text-[#49454F] focus:border-2 focus:border-[#0386FF]"
            />
          </label>
        </div>
        <hr className="border-[#E5E7EB]" />
        <div className="flex gap-3 p-4">
          <button type="button" onClick={onClose} className="flex-1 rounded-[14px] border border-[#79747E] py-3.5 text-sm! font-bold! text-[#0386FF] hover:bg-[#0386FF]/5">
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={() => onApply({ search: "", time, dateRange: range, teacher, subject: subject.trim() ? subject.trim() : null }, rangeLabel)}
            className="flex-1 rounded-[14px] bg-[#0E72ED] py-3.5 text-sm! font-bold! text-white hover:bg-[#0C63CF]"
          >
            {t.apply}
          </button>
        </div>
      </div>
    </Modal>
  );
}
