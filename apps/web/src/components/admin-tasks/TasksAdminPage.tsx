"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { ArrowRightLeft, CalendarDays, Check, ChevronDown, ChevronUp, ClipboardList, Plus, Search, SquareCheck, Square, X } from "lucide-react";
import { auth } from "@/lib/firebase";
import { isCurrentUserAdmin } from "@/lib/userRoles";
import {
  NO_FILTERS,
  PRIORITIES,
  PRIORITY_LABEL,
  STATUSES,
  STATUS_LABEL,
  activeFilterCount,
  allLabels,
  applyTab,
  assigneeSummary,
  dueRangeText,
  filterTasks,
  formatDate,
  formatYMMMdJm,
  isOverdue,
  priorityValue,
  statusValue,
  summaryCounts,
  takeConfirmText,
  takeableBy,
  tsToDate,
  TRADE_FAILURE_TEXT,
  type DueRange,
  type RecurringFilter,
  type TabKey,
  type Task,
  type TaskFilters,
  type TaskPriority,
  type TaskStatus,
  type TradeState,
} from "@/lib/adminTasks";
import {
  adminUsesWebTasksPage,
  bulkUpdate,
  deleteTask,
  listenOffers,
  listenTasks,
  loadListName,
  takeTask,
  tasksCreatedBy,
  tradeFailureOf,
  updateTask,
} from "@/lib/adminTasksData";
import { MultiTaskDialog } from "./MultiTaskDialog";
import { TaskDetailsDialog } from "./TaskDetailsDialog";
import { TaskEditDialog } from "./TaskEditDialog";
import { UserPickerDialog } from "./UserPickerDialog";
import { fromIsoDay, isoDay } from "./RecurrencePicker";
import { BTN_PRIMARY, BTN_SECONDARY, ChoiceDialog, ConfirmDialog, Dialog, Initials, Pill, Spinner, type Say } from "./ui";

type Access = "checking" | "signedOut" | "denied" | "notMoved" | "switchError" | "allowed";

/**
 * The admin Tasks page. It renders only inside the Flutter web app's content
 * area (same-origin iframe, `?embed=1`), like Users and Finance, and only
 * for admins settings/admin_tasks_web_cutover moves here; a direct visit goes
 * to the Flutter app.
 */
export function TasksAdminPage() {
  const [embedded, setEmbedded] = useState(false);
  const [access, setAccess] = useState<Access>("checking");
  const [user, setUser] = useState<User | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const inFlutterFrame = window.self !== window.top || new URLSearchParams(window.location.search).has("embed");
    if (inFlutterFrame) setEmbedded(true);
    else window.location.replace("/app/");
  }, []);

  useEffect(() => {
    let live = true;
    const off = onAuthStateChanged(auth, async (next) => {
      if (!live) return;
      setUser(next);
      if (!next) {
        setAccess("signedOut");
        return;
      }
      setAccess("checking");
      const isAdmin = await isCurrentUserAdmin(next).catch(() => false);
      if (!live) return;
      if (!isAdmin) {
        setAccess("denied");
        return;
      }
      try {
        const moved = await adminUsesWebTasksPage(next.uid);
        if (live) setAccess(moved ? "allowed" : "notMoved");
      } catch {
        if (live) setAccess("switchError");
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [attempt]);

  if (!embedded) return null;
  if (access === "checking") return <Spinner label="Loading…" />;
  if (access !== "allowed" || !user) {
    const message =
      access === "signedOut"
        ? "Sign in to see tasks."
        : access === "denied"
          ? "Tasks is for administrators."
          : access === "switchError"
            ? "Tasks could not be opened."
            : "Reload the page to open Tasks.";
    return (
      <main className="p-6 font-sans">
        <h1 className="text-lg font-bold text-slate-900">Tasks</h1>
        <p className="mt-2 text-sm text-slate-600">{message}</p>
        {access === "switchError" ? (
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="mt-3 min-h-10 rounded-[10px] border border-[#CBD5E1] bg-white px-4 font-semibold">
            Try again
          </button>
        ) : null}
        {access === "notMoved" ? (
          <button type="button" onClick={() => (window.top ?? window).location.reload()} className="mt-3 min-h-10 rounded-[10px] border border-[#CBD5E1] bg-white px-4 font-semibold">
            Reload
          </button>
        ) : null}
      </main>
    );
  }
  return <TasksBoard viewerUid={user.uid} viewerEmail={user.email} />;
}

// ─── Board ─────────────────────────────────────────────────────────────────

type FilterDialog = "status" | "priority" | "assignedTo" | "assignedBy" | "due" | "recurring" | "labels" | null;
type BulkDialog = "status" | "priority" | "delete" | null;

const TABS: [TabKey, string][] = [
  ["all", "All Tasks"],
  ["my_tasks", "My Tasks"],
  ["today", "Today"],
  ["drafts", "Drafts"],
];

function TasksBoard({ viewerUid, viewerEmail }: { viewerUid: string; viewerEmail: string | null }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [offers, setOffers] = useState<TradeState[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const fetching = useRef(new Set<string>());
  const [tab, setTab] = useState<TabKey>("all");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<TaskFilters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterDialog, setFilterDialog] = useState<FilterDialog>(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDialog, setBulkDialog] = useState<BulkDialog>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ task: Task | null } | null>(null);
  const [multiOpen, setMultiOpen] = useState(false);
  const [addMenu, setAddMenu] = useState(false);
  const [assigneePopup, setAssigneePopup] = useState<string[] | null>(null);
  const [taking, setTaking] = useState<Task | null>(null);
  const [takingId, setTakingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(
    () =>
      listenTasks(
        (list) => {
          setTasks(list);
          setLoadError("");
        },
        (e) => setLoadError(e.message || "Unknown error"),
      ),
    [],
  );
  useEffect(() => listenOffers(setOffers), []);

  const say: Say = useCallback((text, tone = "ok") => {
    setToast({ text, tone });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), tone === "error" ? 6000 : 3200);
  }, []);

  const ensureNames = useCallback((ids: string[]) => {
    for (const raw of ids) {
      const id = raw;
      if (!id || fetching.current.has(id)) continue;
      fetching.current.add(id);
      void loadListName(id).then((name) => setNames((cur) => (cur.get(id) === name ? cur : new Map(cur).set(id, name))));
    }
  }, []);

  const offeredIds = useMemo(() => new Set(offers.map((s) => s.taskId)), [offers]);
  const takeable = useMemo(() => takeableBy(offers, viewerUid), [offers, viewerUid]);
  const view = useMemo(() => {
    if (!tasks) return [];
    return applyTab(filterTasks(tasks, filters, search), tab, viewerUid, now, takeable);
  }, [tasks, filters, search, tab, viewerUid, now, takeable]);

  useEffect(() => {
    const ids = new Set<string>();
    for (const t of view) {
      if (t.createdBy) ids.add(t.createdBy);
      for (const a of t.assignedTo) ids.add(a);
      if (t.offer?.offeredBy) ids.add(t.offer.offeredBy);
    }
    if (filters.assignedBy) ids.add(filters.assignedBy);
    ensureNames([...ids]);
  }, [view, filters.assignedBy, ensureNames]);

  const detailsTask = detailsId ? tasks?.find((t) => t.id === detailsId) ?? null : null;
  useEffect(() => {
    if (detailsId && tasks && !tasks.some((t) => t.id === detailsId)) setDetailsId(null);
  }, [detailsId, tasks]);

  const filterCount = activeFilterCount(filters);
  const counts = summaryCounts(view);
  const labels = useMemo(() => allLabels(tasks ?? []), [tasks]);

  const setFilter = (p: Partial<TaskFilters>) => setFilters((f) => ({ ...f, ...p }));
  const leaveBulk = () => {
    setSelected(new Set());
    setBulkMode(false);
  };

  /** A chip clears its filter when active, else opens its dialog (QuickTasksScreen). */
  const chip = (key: Exclude<FilterDialog, null>, label: string, value: string | null, clear: Partial<TaskFilters>) => (
    <button
      key={key}
      type="button"
      onClick={() => (value !== null ? setFilter(clear) : setFilterDialog(key))}
      aria-pressed={value !== null}
      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-semibold ${
        value !== null ? "border-[#0386FF] bg-[#0386FF] text-white" : "border-[#CBD5E1] bg-white text-[#334155] hover:border-[#94A3B8]"
      }`}
    >
      {value ?? label}
      {value !== null ? <X size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
    </button>
  );

  const quickToggle = async (t: Task) => {
    try {
      await updateTask({ ...t, status: t.status === "done" ? "todo" : "done" });
    } catch {
      say("Error updating task", "error");
    }
  };

  const takeOffered = async (t: Task) => {
    setTakingId(t.id);
    try {
      await takeTask(t.id);
      say("The task is yours.");
    } catch (e) {
      say(TRADE_FAILURE_TEXT[tradeFailureOf(e)], "error");
    } finally {
      setTakingId(null);
    }
  };

  const bulkSet = async (field: "status" | "priority", value: string) => {
    const ids = [...selected];
    try {
      await bulkUpdate(ids, field, value);
      leaveBulk();
      say(`Updated ${ids.length} ${ids.length === 1 ? "task" : "tasks"}`);
    } catch {
      say("Error updating tasks", "error");
    }
  };

  const bulkDelete = async () => {
    const mine = await tasksCreatedBy([...selected], viewerUid);
    if (mine.length === 0) {
      say("You can only delete tasks you created", "error");
      return;
    }
    let count = 0;
    let failed = 0;
    for (const id of mine) {
      try {
        await deleteTask(id);
        count++;
      } catch {
        failed++;
      }
    }
    leaveBulk();
    say(failed > 0 ? `Deleted ${count} task(s), ${failed} failed` : `Deleted ${count} task(s)`, failed > 0 ? "error" : "ok");
  };

  const offeredTabLabel = takeable.length > 0 ? `Offered tasks (${takeable.length})` : "Offered tasks";

  let body: React.ReactNode;
  if (loadError) {
    body = <p className="p-12 text-center text-[#B91C1C]">Error: {loadError}</p>;
  } else if (tasks === null) {
    body = <Spinner label="Loading…" />;
  } else if (tab === "offered") {
    body =
      view.length === 0 ? (
        <Empty icon={<ArrowRightLeft size={44} />} title="No tasks are on offer." hint="A task another leader offers appears here." />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {view.map((t) => {
            const by = t.offer?.offeredByName || (t.offer ? names.get(t.offer.offeredBy) ?? "" : "");
            const due = t.dueDate ? tsToDate(t.dueDate) : null;
            return (
              <li key={t.id}>
                <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 hover:border-[#C4B5FD]">
                  <button type="button" onClick={() => setDetailsId(t.id)} className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left">
                    <span className="flex items-center gap-2">
                      <span className="font-semibold">{t.title}</span>
                      <Pill color="#7C3AED">Offered</Pill>
                    </span>
                    {by ? <span className="text-[13px] text-[#64748B]">Offered by {by}</span> : null}
                    {due ? <span className={`text-[13px] ${due.getTime() < now.getTime() ? "font-semibold text-[#DC2626]" : "text-[#64748B]"}`}>Due {formatYMMMdJm(due)}</span> : null}
                  </button>
                  <button
                    type="button"
                    disabled={takingId === t.id}
                    onClick={() => setTaking(t)}
                    className="rounded-[10px] bg-[#7C3AED] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                  >
                    {takingId === t.id ? "Taking…" : "Take this task"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      );
  } else if (tasks.length === 0 || view.length === 0) {
    body = <Empty icon={<ClipboardList size={44} />} title="No Tasks Found" hint="Try adjusting your filters or search" />;
  } else {
    body = (
      <>
        <div className="flex flex-wrap items-center gap-1.5 px-1 text-[13px] text-[#64748B]">
          <span>The view contains</span>
          <span className="font-semibold text-[#0F172A]">
            {counts.total} task{counts.total === 1 ? "" : "s"}
          </span>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={() => setFilter({ status: "todo" })} className="font-semibold text-[#0386FF] hover:underline">
            {counts.open} open
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={() => setFilter({ status: "done" })} className="font-semibold text-[#10B981] hover:underline">
            {counts.done} done
          </button>
        </div>
        <ul className="m-0 list-none divide-y divide-[#E2E8F0] overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white p-0">
          {view.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              now={now}
              names={names}
              offered={offeredIds.has(t.id)}
              bulkMode={bulkMode}
              selected={selected.has(t.id)}
              onOpen={() => {
                if (bulkMode)
                  setSelected((cur) => {
                    const next = new Set(cur);
                    if (next.has(t.id)) next.delete(t.id);
                    else next.add(t.id);
                    return next;
                  });
                else setDetailsId(t.id);
              }}
              onQuickToggle={() => void quickToggle(t)}
              onAssignees={() => setAssigneePopup(t.assignedTo)}
            />
          ))}
        </ul>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => (bulkMode ? leaveBulk() : setBulkMode(true))}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-[#0386FF] hover:bg-[#EFF6FF]"
          >
            {bulkMode ? <SquareCheck size={16} aria-hidden="true" /> : <Square size={16} aria-hidden="true" />}
            {bulkMode ? "Exit Selection" : "Select Multiple"}
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="tasks-area min-h-screen bg-[#F8FAFC] font-sans text-sm text-[#0F172A]">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-3 px-4 pb-28 pt-5 md:px-8 md:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="m-0 text-[22px] font-bold tracking-[-0.01em] md:text-[26px]">Tasks</h1>
          <label className="relative w-full max-w-[360px]">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Tasks"
              aria-label="Search Tasks"
              className="min-h-10 w-full rounded-full border border-[#E2E8F0] bg-white pl-9 pr-3 outline-none focus:border-[#0386FF]"
            />
          </label>
        </div>

        <div role="tablist" aria-label="Task views" className="flex gap-1 overflow-x-auto border-b border-[#E2E8F0]">
          {[...TABS, ["offered", offeredTabLabel] as [TabKey, string]].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-[13.5px] ${tab === key ? "border-[#0386FF] font-semibold text-[#0386FF]" : "border-transparent font-medium text-[#475569] hover:text-[#0F172A]"}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-semibold text-[#334155] hover:bg-white"
          >
            {filtersOpen ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
            {filtersOpen ? "Hide filters" : "Show filters"}
          </button>
          {!filtersOpen && filterCount > 0 ? (
            <>
              <button type="button" onClick={() => setFiltersOpen(true)} className="rounded-full bg-[#E2E8F0] px-2.5 py-1 text-[12px] font-semibold">
                Filters ({filterCount})
              </button>
              <button type="button" onClick={() => setFilters(NO_FILTERS)} className="rounded-lg px-2 py-1 text-[13px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]">
                Clear All
              </button>
            </>
          ) : null}
        </div>
        {filtersOpen ? (
          <div className="flex flex-wrap items-center gap-2">
            {chip("status", "Status", filters.status ? STATUS_LABEL[filters.status] : null, { status: null })}
            {chip("priority", "Priority", filters.priority ? PRIORITY_LABEL[filters.priority] : null, { priority: null })}
            {chip("assignedTo", "Assigned To", filters.assignedTo.length > 0 ? `${filters.assignedTo.length} selected` : null, { assignedTo: [] })}
            {chip("assignedBy", "Assigned By", filters.assignedBy ? names.get(filters.assignedBy) ?? "Unknown" : null, { assignedBy: null })}
            {chip("due", "Due Date", filters.due ? dueRangeText(filters.due) : null, { due: null })}
            {chip("recurring", "Recurring", filters.recurring === "recurring" ? "Recurring Only" : filters.recurring === "oneTime" ? "One-time Only" : null, { recurring: null })}
            {chip("labels", "Labels", filters.labels.length > 0 ? `${filters.labels.length} label${filters.labels.length === 1 ? "" : "s"}` : null, { labels: [] })}
            {filterCount > 0 ? (
              <button type="button" onClick={() => setFilters(NO_FILTERS)} className="rounded-lg px-2 py-1 text-[13px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]">
                Clear All
              </button>
            ) : null}
          </div>
        ) : null}

        {selected.size > 0 ? (
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-white">
            <span className="mr-auto font-semibold">{selected.size} selected</span>
            <button type="button" onClick={() => setBulkDialog("status")} className="rounded-lg px-3 py-1.5 font-semibold hover:bg-white/10">
              Change Status
            </button>
            <button type="button" onClick={() => setBulkDialog("priority")} className="rounded-lg px-3 py-1.5 font-semibold hover:bg-white/10">
              Change Priority
            </button>
            <button type="button" onClick={() => setBulkDialog("delete")} className="rounded-lg px-3 py-1.5 font-semibold text-[#FCA5A5] hover:bg-white/10">
              Delete
            </button>
            <button type="button" aria-label="Clear selection" onClick={leaveBulk} className="rounded-lg p-1.5 hover:bg-white/10">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {body}
      </div>

      <div className="fixed bottom-6 right-6 z-30 flex items-stretch overflow-visible rounded-2xl shadow-[0_8px_24px_rgba(3,134,255,0.35)]">
        <button type="button" onClick={() => setEditing({ task: null })} className="flex min-h-12 items-center gap-2 rounded-l-2xl bg-[#0386FF] pl-5 pr-4 font-semibold text-white hover:bg-[#0369D9]">
          <Plus size={20} aria-hidden="true" /> Add Task
        </button>
        <button
          type="button"
          aria-label="More ways to add tasks"
          aria-expanded={addMenu}
          onClick={() => setAddMenu((v) => !v)}
          className="flex min-h-12 items-center rounded-r-2xl border-l border-white/30 bg-[#0386FF] px-2.5 text-white hover:bg-[#0369D9]"
        >
          <ChevronUp size={18} aria-hidden="true" />
        </button>
        {addMenu ? (
          <div role="menu" className="absolute bottom-full right-0 mb-2 flex w-56 flex-col rounded-xl border border-[#E2E8F0] bg-white py-1.5 text-[#0F172A] shadow-xl">
            <button
              type="button"
              role="menuitem"
              className="px-4 py-2.5 text-left font-medium hover:bg-[#F8FAFC]"
              onClick={() => {
                setAddMenu(false);
                setEditing({ task: null });
              }}
            >
              Add Single Task
            </button>
            <button
              type="button"
              role="menuitem"
              className="px-4 py-2.5 text-left font-medium hover:bg-[#F8FAFC]"
              onClick={() => {
                setAddMenu(false);
                setMultiOpen(true);
              }}
            >
              Add Multiple Tasks
            </button>
          </div>
        ) : null}
      </div>

      {filterDialog === "status" ? (
        <ChoiceDialog<TaskStatus>
          title="Filter By Status"
          options={[[null, "All Statuses"], ...STATUSES.map((s) => [s, STATUS_LABEL[s]] as [TaskStatus, string])]}
          value={filters.status}
          onPick={(v) => setFilter({ status: v })}
          onClose={() => setFilterDialog(null)}
        />
      ) : null}
      {filterDialog === "priority" ? (
        <ChoiceDialog<TaskPriority>
          title="Filter By Priority"
          options={[[null, "All Priorities"], ...PRIORITIES.map((p) => [p, PRIORITY_LABEL[p]] as [TaskPriority, string])]}
          value={filters.priority}
          onPick={(v) => setFilter({ priority: v })}
          onClose={() => setFilterDialog(null)}
        />
      ) : null}
      {filterDialog === "recurring" ? (
        <ChoiceDialog<"recurring" | "oneTime">
          title="Filter By Recurring"
          options={[
            [null, "All Tasks"],
            ["recurring", "Recurring Only"],
            ["oneTime", "One Time Only"],
          ]}
          value={filters.recurring}
          onPick={(v) => setFilter({ recurring: v as RecurringFilter })}
          onClose={() => setFilterDialog(null)}
        />
      ) : null}
      {filterDialog === "assignedTo" ? (
        <UserPickerDialog
          title="Filter By Assigned To"
          subtitle="Select users to filter tasks"
          selected={filters.assignedTo}
          multiple
          secondLine="email"
          confirmLabel={() => "Select Users"}
          onConfirm={(ids) => setFilter({ assignedTo: ids })}
          onClose={() => setFilterDialog(null)}
        />
      ) : null}
      {filterDialog === "assignedBy" ? (
        <UserPickerDialog
          title="Filter By Assigned By"
          subtitle="Select the user who created the tasks"
          selected={filters.assignedBy ? [filters.assignedBy] : []}
          multiple={false}
          secondLine="email"
          confirmLabel={() => "Select User"}
          onConfirm={(ids) => setFilter({ assignedBy: ids[0] ?? null })}
          onClose={() => setFilterDialog(null)}
        />
      ) : null}
      {filterDialog === "due" ? <DueRangeDialog onApply={(r) => setFilter({ due: r })} onClose={() => setFilterDialog(null)} /> : null}
      {filterDialog === "labels" ? (
        <LabelsDialog all={labels} selected={filters.labels} onApply={(l) => setFilter({ labels: l })} onClose={() => setFilterDialog(null)} />
      ) : null}

      {bulkDialog === "status" ? (
        <Dialog label="Change status" title={`Change Status for ${selected.size} Tasks`} onClose={() => setBulkDialog(null)} width={380}>
          <div className="flex flex-col">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                className="min-h-11 rounded-lg px-3 text-left hover:bg-[#F8FAFC]"
                onClick={() => {
                  setBulkDialog(null);
                  void bulkSet("status", statusValue(s));
                }}
              >
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}
      {bulkDialog === "priority" ? (
        <Dialog label="Change priority" title={`Change Priority for ${selected.size} Tasks`} onClose={() => setBulkDialog(null)} width={380}>
          <div className="flex flex-col">
            {PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                className="min-h-11 rounded-lg px-3 text-left hover:bg-[#F8FAFC]"
                onClick={() => {
                  setBulkDialog(null);
                  void bulkSet("priority", priorityValue(p));
                }}
              >
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}
      {bulkDialog === "delete" ? (
        <ConfirmDialog
          title="Delete Tasks"
          body={`Are you sure you want to delete ${selected.size} task(s)? This action cannot be undone.`}
          confirm="Delete"
          danger
          onCancel={() => setBulkDialog(null)}
          onConfirm={async () => {
            setBulkDialog(null);
            await bulkDelete();
          }}
        />
      ) : null}

      {assigneePopup ? (
        <Dialog label="Assigned to" title={`Assigned To (${assigneePopup.length})`} onClose={() => setAssigneePopup(null)} width={380} footer={<button type="button" className={BTN_SECONDARY} onClick={() => setAssigneePopup(null)}>Close</button>}>
          <ul className="m-0 flex list-none flex-col p-0">
            {assigneePopup.map((id) => {
              const name = names.get(id) ?? "Loading...";
              return (
                <li key={id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left hover:bg-[#F8FAFC]"
                    onClick={() => {
                      setAssigneePopup(null);
                      setFilter({ assignedTo: [id] });
                    }}
                  >
                    <Initials name={name || "?"} size={32} />
                    {name}
                  </button>
                </li>
              );
            })}
          </ul>
        </Dialog>
      ) : null}

      {taking ? (
        <ConfirmDialog
          title="Take this task"
          body={takeConfirmText(taking.title, taking.offer?.offeredByName || (taking.offer ? names.get(taking.offer.offeredBy) ?? "" : ""))}
          confirm="Take this task"
          onCancel={() => setTaking(null)}
          onConfirm={async () => {
            const t = taking;
            setTaking(null);
            await takeOffered(t);
          }}
        />
      ) : null}

      {detailsTask ? (
        <TaskDetailsDialog
          key={detailsTask.id}
          task={detailsTask}
          viewerUid={viewerUid}
          viewerEmail={viewerEmail}
          names={names}
          say={say}
          onEdit={() => {
            setDetailsId(null);
            setEditing({ task: detailsTask });
          }}
          onClose={() => setDetailsId(null)}
        />
      ) : null}
      {editing ? <TaskEditDialog task={editing.task} viewerUid={viewerUid} names={names} say={say} onClose={() => setEditing(null)} /> : null}
      {multiOpen ? <MultiTaskDialog viewerUid={viewerUid} say={say} onClose={() => setMultiOpen(false)} /> : null}

      {toast ? (
        <div
          role={toast.tone === "error" ? "alert" : "status"}
          className={`fixed bottom-24 left-1/2 z-[70] w-max max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-xl px-[18px] py-3 font-semibold text-white shadow-[0_10px_30px_rgba(15,23,42,0.25)] ${
            toast.tone === "error" ? "bg-[#B91C1C]" : "bg-[#0F172A]"
          }`}
        >
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}

function Empty({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center">
      <span className="text-[#94A3B8]" aria-hidden="true">
        {icon}
      </span>
      <span className="text-[16px] font-semibold text-[#475569]">{title}</span>
      <span className="text-[13px] text-[#94A3B8]">{hint}</span>
    </div>
  );
}

function TaskRow({
  task,
  now,
  names,
  offered,
  bulkMode,
  selected,
  onOpen,
  onQuickToggle,
  onAssignees,
}: {
  task: Task;
  now: Date;
  names: Map<string, string>;
  offered: boolean;
  bulkMode: boolean;
  selected: boolean;
  onOpen: () => void;
  onQuickToggle: () => void;
  onAssignees: () => void;
}) {
  const done = task.status === "done";
  const due = task.dueDate ? tsToDate(task.dueDate) : null;
  const assigneeNames = task.assignedTo.map((id) => names.get(id) ?? "...");
  const label =
    task.assignedTo.length === 1 ? names.get(task.assignedTo[0]) ?? "Loading..." : assigneeSummary(assigneeNames);
  return (
    <li className={selected ? "bg-[#0386FF]/5" : "bg-white"}>
      <div className="flex items-start gap-3 px-3 py-2.5">
        {bulkMode ? (
          <button type="button" role="checkbox" aria-checked={selected} aria-label={`Select ${task.title}`} onClick={onOpen} className={`mt-0.5 ${selected ? "text-[#0386FF]" : "text-[#94A3B8]"}`}>
            {selected ? <SquareCheck size={20} aria-hidden="true" /> : <Square size={20} aria-hidden="true" />}
          </button>
        ) : (
          <button
            type="button"
            role="checkbox"
            aria-checked={done}
            aria-label={done ? `Mark ${task.title} as to do` : `Mark ${task.title} as done`}
            onClick={onQuickToggle}
            className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border-2 ${done ? "border-[#059669] bg-[#059669] text-white" : "border-[#94A3B8] bg-transparent"}`}
          >
            {done ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
          </button>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <button type="button" onClick={onOpen} className="flex min-w-0 items-center gap-2 text-left">
            <span className={`min-w-0 flex-1 truncate text-[14px] font-semibold ${done ? "text-[#94A3B8] line-through" : "text-[#1E293B]"}`}>{task.title}</span>
            {offered ? <Pill color="#7C3AED">Offered</Pill> : null}
            {task.priority === "high" ? (
              <span className="rounded bg-[#EF4444]/10 px-1.5 py-0.5 text-[11px] font-bold text-[#EF4444]">High</span>
            ) : null}
          </button>
          <div className="flex min-w-0 items-center gap-3">
            {due ? (
              <button type="button" onClick={onOpen} className={`flex items-center gap-1 text-[12px] ${isOverdue(task, now) ? "text-[#DC2626]" : "text-[#64748B]"}`}>
                <CalendarDays size={12} aria-hidden="true" />
                {formatDate(due, "MMM d, h:mm a")}
              </button>
            ) : null}
            {task.assignedTo.length > 0 ? (
              <button type="button" onClick={onAssignees} className="flex min-w-0 items-center gap-1.5 rounded-full py-0.5 pr-2 hover:bg-[#F1F5F9]" aria-label={`Assigned to ${assigneeNames.join(", ")}`}>
                <span className="flex -space-x-1.5">
                  {task.assignedTo.slice(0, 3).map((id) => (
                    <Initials key={id} name={names.get(id) || id || "?"} size={22} />
                  ))}
                </span>
                <span className="truncate text-[12px] text-[#475569]">{label}</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  );
}

function DueRangeDialog({ onApply, onClose }: { onApply: (r: DueRange) => void; onClose: () => void }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const s = fromIsoDay(start);
  const e = fromIsoDay(end);
  const valid = !!s && !!e && s.getTime() <= e.getTime();
  const max = new Date();
  max.setFullYear(max.getFullYear() + 5);
  return (
    <Dialog
      label="Select Due Date Range"
      title="Select Due Date Range"
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className={BTN_SECONDARY} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={BTN_PRIMARY}
            disabled={!valid}
            onClick={() => {
              if (s && e) onApply({ start: s, end: e });
              onClose();
            }}
          >
            Apply
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#475569]">From</span>
          <input type="date" min="2020-01-01" max={isoDay(max)} value={start} onChange={(ev) => setStart(ev.target.value)} className="rounded-[10px] border border-[#CBD5E1] px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-[#475569]">To</span>
          <input type="date" min={start || "2020-01-01"} max={isoDay(max)} value={end} onChange={(ev) => setEnd(ev.target.value)} className="rounded-[10px] border border-[#CBD5E1] px-3 py-2" />
        </label>
      </div>
    </Dialog>
  );
}

function LabelsDialog({ all, selected, onApply, onClose }: { all: string[]; selected: string[]; onApply: (l: string[]) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>(selected);
  return (
    <Dialog
      label="Filter By Labels"
      title="Filter By Labels"
      onClose={onClose}
      width={380}
      footer={
        <>
          <button type="button" className={BTN_SECONDARY} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={BTN_PRIMARY}
            onClick={() => {
              onApply(picked);
              onClose();
            }}
          >
            Apply
          </button>
        </>
      }
    >
      {all.length === 0 ? (
        <p className="m-0 py-6 text-center text-[#64748B]">No labels available</p>
      ) : (
        <div className="flex flex-col">
          {all.map((l) => (
            <label key={l} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-[#F8FAFC]">
              <input type="checkbox" checked={picked.includes(l)} onChange={() => setPicked((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]))} className="h-4 w-4 accent-[#0386FF]" />
              {l}
            </label>
          ))}
        </div>
      )}
    </Dialog>
  );
}
