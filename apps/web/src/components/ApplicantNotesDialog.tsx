"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react";
import { Check, Loader2, Lock, MessageSquareText, Pencil, Search, Trash2, UserCheck, UserRound, X } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import {
  NOTE_MAX_LENGTH,
  assignedLabel,
  avatarTone,
  buildTimeline,
  canEditNote,
  formatNoteClock,
  formatNoteTime,
  historyLine,
  initialsOf,
  noteTextError,
  notesCountLabel,
  notesSummary,
  previewText,
  relativeTime,
  type ApplicantAssignment,
  type ApplicantNote,
  type AssignmentHistoryEntry,
  type Person,
} from "@/lib/applicantNotes";

/** One colour per person, the same wherever their name appears. */
const AVATAR_TONES = [
  "bg-[#DBEAFE] text-[#1D4ED8]",
  "bg-[#DCFCE7] text-[#166534]",
  "bg-[#FEF3C7] text-[#92400E]",
  "bg-[#FCE7F3] text-[#9D174D]",
  "bg-[#EDE9FE] text-[#5B21B6]",
  "bg-[#CFFAFE] text-[#155E75]",
  "bg-[#FFE4E6] text-[#9F1239]",
  "bg-[#E0E7FF] text-[#3730A3]",
];

/** The round badge with a person's initials. */
function Avatar({ id, name, size = 32 }: { id: string; name: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}
      className={`grid shrink-0 select-none place-items-center rounded-full font-extrabold leading-none ${
        AVATAR_TONES[avatarTone(id || name, AVATAR_TONES.length)]
      }`}
    >
      {initialsOf(name)}
    </span>
  );
}

/**
 * The lines on every application card: who owns it, and its internal notes
 * with the latest one in full view — who wrote it, when, and how it starts.
 * The owner is the family's main contact; everyone else coordinates with them.
 */
export function OwnershipBar({
  assignment,
  notesCount,
  latest,
  uid,
  onClaim,
  onAssign,
  onNotes,
}: {
  assignment: ApplicantAssignment | null;
  notesCount: number;
  latest: ApplicantNote | null;
  uid: string | null;
  onClaim: () => Promise<void>;
  onAssign: () => void;
  onNotes: () => void;
}) {
  const mine = Boolean(uid) && assignment?.id === uid;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        {assignment ? (
          <button
            type="button"
            onClick={onAssign}
            title="Change who this application is assigned to"
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-full py-0.5 pl-1 pr-3 text-xs font-bold ${
              mine ? "bg-[#DBEAFE] text-[#1D4ED8] hover:bg-[#BFDBFE]" : "bg-[#EEF2FF] text-[#4338CA] hover:bg-[#E0E7FF]"
            }`}
          >
            <Avatar id={assignment.id} name={assignment.name} size={24} />
            {assignedLabel(assignment, uid)}
          </button>
        ) : (
          <>
            <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 text-xs font-semibold text-[#64748B]">
              <UserRound size={15} />
              Unassigned
            </span>
            <ClaimButton onClaim={onClaim} />
            <button
              type="button"
              onClick={onAssign}
              className="inline-flex min-h-8 items-center rounded-lg px-2 text-xs font-semibold text-[#0386FF] hover:bg-[#EFF6FF]"
            >
              Assign…
            </button>
          </>
        )}
        <button
          type="button"
          onClick={onNotes}
          className={`ml-auto inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${
            notesCount > 0
              ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]"
              : "border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]"
          }`}
        >
          <MessageSquareText size={15} />
          {notesCountLabel(notesCount)}
        </button>
      </div>

      {latest ? (
        <button
          type="button"
          onClick={onNotes}
          title="Open the notes"
          className="mt-2 flex w-full items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] py-1.5 pl-1.5 pr-3 text-left hover:bg-[#FEF3C7]"
        >
          <Avatar id={latest.authorId} name={latest.authorName} size={24} />
          <span className="min-w-0 flex-1 truncate text-xs text-[#78350F]">
            <span className="font-bold">{latest.authorName}</span>
            {latest.createdAt ? <span className="text-[#B45309]"> · {formatNoteTime(latest.createdAt)}</span> : null}
            <span className="text-[#92400E]"> — {previewText(latest.text)}</span>
          </span>
        </button>
      ) : null}
    </div>
  );
}

/** Small enough for the card line; disables itself while the claim is saved. */
function ClaimButton({ onClaim }: { onClaim: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onClaim();
        } finally {
          setBusy(false);
        }
      }}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-[#0386FF] px-2.5 text-xs font-bold text-white hover:bg-[#0271d6] disabled:opacity-60"
    >
      {busy ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />}
      {busy ? "Claiming…" : "Claim"}
    </button>
  );
}

/**
 * A text box that starts small and grows with what is written in it, up to a
 * share of the window, so the notes above keep their room until it is needed.
 */
function GrowingTextarea({ value, className = "", ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // A box that opens already holding text is being edited: start typing at its end.
  const startsFocused = Boolean(rest.autoFocus);
  useEffect(() => {
    const box = ref.current;
    if (startsFocused && box) box.setSelectionRange(box.value.length, box.value.length);
  }, [startsFocused]);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.style.height = "auto";
    // scrollHeight leaves the two 1px borders out.
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={3}
      value={value}
      {...rest}
      className={`max-h-[40vh] w-full resize-none overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm leading-6 text-[#111827] outline-none placeholder:text-[#94A3B8] focus:border-[#0386FF] focus:ring-2 focus:ring-[#0386FF]/15 ${className}`}
    />
  );
}

/** Ctrl + Enter (⌘ + Enter on a Mac) saves what is being written. */
const onSaveKeys = (save: () => void) => (event: KeyboardEvent<HTMLTextAreaElement>) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    save();
  }
};

/** The time now, refreshed each minute so "5 min ago" keeps up. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * Internal notes for one application, as one timeline: every note with who
 * wrote it and when, and every change of owner in between. Every admin reads
 * it; each edits only their own notes.
 */
export function ApplicantNotesDialog({
  title,
  notes,
  history,
  assignment,
  me,
  onAdd,
  onEdit,
  onDelete,
  onAssign,
  onClose,
}: {
  title: string;
  notes: ApplicantNote[];
  history: AssignmentHistoryEntry[];
  assignment: ApplicantAssignment | null;
  me: Person | null;
  onAdd: (text: string) => Promise<void>;
  onEdit: (note: ApplicantNote, text: string) => Promise<void>;
  onDelete: (note: ApplicantNote) => Promise<void>;
  onAssign: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const draftError = draft.trim() ? noteTextError(draft) : null;
  const now = useNow();
  const timeline = useMemo(() => buildTimeline(notes, history, now), [notes, history, now]);

  // The newest entry sits just above the box being written in: open there,
  // and stay there when something is added.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = list.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [notes.length, history.length]);

  const add = async () => {
    if (saving) return;
    setError("");
    const problem = noteTextError(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      await onAdd(draft);
      setDraft("");
      setConfirmClose(false);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  };

  /** Closing never throws away a note that is half written without asking. */
  const requestClose = () => {
    if (draft.trim()) setConfirmClose(true);
    else onClose();
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-3 sm:p-4" role="dialog" aria-modal="true" aria-label="Internal notes">
      <div className="flex max-h-[94vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_rgba(0,0,0,0.32)]">
        <header className="shrink-0 border-b border-[#E5E7EB] px-5 pb-3 pt-4">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
              <MessageSquareText size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.5px] text-[#B45309]">Internal notes</p>
              <h2 className="truncate text-lg font-bold leading-6 text-[#111827]">{title}</h2>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
            >
              <X size={18} />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
            <button
              type="button"
              onClick={onAssign}
              className={`inline-flex min-h-7 items-center gap-1.5 rounded-full py-0.5 pr-2.5 font-bold ${
                assignment ? "bg-[#EEF2FF] pl-1 text-[#4338CA] hover:bg-[#E0E7FF]" : "bg-[#F1F5F9] pl-2.5 text-[#64748B] hover:bg-[#E2E8F0]"
              }`}
            >
              {assignment ? <Avatar id={assignment.id} name={assignment.name} size={20} /> : <UserRound size={14} />}
              {assignedLabel(assignment, me?.id)}
              <span className="font-semibold text-[#0386FF]">· {assignment ? "Change" : "Assign"}</span>
            </button>
            <span className="font-semibold text-[#64748B]">{notesSummary(notes)}</span>
            <span className="ml-auto inline-flex items-center gap-1 text-[#94A3B8]">
              <Lock size={12} />
              Only admins see these notes
            </span>
          </div>
        </header>

        <div ref={list} className="min-h-[140px] flex-1 overflow-y-auto bg-[#F8FAFC] px-5 py-4">
          {timeline.length > 0 ? (
            <ol className="grid gap-3">
              {timeline.map((item) =>
                item.kind === "day" ? (
                  <li key={item.key} className="flex items-center gap-3 pt-1">
                    <span className="h-px flex-1 bg-[#E2E8F0]" />
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.5px] text-[#94A3B8]">{item.label}</span>
                    <span className="h-px flex-1 bg-[#E2E8F0]" />
                  </li>
                ) : item.kind === "event" ? (
                  <li key={item.key} className="flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-[#64748B]">
                    <UserCheck size={13} className="shrink-0 text-[#94A3B8]" />
                    <span>
                      {item.text}
                      {item.at ? <span className="font-normal text-[#94A3B8]"> · {formatNoteClock(item.at)}</span> : null}
                    </span>
                  </li>
                ) : (
                  <NoteItem
                    key={item.key}
                    note={item.note}
                    now={now}
                    mine={canEditNote(item.note, me?.id)}
                    onEdit={(text) => onEdit(item.note, text)}
                    onDelete={() => onDelete(item.note)}
                  />
                ),
              )}
            </ol>
          ) : null}
          {notes.length === 0 ? (
            <p className="mx-auto max-w-[420px] py-6 text-center text-sm leading-6 text-[#64748B]">
              No notes yet. Record what was agreed, what the family already told you, and what still needs a follow-up.
            </p>
          ) : null}
        </div>

        <footer className="shrink-0 border-t border-[#E5E7EB] bg-white px-5 py-3.5">
          {confirmClose ? (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2">
              <span className="min-w-0 flex-1 text-xs font-semibold text-[#991B1B]">Close without saving the note you are writing?</span>
              <button type="button" onClick={() => setConfirmClose(false)} className="px-2 py-1 text-xs font-semibold text-[#475569]">
                Keep writing
              </button>
              <button type="button" onClick={onClose} className="rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#b91c1c]">
                Close
              </button>
            </div>
          ) : null}
          <div className="flex items-start gap-3">
            {me ? <Avatar id={me.id} name={me.name} size={34} /> : null}
            <div className="min-w-0 flex-1">
              <GrowingTextarea
                id="applicant-note"
                aria-label="Add a note"
                value={draft}
                maxLength={NOTE_MAX_LENGTH}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onSaveKeys(() => void add())}
                placeholder="Add a note: conversations, agreements, concerns, follow-ups…"
              />
              <div className="mt-2 flex items-center gap-3">
                {error || draftError ? (
                  <p className="min-w-0 flex-1 text-xs font-semibold text-[#DC2626]">{error || draftError}</p>
                ) : (
                  <p className="min-w-0 flex-1 text-[11px] leading-4 text-[#94A3B8]">
                    {me ? `Saved as ${me.name}, with the date and time.` : "Sign in to add a note."}
                  </p>
                )}
                {draft.length > NOTE_MAX_LENGTH * 0.9 ? (
                  <span className="shrink-0 text-[11px] text-[#64748B]">
                    {draft.length}/{NOTE_MAX_LENGTH}
                  </span>
                ) : null}
                <ActionButton label="Add note" busyLabel="Saving…" disabled={!draft.trim() || !me || saving} onAction={add} />
              </div>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

function NoteItem({
  note,
  now,
  mine,
  onEdit,
  onDelete,
}: {
  note: ApplicantNote;
  now: Date;
  /** The signed-in admin wrote it, so they may change or delete it. */
  mine: boolean;
  onEdit: (text: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [text, setText] = useState(note.text);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!editing) setText(note.text);
  }, [note.text, editing]);

  // The edit box and the delete question are taller than the note they replace.
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (editing || confirmDelete) item.current?.scrollIntoView({ block: "nearest" });
  }, [editing, confirmDelete]);

  const unchanged = text.trim() === note.text;

  const save = async () => {
    if (unchanged) return;
    setError("");
    const problem = noteTextError(text);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      await onEdit(text);
      setEditing(false);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not save the note.");
    }
  };

  const remove = async () => {
    setError("");
    try {
      await onDelete();
    } catch (issue) {
      setConfirmDelete(false);
      setError(issue instanceof Error ? issue.message : "Could not delete the note.");
    }
  };

  const ago = relativeTime(note.createdAt, now);

  return (
    <li ref={item} className="flex items-start gap-3">
      <Avatar id={note.authorId} name={note.authorName} size={34} />
      <div
        className={`min-w-0 flex-1 rounded-2xl rounded-tl-md border px-3.5 py-2.5 ${
          mine ? "border-[#BFDBFE] bg-[#F5F9FF]" : "border-[#E2E8F0] bg-white"
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[13px] font-bold text-[#111827]">{note.authorName}</span>
          {mine ? <span className="rounded-full bg-[#DBEAFE] px-1.5 py-px text-[10px] font-bold text-[#1D4ED8]">You</span> : null}
          {note.createdAt ? (
            <time dateTime={note.createdAt.toISOString()} className="text-[11px] text-[#64748B]">
              {formatNoteTime(note.createdAt)}
              {ago ? <span className="text-[#94A3B8]"> · {ago}</span> : null}
            </time>
          ) : null}
          {note.fromDraft ? (
            <span className="rounded-full bg-[#F1F5F9] px-1.5 py-px text-[10px] font-semibold text-[#64748B]">
              Before the form was finished
            </span>
          ) : null}
          <span className="flex-1" />
          {mine && !editing && !confirmDelete ? (
            <span className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label="Edit note"
                title="Edit"
                className="grid h-7 w-7 place-items-center rounded-lg text-[#64748B] hover:bg-white hover:text-[#0386FF]"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete note"
                title="Delete"
                className="grid h-7 w-7 place-items-center rounded-lg text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
              >
                <Trash2 size={14} />
              </button>
            </span>
          ) : null}
        </div>

        {editing ? (
          <div className="mt-2">
            <GrowingTextarea
              value={text}
              maxLength={NOTE_MAX_LENGTH}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onSaveKeys(() => void save())}
              aria-label="Edit note"
              autoFocus
            />
            <div className="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setText(note.text);
                  setError("");
                }}
                className="px-3 py-2 text-sm font-semibold text-[#475569]"
              >
                Cancel
              </button>
              <ActionButton label="Save" busyLabel="Saving…" disabled={!text.trim() || unchanged} onAction={save} />
            </div>
          </div>
        ) : (
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#1E293B]">{note.text}</p>
        )}

        {note.editedAt && !editing ? (
          <p className="mt-1 text-[11px] italic text-[#94A3B8]">
            Edited{note.editedByName && note.editedByName !== note.authorName ? ` by ${note.editedByName}` : ""} ·{" "}
            {formatNoteTime(note.editedAt)}
          </p>
        ) : null}

        {confirmDelete ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[#FEF2F2] px-3 py-2">
            <span className="min-w-0 flex-1 text-xs font-semibold text-[#991B1B]">Delete this note? It cannot be brought back.</span>
            <button type="button" onClick={() => setConfirmDelete(false)} className="px-2 py-1 text-xs font-semibold text-[#475569]">
              Cancel
            </button>
            <ActionButton label="Delete" busyLabel="Deleting…" variant="danger" onAction={remove} />
          </div>
        ) : null}

        {error ? <p className="mt-1.5 text-xs font-semibold text-[#DC2626]">{error}</p> : null}
      </div>
    </li>
  );
}

/** Claim, assign to another admin, or unassign. */
export function AssignAdminDialog({
  title,
  assignment,
  history,
  me,
  loadAdmins,
  onAssign,
  onClose,
}: {
  title: string;
  assignment: ApplicantAssignment | null;
  history: AssignmentHistoryEntry[];
  me: Person | null;
  loadAdmins: () => Promise<Person[]>;
  onAssign: (to: Person | null) => Promise<void>;
  onClose: () => void;
}) {
  const [admins, setAdmins] = useState<Person[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    loadAdmins()
      .then((list) => alive && setAdmins(list))
      .catch((issue) => alive && setLoadError(issue instanceof Error ? issue.message : "Could not load the admins."));
    return () => {
      alive = false;
    };
  }, [loadAdmins]);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (admins ?? []).filter((person) => !term || person.name.toLowerCase().includes(term));
  }, [admins, search]);

  const run = async (to: Person | null) => {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      await onAssign(to);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not change the assignment.");
    } finally {
      setSaving(false);
    }
  };

  const recent = history.slice(-5).reverse();

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Assign application">
      <div className="flex max-h-[90vh] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_rgba(0,0,0,0.32)]">
        <header className="flex shrink-0 items-center gap-2 border-b border-[#E5E7EB] px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-[#111827]">Assign {title}</h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              The assigned admin is the family&apos;s main contact. Others coordinate with them.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
          >
            <X size={18} />
          </button>
        </header>

        <div className="shrink-0 space-y-3 border-b border-[#E5E7EB] px-5 py-3">
          <p className={`flex items-center gap-2 text-sm font-bold ${assignment ? "text-[#4338CA]" : "text-[#64748B]"}`}>
            {assignment ? <Avatar id={assignment.id} name={assignment.name} size={26} /> : <UserRound size={18} />}
            {assignedLabel(assignment, me?.id)}
          </p>
          <div className="flex flex-wrap gap-2">
            {me && assignment?.id !== me.id ? (
              <ActionButton
                label={assignment ? "Take it over" : "Claim"}
                busyLabel="Saving…"
                icon={<UserCheck size={16} />}
                onAction={() => run(me)}
              />
            ) : null}
            {assignment ? (
              <ActionButton label="Unassign" busyLabel="Saving…" variant="subtle" onAction={() => run(null)} />
            ) : null}
          </div>
          {error ? <p className="text-xs font-semibold text-[#DC2626]">{error}</p> : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find an admin"
              aria-label="Find an admin"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] pl-8 pr-2.5 text-sm text-[#111827] outline-none placeholder:text-[#9CA3AF] focus:border-[#0386FF]"
            />
          </div>
          {loadError ? <p className="mt-3 text-xs font-semibold text-[#DC2626]">{loadError}</p> : null}
          {admins === null && !loadError ? <p className="mt-3 text-sm text-[#64748B]">Loading admins…</p> : null}
          {admins && shown.length === 0 ? <p className="mt-3 text-sm text-[#64748B]">No admin matches that name.</p> : null}
          <ul className="mt-2 grid gap-1">
            {shown.map((person) => {
              const current = assignment?.id === person.id;
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    disabled={current || saving}
                    onClick={() => void run(person)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm ${
                      current ? "bg-[#EEF2FF] font-bold text-[#4338CA]" : "text-[#1E293B] hover:bg-[#F8FAFC]"
                    }`}
                  >
                    <Avatar id={person.id} name={person.name} size={26} />
                    <span className="min-w-0 flex-1 truncate">
                      {person.name}
                      {me?.id === person.id ? " (you)" : ""}
                    </span>
                    {current ? <Check size={16} /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {recent.length > 0 ? (
          <footer className="shrink-0 border-t border-[#E5E7EB] bg-[#F8FAFC] px-5 py-3">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.4px] text-[#64748B]">Recent changes</p>
            <ul className="mt-1 grid gap-0.5">
              {recent.map((entry, index) => (
                <li key={index} className="text-[11px] text-[#475569]">
                  {historyLine(entry)}
                  {entry.at ? <span className="text-[#94A3B8]"> · {formatNoteTime(entry.at)}</span> : null}
                </li>
              ))}
            </ul>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
