"use client";

import { ArrowLeft, ChevronDown, Download } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getLocale, tr } from "@/lib/i18n";
import { type Submission, type TeacherInfo } from "@/lib/adminSubmissions";
import { buildExportPdf, buildExportSheets, exportFileBase, groupSelectedByForm, NO_FORM_ID_BUCKET, sortedFormIds, type ShiftSummary } from "@/lib/adminSubmissionsExport";
import { loadExportLayout, loadShifts } from "@/lib/adminSubmissionsData";
import { downloadWorkbook } from "@/lib/xlsx";
import { SubmissionDetails, SubmissionDetailsDialog } from "./SubmissionDetails";
import { Sheet, Spinner, shortDateTime, type Toast } from "./ui";

type Data = Record<string, unknown>;

type Props = {
  submissions: Submission[];
  teachers: Record<string, TeacherInfo>;
  titles: Record<string, string>;
  onClose: () => void;
  onToast: (toast: NonNullable<Toast>) => void;
  onLiveData: (id: string, data: Data) => void;
};

type Progress = { phase: string; detail?: string; index?: number; total?: number } | null;

function downloadBytes(bytes: Uint8Array, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Review mode (F-034 – F-038): pick submissions, read them, export PDF / Excel. */
export function ReviewMode({ submissions, teachers, titles, onClose, onToast, onLiveData }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focused, setFocused] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [progress, setProgress] = useState<Progress>(null);
  const [wide, setWide] = useState(true);
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  const exporting = useRef(false);

  useEffect(() => {
    const update = () => setWide(window.innerWidth >= 900);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const teacherName = (uid: string) => teachers[uid]?.name ?? uid;

  const byTeacher = useMemo(() => {
    const map = new Map<string, Submission[]>();
    for (const sub of submissions) {
      if (!sub.userId) continue;
      const list = map.get(sub.userId) ?? [];
      list.push(sub);
      map.set(sub.userId, list);
    }
    for (const list of map.values()) list.sort((a, b) => (b.submittedAtMs ?? 0) - (a.submittedAtMs ?? 0));
    return map;
  }, [submissions]);

  const teacherIds = useMemo(
    () =>
      [...byTeacher.keys()].sort((a, b) => {
        const na = (teachers[a]?.name ?? a).toLowerCase();
        const nb = (teachers[b]?.name ?? b).toLowerCase();
        return na < nb ? -1 : na > nb ? 1 : 0;
      }),
    [byTeacher, teachers],
  );

  const all = useMemo(() => [...byTeacher.values()].flat(), [byTeacher]);
  const byId = useMemo(() => new Map(submissions.map((sub) => [sub.id, sub])), [submissions]);
  const allSelected = all.length > 0 && all.every((sub) => selected.has(sub.id));

  function submissionTitle(sub: Submission) {
    const raw = sub.data.formTitle ?? sub.data.form_title ?? sub.data.formName ?? (sub.formId ? titles[sub.formId] : undefined) ?? "";
    const title = String(raw);
    const when = sub.submittedAtMs !== null ? shortDateTime(sub.submittedAtMs) : "";
    if (title && when) return `${title} · ${when}`;
    return title || sub.id;
  }

  function toggleTeacher(uid: string) {
    const docs = byTeacher.get(uid) ?? [];
    const fully = docs.length > 0 && docs.every((sub) => selected.has(sub.id));
    const partial = !fully && docs.some((sub) => selected.has(sub.id));
    setSelected((current) => {
      const next = new Set(current);
      for (const sub of docs) {
        if (fully || partial) next.delete(sub.id);
        else next.add(sub.id);
      }
      return next;
    });
  }

  function toggleItem(sub: Submission, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(sub.id);
      else next.delete(sub.id);
      return next;
    });
    if (checked) setFocused(sub.id);
    else if (focused === sub.id) setFocused(null);
  }

  async function runExport(format: "pdf" | "excel") {
    setMenuOpen(false);
    const chosen = all.filter((sub) => selected.has(sub.id));
    if (chosen.length === 0) {
      onToast({ text: tr("No submissions found"), tone: "error" });
      return;
    }
    if (exporting.current) return;
    exporting.current = true;
    try {
      setProgress({ phase: tr("Loading linked shifts…") });
      const shiftInfo = await loadShifts(chosen.map((sub) => sub.shiftId));
      const shifts: Record<string, ShiftSummary> = {};
      for (const [id, info] of Object.entries(shiftInfo)) shifts[id] = { startMs: info.startMs, endMs: info.endMs };
      const byForm = groupSelectedByForm(chosen);
      const teacherNames: Record<string, string> = {};
      for (const sub of chosen) if (sub.userId) teacherNames[sub.userId] = teacherName(sub.userId);

      setProgress({ phase: tr("Loading form field labels…") });
      const labelsByForm: Record<string, Record<string, string>> = {};
      const orderByForm: Record<string, Record<string, number>> = {};
      await Promise.all(
        [...byForm.entries()]
          .filter(([formId]) => formId !== NO_FORM_ID_BUCKET)
          .map(async ([formId, subs]) => {
            const templateIds = [...new Set(subs.map((sub) => sub.templateId).filter((id): id is string => Boolean(id)))];
            const layout = await loadExportLayout(formId, templateIds);
            labelsByForm[formId] = layout.labels;
            orderByForm[formId] = layout.order;
          }),
      );

      const ctx = { byForm, teacherNames, formTitles: titles, shifts, labelsByForm, orderByForm };
      const formIds = sortedFormIds(byForm, titles);
      formIds.forEach((formId, index) =>
        setProgress({
          phase: tr("Writing sheets…"),
          detail: tr("{current} / {total} — {formName}", { current: index + 1, total: formIds.length, formName: titles[formId] ?? formId }),
          index,
          total: formIds.length,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      setProgress({ phase: tr("Building file…") });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const now = new Date();
      const base = exportFileBase(now);
      if (format === "excel") {
        const sheets = buildExportSheets(ctx);
        setProgress({ phase: tr("Starting download…") });
        downloadWorkbook(sheets, `${base}.xlsx`);
      } else {
        const pdf = buildExportPdf(ctx, getLocale(), now);
        setProgress({ phase: tr("Starting download…") });
        downloadBytes(pdf.bytes(), `${base}.pdf`, "application/pdf");
      }
    } catch {
      onToast({ text: tr("The export could not be created. Try again."), tone: "error" });
    } finally {
      exporting.current = false;
      setProgress(null);
    }
  }

  const focusedSub = focused ? byId.get(focused) ?? null : null;
  const sheetSub = sheetFor ? byId.get(sheetFor) ?? null : null;
  const detailsSub = detailsFor ? byId.get(detailsFor) ?? null : null;

  const list = (
    <div className="h-full overflow-y-auto">
      {teacherIds.length === 0 ? (
        <p className="p-6 text-center text-sm text-[#64748B]">{tr("No submissions found")}</p>
      ) : (
        teacherIds.map((uid) => {
          const docs = byTeacher.get(uid) ?? [];
          const count = docs.filter((sub) => selected.has(sub.id)).length;
          const fully = docs.length > 0 && count === docs.length;
          const open = expanded.has(uid);
          return (
            <div key={uid} className="border-b border-[#F1F5F9]">
              <div className="flex items-center gap-1 px-2 py-2">
                <input
                  type="checkbox"
                  aria-label={teacherName(uid)}
                  checked={fully}
                  ref={(el) => {
                    if (el) el.indeterminate = count > 0 && !fully;
                  }}
                  onChange={() => toggleTeacher(uid)}
                  className="mx-2 h-4 w-4 accent-[#0386FF]"
                />
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(uid)) next.delete(uid);
                      else next.add(uid);
                      return next;
                    })
                  }
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-[#1E293B]">{teacherName(uid)}</span>
                    <span className="block text-[11px] text-[#64748B]">{tr("{count} submission(s)", { count: docs.length })}</span>
                  </span>
                  <ChevronDown size={18} className={`shrink-0 text-[#64748B] transition-transform ${open ? "rotate-180" : ""}`} />
                </button>
              </div>
              {open
                ? docs.map((sub) => (
                    <div key={sub.id} className={`flex items-center gap-1 py-1 pl-6 pr-3 ${focused === sub.id ? "bg-[#EFF6FF]" : "hover:bg-[#F8FAFC]"}`}>
                      <input
                        type="checkbox"
                        aria-label={submissionTitle(sub)}
                        checked={selected.has(sub.id)}
                        onChange={(e) => toggleItem(sub, e.target.checked)}
                        className="mx-2 h-4 w-4 shrink-0 accent-[#0386FF]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setFocused(sub.id);
                          if (!wide) setSheetFor(sub.id);
                        }}
                        className="min-w-0 flex-1 truncate py-1 text-left text-xs text-[#334155]"
                      >
                        {submissionTitle(sub)}
                      </button>
                    </div>
                  ))
                : null}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-white">
      <header className="flex items-center gap-2 border-b border-[#E2E8F0] px-3 py-2">
        <button type="button" onClick={onClose} aria-label={tr("Back")} className="grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F5F9]">
          <ArrowLeft size={20} />
        </button>
        <h1 className="flex-1 text-base font-semibold text-[#1E293B]">{tr("Review mode")}</h1>
        <button
          type="button"
          onClick={() => setSelected(allSelected ? new Set() : new Set(all.map((sub) => sub.id)))}
          className="rounded-lg px-3 py-1.5 text-sm font-semibold text-[#0386FF] hover:bg-[#EFF6FF]"
        >
          {allSelected ? tr("Clear All") : tr("Select All")}
        </button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={tr("Download")}
            className="grid h-9 w-9 place-items-center rounded-full text-[#334155] hover:bg-[#F1F5F9]"
          >
            <Download size={20} />
          </button>
          {menuOpen ? (
            <div role="menu" className="absolute right-0 top-10 z-10 w-36 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white py-1 shadow-lg">
              <button type="button" role="menuitem" onClick={() => runExport("pdf")} className="block w-full px-4 py-2 text-left text-sm hover:bg-[#F8FAFC]">
                {tr("PDF")}
              </button>
              <button type="button" role="menuitem" onClick={() => runExport("excel")} className="block w-full px-4 py-2 text-left text-sm hover:bg-[#F8FAFC]">
                {tr("Excel")}
              </button>
            </div>
          ) : null}
        </div>
      </header>
      <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2 text-xs text-[#64748B]">
        {tr("{selectedCount} / {total} forms", { selectedCount: all.filter((sub) => selected.has(sub.id)).length, total: all.length })}
      </div>
      <div className="flex min-h-0 flex-1">
        {wide ? (
          <>
            <div className="w-[360px] shrink-0 border-r border-[#E2E8F0]">{list}</div>
            <div className="min-w-0 flex-1 overflow-y-auto">
              {focusedSub ? (
                <div>
                  <div className="flex items-center gap-3 border-b border-[#E2E8F0] px-4 py-3">
                    <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#1E293B]">{submissionTitle(focusedSub)}</h2>
                    <button type="button" onClick={() => setDetailsFor(focusedSub.id)} className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-semibold text-[#0386FF] hover:bg-[#EFF6FF]">
                      {tr("View Form Details")}
                    </button>
                  </div>
                  <SubmissionDetails key={focusedSub.id} id={focusedSub.id} data={focusedSub.data} showReview onToast={onToast} onLiveData={onLiveData} />
                </div>
              ) : (
                <div className="grid h-full place-items-center text-sm text-[#64748B]">{tr("Select a submission to view details")}</div>
              )}
            </div>
          </>
        ) : (
          <div className="min-w-0 flex-1">{list}</div>
        )}
      </div>

      {sheetSub ? (
        <Sheet onClose={() => setSheetFor(null)}>
          <div className="flex items-center gap-3 border-b border-[#E2E8F0] px-4 py-3">
            <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#1E293B]">{submissionTitle(sheetSub)}</h2>
            <button type="button" onClick={() => setDetailsFor(sheetSub.id)} className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-semibold text-[#0386FF]">
              {tr("View Form Details")}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SubmissionDetails key={sheetSub.id} id={sheetSub.id} data={sheetSub.data} showReview onToast={onToast} onLiveData={onLiveData} />
          </div>
        </Sheet>
      ) : null}

      {detailsSub ? (
        <SubmissionDetailsDialog id={detailsSub.id} data={detailsSub.data} showReview onClose={() => setDetailsFor(null)} onToast={onToast} onLiveData={onLiveData} />
      ) : null}

      {progress ? (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4">
          <section role="alertdialog" aria-live="polite" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-sm font-semibold text-[#1E293B]">{tr("Format")}</h2>
            <p className="mt-2 text-xs text-[#64748B]">{tr("Please keep this window open. Large exports may take a moment.")}</p>
            <div className="mt-4 flex items-center gap-3">
              <Spinner size={18} />
              <span className="text-sm text-[#1E293B]">{progress.phase}</span>
            </div>
            {progress.detail ? <p className="mt-2 text-xs text-[#64748B]">{progress.detail}</p> : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}
