import { Suspense } from "react";
import { PageShell } from "@/components/PageShell";
import { TeamDirectory, TeamDirectoryView } from "@/components/TeamDirectory";
import { PUBLIC_PAGES, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(PUBLIC_PAGES.team);

export default function TeamPage() {
  return (
    <PageShell>
      <Suspense fallback={<TeamDirectoryView />}>
        <TeamDirectory />
      </Suspense>
    </PageShell>
  );
}
