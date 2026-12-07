"use client";

import { CircleCheck, CircleX, FileSpreadsheet, FileText, Info, NotebookPen, Pencil, TriangleAlert, Undo2, X, ChevronRight, ArrowRight } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { useEscape } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import {
  STATUS_LABEL,
  calculatePayment,
  dateFromInput,
  dateInputValue,
  editedTimeUtc,
  money,
  originalTimes,
  paymentTotal,
  presetDateRange,
  type DateRange,
  type TimesheetRow,
  type TimesheetStatus,
} from "@/lib/adminTimesheets";

/** One dialog at a time, awaited like Flutter's showDialog. */
export function useDialogs() {
  const [dialog, setDialog] = useState<ReactNode>(null);
  const ask = useCallback(
    <V,>(render: (done: (value: V) => void) => ReactNode) =>
      new Promise<V>((resolve) => {
        const done = (value: V) => {
          setDialog(null);
          resolve(value);
        };
        setDialog(render(done));
      }),
    [],
  );
  return { dialog, ask };
}

function Shell({ onClose, dismissible = true, width = "max-w-[520px]", label, children }: { onClose: () => void; dismissible?: boolean; width?: string; label: string; children: ReactNode }) {
  useEscape(() => {
    if (dismissible) onClose();
  });
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => dismissible && e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-label={label} className={`flex max-h-[88vh] w-full ${width} flex-col overflow-hidden rounded-2xl bg-white shadow-xl`}>
        {children}
      </section>
    </div>
  );
}

function Title({ icon, tone, children }: { icon: ReactNode; tone: "green" | "red" | "amber"; children: ReactNode }) {
  const bg = tone === "green" ? "bg-[#DCFCE7] text-[#16A34A]" : tone === "red" ? "bg-[#FEE2E2] text-[#DC2626]" : "bg-[#FEF3C7] text-[#F59E0B]";
  return (
    <div className="flex items-center gap-3 px-6 pt-6">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${bg}`}>{icon}</span>
      <h2 className="text-lg font-bold text-[#1E293B]">{children}</h2>
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex justify-end gap-2 px-6 pb-5 pt-2">{children}</div>;
}

const TEXT_BTN = "rounded-lg px-4 py-2 text-sm font-semibold text-[#0386FF] hover:bg-[#EFF6FF]";
const GREEN_BTN = "rounded-lg bg-[#16A34A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D] disabled:opacity-50";
const RED_BTN = "rounded-lg bg-[#DC2626] px-4 py-2 text-sm font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50";

export function StatusChip({ status, small = false }: { status: TimesheetStatus; small?: boolean }) {
  const tone = status === "approved" ? "bg-[#DCFCE7] text-[#16A34A]" : status === "rejected" ? "bg-[#FEE2E2] text-[#DC2626]" : status === "pending" ? "bg-[#FFEDD5] text-[#EA580C]" : "bg-[#F3F4F6] text-[#6B7280]";
  return <span className={`inline-block rounded-full font-semibold ${small ? "px-1.5 py-0.5 text-[10px]" : "px-3 py-1 text-xs"} ${tone}`}>{tr(STATUS_LABEL[status])}</span>;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 flex text-xs">
      <span className="w-20 shrink-0 text-[#6B7280]">{label}</span>
      <span className="font-semibold text-[#111827]">{value}</span>
    </div>
  );
}

function PayBox({ text }: { text: string }) {
  return (
    <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#DCFCE7]/60 p-3 text-base font-bold text-[#15803D]">
      <CircleCheck size={20} aria-hidden />
      {text}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="mt-4 flex items-start gap-2 rounded-lg border border-[#93C5FD] bg-[#DBEAFE] p-3 text-xs text-[#1E3A8A]">
      <Info size={18} className="shrink-0 text-[#1E40AF]" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/** `_showApprovalDialog`: one row, its rate and the payment that will be written. */
export function ApprovalDialog({ row, payment, done }: { row: TimesheetRow; payment: number; done: (ok: boolean) => void }) {
  return (
    <Shell onClose={() => done(false)} label={tr("Approve timesheet")}>
      <Title icon={<CircleCheck size={20} />} tone="green">
        {tr("Approve timesheet")}
      </Title>
      <div className="px-6 pt-4">
        <InfoRow label={tr("Teacher:")} value={row.teacherName} />
        <InfoRow label={tr("Date:")} value={row.date} />
        <InfoRow label={tr("Student:")} value={row.subject} />
        <InfoRow label={tr("Hours:")} value={row.totalHours} />
        <InfoRow label={tr("Rate:")} value={`${money(row.hourlyRate)}/${tr("hour")}`} />
        <hr className="my-2 border-[#E5E7EB]" />
        <PayBox text={tr("Payment: {amount}", { amount: money(payment) })} />
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(false)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={GREEN_BTN} onClick={() => done(true)} autoFocus>
          {tr("Approve & calculate payment")}
        </button>
      </Actions>
    </Shell>
  );
}

function CompareTable({ rows, currentLabel }: { rows: { field: string; original: string; edited: string }[]; currentLabel: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-[#E2E8F0] text-[13px]">
      <div className="grid grid-cols-3 bg-[#F8FAFC] p-3 font-semibold text-[#64748B]">
        <span>{tr("Field")}</span>
        <span className="text-center">{tr("Original")}</span>
        <span className="text-center">{currentLabel}</span>
      </div>
      {rows.map((r) => {
        const changed = r.original !== r.edited;
        return (
          <div key={r.field} className={`grid grid-cols-3 border-t border-[#E2E8F0] p-3 ${changed ? "bg-[#FEF2F2]" : "bg-white"}`}>
            <span className="font-medium text-[#1E293B]">{r.field}</span>
            <span className={`text-center ${changed ? "text-[#DC2626] line-through" : "text-[#64748B]"}`}>{r.original}</span>
            <span className={`flex items-center justify-center gap-1 ${changed ? "font-semibold text-[#10B981]" : "text-[#64748B]"}`}>
              {changed ? <ArrowRight size={16} aria-hidden /> : null}
              {r.edited}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Original vs current values, as in the detail panel (local time). */
export function OriginalComparison({ row }: { row: TimesheetRow }) {
  if (!row.originalData) return null;
  const o = originalTimes(row.originalData, false);
  return (
    <CompareTable
      currentLabel={tr("Current")}
      rows={[
        { field: tr("Clock In"), original: o.start, edited: row.start },
        { field: tr("Clock Out"), original: o.end, edited: row.end },
        { field: tr("Total Hours"), original: o.hours, edited: row.totalHours },
      ]}
    />
  );
}

/** `_showEditApprovalDialog`: the teacher's reason and original vs edited times (UTC). */
export function EditApprovalDialog({ row, done }: { row: TimesheetRow; done: (ok: boolean) => void }) {
  const original = row.originalData ? originalTimes(row.originalData, true) : null;
  return (
    <Shell onClose={() => done(false)} dismissible={false} label={tr("Timesheet was edited")}>
      <Title icon={<Pencil size={22} />} tone="amber">
        {tr("Timesheet was edited")}
      </Title>
      <div className="min-h-0 overflow-y-auto px-6 pt-4">
        {row.employeeNotes ? (
          <div className="mb-4 rounded-lg border border-[#FCD34D] bg-[#FEF3C7] p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-[#D97706]">
              <NotebookPen size={18} aria-hidden />
              {tr("Reason for edit")}
            </p>
            <p className="mt-2 whitespace-pre-wrap text-[13px] text-[#92400E]">{row.employeeNotes}</p>
          </div>
        ) : null}
        <p className="mb-3 text-base font-semibold text-[#1E293B]">{tr("Data comparison")}</p>
        {original ? (
          <CompareTable
            currentLabel={tr("Edited")}
            rows={[
              { field: tr("Clock In (UTC)"), original: original.start, edited: editedTimeUtc(row, "start") },
              { field: tr("Clock Out (UTC)"), original: original.end, edited: editedTimeUtc(row, "end") },
              { field: tr("Total Hours"), original: original.hours, edited: row.totalHours },
            ]}
          />
        ) : null}
        <Note>{tr("By approving, you accept the edited times and hours.")}</Note>
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(false)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={GREEN_BTN} onClick={() => done(true)}>
          {tr("Approve edit & continue")}
        </button>
      </Actions>
    </Shell>
  );
}

/** `_showEditRejectionDialog`: revert the edit, or reject the whole timesheet. */
export function EditRejectionDialog({ done }: { done: (choice: "revert" | "reject" | null) => void }) {
  return (
    <Shell onClose={() => done(null)} label={tr("Reject edited timesheet")}>
      <Title icon={<TriangleAlert size={22} />} tone="red">
        {tr("Reject edited timesheet")}
      </Title>
      <div className="px-6 pt-4">
        <p className="text-sm text-[#374151]">{tr("This timesheet was edited. Choose an action:")}</p>
        <button type="button" onClick={() => done("revert")} className="mt-4 flex w-full items-center gap-4 rounded-lg px-3 py-3 text-left hover:bg-[#F1F5F9]">
          <Undo2 size={22} className="text-[#0386FF]" aria-hidden />
          <span>
            <span className="block text-sm font-semibold text-[#111827]">{tr("Revert to original")}</span>
            <span className="block text-xs text-[#6B7280]">{tr("Restore the original times and keep the timesheet")}</span>
          </span>
        </button>
        <button type="button" onClick={() => done("reject")} className="flex w-full items-center gap-4 rounded-lg px-3 py-3 text-left hover:bg-[#F1F5F9]">
          <CircleX size={22} className="text-[#DC2626]" aria-hidden />
          <span>
            <span className="block text-sm font-semibold text-[#111827]">{tr("Reject timesheet")}</span>
            <span className="block text-xs text-[#6B7280]">{tr("Reject the entire timesheet (a reason is required)")}</span>
          </span>
        </button>
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(null)}>
          {tr("Cancel")}
        </button>
      </Actions>
    </Shell>
  );
}

/** `_showRejectionDialog` / `_showBulkRejectionDialog`: a reason is required. */
export function ReasonDialog({ title, message, confirmLabel, done }: { title: string; message: string; confirmLabel: string; done: (reason: string | null) => void }) {
  const [text, setText] = useState("");
  const reason = text.trim();
  return (
    <Shell onClose={() => done(null)} label={title}>
      <Title icon={<CircleX size={20} />} tone="red">
        {title}
      </Title>
      <div className="px-6 pt-4">
        <p className="text-sm text-[#374151]">{message}</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          autoFocus
          aria-label={tr("Enter the reason for rejection")}
          placeholder={tr("Enter the reason for rejection")}
          className="mt-4 w-full rounded-lg border border-[#D1D5DB] p-3 text-sm outline-none focus:border-[#0386FF] focus:ring-2 focus:ring-[#0386FF]/20"
        />
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(null)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={RED_BTN} disabled={!reason} onClick={() => reason && done(reason)}>
          {confirmLabel}
        </button>
      </Actions>
    </Shell>
  );
}

/** Approving a grouped row approves every session in it. */
export function ConsolidatedApproveDialog({ row, done }: { row: TimesheetRow; done: (ok: boolean) => void }) {
  const total = row.paymentAmount !== null ? row.paymentAmount.toFixed(2) : "0.00";
  return (
    <Shell onClose={() => done(false)} label={tr("Approve consolidated shift")}>
      <h2 className="px-6 pt-6 text-lg font-bold text-[#1E293B]">{tr("Approve consolidated shift")}</h2>
      <p className="whitespace-pre-line px-6 pt-4 text-sm text-[#374151]">
        {tr("This will approve all {count} entries for this shift.", { count: row.childEntries?.length ?? 0 })}
        {"\n\n"}
        {tr("Total Payment: {amount}", { amount: `$${total}` })}
      </p>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(false)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={GREEN_BTN} onClick={() => done(true)}>
          {tr("Approve All")}
        </button>
      </Actions>
    </Shell>
  );
}

function RowList({ rows, withPay, maxH }: { rows: TimesheetRow[]; withPay: boolean; maxH: string }) {
  return (
    <ul className={`${maxH} overflow-y-auto rounded-lg border border-[#E2E8F0]`}>
      {rows.map((r) => (
        <li key={r.documentId} className="flex items-center gap-3 border-b border-[#F1F5F9] px-3 py-2 last:border-b-0">
          {!withPay ? <Pencil size={16} className="shrink-0 text-[#F59E0B]" aria-hidden /> : null}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-[#111827]">{r.teacherName}</span>
            <span className="block text-[11px] text-[#6B7280]">{`${r.date} - ${r.totalHours}`}</span>
          </span>
          {withPay ? <span className="text-xs font-semibold text-[#111827]">{money(calculatePayment(r))}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** `_showBulkEditWarningDialog`. */
export function BulkEditWarningDialog({ rows, done }: { rows: TimesheetRow[]; done: (ok: boolean) => void }) {
  return (
    <Shell onClose={() => done(false)} dismissible={false} label={tr("Edited timesheets detected")}>
      <Title icon={<TriangleAlert size={22} />} tone="amber">
        {tr("Edited timesheets detected")}
      </Title>
      <div className="px-6 pt-4">
        <p className="mb-3 text-sm text-[#374151]">{tr("{count} of the selected timesheets were edited and require approval:", { count: rows.length })}</p>
        <RowList rows={rows} withPay={false} maxH="max-h-[200px]" />
        <Note>{tr("By continuing, you will approve both the edits and the timesheets.")}</Note>
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(false)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={GREEN_BTN} onClick={() => done(true)}>
          {tr("Approve All")}
        </button>
      </Actions>
    </Shell>
  );
}

/** `_showBulkApprovalDialog`: each row's payment and the total. */
export function BulkApprovalDialog({ rows, done }: { rows: TimesheetRow[]; done: (ok: boolean) => void }) {
  return (
    <Shell onClose={() => done(false)} label={tr("Bulk approve timesheets")}>
      <Title icon={<CircleCheck size={20} />} tone="green">
        {tr("Bulk approve timesheets")}
      </Title>
      <div className="px-6 pt-4">
        <p className="mb-4 text-sm text-[#374151]">{tr("You are about to approve {count} timesheets:", { count: rows.length })}</p>
        <RowList rows={rows} withPay maxH="h-[150px]" />
        <PayBox text={tr("Total Payment: {amount}", { amount: money(paymentTotal(rows)) })} />
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(false)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={GREEN_BTN} onClick={() => done(true)}>
          {tr("Approve All")}
        </button>
      </Actions>
    </Shell>
  );
}

/** The grouped-row list (view details on a grouped row); a session opens its own details. */
export function ConsolidatedDetailsDialog({ row, done }: { row: TimesheetRow; done: (child: TimesheetRow | null) => void }) {
  const children = row.childEntries ?? [];
  return (
    <Shell onClose={() => done(null)} width="max-w-[600px]" label={tr("Shift details (consolidated)")}>
      <div className="flex items-center px-6 pt-6">
        <h2 className="flex-1 text-xl font-bold text-[#111827]">{tr("Shift details (consolidated)")}</h2>
        <button type="button" onClick={() => done(null)} aria-label={tr("Close")} className="grid h-9 w-9 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]">
          <X size={20} />
        </button>
      </div>
      <p className="px-6 pt-4 text-sm text-[#374151]">{tr("Total entries: {count}", { count: children.length })}</p>
      <ul className="mx-6 mb-6 mt-4 max-h-[560px] overflow-y-auto border-t border-[#E5E7EB]">
        {children.map((c) => (
          <li key={c.documentId} className="border-b border-[#E5E7EB]">
            <button type="button" onClick={() => done(c)} className="flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-[#F9FAFB]">
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-[#111827]">{`${c.start} - ${c.end}`}</span>
                <span className="block text-xs text-[#6B7280]">
                  {tr("{hours} hours • ${amount}", { hours: c.totalHours, amount: c.paymentAmount !== null ? c.paymentAmount.toFixed(2) : "0.00" })}
                </span>
              </span>
              <StatusChip status={c.status} />
            </button>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

/** The date range picker (Flutter's showDateRangePicker, this month by default). */
export function DateRangeDialog({ initial, done }: { initial: DateRange | null; done: (range: DateRange | null) => void }) {
  const start0 = initial ?? presetDateRange("thisMonth");
  const [start, setStart] = useState(dateInputValue(start0.start));
  const [end, setEnd] = useState(dateInputValue(start0.end));
  const s = dateFromInput(start);
  const e = dateFromInput(end);
  const valid = s !== null && e !== null && e.getTime() >= s.getTime() && s.getFullYear() >= 2020;
  return (
    <Shell onClose={() => done(null)} width="max-w-[450px]" label={tr("Select date range for timesheet review")}>
      <div className="bg-[#0386FF] px-6 py-5 text-white">
        <p className="text-sm font-medium">{tr("Select date range for timesheet review")}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 px-6 pt-5">
        <label className="text-xs font-semibold text-[#374151]">
          {tr("Start date")}
          <input type="date" value={start} min="2020-01-01" onChange={(ev) => setStart(ev.target.value)} className="mt-1 w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-semibold text-[#374151]">
          {tr("End date")}
          <input type="date" value={end} min={start} onChange={(ev) => setEnd(ev.target.value)} className="mt-1 w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm font-normal" />
        </label>
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(null)}>
          {tr("Cancel")}
        </button>
        <button type="button" className={`${TEXT_BTN} disabled:opacity-40`} disabled={!valid} onClick={() => valid && done({ start: s!, end: e! })}>
          {tr("Apply Filter")}
        </button>
      </Actions>
    </Shell>
  );
}

function FormatTile({ icon, color, title, subtitle, onClick }: { icon: ReactNode; color: string; title: string; subtitle: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl border border-[#E5E7EB] p-3.5 text-left hover:bg-[#F9FAFB]">
      <span className="grid h-10 w-10 place-items-center rounded-lg" style={{ background: `${color}1F`, color }}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-[#111827]">{title}</span>
        <span className="block text-xs text-[#6B7280]">{subtitle}</span>
      </span>
      <ChevronRight size={20} className="text-[#9CA3AF]" aria-hidden />
    </button>
  );
}

/** showTimesheetReviewExportDialog: the visible rows, seven columns, Excel or CSV. */
export function ExportDialog({ count, done }: { count: number; done: (format: "xlsx" | "csv" | null) => void }) {
  return (
    <Shell onClose={() => done(null)} label={tr("Export timesheets")}>
      <h2 className="px-6 pt-6 text-lg font-bold text-[#111827]">{tr("Export timesheets")}</h2>
      <div className="space-y-2.5 px-6 pt-3">
        <p className="mb-4 text-[13px] leading-5 text-[#374151]">
          {tr("Exports the {count} rows currently shown in the table (after filters and search). Seven columns only, matching the grid: teacher, date, student, hours, payment, source, status.", { count })}
        </p>
        <FormatTile icon={<FileSpreadsheet size={22} />} color="#10B981" title={tr("Excel workbook (.xlsx)")} subtitle={tr("One worksheet in the workbook (no extra summary tabs).")} onClick={() => done("xlsx")} />
        <FormatTile icon={<FileText size={22} />} color="#6366F1" title={tr("CSV (.csv)")} subtitle={tr("Same rows and 7 columns, comma-separated.")} onClick={() => done("csv")} />
      </div>
      <Actions>
        <button type="button" className={TEXT_BTN} onClick={() => done(null)}>
          {tr("Cancel")}
        </button>
      </Actions>
    </Shell>
  );
}
