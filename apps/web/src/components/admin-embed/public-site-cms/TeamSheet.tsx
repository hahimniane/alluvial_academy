"use client";

import { UserSearch, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useEscape } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import { linkedUserSummary, teamFormFrom, teamFormProblem, teamSavePayload, type TeamForm, type TeamMember } from "@/lib/adminPublicSiteCms";
import { CmsValidationError, errorText, newTeamMemberId, readUserDoc, saveTeamMember, uploadCmsImage } from "./cmsIo";
import { BTN_NAVY, BTN_OUTLINE, BTN_TEXT, Field, ImageUploadZone, INPUT, Spin, useWindowWidth, type Say } from "./cmsUi";
import { DirectoryPicker } from "./DirectoryPicker";

const PROBLEM_TEXT = {
  linked_user_required: "Link this profile to a user before saving.",
  city_required: "City / location is required for the public team page.",
  name_required: "Name is required.",
  duplicate_linked_user: "Another team profile already uses this user. Unlink or delete the other profile first.",
} as const;

/** TeamMemberSideSheet: the end drawer to add or edit one team profile. */
export function TeamSheet({ existing, say, onClose, onSaved }: { existing: TeamMember | null; say: Say; onClose: () => void; onSaved: () => void }) {
  const docId = useMemo(() => existing?.id ?? newTeamMemberId(), [existing]);
  const [form, setForm] = useState<TeamForm>(() => teamFormFrom(existing));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [summary, setSummary] = useState("");
  const [resolving, setResolving] = useState(false);
  const [picking, setPicking] = useState(false);
  const windowWidth = useWindowWidth();
  const set = (patch: Partial<TeamForm>) => setForm((f) => ({ ...f, ...patch }));

  useEscape(() => {
    if (!picking) onClose();
  });

  useEffect(() => {
    const uid = existing?.linkedUserUid?.trim();
    if (!uid) return;
    let alive = true;
    setResolving(true);
    readUserDoc(uid)
      .then((data) => alive && setSummary(linkedUserSummary(uid, data)))
      .catch(() => alive && setSummary(uid))
      .finally(() => alive && setResolving(false));
    return () => {
      alive = false;
    };
  }, [existing]);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const url = await uploadCmsImage("team", docId, file);
      set({ imageUrl: url });
      say(tr("Upload complete — URL filled in."));
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const problem = teamFormProblem(form);
      if (problem) {
        say(tr(PROBLEM_TEXT[problem]));
        return;
      }
      const { data, clearImageUrl } = teamSavePayload(form, existing?.photoAsset ?? null);
      await saveTeamMember(docId, data, clearImageUrl && Boolean(existing?.imageUrl));
      onSaved();
    } catch (e) {
      if (e instanceof CmsValidationError) say(tr(PROBLEM_TEXT[e.code]), "error");
      else say(errorText(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const width = Math.min(520, windowWidth * 0.9);
  const linked = form.linkedUid?.trim() ?? "";

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-label={existing ? tr("Edit") : tr("Add profile")} className="flex h-full max-w-full flex-col bg-white shadow-xl" style={{ width }}>
        <header className="flex items-start gap-2 pb-2 pl-5 pr-1 pt-4">
          <h2 className="min-w-0 flex-1 text-xl font-bold leading-tight text-[#0F172A]">{existing ? tr("Edit") : tr("Add profile")}</h2>
          <button type="button" className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-40" aria-label={tr("Cancel")} title={tr("Cancel")} disabled={saving} onClick={onClose}>
            <X size={22} />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-2">
          <Field label={tr("Name")}>
            <input className={INPUT} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={tr("Title / role")}>
            <input className={INPUT} value={form.role} onChange={(e) => set({ role: e.target.value })} />
          </Field>
          <Field label={tr("Section")}>
            <select className={INPUT} value={form.category} onChange={(e) => set({ category: e.target.value || "teacher" })}>
              <option value="leadership">{tr("Leadership")}</option>
              <option value="teacher">{tr("Teachers")}</option>
            </select>
          </Field>
          <Field label={tr("City")}>
            <input className={INPUT} value={form.city} onChange={(e) => set({ city: e.target.value })} />
          </Field>
          <Field label={tr("Education")}>
            <input className={INPUT} value={form.education} onChange={(e) => set({ education: e.target.value })} />
          </Field>
          <Field label={tr("Bio")}>
            <textarea className={INPUT} rows={3} value={form.bio} onChange={(e) => set({ bio: e.target.value })} />
          </Field>
          <Field label={tr("Why Alluwal")}>
            <textarea className={INPUT} rows={2} value={form.whyAlluwal} onChange={(e) => set({ whyAlluwal: e.target.value })} />
          </Field>
          <Field label={tr("Languages (comma-separated)")}>
            <input className={INPUT} value={form.languages} onChange={(e) => set({ languages: e.target.value })} />
          </Field>
          <Field label={tr("Sort order (lower first)")}>
            <input className={INPUT} inputMode="numeric" value={form.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
          </Field>
          <ImageUploadZone
            title={tr("Photo URL (optional)")}
            url={form.imageUrl}
            onUrl={(imageUrl) => set({ imageUrl })}
            busy={uploading}
            disabled={uploading}
            onFile={(file) => void upload(file)}
            actionLabel={tr("Upload photo")}
          />
          <p className="pt-1 text-[13px] font-semibold text-[#0F172A]">{tr("Linked user (required)")}</p>
          {resolving ? (
            <div className="h-1 overflow-hidden rounded bg-[#DCE3F0]" role="progressbar" aria-label={tr("Loading")}>
              <div className="h-full w-1/3 animate-pulse bg-[#001E4E]" />
            </div>
          ) : linked ? (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-[#0F172A]">{summary || linked}</p>
                <p className="truncate font-mono text-[11px] text-[#64748B]">{linked}</p>
              </div>
              <button
                type="button"
                className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]"
                aria-label={tr("Remove link")}
                title={tr("Remove link")}
                onClick={() => {
                  set({ linkedUid: null });
                  setSummary("");
                }}
              >
                <X size={20} />
              </button>
            </div>
          ) : (
            <p className="text-xs text-[#64748B]">{tr("No user linked yet. Search and select a staff account.")}</p>
          )}
          <button type="button" className={`${BTN_OUTLINE} w-full`} onClick={() => setPicking(true)}>
            <UserSearch size={18} aria-hidden />
            {tr("Search users…")}
          </button>
        </div>
        <footer className="flex justify-end gap-2 border-t border-black/[0.08] px-4 pb-4 pt-2.5">
          <button type="button" className={BTN_TEXT} disabled={saving} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="button" className={BTN_NAVY} disabled={saving} onClick={() => void save()}>
            {saving ? <Spin size={20} light /> : tr("Save")}
          </button>
        </footer>
      </aside>
      {picking ? (
        <DirectoryPicker
          onCancel={() => setPicking(false)}
          onPick={(u) => {
            setPicking(false);
            set({ linkedUid: u.uid });
            setSummary(`${u.displayName} · ${u.email}`);
          }}
        />
      ) : null}
    </div>
  );
}
