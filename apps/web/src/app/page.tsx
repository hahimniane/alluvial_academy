import { Suspense } from "react";
import { GuestJoinRedirect } from "@/components/GuestJoinRedirect";
import { MarketingHome } from "@/components/MarketingHome";
import { OpsSubdomainRedirect } from "@/components/OpsSubdomainRedirect";
import { JsonLd } from "@/components/JsonLd";
import { PageShell } from "@/components/PageShell";
import { ORGANIZATION_LD, PUBLIC_PAGES, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(PUBLIC_PAGES.home);

export default function HomePage() {
  return (
    <PageShell>
      <JsonLd data={ORGANIZATION_LD} />
      <Suspense fallback={null}>
        <OpsSubdomainRedirect />
        <GuestJoinRedirect />
      </Suspense>
      <MarketingHome />
    </PageShell>
  );
}
