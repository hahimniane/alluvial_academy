"use client";

import { BadgeCheck, CheckCircle2, ClipboardList, Download } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { tr } from "@/lib/i18n";
import {
  auditMonthIsOver,
  auditMonthOpeningDay,
  adminAuditsCsv,
  amountFieldText,
  approveCheck,
  ceoFieldsWrite,
  formBreakdownRows,
  leaderFinalPayPreview,
  leaderPayApproved,
  sortedLeaders,
  type AdminAudit,
} from "@/lib/adminAudit";
import { fixed } from "@/lib/adminAuditPay";
import { callableMessage, loadAdminAudit, loadAdminAudits, resolveFormTitles, saveCeoFields, setLeaderPayApproved } from "@/lib/adminAuditData";
import { FIELD } from "../ui";
import { askFlutter, downloadCsv, hasFlutterFrame } from "./bridge";

type Say = (text: string, tone?: "plain" | "ok" | "error") => void;
type Fields = { ceoNotes: string; basePay: string; bonus: string; paycut: string; rationale: string };

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** DateFormat.yMMMd() (en_US). */
const yMMMd = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

const fieldsOf = (a: AdminAudit): Fields => ({
  ceoNotes: a.ceoNotes,
  basePay: amountFieldText(a.leaderBasePayUsd),
  bonus: amountFieldText(a.ceoBonusMonthlyUsd),
  paycut: amountFieldText(a.ceoPaycutMonthlyUsd),
  rationale: a.ceoAdjustmentRationale,
});

/** The Admins view of the Audits screen: leader audits, leader pay and CEO notes. */
export function LeaderAudits({ yearMonth, reloadKey, generating, say }: { yearMonth: string; reloadKey: number; generating: boolean; say: Say }) {
  const [audits, setAudits] = useState<AdminAudit[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fields, setFields] = useState<Fields>({ ceoNotes: "", basePay: "", bonus: "", paycut: "", rationale: "" });
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [titles, setTitles] = useState<Record<string, string> | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await loadAdminAudits(yearMonth);
      setAudits(list);
      setSelectedId((current) => {
        const keep = current && list.some((a) => a.id === current) ? current : (list[0]?.id ?? null);
        const pick = list.find((a) => a.id === keep);
        setFields(pick ? fieldsOf(pick) : { ceoNotes: "", basePay: "", bonus: "", paycut: "", rationale: "" });
        return keep;
      });
    } catch {
      setAudits([]);
    }
  }, [yearMonth]);

  useEffect(() => {
    setAudits(null);
    void load();
  }, [load, reloadKey]);

  const selected = audits?.find((a) => a.id === selectedId) ?? audits?.[0] ?? null;

  useEffect(() => {
    if (!selected) return;
    setTitles(null);
    let live = true;
    resolveFormTitles(selected.formsBreakdown.map(([id]) => id))
      .then((t) => live && setTitles(t))
      .catch(() => live && setTitles({}));
    return () => {
      live = false;
    };
    // Titles depend on the selected leader only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const leaders = useMemo(() => sortedLeaders(audits ?? []), [audits]);
  const flutter = hasFlutterFrame();

  const patch = (id: string, change: Partial<AdminAudit>) => setAudits((list) => (list ?? []).map((a) => (a.id === id ? { ...a, ...change } : a)));

  /** saveNotes: false when nothing was saved. */
  const saveNotes = async (audit: AdminAudit): Promise<boolean> => {
    const write = ceoFieldsWrite(fields);
    if (!write) {
      say(tr("Amounts must be numbers, like 1500 or 1500.50. Nothing was saved."));
      return false;
    }
    setSaving(true);
    try {
      await saveCeoFields(audit.id, write);
      patch(audit.id, {
        ceoNotes: write.ceoNotes,
        ceoBonusMonthlyUsd: write.ceoBonusMonthlyUsd,
        ceoPaycutMonthlyUsd: write.ceoPaycutMonthlyUsd,
        ceoAdjustmentRationale: write.ceoAdjustmentRationale,
        leaderBasePayUsd: write.leaderBasePayUsd,
      });
      setFields((f) => ({
        ...f,
        basePay: amountFieldText(write.leaderBasePayUsd),
        bonus: amountFieldText(write.ceoBonusMonthlyUsd),
        paycut: amountFieldText(write.ceoPaycutMonthlyUsd),
      }));
      say(tr("Save notes"));
      return true;
    } catch (e) {
      say(`${tr("Error")}: ${callableMessage(e)}`);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const setApproved = async (audit: AdminAudit, approve: boolean) => {
    if (approve) {
      const check = approveCheck(fields.basePay);
      if (check === "invalidAmount") return say(tr("Amounts must be numbers, like 1500 or 1500.50. Nothing was saved."));
      if (check === "needsPay") return say(tr("Enter the pay for the month first."));
    }
    setApproving(true);
    try {
      if (approve && !(await saveNotes(audit))) return;
      await setLeaderPayApproved(audit.id, approve);
      const fresh = await loadAdminAudit(audit.id);
      if (fresh) {
        patch(audit.id, {
          leaderBasePayUsd: fresh.leaderBasePayUsd,
          leaderPayStatus: fresh.leaderPayStatus,
          leaderNetPayUsd: fresh.leaderNetPayUsd,
          leaderPayApprovedByName: fresh.leaderPayApprovedByName,
          leaderPayApprovedAt: fresh.leaderPayApprovedAt,
        });
      }
    } catch (e) {
      say(callableMessage(e));
    } finally {
      setApproving(false);
    }
  };

  const exportCsv = () => {
    if (!audits || audits.length === 0) return say(tr("No admin audits to export for this month."));
    try {
      say(tr("Generating CSV"));
      downloadCsv(adminAuditsCsv(audits), `admin_audits_${yearMonth}.csv`);
      say(tr("CSV exported"), "ok");
    } catch {
      say(tr("Could not export the CSV."), "error");
    }
  };

  if (audits === null) {
    return (
      <div className="grid flex-1 place-items-center" role="status" aria-label={tr("Loading")}>
        <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#0078D4]" />
      </div>
    );
  }
  if (!selected) {
    return (
      <div className="grid flex-1 place-items-center px-6 text-center">
        <div>
          <p className="text-base font-semibold text-[#374151]">{tr("No admin audits for {month}", { month: yearMonth })}</p>
          <p className="mt-1 text-sm text-[#6B7280]">{tr('Click "Generate Audits" to compute admin metrics')}</p>
        </div>
      </div>
    );
  }

  const locked = leaderPayApproved(selected);
  const monthOver = auditMonthIsOver(selected.yearMonth);
  const finalPay = leaderFinalPayPreview(selected, fields);
  const breakdown = formBreakdownRows(selected).slice(0, 40);

  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[260px] flex-1">
          <span className="text-xs font-semibold text-[#64748B]">{tr("Viewing")}</span>
          <select
            value={selected.id}
            onChange={(e) => {
              const a = (audits ?? []).find((x) => x.id === e.target.value);
              if (!a) return;
              setSelectedId(a.id);
              setFields(fieldsOf(a));
            }}
            className={`${FIELD} mt-1`}
          >
            {leaders.map((a) => (
              <option key={a.id} value={a.id} title={leaderTip(a)}>
                {`${a.adminName} (${a.overallScore}%)`}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!flutter}
          onClick={() => askFlutter({ type: "openLeaderEvaluation", auditId: selected.id })}
          className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          <ClipboardList size={18} aria-hidden />
          {tr("Open evaluation")}
        </button>
        <button type="button" onClick={exportCsv} disabled={audits.length === 0} className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm font-semibold disabled:opacity-50">
          <Download size={18} aria-hidden />
          {tr("Export admin CSV")}
        </button>
      </div>
      <p className="mt-1 text-xs text-[#64748B]">{`${tr("Forms")} ${selected.formComplianceScore}% · ${tr("Tasks eff.")} ${selected.taskEfficiencyScore}%`}</p>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-[#E5E5E5] bg-white p-4">
          <h2 className="text-sm font-bold">{tr("Monthly payment adjustments")}</h2>
          <p className="mt-0.5 text-[11px] text-[#64748B]">{tr("Optional monthly amounts. Add a short justification when either amount is set.")}</p>
          <h3 className="mt-3 text-xs font-bold">{tr("Leader pay")}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
            <span>
              {selected.leadershipHours > 0
                ? tr("Leadership hours this month: {hours} h, {amount} from timesheets", { hours: fixed(selected.leadershipHours, 1), amount: usd(selected.leadershipHoursPayUsd) })
                : tr("No leadership hours clocked this month.")}
            </span>
            {!locked && selected.leadershipHoursPayUsd > 0 ? (
              <button type="button" onClick={() => setFields((f) => ({ ...f, basePay: fixed(selected.leadershipHoursPayUsd) }))} className="font-semibold text-[#0078D4]">
                {tr("Use this amount")}
              </button>
            ) : null}
          </div>
          <Amount label={tr("Pay for the month (USD)")} value={fields.basePay} disabled={locked} onChange={(v) => setFields((f) => ({ ...f, basePay: v }))} />
          <Amount label={tr("Bonus (monthly, USD)")} value={fields.bonus} disabled={locked} onChange={(v) => setFields((f) => ({ ...f, bonus: v }))} />
          <Amount label={tr("Pay cut (monthly, USD)")} value={fields.paycut} disabled={locked} onChange={(v) => setFields((f) => ({ ...f, paycut: v }))} />
          <label className="mt-3 block">
            <span className="text-xs font-semibold text-[#475569]">{tr("Justification (bonus or pay cut)")}</span>
            <textarea value={fields.rationale} onChange={(e) => setFields((f) => ({ ...f, rationale: e.target.value }))} rows={3} className={`${FIELD} mt-1`} />
          </label>
          <p className="mt-3 text-sm font-bold">{tr("Final pay: {amount}", { amount: usd(finalPay) })}</p>
          <p className="mt-0.5 text-[11px] text-[#64748B]">{locked ? tr("Reopen the pay to change these amounts.") : tr("Pay for the month + bonus − pay cut. Finance counts it once approved.")}</p>
          {!locked && !monthOver ? (
            <p className="mt-3 rounded-md border border-[#FDBA74] bg-[#FFF7ED] px-3 py-2 text-xs text-[#9A3412]">
              {tr("This month is still running. Pay can be approved from {date}, New York time.", { date: yMMMd(auditMonthOpeningDay(selected.yearMonth)) })}
            </p>
          ) : null}
          <div className="mt-3">
            {locked ? (
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#059669]" aria-hidden />
                <p className="flex-1 text-xs font-semibold text-[#047857]">
                  {tr("Approved by {name} on {date}: {amount}", {
                    name: selected.leaderPayApprovedByName,
                    date: selected.leaderPayApprovedAt ? yMMMd(selected.leaderPayApprovedAt) : "",
                    amount: usd(selected.leaderNetPayUsd),
                  })}
                </p>
                <button type="button" disabled={approving} onClick={() => void setApproved(selected, false)} className="rounded-md px-3 py-1.5 text-sm font-semibold text-[#0078D4] disabled:opacity-50">
                  {tr("Reopen")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={approving || saving || !monthOver}
                onClick={() => void setApproved(selected, true)}
                className="inline-flex items-center gap-2 rounded-full bg-[#0078D4] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {approving ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <BadgeCheck size={16} aria-hidden />}
                {tr("Approve pay")}
              </button>
            )}
          </div>
          <label className="mt-5 block">
            <span className="text-xs font-bold">{tr("CEO notes")}</span>
            <textarea value={fields.ceoNotes} onChange={(e) => setFields((f) => ({ ...f, ceoNotes: e.target.value }))} rows={6} className={`${FIELD} mt-1`} />
          </label>
          <button type="button" disabled={saving} onClick={() => void saveNotes(selected)} className="mt-2 rounded-md bg-[#0F172A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {saving ? tr("Saving...") : tr("Save notes")}
          </button>
        </div>

        <div className="rounded-lg border border-[#E5E5E5] bg-white p-4">
          <h2 className="text-sm font-bold">{tr("Submissions by form")}</h2>
          {titles === null ? (
            <div className="grid place-items-center py-8" role="status" aria-label={tr("Loading")}>
              <span className="h-7 w-7 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#0078D4]" />
            </div>
          ) : breakdown.length === 0 ? (
            <p className="mt-2 text-xs text-[#64748B]">{tr("No per-form breakdown")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-[#F1F5F9] text-sm">
              {breakdown.map(([id, count]) => (
                <li key={id} className="flex items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate" title={id}>
                    {id === "_unknown" ? tr("Unknown form") : (titles[id] ?? id)}
                  </span>
                  <span className="font-semibold">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {generating ? <p className="mt-3 text-xs text-[#64748B]">{tr("Generating...")}</p> : null}
    </section>
  );
}

function leaderTip(a: AdminAudit): string {
  return [
    a.adminEmail,
    `${tr("Forms submitted")}: ${a.formsSubmitted}`,
    `${tr("Tasks completed")}: ${a.tasksCompleted} / ${a.totalTasksAssigned}`,
    `${tr("Overdue")}: ${a.tasksOverdue}`,
    `${tr("Acknowledged")}: ${a.tasksAcknowledged} / ${a.totalTasksAssigned}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function Amount({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <label className="mt-3 block">
      <span className="text-xs font-semibold text-[#475569]">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} inputMode="decimal" className={`${FIELD} mt-1 disabled:bg-[#F8FAFC] disabled:text-[#64748B]`} />
    </label>
  );
}
