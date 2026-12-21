import { Suspense } from "react";
import { PageShell } from "@/components/PageShell";
import { ProgramCatalog, ProgramCatalogView } from "@/components/ProgramCatalog";
import { PUBLIC_PAGES, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(PUBLIC_PAGES.programs);

export default function ProgramsPage() {
  return (
    <PageShell>
      <Suspense fallback={<ProgramCatalogView />}>
        <ProgramCatalog />
      </Suspense>
    </PageShell>
  );
}
