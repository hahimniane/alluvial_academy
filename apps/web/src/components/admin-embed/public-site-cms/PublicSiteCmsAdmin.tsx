"use client";

import { DollarSign, Globe, Mountain, Quote, Share2, Users, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { tr } from "@/lib/i18n";
import {
  CMS,
  CMS_TABS,
  CMS_TAB_TEXT,
  CMS_TITLE,
  PLAN_TEXT,
  SIDE_RAIL_MIN_WIDTH,
  pricingDraftFromPlans,
  pricingPlansFromData,
  pricingSavePayload,
  type CmsTab,
  type PlanDraft,
  type PlanId,
  type PricingDraft,
} from "@/lib/adminPublicSiteCms";
import { AccessPrompt } from "../AccessPrompt";
import { SnackView, useSnack } from "../ui";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { errorText, readCmsDoc, saveCmsDoc, syncAdminClaim } from "./cmsIo";
import { useWindowWidth } from "./cmsUi";
import { LandingTab } from "./LandingTab";
import { PricingTab } from "./PricingTab";
import { SocialTab } from "./SocialTab";
import { TeamTab } from "./TeamTab";
import { TestimonialsTab } from "./TestimonialsTab";

const TAB_ICONS: Record<CmsTab, LucideIcon> = {
  pricing: DollarSign,
  team: Users,
  testimonials: Quote,
  social: Share2,
  landing: Mountain,
};

/** Public Site CMS (PublicSiteCmsScreen) inside the Flutter dashboard. */
export function PublicSiteCmsAdmin() {
  const { access } = useEmbeddedAdmin("publicSiteCms");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr(CMS_TITLE)} />;
  return <PublicSiteCms />;
}

function PublicSiteCms() {
  const { snack, say } = useSnack(5000);
  const [tab, setTab] = useState<CmsTab>("pricing");
  const useRail = useWindowWidth() >= SIDE_RAIL_MIN_WIDTH;

  const [pricingLoading, setPricingLoading] = useState(true);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [pricingSaving, setPricingSaving] = useState(false);
  const [draft, setDraft] = useState<PricingDraft | null>(null);

  const loadPricing = useCallback(async () => {
    setPricingLoading(true);
    setPricingError(null);
    try {
      const data = await readCmsDoc(CMS.pricingCollection, CMS.pricingDocId);
      setDraft(pricingDraftFromPlans(pricingPlansFromData(data)));
      setPricingLoading(false);
    } catch (e) {
      setPricingLoading(false);
      setPricingError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void loadPricing();
    void syncAdminClaim();
  }, [loadPricing]);

  const savePricing = async (planId?: PlanId) => {
    if (!draft) return;
    setPricingSaving(true);
    try {
      await saveCmsDoc(CMS.pricingCollection, CMS.pricingDocId, pricingSavePayload(draft));
      say(
        planId
          ? tr("Pricing saved including {name}. All tracks are kept in sync.", { name: tr(PLAN_TEXT[planId].title) })
          : tr("Pricing saved. The landing page and new enrollment quotes will use these values."),
      );
    } catch (e) {
      say(`${tr("Error")}: ${errorText(e)}`, "error");
    } finally {
      setPricingSaving(false);
    }
  };

  const body = (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F1F4F8]">
      <header className="mx-auto w-full max-w-[1240px] px-5 pb-2 pt-3">
        {useRail ? <p className="mb-1.5 text-xs font-semibold tracking-[0.4px] text-[#94A3B8]">{tr(CMS_TITLE)}</p> : null}
        <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.5px] text-[#0F172A]">{tr(CMS_TAB_TEXT[tab].title)}</h1>
        <p className="mt-1.5 text-sm leading-[1.45] text-[#64748B]">{tr(CMS_TAB_TEXT[tab].subtitle)}</p>
      </header>
      <section className="mx-auto min-h-0 w-full max-w-[1240px] flex-1 px-5 pt-1">
        {tab === "pricing" ? (
          <PricingTab
            loading={pricingLoading}
            error={pricingError}
            saving={pricingSaving}
            draft={draft}
            onDraft={(id: PlanId, next: PlanDraft) => setDraft((d) => (d ? { ...d, [id]: next } : d))}
            onRetry={() => void loadPricing()}
            onSaveAll={() => void savePricing()}
            onSaveTrack={(id) => void savePricing(id)}
          />
        ) : tab === "team" ? (
          <TeamTab say={say} />
        ) : tab === "testimonials" ? (
          <TestimonialsTab say={say} />
        ) : tab === "social" ? (
          <SocialTab say={say} />
        ) : (
          <LandingTab say={say} />
        )}
      </section>
    </div>
  );

  return (
    <main className="flex h-screen flex-col bg-[#F1F4F8] text-[#0F172A]">
      {useRail ? (
        <div className="flex min-h-0 flex-1">
          <nav aria-label={tr(CMS_TITLE)} className="flex w-[88px] shrink-0 flex-col items-center gap-1 border-r border-black/[0.08] bg-white pt-2">
            <Globe size={22} className="mb-2 text-[#001E4E]" aria-hidden />
            {CMS_TABS.map((id) => (
              <RailItem key={id} id={id} selected={tab === id} onSelect={setTab} />
            ))}
          </nav>
          {body}
        </div>
      ) : (
        <>
          <div className="flex h-14 shrink-0 items-center bg-[#F1F4F8] px-4">
            <p className="text-[17px] font-bold text-[#0F172A]">{tr(CMS_TITLE)}</p>
          </div>
          {body}
          <nav aria-label={tr(CMS_TITLE)} className="flex h-16 shrink-0 bg-white">
            {CMS_TABS.map((id) => (
              <BarItem key={id} id={id} selected={tab === id} onSelect={setTab} />
            ))}
          </nav>
        </>
      )}
      <SnackView snack={snack} />
    </main>
  );
}

function RailItem({ id, selected, onSelect }: { id: CmsTab; selected: boolean; onSelect: (id: CmsTab) => void }) {
  const Icon = TAB_ICONS[id];
  return (
    <button type="button" aria-current={selected ? "page" : undefined} onClick={() => onSelect(id)} className="flex w-full flex-col items-center gap-1 px-1 py-2 text-center">
      <span className={`grid h-8 w-14 place-items-center rounded-full ${selected ? "bg-[#DCE3F0] text-[#001E4E]" : "text-[#475569]"}`}>
        <Icon size={22} strokeWidth={selected ? 2.4 : 1.8} aria-hidden />
      </span>
      <span className={`text-xs leading-tight ${selected ? "font-semibold text-[#0F172A]" : "text-[#475569]"}`}>{tr(CMS_TAB_TEXT[id].title)}</span>
    </button>
  );
}

function BarItem({ id, selected, onSelect }: { id: CmsTab; selected: boolean; onSelect: (id: CmsTab) => void }) {
  const Icon = TAB_ICONS[id];
  return (
    <button type="button" aria-current={selected ? "page" : undefined} onClick={() => onSelect(id)} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1">
      <span className={`grid h-8 w-14 place-items-center rounded-full ${selected ? "bg-[#DCE3F0] text-[#001E4E]" : "text-[#475569]"}`}>
        <Icon size={22} strokeWidth={selected ? 2.4 : 1.8} aria-hidden />
      </span>
      <span className={`max-w-full truncate px-1 text-xs ${selected ? "font-semibold text-[#0F172A]" : "text-[#475569]"}`}>{tr(CMS_TAB_TEXT[id].title)}</span>
    </button>
  );
}
