import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PROGRAM_SUBJECTS, subjectBySlug, subjectPath, subjectSeo } from "../programSubjects.ts";
import { PUBLIC_PAGES, SITE_URL, pageMetadata } from "../seo.ts";
import { FR_PUBLIC_ENROLL } from "../translations/public/enroll.ts";

const pages = [...Object.values(PUBLIC_PAGES), ...PROGRAM_SUBJECTS.map(subjectSeo)];
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

test("every public page has its own title, description and address", () => {
  for (const key of ["title", "description", "path"] as const) {
    assert.equal(new Set(pages.map((page) => page[key])).size, pages.length, `${key} is repeated`);
  }
  for (const { path, title, description } of pages) {
    assert.ok(path.startsWith("/") && path.endsWith("/"), path);
    assert.ok(title.length <= 65, `${title} (${title.length})`);
    assert.ok(description.length <= 165, `${path} description (${description.length})`);
    assert.equal(pageMetadata({ path, title, description }).alternates?.canonical, SITE_URL + path);
  }
});

test("each public page uses its own entry", () => {
  for (const [key, { path }] of Object.entries(PUBLIC_PAGES)) {
    const files = [`app${path}page.tsx`, `app${path}layout.tsx`].filter((file) => existsSync(new URL(`../../${file}`, import.meta.url)));
    assert.ok(files.some((file) => read(file).includes(`pageMetadata(PUBLIC_PAGES.${key})`)), path);
  }
});

test("subject pages match the catalog and are translated", () => {
  const catalog = read("components/ProgramCatalog.tsx");
  const list = catalog.slice(catalog.indexOf("const categories"), catalog.indexOf("const aliases"));
  const ids = [...list.matchAll(/^    id: "(\w+)"/gm)].map((match) => match[1]);
  assert.deepEqual(PROGRAM_SUBJECTS.map(({ category }) => category), ids);
  for (const { heading, intro } of PROGRAM_SUBJECTS) {
    assert.ok(heading in FR_PUBLIC_ENROLL, heading);
    assert.ok(intro in FR_PUBLIC_ENROLL, intro);
  }
});

test("site links point at subject pages that exist", () => {
  for (const file of ["components/MarketingHome.tsx", "components/SiteHeader.tsx"]) {
    const slugs = [...read(file).matchAll(/"\/programs\/([a-z-]+)\/"/g)].map((match) => match[1]);
    assert.ok(slugs.length > 0, file);
    for (const slug of slugs) assert.ok(subjectBySlug(slug), `${file}: ${slug}`);
  }
  assert.equal(subjectPath({ slug: "math-tutoring" }), "/programs/math-tutoring/");
});
