"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { pickUserMatches, type PickUser } from "@/lib/adminTasks";
import { loadPickUsers } from "@/lib/adminTasksData";
import { BTN_PRIMARY, BTN_SECONDARY, Dialog, INPUT, Initials, Spinner } from "./ui";

/**
 * The three Flutter user pickers in one:
 *  - filters (UserSelectionDialog in user_selection_dialog.dart): search,
 *    name + e-mail, "N selected", "Select Users" / "Select User";
 *  - the task dialog (UserSelectionDialog in add_edit_task_dialog.dart):
 *    "Select Team Members", search, name + role, "Confirm Selection (N)";
 *  - create multiple (_MultiSelectUserDialog): no search, name + e-mail,
 *    "Done (N)".
 * All list the active users of the `users` collection.
 */
export function UserPickerDialog({
  title,
  subtitle,
  selected,
  multiple,
  searchable = true,
  searchHint = "Search users by name, email, phone, or ID",
  secondLine,
  confirmLabel,
  allowEmpty,
  onConfirm,
  onClose,
}: {
  title: string;
  subtitle?: string;
  selected: string[];
  multiple: boolean;
  searchable?: boolean;
  searchHint?: string;
  secondLine: "email" | "role";
  confirmLabel: (count: number) => string;
  allowEmpty?: boolean;
  onConfirm: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [users, setUsers] = useState<PickUser[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>(selected);

  useEffect(() => {
    let live = true;
    loadPickUsers()
      .then((list) => live && setUsers(list))
      .catch(() => {
        if (!live) return;
        setUsers([]);
        setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const shown = useMemo(() => (users ?? []).filter((u) => pickUserMatches(u, q)), [users, q]);

  const toggle = (id: string) =>
    setPicked((cur) => (multiple ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id]));

  return (
    <Dialog
      label={title}
      title={
        <span className="flex flex-col gap-0.5">
          <span>{title}</span>
          {subtitle ? <span className="text-[13px] font-normal text-[#64748B]">{subtitle}</span> : null}
        </span>
      }
      width={520}
      onClose={onClose}
      footer={
        <>
          {multiple ? <span className="mr-auto text-[13px] text-[#64748B]">{picked.length} selected</span> : null}
          <button type="button" className={BTN_SECONDARY} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={BTN_PRIMARY}
            disabled={!allowEmpty && picked.length === 0}
            onClick={() => {
              onConfirm(picked);
              onClose();
            }}
          >
            {confirmLabel(picked.length)}
          </button>
        </>
      }
    >
      {searchable ? (
        <label className="relative mb-3 block">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" aria-hidden="true" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchHint} aria-label={searchHint} className={`${INPUT} pl-9`} />
        </label>
      ) : null}
      {users === null ? (
        <Spinner label="Loading…" />
      ) : shown.length === 0 ? (
        <p className="py-10 text-center text-[#64748B]">
          {failed ? "Users could not be loaded." : q.trim() ? `No users found matching "${q.trim()}"` : "No users available"}
        </p>
      ) : (
        <ul className="m-0 flex max-h-[50vh] list-none flex-col gap-1 overflow-y-auto p-0">
          {shown.map((u) => {
            const on = picked.includes(u.id);
            return (
              <li key={u.id}>
                <button
                  type="button"
                  role={multiple ? "checkbox" : "radio"}
                  aria-checked={on}
                  onClick={() => toggle(u.id)}
                  className={`flex w-full items-center gap-3 rounded-[10px] border px-3 py-2 text-left ${
                    on ? "border-[#0386FF] bg-[#EFF6FF]" : "border-transparent hover:bg-[#F8FAFC]"
                  }`}
                >
                  <Initials name={u.name} size={34} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={`truncate font-semibold ${on ? "text-[#0386FF]" : "text-[#0F172A]"}`}>{u.name}</span>
                    <span className="truncate text-xs text-[#64748B]">{secondLine === "email" ? u.email : u.role}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`grid h-5 w-5 place-items-center border-2 text-[11px] font-bold text-white ${multiple ? "rounded-md" : "rounded-full"} ${
                      on ? "border-[#0386FF] bg-[#0386FF]" : "border-[#CBD5E1]"
                    }`}
                  >
                    {on ? "✓" : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
