"use client";

import { AlertTriangle, ClipboardCheck, Gavel, MessageSquare, Share2, SquareArrowOutUpRight, X } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { getLocale } from "@/lib/localeStore";
import { tr } from "@/lib/i18n";
import { auditDetailedMessage, dateTimeLabel, pendingMakeupAdminDecisionsCount, type TeacherAudit } from "@/lib/adminAudit";
import {
  buildClassLogRows,
  classLogGrossPay,
  fixed,
  hoursToHms,
  payFigures,
  shiftClockRaw,
  studentsForShift,
  type ClassLogRow,
} from "@/lib/adminAuditPay";
import { askFlutter } from "./bridge";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayLabel = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
const clockLabel = (raw: Date | string | null) => (raw === null ? "—" : typeof raw === "string" ? raw : `${pad(raw.getHours())}:${pad(raw.getMinutes())}:${pad(raw.getSeconds())}`);

/** Header status pill of AuditDetailFullPanel. */
function statusPill(status: TeacherAudit["status"]): { label: string; color: string } {
  if (status === "completed") return { label: tr("Completed"), color: "#10B981" };
  if (status === "coachSubmitted") return { label: tr("Submitted"), color: "#3B82F6" };
  if (status === "disputed") return { label: tr("Disputed"), color: "#EF4444" };
  return { label: tr("Pending"), color: "#9CA3AF" };
}

const DISPUTE_FIELDS: Record<string, string> = {
  classes_count: "Number of classes",
  hours_taught: "Hours taught",
  punctuality_rate: "Punctuality rate",
  forms_count: "Number of forms",
  payment_amount: "Payment amount",
  overall_score: "Overall score",
  other: "Other",
};

type Tab = "classLog" | "payment";

/**
 * The audit detail panel (AuditDetailFullPanel) for reading: header, payslip
 * confirmation, dispute, class log and payment summary. Teaching forms,
 * assignments, the evaluation and every edit open the Flutter panel.
 */
export function AuditDetail({ audit, flutter, onClose, say }: { audit: TeacherAudit; flutter: boolean; onClose: () => void; say: (text: string, tone?: "plain" | "ok" | "error") => void }) {
  const [tab, setTab] = useState<Tab>("classLog");
  const pill = statusPill(audit.status);
  const dispute = audit.reviewChain?.teacherDispute ?? null;
  const pendingMakeups = pendingMakeupAdminDecisionsCount(audit);
  const openFlutter = (t: number) => askFlutter({ type: "openDetail", auditId: audit.id, tab: t });

  const share = async () => {
    try {
      await navigator.clipboard.writeText(auditDetailedMessage(audit, getLocale() === "fr" ? "fr" : "en"));
      say(tr("Audit summary copied to clipboard"));
    } catch {
      say(tr("Something went wrong. Please try again."), "error");
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/25" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={audit.teacherName}
        className="flex h-full w-full max-w-[680px] flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#E2E8F0] px-3.5 py-2.5">
          <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-[#E2E8F0] font-bold text-[#334155]">
            {audit.teacherName ? audit.teacherName[0].toUpperCase() : "?"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-bold text-[#0F172A]">{audit.teacherName}</p>
            <p className="truncate text-xs text-[#64748B]">{`${audit.teacherEmail} · ${audit.yearMonth}`}</p>
          </div>
          <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-xs font-bold text-[#1D4ED8]">{`${fixed(audit.overallScore, 0)}%`}</span>
          <span className="rounded-full px-2 py-0.5 text-xs font-semibold" style={{ color: pill.color, backgroundColor: `${pill.color}1F` }}>
            {pill.label}
          </span>
          <button type="button" disabled={!flutter} onClick={() => openFlutter(3)} className="hidden rounded-md border border-[#CBD5E1] px-2 py-1 text-xs font-semibold text-[#0F172A] disabled:opacity-50 sm:inline">
            {tr("Performance Evaluation")}
          </button>
          <IconButton label={tr("Open chat with teacher")} disabled={!flutter} onClick={() => askFlutter({ type: "openChat", auditId: audit.id })}>
            <MessageSquare size={20} />
          </IconButton>
          <IconButton label={tr("Share with teacher (copy)")} onClick={share}>
            <Share2 size={20} />
          </IconButton>
          <IconButton label={tr("Open full audit")} disabled={!flutter} onClick={() => openFlutter(0)}>
            <SquareArrowOutUpRight size={20} />
          </IconButton>
          <IconButton label={tr("Close")} onClick={onClose}>
            <X size={20} />
          </IconButton>
        </div>

        <div className="space-y-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <Kpi label={tr("Classes completed")} value={`${audit.totalClassesCompleted}/${audit.totalClassesScheduled}`} />
            <Kpi label={tr("Hours taught")} value={`${fixed(audit.totalWorkedHours)}h`} />
            <Kpi label={tr("Forms")} value={`${audit.readinessFormsSubmitted}/${audit.readinessFormsRequired}`} />
          </div>
          <p className="flex items-center gap-2 text-[#475569]">
            <ClipboardCheck size={16} aria-hidden />
            <span className="font-semibold">{tr("Payslip read confirmation")}</span>
            <span>
              {audit.teacherAcknowledgedAt
                ? tr("Acknowledged {date}", { date: dateTimeLabel(audit.teacherAcknowledgedAt) })
                : tr("Not confirmed yet")}
            </span>
          </p>
          {dispute ? (
            <div className="rounded-lg border border-[#FECACA] bg-white p-2.5">
              <div className="flex items-center gap-2">
                <Gavel size={16} className="text-[#B91C1C]" aria-hidden />
                <span className="flex-1 font-semibold">{tr("Teacher dispute")}</span>
                <span className={`rounded-full px-2 py-0.5 font-semibold ${dispute.status === "pending" ? "bg-[#FEF3C7] text-[#92400E]" : "bg-[#DCFCE7] text-[#166534]"}`}>{dispute.status.toUpperCase()}</span>
              </div>
              <p className="mt-1">{`${tr("Field")}: ${tr(DISPUTE_FIELDS[dispute.field] ?? dispute.field)}`}</p>
              <p className="mt-0.5 text-[#475569]">{dispute.reason}</p>
              {dispute.suggestedValue ? <p className="mt-0.5">{`${tr("Suggested correction")}: ${dispute.suggestedValue}`}</p> : null}
              <button
                type="button"
                disabled={!flutter}
                onClick={() => askFlutter({ type: "dispute", auditId: audit.id, readOnly: dispute.status !== "pending" })}
                className="mt-2 rounded-md bg-[#0078D4] px-3 py-1 font-semibold text-white disabled:opacity-50"
              >
                {dispute.status === "pending" ? tr("Resolve dispute") : tr("View dispute")}
              </button>
            </div>
          ) : null}
        </div>

        {pendingMakeups > 0 ? (
          <div className="flex items-start gap-2.5 bg-[#FFF7ED] px-3 py-2 text-xs font-semibold text-[#9A3412]">
            <AlertTriangle size={20} className="shrink-0 text-[#D97706]" aria-hidden />
            <p className="flex-1">{tr("{count} missed-class report(s) still need Approve or Reject below before you can submit the coach evaluation.", { count: pendingMakeups })}</p>
            <button type="button" disabled={!flutter} onClick={() => openFlutter(1)} className="text-[#0078D4] disabled:opacity-50">
              {tr("Open Teaching forms")}
            </button>
          </div>
        ) : null}

        <div className="flex gap-1 overflow-x-auto border-b border-[#E2E8F0] px-2 text-[13px]" role="tablist">
          <TabButton selected={tab === "classLog"} onClick={() => setTab("classLog")} label={tr("Class log")} />
          <TabButton selected={false} disabled={!flutter} onClick={() => openFlutter(1)} label={tr("Teaching forms")} />
          <TabButton selected={false} disabled={!flutter} onClick={() => openFlutter(2)} label={tr("Assignments & assessments")} />
          <TabButton selected={false} disabled={!flutter} onClick={() => openFlutter(3)} label={tr("Evaluation")} />
          <TabButton selected={tab === "payment"} onClick={() => setTab("payment")} label={tr("Payment summary")} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{tab === "classLog" ? <ClassLog audit={audit} /> : <PaymentSummary audit={audit} />}</div>
      </aside>
    </div>
  );
}

function IconButton({ label, onClick, children, disabled = false }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className="rounded-md p-1.5 text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-40">
      {children}
    </button>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5">
      <p className="text-[11px] text-[#64748B]">{label}</p>
      <p className="text-sm font-bold text-[#0F172A]">{value}</p>
    </div>
  );
}

function TabButton({ label, selected, onClick, disabled = false }: { label: string; selected: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      disabled={disabled}
      onClick={onClick}
      className={`whitespace-nowrap border-b-2 px-3 py-2.5 font-semibold disabled:opacity-40 ${selected ? "border-[#0078D4] text-[#0078D4]" : "border-transparent text-[#64748B] hover:text-[#0F172A]"}`}
    >
      {label}
    </button>
  );
}

type ColumnKey = "date" | "students" | "subject" | "scheduled" | "clockIn" | "clockOut" | "worked" | "billed" | "rate" | "pay" | "form" | "status";
type Column = { key: ColumnKey; label: string; width: number; group: "ops" | "tp" };
const COLUMNS: Column[] = [
  { key: "date", label: "Date", width: 100, group: "ops" },
  { key: "students", label: "Students", width: 160, group: "ops" },
  { key: "subject", label: "Subject", width: 130, group: "ops" },
  { key: "scheduled", label: "Sched.", width: 70, group: "tp" },
  { key: "clockIn", label: "Clock-in", width: 80, group: "tp" },
  { key: "clockOut", label: "Clock-out", width: 80, group: "tp" },
  { key: "worked", label: "Worked", width: 80, group: "tp" },
  { key: "billed", label: "Billed", width: 80, group: "tp" },
  { key: "rate", label: "Rate", width: 70, group: "tp" },
  { key: "pay", label: "Pay", width: 80, group: "tp" },
  { key: "form", label: "Form", width: 80, group: "ops" },
  { key: "status", label: "Status", width: 95, group: "ops" },
];
const DEFAULT_COLUMNS: ColumnKey[] = ["date", "students", "subject", "scheduled", "worked", "pay"];

/** AuditClassLogTab, read-only. */
function ClassLog({ audit }: { audit: TeacherAudit }) {
  const [group, setGroup] = useState<"ops" | "tp" | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const rows = useMemo(() => buildClassLogRows(audit), [audit]);
  if (audit.detailedShifts.length === 0) return <p className="p-10 text-center text-sm text-[#64748B]">{tr("No Classes Found")}</p>;
  const columns = group === null ? COLUMNS.filter((c) => DEFAULT_COLUMNS.includes(c.key)) : COLUMNS.filter((c) => c.group === group);
  const stats: Array<[string, string, string]> = [
    [tr("Scheduled"), String(audit.totalClassesScheduled), "#1E293B"],
    [tr("Completed"), String(audit.totalClassesCompleted), "#10B981"],
    [tr("Missed"), String(audit.totalClassesMissed), "#EF4444"],
    [tr("Hours taught"), `${fixed(audit.totalWorkedHours)}h`, "#0F766E"],
    [tr("Gross pay"), `$${fixed(classLogGrossPay(audit))}`, "#10B981"],
  ];
  return (
    <div className="bg-[#F8FAFC]">
      <div className="flex gap-2 overflow-x-auto px-3 py-3">
        {stats.map(([label, value, color]) => (
          <div key={label} className="min-w-[110px] rounded-lg border border-[#E2E8F0] bg-white px-3 py-2">
            <p className="text-[11px] text-[#64748B]">{label}</p>
            <p className="text-base font-bold" style={{ color }}>
              {value}
            </p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
        <span className="rounded-full bg-[#EFF6FF] px-2 py-1 text-[11px] font-semibold text-[#1D4ED8]">{tr("Scroll right for more columns")}</span>
        {([
          [null, tr("All")],
          ["ops", tr("Operations")],
          ["tp", tr("Time & Pay")],
        ] as const).map(([g, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => setGroup(g)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${group === g ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]" : "border-[#E2E8F0] bg-white text-[#475569]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto bg-white">
        <table className="text-xs" style={{ minWidth: 30 + columns.reduce((s, c) => s + c.width, 0) }}>
          <thead>
            <tr className="border-b border-[#E2E8F0] text-left text-[#475569]">
              <th className="w-[30px]" />
              {columns.map((c) => (
                <th key={c.key} className="px-1 py-2 font-bold" style={{ width: c.width }}>
                  {tr(c.label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const missed = row.statusRaw.toLowerCase().includes("missed");
              const open = expanded === row.shiftId;
              return (
                <Fragment key={row.shiftId}>
                  <tr className={`cursor-pointer border-b border-[#F1F5F9] ${missed ? "bg-[#FFF1F2]" : ""}`} onClick={() => setExpanded(open ? null : row.shiftId)}>
                    <td className="text-center">
                      <span className="inline-grid h-4 w-4 place-items-center rounded border border-[#CBD5E1] text-[10px]">{open ? "-" : "+"}</span>
                    </td>
                    {columns.map((c) => (
                      <td key={c.key} className="px-1 py-2" style={{ width: c.width }}>
                        <Cell column={c.key} row={row} audit={audit} missed={missed} />
                      </td>
                    ))}
                  </tr>
                  {open ? (
                    <tr className="bg-[#F8FAFC]">
                      <td colSpan={columns.length + 1} className="px-4 py-2">
                        <RowDetails row={row} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Cell({ column, row, audit, missed }: { column: ColumnKey; row: ClassLogRow; audit: TeacherAudit; missed: boolean }) {
  switch (column) {
    case "date":
      return <>{row.shiftStart ? dayLabel(row.shiftStart) : "—"}</>;
    case "students":
      return <>{studentsForShift(audit.detailedShifts, row.shiftId)}</>;
    case "subject":
      return <>{row.subject}</>;
    case "scheduled":
      return <>{`${fixed(row.scheduledHours)}h`}</>;
    case "clockIn":
      return <>{clockLabel(shiftClockRaw(audit.detailedTimesheets, row.shiftId, true))}</>;
    case "clockOut":
      return <>{clockLabel(shiftClockRaw(audit.detailedTimesheets, row.shiftId, false))}</>;
    case "worked":
      return <>{hoursToHms(row.workedHours)}</>;
    case "billed":
      return <>{`${fixed(row.billedHours)}h`}</>;
    case "rate":
      return <>{row.hourlyRate > 0 ? `$${fixed(row.hourlyRate)}` : "-"}</>;
    case "pay":
      return <span style={{ color: row.finalPayment > 0 ? "#059669" : "#94A3B8" }}>{`$${fixed(row.finalPayment)}`}</span>;
    case "form":
      return <span style={{ color: row.hasForm ? "#10B981" : "#94A3B8" }}>{row.hasForm ? tr("✓ Filed") : "—"}</span>;
    case "status":
      return (
        <span className="rounded-full px-2 py-0.5 font-semibold" style={{ color: missed ? "#DC2626" : "#16A34A", backgroundColor: missed ? "#DC26261F" : "#16A34A1F" }}>
          {missed ? tr("✗ Missed") : tr("✓ Done")}
        </span>
      );
  }
}

function RowDetails({ row }: { row: ClassLogRow }) {
  const kv: Array<[string, string]> = [
    [tr("Billed hours rule"), "Min(worked, scheduled)"],
    [
      tr("Theoretical (billed × rate)"),
      row.hourlyRate > 0 ? `${fixed(row.billedHours)} h × $${fixed(row.hourlyRate)} = $${fixed(row.theoreticalPay)}` : tr("— (no hourly rate on shift)"),
    ],
    [tr("Recorded base pay ({source})", { source: row.paymentSource }), `$${fixed(row.baseAmount)}`],
  ];
  if (row.manualAdjustment !== 0) kv.push([tr("Manual adjustment"), `${row.manualAdjustment >= 0 ? "+" : ""}$${fixed(row.manualAdjustment)}`]);
  kv.push([tr("Final pay"), `$${fixed(row.finalPayment)}`], [tr("Form linked"), row.hasForm ? tr("Yes") : tr("No")]);
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
      {kv.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[#64748B]">{k}</dt>
          <dd className="font-semibold text-[#0F172A]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The panel's "Payment summary": gross from the class log, net after adjustments and advances. */
function PaymentSummary({ audit }: { audit: TeacherAudit }) {
  const p = payFigures(audit);
  if (!p) return <p className="p-10 text-center text-sm text-[#64748B]">{tr("No payment data")}</p>;
  return (
    <div className="grid grid-cols-2 gap-2.5 p-4">
      <PayCard label={tr("Gross salary")} amount={p.gross} color="#3B82F6" />
      <PayCard label={tr("Net salary")} amount={p.net} color="#10B981" highlighted />
    </div>
  );
}

function PayCard({ label, amount, color, highlighted = false }: { label: string; amount: number; color: string; highlighted?: boolean }) {
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: highlighted ? color : "#E2E8F0", backgroundColor: highlighted ? `${color}0F` : "white" }}>
      <p className="text-xs text-[#64748B]">{label}</p>
      <p className="mt-1 text-xl font-bold" style={{ color }}>{`$${fixed(amount)}`}</p>
    </div>
  );
}
