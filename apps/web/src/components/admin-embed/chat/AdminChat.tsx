"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, ChevronUp, GraduationCap, Headset, MessageCircle, MessageSquare, SearchX, ShieldCheck, User as UserIcon, Users, UserPlus, Loader2, Search, X } from "lucide-react";
import type { User } from "firebase/auth";
import { PersonAvatar } from "@/components/ParentChatPage";
import { Overlay, Sheet } from "@/components/ParentConversationPage";
import { alpha, useNow } from "@/components/ParentUi";
import { tr } from "@/lib/i18n";
import { useLocale } from "@/lib/localeStore";
import { ADMIN_SUPPORT_ID, contactMatches, inboxSummary, rowMatches, rowTitle, supportChatIdFor, type AdminChatRow, type ContactGroup } from "@/lib/adminChat";
import { ensureSupportThread, loadContacts, loadUserNames, watchInboxRows, watchOwnRows } from "@/lib/adminChatData";
import { adminChatText, type AdminChatText } from "@/lib/adminChatText";
import { directChatId, displayName, lastSeenText, listTime, roleColor, roleLabel, unreadLabel, type ChatPerson } from "@/lib/parentChat";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { AdminConversation } from "./AdminConversation";
import { AdminGroupCreate } from "./AdminGroupCreate";

/**
 * What ChatScreen is opened with: Flutter's `ChatUser` plus the flags it is
 * pushed with. `id` is ChatUser.id (the other person's uid for a 1:1, the chat
 * id for a group or a support thread); `chatId` is the Firestore document.
 */
export type OpenChat = {
  id: string;
  chatId: string;
  isGroup: boolean;
  isSupport: boolean;
  name: string;
  email: string;
  picture: string | null;
  role: string | null;
  jobTitle: string | null;
  isOnline: boolean;
  lastSeen: Date | null;
};

type View = { kind: "list" } | { kind: "chat"; chat: OpenChat } | { kind: "createGroup" };

/** Chat (dashboard case 5, ChatPage) inside the Flutter dashboard. */
export function AdminChat() {
  const { access, user } = useEmbeddedAdmin("chat");
  if (access !== "allowed" || !user) return <AccessPrompt access={access} screenTitle={tr("Chat")} />;
  return <AdminChatRoot user={user} />;
}

function AdminChatRoot({ user }: { user: User }) {
  const fr = useLocale() === "fr";
  const text = adminChatText(fr);
  const [view, setView] = useState<View>({ kind: "list" });
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <>
      <div className={view.kind === "list" ? "contents" : "hidden"}>
        <ChatList user={user} text={text} onOpen={(chat) => setView({ kind: "chat", chat })} onCreateGroup={() => setView({ kind: "createGroup" })} />
      </div>
      {view.kind === "chat" ? <AdminConversation user={user} chat={view.chat} text={text} onBack={() => setView({ kind: "list" })} /> : null}
      {view.kind === "createGroup" ? (
        <AdminGroupCreate
          user={user}
          text={text}
          onBack={() => setView({ kind: "list" })}
          onCreated={(name) => {
            setView({ kind: "list" });
            setToast(`Group "${name}" created successfully!`);
          }}
        />
      ) : null}
      {toast ? (
        <div role="status" className="fixed bottom-6 left-1/2 z-[130] -translate-x-1/2 rounded-lg bg-[#10B981] px-4 py-3 text-sm text-white shadow-xl">
          {toast}
        </div>
      ) : null}
    </>
  );
}

// ─── ChatPage ──────────────────────────────────────────────────────────────

type Rows = { state: "loading" } | { state: "ready"; rows: AdminChatRow[] };

function ChatList({ user, text, onOpen, onCreateGroup }: { user: User; text: AdminChatText; onOpen: (chat: OpenChat) => void; onCreateGroup: () => void }) {
  const uid = user.uid;
  const [tab, setTab] = useState<"recent" | "contacts">("recent");
  const [search, setSearch] = useState("");
  const [own, setOwn] = useState<Rows>({ state: "loading" });
  const [inbox, setInbox] = useState<Rows>({ state: "loading" });
  const [collapsed, setCollapsed] = useState(false);
  const [contacts, setContacts] = useState<Array<{ group: ContactGroup; people: ChatPerson[] }> | null>(null);
  const [sheet, setSheet] = useState<React.ReactNode>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const now = useNow(30_000);

  useEffect(() => watchOwnRows(uid, (rows) => setOwn({ state: "ready", rows }), () => setOwn({ state: "ready", rows: [] })), [uid]);
  useEffect(() => watchInboxRows(uid, (rows) => setInbox({ state: "ready", rows }), () => setInbox({ state: "ready", rows: [] })), [uid]);
  useEffect(() => {
    let active = true;
    void loadContacts(uid)
      .catch(() => [])
      .then((groups) => active && setContacts(groups));
    return () => {
      active = false;
    };
  }, [uid]);
  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => setFailed(null), 4000);
    return () => window.clearTimeout(timer);
  }, [failed]);

  const query = search.toLowerCase();

  const openRow = async (row: AdminChatRow) => {
    if (row.kind === "support") {
      // The admin's own Admin Support thread (ChatPage._openAdminSupportChatAsUser).
      await ensureSupportThread(uid).catch(() => undefined);
      onOpen({ ...rowToChat(row), id: ADMIN_SUPPORT_ID, chatId: supportChatIdFor(uid), isSupport: true });
      return;
    }
    onOpen(rowToChat(row));
  };

  const openPerson = (p: ChatPerson) => onOpen(personToChat(p, uid));

  const supportWith = async (p: ChatPerson) => {
    setSheet(null);
    try {
      const chatId = await ensureSupportThread(p.id);
      onOpen({ ...personToChat(p, uid), id: chatId, chatId, isSupport: true, isOnline: false, lastSeen: null });
    } catch {
      setFailed(text.wentWrong);
    }
  };

  const contactOptions = (p: ChatPerson) =>
    setSheet(
      <Sheet onClose={() => setSheet(null)}>
        <button
          type="button"
          onClick={() => {
            setSheet(null);
            openPerson(p);
          }}
          className="flex w-full items-center gap-4 rounded-xl px-3 py-3 text-left hover:bg-[#F9FAFB]"
        >
          <MessageSquare size={22} className="text-[#0386FF]" />
          <span>
            <span className="block text-[15px] font-medium text-[#111827]">Direct Message</span>
            <span className="block text-[13px] text-[#6B7280]">Send a personal message</span>
          </span>
        </button>
        <button type="button" onClick={() => void supportWith(p)} className="flex w-full items-center gap-4 rounded-xl px-3 py-3 text-left hover:bg-[#F9FAFB]">
          <Headset size={22} className="text-[#EF4444]" />
          <span>
            <span className="block text-[15px] font-medium text-[#111827]">Support Chat</span>
            <span className="block text-[13px] text-[#6B7280]">Start a support conversation with {displayName(p)}</span>
          </span>
        </button>
      </Sheet>,
    );

  return (
    <main className="relative flex h-screen flex-col bg-white text-[#111827]">
      <div className="border-b border-[#F3F4F6] px-4 py-2">
        <div className="flex rounded-[10px] bg-[#F1F5F9] p-1" role="tablist">
          {(["recent", "contacts"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`h-9 flex-1 rounded-lg text-sm ${tab === key ? "bg-white font-semibold text-[#0386FF] shadow-[0_1px_4px_rgba(0,0,0,0.05)]" : "font-medium text-[#64748B]"}`}
            >
              {key === "recent" ? text.recent : text.contacts}
            </button>
          ))}
        </div>
      </div>
      <div className="px-4 py-3">
        <label className="flex items-center gap-2 rounded-xl bg-[#F3F4F6] px-4 py-3 focus-within:ring-[1.5px] focus-within:ring-[#0386FF]">
          <Search size={22} className="text-[#9CA3AF]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={text.search} aria-label={text.search} className="min-w-0 flex-1 bg-transparent text-[15px] text-[#111827] outline-none placeholder:text-[#9CA3AF]" />
          {search ? (
            <button type="button" aria-label={text.clear} onClick={() => setSearch("")} className="text-[#9CA3AF]">
              <X size={18} />
            </button>
          ) : null}
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "recent" ? (
          <RecentList own={own} inbox={inbox} query={query} collapsed={collapsed} onToggle={() => setCollapsed((v) => !v)} now={now} text={text} onOpen={(row) => void openRow(row)} onGroupInfo={(row) => setSheet(<GroupInfoDialog row={row} text={text} onClose={() => setSheet(null)} />)} />
        ) : (
          <ContactsList contacts={contacts} query={query} now={now} text={text} onOpen={openPerson} onOptions={contactOptions} />
        )}
      </div>
      <button
        type="button"
        onClick={onCreateGroup}
        className="absolute right-4 bottom-4 flex items-center gap-2 rounded-2xl bg-[#0386FF] px-5 py-4 text-[15px] font-semibold text-white shadow-[0_8px_20px_rgba(3,134,255,0.3),0_2px_4px_rgba(3,134,255,0.1)] hover:bg-[#0378E6]"
      >
        <UserPlus size={22} />
        {text.createGroup}
      </button>
      {sheet}
      {failed ? (
        <div role="status" className="fixed bottom-24 left-1/2 z-[130] -translate-x-1/2 rounded-lg bg-[#EF4444] px-4 py-3 text-sm text-white shadow-xl">
          {failed}
        </div>
      ) : null}
    </main>
  );
}

function rowToChat(row: AdminChatRow): OpenChat {
  return {
    id: row.key,
    chatId: row.chatId,
    isGroup: row.kind === "group",
    isSupport: row.kind === "inbox",
    name: row.name,
    email: row.email,
    picture: row.picture,
    role: row.role,
    jobTitle: row.jobTitle,
    isOnline: row.isOnline,
    lastSeen: row.lastSeen,
  };
}

function personToChat(p: ChatPerson, uid: string): OpenChat {
  return { id: p.id, chatId: directChatId(uid, p.id), isGroup: false, isSupport: false, name: p.name, email: p.email, picture: p.profilePicture, role: p.role, jobTitle: p.jobTitle, isOnline: p.isOnline, lastSeen: p.lastSeen };
}

/** Long press: pointer held 500 ms, or right-click. */
function useLongPress(run: (() => void) | undefined) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  if (!run) return {};
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button !== 0) return;
      fired.current = false;
      timer.current = window.setTimeout(() => {
        fired.current = true;
        run();
      }, 500);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      stop();
      run();
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (fired.current) {
        e.preventDefault();
        e.stopPropagation();
        fired.current = false;
      }
    },
  };
}

function EmptyState({ icon: Icon, title, body }: { icon: typeof Search; title: string; body: string }) {
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <span className="grid h-[120px] w-[120px] place-items-center rounded-full border border-[#0386FF]/10 bg-gradient-to-br from-[#0386FF]/10 to-[#0386FF]/5 text-[#0386FF]">
        <Icon size={48} />
      </span>
      <p className="mt-8 text-xl font-semibold text-[#111827]">{title}</p>
      <p className="mt-3 max-w-sm text-[15px] leading-normal text-[#6B7280]">{body}</p>
    </div>
  );
}

function Loading({ text }: { text: AdminChatText }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16" role="status">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-[#0386FF]/10">
        <Loader2 size={28} className="animate-spin text-[#0386FF]" />
      </span>
      <span className="text-base font-medium text-[#64748B]">{text.loading}</span>
    </div>
  );
}

function RecentList({
  own,
  inbox,
  query,
  collapsed,
  onToggle,
  now,
  text,
  onOpen,
  onGroupInfo,
}: {
  own: Rows;
  inbox: Rows;
  query: string;
  collapsed: boolean;
  onToggle: () => void;
  now: Date;
  text: AdminChatText;
  onOpen: (row: AdminChatRow) => void;
  onGroupInfo: (row: AdminChatRow) => void;
}) {
  if (own.state === "loading" && inbox.state === "loading") return <Loading text={text} />;
  const normal = (own.state === "ready" ? own.rows : []).filter((r) => !query || rowMatches(r, query));
  const support = (inbox.state === "ready" ? inbox.rows : []).filter((r) => !query || rowMatches(r, query));
  if (!normal.length && !support.length) {
    return query ? <EmptyState icon={MessageCircle} title={text.noChats} body={text.tryDifferent} /> : <EmptyState icon={MessageCircle} title={text.noConversations} body={text.startBrowsing} />;
  }
  const summary = inboxSummary(support);
  return (
    <div className="px-3 pt-2 pb-24">
      {support.length ? (
        <>
          <button type="button" onClick={onToggle} aria-expanded={!collapsed} className="flex w-full items-center gap-2 rounded-lg px-2 pt-3 pb-2 text-left hover:bg-[#F9FAFB]">
            <span className="grid place-items-center rounded-md bg-[#EF4444]/10 p-1 text-[#EF4444]">
              <Headset size={16} />
            </span>
            <span className="text-[13px] font-semibold tracking-[0.5px] text-[#6B7280]">Support Inbox</span>
            <span className={`rounded-[10px] px-2 py-0.5 text-xs font-medium ${summary.unread > 0 ? "bg-[#FEE2E2] text-[#EF4444]" : "bg-[#F1F5F9] text-[#64748B]"}`}>{summary.count}</span>
            {summary.unread > 0 ? <span className="h-2 w-2 rounded-full bg-[#EF4444]" aria-label="Unread" /> : null}
            <span className="flex-1" />
            {collapsed ? <ChevronDown size={20} className="text-[#9CA3AF]" /> : <ChevronUp size={20} className="text-[#9CA3AF]" />}
          </button>
          {!collapsed ? (
            <ul>
              {support.map((row) => (
                <li key={row.chatId}>
                  <RowItem row={row} now={now} showPreview onOpen={() => onOpen(row)} />
                </li>
              ))}
            </ul>
          ) : null}
          {normal.length ? <hr className="mx-4 my-3 border-[#E5E7EB]" /> : null}
        </>
      ) : null}
      <ul>
        {normal.map((row) => (
          <li key={row.chatId}>
            <RowItem row={row} now={now} showPreview onOpen={() => onOpen(row)} onLongPress={row.kind === "group" ? () => onGroupInfo(row) : undefined} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** ChatUserListItem. */
function RowItem({
  row,
  now,
  showPreview,
  onOpen,
  onLongPress,
}: {
  row: Pick<AdminChatRow, "kind" | "name" | "email" | "picture" | "role" | "jobTitle" | "isOnline" | "preview" | "time" | "unread" | "participants">;
  now: Date;
  showPreview: boolean;
  onOpen: () => void;
  onLongPress?: () => void;
}) {
  const press = useLongPress(onLongPress);
  const isGroup = row.kind === "group";
  const color = roleColor(row.role);
  const title = rowTitle(row);
  return (
    <button
      type="button"
      onClick={onOpen}
      {...press}
      className="mx-1 my-1 flex w-[calc(100%-8px)] items-center gap-4 rounded-2xl border border-[#F1F5F9] bg-white p-4 text-left shadow-[0_2px_8px_rgba(0,0,0,0.02)] select-none hover:bg-[#FAFCFF]"
    >
      <PersonAvatar name={row.name} email={row.email} picture={row.picture} group={isGroup} online={row.isOnline} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-base leading-tight font-semibold text-[#111827]">{title}</span>
          {row.unread > 0 ? (
            <span className="min-w-6 shrink-0 rounded-xl bg-gradient-to-b from-[#0386FF] to-[#0366D6] px-2 py-1 text-center text-[11px] font-bold text-white shadow-[0_2px_4px_rgba(3,134,255,0.3)]">{unreadLabel(row.unread)}</span>
          ) : null}
        </span>
        <span className="mt-1 flex items-center gap-2">
          {isGroup ? (
            <>
              <span className="rounded-md border border-[#059669]/20 bg-[#059669]/10 px-2 py-0.5 text-[11px] font-semibold text-[#059669]">Group Chat</span>
              <span className="rounded bg-[#6B7280]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#6B7280]">{row.participants.length} members</span>
            </>
          ) : row.role ? (
            <span className="rounded-md border px-2 py-0.5 text-[11px] font-semibold" style={{ color, backgroundColor: alpha(color, 0.1), borderColor: alpha(color, 0.2) }}>
              {roleLabel(row.role, row.jobTitle)}
            </span>
          ) : (
            <span className="truncate text-[13px] text-[#64748B]">{row.email}</span>
          )}
        </span>
        {showPreview && row.preview ? (
          <span className="mt-2 flex items-start gap-3">
            <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-[1.3] text-[#64748B]">{row.preview}</span>
            {row.time ? <span className="shrink-0 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[11px] font-medium text-[#94A3B8]">{listTime(row.time, now)}</span> : null}
          </span>
        ) : !row.isOnline && row.time ? (
          <span className="mt-1 block text-xs text-[#94A3B8]">Last sent {lastSeenText(row.time, now)}</span>
        ) : null}
      </span>
    </button>
  );
}

const GROUP_LOOK: Record<ContactGroup, { icon: typeof Users; color: string }> = {
  Administrators: { icon: ShieldCheck, color: "#EF4444" },
  Teachers: { icon: GraduationCap, color: "#0386FF" },
  Students: { icon: UserIcon, color: "#10B981" },
  Parents: { icon: Users, color: "#F59E0B" },
};

function ContactsList({
  contacts,
  query,
  now,
  text,
  onOpen,
  onOptions,
}: {
  contacts: Array<{ group: ContactGroup; people: ChatPerson[] }> | null;
  query: string;
  now: Date;
  text: AdminChatText;
  onOpen: (p: ChatPerson) => void;
  onOptions: (p: ChatPerson) => void;
}) {
  const groups = useMemo(() => (contacts ?? []).map((g) => ({ ...g, people: query ? g.people.filter((p) => contactMatches(p, query)) : g.people })).filter((g) => g.people.length > 0), [contacts, query]);
  if (contacts === null) return <Loading text={text} />;
  if (contacts.length === 0) return <EmptyState icon={Users} title="No contacts available" body="Your teachers, students, or administrators will appear here based on your classes" />;
  if (!groups.length) return <EmptyState icon={SearchX} title="No contacts match your search" body="Try a different search term" />;
  return (
    <div className="px-3 pt-2 pb-24">
      {groups.map(({ group, people }) => {
        const look = GROUP_LOOK[group];
        return (
          <section key={group}>
            <div className="flex items-center gap-2 px-2 pt-4 pb-2">
              <span className="grid place-items-center rounded-md p-1" style={{ backgroundColor: alpha(look.color, 0.1), color: look.color }}>
                <look.icon size={16} />
              </span>
              <span className="text-[13px] font-semibold tracking-[0.5px] text-[#6B7280]">{group}</span>
              <span className="rounded-[10px] bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium text-[#64748B]">{people.length}</span>
            </div>
            <ul>
              {people.map((p) => (
                <li key={p.id}>
                  <RowItem
                    row={{ kind: "direct", name: p.name, email: p.email, picture: p.profilePicture, role: p.role, jobTitle: p.jobTitle, isOnline: p.isOnline, preview: "", time: null, unread: 0, participants: [] }}
                    now={now}
                    showPreview={false}
                    onOpen={() => onOpen(p)}
                    onLongPress={() => onOptions(p)}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** GroupInfoDialog (long press on a group in Recent Chats). */
function GroupInfoDialog({ row, text, onClose }: { row: AdminChatRow; text: AdminChatText; onClose: () => void }) {
  const [names, setNames] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    let active = true;
    void loadUserNames(row.participants)
      .catch(() => new Map<string, string>())
      .then((n) => active && setNames(n));
    return () => {
      active = false;
    };
  }, [row.participants]);
  const creator = row.createdBy && names ? names.get(row.createdBy) : undefined;
  return (
    <Overlay onClose={onClose}>
      <div className="mx-4 max-h-[85vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start gap-4">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#059669]/10 text-[#059669]">
            <Users size={28} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-semibold text-[#111827]">{row.name}</h2>
            {row.email ? <p className="text-sm text-[#6B7280]">{row.email}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label={text.close} className="text-[#6B7280]">
            <X size={22} />
          </button>
        </div>
        {names === null ? (
          <div className="flex justify-center py-8">
            <Loader2 size={24} className="animate-spin text-[#0386FF]" />
          </div>
        ) : (
          <>
            {creator ? (
              <div className="mt-6">
                <p className="text-sm font-semibold text-[#374151]">{text.createdBy}</p>
                <p className="mt-2 rounded-lg bg-[#F8FAFC] p-3 text-sm text-[#111827]">{creator}</p>
              </div>
            ) : null}
            <p className="mt-6 text-sm font-semibold text-[#374151]">Members ({row.participants.length})</p>
            <ul className="mt-2 space-y-1">
              {row.participants.map((id) => (
                <li key={id} className="flex items-center gap-3 rounded-lg px-2 py-2">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0386FF]/10 text-[#0386FF]">
                    <UserIcon size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-[#111827]">{names.get(id) ?? text.unknownUser}</span>
                  {id === row.createdBy ? <span className="rounded bg-[#0386FF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#0386FF]">{text.admin}</span> : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Overlay>
  );
}

