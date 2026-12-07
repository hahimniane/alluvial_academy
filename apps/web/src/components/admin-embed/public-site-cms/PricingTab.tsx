"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { tr } from "@/lib/i18n";
import { PLAN_IDS, PLAN_TEXT, digitsOnly, type PlanDraft, type PlanId, type PricingDraft } from "@/lib/adminPublicSiteCms";
import { BTN_NAVY, BTN_TONAL, CARD, Field, INPUT, SaveBar, Spin } from "./cmsUi";

/** Pricing tab: three collapsible track cards and "Save pricing". State lives in the shell, as in Flutter. */
export function PricingTab({
  loading,
  error,
  saving,
  draft,
  onDraft,
  onRetry,
  onSaveAll,
  onSaveTrack,
}: {
  loading: boolean;
  error: string | null;
  saving: boolean;
  draft: PricingDraft | null;
  onDraft: (id: PlanId, next: PlanDraft) => void;
  onRetry: () => void;
  onSaveAll: () => void;
  onSaveTrack: (id: PlanId) => void;
}) {
  if (loading) {
    return (
      <div className="space-y-3 pb-3" role="status" aria-label={tr("Loading")}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[120px] animate-pulse rounded-[20px] bg-white" />
        ))}
      </div>
    );
  }
  if (error || !draft) {
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="text-center">
          <p className="text-sm text-[#64748B]">{error}</p>
          <button type="button" className={`${BTN_NAVY} mt-4`} onClick={onRetry}>
            {tr("Retry")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-3">
        {PLAN_IDS.map((id) => (
          <TrackCard key={id} id={id} draft={draft[id]} saving={saving} onDraft={(next) => onDraft(id, next)} onSave={() => onSaveTrack(id)} />
        ))}
      </div>
      <SaveBar label={tr("Save pricing to website")} saving={saving} onSave={onSaveAll} />
    </div>
  );
}

function TrackCard({ id, draft, saving, onDraft, onSave }: { id: PlanId; draft: PlanDraft; saving: boolean; onDraft: (next: PlanDraft) => void; onSave: () => void }) {
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<PlanDraft>) => onDraft({ ...draft, ...patch });
  const text = PLAN_TEXT[id];
  return (
    <section className={`${CARD} overflow-hidden`}>
      <button type="button" className="flex w-full items-center gap-3 px-5 py-4 text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-[#0F172A]">{tr(text.title)}</span>
          <span className="mt-1 block text-[13px] leading-snug text-[#64748B]">{tr(text.subtitle)}</span>
        </span>
        <ChevronDown size={22} className={`shrink-0 text-[#64748B] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div className="space-y-3 px-5 pb-5">
          {id === "group" ? (
            <Field label={tr("Hourly rate (USD)")}>
              <input className={INPUT} inputMode="decimal" value={draft.hourly} onChange={(e) => set({ hourly: e.target.value })} />
            </Field>
          ) : (
            <>
              <Field label={tr("Base hourly rate (USD)")}>
                <input className={INPUT} inputMode="decimal" value={draft.base} onChange={(e) => set({ base: e.target.value })} />
              </Field>
              <Field label={tr("Discount hourly rate (USD)")}>
                <input className={INPUT} inputMode="decimal" value={draft.discount} onChange={(e) => set({ discount: e.target.value })} />
              </Field>
              <Field
                label={tr("Volume discount threshold (weekly hours)")}
                helper={tr("Discounted rate applies when weekly hours are greater than this number (default 4).")}
              >
                <input className={INPUT} inputMode="numeric" value={draft.threshold} onChange={(e) => set({ threshold: digitsOnly(e.target.value) })} />
              </Field>
            </>
          )}
          <hr className="my-3 border-black/[0.133]" />
          <p className="text-xs font-medium text-[#64748B]">
            {tr("Feature bullets (optional): each line shows as a checkmarked highlight on the home page pricing card for this track.")}
          </p>
          <textarea
            className={`${INPUT} leading-snug`}
            rows={5}
            value={draft.bullets}
            placeholder={tr("One line per bullet, shown with checkmarks on the card")}
            aria-label={tr("Feature bullets")}
            onChange={(e) => set({ bullets: e.target.value })}
          />
          <button type="button" className={BTN_TONAL} disabled={saving} onClick={onSave}>
            {saving ? <Spin /> : tr("Save this track")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
