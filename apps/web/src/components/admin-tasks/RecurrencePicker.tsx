"use client";

import { Plus, Repeat, X } from "lucide-react";
import {
  KIND_LABEL,
  WEEKDAY_SHORT,
  addExcludedDate,
  formatDate,
  switchRecurrenceKind,
  toggleInOrder,
  toggleSorted,
  type Recurrence,
  type RecurrenceKind,
} from "@/lib/adminTasks";
import { openNativePicker } from "@/lib/nativePicker";
import { INPUT } from "./ui";

const KINDS: RecurrenceKind[] = ["none", "daily", "weekly", "monthly", "yearly"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromIsoDay = (v: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4">
      <div className="text-[15px] font-semibold text-[#374151]">{title}</div>
      {children}
    </div>
  );
}

function ChipButton({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={`min-h-9 min-w-9 rounded-lg border px-2.5 text-[13px] font-semibold ${
        on ? "border-[#0386FF] bg-[#0386FF] text-white" : "border-[#CBD5E1] bg-white text-[#374151] hover:border-[#94A3B8]"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * EnhancedRecurrencePicker (showEndDate): the type, its settings, and an
 * optional end date. Switching type clears the other types' lists, as in
 * Flutter. Clear removes the end date (it did nothing in Flutter).
 */
export function RecurrencePicker({ value, onChange }: { value: Recurrence; onChange: (r: Recurrence) => void }) {
  const today = new Date();
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-3 rounded-xl border border-[#D1D5DB] bg-[#F9FAFB] px-3 py-2">
        <Repeat size={18} className="text-[#0386FF]" aria-hidden="true" />
        <span className="flex flex-1 flex-col">
          <span className="text-xs text-[#6B7280]">Recurrence Type</span>
          <select
            value={value.type}
            onChange={(e) => onChange(switchRecurrenceKind(value, e.target.value as RecurrenceKind))}
            className="bg-transparent py-0.5 font-medium outline-none"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </span>
      </label>

      {value.type === "daily" ? (
        <Box title="Daily Recurrence Settings">
          <div className="text-[13px] font-medium text-[#6B7280]">Exclude days of the week</div>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_SHORT.map((name, i) => (
              <ChipButton key={name} on={value.excludedWeekdays.includes(i + 1)} onClick={() => onChange({ ...value, excludedWeekdays: toggleInOrder(value.excludedWeekdays, i + 1) })}>
                {name}
              </ChipButton>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#6B7280]">Exclude specific dates</span>
            <label className="relative inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-semibold text-[#0386FF] hover:bg-white">
              <Plus size={14} aria-hidden="true" /> Add Date
              <input
                type="date"
                aria-label="Add a date to exclude"
                min={isoDay(today)}
                max={isoDay(addDays(today, 365 * 2))}
                value=""
                onChange={(e) => {
                  const d = fromIsoDay(e.target.value);
                  if (d) onChange(addExcludedDate(value, d));
                }}
                onClick={(e) => openNativePicker(e.currentTarget)}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>
          {value.excludedDates.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {value.excludedDates.map((d) => (
                <span key={d.getTime()} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-[#374151]">
                  {formatDate(d, "MMM dd, yyyy")}
                  <button
                    type="button"
                    aria-label={`Remove ${formatDate(d, "MMM dd, yyyy")}`}
                    onClick={() => onChange({ ...value, excludedDates: value.excludedDates.filter((x) => x !== d) })}
                    className="rounded-full p-0.5 hover:bg-[#F1F5F9]"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </Box>
      ) : null}

      {value.type === "weekly" ? (
        <Box title="Weekly Recurrence Settings">
          <div className="text-[13px] font-medium text-[#6B7280]">Select days of the week</div>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_SHORT.map((name, i) => (
              <ChipButton key={name} on={value.selectedWeekdays.includes(i + 1)} onClick={() => onChange({ ...value, selectedWeekdays: toggleInOrder(value.selectedWeekdays, i + 1) })}>
                {name}
              </ChipButton>
            ))}
          </div>
        </Box>
      ) : null}

      {value.type === "monthly" ? (
        <Box title="Monthly Recurrence Settings">
          <div className="text-[13px] font-medium text-[#6B7280]">Select days of the month</div>
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
              <ChipButton key={day} label={`Day ${day}`} on={value.selectedMonthDays.includes(day)} onClick={() => onChange({ ...value, selectedMonthDays: toggleSorted(value.selectedMonthDays, day) })}>
                {day}
              </ChipButton>
            ))}
          </div>
        </Box>
      ) : null}

      {value.type === "yearly" ? (
        <Box title="Yearly Recurrence Settings">
          <div className="text-[13px] font-medium text-[#6B7280]">Select months</div>
          <div className="grid grid-cols-4 gap-1.5">
            {MONTHS.map((m, i) => (
              <ChipButton key={m} on={value.selectedMonths.includes(i + 1)} onClick={() => onChange({ ...value, selectedMonths: toggleSorted(value.selectedMonths, i + 1) })}>
                {m}
              </ChipButton>
            ))}
          </div>
        </Box>
      ) : null}

      {value.type !== "none" ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[#D1D5DB] bg-[#F9FAFB] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#374151]">End date (optional)</span>
            {value.endDate ? (
              <button type="button" onClick={() => onChange({ ...value, endDate: null })} className="rounded-lg px-2 py-1 text-[13px] font-semibold text-[#0386FF] hover:bg-white">
                Clear
              </button>
            ) : null}
          </div>
          <input
            type="date"
            aria-label="End date"
            min={isoDay(today)}
            max={isoDay(addDays(today, 365 * 3))}
            value={value.endDate ? isoDay(value.endDate) : ""}
            onChange={(e) => {
              const d = fromIsoDay(e.target.value);
              if (d) onChange({ ...value, endDate: d });
            }}
            className={INPUT}
          />
        </div>
      ) : null}
    </div>
  );
}

export { isoDay, fromIsoDay };
