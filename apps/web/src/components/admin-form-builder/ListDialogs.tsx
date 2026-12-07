"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { tr } from "@/lib/i18n";
import { FORM_AUDIENCES, PUBLIC_LINK_FIELD, describeAudience, formHasFileQuestions, formShareLink, type TemplateRow } from "@/lib/adminFormBuilder";
import { saveAudience, setPublicLink, watchTemplate } from "@/lib/adminFormBuilderData";
import { Dialog, PrimaryButton, Spinner, TextButton } from "./ui";

type Data = Record<string, unknown>;

/** "Who can see this form" (F-114): changes only `allowedRoles`. */
export function AudienceDialog({ row, onClose, onSaved }: { row: TemplateRow; onClose: () => void; onSaved: (text: string) => void }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set((row.allowedRoles ?? []).map((r) => r.trim().toLowerCase())));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    // An empty audience hides the form from everyone, so it is refused.
    if (selected.size === 0) {
      setError(tr("Pick at least one group, or deactivate the form instead."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const roles = await saveAudience(row.id, selected);
      onSaved(tr('"{name}" is now for {audience}.', { name: row.name, audience: describeAudience(roles).split(", ").map((part) => tr(part)).join(", ") }));
    } catch {
      setSaving(false);
      setError(tr("Could not save the change. Check your connection and try again."));
    }
  }

  return (
    <Dialog
      title={tr("Who can see this form")}
      onClose={() => !saving && onClose()}
      width="max-w-[468px]"
      footer={
        <>
          <TextButton onClick={onClose} disabled={saving}>
            {tr("Cancel")}
          </TextButton>
          <PrimaryButton onClick={save} busy={saving}>
            {tr("Save")}
          </PrimaryButton>
        </>
      }
    >
      <div className="px-5 py-4">
        <p className="text-sm font-semibold text-[#1F2937]">{row.name}</p>
        <p className="mt-1 text-xs text-[#4B5563]">{tr("Everyone you pick finds this form under Submit Form. Answers already collected are kept.")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {FORM_AUDIENCES.map((a) => {
            const on = selected.has(a.key);
            return (
              <button
                key={a.key}
                type="button"
                disabled={saving}
                aria-pressed={on}
                onClick={() => {
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (next.has(a.key)) next.delete(a.key);
                    else next.add(a.key);
                    return next;
                  });
                  setError(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${
                  on ? "border-[#673AB7] bg-[#EDE7F6] text-[#4527A0]" : "border-[#D1D5DB] bg-white text-[#374151] hover:bg-[#F9FAFB]"
                }`}
              >
                {on ? <Check size={14} /> : null}
                {tr(a.label)}
              </button>
            );
          })}
        </div>
        {error ? <p className="mt-3 text-xs text-[#B91C1C]">{error}</p> : null}
      </div>
    </Dialog>
  );
}

/** "Share this form" (F-115): the link, Copy, and the live public-link switch. */
export function ShareLinkDialog({ row, onClose, onCopied }: { row: TemplateRow; onClose: () => void; onCopied: () => void }) {
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = formShareLink(row.id);

  useEffect(() => watchTemplate(row.id, setData), [row.id]);

  const loaded = data !== undefined;
  const d = data ?? {};
  const isPublic = d[PUBLIC_LINK_FIELD] === true;
  const isActive = d.isActive !== false;
  const hasFiles = formHasFileQuestions(d.fields);

  async function toggle() {
    setSaving(true);
    setError(null);
    try {
      await setPublicLink(row.id, !isPublic);
    } catch {
      setError(tr("Could not save the change. Check your connection and try again."));
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const area = document.createElement("textarea");
      area.value = link;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    onCopied();
  }

  return (
    <Dialog title={tr("Share this form")} onClose={onClose} width="max-w-[508px]" footer={<TextButton onClick={onClose}>{tr("Close")}</TextButton>}>
      <div className="px-5 py-4">
        <p className="text-sm font-semibold text-[#1F2937]">{row.name}</p>
        <p className="mt-1 text-xs text-[#4B5563]">{tr("Copy the link and share it with parents, students, teachers or anyone else, for example on WhatsApp.")}</p>
        <div className="mt-4 select-all break-all rounded-lg border border-[#D1D5DB] bg-[#F3F4F6] px-3 py-2.5 font-mono text-[13px] text-[#111827]">{link}</div>
        <button type="button" onClick={copy} className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#EDE7F6] px-4 py-2 text-sm font-semibold text-[#4527A0] hover:bg-[#E1D7F3]">
          <Copy size={16} />
          {tr("Copy link")}
        </button>
        <hr className="my-5 border-[#E5E7EB]" />
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[#111827]">{tr("Anyone with the link can fill it in (no account needed)")}</p>
            <p className="mt-1 text-xs text-[#4B5563]">
              {isPublic
                ? tr("People without an account give their name and phone number, then fill in the form. Their answers appear in All Submissions.")
                : tr("Only signed-in members this form is shared with can fill it in. Anyone else is asked to sign in.")}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isPublic}
            aria-label={tr("Anyone with the link can fill it in (no account needed)")}
            disabled={saving || !loaded || data === null}
            onClick={toggle}
            className={`relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${isPublic ? "bg-[#673AB7]" : "bg-[#D1D5DB]"}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${isPublic ? "left-[22px]" : "left-0.5"}`} />
          </button>
        </div>
        {saving ? (
          <div className="mt-2">
            <Spinner size={14} />
          </div>
        ) : null}
        {isPublic && hasFiles ? <p className="mt-2 text-xs text-[#9A3412]">{tr("Questions that take a file are shown but can't be answered without an account.")}</p> : null}
        {loaded && !isActive ? <p className="mt-2 text-xs text-[#9A3412]">{tr("This form is inactive, so its link shows that the form is no longer available.")}</p> : null}
        {error ? <p className="mt-2 text-xs text-[#B91C1C]">{error}</p> : null}
      </div>
    </Dialog>
  );
}
