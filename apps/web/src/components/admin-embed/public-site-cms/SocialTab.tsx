"use client";

import { useEffect, useState } from "react";
import { tr } from "@/lib/i18n";
import { CMS, SOCIAL_LABELS, SOCIAL_NETWORKS, socialDraftFromData, socialSavePayload, type SocialDraft, type SocialNetwork } from "@/lib/adminPublicSiteCms";
import { errorText, readCmsDoc, saveCmsDoc } from "./cmsIo";
import { CARD, INPUT, SaveBar, Spin, type Say } from "./cmsUi";

const ICONS: Record<SocialNetwork, string> = {
  instagram: "M12 2.2c3.2 0 3.6 0 4.8.1 1.2.1 1.8.2 2.2.4.6.2 1 .5 1.4.9.4.4.7.8.9 1.4.2.4.4 1.1.4 2.2.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 1.2-.2 1.8-.4 2.2-.2.6-.5 1-.9 1.4-.4.4-.8.7-1.4.9-.4.2-1.1.4-2.2.4-1.3.1-1.6.1-4.8.1s-3.6 0-4.8-.1c-1.2-.1-1.8-.2-2.2-.4-.6-.2-1-.5-1.4-.9-.4-.4-.7-.8-.9-1.4-.2-.4-.4-1.1-.4-2.2C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8c.1-1.2.2-1.8.4-2.2.2-.6.5-1 .9-1.4.4-.4.8-.7 1.4-.9.4-.2 1.1-.4 2.2-.4C8.4 2.2 8.8 2.2 12 2.2zm0 4.7a5.1 5.1 0 1 0 0 10.2 5.1 5.1 0 0 0 0-10.2zm0 8.4a3.3 3.3 0 1 1 0-6.6 3.3 3.3 0 0 1 0 6.6zm5.3-9.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z",
  facebook: "M14 8V6.1c0-.9.2-1.4 1.6-1.4H17V1.4C16.7 1.3 15.6 1.2 14.4 1.2 11.8 1.2 10 2.8 10 5.7V8H7.2v3.6H10V22h4V11.6h2.8l.4-3.6H14z",
  tiktok: "M16.6 2h-3.3v13.2a2.9 2.9 0 1 1-2-2.8V9a6.3 6.3 0 1 0 5.3 6.2V8.6a8 8 0 0 0 4.6 1.5V6.8a4.7 4.7 0 0 1-4.6-4.8z",
};

/** Social tab: one switch + URL per network; reloads whenever the tab is opened, as in Flutter. */
export function SocialTab({ say }: { say: Say }) {
  const [draft, setDraft] = useState<SocialDraft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    readCmsDoc(CMS.socialCollection, CMS.socialDocId).then((data) => alive && setDraft(socialDraftFromData(data)));
    return () => {
      alive = false;
    };
  }, []);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await saveCmsDoc(CMS.socialCollection, CMS.socialDocId, socialSavePayload(draft));
      say(tr("Social links saved. The public header updates for all visitors."));
    } catch (e) {
      say(`${tr("Error")}: ${errorText(e)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  if (!draft) {
    return (
      <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
        <Spin size={32} />
      </div>
    );
  }

  const set = (n: SocialNetwork, patch: Partial<SocialDraft[SocialNetwork]>) => setDraft((d) => (d ? { ...d, [n]: { ...d[n], ...patch } } : d));

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <p className="mb-4 text-sm leading-relaxed text-[#64748B]">
          {tr("Choose which icons appear in the blue header bar. Each network stays hidden until you turn it on and add a valid https link.")}
        </p>
        {SOCIAL_NETWORKS.map((n) => (
          <section key={n} className={`${CARD} mb-3 px-4 pb-4 pt-2`}>
            <label className="flex cursor-pointer items-center gap-3 py-2">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden className="shrink-0 fill-[#001E4E]">
                <path d={ICONS[n]} />
              </svg>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-[#0F172A]">{SOCIAL_LABELS[n]}</span>
                <span className="block text-[13px] text-[#64748B]">{tr("Show on website")}</span>
              </span>
              <input type="checkbox" role="switch" className="h-5 w-9 accent-[#001E4E]" checked={draft[n].enabled} onChange={(e) => set(n, { enabled: e.target.checked })} />
            </label>
            <label className="mt-1 block">
              <span className="mb-1 block text-[13px] font-medium text-[#64748B]">{tr("Link URL")}</span>
              <input className={INPUT} type="url" autoCorrect="off" placeholder="https://…" value={draft[n].url} onChange={(e) => set(n, { url: e.target.value })} />
            </label>
          </section>
        ))}
      </div>
      <SaveBar label={tr("Save social links")} saving={saving} onSave={() => void save()} />
    </div>
  );
}
