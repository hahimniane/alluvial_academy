import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { PageShell } from "@/components/PageShell";
import { ProgramCatalogView } from "@/components/ProgramCatalog";
import { PROGRAM_SUBJECTS, subjectBySlug, subjectPath, subjectSeo } from "@/lib/programSubjects";
import { SITE_NAME, SITE_URL, absoluteUrl, pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ subject: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return PROGRAM_SUBJECTS.map(({ slug }) => ({ subject: slug }));
}

export async function generateMetadata({ params }: Props) {
  const subject = subjectBySlug((await params).subject);
  return subject ? pageMetadata(subjectSeo(subject)) : {};
}

/** One subject of the program catalog, at its own address. */
export default async function ProgramSubjectPage({ params }: Props) {
  const subject = subjectBySlug((await params).subject);
  if (!subject) notFound();
  const url = absoluteUrl(subjectPath(subject));
  return (
    <PageShell>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Course",
              name: subject.heading,
              description: subject.intro,
              url,
              provider: { "@type": "EducationalOrganization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: `${SITE_URL}/` },
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "Programs", item: absoluteUrl("/programs/") },
                { "@type": "ListItem", position: 2, name: subject.heading, item: url },
              ],
            },
          ],
        }}
      />
      <ProgramCatalogView requestedCategory={subject.category} subject={subject} />
    </PageShell>
  );
}
