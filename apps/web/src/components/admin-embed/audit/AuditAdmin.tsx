"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Pencil,
  RefreshCw,
  School,
  Search,
  ShieldCheck,
  Sheet,
  Users,
  Wallet,
  X,
  Zap,
  PanelRight,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { tr } from "@/lib/i18n";
import {
  auditDateLabel,
  auditDepartment,
  auditMonthIsOver,
  auditsBehindTheirMonth,
  filterAudits,
  headerStats,
  monthDayLabel,
  monthLongLabel,
  monthShortLabel,
  pageCount,
  pageOf,
  periodLabel,
  periodMonths,
  statusBadge,
  teacherAuditsCsv,
  totalPaymentLabel,
  unauditedTeachers,
  addMonthsYm,
  ymOf,
  type PeriodMode,
  type SortColumn,
  type TeacherAudit,
} from "@/lib/adminAudit";
import { fixed } from "@/lib/adminAuditPay";
import { loadLatestPayCheck, loadTeacherAudits, loadTeacherSearchData, periodYearMonths } from "@/lib/adminAuditData";
import { AccessPrompt } from "../AccessPrompt";
import { SnackView, useSnack } from "../ui";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { AuditDetail } from "./AuditDetail";
import { askFlutter, downloadCsv, hasFlutterFrame, useFlutterEvents } from "./bridge";
import { LeaderAudits } from "./LeaderAudits";

/** Audits (AdminAuditScreen, dashboard case 19) inside the Flutter dashboard. */
export function AuditAdmin() {
  const { access } = useEmbeddedAdmin("audit");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("Audit Management")} />;
  return <Audits />;
}

type Period = { mode: PeriodMode; start: string; end: string };

function initialParams() {
  const search = new URLSearchParams(window.location.search);
  const month = search.get("month");
  const now = ymOf(new Date());
  return {
    teacherId: search.get("teacher") || null,
    month: month && /^\d{4}-\d{2}$/.test(month) ? month : now,
    back: search.get("back") === "1",
  };
}

function Audits() {
  const [init] = useState(initialParams);
  const [view, setView] = useState<"teachers" | "admins">("teachers");
  const [period, setPeriod] = useState<Period>({ mode: "one_month", start: init.month, end: init.month });
  const [months, setMonths] = useState<string[]>([init.month]);
  const [audits, setAudits] = useState<TeacherAudit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [searchData, setSearchData] = useState<Record<string, Record<string, unknown>>>({});
  const [search, setSearch] = useState("");
  const [teacherId, setTeacherId] = useState<string | null>(init.teacherId);
  const [sort, setSort] = useState<{ column: SortColumn | null; ascending: boolean }>({ column: null, ascending: true });
  const [page, setPage] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [leaderReload, setLeaderReload] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [payCheck, setPayCheck] = useState<Record<string, unknown> | null>(null);
  const { snack, say } = useSnack();

  const load = useCallback(async (p: Period) => {
    setFailed(false);
    try {
      const ms = await periodYearMonths(p.mode, p.start, p.end);
      const list = await loadTeacherAudits(ms);
      setMonths(ms);
      setAudits(list);
      loadTeacherSearchData(list.map((a) => a.teacherId))
        .then(setSearchData)
        .catch(() => undefined);
    } catch {
      setAudits([]);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load(period);
  }, [load, period, reloadKey]);

  useEffect(() => {
    let live = true;
    void loadLatestPayCheck().then((report) => {
      if (live) setPayCheck(report);
    });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  useFlutterEvents(
    useCallback((event) => {
      if (event.type === "generating") setGenerating(event.value);
      else if (event.type === "reload") setReloadKey((k) => k + 1);
      else if (event.type === "reloadLeaders") setLeaderReload((k) => k + 1);
    }, []),
  );

  const filtered = useMemo(
    () => filterAudits(audits ?? [], { teacherId, status: "all", tier: "all", search, sortColumn: sort.column, sortAscending: sort.ascending }, searchData),
    [audits, teacherId, search, sort, searchData],
  );
  const pages = pageCount(filtered.length);
  const shown = pageOf(filtered, page);
  const stats = useMemo(() => headerStats(audits ?? []), [audits]);
  const flutter = hasFlutterFrame();
  const allTime = period.mode === "all_time";

  // A finished month whose audits are missing classes: worked out before the
  // month ended, or never made for a teacher who clocked in.
  const oneFinishedMonth = period.mode === "one_month" && auditMonthIsOver(period.start);
  const behind = useMemo(() => (oneFinishedMonth ? auditsBehindTheirMonth(audits ?? []) : []), [oneFinishedMonth, audits]);
  const unaudited = useMemo(
    () => (oneFinishedMonth && audits !== null ? unauditedTeachers(payCheck, period.start, new Set(audits.map((a) => a.teacherId))) : []),
    [oneFinishedMonth, audits, payCheck, period.start],
  );

  const exportCsv = () => {
    try {
      say(tr("Generating CSV"));
      downloadCsv(teacherAuditsCsv(filtered), `teacher_audits_${period.start}.csv`);
      say(tr("CSV exported"), "ok");
    } catch {
      say(tr("Could not export the CSV."), "error");
    }
  };

  const toggleSort = (column: SortColumn) =>
    setSort((s) => (s.column === column ? { column, ascending: !s.ascending } : { column, ascending: true }));

  const teacherChipName = teacherId ? ((audits ?? []).find((a) => a.teacherId === teacherId)?.teacherName ?? teacherId) : null;
  const detail = detailId ? (audits ?? []).find((a) => a.id === detailId) ?? null : null;

  return (
    <main className="flex h-screen flex-col bg-[#F3F3F3] text-[#1F2937]">
      <header className="border-b border-[#E5E5E5] bg-white px-6 py-4">
        <div className="flex flex-wrap items-center gap-3">
          {init.back ? (
            <button type="button" onClick={() => askFlutter({ type: "close" })} aria-label={tr("Back")} className="rounded-md p-1 hover:bg-[#F1F5F9]">
              <ArrowLeft size={20} />
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold">{tr("Audit Management")}</h1>
            {view === "teachers" ? <p className="truncate text-[13px] text-[#6B7280]">{tr("Manage Teacher Performance And Payments")}</p> : null}
          </div>
          <div className="inline-flex overflow-hidden rounded-full border border-[#CBD5E1] text-xs" role="radiogroup">
            {(["teachers", "admins"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                onClick={() => setView(v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${view === v ? "bg-[#DBEAFE] font-semibold text-[#1E3A8A]" : "bg-white text-[#475569] hover:bg-[#F8FAFC]"}`}
              >
                {v === "teachers" ? <School size={16} aria-hidden /> : <ShieldCheck size={16} aria-hidden />}
                {v === "teachers" ? tr("Teachers") : tr("Admins")}
              </button>
            ))}
          </div>
          <HeaderButton icon={<Calendar size={16} aria-hidden />} label={periodLabel(period.mode, period.start, period.end, tr("All time"))} onClick={() => setPeriodOpen(true)} />
          <HeaderButton
            icon={<RefreshCw size={16} aria-hidden />}
            label={tr("Refresh")}
            onClick={() => {
              setReloadKey((k) => k + 1);
              if (view === "admins") setLeaderReload((k) => k + 1);
            }}
          />
        </div>
        {view === "teachers" && audits && audits.length > 0 ? (
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat icon={<Users size={18} />} label={tr("Teachers")} value={String(stats.teachers)} />
            <Stat icon={<BarChart3 size={18} />} label={tr("Avg Score")} value={`${fixed(stats.avgScore, 1)}%`} />
            <Stat icon={<Wallet size={18} />} label={tr("Total Payment")} value={totalPaymentLabel(stats.totalPayment)} />
            <Stat icon={<FileText size={18} />} label={tr("Pending")} value={String(stats.pending)} badge={stats.pending > 0} />
          </div>
        ) : null}
      </header>

      {view === "admins" ? (
        <LeaderAudits yearMonth={period.start} reloadKey={leaderReload} generating={generating} say={say} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E5E5] bg-white px-6 py-3">
            <label className="flex h-10 min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-[#D1D5DB] bg-white px-3">
              <Search size={20} className="text-[#9CA3AF]" aria-hidden />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder={tr("Search by name, email, phone, or ID")}
                aria-label={tr("Search by name, email, phone, or ID")}
                className="h-full flex-1 bg-transparent text-sm outline-none"
              />
            </label>
            {teacherChipName ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#93C5FD] bg-[#EFF6FF] px-3 py-1 text-xs font-medium">
                {teacherChipName}
                <button type="button" onClick={() => setTeacherId(null)} aria-label={tr("Clear")} className="rounded-full p-0.5 hover:bg-[#DBEAFE]">
                  <X size={14} />
                </button>
              </span>
            ) : null}
            <ActionButton
              color="#0078D4"
              icon={<PanelRight size={18} aria-hidden />}
              label={tr("Review Mode")}
              disabled={filtered.length === 0 || !flutter}
              onClick={() => askFlutter({ type: "reviewMode", auditIds: filtered.map((a) => a.id), months, allTime })}
            />
            <ActionButton color="#4B5563" icon={<Download size={18} aria-hidden />} label="CSV" onClick={exportCsv} />
            <ActionButton
              color="#217346"
              icon={<Sheet size={18} aria-hidden />}
              label={tr("Export")}
              disabled={!flutter}
              onClick={() => askFlutter({ type: "exportExcel", auditIds: filtered.map((a) => a.id), months, allTime, yearMonth: period.start })}
            />
          </div>
          <section className="min-h-0 flex-1 overflow-auto px-6 py-4">
            {audits !== null && !failed && (behind.length > 0 || unaudited.length > 0) ? (
              <div role="status" className="mb-4 flex flex-wrap items-start gap-3 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#78350F]">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#D97706]" aria-hidden />
                <div className="min-w-[240px] flex-1 space-y-1">
                  {behind.length > 0 ? (
                    <p>
                      {tr("{count} audit(s) were last calculated before {month} ended, so the last classes of the month are not counted in them.", {
                        count: behind.length,
                        month: monthLongLabel(period.start),
                      })}
                    </p>
                  ) : null}
                  {unaudited.length > 0 ? (
                    <p>
                      {tr("{count} teacher(s) clocked in during {month} and have no audit: {names}.", {
                        count: unaudited.length,
                        month: monthLongLabel(period.start),
                        names: unaudited.map((t) => `${t.name} (${fixed(t.hours, 1)} h)`).join(", "),
                      })}
                    </p>
                  ) : null}
                  <p className="text-xs text-[#92400E]">{tr("Updating keeps every evaluation, adjustment and review as it is.")}</p>
                </div>
                <button
                  type="button"
                  disabled={generating || !flutter}
                  onClick={() =>
                    askFlutter({
                      type: "refreshTeachers",
                      yearMonth: period.start,
                      teacherIds: [...new Set([...behind.map((a) => a.teacherId), ...unaudited.map((t) => t.teacherId)])],
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-[#B45309] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {generating ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <RefreshCw size={16} aria-hidden />}
                  {generating ? tr("Updating...") : tr("Update these audits")}
                </button>
              </div>
            ) : null}
            {audits === null ? (
              <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
                <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#0078D4]" />
              </div>
            ) : failed ? (
              <p className="p-6 text-center text-sm text-[#B91C1C]">{tr("Audits could not be loaded.")}</p>
            ) : filtered.length === 0 ? (
              <EmptyAudits canGenerate={flutter && !generating} onGenerate={() => askFlutter({ type: "generateTeachers", yearMonth: period.start })} />
            ) : (
              <div className="overflow-hidden rounded-lg border border-[#E5E5E5] bg-white">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-[#6B7280]">
                    <tr>
                      <SortHeader label={tr("Teacher Profile")} column="name" sort={sort} onSort={toggleSort} />
                      <th className="px-4 py-3">{tr("Department")}</th>
                      <SortHeader label={tr("Audit Date")} column="date" sort={sort} onSort={toggleSort} />
                      <SortHeader label={tr("Score")} column="score" sort={sort} onSort={toggleSort} />
                      <th className="px-4 py-3">{tr("Status")}</th>
                      <th className="px-4 py-3">{tr("Actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((a) => (
                      <AuditRow key={a.id} audit={a} flutter={flutter} onView={() => setDetailId(a.id)} />
                    ))}
                  </tbody>
                </table>
                <div className="flex items-center justify-between border-t border-[#E5E5E5] px-4 py-3 text-sm text-[#6B7280]">
                  <span>
                    {tr("Showing {start}–{end} of {total}", {
                      start: page * 10 + 1,
                      end: Math.min((page + 1) * 10, filtered.length),
                      total: filtered.length,
                    })}
                  </span>
                  <div className="flex gap-2">
                    <PageButton label={tr("Previous")} disabled={page <= 0} onClick={() => setPage((p) => p - 1)} />
                    <PageButton label={tr("Next")} disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} />
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <div className="flex items-center justify-end gap-2 border-t border-[#E5E5E5] bg-[#1F2937] px-6 py-2.5">
        <button
          type="button"
          disabled={generating || !flutter}
          onClick={() => askFlutter({ type: view === "admins" ? "generateLeaders" : "generateTeachers", yearMonth: period.start })}
          className="inline-flex items-center gap-2 rounded-lg bg-[#0078D4] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {generating ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Zap size={16} className="text-yellow-200" aria-hidden />}
          {generating ? tr("Generating...") : tr("Generate Audits")}
        </button>
      </div>

      {periodOpen ? (
        <PeriodDialog
          value={period}
          onClose={() => setPeriodOpen(false)}
          onApply={(p) => {
            setPeriodOpen(false);
            setAudits(null);
            setPage(0);
            setPeriod(p);
            setLeaderReload((k) => k + 1);
          }}
        />
      ) : null}
      {detail ? <AuditDetail audit={detail} flutter={flutter} onClose={() => setDetailId(null)} say={say} /> : null}
      <SnackView snack={snack} />
    </main>
  );
}

function HeaderButton({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E5E5] bg-white px-3 py-1.5 text-sm font-medium hover:bg-[#F8FAFC]">
      {icon}
      {label}
    </button>
  );
}

function Stat({ icon, label, value, badge = false }: { icon: React.ReactNode; label: string; value: string; badge?: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] px-4 py-3">
      <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#EFF6FF] text-[#0078D4]">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs text-[#6B7280]">{label}</p>
        <p className="flex items-center gap-1.5 text-lg font-semibold">
          {value}
          {badge ? <span className="grid h-4 w-4 place-items-center rounded-full bg-[#F59E0B] text-[10px] font-bold text-white">!</span> : null}
        </p>
      </div>
    </div>
  );
}

function ActionButton({ color, icon, label, onClick, disabled = false }: { color: string; icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{ backgroundColor: color }}
      className="inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-white disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  );
}

function SortHeader({ label, column, sort, onSort }: { label: string; column: SortColumn; sort: { column: SortColumn | null; ascending: boolean }; onSort: (c: SortColumn) => void }) {
  const active = sort.column === column;
  return (
    <th className="px-4 py-3" aria-sort={active ? (sort.ascending ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(column)} className="inline-flex items-center gap-1 uppercase hover:text-[#111827]">
        {label}
        {active ? sort.ascending ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden /> : null}
      </button>
    </th>
  );
}

function PageButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="rounded-md border border-[#E5E5E5] px-3 py-1.5 font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-40">
      {label}
    </button>
  );
}

const tierColor = (tier: string): string =>
  tier === "excellent" ? "#10B981" : tier === "good" ? "#3B82F6" : tier === "needsImprovement" ? "#F59E0B" : "#EF4444";

function AuditRow({ audit, flutter, onView }: { audit: TeacherAudit; flutter: boolean; onView: () => void }) {
  const badge = statusBadge(audit.status);
  const dispute = audit.reviewChain?.teacherDispute ?? null;
  const disputePending = dispute?.status === "pending";
  const score = Math.max(0, Math.min(100, audit.overallScore));
  const generatedUpTo = audit.metricsComputedAt ?? audit.lastUpdated ?? new Date();
  return (
    <tr className="border-t border-[#F3F4F6] hover:bg-[#FAFAFA]">
      <td className="px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#E5E7EB] font-semibold text-[#374151]">
            {audit.teacherName ? audit.teacherName[0].toUpperCase() : "?"}
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold text-[#111827]">{audit.teacherName}</p>
            <p className="truncate text-xs text-[#6B7280]">{audit.teacherEmail}</p>
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-[#374151]">{auditDepartment(audit)}</td>
      <td className="px-4 py-3">
        <p className="text-[#374151]">{auditDateLabel(audit.yearMonth)}</p>
        <p className="text-xs text-[#9CA3AF]">{tr("Generated up to: {date}", { date: monthDayLabel(generatedUpTo) })}</p>
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#E5E7EB]">
            <div className="h-full rounded-full" style={{ width: `${score}%`, backgroundColor: tierColor(audit.performanceTier) }} />
          </div>
          <span className="font-semibold">{fixed(audit.overallScore, 1)}</span>
        </div>
      </td>
      <td className="px-4 py-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: badge.color }}>
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: badge.color }} />
          {tr(badge.label)}
        </span>
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <IconAction label={tr("View Audit Details")} onClick={onView}>
            <Eye size={18} />
          </IconAction>
          <IconAction label={tr("View Submissions")} disabled={!flutter} onClick={() => askFlutter({ type: "openSubmissions", teacherId: audit.teacherId, yearMonth: audit.yearMonth })}>
            <FileText size={18} />
          </IconAction>
          {audit.status === "coachSubmitted" ? (
            <>
              <SmallButton label={tr("Review")} disabled={!flutter} onClick={() => askFlutter({ type: "review", auditId: audit.id })} />
              <IconAction label={tr("Edit Evaluation")} disabled={!flutter} onClick={() => askFlutter({ type: "editEvaluation", auditId: audit.id })}>
                <Pencil size={18} />
              </IconAction>
            </>
          ) : audit.status === "completed" ? (
            <IconAction label={tr("Edit Evaluation")} disabled={!flutter} onClick={() => askFlutter({ type: "editEvaluation", auditId: audit.id })}>
              <Pencil size={18} />
            </IconAction>
          ) : audit.status === "disputed" ? (
            <SmallButton
              label={disputePending ? tr("Resolve dispute") : tr("View dispute")}
              disabled={!flutter}
              onClick={() => askFlutter({ type: "dispute", auditId: audit.id, readOnly: !disputePending })}
            />
          ) : null}
        </div>
      </td>
    </tr>
  );
}

function IconAction({ label, onClick, children, disabled = false }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className="rounded p-1 text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-40">
      {children}
    </button>
  );
}

function SmallButton({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="rounded-md bg-[#0078D4] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
      {label}
    </button>
  );
}

function EmptyAudits({ onGenerate, canGenerate }: { onGenerate: () => void; canGenerate: boolean }) {
  return (
    <div className="grid h-full place-items-center">
      <div className="text-center">
        <CheckCircle2 size={40} className="mx-auto text-[#CBD5E1]" aria-hidden />
        <p className="mt-3 text-base font-semibold text-[#374151]">{tr("No Audits Found")}</p>
        <p className="mt-1 text-sm text-[#6B7280]">{tr("Try changing the month or generating audits")}</p>
        <button type="button" disabled={!canGenerate} onClick={onGenerate} className="mt-4 rounded-full border border-[#0078D4] px-4 py-1.5 text-sm text-[#0078D4] disabled:opacity-50">
          {tr("Generate Now")}
        </button>
      </div>
    </div>
  );
}

function PeriodDialog({ value, onClose, onApply }: { value: Period; onClose: () => void; onApply: (p: Period) => void }) {
  const months = useMemo(() => periodMonths(new Date()), []);
  const [mode, setMode] = useState<PeriodMode>(value.mode);
  const [start, setStart] = useState(value.start);
  const [end, setEnd] = useState(value.end);
  const modes: Array<[PeriodMode, string]> = [
    ["one_month", tr("One month")],
    ["two_months", tr("Two months")],
    ["custom", tr("Custom range")],
    ["all_time", tr("All time")],
  ];
  const apply = () => {
    if (mode === "one_month") onApply({ mode, start, end: start });
    else onApply({ mode, start, end });
  };
  const item = (selected: boolean, enabled = true) =>
    `flex w-full items-center justify-between rounded-lg px-4 py-2.5 text-left text-sm ${selected ? "border-[1.5px] border-[#0078D4] bg-[#0078D4]/10 font-semibold text-[#0078D4]" : enabled ? "text-[#1F2937] hover:bg-[#F8FAFC]" : "cursor-default text-[#9CA3AF]"}`;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30" role="dialog" aria-modal="true" aria-label={tr("Select Period")} onClick={onClose}>
      <div className="flex max-h-[520px] w-[380px] flex-col rounded-xl border border-[#E5E5E5] bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4">
          <h2 className="text-base font-semibold">{tr("Select Period")}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="rounded-md p-1 hover:bg-[#F1F5F9]">
            <X size={18} />
          </button>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5 border-t border-[#E5E5E5] px-3 pt-2">
          {modes.map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                if (m === "two_months") setEnd(addMonthsYm(start, 1));
              }}
              className={`whitespace-nowrap rounded-lg px-2.5 py-2 text-xs ${mode === m ? "border-[1.5px] border-[#0078D4] bg-[#0078D4]/15 font-semibold text-[#0078D4]" : "bg-[#F3F4F6] text-[#6B7280]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {mode === "one_month"
            ? months.map((m) => (
                <button key={m} type="button" className={item(m === start)} onClick={() => setStart(m)}>
                  {monthLongLabel(m)}
                  {m === start ? <CheckCircle2 size={18} aria-hidden /> : null}
                </button>
              ))
            : null}
          {mode === "two_months" ? (
            <>
              <p className="px-2 pb-1 text-xs text-[#6B7280]">{tr("Start month")}</p>
              {months.slice(0, months.length - 1).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={item(m === start)}
                  onClick={() => {
                    setStart(m);
                    setEnd(addMonthsYm(m, 1));
                  }}
                >
                  {`${monthShortLabel(m)} – ${monthShortLabel(addMonthsYm(m, 1))}`}
                  {m === start ? <CheckCircle2 size={18} aria-hidden /> : null}
                </button>
              ))}
            </>
          ) : null}
          {mode === "custom" ? (
            <>
              <p className="px-2 pb-1 text-xs text-[#6B7280]">{tr("Start month")}</p>
              <div className="h-[120px] overflow-y-auto">
                {months.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={item(m === start)}
                    onClick={() => {
                      setStart(m);
                      if (end < m) setEnd(m);
                    }}
                  >
                    {monthLongLabel(m)}
                  </button>
                ))}
              </div>
              <p className="px-2 pb-1 pt-2 text-xs text-[#6B7280]">{tr("End month")}</p>
              <div className="h-[120px] overflow-y-auto">
                {months.map((m) => {
                  const ok = m >= start;
                  return (
                    <button key={m} type="button" disabled={!ok} className={item(m === end, ok)} onClick={() => setEnd(m)}>
                      {monthLongLabel(m)}
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 p-3">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm font-medium text-[#0078D4] hover:bg-[#EFF6FF]">
            {tr("Cancel")}
          </button>
          <button type="button" onClick={apply} className="rounded-md bg-[#0078D4] px-4 py-2 text-sm font-semibold text-white">
            {tr("Apply")}
          </button>
        </div>
      </div>
    </div>
  );
}
