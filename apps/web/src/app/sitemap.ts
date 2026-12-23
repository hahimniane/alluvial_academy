import type { MetadataRoute } from "next";
import { PROGRAM_SUBJECTS, subjectPath } from "@/lib/programSubjects";
import { PUBLIC_PAGES, absoluteUrl } from "@/lib/seo";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = [...Object.values(PUBLIC_PAGES).map(({ path }) => path), ...PROGRAM_SUBJECTS.map(subjectPath)];
  return paths.map((path) => ({ url: absoluteUrl(path) }));
}
