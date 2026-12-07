"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { User } from "firebase/auth";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Camera,
  Check,
  CheckCheck,
  Copy,
  CornerUpLeft,
  Eraser,
  FileText,
  Forward,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  MoreVertical,
  Pencil,
  Plus,
  Send,
  SmilePlus,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import { PersonAvatar } from "@/components/ParentChatPage";
import { BubbleBody, Confirm, EditDialog, ImageViewer, MediaPreview, ReactionSheet, Sheet, VideoViewer } from "@/components/ParentConversationPage";
import { bubbleInitials, canDeleteForEveryone, coordinates, isOtherAdminMessage, mentionQuery, messageActions, replyMetadata, toggledReaction } from "@/lib/adminChat";
import {
  canMessage,
  clearChat,
  deleteForEveryone,
  editMessage,
  isBlocked,
  leaveGroup,
  loadGroupMembers,
  markReadFor,
  mayAdministerGroup,
  preparePickedImage,
  relationshipContext,
  sendAttachment,
  sendLocation,
  sendMessage,
  setBlocked,
  setHiddenForMe,
  setReaction,
  watchMessages,
} from "@/lib/adminChatData";
import { translatedRole, type AdminChatText } from "@/lib/adminChatText";
import type { GroupMember } from "@/lib/adminChat";
import { DOCUMENT_EXTENSIONS, bubbleTime, hiddenForMe, lastSeenText, reactionCounts, roleColor, type ChatMessage } from "@/lib/parentChat";
import { leaderTitle } from "@/lib/leaderTitle";
import type { OpenChat } from "./AdminChat";
import { AddMembersDialog, EditGroupDialog, ForwardDialog, GroupInformationDialog, ManageMembersDialog } from "./AdminChatDialogs";

type Toast = { text: string; tone: "ok" | "error"; undo?: () => void } | null;

/** ChatScreen as an admin opens it (1:1, group, or a member's Admin Support thread). */
export function AdminConversation({ user, chat, text, onBack }: { user: User; chat: OpenChat; text: AdminChatText; onBack: () => void }) {
  const uid = user.uid;
  const authEmail = user.email;
  const chatId = chat.chatId;
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [permission, setPermission] = useState<"checking" | "allowed" | "locked">(chat.isSupport || chat.isGroup ? "allowed" : "checking");
  const [context, setContext] = useState<string | null>(chat.isSupport ? "Admin Support" : null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const notify = useCallback((next: Toast) => setToast(next), []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => watchMessages(chatId, setMessages, () => setLoadError(true)), [chatId]);

  // Read on open, and again whenever an unread message from someone else is showing.
  useEffect(() => {
    void markReadFor(chatId, uid).catch(() => undefined);
  }, [chatId, uid]);
  const unreadKey = useMemo(
    () =>
      (messages ?? [])
        .filter((m) => !m.isRead && m.senderId !== uid && !hiddenForMe(m, uid))
        .map((m) => m.id)
        .join(","),
    [messages, uid],
  );
  useEffect(() => {
    if (unreadKey) void markReadFor(chatId, uid).catch(() => undefined);
  }, [unreadKey, chatId, uid]);

  // 1:1 permission and the relationship strip; a reply from them unlocks the composer.
  const inbound = !chat.isGroup && !chat.isSupport && !chat.id.includes("_") && (messages ?? []).some((m) => m.senderId === chat.id);
  useEffect(() => {
    if (chat.isGroup || chat.isSupport) return;
    let active = true;
    void Promise.all([canMessage(uid, chat.id), relationshipContext(uid, chat.id)]).then(([ok, ctx]) => {
      if (!active) return;
      setPermission(ok ? "allowed" : "locked");
      setContext(ctx);
    });
    return () => {
      active = false;
    };
  }, [chat.id, chat.isGroup, chat.isSupport, uid]);
  const effectivePermission = inbound ? "allowed" : permission;

  const reloadMembers = useCallback(() => {
    if (!chat.isGroup) return;
    void loadGroupMembers(chatId)
      .then(setMembers)
      .catch(() => undefined);
  }, [chat.isGroup, chatId]);
  useEffect(reloadMembers, [reloadMembers]);

  const visible = useMemo(() => [...(messages ?? [])].filter((m) => !hiddenForMe(m, uid)).reverse(), [messages, uid]);
  const ok = (t: string) => notify({ text: t, tone: "ok" });
  const fail = (t: string) => notify({ text: t, tone: "error" });

  // ─── Message actions ────────────────────────────────────────────────────
  const send = async (content: string) => {
    const reply = replyTo;
    setReplyTo(null);
    try {
      await sendMessage(chat.id, chat.isGroup, uid, authEmail, content, "text", reply ? replyMetadata(reply) : null);
    } catch {
      // ChatScreen logs the failure and moves on.
    }
  };

  const react = async (m: ChatMessage, emoji: string) => {
    setDialog(null);
    const done = await setReaction(chatId, m.id, uid, toggledReaction(m.reactions[uid], emoji)).catch(() => false);
    if (!done) fail("Failed to update reaction");
  };

  const openDelete = async (m: ChatMessage) => {
    const groupAdmin = chat.isGroup && m.senderId !== uid ? await mayAdministerGroup(chatId, uid) : false;
    const forEveryone = canDeleteForEveryone(m, uid, new Date(), chat.isGroup, groupAdmin);
    setDialog(
      <DeleteSheet
        forEveryone={forEveryone}
        othersInGroup={chat.isGroup && m.senderId !== uid}
        cancel={text.cancel}
        onClose={() => setDialog(null)}
        onForMe={async () => {
          setDialog(null);
          const done = await setHiddenForMe(chatId, m.id, uid, true).catch(() => false);
          if (!done) return fail("Failed to delete message");
          notify({
            text: text.deletedForYou,
            tone: "ok",
            undo: async () => {
              const restored = await setHiddenForMe(chatId, m.id, uid, false).catch(() => false);
              if (!restored) fail("Failed to restore message");
            },
          });
        }}
        onForEveryone={async () => {
          setDialog(null);
          const done = await deleteForEveryone(chatId, m.id, uid, chat.isGroup).catch(() => false);
          if (done) ok("Message deleted");
          else fail("Could not delete for everyone. The time limit may have expired.");
        }}
      />,
    );
  };

  const openActions = (m: ChatMessage) => {
    if (m.type === "system") return;
    const can = messageActions(m, uid);
    const items: Array<[string, typeof Info, () => void, boolean?]> = [];
    if (can.react) items.push([text.react, SmilePlus, () => setDialog(<ReactionSheet current={m.reactions[uid]} onPick={(e) => void react(m, e)} onClose={() => setDialog(null)} />)]);
    if (can.reply)
      items.push([
        text.reply,
        CornerUpLeft,
        () => {
          setReplyTo(m);
          setDialog(null);
        },
      ]);
    if (can.copy)
      items.push([
        text.copy,
        Copy,
        async () => {
          setDialog(null);
          await navigator.clipboard.writeText(m.content).catch(() => undefined);
          ok(text.copied);
        },
      ]);
    if (can.forward)
      items.push([
        text.forward,
        Forward,
        () =>
          setDialog(
            <ForwardDialog
              user={user}
              currentId={chat.id}
              message={m}
              text={text}
              onClose={() => setDialog(null)}
              onDone={(done) => {
                if (done) {
                  setDialog(null);
                  ok("Message forwarded");
                } else fail(text.forwardFailed);
              }}
            />,
          ),
      ]);
    if (can.edit)
      items.push([
        "Edit",
        Pencil,
        () =>
          setDialog(
            <EditDialog
              initial={m.content}
              cancel={text.cancel}
              onClose={() => setDialog(null)}
              onSave={async (value) => {
                setDialog(null);
                const next = value.trim();
                if (!next || next === m.content) return;
                const done = await editMessage(chatId, m.id, uid, next).catch(() => false);
                if (done) ok("Message edited");
                else fail("Failed to edit message");
              }}
            />,
          ),
      ]);
    items.push([text.delete, Trash2, () => void openDelete(m), true]);
    setDialog(
      <Sheet onClose={() => setDialog(null)}>
        <ul>
          {items.map(([label, Icon, run, danger]) => (
            <li key={label}>
              <button type="button" onClick={run} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm hover:bg-[#F9FAFB] ${danger ? "text-[#DC2626]" : "text-[#374151]"}`}>
                <Icon size={20} className={danger ? "text-[#DC2626]" : "text-[#6B7280]"} />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>,
    );
  };

  // ─── Header menu ────────────────────────────────────────────────────────
  const title = chat.name ? chat.name : chat.email;
  const needGroupAdmin = async (refusal: string) => {
    const allowed = await mayAdministerGroup(chatId, uid);
    if (!allowed) fail(refusal);
    return allowed;
  };
  const menu: Array<{ key: string; label: string; icon: typeof Info; color: string; run: () => void }> = [
    {
      key: "clear",
      label: text.clearChat,
      icon: Eraser,
      color: "#6B7280",
      run: () =>
        setDialog(
          <Confirm
            title={text.clearChat}
            body={text.clearChatConfirm}
            confirm={text.clear}
            cancel={text.cancel}
            danger
            onClose={() => setDialog(null)}
            onConfirm={async () => {
              setDialog(null);
              try {
                await clearChat(chatId);
                ok("Chat cleared");
              } catch {
                fail("Failed to clear chat");
              }
            }}
          />,
        ),
    },
  ];
  if (chat.isGroup) {
    menu.push(
      { key: "info", label: text.groupInfo, icon: Info, color: "#6B7280", run: () => setDialog(<GroupInformationDialog chatId={chatId} text={text} onClose={() => setDialog(null)} />) },
      {
        key: "edit",
        label: "Edit Group",
        icon: Pencil,
        color: "#0386FF",
        run: async () => {
          if (!(await needGroupAdmin("Only group administrators can edit group info"))) return;
          setDialog(
            <EditGroupDialog
              chatId={chatId}
              uid={uid}
              text={text}
              onClose={() => setDialog(null)}
              onSaved={() => {
                setDialog(null);
                ok("Group updated successfully!");
              }}
              onFailed={() => fail(text.updateGroupFailed)}
            />,
          );
        },
      },
      {
        key: "add",
        label: text.addMembers,
        icon: UserPlus,
        color: "#059669",
        run: async () => {
          if (!(await needGroupAdmin("Only group administrators can add members"))) return;
          setDialog(
            <AddMembersDialog
              chatId={chatId}
              user={user}
              text={text}
              onClose={() => setDialog(null)}
              onAdded={() => {
                setDialog(null);
                reloadMembers();
                ok("Members added successfully!");
              }}
              onFailed={() => fail(text.failedToAddMembers)}
            />,
          );
        },
      },
      {
        key: "members",
        label: "Manage Members",
        icon: Users,
        color: "#6366F1",
        run: async () => {
          const admin = await mayAdministerGroup(chatId, uid);
          setDialog(
            <ManageMembersDialog
              chatId={chatId}
              uid={uid}
              isAdmin={admin}
              text={text}
              onClose={() => setDialog(null)}
              onRemoved={() => {
                reloadMembers();
                ok("Member removed from group");
              }}
              onFailed={() => fail(text.removeMemberFailed)}
            />,
          );
        },
      },
      {
        key: "leave",
        label: "Leave Group",
        icon: LogOut,
        color: "#EF4444",
        run: () =>
          setDialog(
            <Confirm
              title="Leave Group"
              body={`Are you sure you want to leave "${title}"? You will no longer receive messages from this group.`}
              confirm="Leave"
              cancel={text.cancel}
              danger
              onClose={() => setDialog(null)}
              onConfirm={async () => {
                setDialog(null);
                const done = await leaveGroup(chatId, uid);
                if (done) {
                  ok("You have left the group");
                  onBack();
                } else fail("Failed to leave group");
              }}
            />,
          ),
      },
    );
  } else {
    menu.push({
      key: "block",
      label: text.blockUser,
      icon: Ban,
      color: "#EF4444",
      run: async () => {
        const blocked = await isBlocked(uid, chat.id).catch(() => false);
        setDialog(
          <Confirm
            title={blocked ? "Unblock User" : text.blockUser}
            body={blocked ? `Are you sure you want to unblock ${title}? They will be able to send you messages again.` : `Are you sure you want to block ${title}? They will no longer be able to send you messages.`}
            confirm={blocked ? "Unblock" : text.block}
            cancel={text.cancel}
            danger={!blocked}
            onClose={() => setDialog(null)}
            onConfirm={async () => {
              setDialog(null);
              try {
                await setBlocked(uid, chat.id, !blocked);
                ok(`${title} ${blocked ? "unblocked" : "blocked"}`);
              } catch {
                fail(`Failed to ${blocked ? "unblock" : "block"} user`);
              }
            }}
          />,
        );
      },
    });
  }

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-[#F8FAFC]">
      <Header chat={chat} title={title} now={now} text={text} onBack={onBack} menu={menu} />
      <MessageList
        messages={visible}
        loading={messages === null && !loadError}
        error={loadError}
        uid={uid}
        chat={chat}
        title={title}
        now={now}
        text={text}
        onActions={openActions}
        onToggleReaction={(m, e) => void react(m, e)}
        onImage={(url) => setDialog(<ImageViewer url={url} onClose={() => setDialog(null)} />)}
        onVideo={(url, caption) => setDialog(<VideoViewer url={url} caption={caption} onClose={() => setDialog(null)} />)}
      />
      {!chat.isGroup && effectivePermission === "checking" ? (
        <div className="flex items-center gap-3 border-t border-[#E5E7EB] bg-white px-6 py-5 text-sm text-[#6B7280]">
          <Loader2 size={22} className="animate-spin text-[#0386FF]" />
          Checking chat permissions…
        </div>
      ) : !chat.isGroup && effectivePermission === "locked" ? (
        <div className="flex items-center gap-3 border-t border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#DC2626]">
          <Lock size={20} className="shrink-0 text-[#EF4444]" />
          {text.relationshipOnly}
        </div>
      ) : (
        <Composer
          chat={chat}
          uid={uid}
          authEmail={authEmail}
          members={members}
          context={chat.isGroup ? null : context}
          replyTo={replyTo}
          text={text}
          onCancelReply={() => setReplyTo(null)}
          onSend={send}
          notify={notify}
          setDialog={setDialog}
        />
      )}
      {dialog}
      {toast ? (
        <div role="status" className="fixed bottom-24 left-1/2 z-[130] flex max-w-[90vw] -translate-x-1/2 items-center gap-4 rounded-lg px-4 py-3 text-sm text-white shadow-xl" style={{ backgroundColor: toast.tone === "ok" ? "#059669" : "#EF4444" }}>
          {toast.text}
          {toast.undo ? (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
              className="font-bold text-white underline"
            >
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ─── App bar ───────────────────────────────────────────────────────────────

function Header({ chat, title, now, text, onBack, menu }: { chat: OpenChat; title: string; now: Date; text: AdminChatText; onBack: () => void; menu: Array<{ key: string; label: string; icon: typeof Info; color: string; run: () => void }> }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  let status: ReactNode;
  if (chat.isGroup) {
    status = <span className="rounded border border-[#059669]/20 bg-[#059669]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#059669]">{chat.email}</span>;
  } else if (chat.isOnline) {
    status = <span className="rounded border border-[#10B981]/20 bg-[#10B981]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#10B981]">{text.online}</span>;
  } else if (chat.lastSeen) {
    status = <span className="text-xs text-[#94A3B8]">Last sent {lastSeenText(chat.lastSeen, now)}</span>;
  } else {
    const leader = chat.role ? leaderOrRole(chat.role, chat.jobTitle, text) : "Offline";
    status = <span className="text-xs text-[#94A3B8]">{leader}</span>;
  }
  return (
    <header className="relative z-20 flex h-[72px] shrink-0 items-center gap-4 border-b border-[#F1F5F9] bg-white px-4">
      <button type="button" onClick={onBack} aria-label={text.close} className="grid h-10 w-10 place-items-center rounded-xl bg-[#F1F5F9] text-[#374151] hover:bg-[#E2E8F0]">
        <ArrowLeft size={20} />
      </button>
      <PersonAvatar name={chat.name} email={chat.email} picture={chat.picture} group={chat.isGroup} online={chat.isOnline} size={44} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[17px] leading-tight font-bold text-[#111827]">{title}</p>
        <div className="mt-0.5">{status}</div>
      </div>
      <div className="relative">
        <button type="button" aria-label="More" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="grid h-10 w-10 place-items-center rounded-xl bg-[#F1F5F9] text-[#64748B] hover:bg-[#E2E8F0]">
          <MoreVertical size={20} />
        </button>
        {open ? (
          <>
            <button type="button" aria-label={text.close} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
            <ul className="absolute top-12 right-0 z-20 min-w-[210px] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white py-1 shadow-xl" role="menu">
              {menu.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      item.run();
                    }}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[#374151] hover:bg-[#F9FAFB]"
                  >
                    <item.icon size={18} style={{ color: item.color }} />
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </header>
  );
}

/** ChatUser.leaderTitle ?? the translated role. */
function leaderOrRole(role: string, jobTitle: string | null, text: AdminChatText) {
  return leaderTitle(role, jobTitle) ?? translatedRole(role, text);
}

// ─── Messages ──────────────────────────────────────────────────────────────

function MessageList({
  messages,
  loading,
  error,
  uid,
  chat,
  title,
  now,
  text,
  onActions,
  onToggleReaction,
  onImage,
  onVideo,
}: {
  messages: ChatMessage[];
  loading: boolean;
  error: boolean;
  uid: string;
  chat: OpenChat;
  title: string;
  now: Date;
  text: AdminChatText;
  onActions: (m: ChatMessage) => void;
  onToggleReaction: (m: ChatMessage, emoji: string) => void;
  onImage: (url: string) => void;
  onVideo: (url: string, caption: string) => void;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  const last = messages[messages.length - 1]?.id;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [last]);
  if (loading) {
    return (
      <div className="grid flex-1 place-items-center" role="status">
        <Loader2 size={32} className="animate-spin text-[#0386FF]" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[#6B7280]">
        <AlertCircle size={48} className="text-[#EF4444]" />
        {text.errorLoading}
      </div>
    );
  }
  if (!messages.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <span className="grid h-[120px] w-[120px] place-items-center rounded-full bg-[#0386FF]/10 text-[#0386FF]">
          <MessageCircle size={48} />
        </span>
        <p className="mt-6 text-xl font-semibold text-[#111827]">{text.startConversation}</p>
        <p className="mt-2 text-[15px] text-[#6B7280]">Send a message to begin chatting with {title}</p>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto py-4">
      {messages.map((m) => (
        <Bubble key={m.id} message={m} uid={uid} otherAdmin={isOtherAdminMessage(chat.chatId, m, uid, chat.isSupport)} now={now} onActions={onActions} onToggleReaction={onToggleReaction} onImage={onImage} onVideo={onVideo} />
      ))}
      <div ref={bottom} />
    </div>
  );
}

/** MessageBubble: own on the right in blue, another admin's support reply on the right in teal. */
function Bubble({
  message: m,
  uid,
  otherAdmin,
  now,
  onActions,
  onToggleReaction,
  onImage,
  onVideo,
}: {
  message: ChatMessage;
  uid: string;
  otherAdmin: boolean;
  now: Date;
  onActions: (m: ChatMessage) => void;
  onToggleReaction: (m: ChatMessage, emoji: string) => void;
  onImage: (url: string) => void;
  onVideo: (url: string, caption: string) => void;
}) {
  const hold = useRef<number | null>(null);
  if (m.type === "system") {
    return (
      <div className="my-1.5 flex justify-center px-10">
        <span className="rounded-xl bg-[#E5E7EB]/60 px-3.5 py-1.5 text-center text-xs font-medium text-[#6B7280]">{m.content}</span>
      </div>
    );
  }
  const mine = m.senderId === uid;
  const right = mine || otherAdmin;
  const dark = right;
  const bg = mine ? "#0386FF" : otherAdmin ? "#0F766E" : "#FFFFFF";
  const reply = !m.deletedForEveryone && m.metadata.reply_to && typeof m.metadata.reply_to === "object" ? (m.metadata.reply_to as Record<string, unknown>) : null;
  const startHold = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    hold.current = window.setTimeout(() => onActions(m), 500);
  };
  const stopHold = () => {
    if (hold.current !== null) window.clearTimeout(hold.current);
    hold.current = null;
  };
  const counts = reactionCounts(m.reactions);
  return (
    <div className={`my-1 flex items-end gap-2 ${right ? "justify-end pr-3 pl-12" : "justify-start pr-12 pl-3"}`}>
      {!right ? (
        m.senderPicture ? (
          <img src={m.senderPicture} alt="" className="h-8 w-8 shrink-0 rounded-full border border-[#0386FF]/20 object-cover" />
        ) : (
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#0386FF]/20 bg-[#0386FF]/10 text-xs font-semibold text-[#0386FF]">{bubbleInitials(m.senderName)}</span>
        )
      ) : null}
      <div className={`flex max-w-[70%] flex-col ${right ? "items-end" : "items-start"}`}>
        {!mine && m.senderName ? (
          <span className="mb-1 pl-1 text-xs font-medium" style={{ color: otherAdmin ? "#0F766E" : "#0386FF" }}>
            {m.senderName}
          </span>
        ) : null}
        {reply ? (
          <div className={`mb-1 rounded-lg border-l-[3px] p-2 ${right ? "border-[#0386FF] bg-[#0386FF]/20" : "border-[#6B7280] bg-[#F3F4F6]"}`}>
            <p className={`text-xs font-semibold ${right ? "text-[#0386FF]" : "text-[#374151]"}`}>{String(reply.sender_name ?? "User")}</p>
            <p className="line-clamp-2 text-xs text-[#6B7280]">{String(reply.content ?? "")}</p>
          </div>
        ) : null}
        <div
          tabIndex={0}
          onPointerDown={startHold}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onContextMenu={(event) => {
            event.preventDefault();
            onActions(m);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "ContextMenu") {
              event.preventDefault();
              onActions(m);
            }
          }}
          aria-label="Message actions: press and hold, or right-click"
          className={`overflow-hidden rounded-[20px] shadow-[0_2px_8px_rgba(0,0,0,0.08)] outline-none focus-visible:ring-2 focus-visible:ring-[#0386FF]/50 ${right ? "rounded-br-[4px]" : "rounded-bl-[4px]"}`}
          style={{ backgroundColor: bg }}
        >
          <BubbleBody m={m} uid={uid} mine={dark} textColor={dark ? "text-white" : "text-[#2D3748]"} onImage={onImage} onVideo={onVideo} />
          <div className="flex items-center justify-end gap-1.5 px-4 pb-2.5">
            {m.isEdited && !m.deletedForEveryone ? <span className={`text-[11px] italic ${dark ? "text-white/60" : "text-[#9CA3AF]"}`}>edited</span> : null}
            <span className={`text-[11px] ${dark ? "text-white/70" : "text-[#9CA3AF]"}`}>{m.timestamp ? bubbleTime(m.timestamp, now) : ""}</span>
            {mine ? m.isRead ? <CheckCheck size={14} className="text-[#10B981]" /> : <Check size={14} className="text-white/70" /> : null}
          </div>
        </div>
        {counts.length ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {counts.map(([emoji, count]) => (
              <button key={emoji} type="button" onClick={() => onToggleReaction(m, emoji)} className={`flex items-center gap-1 rounded-xl border px-2 py-1 ${m.reactions[uid] === emoji ? "border-[#0386FF] bg-[#E0F2FE]" : "border-[#E5E7EB] bg-white"}`}>
                <span className="text-xs">{emoji}</span>
                {count > 1 ? <span className="text-[10px] text-[#6B7280]">{count}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DeleteSheet({ forEveryone, othersInGroup, cancel, onClose, onForMe, onForEveryone }: { forEveryone: boolean; othersInGroup: boolean; cancel: string; onClose: () => void; onForMe: () => void; onForEveryone: () => void }) {
  return (
    <Sheet onClose={onClose}>
      <button type="button" onClick={onForMe} className="flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#F9FAFB]">
        <Trash2 size={20} className="mt-0.5 text-[#111827]" />
        <span>
          <span className="block text-[15px] font-semibold text-[#111827]">Delete for me</span>
          <span className="block text-xs text-[#6B7280]">Remove this message from your view only.</span>
        </span>
      </button>
      {forEveryone ? (
        <button type="button" onClick={onForEveryone} className="flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#FEF2F2]">
          <Trash2 size={20} className="mt-0.5 text-[#DC2626]" />
          <span>
            <span className="block text-[15px] font-semibold text-[#DC2626]">Delete for everyone</span>
            <span className="block text-xs text-[#6B7280]">{othersInGroup ? "Remove this message for everyone in the group." : "Replace this message with a deleted placeholder."}</span>
          </span>
        </button>
      ) : null}
      <button type="button" onClick={onClose} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#F9FAFB]">
        <X size={20} className="text-[#6B7280]" />
        <span className="text-[15px] font-semibold text-[#374151]">{cancel}</span>
      </button>
    </Sheet>
  );
}

// ─── Composer ──────────────────────────────────────────────────────────────

function Composer({
  chat,
  uid,
  authEmail,
  members,
  context,
  replyTo,
  text,
  onCancelReply,
  onSend,
  notify,
  setDialog,
}: {
  chat: OpenChat;
  uid: string;
  authEmail: string | null;
  members: GroupMember[];
  context: string | null;
  replyTo: ChatMessage | null;
  text: AdminChatText;
  onCancelReply: () => void;
  onSend: (content: string) => Promise<void>;
  notify: (t: Toast) => void;
  setDialog: (node: ReactNode) => void;
}) {
  const [draft, setDraft] = useState("");
  const [cursor, setCursor] = useState(0);
  const [menu, setMenu] = useState(false);
  const [uploading, setUploading] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLInputElement>(null);
  const documentInput = useRef<HTMLInputElement>(null);
  const ok = (t: string) => notify({ text: t, tone: "ok" });
  const fail = (t: string) => notify({ text: t, tone: "error" });

  useEffect(() => {
    if (replyTo) field.current?.focus();
  }, [replyTo]);

  const mention = chat.isGroup ? mentionQuery(draft.slice(0, cursor)) : null;
  const mentionPeople = mention ? members.filter((m) => m.id !== uid).filter((m) => !mention.query || m.name.toLowerCase().includes(mention.query)) : [];
  const showAll = mention ? "all".includes(mention.query) : false;
  const insertMention = (name: string) => {
    if (!mention) return;
    const before = draft.slice(0, mention.start);
    const after = draft.slice(cursor);
    const token = `@${name} `;
    const next = `${before}${token}${after}`;
    setDraft(next);
    const at = before.length + token.length;
    setCursor(at);
    window.requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(at, at);
    });
  };

  const submit = async () => {
    const content = draft.trim();
    if (!content) return;
    setDraft("");
    setCursor(0);
    await onSend(content);
    field.current?.focus();
  };

  const upload = async (file: File, kind: "image" | "video" | "file", caption?: string) => {
    setUploading(true);
    const what = kind === "image" ? "image" : kind === "video" ? "video" : "file";
    ok(`Sending ${what}...`);
    try {
      await sendAttachment(chat.id, chat.isGroup, uid, authEmail, file, kind, caption);
      ok(`${what === "image" ? "Image" : what === "video" ? "Video" : "File"} sent!`);
    } catch {
      fail(`Failed to send ${what}`);
    } finally {
      setUploading(false);
    }
  };

  const pickMedia = async (file: File | undefined, kind: "image" | "video") => {
    if (!file) return;
    const picked = kind === "image" ? await preparePickedImage(file) : file;
    setDialog(
      <MediaPreview
        file={picked}
        kind={kind}
        onClose={() => setDialog(null)}
        onSend={(caption) => {
          setDialog(null);
          void upload(picked, kind, caption);
        }}
      />,
    );
  };

  const shareLocation = () => {
    if (!navigator.geolocation) return fail("Please enable location services");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        setDialog(
          <Sheet onClose={() => setDialog(null)} title="Share location">
            <button
              type="button"
              onClick={async () => {
                setDialog(null);
                try {
                  await sendLocation(chat.id, chat.isGroup, uid, authEmail, lat, lng);
                  ok("Location sent!");
                } catch {
                  fail("Failed to get location");
                }
              }}
              className="flex w-full items-start gap-3 rounded-2xl border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-left hover:bg-[#F1F5F9]"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EF4444]/10 text-[#EF4444]">
                <MapPin size={22} />
              </span>
              <span>
                <span className="block text-[15px] font-semibold text-[#111827]">Send current location</span>
                <span className="block text-sm text-[#374151]">Current location</span>
                <span className="block text-xs text-[#6B7280]">{coordinates(lat, lng)}</span>
              </span>
            </button>
            <div className="mt-2 flex justify-end">
              <button type="button" onClick={() => setDialog(null)} className="rounded-lg px-4 py-2 text-sm font-semibold text-[#6B7280] hover:bg-[#F3F4F6]">
                {text.cancel}
              </button>
            </div>
          </Sheet>,
        );
      },
      (error) => fail(error.code === error.PERMISSION_DENIED ? "Location permission is required" : "Failed to get location"),
      { enableHighAccuracy: true },
    );
    ok("Getting your location...");
  };

  const attachments: Array<{ key: string; label: string; icon: typeof Info; color: string; run: () => void }> = [
    { key: "photo", label: text.photo, icon: ImageIcon, color: "#059669", run: () => photo.current?.click() },
    { key: "camera", label: text.camera, icon: Camera, color: "#0386FF", run: () => camera.current?.click() },
    { key: "video", label: "Video", icon: Video, color: "#F97316", run: () => video.current?.click() },
    { key: "file", label: text.document, icon: FileText, color: "#6366F1", run: () => documentInput.current?.click() },
    { key: "location", label: text.location, icon: MapPin, color: "#EF4444", run: shareLocation },
  ];

  return (
    <div className="shrink-0 bg-white shadow-[0_-2px_10px_rgba(0,0,0,0.05)]">
      {mention && (mentionPeople.length || showAll) ? (
        <ul className="max-h-[200px] overflow-y-auto border-t border-[#E5E7EB]">
          {showAll ? (
            <li>
              <button type="button" onClick={() => insertMention("All")} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-[#F9FAFB]">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0386FF]/10 text-[#0386FF]">
                  <Users size={16} />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-[#111827]">All</span>
                  <span className="block text-xs text-[#6B7280]">Notify everyone</span>
                </span>
              </button>
            </li>
          ) : null}
          {mentionPeople.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => insertMention(m.name || "Unknown")} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-[#F9FAFB]">
                <span className="grid h-8 w-8 place-items-center rounded-full text-xs font-semibold" style={{ backgroundColor: `${roleColor(m.role)}1A`, color: roleColor(m.role) }}>
                  {(m.name || "Unknown")
                    .split(" ")
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0].toUpperCase())
                    .join("")}
                </span>
                <span>
                  <span className="block text-sm font-semibold text-[#111827]">{m.name || "Unknown"}</span>
                  {m.role ? <span className="block text-xs text-[#6B7280]">{m.role}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {context ? (
        <div className="flex items-center gap-2 bg-[#F0F9FF] px-4 py-1.5 text-xs font-medium text-[#0369A1]">
          <Info size={14} />
          {context}
        </div>
      ) : null}
      {replyTo ? (
        <div className="px-4 pt-2">
          <div className="flex items-start gap-3 rounded-lg border-l-4 border-[#0386FF] bg-[#F3F4F6] px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 text-xs font-semibold text-[#0386FF]">
                <CornerUpLeft size={16} />
                Replying to {replyTo.senderName}
              </p>
              <p className="line-clamp-2 text-xs text-[#6B7280]">{replyTo.content}</p>
            </div>
            <button type="button" onClick={onCancelReply} aria-label={text.cancel} className="text-[#6B7280]">
              <X size={20} />
            </button>
          </div>
        </div>
      ) : null}
      <div className="flex items-end gap-2 p-4">
        <div className="relative">
          <button type="button" aria-label="Attach" aria-expanded={menu} disabled={uploading} onClick={() => setMenu((v) => !v)} className="grid h-12 w-12 place-items-center rounded-xl text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-50">
            {uploading ? <Loader2 size={22} className="animate-spin" /> : <Plus size={24} />}
          </button>
          {menu ? (
            <>
              <button type="button" aria-label={text.close} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
              <ul className="absolute bottom-14 left-0 z-20 min-w-[180px] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white py-1 shadow-xl" role="menu">
                {attachments.map((a) => (
                  <li key={a.key}>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        a.run();
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[#374151] hover:bg-[#F9FAFB]"
                    >
                      <a.icon size={18} style={{ color: a.color }} />
                      {a.label}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
        <input ref={photo} type="file" accept="image/*" hidden onChange={(e) => (void pickMedia(e.target.files?.[0], "image"), (e.target.value = ""))} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (void pickMedia(e.target.files?.[0], "image"), (e.target.value = ""))} />
        <input ref={video} type="file" accept="video/*" hidden onChange={(e) => (void pickMedia(e.target.files?.[0], "video"), (e.target.value = ""))} />
        <input
          ref={documentInput}
          type="file"
          accept={DOCUMENT_EXTENSIONS.join(",")}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file, "file");
          }}
        />
        <textarea
          ref={field}
          rows={1}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setCursor(event.target.selectionStart ?? event.target.value.length);
            event.target.style.height = "auto";
            event.target.style.height = `${Math.min(120, event.target.scrollHeight)}px`;
          }}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder={replyTo ? `Reply to ${replyTo.senderName}...` : "Type a message..."}
          aria-label="Type a message..."
          autoCapitalize="sentences"
          className="max-h-[120px] min-h-12 min-w-0 flex-1 resize-none rounded-3xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3 text-base text-[#111827] outline-none placeholder:text-[#9CA3AF] focus:border-[#0386FF]"
        />
        <button type="button" onClick={() => void submit()} disabled={!draft.trim()} aria-label="Send" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#0386FF] text-white disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]">
          <Send size={20} />
        </button>
      </div>
    </div>
  );
}

