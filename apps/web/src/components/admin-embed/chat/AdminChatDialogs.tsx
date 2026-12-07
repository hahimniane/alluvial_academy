"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { Loader2, MinusCircle, Search, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { PersonAvatar } from "@/components/ParentChatPage";
import { Confirm, Overlay } from "@/components/ParentConversationPage";
import { addMemberCandidates, memberInitials, rowInitials, rowTitle, type AdminChatRow, type GroupMember } from "@/lib/adminChat";
import { addMembers, forwardMessage, loadAllUsers, loadGroupMembers, removeMember, updateGroup, watchOwnRows } from "@/lib/adminChatData";
import type { AdminChatText } from "@/lib/adminChatText";
import { displayName, type ChatMessage, type ChatPerson } from "@/lib/parentChat";

type Data = Record<string, unknown>;

async function chatDoc(chatId: string): Promise<Data | null> {
  const snap = await getDoc(doc(db, "chats", chatId)).catch(() => null);
  return snap?.exists() ? snap.data() : null;
}

function Dialog({ title, children, actions, wide = false }: { title: string; children: React.ReactNode; actions: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`mx-4 flex max-h-[85vh] flex-col rounded-2xl bg-white p-6 shadow-2xl ${wide ? "sm:-mx-16" : ""}`}>
      <h2 className="text-lg font-semibold text-[#111827]">{title}</h2>
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">{children}</div>
      <div className="mt-4 flex items-center justify-end gap-2">{actions}</div>
    </div>
  );
}

const textButton = "rounded-lg px-4 py-2 text-sm font-semibold hover:bg-[#F3F4F6] disabled:opacity-50";

/** ChatScreen "Group Information" (header menu → Group Info). */
export function GroupInformationDialog({ chatId, text, onClose }: { chatId: string; text: AdminChatText; onClose: () => void }) {
  const [data, setData] = useState<Data | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void chatDoc(chatId).then((d) => active && setData(d));
    return () => {
      active = false;
    };
  }, [chatId]);
  useEffect(() => {
    if (data === null) onClose();
  }, [data, onClose]);
  if (!data) return null;
  const participants = Array.isArray(data.participants) ? data.participants : [];
  return (
    <Overlay onClose={onClose}>
      <Dialog
        title={text.groupInformation}
        actions={
          <button type="button" onClick={onClose} className={`${textButton} text-[#0386FF]`}>
            {text.close}
          </button>
        }
      >
        <p className="text-sm text-[#374151]">Name: {String(data.group_name ?? "null")}</p>
        <p className="mt-2 text-sm text-[#374151]">Description: {data.group_description == null ? "No description" : String(data.group_description)}</p>
        <p className="mt-2 text-sm text-[#374151]">Members: {participants.length}</p>
      </Dialog>
    </Overlay>
  );
}

/** `_EditGroupDialog`. */
export function EditGroupDialog({ chatId, uid, text, onClose, onSaved, onFailed }: { chatId: string; uid: string; text: AdminChatText; onClose: () => void; onSaved: () => void; onFailed: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void chatDoc(chatId).then((d) => {
      if (!active) return;
      if (!d) return onClose();
      setName(String(d.group_name ?? ""));
      setDescription(String(d.group_description ?? ""));
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [chatId, onClose]);
  if (!loaded) return null;
  const save = async () => {
    setSaving(true);
    const done = await updateGroup(chatId, uid, name.trim(), description.trim());
    setSaving(false);
    if (done) onSaved();
    else onFailed();
  };
  return (
    <Overlay onClose={onClose}>
      <Dialog
        title="Edit Group"
        actions={
          <>
            <button type="button" onClick={onClose} className={`${textButton} text-[#6B7280]`}>
              {text.cancel}
            </button>
            <button type="button" onClick={() => void save()} disabled={saving || !name.trim()} className={`${textButton} text-[#0386FF]`}>
              {saving ? <Loader2 size={16} className="animate-spin" /> : "Save"}
            </button>
          </>
        }
      >
        <label className="block text-sm text-[#6B7280]">
          Group Name
          <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-[#E5E7EB] px-3 py-2.5 text-[15px] text-[#111827] outline-none focus:border-[#0386FF]" />
        </label>
        <label className="mt-4 block text-sm text-[#6B7280]">
          Description (optional)
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-[#E5E7EB] px-3 py-2.5 text-[15px] text-[#111827] outline-none focus:border-[#0386FF]" />
        </label>
      </Dialog>
    </Overlay>
  );
}

const ROLE_CHIPS: Array<["all" | "admin" | "teacher" | "student", string]> = [
  ["all", "All"],
  ["admin", "Admin"],
  ["teacher", "Teacher"],
  ["student", "Student"],
];

function chipColor(role: string) {
  switch (role) {
    case "admin":
      return "#EF4444";
    case "teacher":
      return "#0386FF";
    case "student":
      return "#059669";
    case "parent":
      return "#F59E0B";
    default:
      return "#6B7280";
  }
}

/** `_AddMembersDialog`. */
export function AddMembersDialog({ chatId, user, text, onClose, onAdded, onFailed }: { chatId: string; user: User; text: AdminChatText; onClose: () => void; onAdded: () => void; onFailed: () => void }) {
  const [current, setCurrent] = useState<string[] | null>(null);
  const [users, setUsers] = useState<ChatPerson[] | null>(null);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<"all" | "admin" | "teacher" | "student">("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let active = true;
    void chatDoc(chatId).then((d) => {
      if (!active) return;
      if (!d) return onClose();
      setCurrent(Array.isArray(d.participants) ? d.participants.map(String) : []);
    });
    void loadAllUsers(user.email)
      .then((list) => active && setUsers(list))
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [chatId, user.email, onClose]);
  if (current === null) return null;
  const shown = users ? addMemberCandidates(users, current, role, search) : [];
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const add = async () => {
    setAdding(true);
    const done = await addMembers(chatId, selected, user.uid);
    setAdding(false);
    if (done) onAdded();
    else onFailed();
  };
  return (
    <Overlay onClose={onClose}>
      <Dialog
        title={text.addMembers}
        wide
        actions={
          <>
            <span className="mr-auto text-sm text-[#6B7280]">{selected.length} selected</span>
            <button type="button" onClick={onClose} className={`${textButton} text-[#6B7280]`}>
              {text.cancel}
            </button>
            <button type="button" onClick={() => void add()} disabled={adding || !selected.length} className="rounded-lg bg-[#059669] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {adding ? <Loader2 size={16} className="animate-spin" /> : `Add ${selected.length}`}
            </button>
          </>
        }
      >
        <label className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] px-3 py-2">
          <Search size={18} className="text-[#9CA3AF]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email..." className="min-w-0 flex-1 text-sm outline-none" />
          {search ? (
            <button type="button" aria-label={text.clear} onClick={() => setSearch("")} className="text-[#9CA3AF]">
              <X size={16} />
            </button>
          ) : null}
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          {ROLE_CHIPS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => setRole(key)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${role === key ? "border-[#059669] bg-[#059669]/10 text-[#059669]" : "border-[#E5E7EB] text-[#6B7280]"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3">
          {error ? (
            <p className="py-6 text-center text-sm text-[#6B7280]">{text.errorLoadingUsers}</p>
          ) : users === null ? (
            <div className="flex justify-center py-6">
              <Loader2 size={24} className="animate-spin text-[#059669]" />
            </div>
          ) : !shown.length ? (
            <p className="py-6 text-center text-sm text-[#6B7280]">{search || role !== "all" ? "No users match your filters" : text.noUsersToAdd}</p>
          ) : (
            <ul>
              {shown.map((p) => {
                const r = (p.role ?? "user").toLowerCase();
                const color = chipColor(r);
                const on = selected.includes(p.id);
                return (
                  <li key={p.id}>
                    <label className="flex cursor-pointer items-center gap-3 py-2">
                      <span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full text-[13px] font-semibold" style={{ backgroundColor: `${color}1A`, color }}>
                        {rowInitials(p)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-[#111827]">{displayName(p)}</span>
                        <span className="block text-xs font-medium" style={{ color }}>
                          {r}
                        </span>
                      </span>
                      <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="h-4 w-4 accent-[#059669]" />
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Dialog>
    </Overlay>
  );
}

/** `_ManageMembersDialog`. */
export function ManageMembersDialog({ chatId, uid, isAdmin, text, onClose, onRemoved, onFailed }: { chatId: string; uid: string; isAdmin: boolean; text: AdminChatText; onClose: () => void; onRemoved: () => void; onFailed: () => void }) {
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<GroupMember | null>(null);
  const load = () =>
    void loadGroupMembers(chatId)
      .then(setMembers)
      .catch(() => setMembers([]));
  useEffect(load, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps
  const remove = async (m: GroupMember) => {
    setConfirm(null);
    setRemoving(m.id);
    const done = await removeMember(chatId, m.id, uid);
    setRemoving(null);
    if (done) {
      load();
      onRemoved();
    } else onFailed();
  };
  return (
    <Overlay onClose={onClose}>
      <Dialog
        title="Group Members"
        actions={
          <button type="button" onClick={onClose} className={`${textButton} text-[#0386FF]`}>
            {text.close}
          </button>
        }
      >
        {members === null ? (
          <div className="flex justify-center py-6">
            <Loader2 size={24} className="animate-spin text-[#0386FF]" />
          </div>
        ) : !members.length ? (
          <p className="py-6 text-center text-sm text-[#6B7280]">No members found</p>
        ) : (
          <ul>
            {members.map((m) => {
              const me = m.id === uid;
              const canRemove = isAdmin && !me && !m.isAdmin;
              return (
                <li key={m.id} className="flex items-center gap-3 py-2">
                  {m.picture ? (
                    <img src={m.picture} alt="" className="h-10 w-10 rounded-full object-cover" />
                  ) : (
                    <span className="grid h-10 w-10 place-items-center rounded-full bg-[#0386FF]/10 text-sm font-semibold text-[#0386FF]">{memberInitials(m.name)}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[#111827]">
                      <span className="truncate">{m.name || "Unknown"}</span>
                      {me ? <Tag color="#0386FF">You</Tag> : null}
                      {m.isCreator ? <Tag color="#F59E0B">Creator</Tag> : null}
                      {!m.isCreator && m.isAdmin ? <Tag color="#059669">Admin</Tag> : null}
                    </span>
                    <span className="block text-xs text-[#6B7280]">{m.role ?? ""}</span>
                  </span>
                  {canRemove ? (
                    removing === m.id ? (
                      <Loader2 size={20} className="animate-spin text-[#EF4444]" />
                    ) : (
                      <button type="button" title="Remove from group" aria-label="Remove from group" onClick={() => setConfirm(m)} className="text-[#EF4444]">
                        <MinusCircle size={22} />
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Dialog>
      {confirm ? (
        <Confirm title="Remove Member" body={`Are you sure you want to remove ${confirm.name || "this member"} from this group?`} confirm="Remove" cancel={text.cancel} danger onClose={() => setConfirm(null)} onConfirm={() => void remove(confirm)} />
      ) : null}
    </Overlay>
  );
}

function Tag({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: `${color}1A`, color }}>
      {children}
    </span>
  );
}

/** `_ForwardMessageDialog`: pick one of the admin's own chats. */
export function ForwardDialog({ user, currentId, message, text, onClose, onDone }: { user: User; currentId: string; message: ChatMessage; text: AdminChatText; onClose: () => void; onDone: (ok: boolean) => void }) {
  const [rows, setRows] = useState<AdminChatRow[] | null>(null);
  const [picked, setPicked] = useState<AdminChatRow | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => watchOwnRows(user.uid, (list) => setRows(list.filter((r) => r.key !== currentId)), () => setRows([])), [user.uid, currentId]);
  const go = async () => {
    if (!picked) return;
    setBusy(true);
    const ok = await forwardMessage(message, picked, user.uid, user.email)
      .then(() => true)
      .catch(() => false);
    setBusy(false);
    onDone(ok);
  };
  return (
    <Overlay onClose={onClose}>
      <Dialog
        title="Forward Message"
        actions={
          <>
            <button type="button" onClick={onClose} className={`${textButton} text-[#6B7280]`}>
              {text.cancel}
            </button>
            <button type="button" disabled={!picked || busy} onClick={() => void go()} className={`${textButton} text-[#0386FF]`}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : "Forward"}
            </button>
          </>
        }
      >
        <p className="text-xs font-semibold text-[#6B7280]">Message:</p>
        <p className="mt-1 line-clamp-3 rounded-lg bg-[#F3F4F6] p-2 text-sm text-[#374151]">{message.content}</p>
        <p className="mt-4 text-xs font-semibold text-[#6B7280]">Select a chat:</p>
        <div className="mt-2">
          {rows === null ? (
            <div className="flex justify-center p-4">
              <Loader2 size={24} className="animate-spin text-[#0386FF]" />
            </div>
          ) : !rows.length ? (
            <p className="p-3 text-sm text-[#6B7280]">No other chats available</p>
          ) : (
            rows.map((row) => (
              <button key={row.chatId} type="button" onClick={() => setPicked(row)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${picked?.chatId === row.chatId ? "bg-[#EFF6FF]" : "hover:bg-[#F9FAFB]"}`}>
                <PersonAvatar name={row.name} email={row.email} picture={row.picture} group={row.kind === "group"} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[#111827]">{rowTitle(row)}</span>
                  <span className="block text-xs text-[#6B7280]">{row.kind === "group" ? "Group" : (row.role ?? "")}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </Dialog>
    </Overlay>
  );
}
