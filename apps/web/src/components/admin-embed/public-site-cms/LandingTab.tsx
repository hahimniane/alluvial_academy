"use client";

import { Palette } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import {
  CMS,
  LANDING_WIDE_MIN_WIDTH,
  colorToHex6,
  heroBackgroundCss,
  heroBackgroundInputValue,
  landingDraftFromData,
  landingSavePayload,
  type LandingDraft,
  type LandingSlot,
} from "@/lib/adminPublicSiteCms";
import { errorText, readCmsDoc, saveCmsDoc, syncAdminClaim, uploadCmsImage } from "./cmsIo";
import { BTN_NAVY, BTN_TEXT, ImageUploadZone, INPUT, SaveBar, Spin, useElementWidth, type Say } from "./cmsUi";

const SLOT_TITLES: Record<LandingSlot, string> = {
  main: "Center hero image",
  left: "Left circle image",
  right: "Right panel image",
};

/** Landing ("Home hero") tab: background colour, three hero images, "Save landing hero". */
export function LandingTab({ say }: { say: Say }) {
  const [draft, setDraft] = useState<LandingDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<LandingSlot | null>(null);
  const [picking, setPicking] = useState(false);
  const [listRef, width] = useElementWidth<HTMLDivElement>();

  useEffect(() => {
    void syncAdminClaim();
    let alive = true;
    readCmsDoc(CMS.landingCollection, CMS.landingDocId).then((data) => alive && setDraft(landingDraftFromData(data)));
    return () => {
      alive = false;
    };
  }, []);

  const set = (patch: Partial<LandingDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await saveCmsDoc(CMS.landingCollection, CMS.landingDocId, landingSavePayload(draft));
      say(tr("Landing hero saved. Refresh the public site to see changes."));
    } catch (e) {
      say(`${tr("Error")}: ${errorText(e)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const upload = async (slot: LandingSlot, file: File) => {
    setUploadingSlot(slot);
    try {
      const url = await uploadCmsImage("landing", slot, file);
      set({ [slot]: url } as Partial<LandingDraft>);
      say(tr("Upload complete — URL filled in."));
    } catch (e) {
      say(errorText(e), "error");
    } finally {
      setUploadingSlot(null);
    }
  };

  if (!draft) {
    return (
      <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
        <Spin size={32} />
      </div>
    );
  }

  const wide = width > LANDING_WIDE_MIN_WIDTH;
  const zones = (["main", "left", "right"] as const).map((slot) => (
    <div key={slot} className={wide ? "min-w-0 flex-1" : "mb-3"}>
      <ImageUploadZone
        title={tr(SLOT_TITLES[slot])}
        url={draft[slot]}
        onUrl={(url) => set({ [slot]: url } as Partial<LandingDraft>)}
        busy={uploadingSlot === slot}
        disabled={uploadingSlot !== null}
        onFile={(file) => void upload(slot, file)}
      />
    </div>
  ));

  return (
    <div className="flex h-full flex-col">
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-2">
        <p className="mb-4 text-sm leading-relaxed text-[#64748B]">
          {tr(
            "Customize the landing page hero strip: background color (hex) and optional image URLs (https). Leave URLs empty to use the built-in photos. Prefer dark hero colors so headline text stays readable. On the web, some stock sites block hotlinking or CORS—use Upload to host images reliably on Firebase Storage.",
          )}
        </p>
        <section className="mb-4 rounded-[20px] border border-black/[0.08] bg-white p-4">
          <p className="text-[15px] font-semibold text-[#0F172A]">{tr("Hero background color")}</p>
          <div className="mt-2.5 flex items-center gap-3">
            <button
              type="button"
              title={tr("Hero background color|picker")}
              aria-label={tr("Hero background color|picker")}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border border-black/[0.133] text-white"
              style={{ backgroundColor: heroBackgroundCss(draft.heroBackgroundColorHex) }}
              onClick={() => setPicking(true)}
            >
              <Palette size={22} aria-hidden />
            </button>
            <input
              className={INPUT}
              autoCorrect="off"
              value={draft.heroBackgroundColorHex}
              placeholder={tr("#RRGGBB (example: #00484E)")}
              aria-label={tr("Hero background color")}
              onChange={(e) => set({ heroBackgroundColorHex: e.target.value })}
            />
          </div>
        </section>
        {wide ? <div className="flex items-start gap-3">{zones}</div> : zones}
      </div>
      <SaveBar label={tr("Save landing hero")} saving={saving} onSave={() => void save()} />
      {picking ? (
        <ColorDialog
          initial={heroBackgroundInputValue(draft.heroBackgroundColorHex)}
          onCancel={() => setPicking(false)}
          onSave={(value) => {
            set({ heroBackgroundColorHex: colorToHex6(value) });
            setPicking(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** The colour picker dialog: Save writes "#RRGGBB" into the field. */
function ColorDialog({ initial, onCancel, onSave }: { initial: string; onCancel: () => void; onSave: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <Dialog
      title={tr("Hero background color|picker")}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className={BTN_TEXT} onClick={onCancel}>
            {tr("Cancel")}
          </button>
          <button type="button" className={BTN_NAVY} onClick={() => onSave(value)}>
            {tr("Save")}
          </button>
        </>
      }
    >
      <div className="flex items-center gap-4 px-5 py-5">
        <input type="color" className="h-24 w-24 cursor-pointer rounded-lg border border-black/10 bg-transparent" value={value} aria-label={tr("Hero background color|picker")} onChange={(e) => setValue(e.target.value)} />
        <span className="font-mono text-sm text-[#334155]">{colorToHex6(value)}</span>
      </div>
    </Dialog>
  );
}
