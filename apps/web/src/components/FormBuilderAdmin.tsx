"use client";

import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { Copy, FileText, HelpCircle, Layers, Link2, Lock, MoreVertical, Pause, Pencil, Play, Plus, Search, SearchX, Trash2, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { auth, db } from "@/lib/firebase";
import { dateLocale, tr } from "@/lib/i18n";
import { isCurrentUserAdmin } from "@/lib/userRoles";
import {
  BUILDER_CUTOVER_DOC,
  builderCutoverAllows,
  describeAudience,
  visibleTemplates,
  type SortBy,
  type StatusFilter,
  type TemplateRow,
} from "@/lib/adminFormBuilder";
import { deleteTemplate, duplicateTemplate, setTemplateActive, watchTemplates } from "@/lib/adminFormBuilderData";
import { AudienceDialog, ShareLinkDialog } from "@/components/admin-form-builder/ListDialogs";
import { TemplateEditorDialog } from "@/components/admin-form-builder/TemplateEditor";
import { FormBuilderEditor } from "@/components/admin-form-builder/FormBuilderEditor";
import { ConfirmDialog, Spinner, ToastView, type Toast } from "@/components/admin-form-builder/ui";

type Access = "checking" | "signedOut" | "denied" | "notMoved" | "allowed";
type Data = Record<string, unknown>;
type Open = { kind: "edit" | "audience" | "share" | "delete"; row: TemplateRow } | null;

/** Tells the Flutter page around the frame to do something only it can (open the builder full screen, close it). */
function postToFlutter(frame: string | null, message: Data): boolean {
  if (!frame || !window.parent || window.parent === window) return false;
  window.parent.postMessage({ source: "alluwal-admin-forms", frame, ...message }, window.location.origin);
  return true;
}

/**
 * Admin → Form Builder (Forms list, its dialogs, and Create Form). Renders only
 * inside the Flutter web app (same-origin iframe, `?embed=1`), and only for
 * admins that settings/admin_forms_builder_web_cutover moves here; a direct
 * visit goes to the Flutter app. `view=create` is the builder, opened by
 * Flutter as its own full-screen route. Feature IDs: docs/migrations/admin-forms.
 */
export function FormBuilderAdmin() {
  const [embedded, setEmbedded] = useState(false);
  const [access, setAccess] = useState<Access>("checking");
  const [params, setParams] = useState<{ view: "list" | "create"; frame: string | null }>({ view: "list", frame: null });
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const inFlutterFrame = window.self !== window.top || search.has("embed");
    if (!inFlutterFrame) {
      window.location.replace("/app/");
      return;
    }
    setEmbedded(true);
    setParams({ view: search.get("view") === "create" ? "create" : "list", frame: search.get("frame") });
  }, []);

  useEffect(() => {
    let mounted = true;
    const stop = onAuthStateChanged(auth, async (nextUser) => {
      if (!mounted) return;
      if (!nextUser) {
        setAccess("signedOut");
        return;
      }
      setAccess("checking");
      try {
        if (!(await isCurrentUserAdmin(nextUser))) {
          if (mounted) setAccess("denied");
          return;
        }
        const snap = await getDoc(doc(db, BUILDER_CUTOVER_DOC.collection, BUILDER_CUTOVER_DOC.id));
        if (mounted) setAccess(builderCutoverAllows(snap.exists() ? snap.data() : null, nextUser.uid) ? "allowed" : "notMoved");
      } catch {
        if (mounted) setAccess("denied");
      }
    });
    return () => {
      mounted = false;
      stop();
    };
  }, []);

  function showToast(next: Toast) {
    setToast(next);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }

  if (!embedded) return null;
  if (access !== "allowed") return <AccessPrompt access={access} />;

  if (params.view === "create" || creating) {
    const done = (message: string | null) => {
      if (postToFlutter(params.frame, { type: "close", ...(message ? { toast: message } : {}) })) return;
      // Outside a Flutter route (no frame to close): back to the list here.
      setCreating(false);
      if (message) showToast({ text: message, tone: "ok" });
    };
    return <FormBuilderEditor onLeave={() => done(null)} onSaved={(message) => done(message)} />;
  }

  return (
    <>
      <FormsList
        onCreate={() => {
          if (!postToFlutter(params.frame, { type: "openCreateForm" })) setCreating(true);
        }}
        onToast={showToast}
      />
      <ToastView toast={toast} />
    </>
  );
}

function FormsList({ onCreate, onToast }: { onCreate: () => void; onToast: (toast: Toast) => void }) {
  const [rows, setRows] = useState<TemplateRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sortBy, setSortBy] = useState<SortBy>("newest");
  const [open, setOpen] = useState<Open>(null);

  useEffect(
    () =>
      watchTemplates(
        (next) => {
          setRows(next);
          setLoadError(false);
        },
        () => setLoadError(true),
      ),
    [],
  );

  const visible = useMemo(() => (rows ? visibleTemplates(rows, { search, status, sortBy }) : []), [rows, search, status, sortBy]);

  async function run(action: () => Promise<void>, ok: string, failed: string) {
    try {
      await action();
      onToast({ text: ok, tone: "info" });
    } catch {
      onToast({ text: failed, tone: "error" });
    }
  }

  function act(action: string, row: TemplateRow) {
    switch (action) {
      case "edit":
      case "audience":
      case "share":
      case "delete":
        setOpen({ kind: action, row });
        return;
      case "duplicate":
        void run(() => duplicateTemplate(row), tr("Template duplicated"), tr("Could not duplicate the template. Check your connection and try again."));
        return;
      case "activate":
      case "deactivate":
        void run(
          () => setTemplateActive(row.id, action === "activate"),
          action === "activate" ? tr("Template activated") : tr("Template deactivated"),
          tr("Could not save the change. Check your connection and try again."),
        );
        return;
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-[#F0EBF8] text-[#1F2937]">
      <header className="bg-white p-6 shadow-[0_2px_4px_rgba(0,0,0,0.05)]">
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-xl bg-[#673AB7]/10 text-[#673AB7]">
            <FileText size={28} />
          </div>
          <div className="min-w-[200px] flex-1">
            <h1 className="text-2xl font-semibold text-[#1F2937]">{tr("Form Templates")}</h1>
            <p className="text-sm text-[#4B5563]">{tr("Create and manage your form templates")}</p>
          </div>
          <button type="button" onClick={onCreate} className="inline-flex items-center gap-2 rounded-lg bg-[#673AB7] px-5 py-3.5 text-sm font-medium text-white hover:opacity-95">
            <Plus size={20} />
            {tr("Create Form")}
          </button>
        </div>
        <div className="mt-5 flex items-center justify-center gap-2 rounded-lg border border-[#673AB7] bg-[#673AB7] px-4 py-2.5 text-[13px] font-semibold text-white">
          <Layers size={16} />
          {tr("Form Templates")}
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          <label className="relative min-w-[200px] flex-[2]">
            <Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Search forms")}
              aria-label={tr("Search forms")}
              className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] py-3.5 pl-11 pr-4 text-sm outline-none focus:border-[#673AB7]"
            />
          </label>
          <select aria-label={tr("Status")} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className="rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] px-3 text-sm">
            <option value="all">{tr("All Forms")}</option>
            <option value="active">{tr("Active")}</option>
            <option value="inactive">{tr("Inactive")}</option>
          </select>
          <select aria-label={tr("Sort")} value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)} className="rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] px-3 text-sm">
            <option value="newest">{tr("Newest first")}</option>
            <option value="oldest">{tr("Oldest first")}</option>
            <option value="name">{tr("Name A-Z")}</option>
          </select>
        </div>
      </header>

      <section className="flex-1 p-6">
        {rows === null && !loadError ? (
          <div className="grid h-64 place-items-center">
            <Spinner size={32} />
          </div>
        ) : loadError && rows === null ? (
          <Empty icon={<SearchX size={64} />} title={tr("Could not load the forms")} body={tr("Check your connection and try again.")} />
        ) : rows && rows.length === 0 ? (
          <div className="grid place-items-center py-24 text-center">
            <FileText size={80} className="text-[#D1D5DB]" />
            <h2 className="mt-4 text-xl font-semibold text-[#4B5563]">{tr("No forms yet")}</h2>
            <p className="mt-2 text-sm text-[#6B7280]">{tr("Create your first form to get started.")}</p>
            <button type="button" onClick={onCreate} className="mt-6 inline-flex items-center gap-2 rounded-md bg-[#673AB7] px-6 py-3.5 text-sm font-medium text-white">
              <Plus size={20} />
              {tr("Create Form")}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <Empty icon={<SearchX size={64} />} title={tr("No forms found")} body={tr("Try adjusting your search or filters")} />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
            {visible.map((row) => (
              <TemplateCard key={row.id} row={row} onAction={(action) => act(action, row)} />
            ))}
          </div>
        )}
      </section>

      {open?.kind === "edit" ? <TemplateEditorDialog row={open.row} onClose={() => setOpen(null)} onToast={onToast} /> : null}
      {open?.kind === "audience" ? (
        <AudienceDialog
          row={open.row}
          onClose={() => setOpen(null)}
          onSaved={(text) => {
            setOpen(null);
            onToast({ text, tone: "ok" });
          }}
        />
      ) : null}
      {open?.kind === "share" ? <ShareLinkDialog row={open.row} onClose={() => setOpen(null)} onCopied={() => onToast({ text: tr("Link copied"), tone: "ok" })} /> : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog
          title={tr("Delete Template")}
          body={tr("Are you sure you want to delete this template?")}
          confirmLabel={tr("Delete")}
          danger
          onCancel={() => setOpen(null)}
          onConfirm={() => {
            const id = open.row.id;
            setOpen(null);
            void run(() => deleteTemplate(id), tr("Template deleted"), tr("Could not delete the template. Check your connection and try again."));
          }}
        />
      ) : null}
    </main>
  );
}

/** describeAudience, with each group name in the interface language. */
function audienceText(roles: string[] | null): string {
  return describeAudience(roles)
    .split(", ")
    .map((part) => tr(part))
    .join(", ");
}

function Empty({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <div className="grid place-items-center py-24 text-center">
      <span className="text-[#D1D5DB]">{icon}</span>
      <h2 className="mt-4 text-lg font-semibold text-[#4B5563]">{title}</h2>
      <p className="mt-2 text-sm text-[#6B7280]">{body}</p>
    </div>
  );
}

function TemplateCard({ row, onAction }: { row: TemplateRow; onAction: (action: string) => void }) {
  const [menu, setMenu] = useState(false);
  const created = row.createdAtMs === null ? null : new Date(row.createdAtMs).toLocaleDateString(dateLocale(), { month: "short", day: "numeric" });
  const items: Array<{ action: string; label: string; icon: ReactNode; danger?: boolean }> = [
    { action: "edit", label: tr("Edit"), icon: <Pencil size={18} /> },
    { action: "audience", label: tr("Who can see this"), icon: <Users size={18} /> },
    { action: "share", label: tr("Share link"), icon: <Link2 size={18} /> },
    { action: "duplicate", label: tr("Duplicate"), icon: <Copy size={18} /> },
    row.isActive ? { action: "deactivate", label: tr("Deactivate"), icon: <Pause size={18} /> } : { action: "activate", label: tr("Activate"), icon: <Play size={18} /> },
  ];

  return (
    <div className="relative flex h-[300px] flex-col rounded-lg border border-[#E5E7EB] bg-white shadow-[0_2px_8px_rgba(0,0,0,0.05)]">
      <button type="button" onClick={() => onAction("edit")} className="flex h-full flex-col overflow-hidden rounded-lg text-left" aria-label={tr("Edit {name}", { name: row.name })}>
        <div className="relative grid h-20 w-full shrink-0 place-items-center bg-[#10B981]/15">
          <Layers size={40} className="text-[#10B981]" />
          <span className={`absolute left-2 top-2 rounded-xl px-2 py-1 text-[10px] font-medium text-white ${row.isActive ? "bg-[#4CAF50]" : "bg-[#9E9E9E]"}`}>{row.isActive ? tr("Active") : tr("Inactive")}</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <p className="line-clamp-2 text-base font-semibold text-[#1F2937]">{row.name}</p>
          {row.description ? <p className="mt-1 line-clamp-2 text-xs text-[#4B5563]">{row.description}</p> : null}
          <div className="mt-auto">
            <p className="flex items-center gap-1 truncate text-[11px] text-[#4B5563]">
              <Users size={14} className="shrink-0 text-[#9CA3AF]" />
              <span className="truncate">{audienceText(row.allowedRoles)}</span>
            </p>
            <p className="mt-1 flex items-center gap-1 text-xs text-[#6B7280]">
              <HelpCircle size={14} className="text-[#9CA3AF]" />
              {tr(row.fields.length === 1 ? "{count} field" : "{count} fields", { count: row.fields.length })}
              <span className="ml-auto text-[11px] text-[#9CA3AF]">{created}</span>
            </p>
          </div>
        </div>
      </button>
      <div className="absolute right-1 top-1">
        <button
          type="button"
          aria-label={tr("More options")}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
          className="grid h-10 w-10 place-items-center rounded-full text-[#4B5563] hover:bg-black/5"
        >
          <MoreVertical size={20} />
        </button>
        {menu ? (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} aria-hidden />
            <div role="menu" className="absolute right-0 top-10 z-20 w-52 rounded-md border border-[#E5E7EB] bg-white py-1 shadow-lg">
              {items.map((item) => (
                <MenuItem
                  key={item.action}
                  {...item}
                  onClick={() => {
                    setMenu(false);
                    onAction(item.action);
                  }}
                />
              ))}
              <hr className="my-1 border-[#E5E7EB]" />
              <MenuItem
                action="delete"
                label={tr("Delete")}
                icon={<Trash2 size={18} />}
                danger
                onClick={() => {
                  setMenu(false);
                  onAction("delete");
                }}
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function MenuItem({ label, icon, danger = false, onClick }: { action: string; label: string; icon: ReactNode; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm hover:bg-[#F9FAFB] ${danger ? "text-[#DC2626]" : "text-[#1F2937]"}`}>
      {icon}
      {label}
    </button>
  );
}

function AccessPrompt({ access }: { access: Access }) {
  const checking = access === "checking";
  const title = checking
    ? tr("Checking admin access")
    : access === "signedOut"
      ? tr("Admin sign-in required")
      : access === "notMoved"
        ? tr("Form Templates")
        : tr("Access Restricted");
  const body = checking
    ? tr("Please wait while we verify your dashboard permissions.")
    : access === "signedOut"
      ? tr("Sign in with an administrator account before managing forms.")
      : access === "notMoved"
        ? tr("Open Form Builder from the dashboard menu.")
        : tr("Your signed-in account does not have administrator permissions for this module.");
  return (
    <main className="grid min-h-screen place-items-center bg-[#F8FAFC] px-5 text-[#0F172A]">
      <section className="w-full max-w-md rounded-2xl border border-black/10 bg-white px-6 py-10 text-center shadow-sm">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#EFF6FF] text-[#0386FF]">
          {checking ? <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#BFDBFE] border-t-[#0386FF]" /> : <Lock size={24} />}
        </div>
        <h1 className="mt-4 text-xl font-bold">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-[#64748B]">{body}</p>
      </section>
    </main>
  );
}
