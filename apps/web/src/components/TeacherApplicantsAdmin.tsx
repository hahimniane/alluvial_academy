"use client";

import { onAuthStateChanged, type User } from "firebase/auth";
import { collection, doc, getDoc, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Check, Download, Eye, FileSpreadsheet, FileText, Inbox, Lock, MoreVertical, Users, X } from "lucide-react";
import { auth, db } from "@/lib/firebase";
import { isCurrentUserAdmin } from "@/lib/userRoles";
import { tr } from "@/lib/i18n";
import { downloadWorkbook } from "@/lib/xlsx";
import { downloadCsv, toCsv } from "@/lib/finance/csv";
import {
  DEFAULT_TEACHER_STATUS_FILTER,
  TEACHER_APPLICANTS_CUTOVER_DOC,
  TEACHER_EXPORT_HEADERS,
  TEACHER_STATUS_ACTIONS,
  TEACHER_STATUS_FILTERS,
  exportFileStamp,
  filterTeacherApplications,
  isIslamicStudiesProgram,
  normalizeTeacherApplication,
  statusTone,
  statusUpdateFields,
  teacherApplicantsCutoverAllows,
  teacherExportRows,
  type DateRange,
  type TeacherApplicationRow,
  type TeacherStatusAction,
  type TeacherStatusFilter,
} from "@/lib/teacherApplicants";

type Access = "checking" | "signedOut" | "denied" | "notMoved" | "allowed";
type Toast = { text: string; tone: "ok" | "error" | "warn" } | null;

/**
 * Admin Teacher Applicants. Renders only inside the Flutter web app's content
 * area (same-origin iframe, `?embed=1`), and only for admins that
 * settings/admin_teacher_applicants_web_cutover moves here; a direct visit
 * goes to the Flutter app. Feature IDs: docs/migrations/admin-teacher-applicants.
 */
export function TeacherApplicantsAdmin() {
  const [embedded, setEmbedded] = useState(false);
  const [access, setAccess] = useState<Access>("checking");
  const [applications, setApplications] = useState<TeacherApplicationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<TeacherStatusFilter>(DEFAULT_TEACHER_STATUS_FILTER);
  const [range, setRange] = useState<DateRange>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [details, setDetails] = useState<TeacherApplicationRow | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const inFlutterFrame = window.self !== window.top || new URLSearchParams(window.location.search).has("embed");
    if (inFlutterFrame) setEmbedded(true);
    else window.location.replace("/app/");
  }, []);

  // TA-001: admin (or admin among available roles) + the cutover switch.
  useEffect(() => {
    let mounted = true;
    const stop = onAuthStateChanged(auth, async (nextUser: User | null) => {
      if (!mounted) return;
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
        const snap = await getDoc(doc(db, TEACHER_APPLICANTS_CUTOVER_DOC.collection, TEACHER_APPLICANTS_CUTOVER_DOC.id));
        const moved = teacherApplicantsCutoverAllows(snap.exists() ? snap.data() : null, nextUser.uid);
        if (mounted) setAccess(moved ? "allowed" : "notMoved");
      } catch {
        if (mounted) setAccess("denied");
      }
    });
    return () => {
      mounted = false;
      stop();
    };
  }, []);

  // TA-002: live list, newest first, every application (no page limit).
  useEffect(() => {
    if (access !== "allowed") return;
    setLoading(true);
    const stop = onSnapshot(
      query(collection(db, "teacher_applications"), orderBy("submitted_at", "desc")),
      (snap) => {
        setApplications(snap.docs.map((d) => normalizeTeacherApplication(d.id, d.data())));
        setLoading(false);
      },
      () => setLoading(false),
    );
    return stop;
  }, [access]);

  const visible = useMemo(() => filterTeacherApplications(applications, filter, range), [applications, filter, range]);

  // Selection only ever holds rows that are on screen.
  useEffect(() => {
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => visible.some((app) => app.id === id)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  function showToast(next: NonNullable<Toast>) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }

  async function updateStatus(id: string, newStatus: TeacherStatusAction) {
    const current = auth.currentUser;
    if (!current) {
      showToast({ text: tr("You must be logged in"), tone: "error" });
      return;
    }
    try {
      await updateDoc(doc(db, "teacher_applications", id), statusUpdateFields(newStatus, current.uid, serverTimestamp()));
      showToast({ text: tr("Status updated to {status}", { status: newStatus }), tone: "ok" });
    } catch {
      showToast({ text: tr("Error updating status"), tone: "error" });
    }
  }

  async function markSelectedReviewed() {
    const ids = [...selectedIds];
    for (const id of ids) await updateStatus(id, "Reviewed");
    setSelectedIds(new Set());
  }

  function changeFilter(next: TeacherStatusFilter) {
    setFilter(next);
    setSelectedIds(new Set());
  }

  function changeRange(next: DateRange) {
    setRange(next);
    setSelectedIds(new Set());
  }

  function openExport() {
    if (visible.length === 0) {
      showToast({ text: tr("No data found to export"), tone: "warn" });
      return;
    }
    setExportOpen(true);
  }

  function runExport(format: "xlsx" | "csv") {
    const base = `teacher_applications_${exportFileStamp(new Date())}`;
    const rows = teacherExportRows(visible);
    if (format === "xlsx") downloadWorkbook([{ name: "Sheet1", headers: TEACHER_EXPORT_HEADERS, rows }], `${base}.xlsx`);
    else downloadCsv(`${base}.csv`, toCsv(TEACHER_EXPORT_HEADERS, rows));
    setExportOpen(false);
  }

  if (!embedded) return null;
  if (access !== "allowed") return <AccessPrompt access={access} />;

  const allSelected = visible.length > 0 && visible.every((app) => selectedIds.has(app.id));

  return (
    <main className="min-h-screen bg-white text-[#111827]">
      <section className="border-b border-[#E5E7EB] bg-white p-6">
        <div className="flex items-center gap-4">
          <Users className="shrink-0 text-[#8B5CF6]" size={32} aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold leading-tight">{tr("Teacher Applicants")}</h1>
            <p className="text-sm text-[#6B7280]">{tr("{count} total applications", { count: applications.length })}</p>
          </div>
          {selectedIds.size > 0 ? (
            <button
              type="button"
              onClick={markSelectedReviewed}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#8B5CF6] px-4 text-sm font-semibold text-white hover:bg-[#7C3AED]"
            >
              <Check size={18} />
              {tr("Mark As Reviewed")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={openExport}
            title={tr("Export To Csv")}
            aria-label={tr("Export To Csv")}
            className="grid h-10 w-10 place-items-center rounded-full text-[#374151] hover:bg-[#F3F4F6]"
          >
            <Download size={22} />
          </button>
        </div>
      </section>

      <section className="border-b border-[#E5E7EB] bg-[#F9FAFB] px-6 py-4">
        <div className="flex flex-wrap items-center gap-2">
          {TEACHER_STATUS_FILTERS.map((option) => {
            const selected = filter === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={selected}
                onClick={() => changeFilter(option)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-sm ${
                  selected ? "border-[#C4B5FD] bg-[#EDE9FE] text-[#4C1D95]" : "border-[#D1D5DB] bg-white text-[#374151]"
                }`}
              >
                {selected ? <Check size={15} className="text-[#8B5CF6]" /> : null}
                {tr(option)}
              </button>
            );
          })}
          <div className="flex-1" />
          <DateRangeControl range={range} onChange={changeRange} />
          {range ? (
            <button type="button" onClick={() => changeRange(null)} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#8B5CF6] hover:bg-[#F3F4F6]">
              {tr("Clear")}
            </button>
          ) : null}
        </div>
      </section>

      {loading ? (
        <div className="grid min-h-[360px] place-items-center" role="status" aria-label={tr("Loading")}>
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#EDE9FE] border-t-[#8B5CF6]" />
        </div>
      ) : visible.length === 0 ? (
        <div className="grid min-h-[420px] place-items-center text-center">
          <div>
            <Inbox className="mx-auto text-[#9CA3AF]" size={64} aria-hidden />
            <p className="mt-4 text-lg text-[#4B5563]">{tr("No Applications Found")}</p>
          </div>
        </div>
      ) : (
        <section className="overflow-x-auto">
          <table className="w-full min-w-[1100px] border-collapse text-left text-[13px]">
            <thead className="bg-[#F3F4F6] text-sm font-semibold text-[#374151]">
              <tr>
                <th className="w-[60px] border border-[#E5E7EB] px-3 py-3 text-center">
                  <input
                    type="checkbox"
                    aria-label={tr("Select all applications")}
                    checked={allSelected}
                    onChange={(e) => setSelectedIds(e.target.checked ? new Set(visible.map((app) => app.id)) : new Set())}
                    className="h-[18px] w-[18px] accent-[#8B5CF6]"
                  />
                </th>
                {["Name", "Programs", "Languages", "Location", "Status", "Submitted", "Actions"].map((heading) => (
                  <th key={heading} className="border border-[#E5E7EB] p-3">
                    {tr(heading)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((app) => (
                <Row
                  key={app.id}
                  app={app}
                  selected={selectedIds.has(app.id)}
                  onSelect={(checked) =>
                    setSelectedIds((current) => {
                      const next = new Set(current);
                      if (checked) next.add(app.id);
                      else next.delete(app.id);
                      return next;
                    })
                  }
                  onView={() => setDetails(app)}
                  onStatus={(status) => updateStatus(app.id, status)}
                />
              ))}
            </tbody>
          </table>
        </section>
      )}

      {details ? <DetailsDialog app={details} onClose={() => setDetails(null)} /> : null}
      {exportOpen ? <ExportDialog onPick={runExport} onClose={() => setExportOpen(false)} /> : null}

      {toast ? (
        <div
          role="status"
          className={`fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-lg px-4 py-3 text-sm font-semibold text-white shadow-lg ${
            toast.tone === "ok" ? "bg-[#16A34A]" : toast.tone === "warn" ? "bg-[#F59E0B]" : "bg-[#DC2626]"
          }`}
        >
          {toast.text}
        </div>
      ) : null}
    </main>
  );
}

function Row({
  app,
  selected,
  onSelect,
  onView,
  onStatus,
}: {
  app: TeacherApplicationRow;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onView: () => void;
  onStatus: (status: TeacherStatusAction) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <tr className="text-[#374151]">
      <td className="border border-[#E5E7EB] px-3 py-2 text-center">
        <input
          type="checkbox"
          aria-label={tr("Select {name}", { name: app.fullName })}
          checked={selected}
          onChange={(e) => onSelect(e.target.checked)}
          className="h-[18px] w-[18px] accent-[#8B5CF6]"
        />
      </td>
      <Cell>{app.fullName}</Cell>
      <Cell>{app.teachingPrograms.join(", ")}</Cell>
      <Cell>{app.languages.join(", ")}</Cell>
      <Cell>{app.currentLocation}</Cell>
      <td className="border border-[#E5E7EB] px-3 py-2">
        <StatusPill status={app.status} />
      </td>
      <Cell>{app.submittedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</Cell>
      <td className="border border-[#E5E7EB] px-1 py-2">
        <div className="flex items-center justify-center gap-1">
          <button
            type="button"
            onClick={onView}
            title={tr("View Details")}
            aria-label={tr("View details for {name}", { name: app.fullName })}
            className="grid h-8 w-8 place-items-center rounded-full text-[#374151] hover:bg-[#F3F4F6]"
          >
            <Eye size={18} />
          </button>
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={tr("Change status for {name}", { name: app.fullName })}
              onClick={() => setMenuOpen((open) => !open)}
              className="grid h-8 w-8 place-items-center rounded-full text-[#374151] hover:bg-[#F3F4F6]"
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen ? (
              <div role="menu" className="absolute right-0 z-30 mt-1 w-48 rounded-lg border border-black/10 bg-white py-1 shadow-xl">
                {TEACHER_STATUS_ACTIONS.map((action) => (
                  <button
                    key={action.value}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onStatus(action.value);
                    }}
                    className="block w-full px-4 py-2.5 text-left text-sm text-[#111827] hover:bg-[#F3F4F6]"
                  >
                    {tr(action.label)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </td>
    </tr>
  );
}

function Cell({ children }: { children: string }) {
  return (
    <td className="max-w-[220px] select-text overflow-hidden text-ellipsis whitespace-nowrap border border-[#E5E7EB] p-3" title={children}>
      {children}
    </td>
  );
}

const PILL: Record<ReturnType<typeof statusTone>, string> = {
  pending: "border-[#FDBA74] bg-[#FFF7ED] text-[#EA580C]",
  reviewed: "border-[#93C5FD] bg-[#EFF6FF] text-[#2563EB]",
  approved: "border-[#86EFAC] bg-[#F0FDF4] text-[#16A34A]",
  rejected: "border-[#FCA5A5] bg-[#FEF2F2] text-[#DC2626]",
  other: "border-[#D1D5DB] bg-[#F9FAFB] text-[#6B7280]",
};

function StatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex select-text rounded-xl border px-2 py-1 text-xs font-semibold ${PILL[statusTone(status)]}`}>{status}</span>
  );
}

function todayInput() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function shortLabel(value: string) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** TA-020: pick a whole-day range between 2020-01-01 and today. */
function DateRangeControl({ range, onChange }: { range: DateRange; onChange: (range: DateRange) => void }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(range?.start ?? "");
  const [end, setEnd] = useState(range?.end ?? "");
  const max = todayInput();
  const valid = Boolean(start && end && start <= end);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setStart(range?.start ?? "");
          setEnd(range?.end ?? "");
          setOpen((current) => !current);
        }}
        className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[#D1D5DB] bg-white px-4 text-sm text-[#8B5CF6]"
      >
        <Calendar size={16} />
        {range ? `${shortLabel(range.start)} - ${shortLabel(range.end)}` : tr("Select Date Range")}
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-2 w-[280px] rounded-xl border border-black/10 bg-white p-3 shadow-xl">
          <label className="block text-xs font-bold text-[#6B7280]" htmlFor="ta-range-start">
            {tr("Start date")}
          </label>
          <input
            id="ta-range-start"
            type="date"
            min="2020-01-01"
            max={max}
            value={start}
            onChange={(e) => setStart(e.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-[#D1D5DB] px-3 text-sm"
          />
          <label className="mt-3 block text-xs font-bold text-[#6B7280]" htmlFor="ta-range-end">
            {tr("End date")}
          </label>
          <input
            id="ta-range-end"
            type="date"
            min={start || "2020-01-01"}
            max={max}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-[#D1D5DB] px-3 text-sm"
          />
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#6B7280]">
              {tr("Cancel")}
            </button>
            <button
              type="button"
              disabled={!valid}
              onClick={() => {
                onChange({ start, end });
                setOpen(false);
              }}
              className="rounded-lg bg-[#8B5CF6] px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {tr("Save")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ExportDialog({ onPick, onClose }: { onPick: (format: "xlsx" | "csv") => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 px-4" role="dialog" aria-modal="true" aria-label={tr("Export Data")}>
      <section className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-lg bg-[#0386FF]/10 text-[#0386FF]">
            <Download size={22} />
          </span>
          <h2 className="text-xl font-bold text-[#1F2937]">{tr("Export Data")}</h2>
        </div>
        <p className="mt-3 text-sm text-[#6B7280]">{tr("Choose your preferred export format")}</p>
        <div className="mt-5 grid gap-3">
          <button
            type="button"
            onClick={() => onPick("xlsx")}
            className="flex items-center gap-3 rounded-xl border border-[#E5E7EB] p-4 text-left hover:border-[#10B981] hover:bg-[#F0FDF4]"
          >
            <FileSpreadsheet className="shrink-0 text-[#10B981]" size={26} />
            <span>
              <span className="block font-semibold text-[#111827]">Excel (.xlsx)</span>
              <span className="block text-xs text-[#6B7280]">{tr("Best for data analysis and advanced formatting")}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => onPick("csv")}
            className="flex items-center gap-3 rounded-xl border border-[#E5E7EB] p-4 text-left hover:border-[#6366F1] hover:bg-[#EEF2FF]"
          >
            <FileText className="shrink-0 text-[#6366F1]" size={26} />
            <span>
              <span className="block font-semibold text-[#111827]">CSV (.csv)</span>
              <span className="block text-xs text-[#6B7280]">{tr("Universal format compatible with all applications")}</span>
            </span>
          </button>
        </div>
        <div className="mt-5 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-[#6B7280] hover:bg-[#F3F4F6]">
            {tr("Cancel")}
          </button>
        </div>
      </section>
    </div>
  );
}

/** TA-060..TA-075: the details dialog, section for section. */
function DetailsDialog({ app, onClose }: { app: TeacherApplicationRow; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 px-4 py-8"
      role="dialog"
      aria-modal="true"
      aria-label={tr("Application Details")}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="max-h-full w-full max-w-[700px] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <header className="flex items-center gap-4">
          <h2 className="min-w-0 flex-1 text-xl font-bold">{tr("Application Details")}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-9 w-9 place-items-center rounded-full text-[#374151] hover:bg-[#F3F4F6]">
            <X size={22} />
          </button>
        </header>
        <div className="my-3 border-t border-[#E5E7EB]" />
        <Section title="Personal Info" />
        <Detail label="Name" value={app.fullName} />
        <Detail label="Email" value={app.email} />
        <Detail label="Phone" value={app.phoneNumber} />
        <Detail label="Location" value={app.currentLocation} />
        <Detail label="Nationality" value={app.nationality} />
        <Detail label="Gender" value={app.gender} />
        <Detail label="Status" value={app.currentStatus} />

        <Section title="Teaching Program" spaced />
        <Detail label="Programs" value={app.teachingPrograms.join(", ")} />
        {app.englishSubjects && app.englishSubjects.length > 0 ? <Detail label="English Subjects" value={app.englishSubjects.join(", ")} /> : null}
        <Detail label="Languages" value={app.languages.join(", ")} />

        {isIslamicStudiesProgram(app) ? (
          <>
            <Section title="Islamic Studies" spaced />
            {app.tajwidLevel !== null ? <Detail label="Tajwid Level" value={app.tajwidLevel} /> : null}
            {app.quranMemorization !== null ? <Detail label="Quran Memorization" value={app.quranMemorization} /> : null}
            {app.arabicProficiency !== null ? <Detail label="Arabic Proficiency" value={app.arabicProficiency} /> : null}
          </>
        ) : null}

        <Section title="Experience & Commitment" spaced />
        <Detail label="Time Discipline" value={app.timeDiscipline} />
        <Detail label="Schedule Balance" value={app.scheduleBalance} />
        <Detail label="Electricity Access" value={app.electricityAccess} />
        <Detail label="Teaching Comfort" value={app.teachingComfort} />
        <Detail label="Start Date" value={app.availabilityStart} />

        <Section title="Technical" spaced />
        <Detail label="Device" value={app.teachingDevice} />
        <Detail label="Internet" value={app.internetAccess} />

        <Section title="Motivation" spaced />
        <div className="whitespace-pre-wrap rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-sm">{app.interestReason}</div>

        <footer className="mt-6 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-[#8B5CF6] hover:bg-[#F3F4F6]">
            {tr("Close")}
          </button>
        </footer>
      </section>
    </div>
  );
}

function Section({ title, spaced = false }: { title: string; spaced?: boolean }) {
  return <h3 className={`pb-3 text-base font-bold text-[#8B5CF6] ${spaced ? "pt-5" : "pt-1"}`}>{tr(title)}</h3>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 pb-3 text-sm sm:grid-cols-[160px_1fr]">
      <div className="font-semibold text-[#6B7280]">{tr(label)}</div>
      <div className="whitespace-pre-wrap break-words text-[#111827]">{value}</div>
    </div>
  );
}

function AccessPrompt({ access }: { access: Access }) {
  const checking = access === "checking";
  const title = checking
    ? tr("Checking admin access")
    : access === "signedOut"
      ? tr("Admin sign-in required")
      : access === "notMoved"
        ? tr("Teacher Applicants")
        : tr("Access Restricted");
  const body = checking
    ? tr("Please wait while we verify your dashboard permissions.")
    : access === "signedOut"
      ? tr("Sign in with an administrator account before managing teacher applicants.")
      : access === "notMoved"
        ? tr("Open Teacher Applicants from the dashboard menu.")
        : tr("Your signed-in account does not have administrator permissions for this module.");
  return (
    <main className="grid min-h-screen place-items-center bg-[#F8FAFC] px-5 text-[#0F172A]">
      <section className="w-full max-w-md rounded-2xl border border-black/10 bg-white px-6 py-10 text-center shadow-sm">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#EDE9FE] text-[#8B5CF6]">
          {checking ? <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#C4B5FD] border-t-[#8B5CF6]" /> : <Lock size={24} />}
        </div>
        <h1 className="mt-4 text-xl font-bold">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-[#64748B]">{body}</p>
      </section>
    </main>
  );
}
