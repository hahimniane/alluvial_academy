"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Clock, Plus, Trash2, UserPlus, X } from "lucide-react";
import {
  PRIORITIES,
  PRIORITY_LABEL,
  blankMultiRow,
  blankTask,
  formatDate,
  multiRowsProblem,
  tsFromDate,
  type MultiRow,
  type PickUser,
  type Task,
  type TaskPriority,
} from "@/lib/adminTasks";
import { createTask, loadPickUsers, newTaskId } from "@/lib/adminTasksData";
import { openNativePicker } from "@/lib/nativePicker";
import { fromIsoDay, isoDay } from "./RecurrencePicker";
import { UserPickerDialog } from "./UserPickerDialog";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_TEXT, Dialog, INPUT, useOnce, type Say } from "./ui";

const LABEL = "text-[12px] font-semibold text-[#374151]";

const plusDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/**
 * MultipleTaskCreationDialog: several tasks at once, each with optional
 * sub-tasks that become tasks of their own (created first, linked through
 * subTaskIds).
 */
export function MultiTaskDialog({ viewerUid, say, onClose }: { viewerUid: string; say: Say; onClose: () => void }) {
  const [rows, setRows] = useState<MultiRow[]>([blankMultiRow()]);
  const [pickingFor, setPickingFor] = useState<number | null>(null);
  const [users, setUsers] = useState<PickUser[]>([]);
  const opened = useRef(new Date()).current;
  const { busy, run } = useOnce();

  useEffect(() => {
    let live = true;
    loadPickUsers()
      .then((list) => live && setUsers(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const nameOf = useMemo(() => {
    const byId = new Map(users.map((u) => [u.id, u.name]));
    return (id: string) => byId.get(id) ?? "Unknown User";
  }, [users]);

  const patch = (i: number, p: Partial<MultiRow>) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const save = () =>
    run(async () => {
      const problem = multiRowsProblem(rows);
      if (problem) {
        say(problem, "error");
        return;
      }
      try {
        for (const row of rows) {
          const now = new Date();
          const due = row.dueDate ?? plusDays(now, 1);
          const common = (id: string): Task => ({
            ...blankTask(id, viewerUid),
            assignedTo: row.assignedTo,
            dueDate: tsFromDate(due),
            priority: row.priority,
            createdAt: tsFromDate(now),
            startDate: row.startDate ? tsFromDate(row.startDate) : null,
            publishedAt: tsFromDate(now),
            labels: row.labels,
          });
          const subTaskIds: string[] = [];
          for (const sub of row.subTasks) {
            if (!sub.trim()) continue;
            const id = newTaskId();
            await createTask({ ...common(id), title: sub.trim(), description: `Sub-task of: ${row.title.trim()}` });
            subTaskIds.push(id);
          }
          const id = newTaskId();
          await createTask({
            ...common(id),
            title: row.title.trim(),
            description: row.description.trim(),
            location: row.location.trim() ? row.location.trim() : null,
            startTime: row.startTime,
            endTime: row.endTime,
            subTaskIds,
          });
        }
        say(`${rows.length} task${rows.length === 1 ? "" : "s"} created successfully!`);
        onClose();
      } catch (e) {
        say(`Error creating tasks: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    });

  return (
    <>
      <Dialog
        label="Create Multiple Tasks"
        title={
          <span className="flex flex-col gap-0.5">
            <span>Create Multiple Tasks</span>
            <span className="text-[13px] font-normal text-[#64748B]">Add multiple tasks in one go</span>
          </span>
        }
        onClose={onClose}
        busy={busy}
        width={760}
        footer={
          <>
            <button type="button" className={BTN_SECONDARY} onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="button" className={BTN_PRIMARY} onClick={save} disabled={busy}>
              {busy ? "Creating…" : `Create ${rows.length} Task${rows.length === 1 ? "" : "s"}`}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-xl bg-[#EFF6FF] px-4 py-3 text-[13px] text-[#1E40AF]">
            <span className="font-semibold">
              Creating {rows.length} Task{rows.length === 1 ? "" : "s"}
            </span>{" "}
            — fill in the details for each task below.
          </div>
          {rows.map((row, i) => (
            <section key={i} aria-label={`Task ${i + 1}`} className="flex flex-col gap-3 rounded-2xl border border-[#E5E7EB] p-4">
              <div className="flex items-center justify-between">
                <h3 className="m-0 text-[15px] font-bold">Task {i + 1}</h3>
                {rows.length > 1 ? (
                  <button type="button" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-semibold text-[#DC2626] hover:bg-[#FEF2F2]" onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}>
                    <Trash2 size={14} aria-hidden="true" /> Remove task
                  </button>
                ) : null}
              </div>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Task title *</span>
                <input value={row.title} onChange={(e) => patch(i, { title: e.target.value })} placeholder="Enter a descriptive title" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Description (optional)</span>
                <textarea value={row.description} onChange={(e) => patch(i, { description: e.target.value })} rows={2} placeholder="Add more details about this task" className={INPUT} />
              </label>
              <div className="grid gap-3 md:grid-cols-[1fr_160px]">
                <div className="flex flex-col gap-1">
                  <span className={LABEL}>Assign to *</span>
                  <button
                    type="button"
                    onClick={() => setPickingFor(i)}
                    className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-left hover:border-[#94A3B8]"
                  >
                    {row.assignedTo.length === 0 ? (
                      <span className="flex items-center gap-2 text-[#9CA3AF]">
                        <UserPlus size={15} aria-hidden="true" /> Tap to select users
                      </span>
                    ) : (
                      row.assignedTo.map((id) => (
                        <span key={id} className="rounded-full bg-[#DBEAFE] px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                          {nameOf(id)}
                        </span>
                      ))
                    )}
                  </button>
                </div>
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Priority</span>
                  <select value={row.priority} onChange={(e) => patch(i, { priority: e.target.value as TaskPriority })} className={INPUT}>
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <RowDate label="Start Date" shown={row.startDate ?? opened} min={plusDays(opened, -365)} onPick={(d) => patch(i, { startDate: d })} />
                <RowDate label="Due Date *" shown={row.dueDate ?? plusDays(opened, 1)} min={plusDays(opened, -365)} onPick={(d) => patch(i, { dueDate: d })} />
              </div>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Location (optional)</span>
                <input value={row.location} onChange={(e) => patch(i, { location: e.target.value })} placeholder="e.g. Office, Remote" className={INPUT} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <RowTime label="Start Time" value={row.startTime} onPick={(v) => patch(i, { startTime: v })} />
                <RowTime label="End Time" value={row.endTime} onPick={(v) => patch(i, { endTime: v })} />
              </div>
              <LabelsField labels={row.labels} onChange={(labels) => patch(i, { labels })} />
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className={LABEL}>Sub-tasks (optional)</span>
                  <button type="button" className={BTN_TEXT} onClick={() => patch(i, { subTasks: [...row.subTasks, ""] })}>
                    <Plus size={14} aria-hidden="true" /> Add
                  </button>
                </div>
                {row.subTasks.length === 0 ? (
                  <p className="m-0 text-[13px] text-[#9CA3AF]">No sub-tasks. Click Add to create one.</p>
                ) : (
                  row.subTasks.map((s, k) => (
                    <div key={k} className="flex items-center gap-2">
                      <input
                        value={s}
                        onChange={(e) => patch(i, { subTasks: row.subTasks.map((x, j) => (j === k ? e.target.value : x)) })}
                        placeholder={`Sub-task ${k + 1}`}
                        aria-label={`Sub-task ${k + 1}`}
                        className={INPUT}
                      />
                      <button type="button" aria-label={`Remove sub-task ${k + 1}`} onClick={() => patch(i, { subTasks: row.subTasks.filter((_, j) => j !== k) })} className="rounded-lg p-2 text-[#DC2626] hover:bg-[#FEF2F2]">
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          ))}
          <button type="button" className={`${BTN_SECONDARY} self-start`} onClick={() => setRows((cur) => [...cur, blankMultiRow()])}>
            <Plus size={16} aria-hidden="true" /> Add Another Task
          </button>
        </div>
      </Dialog>
      {pickingFor !== null ? (
        <UserPickerDialog
          title="Select Users"
          subtitle="Tap on users below to select"
          selected={rows[pickingFor]?.assignedTo ?? []}
          multiple
          searchable={false}
          secondLine="email"
          confirmLabel={(n) => `Done (${n})`}
          allowEmpty
          onConfirm={(ids) => patch(pickingFor, { assignedTo: ids })}
          onClose={() => setPickingFor(null)}
        />
      ) : null}
    </>
  );
}

function RowDate({ label, shown, min, onPick }: { label: string; shown: Date; min: Date; onPick: (d: Date) => void }) {
  return (
    <label className="relative flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 hover:border-[#94A3B8]">
      <CalendarDays size={16} className="text-[#6B7280]" aria-hidden="true" />
      <span className="flex flex-col">
        <span className="text-[11px] font-semibold text-[#6B7280]">{label}</span>
        <span className="font-semibold">{formatDate(shown, "MMM d, yyyy")}</span>
      </span>
      <input
        type="date"
        aria-label={label}
        min={isoDay(min)}
        max="2101-01-01"
        value={isoDay(shown)}
        onChange={(e) => {
          const d = fromIsoDay(e.target.value);
          if (d) onPick(d);
        }}
        onClick={(e) => openNativePicker(e.currentTarget)}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
    </label>
  );
}

function RowTime({ label, value, onPick }: { label: string; value: string | null; onPick: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2.5 rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2">
      <Clock size={16} className="text-[#6B7280]" aria-hidden="true" />
      <span className="flex flex-1 flex-col">
        <span className="text-[11px] font-semibold text-[#6B7280]">{label}</span>
        <input
          type="time"
          aria-label={label}
          value={value ?? ""}
          onChange={(e) => {
            if (/^\d{2}:\d{2}$/.test(e.target.value)) onPick(e.target.value);
          }}
          className="bg-transparent font-semibold outline-none"
        />
        {value ? null : <span className="text-[11px] text-[#9CA3AF]">Tap to set</span>}
      </span>
    </label>
  );
}

function LabelsField({ labels, onChange }: { labels: string[]; onChange: (l: string[]) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim();
    if (t && !labels.includes(t)) onChange([...labels, t]);
    if (t && !labels.includes(t)) setText("");
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className={LABEL}>Labels (optional)</span>
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add label"
          aria-label="Add label"
          className={INPUT}
        />
        <button type="button" className={BTN_SECONDARY} onClick={add}>
          Add
        </button>
      </div>
      {labels.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {labels.map((l) => (
            <span key={l} className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-xs font-semibold">
              {l}
              <button type="button" aria-label={`Remove label ${l}`} onClick={() => onChange(labels.filter((x) => x !== l))} className="rounded-full hover:bg-[#E5E7EB]">
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
