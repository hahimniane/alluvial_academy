"use client";

import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { ArrowLeft, BarChart3, Check, ChevronLeft, ChevronRight, Inbox, Lock, PanelRight, Search, Settings, Star, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { auth, db } from "@/lib/firebase";
import { isCurrentUserAdmin } from "@/lib/userRoles";
import { tr } from "@/lib/i18n";
import {
  STATUS_OPTIONS,
  SUBMISSIONS_CUTOVER_DOC,
  availableFormKeys,
  currentYearMonth,
  filterSubmissions,
  formKeyTitle,
  formKeysLabel,
  groupByTeacher,
  hasActiveFilters,
  initialMonth,
  isYearMonth,
  monthOptions,
  parsePreferences,
  publicSubmitters,
  quickStats,
  shiftYearMonth,
  sortTeacherIds,
  statusOptionLabel,
  storedTitles,
  submissionsCutoverAllows,
  teacherMatches,
  titlesToFetch,
  toSubmission,
  type AdminPreferences,
  type Submission,
  type SubmissionFilters,
  type TeacherInfo,
} from "@/lib/adminSubmissions";
import { fetchAllSubmissions, fetchFormTitles, fetchMonthSubmissions, fetchTeachers, fetchUsers, loadPreferences, savePreferences } from "@/lib/adminSubmissionsData";
import { SubmissionDetailsDialog } from "@/components/admin-submissions/SubmissionDetails";
import { TeacherPopup, TeacherSheet } from "@/components/admin-submissions/TeacherSubmissions";
import { ReviewMode } from "@/components/admin-submissions/ReviewMode";
import { Dialog, Sheet, ToastView, monthLabel, type Toast } from "@/components/admin-submissions/ui";

type Access = "checking" | "signedOut" | "denied" | "notMoved" | "allowed";
type Data = Record<string, unknown>;
type Picker = "teachers" | "month" | "status" | "forms" | null;

const LOADING_MESSAGES = ["Loading Daily Report forms…", "Loading Weekly Report forms…", "Loading Monthly Report forms…", "Loading teacher submissions…", "Almost there…"];

/** Tells the Flutter page around the frame to do something only it can (open the audit screen, go back). */
function postToFlutter(frame: string | null, message: Data) {
  if (window.parent && window.parent !== window) window.parent.postMessage({ source: "alluwal-admin-forms", frame, ...message }, window.location.origin);
}

/**
 * Admin → All Submissions. Renders only inside the Flutter web app's content
 * area (same-origin iframe, `?embed=1`), and only for admins that
 * settings/admin_forms_submissions_web_cutover moves here; a direct visit goes
 * to the Flutter app. Feature IDs: docs/migrations/admin-forms.
 */
export function AllSubmissionsAdmin() {
  const [embedded, setEmbedded] = useState(false);
  const [access, setAccess] = useState<Access>("checking");
  const [user, setUser] = useState<User | null>(null);
  const [params, setParams] = useState<{ teacher: string | null; month: string | null; back: boolean; frame: string | null }>({
    teacher: null,
    month: null,
    back: false,
    frame: null,
  });

  const [prefs, setPrefs] = useState<AdminPreferences>(parsePreferences(null));
  const [teachers, setTeachers] = useState<Record<string, TeacherInfo>>({});
  const [pickerIds, setPickerIds] = useState<string[]>([]);
  const [subs, setSubs] = useState<Submission[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [month, setMonth] = useState<string | null>(null);
  const [teacherIds, setTeacherIds] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<string | null>(null);
  const [formKeys, setFormKeys] = useState<Set<string>>(new Set());
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  const [picker, setPicker] = useState<Picker>(null);
  const [popupTeacher, setPopupTeacher] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [reviewIds, setReviewIds] = useState<string[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wide, setWide] = useState(true);
  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadToken = useRef(0);
  const titlesRef = useRef(titles);
  titlesRef.current = titles;
  const teachersRef = useRef(teachers);
  teachersRef.current = teachers;

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const inFlutterFrame = window.self !== window.top || search.has("embed");
    if (!inFlutterFrame) {
      window.location.replace("/app/");
      return;
    }
    setEmbedded(true);
    const month = search.get("month");
    setParams({ teacher: search.get("teacher") || null, month: isYearMonth(month) ? month : null, back: search.get("back") === "1", frame: search.get("frame") });
    const update = () => setWide(window.innerWidth > 600);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // F-001: admin + the cutover switch.
  useEffect(() => {
    let mounted = true;
    const stop = onAuthStateChanged(auth, async (nextUser) => {
      if (!mounted) return;
      setUser(nextUser);
      if (!nextUser) {
        setAccess("signedOut");
        return;
      }
      setAccess("checking");
      try {
        if (!(await isCurrentUserAdmin(nextUser))) {
          if (mounted) setAccess("denied");
          return;
        }
        const snap = await getDoc(doc(db, SUBMISSIONS_CUTOVER_DOC.collection, SUBMISSIONS_CUTOVER_DOC.id));
        if (mounted) setAccess(submissionsCutoverAllows(snap.exists() ? snap.data() : null, nextUser.uid) ? "allowed" : "notMoved");
      } catch {
        if (mounted) setAccess("denied");
      }
    });
    return () => {
      mounted = false;
      stop();
    };
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const showToast = useCallback((next: NonNullable<Toast>) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  // Titles and names for what was just loaded (F-008 / F-009).
  const enrich = useCallback(async (list: Submission[], token: number) => {
    const stored = storedTitles(list);
    if (Object.keys(stored).length) setTitles((current) => ({ ...stored, ...current }));
    const publicOnes = publicSubmitters(list, teachersRef.current);
    if (Object.keys(publicOnes).length) {
      teachersRef.current = { ...publicOnes, ...teachersRef.current };
      setTeachers((current) => ({ ...publicOnes, ...current }));
    }
    const missingTitles = titlesToFetch(list, { ...titlesRef.current, ...stored });
    const missingUsers = [...new Set(list.map((sub) => sub.userId).filter((id): id is string => Boolean(id) && !(id! in teachersRef.current)))];
    const [fetchedTitles, fetchedUsers] = await Promise.all([
      Object.keys(missingTitles).length ? fetchFormTitles(missingTitles) : Promise.resolve({} as Record<string, string>),
      missingUsers.length ? fetchUsers(missingUsers) : Promise.resolve({} as Record<string, TeacherInfo>),
    ]);
    if (token !== loadToken.current) return;
    if (Object.keys(fetchedTitles).length) setTitles((current) => ({ ...current, ...fetchedTitles }));
    if (Object.keys(fetchedUsers).length) {
      teachersRef.current = { ...teachersRef.current, ...fetchedUsers };
      setTeachers((current) => ({ ...current, ...fetchedUsers }));
    }
  }, []);

  /** Loads one month (F-005) or every submission (null, F-007). */
  const load = useCallback(
    async (target: string | null) => {
      const token = ++loadToken.current;
      setMonth(target);
      setLoading(true);
      setLoadingMore(false);
      setSubs([]);
      try {
        if (target) {
          const list = await fetchMonthSubmissions(target);
          if (token !== loadToken.current) return;
          await enrich(list, token);
          if (token !== loadToken.current) return;
          setSubs(list);
          setLoading(false);
          return;
        }
        let first = true;
        await fetchAllSubmissions(
          (page) => {
            setSubs((current) => [...current, ...page]);
            void enrich(page, token);
            if (first) {
              first = false;
              setLoading(false);
              setLoadingMore(true);
            }
          },
          () => token !== loadToken.current,
        );
        if (token === loadToken.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      } catch (error) {
        if (token !== loadToken.current) return;
        setLoading(false);
        setLoadingMore(false);
        showToast({ text: `${tr("Error loading data")}: ${error instanceof Error ? error.message : String(error)}`, tone: "error" });
      }
    },
    [enrich, showToast],
  );

  // First load once access is granted: preferences, teachers, then the opening view (F-002 / F-003).
  useEffect(() => {
    if (access !== "allowed" || !user) return;
    let live = true;
    (async () => {
      let loaded = parsePreferences(null);
      try {
        loaded = parsePreferences(await loadPreferences(user.uid));
      } catch {
        // Defaults when the preferences cannot be read.
      }
      if (!live) return;
      setPrefs(loaded);
      if (params.teacher) setTeacherIds(new Set([params.teacher]));
      fetchTeachers()
        .then((found) => {
          if (!live) return;
          teachersRef.current = { ...teachersRef.current, ...found };
          setTeachers((current) => ({ ...current, ...found }));
          setPickerIds(Object.keys(found));
        })
        .catch(() => undefined);
      void load(initialMonth({ month: params.month, showAllByDefault: loaded.defaultShowAllMonths }));
    })();
    return () => {
      live = false;
    };
  }, [access, user, params, load]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const filters: SubmissionFilters = useMemo(() => ({ teacherIds, month, status, formKeys, search }), [teacherIds, month, status, formKeys, search]);
  const filtered = useMemo(() => filterSubmissions(subs, filters, teachers, titles), [subs, filters, teachers, titles]);
  const stats = useMemo(() => quickStats(filtered), [filtered]);
  const grouped = useMemo(() => groupByTeacher(filtered), [filtered]);
  const favorites = useMemo(() => new Set(prefs.favoriteTeacherIds), [prefs.favoriteTeacherIds]);
  const rowIds = useMemo(() => sortTeacherIds(grouped.keys(), favorites, teachers), [grouped, favorites, teachers]);
  const formOptions = useMemo(() => availableFormKeys(subs, filters, teachers, titles), [subs, filters, teachers, titles]);
  const byId = useMemo(() => new Map(subs.map((sub) => [sub.id, sub])), [subs]);

  /** A decision or note saved elsewhere shows on the list at once. */
  const patchSubmission = useCallback((id: string, data: Data) => {
    setSubs((current) => {
      const index = current.findIndex((sub) => sub.id === id);
      if (index < 0) return current;
      const before = current[index].data;
      if (before.reviewStatus === data.reviewStatus && before.adminNote === data.adminNote && before.status === data.status) return current;
      const next = [...current];
      next[index] = toSubmission(id, data);
      return next;
    });
  }, []);

  async function persistPrefs(next: AdminPreferences) {
    setPrefs(next);
    if (!user) return;
    try {
      await savePreferences(user.uid, next);
      showToast({ text: tr("Preferences saved"), tone: "ok" });
    } catch {
      showToast({ text: tr("Could not save your preferences. Check your connection and try again."), tone: "error" });
    }
  }

  function toggleFavorite(uid: string) {
    const ids = favorites.has(uid) ? prefs.favoriteTeacherIds.filter((id) => id !== uid) : [...prefs.favoriteTeacherIds, uid];
    void persistPrefs({ ...prefs, favoriteTeacherIds: ids });
  }

  function clearFilters() {
    setTeacherIds(new Set());
    setStatus(null);
    setFormKeys(new Set());
    void load(null);
  }

  if (!embedded) return null;
  if (access !== "allowed") return <AccessPrompt access={access} />;

  const active = hasActiveFilters(filters);
  const popupSubs = popupTeacher ? grouped.get(popupTeacher) ?? [] : [];
  const detailsSub = details ? byId.get(details) ?? null : null;
  const reviewSubs = reviewIds ? reviewIds.map((id) => byId.get(id)).filter((sub): sub is Submission => Boolean(sub)) : null;
  const singleTeacher = teacherIds.size === 1 ? [...teacherIds][0] : null;

  return (
    <main className="flex min-h-screen flex-col bg-white text-[#1E293B]">
      {loading ? (
        <LoadingPlaceholder />
      ) : (
        <>
          <section className="bg-white px-3 pt-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {params.back ? (
                <button type="button" onClick={() => postToFlutter(params.frame, { type: "close" })} aria-label={tr("Back")} className="grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F5F9]">
                  <ArrowLeft size={18} />
                </button>
              ) : null}
              <h1 className="text-sm font-semibold">{tr("All Submissions")}</h1>
              <p className="text-[11px] text-[#94A3B8]">
                {tr("{total} total · {teachers} teachers · {completed} done · {pending} pending", stats)}
              </p>
              {loadingMore ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[#64748B]" role="status">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#DBEAFE] border-t-[#0386FF]" aria-hidden />
                  {tr("Loading more submissions…")}
                </span>
              ) : null}
              <span className="flex-1" />
              <IconButton label={tr("Review mode")} onClick={() => filtered.length > 0 && setReviewIds(filtered.map((sub) => sub.id))}>
                <PanelRight size={18} />
              </IconButton>
              {singleTeacher ? (
                <IconButton label={tr("View Audit")} onClick={() => postToFlutter(params.frame, { type: "openTeacherAudit", teacherId: singleTeacher, yearMonth: month })}>
                  <BarChart3 size={18} />
                </IconButton>
              ) : null}
              <IconButton label={tr("Admin Preferences")} onClick={() => setSettingsOpen(true)}>
                <Settings size={18} />
              </IconButton>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 py-1.5">
              <div className="relative w-[200px]">
                <Search size={14} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={tr("Search by teacher or form...")}
                  aria-label={tr("Search by teacher or form...")}
                  className="h-[30px] w-full rounded-md border border-[#E2E8F0] pl-7 pr-7 text-xs outline-none focus:border-[#0386FF]"
                />
                {searchInput ? (
                  <button type="button" onClick={() => setSearchInput("")} aria-label={tr("Clear")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#94A3B8]">
                    <X size={14} />
                  </button>
                ) : null}
              </div>
              <Chip active={teacherIds.size > 0} onClick={() => setPicker("teachers")}>
                {teacherIds.size === 0 ? tr("Teachers (All)") : `${tr("Teachers")} (${teacherIds.size})`}
              </Chip>
              <Chip active={month !== null} onClick={() => setPicker("month")}>
                {month === null ? tr("All Time") : monthLabel(month)}
              </Chip>
              <Chip active={status !== null} onClick={() => setPicker("status")}>
                {tr(statusOptionLabel(status))}
              </Chip>
              <Chip active={formKeys.size > 0} onClick={() => setPicker("forms")}>
                {formKeysLabel(formKeys, titles, tr("All forms"))}
              </Chip>
              {active ? (
                <button type="button" onClick={clearFilters} className="h-[26px] rounded bg-[#FEE2E2] px-2 text-[11px] font-medium text-[#DC2626]">
                  {tr("Clear")}
                </button>
              ) : null}
            </div>
          </section>
          <div className="h-px bg-[#E2E8F0]" />
          {month !== null ? (
            <MonthBanner month={month} count={filtered.length} onMove={(delta) => void load(shiftYearMonth(month, delta))} onViewAll={() => void load(null)} />
          ) : null}
          <section className="min-h-0 flex-1">
            {filtered.length === 0 && !loadingMore ? (
              <div className="grid min-h-[300px] place-items-center text-center">
                <div>
                  <Inbox size={36} className="mx-auto text-[#D1D5DB]" aria-hidden />
                  <p className="mt-2 text-[13px] text-[#64748B]">{tr("No submissions found")}</p>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">{tr("Try adjusting your filters")}</p>
                </div>
              </div>
            ) : (
              <ul>
                {rowIds.map((uid) => {
                  const name = teachers[uid]?.name ?? tr("Unknown");
                  const isFav = favorites.has(uid);
                  return (
                    <li key={uid} className="flex items-center gap-2.5 border-b border-[#F1F5F9] px-3 py-2 hover:bg-[#F8FAFC]">
                      <button type="button" onClick={() => setPopupTeacher(uid)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#EFF6FF] text-xs font-semibold text-[#0386FF]">{name ? name[0].toUpperCase() : "?"}</span>
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#1E293B]">{name}</span>
                        <span className="text-xs text-[#64748B]">{grouped.get(uid)?.length ?? 0}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(uid)}
                        aria-pressed={isFav}
                        aria-label={tr("Add to favorites")}
                        className="grid h-7 w-7 place-items-center rounded-full hover:bg-[#FEF3C7]"
                      >
                        <Star size={16} className={isFav ? "fill-[#F59E0B] text-[#F59E0B]" : "text-[#CBD5E1]"} />
                      </button>
                      <ChevronRight size={16} className="text-[#CBD5E1]" aria-hidden />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {picker === "teachers" ? (
        <TeacherPicker
          ids={[...new Set([...pickerIds, ...subs.map((sub) => sub.userId).filter((id): id is string => Boolean(id))])]}
          teachers={teachers}
          favorites={favorites}
          selected={teacherIds}
          onChange={setTeacherIds}
          onToggleFavorite={toggleFavorite}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker === "month" ? (
        <MonthPicker
          months={monthOptions(new Set(subs.map((sub) => sub.yearMonth).filter((ym): ym is string => Boolean(ym))))}
          current={month}
          onPick={(next) => {
            setPicker(null);
            void load(next);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker === "status" ? (
        <Dialog title={tr("Filter by Status")} onClose={() => setPicker(null)} width="max-w-xs">
          <ul className="py-1">
            {STATUS_OPTIONS.map((option) => (
              <li key={option.value ?? "all"}>
                <button
                  type="button"
                  onClick={() => {
                    setStatus(option.value);
                    setPicker(null);
                  }}
                  className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-[#F8FAFC]"
                >
                  <span className="flex-1">{tr(option.label)}</span>
                  {status === option.value ? <Check size={16} className="text-[#0386FF]" /> : null}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      ) : null}
      {picker === "forms" ? (
        <FormPicker options={formOptions} titles={titles} selected={formKeys} onApply={setFormKeys} onClose={() => setPicker(null)} />
      ) : null}
      {settingsOpen ? (
        <SettingsDialog
          prefs={prefs}
          onClose={() => setSettingsOpen(false)}
          onSave={(showAll) => {
            setSettingsOpen(false);
            void persistPrefs({ ...prefs, defaultViewMode: "by_teacher", defaultShowAllMonths: showAll });
            const target = showAll ? null : month ?? currentYearMonth();
            if (target !== month) void load(target);
          }}
        />
      ) : null}

      {popupTeacher && wide ? (
        <TeacherPopup teacherName={teachers[popupTeacher]?.name ?? tr("Unknown")} submissions={popupSubs} titles={titles} onOpen={(sub) => setDetails(sub.id)} onClose={() => setPopupTeacher(null)} />
      ) : null}
      {popupTeacher && !wide ? (
        <TeacherSheet teacherName={teachers[popupTeacher]?.name ?? tr("Unknown")} submissions={popupSubs} titles={titles} onOpen={(sub) => setDetails(sub.id)} onClose={() => setPopupTeacher(null)} />
      ) : null}
      {reviewSubs ? (
        <ReviewMode submissions={reviewSubs} teachers={teachers} titles={titles} onClose={() => setReviewIds(null)} onToast={showToast} onLiveData={patchSubmission} />
      ) : null}
      {detailsSub ? (
        <SubmissionDetailsDialog id={detailsSub.id} data={detailsSub.data} showReview onClose={() => setDetails(null)} onToast={showToast} onLiveData={patchSubmission} />
      ) : null}
      <ToastView toast={toast} />
    </main>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="grid h-8 w-8 place-items-center rounded-md text-[#64748B] hover:bg-[#F1F5F9]">
      {children}
    </button>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-[26px] max-w-[260px] items-center truncate rounded border px-2 text-[11px] font-medium ${
        active ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#0386FF]" : "border-[#E2E8F0] bg-white text-[#475569]"
      }`}
    >
      <span className="truncate">{children}</span>
    </button>
  );
}

function LoadingPlaceholder() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setIndex((i) => (i + 1) % LOADING_MESSAGES.length), 1600);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="grid min-h-[60vh] place-items-center px-6" role="status">
      <div className="w-full max-w-xs text-center">
        <div className="flex items-center justify-center gap-2">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#DBEAFE] border-t-[#0386FF]" aria-hidden />
          <span className="text-sm font-semibold">{tr("All Submissions")}</span>
        </div>
        <div className="mt-4 h-1 overflow-hidden rounded bg-[#EFF6FF]">
          <div className="h-full w-1/3 animate-pulse rounded bg-[#0386FF]" />
        </div>
        <p className="mt-3 text-xs text-[#64748B]">{tr(LOADING_MESSAGES[index])}</p>
      </div>
    </div>
  );
}

function MonthBanner({ month, count, onMove, onViewAll }: { month: string; count: number; onMove: (delta: number) => void; onViewAll: () => void }) {
  const isCurrent = month >= currentYearMonth();
  return (
    <div className="flex items-center gap-1 border-b border-[#E2E8F0] bg-[#EFF6FF] px-2 py-1.5">
      <button type="button" onClick={() => onMove(-1)} aria-label={tr("Previous month")} className="grid h-7 w-7 place-items-center rounded hover:bg-white">
        <ChevronLeft size={16} />
      </button>
      <span className="text-[13px] font-semibold">{monthLabel(month)}</span>
      <span className="text-xs text-[#94A3B8]">{count === 1 ? tr("{count} submission", { count }) : tr("{count} submissions", { count })}</span>
      <button type="button" onClick={() => onMove(1)} disabled={isCurrent} aria-label={tr("Next month")} className="grid h-7 w-7 place-items-center rounded hover:bg-white disabled:opacity-30">
        <ChevronRight size={16} />
      </button>
      <span className="flex-1" />
      <button type="button" onClick={onViewAll} className="rounded px-2 py-1 text-xs font-medium text-[#0386FF] hover:bg-white">
        {tr("View All")}
      </button>
    </div>
  );
}

function TeacherPicker({
  ids,
  teachers,
  favorites,
  selected,
  onChange,
  onToggleFavorite,
  onClose,
}: {
  ids: string[];
  teachers: Record<string, TeacherInfo>;
  favorites: Set<string>;
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  onToggleFavorite: (uid: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const q = query.trim();
    return sortTeacherIds(
      ids.filter((id) => !q || teacherMatches(q, teachers[id], id)),
      favorites,
      teachers,
    );
  }, [ids, query, teachers, favorites]);
  const allVisibleSelected = visible.length > 0 && visible.every((id) => selected.has(id));
  return (
    <Sheet onClose={onClose}>
      <div className="flex items-center gap-2 px-3 py-2">
        <h2 className="flex-1 text-[13px] font-semibold">{tr("Select Teachers")}</h2>
        <button type="button" onClick={() => onChange(allVisibleSelected ? new Set() : new Set(visible))} className="rounded px-2 py-1 text-xs text-[#0386FF] hover:bg-[#EFF6FF]">
          {allVisibleSelected ? tr("Clear All") : tr("Select All")}
        </button>
        <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-7 w-7 place-items-center rounded-full hover:bg-[#F1F5F9]">
          <X size={18} />
        </button>
      </div>
      <div className="px-3 pb-2">
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Search by teacher or form...")}
          className="h-9 w-full rounded-md border border-[#E2E8F0] px-3 text-sm outline-none focus:border-[#0386FF]"
        />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {visible.map((id) => {
          const checked = selected.has(id);
          const fav = favorites.has(id);
          return (
            <li key={id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-[#F8FAFC]">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => {
                    const next = new Set(selected);
                    if (checked) next.delete(id);
                    else next.add(id);
                    onChange(next);
                  }}
                  className="h-4 w-4 accent-[#0386FF]"
                />
                <span className="min-w-0 flex-1 truncate text-sm">{teachers[id]?.name ?? tr("Unknown")}</span>
              </label>
              <button type="button" onClick={() => onToggleFavorite(id)} aria-pressed={fav} aria-label={tr("Add to favorites")} className="grid h-7 w-7 place-items-center rounded-full">
                <Star size={16} className={fav ? "fill-[#F59E0B] text-[#F59E0B]" : "text-[#CBD5E1]"} />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-[#E2E8F0] p-3">
        <button type="button" onClick={onClose} className="h-10 w-full rounded-lg bg-[#0386FF] text-sm font-semibold text-white">
          {tr("Apply")} ({selected.size} {tr("selected")})
        </button>
      </div>
    </Sheet>
  );
}

function MonthPicker({ months, current, onPick, onClose }: { months: string[]; current: string | null; onPick: (month: string | null) => void; onClose: () => void }) {
  const thisMonth = currentYearMonth();
  return (
    <Dialog title={tr("Select Month")} onClose={onClose} width="max-w-xs">
      <ul className="py-1">
        <li>
          <button type="button" onClick={() => onPick(null)} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-[#F8FAFC]">
            <span className="flex-1">{tr("All Time")}</span>
            {current === null ? <Check size={16} className="text-[#0386FF]" /> : null}
          </button>
        </li>
        {months.map((ym) => (
          <li key={ym}>
            <button type="button" onClick={() => onPick(ym)} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-[#F8FAFC]">
              <span className="flex-1">{monthLabel(ym)}</span>
              {ym === thisMonth ? <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#0386FF]">{tr("Current")}</span> : null}
              {current === ym ? <Check size={16} className="text-[#0386FF]" /> : null}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function FormPicker({
  options,
  titles,
  selected,
  onApply,
  onClose,
}: {
  options: string[];
  titles: Record<string, string>;
  selected: Set<string>;
  onApply: (next: Set<string>) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Set<string>>(new Set(selected));
  return (
    <Dialog
      title={tr("Filter by form")}
      onClose={onClose}
      width="max-w-sm"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-[#475569] hover:bg-[#F1F5F9]">
            {tr("Cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
            className="rounded-lg bg-[#0386FF] px-3 py-1.5 text-sm font-semibold text-white"
          >
            {tr("Apply")}
          </button>
        </>
      }
    >
      <ul className="py-1">
        <li>
          <label className="flex cursor-pointer items-center gap-2 px-4 py-2 text-sm hover:bg-[#F8FAFC]">
            <input type="checkbox" checked={draft.size === 0} onChange={() => setDraft(new Set())} className="h-4 w-4 accent-[#0386FF]" />
            {tr("All forms")}
          </label>
        </li>
        {options.map((key) => (
          <li key={key}>
            <label className="flex cursor-pointer items-center gap-2 px-4 py-2 text-sm hover:bg-[#F8FAFC]">
              <input
                type="checkbox"
                checked={draft.has(key)}
                onChange={() =>
                  setDraft((current) => {
                    const next = new Set(current);
                    if (next.has(key)) next.delete(key);
                    else next.add(key);
                    return next;
                  })
                }
                className="h-4 w-4 accent-[#0386FF]"
              />
              <span className="min-w-0 flex-1 truncate">{formKeyTitle(key, titles)}</span>
            </label>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function SettingsDialog({ prefs, onClose, onSave }: { prefs: AdminPreferences; onClose: () => void; onSave: (showAllMonths: boolean) => void }) {
  const [showAll, setShowAll] = useState(prefs.defaultShowAllMonths);
  return (
    <Dialog
      title={tr("Admin Preferences")}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-xs text-[#475569] hover:bg-[#F1F5F9]">
            {tr("Cancel")}
          </button>
          <button type="button" onClick={() => onSave(showAll)} className="rounded-lg bg-[#0386FF] px-4 py-1.5 text-xs font-semibold text-white">
            {tr("Save")}
          </button>
        </>
      }
    >
      <div className="space-y-4 p-4">
        <label className="flex cursor-pointer items-center gap-3">
          <span className="flex-1 text-sm">{tr("Show All Months by Default")}</span>
          <input type="checkbox" role="switch" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="h-5 w-5 accent-[#0386FF]" />
        </label>
        <div>
          <p className="text-sm font-semibold">{tr("Favorite Teachers")}</p>
          <p className="mt-1 text-xs text-[#64748B]">{tr("{count} teacher(s) marked as favorite", { count: prefs.favoriteTeacherIds.length })}</p>
          <p className="mt-1 text-xs text-[#94A3B8]">{tr("Use the star icon on teacher cards to add favorites")}</p>
        </div>
      </div>
    </Dialog>
  );
}

function AccessPrompt({ access }: { access: Access }) {
  const checking = access === "checking";
  const title = checking
    ? tr("Checking admin access")
    : access === "signedOut"
      ? tr("Admin sign-in required")
      : access === "notMoved"
        ? tr("All Submissions")
        : tr("Access Restricted");
  const body = checking
    ? tr("Please wait while we verify your dashboard permissions.")
    : access === "signedOut"
      ? tr("Sign in with an administrator account before reviewing form submissions.")
      : access === "notMoved"
        ? tr("Open All Submissions from the dashboard menu.")
        : tr("Your signed-in account does not have administrator permissions for this module.");
  return (
    <main className="grid min-h-screen place-items-center bg-[#F8FAFC] px-5 text-[#0F172A]">
      <section className="w-full max-w-md rounded-2xl border border-black/10 bg-white px-6 py-10 text-center shadow-sm">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#EFF6FF] text-[#0386FF]">
          {checking ? <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#BFDBFE] border-t-[#0386FF]" /> : <Lock size={24} />}
        </div>
        <h1 className="mt-4 text-xl font-bold">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-[#64748B]">{body}</p>
      </section>
    </main>
  );
}
