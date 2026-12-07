"use client";

import { CalendarRange, CheckSquare, CircleCheck, CircleX, CloudOff, Clock, Download, Eye, GraduationCap, MoreHorizontal, Pencil, RefreshCw, Search, SlidersHorizontal, Users, X, ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "@/lib/i18n";
import { useEscape } from "@/components/admin-submissions/ui";
import { downloadWorkbook } from "@/lib/xlsx";
import {
  EXPORT_HEADERS,
  INITIAL_FILTERS,
  STATUS_FILTERS,
  applyFilters,
  approveUpdate,
  approveWithEditUpdate,
  auditYearMonth,
  bulkApproveUpdate,
  calculatePayment,
  dateRangeSummary,
  exportFileBase,
  exportRows,
  formatEditedAt,
  formatMonDd,
  formatMonDdYyyy,
  groupCounts,
  hasPendingEdit,
  isTimesheetComplete,
  money,
  paymentTotal,
  pendingTriState,
  presetDateRange,
  previewText,
  reconcileSelection,
  revertUpdate,
  selectedWritable,
  sourceLabel,
  statusCounts,
  teacherIdForName,
  teachersInGroup,
  toCsv,
  visiblePendingIds,
  type DatePreset,
  type FilterState,
  type StatusFilter,
  type TimesheetGroup,
  type TimesheetRow,
} from "@/lib/adminTimesheets";
import { SENTINELS, commitTimesheetUpdates, fetchAuditMonthHours, listenTimesheetRows, rejectTimesheet, rejectTimesheets, updateTimesheet } from "@/lib/adminTimesheetsData";
import { AccessPrompt } from "../AccessPrompt";
import { SnackView, useSnack } from "../ui";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import {
  ApprovalDialog,
  BulkApprovalDialog,
  BulkEditWarningDialog,
  ConsolidatedApproveDialog,
  ConsolidatedDetailsDialog,
  DateRangeDialog,
  EditApprovalDialog,
  EditRejectionDialog,
  ExportDialog,
  OriginalComparison,
  ReasonDialog,
  StatusChip,
  useDialogs,
} from "./dialogs";

/** Timesheet Review (AdminTimesheetReview) inside the Flutter dashboard. */
export function TimesheetReviewAdmin() {
  const { access } = useEmbeddedAdmin("timesheetReview");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("Timesheet Review")} />;
  return <TimesheetReview />;
}

/** No first results within this window: offer a retry instead of spinning. */
const STUCK_AFTER_MS = 12_000;

type SortKey = "teacher" | "date" | "student" | "hours" | "payment" | "source" | "status";
type Sort = { key: SortKey; asc: boolean } | null;

const STATUS_CHIP_LABEL: Record<StatusFilter, string> = { All: "All", Pending: "Pending", Approved: "Approved", Rejected: "Rejected", Draft: "Draft" };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function TimesheetReview() {
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [session, setSession] = useState(0);
  const [rows, setRows] = useState<TimesheetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [stuck, setStuck] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [auditHours, setAuditHours] = useState("—");
  const [sort, setSort] = useState<Sort>(null);
  const { snack, say } = useSnack();
  const { dialog, ask } = useDialogs();

  // The list: every timesheet of the selected status, kept live.
  useEffect(() => {
    let delivered = false;
    setLoading(true);
    setStuck(false);
    const watchdog = window.setTimeout(() => {
      if (!delivered) setStuck(true);
    }, STUCK_AFTER_MS);
    const stop = listenTimesheetRows(
      filters.statusFilter,
      (next) => {
        delivered = true;
        setRows(next);
        setLoading(false);
        setStuck(false);
      },
      () => {
        setStuck(true);
      },
    );
    return () => {
      window.clearTimeout(watchdog);
      stop();
    };
  }, [filters.statusFilter, session]);

  const visible = useMemo(() => applyFilters(rows, filters), [rows, filters]);

  // Rows that leave the view leave the selection (TimesheetReviewViewModel.rebuildFilteredView).
  useEffect(() => {
    setSelection((prev) => {
      const next = reconcileSelection(prev, visible);
      return next.size === prev.size ? prev : next;
    });
  }, [visible]);

  // "Audit hours (month)": the filtered teacher's frozen audit total for the month.
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      const teacherId = teacherIdForName(rows, filters.teacherFilter);
      if (!teacherId) {
        setAuditHours("—");
        return;
      }
      setAuditHours(await fetchAuditMonthHours(teacherId, auditYearMonth(filters, visible, rows)));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [rows, filters, visible]);

  const patch = useCallback((change: Partial<FilterState>, clearSelection = false) => {
    setFilters((f) => ({ ...f, ...change }));
    if (clearSelection) setSelection(new Set());
  }, []);

  const sorted = useMemo(() => {
    if (!sort) return visible;
    const value = (r: TimesheetRow): string | number => {
      switch (sort.key) {
        case "teacher":
          return r.teacherName;
        case "date":
          return r.date;
        case "student":
          return r.subject;
        case "hours":
          return r.totalHours;
        case "payment":
          return calculatePayment(r);
        case "source":
          return r.source ?? "manual";
        case "status":
          return r.status;
      }
    };
    return [...visible].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
      return sort.asc ? c : -c;
    });
  }, [visible, sort]);

  const writable = useMemo(() => selectedWritable(visible, selection), [visible, selection]);
  const tri = pendingTriState(visible, selection);
  const pendingIds = visiblePendingIds(visible);
  const counts = statusCounts(rows, filters.group);
  const groups = groupCounts(rows);
  const leaders = filters.group === "leaders";

  const drawerRow = useMemo(() => {
    if (!drawerId) return null;
    for (const r of visible) {
      if (r.documentId === drawerId) return r;
      const child = r.childEntries?.find((c) => c.documentId === drawerId);
      if (child) return child;
    }
    return null;
  }, [drawerId, visible]);

  /* ------------------------------------------------------- actions -- */

  const approve = useCallback(
    async (row: TimesheetRow): Promise<void> => {
      if (row.isConsolidated && row.childEntries) {
        const ok = await ask<boolean>((done) => <ConsolidatedApproveDialog row={row} done={done} />);
        if (ok) for (const child of row.childEntries) await approve(child);
        return;
      }
      if (hasPendingEdit(row)) {
        const accept = row.originalData ? await ask<boolean>((done) => <EditApprovalDialog row={row} done={done} />) : true;
        if (!accept) return;
        const payment = calculatePayment(row);
        if (!(await ask<boolean>((done) => <ApprovalDialog row={row} payment={payment} done={done} />))) return;
        try {
          await updateTimesheet(row.documentId, approveWithEditUpdate(row, payment, SENTINELS));
          say(
            isTimesheetComplete(row)
              ? tr("Timesheet and edit approved successfully! Payment: {amount}", { amount: money(payment) })
              : tr("Edit approved. Timesheet remains pending (incomplete). Payment: {amount}", { amount: money(payment) }),
            "ok",
          );
        } catch (e) {
          say(tr("Error approving timesheet: {error}", { error: errorText(e) }), "error");
        }
        return;
      }
      const payment = calculatePayment(row);
      if (!(await ask<boolean>((done) => <ApprovalDialog row={row} payment={payment} done={done} />))) return;
      try {
        await updateTimesheet(row.documentId, approveUpdate(payment, SENTINELS));
        say(tr("Timesheet approved successfully! Payment: {amount}", { amount: money(payment) }), "ok");
      } catch (e) {
        say(tr("Error approving timesheet: {error}", { error: errorText(e) }), "error");
      }
    },
    [ask, say],
  );

  const askReason = useCallback(
    () => ask<string | null>((done) => <ReasonDialog title={tr("Reject timesheet")} message={tr("Please provide a reason for rejection.")} confirmLabel={tr("Reject")} done={done} />),
    [ask],
  );

  const rejectWithReason = useCallback(
    async (row: TimesheetRow, reason: string) => {
      try {
        const { editDeclined } = await rejectTimesheet(row, reason);
        say(editDeclined ? tr("Edit declined — timesheet restored to values before the teacher edit.") : tr("Timesheet rejected with feedback sent to user"), "ok");
      } catch (e) {
        say(tr("Error rejecting timesheet: {error}", { error: errorText(e) }), "error");
      }
    },
    [say],
  );

  const revert = useCallback(
    async (row: TimesheetRow) => {
      if (!row.originalData) {
        say(tr("Cannot revert: Original data not found"), "error");
        return;
      }
      try {
        await updateTimesheet(row.documentId, revertUpdate(row.originalData, SENTINELS));
        say(tr("Timesheet reverted to original data"), "ok");
      } catch (e) {
        say(tr("Error reverting timesheet: {error}", { error: errorText(e) }), "error");
      }
    },
    [say],
  );

  const reject = useCallback(
    async (row: TimesheetRow) => {
      if (row.isConsolidated && row.childEntries) {
        const reason = await askReason();
        if (reason === null) return;
        const byDoc = new Map<string, TimesheetRow>();
        for (const c of row.childEntries) if (c.documentId) byDoc.set(c.documentId, c);
        const children = [...byDoc.values()];
        if (!children.length) {
          say(tr("Cannot reject: no underlying timesheet document ids for sessions."), "error");
          return;
        }
        try {
          await rejectTimesheets(children, reason);
          say(tr("Rejected {count} session(s) for this shift.", { count: children.length }), "ok");
        } catch (e) {
          say(tr("Error rejecting timesheets: {error}", { error: errorText(e) }), "error");
        }
        return;
      }
      if (hasPendingEdit(row)) {
        const choice = await ask<"revert" | "reject" | null>((done) => <EditRejectionDialog done={done} />);
        if (choice === null) return;
        if (choice === "revert") {
          await revert(row);
          return;
        }
      }
      const reason = await askReason();
      if (reason === null) return;
      await rejectWithReason(row, reason);
    },
    [ask, askReason, rejectWithReason, revert, say],
  );

  const bulkApprove = useCallback(async () => {
    const list = selectedWritable(visible, selection);
    if (!list.length) return;
    const edited = list.filter(hasPendingEdit);
    if (edited.length && !(await ask<boolean>((done) => <BulkEditWarningDialog rows={edited} done={done} />))) return;
    if (!(await ask<boolean>((done) => <BulkApprovalDialog rows={list} done={done} />))) return;
    try {
      let total = 0;
      const updates = list.map((row) => {
        const payment = calculatePayment(row);
        total += payment;
        return { id: row.documentId, data: bulkApproveUpdate(row, payment, SENTINELS) };
      });
      await commitTimesheetUpdates(updates);
      say(tr("Approved {count} timesheets. Total payment: {amount}", { count: list.length, amount: money(total) }), "ok");
      setSelection(new Set());
    } catch (e) {
      say(tr("Error approving timesheets: {error}", { error: errorText(e) }), "error");
    }
  }, [ask, say, selection, visible]);

  const bulkReject = useCallback(async () => {
    const list = selectedWritable(visible, selection);
    if (!list.length) return;
    const reason = await ask<string | null>((done) => (
      <ReasonDialog
        title={tr("Bulk reject timesheets")}
        message={list.length === 1 ? tr("You are about to reject 1 timesheet.") : tr("You are about to reject {count} timesheets.", { count: list.length })}
        confirmLabel={tr("Reject All")}
        done={done}
      />
    ));
    if (reason === null) return;
    try {
      await rejectTimesheets(list, reason);
      say(tr("Rejected {count} timesheets with feedback", { count: list.length }), "ok");
      setSelection(new Set());
    } catch (e) {
      say(tr("Error rejecting timesheets: {error}", { error: errorText(e) }), "error");
    }
  }, [ask, say, selection, visible]);

  const viewDetails = useCallback(
    async (row: TimesheetRow) => {
      if (row.isConsolidated && row.childEntries) {
        const child = await ask<TimesheetRow | null>((done) => <ConsolidatedDetailsDialog row={row} done={done} />);
        if (child) setDrawerId(child.documentId);
        return;
      }
      setDrawerId(row.documentId);
    },
    [ask],
  );

  const openExport = useCallback(async () => {
    setMenuOpen(false);
    if (!visible.length) {
      say(tr("No data to export"));
      return;
    }
    const format = await ask<"xlsx" | "csv" | null>((done) => <ExportDialog count={visible.length} done={done} />);
    if (!format) return;
    const headers = EXPORT_HEADERS.map((h) => tr(h));
    const data = exportRows(visible, tr);
    const base = exportFileBase(filters);
    if (format === "xlsx") {
      downloadWorkbook([{ name: tr("Detail"), headers, rows: data }], `${base}.xlsx`);
    } else {
      const blob = new Blob([toCsv(headers, data)], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${base}_table.csv`;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 1000);
    }
  }, [ask, filters, say, visible]);

  const selectAllPending = useCallback(() => {
    if (!pendingIds.length) {
      say(tr("No timesheets found"));
      return;
    }
    setSelection((prev) => new Set([...prev, ...pendingIds]));
  }, [pendingIds, say]);

  const toggleHeader = useCallback(() => {
    setSelection((prev) => {
      const next = new Set(prev);
      if (tri === false) pendingIds.forEach((id) => next.add(id));
      else pendingIds.forEach((id) => next.delete(id));
      return next;
    });
  }, [pendingIds, tri]);

  const applyPreset = (preset: DatePreset) => patch({ dateRange: presetDateRange(preset) });

  const pickRange = async () => {
    const range = await ask<{ start: Date; end: Date } | null>((done) => <DateRangeDialog initial={filters.dateRange} done={done} />);
    if (!range) return;
    const next = { ...filters, dateRange: range };
    patch({ dateRange: range });
    say(tr("Showing {count} timesheets from {start} - {end}", { count: applyFilters(rows, next).length, start: formatMonDd(range.start), end: formatMonDdYyyy(range.end) }));
  };

  const clearRange = () => {
    patch({ dateRange: null });
    say(tr("Date filter cleared"), "ok");
  };

  const setGroup = (group: TimesheetGroup) => {
    if (group === filters.group) return;
    patch({ group, teacherFilter: null }, true);
  };

  const setStatus = (status: StatusFilter) => patch({ statusFilter: status }, true);

  /* ---------------------------------------------------------- view -- */

  const showBulk = selection.size > 0 && !loading && visible.length > 0;

  return (
    <main className="flex h-screen flex-col bg-[#F9FAFB] text-[#111827]">
      <header className="border-b border-[#E5E7EB] bg-white px-3 pb-2 pt-2.5">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 text-xl font-bold text-black/85">{tr("Timesheet Review")}</h1>
          <button type="button" onClick={() => setFiltersOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium text-[#0386FF] hover:bg-[#EFF6FF]">
            <SlidersHorizontal size={18} aria-hidden />
            {tr("Filters")}
          </button>
          <button type="button" onClick={openExport} title={tr("Export")} aria-label={tr("Export")} className="grid h-10 w-10 place-items-center rounded-full bg-[#E0EFFF] text-[#0B5CAD] hover:bg-[#CFE5FF]">
            <Download size={20} />
          </button>
        </div>

        <div className="mt-2 inline-flex overflow-hidden rounded-full border border-[#CBD5E1]" role="radiogroup" aria-label={tr("Timesheet group")}>
          {(["teachers", "leaders"] as const).map((g) => {
            const on = filters.group === g;
            const Icon = g === "teachers" ? GraduationCap : Users;
            return (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setGroup(g)}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-[13px] font-semibold ${on ? "bg-[#DBEAFE] text-[#1E3A8A]" : "bg-white text-[#334155] hover:bg-[#F1F5F9]"} ${g === "leaders" ? "border-l border-[#CBD5E1]" : ""}`}
              >
                <Icon size={18} aria-hidden />
                {`${tr(g === "teachers" ? "Teachers" : "Leaders")} (${groups[g]})`}
              </button>
            );
          })}
        </div>

        <div className="mt-2 flex gap-1.5 overflow-x-auto" role="radiogroup" aria-label={tr("Status")}>
          {STATUS_FILTERS.map((s) => {
            const on = filters.statusFilter === s;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setStatus(s)}
                className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${on ? "border-[#0386FF] bg-[#0386FF] text-white" : "border-[#CBD5E1] bg-white text-[#0386FF] hover:bg-[#EFF6FF]"}`}
              >
                {`${tr(STATUS_CHIP_LABEL[s])} (${counts[s]})`}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-[#4B5563]">{tr("{count} shown", { count: visible.length })}</p>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex w-[220px] items-center gap-1.5 rounded-[10px] border border-[#D1D5DB] px-2 focus-within:border-[#0386FF]">
            <Search size={18} className="text-[#6B7280]" aria-hidden />
            <input
              value={filters.searchQuery}
              onChange={(e) => patch({ searchQuery: e.target.value })}
              placeholder={tr("Teacher, student, date, shift…")}
              aria-label={tr("Teacher, student, date, shift…")}
              className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <button type="button" onClick={selectAllPending} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[#0386FF] hover:bg-[#EFF6FF]">
            <CheckSquare size={16} aria-hidden />
            {tr("Select all pending (visible)")}
          </button>
        </div>

        <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              ["thisWeek", "This Week"],
              ["lastWeek", "Last week"],
              ["thisMonth", "This Month"],
            ] as const
          ).map(([preset, label]) => (
            <button key={preset} type="button" onClick={() => applyPreset(preset)} className="shrink-0 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9]">
              {tr(label)}
            </button>
          ))}
          <button type="button" onClick={pickRange} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-xs font-medium text-[#0386FF] hover:bg-[#EFF6FF]">
            <CalendarRange size={16} aria-hidden />
            {filters.dateRange ? dateRangeSummary(filters.dateRange) : tr("Date Range")}
          </button>
          {filters.dateRange ? (
            <button type="button" onClick={clearRange} title={tr("Clear Filter")} aria-label={tr("Clear Filter")} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]">
              <X size={18} />
            </button>
          ) : null}
        </div>
      </header>

      <section className="relative min-h-0 flex-1">
        {loading ? (
          stuck ? (
            <StuckBanner onRetry={() => setSession((n) => n + 1)} />
          ) : (
            <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
              <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#0386FF]" />
            </div>
          )
        ) : stuck ? (
          <StuckBanner onRetry={() => setSession((n) => n + 1)} />
        ) : visible.length === 0 ? (
          <div className="grid h-full place-items-center text-center">
            <div>
              <Clock size={64} className="mx-auto text-[#9CA3AF]" aria-hidden />
              <p className="mt-4 text-lg font-semibold text-[#4B5563]">{tr("No timesheets found")}</p>
              <p className="text-sm text-[#6B7280]">{tr("Try changing the filter or check back later.")}</p>
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 mx-2 mb-3 mt-1 flex flex-col overflow-hidden rounded-xl bg-white shadow-[0_2px_10px_rgba(0,0,0,0.05)] lg:ml-2 lg:mr-4">
            <div className="relative flex justify-end px-1 pt-1">
              <button type="button" onClick={() => setMenuOpen((v) => !v)} title={tr("More actions")} aria-label={tr("More actions")} aria-expanded={menuOpen} className="grid h-9 w-9 place-items-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6]">
                <MoreHorizontal size={20} />
              </button>
              {menuOpen ? (
                <div role="menu" className="absolute right-2 top-10 z-20 w-56 rounded-lg border border-[#E5E7EB] bg-white py-1 shadow-lg">
                  <button type="button" role="menuitem" onClick={openExport} className="block w-full px-4 py-2 text-left text-sm hover:bg-[#F3F4F6]">
                    {tr("Export…")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!pendingIds.length}
                    onClick={() => {
                      setMenuOpen(false);
                      setSelection((prev) => new Set([...prev, ...pendingIds]));
                    }}
                    className="block w-full px-4 py-2 text-left text-sm hover:bg-[#F3F4F6] disabled:text-[#9CA3AF] disabled:hover:bg-white"
                  >
                    {tr("Select all pending")}
                  </button>
                </div>
              ) : null}
            </div>
            <Grid
              rows={sorted}
              selection={selection}
              tri={tri}
              triEnabled={pendingIds.length > 0}
              onToggleHeader={toggleHeader}
              onToggle={(id, on) =>
                setSelection((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(id);
                  else next.delete(id);
                  return next;
                })
              }
              auditHours={auditHours}
              sort={sort}
              onSort={(key) => setSort((s) => (s && s.key === key ? { key, asc: !s.asc } : { key, asc: true }))}
              onOpen={(r) => setDrawerId(r.documentId)}
              onView={viewDetails}
              onApprove={approve}
              onReject={reject}
            />
          </div>
        )}

        {showBulk ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
            <div className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-[28px] bg-white px-3.5 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.25)]">
              <CheckSquare size={22} className="shrink-0 text-[#0386FF]" aria-hidden />
              <div className="min-w-0 max-w-[280px]">
                <p className="text-sm font-bold text-[#0386FF]">{tr("{count} selected", { count: writable.length })}</p>
                <p className="truncate text-xs text-[#374151]">
                  {tr("Total pay: {amount}", { amount: money(paymentTotal(writable)) })}
                  {filters.dateRange ? ` • ${formatMonDd(filters.dateRange.start)}-${formatMonDd(filters.dateRange.end)}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 gap-1.5 overflow-x-auto">
                <button type="button" onClick={bulkApprove} className="inline-flex items-center gap-1.5 rounded-full bg-[#15803D] px-3 py-2 text-sm font-semibold text-white hover:bg-[#166534]">
                  <CircleCheck size={18} aria-hidden />
                  {tr("Approve All")}
                </button>
                <button type="button" onClick={bulkReject} className="inline-flex items-center gap-1.5 rounded-full bg-[#B91C1C] px-3 py-2 text-sm font-semibold text-white hover:bg-[#991B1B]">
                  <CircleX size={18} aria-hidden />
                  {tr("Reject All")}
                </button>
                <button type="button" onClick={() => setSelection(new Set())} className="inline-flex items-center gap-1.5 rounded-full border border-[#D1D5DB] px-2.5 py-2 text-sm font-medium text-[#1F2937] hover:bg-[#F3F4F6]">
                  <X size={18} aria-hidden />
                  {tr("Clear")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {drawerRow ? (
        <DetailDrawer
          row={drawerRow}
          onClose={() => setDrawerId(null)}
          onApprove={() => {
            setDrawerId(null);
            void approve(drawerRow);
          }}
          onReject={() => {
            setDrawerId(null);
            void reject(drawerRow);
          }}
          onSession={(id) => setDrawerId(id)}
        />
      ) : null}

      {filtersOpen ? (
        <FiltersSheet
          leaders={leaders}
          teachers={teachersInGroup(rows, filters.group)}
          filters={filters}
          onChange={(change) => patch(change)}
          onClose={() => setFiltersOpen(false)}
        />
      ) : null}

      {dialog}
      <SnackView snack={snack} />
    </main>
  );
}

function StuckBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="max-w-[480px]">
        <CloudOff size={56} className="mx-auto text-[#FB923C]" aria-hidden />
        <p className="mt-4 text-lg font-semibold text-[#1F2937]">{tr("Still loading…")}</p>
        <p className="mt-2 text-sm leading-6 text-[#4B5563]">
          {tr("Firestore is taking longer than expected. The connection sometimes hangs after a long-lived browser tab. Retry usually fixes it without clearing browsing data.")}
        </p>
        <button type="button" onClick={onRetry} className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#0386FF] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0270D6]">
          <RefreshCw size={18} aria-hidden />
          {tr("Retry")}
        </button>
      </div>
    </div>
  );
}

const ROW_TONE: Record<TimesheetRow["status"], string> = { approved: "bg-[#F0FDF4]", rejected: "bg-[#FEF2F2]", pending: "bg-[#FFF7ED]", draft: "bg-[#F9FAFB]" };

function Grid(props: {
  rows: TimesheetRow[];
  selection: Set<string>;
  tri: boolean | null;
  triEnabled: boolean;
  onToggleHeader: () => void;
  onToggle: (id: string, on: boolean) => void;
  auditHours: string;
  sort: Sort;
  onSort: (key: SortKey) => void;
  onOpen: (row: TimesheetRow) => void;
  onView: (row: TimesheetRow) => void;
  onApprove: (row: TimesheetRow) => void;
  onReject: (row: TimesheetRow) => void;
}) {
  const { rows, selection, tri, sort } = props;
  const headerBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (headerBox.current) headerBox.current.indeterminate = tri === null;
  }, [tri]);

  const head = (key: SortKey, label: string, cls: string, tip?: string) => (
    <th scope="col" className={`px-2 py-2 text-xs font-semibold ${cls}`} title={tip} aria-sort={sort?.key === key ? (sort.asc ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => props.onSort(key)} className="inline-flex items-center gap-1 hover:text-[#0386FF]">
        {label}
        {sort?.key === key ? sort.asc ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden /> : <ArrowUpDown size={12} aria-hidden className="text-[#94A3B8]" />}
      </button>
    </th>
  );

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full min-w-[900px] table-fixed border-collapse text-[13px]">
        <colgroup>
          <col className="w-[52px]" />
          <col />
          <col className="w-[110px]" />
          <col />
          <col className="w-[72px]" />
          <col className="w-[108px]" />
          <col className="w-[88px]" />
          <col className="w-[108px]" />
          <col className="w-[100px]" />
          <col className="w-[128px]" />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-white">
          <tr className="border-b border-[#E5E7EB] text-left">
            <th scope="col" className="px-1 py-2 text-center">
              <input
                ref={headerBox}
                type="checkbox"
                aria-label={tr("Select all pending")}
                checked={tri === true}
                disabled={!props.triEnabled}
                onChange={props.onToggleHeader}
                className="h-4 w-4 accent-[#0386FF]"
              />
            </th>
            {head("teacher", tr("Teacher"), "text-left")}
            {head("date", tr("Date"), "text-left")}
            {head("student", tr("Student"), "text-left")}
            {head("hours", tr("Hours"), "text-center", tr("Worked hours from this entry. Hover a row for schedule vs actual and form data."))}
            <th scope="col" className="px-2 py-2 text-left text-xs font-semibold">
              {tr("Audit hours (month)")}
            </th>
            {head("payment", tr("Payment"), "text-center", tr("Pay amount for this entry using current hours and rate."))}
            {head("source", tr("Source"), "text-left")}
            {head("status", tr("Status"), "text-left")}
            <th scope="col" className="px-2 py-2 text-left text-xs font-semibold">
              {tr("Actions")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const tip = previewText(r, tr);
            const clockIn = (r.source ?? "manual") === "clock_in";
            const cell = "cursor-pointer truncate px-1.5 py-1 h-11";
            return (
              <tr key={r.documentId} className={`group border-b border-[#E5E7EB] ${ROW_TONE[r.status]}`}>
                <td className="px-1.5 py-1 text-center">
                  <input
                    type="checkbox"
                    aria-label={tr("Select {name}", { name: `${r.teacherName} ${r.date}` })}
                    checked={selection.has(r.documentId)}
                    onChange={(e) => props.onToggle(r.documentId, e.target.checked)}
                    className="h-4 w-4 accent-[#0386FF]"
                  />
                </td>
                <td className={`${cell} font-medium`} title={tip} onClick={() => props.onOpen(r)}>
                  {r.teacherName}
                </td>
                <td className={cell} title={tip} onClick={() => props.onOpen(r)}>
                  {r.date}
                </td>
                <td className={cell} title={tip} onClick={() => props.onOpen(r)}>
                  {r.subject}
                </td>
                <td className={`${cell} text-center`} title={tip} onClick={() => props.onOpen(r)}>
                  {r.totalHours}
                </td>
                <td className={`${cell} text-center text-xs font-medium text-[#334155]`} title={tip} onClick={() => props.onOpen(r)}>
                  {props.auditHours}
                </td>
                <td className={`${cell} text-center font-semibold text-[#15803D]`} title={tip} onClick={() => props.onOpen(r)}>
                  {money(calculatePayment(r))}
                </td>
                <td className={`${cell} text-center`} title={tip} onClick={() => props.onOpen(r)}>
                  <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-1 text-[10px] font-semibold ${clockIn ? "bg-[#10B981]/10 text-[#10B981]" : "bg-[#0386FF]/10 text-[#0386FF]"}`}>
                    {clockIn ? <Clock size={11} aria-hidden /> : <Pencil size={11} aria-hidden />}
                    <span className="truncate">{tr(sourceLabel(r))}</span>
                  </span>
                </td>
                <td className={`${cell} text-center`} title={tip} onClick={() => props.onOpen(r)}>
                  <StatusChip status={r.status} small />
                </td>
                <td className="px-0.5 py-1">
                  <div className="flex items-center justify-center">
                    <span className="text-[#6B7280] group-hover:hidden group-focus-within:hidden" aria-hidden>
                      <MoreHorizontal size={20} />
                    </span>
                    <span className="hidden items-center group-hover:flex group-focus-within:flex">
                      <IconButton label={tr("View details")} onClick={() => props.onView(r)}>
                        <Eye size={17} />
                      </IconButton>
                      {r.status === "pending" ? (
                        <>
                          <IconButton label={tr("Approve")} onClick={() => props.onApprove(r)}>
                            <CircleCheck size={17} className="text-[#16A34A]" />
                          </IconButton>
                          <IconButton label={tr("Reject")} onClick={() => props.onReject(r)}>
                            <CircleX size={17} className="text-[#DC2626]" />
                          </IconButton>
                        </>
                      ) : null}
                    </span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="grid h-[30px] w-[30px] place-items-center rounded-full hover:bg-black/5 focus:bg-black/5">
      {children}
    </button>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-3 flex text-sm">
      <span className="w-[120px] shrink-0 text-[#4B5563]">{label}</span>
      <span className="min-w-0 flex-1 break-words font-semibold">{value}</span>
    </div>
  );
}

function DetailDrawer({ row, onClose, onApprove, onReject, onSession }: { row: TimesheetRow; onClose: () => void; onApprove: () => void; onReject: () => void; onSession: (id: string) => void }) {
  useEscape(onClose);
  const grouped = row.isConsolidated && (row.childEntries?.length ?? 0) > 0;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-label={tr("Timesheet details")} className="flex h-full w-[92vw] max-w-[440px] flex-col bg-white shadow-xl">
        <div className="flex items-center gap-1 px-3 py-2">
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-10 w-10 place-items-center rounded-full text-[#374151] hover:bg-[#F3F4F6]">
            <X size={22} />
          </button>
          <h2 className="flex-1 text-base font-bold">{tr("Timesheet details")}</h2>
          <StatusChip status={row.status} />
        </div>
        <hr className="border-[#E5E7EB]" />
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <DetailRow label={tr("Teacher:")} value={row.teacherName} />
          <DetailRow label={tr("Date:")} value={row.date} />
          <DetailRow label={tr("Student:")} value={row.subject} />
          {grouped ? (
            <>
              <p className="mb-2 mt-1 text-sm font-semibold">{tr("Sessions")}</p>
              {row.childEntries!.map((c) => (
                <button key={c.documentId} type="button" onClick={() => c.documentId && onSession(c.documentId)} className="mb-2 block w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] p-2.5 text-left hover:bg-[#F3F4F6]">
                  <span className="block text-[13px] font-semibold">{`${c.start} → ${c.end} · ${c.totalHours}`}</span>
                  {c.documentId ? <span className="block text-[11px] text-[#4B5563]">{c.documentId}</span> : null}
                </button>
              ))}
            </>
          ) : (
            <>
              <DetailRow label={tr("Start Time:")} value={row.start} />
              <DetailRow label={tr("End Time:")} value={row.end} />
              <DetailRow label={tr("Total Hours:")} value={row.totalHours} />
            </>
          )}
          {!row.isConsolidated ? <DetailRow label={tr("Description:")} value={row.description} /> : null}
          {hasPendingEdit(row) ? (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#FCD34D] bg-[#FEF3C7] p-3 text-[13px] font-semibold text-[#D97706]">
              <Pencil size={20} aria-hidden />
              {tr("This timesheet was edited and requires approval.")}
            </div>
          ) : null}
          {!row.isConsolidated && row.description ? (
            <>
              <p className="mb-2 mt-4 text-sm font-semibold">{tr("Description")}</p>
              <p className="whitespace-pre-wrap rounded-lg bg-[#F3F4F6] p-3 text-sm">{row.description}</p>
            </>
          ) : null}
          {!row.isConsolidated && row.employeeNotes ? (
            <>
              <p className="mb-2 mt-4 text-sm font-semibold text-[#D97706]">{tr("Employee notes")}</p>
              <p className="whitespace-pre-wrap rounded-lg border border-[#FCD34D] bg-[#FEF3C7] p-3 text-sm text-[#92400E]">{row.employeeNotes}</p>
            </>
          ) : null}
          {row.isEdited ? (
            <>
              <p className="mb-3 mt-5 text-sm font-semibold text-[#1E40AF]">{tr("Edit information")}</p>
              {row.originalData ? (
                <OriginalComparison row={row} />
              ) : (
                <div className="rounded-lg border border-[#FCD34D] bg-[#FEF3C7] p-4">
                  <p className="text-sm font-semibold text-[#D97706]">{tr("Original data not available")}</p>
                  <p className="mt-2 text-xs text-[#92400E]">{tr("This timesheet was edited, but the original values were not saved.")}</p>
                  {row.editedAt ? <p className="mt-2 text-xs italic text-[#92400E]">{tr("Edited: {when}", { when: formatEditedAt(row.editedAt.toDate()) })}</p> : null}
                </div>
              )}
            </>
          ) : null}
          {!row.isConsolidated && row.managerNotes ? (
            <>
              <p className="mb-2 mt-4 text-sm font-semibold text-[#1E40AF]">{tr("Manager notes")}</p>
              <p className="whitespace-pre-wrap rounded-lg border border-[#93C5FD] bg-[#DBEAFE] p-3 text-sm text-[#1E3A8A]">{row.managerNotes}</p>
            </>
          ) : null}
        </div>
        <hr className="border-[#E5E7EB]" />
        <div className="flex justify-end gap-2 p-4">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-[#0386FF] hover:bg-[#EFF6FF]">
            {tr("Close")}
          </button>
          {row.status === "pending" ? (
            <>
              <button type="button" onClick={onReject} className="rounded-lg bg-[#DC2626] px-4 py-2 text-sm font-semibold text-white hover:bg-[#B91C1C]">
                {tr("Reject")}
              </button>
              <button type="button" onClick={onApprove} className="rounded-lg bg-[#16A34A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]">
                {tr("Approve")}
              </button>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

function FiltersSheet({ leaders, teachers, filters, onChange, onClose }: { leaders: boolean; teachers: string[]; filters: FilterState; onChange: (change: Partial<FilterState>) => void; onClose: () => void }) {
  useEscape(onClose);
  const label = leaders ? tr("Filter by leader") : tr("Filter by teacher");
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-label={tr("Filters")} className="w-full max-w-[640px] rounded-t-[28px] bg-white px-4 pb-5 pt-3 shadow-xl">
        <div className="mx-auto mb-3 h-1 w-8 rounded-full bg-[#CBD5E1]" aria-hidden />
        <h2 className="text-lg font-bold">{tr("Filters")}</h2>
        <label className="mt-3 block text-xs text-[#4B5563]">
          {label}
          <select
            value={filters.teacherFilter ?? ""}
            onChange={(e) => onChange({ teacherFilter: e.target.value === "" ? null : e.target.value })}
            className="mt-1 w-full rounded-[10px] border border-[#D1D5DB] px-3 py-2 text-xs text-[#111827]"
          >
            <option value="">{leaders ? tr("All leaders") : tr("All teachers")}</option>
            {filters.teacherFilter && !teachers.includes(filters.teacherFilter) ? <option value={filters.teacherFilter}>{filters.teacherFilter}</option> : null}
            {teachers.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <Toggle label={tr("Edited only")} on={filters.editedOnly} onChange={(v) => onChange({ editedOnly: v })} />
        <Toggle label={tr("Needs attention")} on={filters.needsAttention} onChange={(v) => onChange({ needsAttention: v })} />
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-full bg-[#0386FF] py-2.5 text-sm font-semibold text-white hover:bg-[#0270D6]">
          {tr("Close")}
        </button>
      </section>
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="mt-2 flex cursor-pointer items-center justify-between py-2 text-sm">
      {label}
      <span className="relative inline-flex">
        <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span className="h-6 w-11 rounded-full bg-[#CBD5E1] transition peer-checked:bg-[#0386FF] peer-focus-visible:ring-2 peer-focus-visible:ring-[#0386FF]/40" />
        <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
      </span>
    </label>
  );
}
