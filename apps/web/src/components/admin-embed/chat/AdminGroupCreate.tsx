"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { ArrowLeft, Check, Loader2, Search, Users, X } from "lucide-react";
import { groupCandidateMatches, rowInitials } from "@/lib/adminChat";
import { createGroup, loadAllUsers } from "@/lib/adminChatData";
import { translatedRole, type AdminChatText } from "@/lib/adminChatText";
import { getCurrentUserRecord } from "@/lib/userRoles";
import { activeRoleOf } from "@/lib/roles";
import { storedActiveRole } from "@/lib/parentCutover";
import { leaderTitle } from "@/lib/leaderTitle";
import { displayName, type ChatPerson } from "@/lib/parentChat";

/** GroupCreationScreen. */
export function AdminGroupCreate({ user, text, onBack, onCreated }: { user: User; text: AdminChatText; onBack: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [users, setUsers] = useState<ChatPerson[] | null>(null);
  const [error, setError] = useState(false);
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void loadAllUsers(user.email)
      .then((list) => active && setUsers(list))
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [user.email]);
  useEffect(() => {
    if (!failure) return;
    const timer = window.setTimeout(() => setFailure(null), 4000);
    return () => window.clearTimeout(timer);
  }, [failure]);

  const canCreate = !!name.trim() && selected.length > 0 && !creating;
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const create = async () => {
    if (!canCreate) return;
    setCreating(true);
    try {
      const record = await getCurrentUserRecord(user);
      const role = activeRoleOf(record ?? undefined, storedActiveRole()) || null;
      await createGroup(name.trim(), [...selected], description.trim(), user.uid, role);
      onCreated(name.trim());
    } catch (e) {
      setFailure(String(e).includes("Only administrators") ? "Only administrators can create group chats" : "Failed to create group. Please try again.");
      setCreating(false);
    }
  };

  const shown = (users ?? []).filter((u) => !search || groupCandidateMatches(u, search));
  const countText = selected.length === 0 ? text.groupSelectMembers : `${selected.length} member${selected.length === 1 ? "" : "s"} selected`;

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-[#F8FAFC]">
      <header className="flex h-[72px] shrink-0 items-center gap-4 border-b border-[#F1F5F9] bg-white px-4">
        <button type="button" onClick={onBack} aria-label={text.cancel} className="grid h-10 w-10 place-items-center rounded-xl bg-[#F1F5F9] text-[#374151] hover:bg-[#E2E8F0]">
          <ArrowLeft size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold text-[#111827]">{text.groupCreateTitle}</p>
          <p className="text-[13px] text-[#6B7280]">{text.groupAddMembersSubtitle}</p>
        </div>
        <button type="button" onClick={() => void create()} disabled={!canCreate} className="rounded-xl bg-[#0386FF] px-5 py-2.5 text-sm font-semibold text-white disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]">
          {creating ? <Loader2 size={18} className="animate-spin" /> : text.groupCreate}
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <section className="m-4 rounded-2xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#0386FF]/10 text-[#0386FF]">
              <Users size={22} />
            </span>
            <div>
              <p className="text-base font-semibold text-[#111827]">{text.groupInformation}</p>
              <p className="text-[13px] text-[#6B7280]">{text.groupSetNameDesc}</p>
            </div>
          </div>
          <label className="mt-5 block text-sm font-medium text-[#374151]">
            {text.groupName}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={text.groupEnterName} className="mt-2 w-full rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3 text-[15px] text-[#111827] outline-none focus:border-[#0386FF]" />
          </label>
          <label className="mt-4 block text-sm font-medium text-[#374151]">
            {text.groupDescription}
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder={text.groupEnterDesc} rows={3} className="mt-2 w-full rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3 text-[15px] text-[#111827] outline-none focus:border-[#0386FF]" />
          </label>
        </section>
        <section className="m-4 rounded-2xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-[#111827]">{text.addMembers}</p>
              <p className="text-[13px] text-[#6B7280]">{countText}</p>
            </div>
            {selected.length ? <span className="rounded-full bg-[#0386FF] px-2.5 py-1 text-xs font-bold text-white">{selected.length}</span> : null}
          </div>
          <label className="mt-4 flex items-center gap-2 rounded-xl bg-[#F3F4F6] px-4 py-3">
            <Search size={20} className="text-[#9CA3AF]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={text.searchUsers} className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
            {search ? (
              <button type="button" aria-label={text.clear} onClick={() => setSearch("")} className="text-[#9CA3AF]">
                <X size={18} />
              </button>
            ) : null}
          </label>
          <div className="mt-3">
            {error ? (
              <p className="py-8 text-center text-sm text-[#374151]">{text.errorLoadingUsers}</p>
            ) : users === null ? (
              <div className="flex justify-center py-8">
                <Loader2 size={28} className="animate-spin text-[#0386FF]" />
              </div>
            ) : !shown.length ? (
              <div className="flex flex-col items-center py-10 text-center">
                <span className="grid h-[120px] w-[120px] place-items-center rounded-full bg-[#6B7280]/10 text-[#6B7280]">
                  <Users size={48} />
                </span>
                <p className="mt-6 text-lg font-semibold text-[#111827]">{search ? "No users found" : "No users available"}</p>
                <p className="mt-2 text-sm text-[#6B7280]">{search ? "Try a different search term" : "Users will appear here when available"}</p>
              </div>
            ) : (
              <ul>
                {shown.map((u) => {
                  const on = selected.includes(u.id);
                  return (
                    <li key={u.id}>
                      <button type="button" onClick={() => toggle(u.id)} aria-pressed={on} className={`mx-2 my-0.5 flex w-[calc(100%-16px)] items-center gap-3 rounded-xl border p-3 text-left ${on ? "border-[#0386FF] bg-[#0386FF]/10" : "border-transparent hover:bg-[#F9FAFB]"}`}>
                        <span className={`grid h-5 w-5 shrink-0 place-items-center rounded border-2 ${on ? "border-[#0386FF] bg-[#0386FF] text-white" : "border-[#D1D5DB]"}`}>{on ? <Check size={14} /> : null}</span>
                        <span className="relative shrink-0">
                          <span className="grid h-10 w-10 place-items-center rounded-full border-2 border-[#0386FF]/20 bg-[#0386FF]/10 text-sm font-semibold text-[#0386FF]">{rowInitials(u)}</span>
                          {u.isOnline ? <span className="absolute right-0.5 bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#10B981]" /> : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold text-[#111827]">{displayName(u)}</span>
                          <span className={`block truncate text-[13px] ${u.role ? "font-medium text-[#0386FF]" : "text-[#6B7280]"}`}>{u.role ? (leaderTitle(u.role, u.jobTitle) ?? translatedRole(u.role, text)) : u.email}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
      {failure ? (
        <div role="status" className="fixed bottom-6 left-1/2 z-[130] -translate-x-1/2 rounded-lg bg-[#EF4444] px-4 py-3 text-sm text-white shadow-xl">
          {failure}
        </div>
      ) : null}
    </div>
  );
}
