"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Flag, MapPin, Paperclip, Plus, Tag, UserPlus, X } from "lucide-react";
import {
  NO_RECURRENCE,
  NO_VALID_FILES,
  PRIORITIES,
  PRIORITY_COLOR,
  blankTask,
  extensionOf,
  fileAllowed,
  fileIcon,
  formatDate,
  formatFileSize,
  legacyFromKind,
  recurrenceDescription,
  recurrenceForEdit,
  tsFromDate,
  tsToDate,
  type LegacyRecurrence,
  type PickUser,
  type Recurrence,
  type Task,
  type TaskAttachment,
  type TaskPriority,
} from "@/lib/adminTasks";
import { createTask, loadPickUsers, newTaskId, updateTask, uploadAttachment } from "@/lib/adminTasksData";
import { openNativePicker } from "@/lib/nativePicker";
import { RecurrencePicker, fromIsoDay, isoDay } from "./RecurrencePicker";
import { UserPickerDialog } from "./UserPickerDialog";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_TEXT, Dialog, INPUT, useOnce, type Say } from "./ui";

const LABEL = "text-[11px] font-bold uppercase tracking-wide text-[#6B7280]";

/**
 * AddEditTaskDialog: new task, or edit an existing one. The creator edits
 * everything; anyone else only the description (the rest is shown read-only).
 */
export function TaskEditDialog({
  task,
  viewerUid,
  names,
  say,
  onClose,
}: {
  task: Task | null;
  viewerUid: string;
  names: Map<string, string>;
  say: Say;
  onClose: () => void;
}) {
  const isCreator = !task || task.createdBy === viewerUid;
  const opened = useRef(new Date()).current;
  const [title, setTitle] = useState(task?.title ?? "");
  const [titleError, setTitleError] = useState("");
  const [description, setDescription] = useState(task?.description ?? "");
  const [assignedTo, setAssignedTo] = useState<string[]>(task?.assignedTo ?? []);
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "medium");
  const [startDate, setStartDate] = useState<Date>(() => (task?.startDate ? tsToDate(task.startDate) : opened));
  const [startChanged, setStartChanged] = useState(false);
  const [dueDate, setDueDate] = useState<Date>(() => {
    if (task?.dueDate) return tsToDate(task.dueDate);
    const d = new Date(opened);
    d.setDate(d.getDate() + 1);
    return d;
  });
  const [dueChanged, setDueChanged] = useState(false);
  const [recurrence, setRecurrence] = useState<Recurrence>(() => (task ? recurrenceForEdit(task, opened) : { ...NO_RECURRENCE }));
  const [recurrenceType, setRecurrenceType] = useState<LegacyRecurrence>(task?.recurrenceType ?? "none");
  const [labels, setLabels] = useState<string[]>(task?.labels ?? []);
  const [location, setLocation] = useState(task?.location ?? "");
  const [showMore, setShowMore] = useState(false);
  const [pending, setPending] = useState<File[]>([]);
  const [picking, setPicking] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [users, setUsers] = useState<PickUser[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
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

  const userName = useMemo(() => {
    const byId = new Map(users.map((u) => [u.id, u.name]));
    return (id: string) => byId.get(id) ?? names.get(id) ?? id;
  }, [users, names]);

  const save = (asDraft: boolean) =>
    run(async () => {
      if (isCreator && !title.trim()) {
        setTitleError("Title is required");
        say("Please fill in all required fields.", "error");
        return;
      }
      if (assignedTo.length === 0) {
        say("Please assign the task to at least one user.", "error");
        return;
      }
      try {
        const now = new Date();
        const id = task?.id ?? newTaskId();
        const attachments: TaskAttachment[] = [...(task?.attachments ?? [])];
        for (const file of pending) attachments.push(await uploadAttachment(file, id));
        const base = task ?? { ...blankTask(id, viewerUid), createdAt: tsFromDate(now) };
        const next: Task = {
          ...base,
          id,
          title: isCreator ? title.trim() : base.title,
          description: description.trim(),
          createdBy: task?.createdBy ?? viewerUid,
          assignedTo: isCreator ? assignedTo : base.assignedTo,
          dueDate: isCreator && (dueChanged || !base.dueDate) ? tsFromDate(dueDate) : base.dueDate ?? tsFromDate(now),
          priority: isCreator ? priority : base.priority,
          isRecurring: isCreator ? recurrence.type !== "none" : base.isRecurring,
          recurrenceType: isCreator ? recurrenceType : base.recurrenceType,
          recurrence: isCreator ? recurrence : base.recurrence,
          attachments,
          startDate: isCreator ? (startChanged || !base.startDate ? tsFromDate(startDate) : base.startDate) : (base.startDate ?? tsFromDate(now)),
          isDraft: asDraft,
          publishedAt: asDraft ? base.publishedAt : (base.publishedAt ?? tsFromDate(now)),
          location: isCreator ? (location.trim() ? location.trim() : base.location) : base.location,
          labels: isCreator ? labels : base.labels,
        };
        if (task) await updateTask(next);
        else await createTask(next);
        say(task ? "Task updated successfully!" : asDraft ? "Draft saved successfully!" : "Task published successfully!");
        onClose();
      } catch {
        say("Failed to save task. Please try again.", "error");
      }
    });

  const pickFiles = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const valid = files.filter((f) => fileAllowed(f.name, f.size));
    if (valid.length === 0) {
      say(NO_VALID_FILES, "error");
      return;
    }
    setPending((cur) => [...cur, ...valid]);
  };

  const primaryLabel = !task ? "Publish Task" : task.isDraft ? "Publish Draft" : "Update";

  return (
    <>
      <Dialog
        label={task ? "Edit Task" : "New Task"}
        title={task ? "Edit Task" : "New Task"}
        onClose={onClose}
        busy={busy}
        width={640}
        footer={
          <>
            <button type="button" className={`${BTN_TEXT} mr-auto`} disabled={busy} onClick={() => save(true)}>
              Save Draft
            </button>
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => save(false)}>
              {busy ? "Saving…" : primaryLabel}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {isCreator ? (
            <>
              <div>
                <input
                  autoFocus
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (e.target.value.trim()) setTitleError("");
                  }}
                  placeholder="What needs to be done?"
                  aria-label="Title"
                  aria-invalid={!!titleError}
                  className="w-full border-0 border-b border-[#E5E7EB] bg-transparent pb-2 text-xl font-semibold outline-none placeholder:text-[#9CA3AF] focus:border-[#0386FF]"
                />
                {titleError ? <p className="mt-1 text-[13px] font-semibold text-[#DC2626]">{titleError}</p> : null}
              </div>

              <div className="grid gap-4 md:grid-cols-[1fr_180px]">
                <div className="flex flex-col gap-1.5">
                  <span className={LABEL}>Assigned to</span>
                  <button
                    type="button"
                    onClick={() => setPicking(true)}
                    className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-[10px] border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-left hover:border-[#CBD5E1]"
                  >
                    {assignedTo.length === 0 ? (
                      <span className="flex items-center gap-2 text-[#9CA3AF]">
                        <UserPlus size={16} aria-hidden="true" /> Select users
                      </span>
                    ) : (
                      assignedTo.map((id) => (
                        <span key={id} className="inline-flex items-center gap-1 rounded-full bg-[#DBEAFE] px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                          {userName(id)}
                        </span>
                      ))
                    )}
                  </button>
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className={LABEL}>Priority</span>
                  <span className="flex min-h-11 items-center gap-2 rounded-[10px] px-3" style={{ background: `${PRIORITY_COLOR[priority]}1A` }}>
                    <Flag size={15} style={{ color: PRIORITY_COLOR[priority] }} aria-hidden="true" />
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as TaskPriority)}
                      className="flex-1 bg-transparent font-bold uppercase outline-none"
                      style={{ color: PRIORITY_COLOR[priority] }}
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </span>
                </label>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className={LABEL}>Schedule</span>
                <div className="grid grid-cols-2 gap-3">
                  <DateBox
                    label="Starts"
                    value={startDate}
                    onPick={(d) => {
                      setStartDate(d);
                      setStartChanged(true);
                    }}
                  />
                  <DateBox
                    label="Due date"
                    value={dueDate}
                    onPick={(d) => {
                      setDueDate(d);
                      setDueChanged(true);
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className={LABEL}>Recurrence</span>
                <RecurrencePicker
                  value={recurrence}
                  onChange={(r) => {
                    setRecurrence(r);
                    setRecurrenceType(legacyFromKind(r.type));
                  }}
                />
                {recurrence.type !== "none" ? (
                  <p className="m-0 rounded-lg bg-[#EFF6FF] px-3 py-2 text-[13px] font-medium text-[#1D4ED8]">{recurrenceDescription(recurrence)}</p>
                ) : null}
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3 rounded-xl bg-[#F9FAFB] p-4">
              <ReadOnly label="Title" value={task?.title ?? ""} />
              <div className="grid gap-3 md:grid-cols-2">
                <ReadOnly label="Assigned To" value={assignedTo.map(userName).join(", ")} />
                <ReadOnly label="Priority" value={(task?.priority ?? "medium").toUpperCase()} />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <ReadOnly label="Due Date" value={task?.dueDate ? formatDate(tsToDate(task.dueDate), "MMM dd, yyyy • h:mm a") : ""} />
                <ReadOnly label="Recurrence" value={recurrenceDescription(task?.recurrence ?? NO_RECURRENCE)} />
              </div>
              {task?.location || (task?.labels.length ?? 0) > 0 ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {task?.location ? <ReadOnly label="Location" value={task.location} /> : null}
                  {task && task.labels.length > 0 ? <ReadOnly label="Tags" value={task.labels.join(", ")} /> : null}
                </div>
              ) : null}
            </div>
          )}

          <label className="flex flex-col gap-1.5">
            <span className={LABEL}>Description</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="Add details, subtasks or files" className={INPUT} />
          </label>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className={LABEL}>Attachments</span>
              {isCreator ? (
                <button type="button" className={BTN_TEXT} onClick={() => fileInput.current?.click()}>
                  <Paperclip size={15} aria-hidden="true" /> Add File
                </button>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  pickFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {(task?.attachments.length ?? 0) === 0 && pending.length === 0 ? (
              <p className="m-0 text-[13px] text-[#9CA3AF]">No attachments</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {task?.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 rounded-lg bg-[#F9FAFB] px-3 py-2 text-[13px]">
                    <span aria-hidden="true">{fileIcon(a.fileType)}</span>
                    <span className="flex-1 truncate font-medium">{a.originalName}</span>
                    <span className="text-[#6B7280]">{formatFileSize(a.fileSize)}</span>
                  </li>
                ))}
                {pending.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg bg-[#EFF6FF] px-3 py-2 text-[13px]">
                    <span aria-hidden="true">{fileIcon(extensionOf(f.name))}</span>
                    <span className="flex-1 truncate font-medium">{f.name}</span>
                    <span className="text-[#6B7280]">{formatFileSize(f.size)}</span>
                    <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setPending((cur) => cur.filter((_, j) => j !== i))} className="rounded p-0.5 hover:bg-white">
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {isCreator ? (
            <div className="flex flex-col gap-3">
              <button type="button" className={`${BTN_TEXT} self-start`} aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}>
                <MapPin size={15} aria-hidden="true" /> Add location &amp; tags
              </button>
              {showMore ? (
                <div className="flex flex-col gap-3 rounded-xl border border-[#E5E7EB] p-4">
                  <label className="flex flex-col gap-1.5">
                    <span className={LABEL}>Location</span>
                    <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Add location" className={INPUT} />
                  </label>
                  <div className="flex flex-col gap-1.5">
                    <span className={LABEL}>Tags</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {labels.map((l, i) => (
                        <span key={`${l}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-xs font-semibold text-[#374151]">
                          <Tag size={11} aria-hidden="true" />
                          {l}
                          <button type="button" aria-label={`Remove tag ${l}`} onClick={() => setLabels((cur) => cur.filter((_, j) => j !== i))} className="rounded-full hover:bg-[#E5E7EB]">
                            <X size={12} aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                      <button type="button" className={BTN_TEXT} onClick={() => setTagOpen(true)}>
                        <Plus size={14} aria-hidden="true" /> Add Tag
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Dialog>
      {picking ? (
        <UserPickerDialog
          title="Select Team Members"
          selected={assignedTo}
          multiple
          searchHint="Search by name or role"
          secondLine="role"
          confirmLabel={(n) => `Confirm Selection (${n})`}
          allowEmpty
          onConfirm={setAssignedTo}
          onClose={() => setPicking(false)}
        />
      ) : null}
      {tagOpen ? (
        <TagDialog
          onAdd={(t) => {
            // An empty tag is not added (Flutter added an empty label).
            if (t.trim()) setLabels((cur) => [...cur, t.trim()]);
          }}
          onClose={() => setTagOpen(false)}
        />
      ) : null}
    </>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className={LABEL}>{label}</span>
      <span className="text-[14px] text-[#111827]">{value || "—"}</span>
    </div>
  );
}

function DateBox({ label, value, onPick }: { label: string; value: Date; onPick: (d: Date) => void }) {
  return (
    <label className="relative flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#F3F4F6] bg-[#F9FAFB] px-3 py-3 hover:border-[#CBD5E1]">
      <CalendarDays size={18} className="text-[#6B7280]" aria-hidden="true" />
      <span className="flex flex-col">
        <span className="text-[10px] font-bold uppercase tracking-wide text-[#6B7280]">{label}</span>
        <span className="font-semibold text-[#111827]">{formatDate(value, "MMM d, yyyy")}</span>
      </span>
      <input
        type="date"
        aria-label={label}
        min="2020-01-01"
        max="2030-01-01"
        value={isoDay(value)}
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

function TagDialog({ onAdd, onClose }: { onAdd: (t: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const submit = () => {
    onAdd(text);
    onClose();
  };
  return (
    <Dialog
      label="Add Tag"
      title="Add Tag"
      onClose={onClose}
      width={380}
      footer={
        <>
          <button type="button" className={BTN_SECONDARY} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={BTN_PRIMARY} onClick={submit}>
            Add
          </button>
        </>
      }
    >
      <input
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Enter tag name"
        aria-label="Tag name"
        className={INPUT}
      />
    </Dialog>
  );
}
