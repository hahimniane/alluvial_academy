"use client";

import { CloudDownload, Pencil, Trash2, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { tr } from "@/lib/i18n";
import { LIST_POLL_MS, photoAssetUrl, teamInitial, teamSubtitle, type TeamMember } from "@/lib/adminPublicSiteCms";
import { deleteTeamMember, errorText, importBundledStaff, loadTeam } from "./cmsIo";
import { BTN_NAVY, BTN_OUTLINE, ConfirmDialog, SafeImage, Spin, type Say } from "./cmsUi";
import { TeamSheet } from "./TeamSheet";

/**
 * Team tab: every team document (drafts included), sorted by sortOrder,
 * re-read every 30 s like Flutter web — and straight after a save, delete or
 * import, where Flutter waited for the next poll.
 */
export function TeamTab({ say }: { say: Say }) {
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirm, setConfirm] = useState<TeamMember | null>(null);
  const [sheet, setSheet] = useState<{ existing: TeamMember | null; nonce: number } | null>(null);

  const reload = useCallback(async () => {
    const rows = await loadTeam();
    setMembers(rows);
  }, []);

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => void reload(), LIST_POLL_MS);
    return () => window.clearInterval(timer);
  }, [reload]);

  const importBundled = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const r = await importBundledStaff();
      say(tr("Imported {imported} profile(s). Skipped {skipped} that already existed.", { imported: r.imported, skipped: r.skipped }));
      void reload();
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setImporting(false);
    }
  };

  const remove = async (m: TeamMember) => {
    setConfirm(null);
    try {
      await deleteTeamMember(m.id);
      void reload();
    } catch (e) {
      say(errorText(e), "error");
    }
  };

  const openEditor = (existing: TeamMember | null) => setSheet((s) => ({ existing, nonce: (s?.nonce ?? 0) + 1 }));

  if (members === null) {
    return (
      <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
        <Spin size={32} />
      </div>
    );
  }

  const importButton = (
    <button type="button" className={BTN_OUTLINE} disabled={importing} onClick={() => void importBundled()}>
      {importing ? <Spin /> : <CloudDownload size={18} aria-hidden />}
      {tr("Import profiles from website defaults")}
    </button>
  );

  return (
    <div className="relative h-full">
      {members.length === 0 ? (
        <div className="grid h-full place-items-center px-6 pb-[100px] pt-6">
          <div className="max-w-xl text-center">
            <p className="text-sm text-[#64748B]">{tr("No profiles yet. Add people to show on the public Team page instead of the default list.")}</p>
            <p className="mt-5 text-[13px] leading-snug text-[#94A3B8]">
              {tr("Copies the default team list into Firestore with stable IDs. Imported rows start inactive until you link a real user and activate them for the public site.")}
            </p>
            <div className="mt-5">{importButton}</div>
          </div>
        </div>
      ) : (
        <ul className="h-full overflow-y-auto px-4 pb-[140px] pt-4">
          {members.map((m) => (
            <li key={m.id} className="mb-2.5 flex items-center gap-4 rounded-[14px] border border-black/[0.08] bg-white px-4 py-2 shadow-[0_1px_6px_rgba(0,0,0,0.05)] transition hover:border-[#001E4E]/25 hover:shadow-[0_3px_12px_rgba(0,0,0,0.1)]">
              <MemberAvatar member={m} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-[#0F172A]">{m.name}</p>
                <p className="truncate text-[13px] text-[#64748B]">{teamSubtitle(m, tr("inactive"))}</p>
              </div>
              <button type="button" className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]" aria-label={tr("Edit")} onClick={() => openEditor(m)}>
                <Pencil size={20} />
              </button>
              <button type="button" className="grid h-10 w-10 place-items-center rounded-full text-[#475569] hover:bg-[#F1F5F9]" aria-label={tr("Delete")} onClick={() => setConfirm(m)}>
                <Trash2 size={20} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="absolute inset-x-4 bottom-4 flex flex-col gap-2">
        {members.length > 0 ? importButton : null}
        <button type="button" className={`${BTN_NAVY} rounded-full`} onClick={() => openEditor(null)}>
          <UserPlus size={18} aria-hidden />
          {tr("Add profile")}
        </button>
      </div>
      {confirm ? (
        <ConfirmDialog title={tr("Delete this profile from the website?")} body={confirm.name} onCancel={() => setConfirm(null)} onConfirm={() => void remove(confirm)} />
      ) : null}
      {sheet ? (
        <TeamSheet
          key={`${sheet.existing?.id ?? "new"}-${sheet.nonce}`}
          existing={sheet.existing}
          say={say}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            say(tr("Profile saved"));
            void reload();
          }}
        />
      ) : null}
    </div>
  );
}

/** CmsTeamListLeading: photo URL, else bundled photo, else the initial; a broken image shows the initial with a tooltip. */
function MemberAvatar({ member }: { member: TeamMember }) {
  const initial = teamInitial(member.name);
  const failed = (
    <span title={tr("Could not load image (check URL or network).")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#E2E8F0] text-base font-bold text-[#0F172A]">
      {initial}
    </span>
  );
  const src = member.imageUrl?.trim() || photoAssetUrl(member.photoAsset);
  if (src) return <SafeImage key={src} src={src} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" fallback={failed} />;
  return <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#DCE3F0] text-base text-[#001E4E]">{initial}</span>;
}
