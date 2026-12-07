"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  Flag,
  MoreVertical,
  Paperclip,
  Pencil,
  RefreshCw,
  Repeat,
  Trash2,
  User,
  UserCheck,
  X,
} from "lucide-react";
import {
  NO_VALID_FILES,
  PRIORITY_COLOR,
  PRIORITY_LABEL,
  STATUSES,
  STATUS_COLOR,
  STATUS_LABEL,
  TASK_DECISION_LABELS,
  TRADE_FAILURE_TEXT,
  canOffer,
  canTake,
  canWithdraw,
  fileAllowed,
  fileIcon,
  formatDate,
  formatFileSize,
  formatYMMMdJm,
  fullNameOf,
  isNoMatchApplicationTask,
  isTaskCreator,
  occurrenceText,
  openedAtFor,
  recurrenceDescription,
  takeConfirmText,
  tradeStateOfTask,
  tsToDate,
  upcomingOccurrences,
  withStatus,
  type Task,
  type TaskAttachment,
  type TaskStatus,
} from "@/lib/adminTasks";
import { decisionActor, mergeDecisions, type Decision } from "@/lib/adminUsersActions";
import {
  addAttachment,
  addComment,
  deleteComment,
  listenComments,
  listenTaskDecisions,
  loadDetailName,
  loadUserDoc,
  offerTask,
  recordTaskViewed,
  removeAttachment,
  takeTask,
  tradeFailureOf,
  updateComment,
  updateTask,
  uploadAttachment,
  withdrawOffer,
  type TaskComment,
} from "@/lib/adminTasksData";
import { BTN_SECONDARY, ConfirmDialog, Dialog, INPUT, Pill, useOnce, type Say } from "./ui";

/**
 * TaskDetailsView + TaskTradeBar, as QuickTasksScreen shows them in one
 * dialog. `task` is the live copy from the page's list.
 */
export function TaskDetailsDialog({
  task,
  viewerUid,
  viewerEmail,
  names,
  say,
  onEdit,
  onClose,
}: {
  task: Task;
  viewerUid: string;
  viewerEmail: string | null;
  names: Map<string, string>;
  say: Say;
  onEdit: () => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [notes, setNotes] = useState("");
  const [detailNames, setDetailNames] = useState<Map<string, string>>(new Map());
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<TaskAttachment | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { busy, run } = useOnce();
  const now = new Date();
  const isCreator = isTaskCreator(task, viewerUid, viewerEmail);

  useEffect(() => {
    void recordTaskViewed(task.id);
    // Once per open, as TaskDetailsView.initState.
  }, [task.id]);

  const ids = useMemo(() => [task.createdBy, ...task.assignedTo].map((x) => x.trim()).filter(Boolean), [task.createdBy, task.assignedTo]);
  useEffect(() => {
    let live = true;
    for (const id of ids) {
      if (names.has(id) || detailNames.has(id)) continue;
      void loadDetailName(id).then((n) => live && setDetailNames((cur) => new Map(cur).set(id, n)));
    }
    return () => {
      live = false;
    };
  }, [ids, names, detailNames]);

  const nameOf = (id: string) => {
    const key = id.trim();
    const listName = names.get(key);
    if (listName && listName !== "Loading..." && listName !== "...") return listName;
    return detailNames.get(key) ?? "Loading...";
  };

  const assignees = task.assignedTo.map((x) => x.trim()).filter(Boolean);
  const color = STATUS_COLOR[status];
  const recurring = task.isRecurring && task.recurrence.type !== "none";
  const due = task.dueDate ? tsToDate(task.dueDate) : null;
  const upcoming = recurring && due ? upcomingOccurrences(task.recurrence, due, now) : [];
  const noMatch = isNoMatchApplicationTask(task);
  const allowUpdate = status !== task.status && !noMatch;

  const saveStatus = () =>
    run(async () => {
      try {
        await updateTask(withStatus(task, status, new Date()));
        // Progress notes were never saved in Flutter; they are posted as a comment.
        if (notes.trim()) await addComment(task, notes.trim()).catch(() => undefined);
        say(status === "done" ? "Task submitted successfully!" : "Task status updated!");
        onClose();
      } catch {
        say("Failed to update task. Please try again.", "error");
      }
    });

  const upload = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) {
      say("No files selected", "error");
      return;
    }
    const valid = files.filter((f) => fileAllowed(f.name, f.size));
    if (valid.length === 0) {
      say(`Failed to upload files: ${NO_VALID_FILES}`, "error");
      return;
    }
    setUploading(true);
    let ok = 0;
    for (const file of valid) {
      try {
        const a = await uploadAttachment(file, task.id);
        await addAttachment(task.id, a);
        ok++;
      } catch (e) {
        say(`Failed to upload ${file.name}: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    }
    setUploading(false);
    if (ok > 0) say(`${ok} file${ok === 1 ? "" : "s"} uploaded successfully`);
  };

  const download = async (a: TaskAttachment) => {
    try {
      const res = await fetch(a.downloadUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = a.originalName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Same fallback as Flutter: open the file itself.
      try {
        window.open(a.downloadUrl, "_blank", "noopener");
      } catch (e) {
        say(`Failed to download file: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    }
  };

  const header = (
    <div className="flex flex-col gap-2.5 px-5 pb-3.5 pt-4 text-white" style={{ background: color }}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 rounded-lg bg-white/20 p-1.5" aria-hidden="true">
          {status === "done" ? <CheckCircle2 size={18} /> : status === "inProgress" ? <RefreshCw size={18} /> : <ClipboardCheck size={18} />}
        </span>
        <h2 className="m-0 flex-1 select-text text-lg font-bold leading-snug">{task.title}</h2>
        <button type="button" onClick={onEdit} title={task.isDraft ? "Edit & Publish Draft" : "Edit Task"} aria-label={task.isDraft ? "Edit & Publish Draft" : "Edit Task"} className="rounded-lg p-1.5 hover:bg-white/20">
          <Pencil size={17} aria-hidden="true" />
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 hover:bg-white/20">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <span className="rounded-full bg-white/25 px-2.5 py-0.5 text-[11px] font-bold">{STATUS_LABEL[status]}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-white/25 px-2.5 py-0.5 text-[11px] font-bold">
          <Flag size={11} aria-hidden="true" /> {PRIORITY_LABEL[task.priority]}
        </span>
        {recurring ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-white/25 px-2.5 py-0.5 text-[11px] font-bold">
            <Repeat size={11} aria-hidden="true" /> Recurring
          </span>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <Dialog
        label={`Task: ${task.title}`}
        header={header}
        onClose={onClose}
        busy={busy}
        width={560}
        footer={
          <>
            <button type="button" className={BTN_SECONDARY} onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              title={noMatch ? 'Resolve the "unable to" items above before updating status.' : undefined}
              disabled={!allowUpdate || busy}
              onClick={saveStatus}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl px-5 font-semibold text-white disabled:cursor-not-allowed"
              style={{ background: allowUpdate ? color : "#E2E8F0" }}
            >
              {status === "done" ? <CheckCircle2 size={18} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
              {busy ? "Saving…" : status === "done" ? "Submit Task" : "Update Status"}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4 py-2">
          <section className="flex flex-col gap-2 rounded-xl bg-[#F8FAFC] p-3.5">
            <Info icon={<CalendarDays size={15} />} label="Due Date" value={due ? formatDate(due, "MMM dd, yyyy • h:mm a") : "No due date"} />
            <Info icon={<UserCheck size={15} />} label="Assigned To" value={assignees.length === 0 ? "Unassigned" : assignees.map(nameOf).join(", ")} />
            <Info icon={<User size={15} />} label="Assigned By" value={task.createdBy.trim() ? nameOf(task.createdBy) : "Unknown"} />
            <Info icon={<CalendarDays size={15} />} label="Created" value={task.createdAt ? formatDate(tsToDate(task.createdAt), "MMM dd, yyyy") : formatDate(now, "MMM dd, yyyy")} />
            {recurring ? (
              <>
                <div className="my-1 h-px bg-[#E2E8F0]" />
                <Info icon={<Repeat size={15} />} label="Recurrence" value={recurrenceDescription(task.recurrence)} />
                <Info icon={<CalendarDays size={15} />} label="Next Due" value={upcoming.length > 0 ? occurrenceText(upcoming[0], now) : "No more occurrences"} />
                {task.recurrence.endDate ? <Info icon={<CalendarDays size={15} />} label="Ends On" value={formatDate(task.recurrence.endDate, "MMM dd, yyyy")} /> : null}
                {upcoming.length > 1 ? (
                  <div className="flex flex-col gap-1 pl-6">
                    <span className="text-[12px] font-semibold text-[#64748B]">Upcoming Occurrences</span>
                    {upcoming.slice(1, 4).map((d) => (
                      <span key={d.getTime()} className="text-[13px] text-[#334155]">
                        • {occurrenceText(d, now)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
          </section>

          {isCreator ? (
            <section className="flex flex-col gap-1.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2.5">
              <div className="flex items-center gap-2 text-[13px] font-bold text-[#065F46]">
                <Eye size={16} className="text-[#047857]" aria-hidden="true" /> When assignees opened this task
              </div>
              {task.firstViewedAt ? (
                <div className="text-[12px] text-[#047857]">First time someone opened details: {formatYMMMdJm(tsToDate(task.firstViewedAt))}</div>
              ) : null}
              {assignees.map((id) => {
                const ts = openedAtFor(task.assigneeFirstOpenedAt, id);
                return (
                  <div key={id} className="grid grid-cols-[2fr_3fr] gap-2 text-[12px]">
                    <span className="font-semibold text-[#1E293B]">{names.get(id) ?? detailNames.get(id) ?? id}</span>
                    <span className={ts ? "text-[#047857]" : "text-[#94A3B8]"}>{ts ? `Opened ${formatYMMMdJm(tsToDate(ts))}` : "Not opened yet"}</span>
                  </div>
                );
              })}
            </section>
          ) : null}

          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <h3 className="m-0 text-[14px] font-bold">Description</h3>
              <button
                type="button"
                disabled={!task.description.trim()}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(task.description);
                    say("Copied!");
                  } catch {
                    say("Could not copy.", "error");
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-[#0386FF] hover:bg-[#EFF6FF] disabled:text-[#CBD5E1]"
                aria-label="Copy description"
                title="Copy"
              >
                <Copy size={14} aria-hidden="true" /> Copy
              </button>
            </div>
            <p className="m-0 select-text whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-[13.5px] text-[#334155]">
              {task.description.trim() ? task.description : <span className="italic text-[#94A3B8]">No description provided</span>}
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="m-0 text-[14px] font-bold">Attachments</h3>
              {status !== "done" ? (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#EFF6FF] px-2.5 py-1.5 text-[12px] font-semibold text-[#0386FF] hover:bg-[#DBEAFE] disabled:opacity-60"
                >
                  <Paperclip size={14} aria-hidden="true" /> {uploading ? "Uploading..." : "Add Files"}
                </button>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void upload(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {task.attachments.length === 0 ? (
              <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-[#CBD5E1] p-4 text-center">
                <Paperclip size={20} className="text-[#94A3B8]" aria-hidden="true" />
                <span className="text-[13px] font-semibold text-[#64748B]">No attachments yet</span>
                <span className="text-[12px] text-[#94A3B8]">Add files to share resources or documents for this task.</span>
              </div>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {task.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] px-3 py-2">
                    <span className="text-lg" aria-hidden="true">
                      {fileIcon(a.fileType)}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-semibold">{a.originalName}</span>
                      <span className="text-[11px] text-[#64748B]">
                        {formatFileSize(a.fileSize)} • {formatDate(tsToDate(a.uploadedAt), "MMM dd, yyyy")}
                      </span>
                    </span>
                    <button type="button" aria-label={`Download ${a.originalName}`} title="Download" onClick={() => void download(a)} className="rounded-lg p-1.5 text-[#0386FF] hover:bg-[#EFF6FF]">
                      <Download size={16} aria-hidden="true" />
                    </button>
                    {status !== "done" ? (
                      <button type="button" aria-label={`Remove ${a.originalName}`} title="Remove" onClick={() => setRemoving(a)} className="rounded-lg p-1.5 text-[#DC2626] hover:bg-[#FEF2F2]">
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="m-0 text-[14px] font-bold">Update Status</h3>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Update Status">
              {STATUSES.map((s) => {
                const on = s === status;
                return (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setStatus(s)}
                    className="flex flex-col items-center gap-1 rounded-xl border-2 px-2 py-2.5 text-[12px] font-semibold"
                    style={on ? { background: STATUS_COLOR[s], borderColor: STATUS_COLOR[s], color: "white" } : { borderColor: `${STATUS_COLOR[s]}55`, color: STATUS_COLOR[s] }}
                  >
                    {s === "done" ? <CheckCircle2 size={18} aria-hidden="true" /> : s === "inProgress" ? <RefreshCw size={18} aria-hidden="true" /> : <ClipboardCheck size={18} aria-hidden="true" />}
                    {STATUS_LABEL[s]}
                  </button>
                );
              })}
            </div>
          </section>

          {status !== "todo" ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-bold">Progress Notes</span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder={status === "done" ? "Add completion notes or summary..." : "Add progress notes or comments..."}
                className={INPUT}
              />
              <span className="text-[11px] text-[#64748B]">Saved as a comment on the task when you update the status.</span>
            </label>
          ) : null}

          <Comments task={task} viewerUid={viewerUid} say={say} />
          <DecisionHistory task={task} />
          <TradeBar task={task} viewerUid={viewerUid} names={names} say={say} onTaken={onClose} />
        </div>
      </Dialog>
      {removing ? (
        <ConfirmDialog
          title="Remove Attachment"
          body={`Are you sure you want to remove "${removing.originalName}"?`}
          confirm="Remove"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            const a = removing;
            setRemoving(null);
            try {
              await removeAttachment(task.id, a);
              say("Attachment removed successfully");
            } catch (e) {
              say(`Failed to remove attachment: ${e instanceof Error ? e.message : String(e)}`, "error");
            }
          }}
        />
      ) : null}
    </>
  );
}

function Info({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2.5 text-[13px]">
      <span className="mt-0.5 text-[#64748B]" aria-hidden="true">
        {icon}
      </span>
      <span className="w-[110px] shrink-0 font-semibold text-[#64748B]">{label}</span>
      <span className="flex-1 text-[#0F172A]">{value}</span>
    </div>
  );
}

// ─── Comments (TaskCommentsSection) ────────────────────────────────────────

function Comments({ task, viewerUid, say }: { task: Task; viewerUid: string; say: Say }) {
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const { busy, run } = useOnce();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(
    () =>
      listenComments(
        task.id,
        (c) => {
          setComments(c);
          setError("");
        },
        (e) => setError(e.message),
      ),
    [task.id],
  );

  const submit = () =>
    run(async () => {
      const t = text.trim();
      if (!t) return;
      try {
        if (editingId) {
          await updateComment(editingId, t);
          setEditingId(null);
          say("Comment updated successfully");
        } else {
          await addComment(task, t);
          say("Comment added successfully");
        }
        setText("");
      } catch (e) {
        say(`Error: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    });

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <h3 className="m-0 text-[14px] font-bold">Comments</h3>
        <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-bold text-[#0386FF]">{comments?.length ?? 0}</span>
      </div>
      {editingId ? (
        <div className="flex items-center justify-between rounded-lg bg-[#FEF3C7] px-3 py-1.5 text-[12px] font-semibold text-[#92400E]">
          Editing Comment
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setText("");
            }}
            className="rounded px-1.5 py-0.5 hover:bg-white/60"
          >
            Cancel
          </button>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={editingId ? "Edit your comment..." : "Leave a comment..."} aria-label="Comment" className={INPUT} />
        <button type="button" disabled={busy || !text.trim()} onClick={submit} className="self-end rounded-[10px] bg-[#0386FF] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#0369D9] disabled:opacity-50">
          {busy ? "Saving…" : editingId ? "Update" : "Post Comment"}
        </button>
      </div>
      {error ? (
        <p className="m-0 text-[13px] text-[#DC2626]">Error loading comments: {error}</p>
      ) : comments === null ? null : comments.length === 0 ? (
        <div className="rounded-xl bg-[#F8FAFC] p-4 text-center">
          <div className="text-[13px] font-semibold text-[#64748B]">No comments yet</div>
          <div className="text-[12px] text-[#94A3B8]">Be the first to leave a comment.</div>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {comments.map((c) => (
            <li key={c.id} className="flex gap-2.5 rounded-xl border border-[#E2E8F0] p-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#DBEAFE] text-[13px] font-bold text-[#1D4ED8]">
                {(c.authorName.trim()[0] ?? "U").toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold">{c.authorName}</span>
                  {c.createdAt ? <span className="text-[11px] text-[#94A3B8]">{formatDate(c.createdAt, "MMM dd, yyyy • hh:mm a")}</span> : null}
                  {c.isEdited ? <span className="text-[11px] italic text-[#94A3B8]">Edited</span> : null}
                  {c.authorId === viewerUid ? (
                    <span className="relative ml-auto">
                      <button type="button" aria-label="Comment actions" aria-expanded={menuFor === c.id} onClick={() => setMenuFor(menuFor === c.id ? null : c.id)} className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9]">
                        <MoreVertical size={15} aria-hidden="true" />
                      </button>
                      {menuFor === c.id ? (
                        <span className="absolute right-0 z-10 mt-1 flex w-32 flex-col rounded-lg border border-[#E2E8F0] bg-white py-1 shadow-lg">
                          <button
                            type="button"
                            className="px-3 py-1.5 text-left text-[13px] hover:bg-[#F8FAFC]"
                            onClick={() => {
                              setMenuFor(null);
                              setEditingId(c.id);
                              setText(c.comment);
                              inputRef.current?.focus();
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="px-3 py-1.5 text-left text-[13px] text-[#DC2626] hover:bg-[#FEF2F2]"
                            onClick={() => {
                              setMenuFor(null);
                              setDeleting(c.id);
                            }}
                          >
                            Delete
                          </button>
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </div>
                <p className="m-0 select-text whitespace-pre-wrap text-[13px] text-[#334155]">{c.comment}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {deleting ? (
        <ConfirmDialog
          title="Delete Comment"
          body="Are you sure you want to delete this comment?"
          confirm="Delete"
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const id = deleting;
            setDeleting(null);
            try {
              await deleteComment(id);
              say("Comment deleted successfully");
            } catch (e) {
              say(`Error deleting comment: ${e instanceof Error ? e.message : String(e)}`, "error");
            }
          }}
        />
      ) : null}
    </section>
  );
}

// ─── Decision history (DecisionHistoryCard) ────────────────────────────────

function DecisionHistory({ task }: { task: Task }) {
  const [recorded, setRecorded] = useState<Decision[]>([]);
  const [creatorName, setCreatorName] = useState("");
  useEffect(() => listenTaskDecisions(task.id, setRecorded), [task.id]);
  useEffect(() => {
    let live = true;
    const id = task.createdBy.trim();
    if (id)
      loadUserDoc(id)
        .then((d) => live && setCreatorName(fullNameOf(d)))
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [task.createdBy]);
  const fallback: Decision = {
    id: "legacy_task.created_0",
    action: "task.created",
    actorUid: task.createdBy.trim(),
    actorName: creatorName,
    actorKind: task.createdBy.trim() ? "person" : "system",
    at: task.createdAt ? tsToDate(task.createdAt) : new Date(),
    legacy: true,
  };
  const events = mergeDecisions(recorded, [fallback], 20);
  if (events.length === 0) return null;
  return (
    <section className="rounded-2xl border border-[#E2E8F0]">
      <h3 className="m-0 flex items-center gap-2 border-b border-[#E2E8F0] px-4 py-3 text-[14px] font-bold">
        <ClipboardCheck size={17} className="text-[#4F46E5]" aria-hidden="true" /> Decision history
      </h3>
      <ol className="m-0 list-none p-0">
        {events.map((e) => {
          const actor = decisionActor(e.actorName, e.actorUid, e.actorKind);
          const by = actor === "System" ? "System automation" : `By ${actor || "Unknown person"}`;
          return (
            <li key={e.id} className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] px-4 py-2.5 last:border-b-0">
              <span className="flex flex-col">
                <span className="text-[13px] font-semibold">{TASK_DECISION_LABELS[e.action] ?? "Decision"}</span>
                <span className="text-[12px] text-[#64748B]">{by}</span>
              </span>
              {e.at ? <span className="text-[10px] text-[#64748B]">{formatYMMMdJm(e.at)}</span> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ─── Trade bar (TaskTradeBar) ──────────────────────────────────────────────

function TradeBar({ task, viewerUid, names, say, onTaken }: { task: Task; viewerUid: string; names: Map<string, string>; say: Say; onTaken: () => void }) {
  const state = tradeStateOfTask(task);
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = useOnce();
  const offered = !!state.offer;
  const mineOffer = canWithdraw(state, viewerUid);
  const takeable = canTake(state, viewerUid);
  const offerable = canOffer(state, viewerUid);
  if (!offered && !offerable) return null;
  const offererName = state.offer ? state.offer.offeredByName || names.get(state.offer.offeredBy) || "" : "";
  const caption = mineOffer ? "You offered this task to another leader." : offererName ? `Offered by ${offererName}` : "Offered to another leader.";

  const act = (fn: () => Promise<void>, done: string, after?: () => void) =>
    run(async () => {
      try {
        await fn();
        say(done);
        after?.();
      } catch (e) {
        say(TRADE_FAILURE_TEXT[tradeFailureOf(e)], "error");
      }
    });

  return (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#DDD6FE] bg-[#F5F3FF] px-4 py-3">
      <ArrowRightLeft size={18} className="text-[#7C3AED]" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {offered ? (
          <>
            <span className="self-start">
              <Pill color="#7C3AED">Offered</Pill>
            </span>
            <span className="text-[13px] text-[#4C1D95]">{caption}</span>
          </>
        ) : null}
      </div>
      {offerable ? (
        <button type="button" disabled={busy} onClick={() => act(() => offerTask(task.id), "Task offered to the other leaders.")} className="rounded-[10px] border border-[#7C3AED] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#7C3AED] hover:bg-[#EDE9FE] disabled:opacity-60">
          Offer to another leader
        </button>
      ) : null}
      {mineOffer ? (
        <button type="button" disabled={busy} onClick={() => act(() => withdrawOffer(task.id), "Offer taken back.")} className="rounded-[10px] border border-[#7C3AED] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#7C3AED] hover:bg-[#EDE9FE] disabled:opacity-60">
          Take the offer back
        </button>
      ) : null}
      {takeable ? (
        <button type="button" disabled={busy} onClick={() => setConfirming(true)} className="rounded-[10px] bg-[#7C3AED] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60">
          Take this task
        </button>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Take this task"
          body={takeConfirmText(task.title, offererName)}
          confirm="Take this task"
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            setConfirming(false);
            await act(() => takeTask(task.id), "The task is yours.", onTaken);
          }}
        />
      ) : null}
    </section>
  );
}
