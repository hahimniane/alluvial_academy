"use client";

import { Loader2, MessageCircle, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ANNOUNCEMENT_REACTIONS,
  ANNOUNCEMENT_REPLY_MAX,
  replyProblem,
  totalReactions,
  type Announcement,
  type AnnouncementReply,
  type MyAnnouncementFeedback,
  type MyAnnouncementReply,
  type ReactionCounts,
  type ReactionKey,
} from "@/lib/announcements";
import { deleteAnnouncementReply, fetchAnnouncementReplies, sendAnnouncementReply } from "@/lib/announcementsData";
import { dateLocale, useT } from "@/lib/i18n";

function messageOf(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message?: unknown }).message ?? "").trim();
    if (message && message.toLowerCase() !== "internal") return message;
  }
  return fallback;
}

function formatWhen(date: Date | null): string {
  if (!date) return "";
  return new Intl.DateTimeFormat(dateLocale(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

/**
 * The reactions under an announcement and the reader's own replies.
 * A person has one reaction; pressing it again takes it back. Replies go to
 * the school's admins, so only the writer's own are listed here.
 */
export function AnnouncementFeedback({
  item,
  counts,
  mine,
  reacting,
  onReact,
  onReplySent,
  onReplyDeleted,
}: {
  item: Announcement;
  counts: ReactionCounts;
  mine: MyAnnouncementFeedback;
  reacting: boolean;
  onReact: (key: ReactionKey) => void;
  onReplySent: (reply: MyAnnouncementReply) => void;
  onReplyDeleted: (replyId: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const send = async () => {
    const problem = replyProblem(draft, mine.replies.length);
    if (problem) {
      setError(t(problem));
      return;
    }
    const body = draft.trim();
    setSending(true);
    setError("");
    try {
      const sent = await sendAnnouncementReply(item.id, body);
      onReplySent({ id: sent.id, text: body, createdAt: sent.createdAt });
      setDraft("");
    } catch (nextError) {
      setError(t(messageOf(nextError, "Could not send your reply. Try again.")));
    } finally {
      setSending(false);
    }
  };

  const remove = async (replyId: string) => {
    setDeletingId(replyId);
    setError("");
    try {
      await deleteAnnouncementReply(item.id, replyId);
      onReplyDeleted(replyId);
    } catch (nextError) {
      setError(t(messageOf(nextError, "Could not delete this reply. Try again.")));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mt-2" data-announcement-feedback={item.id}>
      <div className="flex flex-wrap items-center gap-1.5">
        {ANNOUNCEMENT_REACTIONS.map((reaction) => {
          const chosen = mine.reaction === reaction.key;
          const count = counts[reaction.key];
          return (
            <button
              key={reaction.key}
              type="button"
              data-reaction={reaction.key}
              disabled={reacting}
              aria-pressed={chosen}
              aria-label={t(reaction.label)}
              title={t(reaction.label)}
              onClick={() => onReact(reaction.key)}
              className={`inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-full border px-2 text-sm transition-colors disabled:opacity-70 ${
                chosen ? "border-[#0386FF] bg-[#EFF6FF] text-[#1D4ED8]" : "border-black/10 bg-white text-[#334155] hover:bg-[#F1F5F9]"
              }`}
            >
              <span aria-hidden>{reaction.emoji}</span>
              {count > 0 ? <span className="text-xs font-bold tabular-nums">{count}</span> : null}
            </button>
          );
        })}
        <button
          type="button"
          data-reply-toggle
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold text-[#0386FF] hover:bg-blue-50"
        >
          <MessageCircle size={14} aria-hidden />
          {mine.replies.length ? t("Your replies ({count})", { count: mine.replies.length }) : t("Reply")}
        </button>
      </div>

      {open ? (
        <div className="mt-2 rounded-xl border border-black/5 bg-white p-2.5">
          {mine.replies.length ? (
            <ul className="mb-2 grid gap-1.5">
              {mine.replies.map((reply) => (
                <li key={reply.id} className="flex items-start gap-2 rounded-lg bg-[#F1F5F9] px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-line break-words text-sm text-[#334155]">{reply.text}</p>
                    {reply.createdAt ? <p className="mt-0.5 text-[11px] font-semibold text-[#94A3B8]">{formatWhen(reply.createdAt)}</p> : null}
                  </div>
                  <button
                    type="button"
                    disabled={deletingId === reply.id}
                    onClick={() => void remove(reply.id)}
                    aria-label={t("Delete reply")}
                    title={t("Delete reply")}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#94A3B8] hover:bg-black/[0.06] disabled:opacity-60"
                  >
                    {deletingId === reply.id ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Trash2 size={14} aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={ANNOUNCEMENT_REPLY_MAX}
            rows={2}
            placeholder={t("Write a reply")}
            aria-label={t("Write a reply")}
            className="block w-full resize-y rounded-lg border border-[#E2E8F0] p-2 text-sm text-[#0F172A] outline-none focus:border-[#0386FF]"
          />
          <div className="mt-1.5 flex items-center gap-2">
            <p className="min-w-0 flex-1 text-[11px] font-semibold text-[#94A3B8]">{t("Only the school's admins see your reply.")}</p>
            <button
              type="button"
              data-reply-send
              disabled={sending || !draft.trim()}
              onClick={() => void send()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0386FF] px-3.5 text-xs font-bold text-white disabled:bg-[#93C5FD]"
            >
              {sending ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
              {sending ? t("Sending...") : t("Send")}
            </button>
          </div>
          {error ? <p role="alert" className="mt-1.5 text-xs font-semibold text-red-700">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * For admins: the totals on an announcement and, on demand, every reply with
 * who wrote it. An admin can remove a reply.
 */
export function AnnouncementFeedbackAdmin({ item }: { item: Announcement }) {
  const [open, setOpen] = useState(false);
  const [replies, setReplies] = useState<AnnouncementReply[] | null>(null);
  const [removed, setRemoved] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const replyCount = Math.max(0, (replies ? replies.length : item.replyCount - removed));
  const reactions = ANNOUNCEMENT_REACTIONS.filter((reaction) => item.reactionCounts[reaction.key] > 0);

  useEffect(() => {
    if (!open || replies !== null) return;
    let live = true;
    fetchAnnouncementReplies(item.id)
      .then((rows) => {
        if (live) setReplies(rows);
      })
      .catch((nextError) => {
        if (!live) return;
        setReplies([]);
        setError(messageOf(nextError, "Could not load the replies."));
      });
    return () => {
      live = false;
    };
  }, [item.id, open, replies]);

  const remove = async (replyId: string) => {
    setBusyId(replyId);
    setError("");
    try {
      await deleteAnnouncementReply(item.id, replyId);
      setReplies((current) => (current ? current.filter((reply) => reply.id !== replyId) : current));
      setRemoved((count) => count + 1);
    } catch (nextError) {
      setError(messageOf(nextError, "Could not delete this reply."));
    } finally {
      setBusyId(null);
    }
  };

  if (totalReactions(item.reactionCounts) === 0 && replyCount === 0 && !open) return null;

  return (
    <div className="mt-2" data-announcement-feedback-admin={item.id}>
      <div className="flex flex-wrap items-center gap-1.5">
        {reactions.map((reaction) => (
          <span key={reaction.key} title={reaction.label} className="inline-flex h-7 items-center gap-1 rounded-full border border-black/10 bg-white px-2 text-sm text-[#334155]">
            <span aria-hidden>{reaction.emoji}</span>
            <span className="text-xs font-bold tabular-nums">{item.reactionCounts[reaction.key]}</span>
          </span>
        ))}
        {replyCount > 0 || open ? (
          <button
            type="button"
            data-replies-toggle
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold text-[#0386FF] hover:bg-blue-50"
          >
            <MessageCircle size={14} aria-hidden />
            {replyCount === 1 ? "1 reply" : `${replyCount} replies`}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-2 rounded-xl border border-black/5 bg-white p-2.5">
          {error ? <p role="alert" className="mb-2 text-xs font-semibold text-red-700">{error}</p> : null}
          {replies === null ? (
            <p className="flex items-center gap-2 text-xs font-semibold text-[#64748B]">
              <Loader2 size={14} className="animate-spin" aria-hidden /> Loading replies…
            </p>
          ) : replies.length === 0 ? (
            <p className="text-xs font-semibold text-[#64748B]">No replies.</p>
          ) : (
            <ul className="grid max-h-[280px] gap-1.5 overflow-y-auto">
              {replies.map((reply) => (
                <li key={reply.id} className="flex items-start gap-2 rounded-lg bg-[#F1F5F9] px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#0F172A]">
                      {reply.name}
                      <span className="font-semibold text-[#94A3B8]">{[reply.role ? ` · ${reply.role[0].toUpperCase()}${reply.role.slice(1)}` : "", reply.createdAt ? ` · ${formatWhen(reply.createdAt)}` : ""].join("")}</span>
                    </p>
                    <p className="mt-0.5 whitespace-pre-line break-words text-[13px] text-[#334155]">{reply.text}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === reply.id}
                    onClick={() => void remove(reply.id)}
                    aria-label="Delete reply"
                    title="Delete reply"
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#94A3B8] hover:bg-black/[0.06] disabled:opacity-60"
                  >
                    {busyId === reply.id ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Trash2 size={14} aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
