"use client";

import { CloudDownload, Pencil, Quote, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import {
  LIST_POLL_MS,
  TESTIMONIAL_CATEGORY_LABELS,
  avatarInitials,
  nextTestimonialSort,
  testimonialFormFrom,
  testimonialFormReady,
  testimonialSavePayload,
  testimonialSubtitle,
  type CmsTestimonial,
  type TestimonialForm,
} from "@/lib/adminPublicSiteCms";
import type { TestimonialCategory } from "@/lib/testimonials";
import { deleteTestimonial, errorText, importDefaultTestimonials, loadTestimonials, newTestimonialId, saveTestimonial, uploadCmsImage } from "./cmsIo";
import { BTN_NAVY, BTN_OUTLINE, BTN_TEXT, ConfirmDialog, Field, INPUT, SafeImage, Spin, useImagePicker, type Say } from "./cmsUi";

const categoryText = (c: TestimonialCategory) => tr(TESTIMONIAL_CATEGORY_LABELS[c]);

/** Testimonials tab: every quote (drafts too), re-read every 30 s and straight after each change. */
export function TestimonialsTab({ say }: { say: Say }) {
  const [rows, setRows] = useState<CmsTestimonial[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirm, setConfirm] = useState<CmsTestimonial | null>(null);
  const [editor, setEditor] = useState<{ existing: CmsTestimonial | null } | null>(null);

  const reload = useCallback(async () => setRows(await loadTestimonials()), []);

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => void reload(), LIST_POLL_MS);
    return () => window.clearInterval(timer);
  }, [reload]);

  const nextSortOrder = useMemo(() => nextTestimonialSort(rows ?? []), [rows]);

  const importDefaults = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const r = await importDefaultTestimonials();
      void reload();
      say(tr("Imported {imported} quote(s). Skipped {skipped} already present.", { imported: r.imported, skipped: r.skipped }));
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setImporting(false);
    }
  };

  const remove = async (t: CmsTestimonial) => {
    setConfirm(null);
    try {
      await deleteTestimonial(t.id);
      void reload();
      say(tr("Testimonial deleted."));
    } catch (e) {
      say(errorText(e), "error");
    }
  };

  const save = async (id: string, form: TestimonialForm, sortFallback: number) => {
    setEditor(null);
    const data = testimonialSavePayload(form, sortFallback);
    try {
      await saveTestimonial(id, data);
      void reload();
      say(data.active ? tr("Testimonial published.") : tr("Testimonial saved as a draft."));
    } catch (e) {
      say(errorText(e), "error");
    }
  };

  if (rows === null) {
    return (
      <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
        <Spin size={32} />
      </div>
    );
  }

  return (
    <div className="relative h-full">
      {rows.length === 0 ? (
        <div className="grid h-full place-items-center px-6 pb-[100px] pt-6">
          <div className="max-w-xl text-center">
            <p className="text-sm text-[#64748B]">{tr("No testimonials yet. The home page is showing the three built-in quotes.")}</p>
            <p className="mt-3 text-[13px] leading-snug text-[#94A3B8]">
              {tr("Quotes from parents, students and teachers shown on the home page. Only published quotes with a name appear; until you publish any, the three built-in quotes show.")}
            </p>
          </div>
        </div>
      ) : (
        <ul className="h-full overflow-y-auto px-4 pb-[140px] pt-4">
          {rows.map((t) => (
            <li key={t.id} className="mb-2.5 flex items-start gap-4 rounded-[14px] border border-black/[0.08] bg-white px-4 py-3 shadow-[0_1px_6px_rgba(0,0,0,0.05)] transition hover:border-[#001E4E]/25 hover:shadow-[0_3px_12px_rgba(0,0,0,0.1)]">
              <Avatar name={t.name} imageUrl={t.imageUrl} size={40} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-[#0F172A]">{t.name}</p>
                <p className="text-[13px] text-[#64748B]">{testimonialSubtitle(categoryText(t.category), t, tr("Draft"))}</p>
                <p className="mt-0.5 line-clamp-2 text-[13px] italic text-[#334155]">{`“${t.quote}”`}</p>
              </div>
              <button type="button" className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]" aria-label={tr("Edit")} onClick={() => setEditor({ existing: t })}>
                <Pencil size={20} />
              </button>
              <button type="button" className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]" aria-label={tr("Delete")} onClick={() => setConfirm(t)}>
                <Trash2 size={20} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="absolute inset-x-4 bottom-4 flex flex-col gap-2">
        <button type="button" className={BTN_OUTLINE} disabled={importing} onClick={() => void importDefaults()}>
          {importing ? <Spin /> : <CloudDownload size={18} aria-hidden />}
          {tr("Import the built-in quotes")}
        </button>
        <button type="button" className={`${BTN_NAVY} rounded-full`} onClick={() => setEditor({ existing: null })}>
          <Quote size={18} aria-hidden />
          {tr("Add testimonial")}
        </button>
      </div>
      {confirm ? (
        <ConfirmDialog title={tr("Delete this testimonial?")} body={`${confirm.name}: “${confirm.quote}”`} onCancel={() => setConfirm(null)} onConfirm={() => void remove(confirm)} />
      ) : null}
      {editor ? <TestimonialEditor existing={editor.existing} nextSortOrder={nextSortOrder} say={say} onCancel={() => setEditor(null)} onSubmit={save} /> : null}
    </div>
  );
}

function Avatar({ name, imageUrl, size }: { name: string; imageUrl: string | null; size: number }) {
  const initials = avatarInitials(name);
  const box = { width: size, height: size };
  const letters = (
    <span style={box} className="grid shrink-0 place-items-center rounded-full bg-[#E6EEF8] text-sm font-bold text-[#001E4E]">
      {initials || "?"}
    </span>
  );
  const sizeClass = size >= 60 ? "h-[60px] w-[60px]" : "h-10 w-10";
  if (imageUrl) return <SafeImage key={imageUrl} src={imageUrl} alt="" className={`${sizeClass} shrink-0 rounded-full object-cover`} fallback={letters} />;
  return letters;
}

/** _TestimonialEditorDialog. */
function TestimonialEditor({
  existing,
  nextSortOrder,
  say,
  onCancel,
  onSubmit,
}: {
  existing: CmsTestimonial | null;
  nextSortOrder: number;
  say: Say;
  onCancel: () => void;
  onSubmit: (id: string, form: TestimonialForm, sortFallback: number) => void;
}) {
  const id = useMemo(() => existing?.id ?? newTestimonialId(), [existing]);
  const [form, setForm] = useState<TestimonialForm>(() => testimonialFormFrom(existing, nextSortOrder));
  const [uploading, setUploading] = useState(false);
  const set = (patch: Partial<TestimonialForm>) => setForm((f) => ({ ...f, ...patch }));
  const picker = useImagePicker((file) => void upload(file));
  const hasPhoto = Boolean(form.imageUrl);

  async function upload(file: File) {
    setUploading(true);
    try {
      const url = await uploadCmsImage("testimonials", id, file);
      set({ imageUrl: url });
      say(tr("Upload complete — URL filled in."));
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setUploading(false);
    }
  }

  const submit = () => {
    if (!testimonialFormReady(form)) {
      say(tr("Write the quote and the person's name before saving."), "error");
      return;
    }
    onSubmit(id, form, nextSortOrder);
  };

  return (
    <Dialog
      title={existing ? tr("Edit testimonial") : tr("Add testimonial")}
      onClose={onCancel}
      width="max-w-[528px]"
      footer={
        <>
          <button type="button" className={BTN_TEXT} onClick={onCancel}>
            {tr("Cancel")}
          </button>
          <button type="button" className={BTN_NAVY} disabled={uploading} onClick={submit}>
            {form.active ? tr("Publish") : tr("Save draft")}
          </button>
        </>
      }
    >
      <div className="space-y-3 px-5 py-4">
        <Field label={tr("Quote")}>
          <textarea className={INPUT} rows={4} value={form.quote} onChange={(e) => set({ quote: e.target.value })} />
        </Field>
        <Field label={tr("Name")}>
          <input className={INPUT} value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={tr("Who they are")}>
          <select className={INPUT} value={form.category} onChange={(e) => set({ category: (e.target.value || "parent") as TestimonialCategory })}>
            {(["parent", "student", "teacher", "other"] as const).map((c) => (
              <option key={c} value={c}>
                {categoryText(c)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr("Shown under the name, e.g. “Parent of two students · Bronx, NY”")}>
          <input className={INPUT} value={form.role} onChange={(e) => set({ role: e.target.value })} />
        </Field>
        <div className="flex items-center gap-3.5">
          <Avatar name={form.name} imageUrl={form.imageUrl} size={60} />
          <div className="min-w-0 flex-1">
            {picker.input}
            <button type="button" className={BTN_OUTLINE} disabled={uploading} onClick={picker.open}>
              {uploading ? <Spin /> : <Upload size={18} aria-hidden />}
              {hasPhoto ? tr("Replace photo") : tr("Upload photo")}
            </button>
            {hasPhoto ? (
              <button type="button" className={`${BTN_TEXT} mt-1 block`} disabled={uploading} onClick={() => set({ imageUrl: null })}>
                {tr("Remove photo")}
              </button>
            ) : (
              <p className="mt-1 text-xs text-[#64748B]">{tr("Shown as a round avatar next to the name. Initials show without one.")}</p>
            )}
          </div>
        </div>
        <Field label={tr("Sort order")}>
          <input className={INPUT} inputMode="numeric" value={form.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
        </Field>
        <label className="flex cursor-pointer items-center justify-between gap-3 py-1">
          <span className="text-sm text-[#0F172A]">{tr("Published on the home page")}</span>
          <input type="checkbox" role="switch" className="h-5 w-9 accent-[#001E4E]" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
        </label>
      </div>
    </Dialog>
  );
}
