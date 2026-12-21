import { Suspense } from "react";
import { EnrollLoadingFallback } from "@/components/EnrollLoadingFallbacks";
import { ProgramsOverview } from "@/components/ProgramsOverview";
import { SiteHeader } from "@/components/SiteHeader";
import { PUBLIC_PAGES, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(PUBLIC_PAGES.enroll);

export default function EnrollPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <Suspense fallback={<EnrollLoadingFallback />}>
          <ProgramsOverview />
        </Suspense>
      </main>
    </>
  );
}
