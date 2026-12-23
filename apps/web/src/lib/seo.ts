import type { Metadata } from "next";

/** What search engines read about the public site. No React here, so it is unit-tested. */

export const SITE_URL = "https://alluwaleducationhub.org";
export const SITE_NAME = "Alluwal Education Hub";

export type SeoPage = { path: string; title: string; description: string };

/** The public pages, by address. Every one is listed in the sitemap. */
export const PUBLIC_PAGES = {
  home: {
    path: "/",
    title: "Alluwal Education Hub | Online Tutoring, Quran & Languages",
    description:
      "Live online classes with real tutors: Quran and Arabic, African languages, math, coding, English, and after-school tutoring for children and adults worldwide.",
  },
  programs: {
    path: "/programs/",
    title: "Online Programs & Pricing | Alluwal Education Hub",
    description:
      "Compare online classes in Quran and Islamic studies, African languages, English, math, coding, and after-school tutoring, with pricing by hours per week.",
  },
  team: {
    path: "/team/",
    title: "Our Teachers & Team | Alluwal Education Hub",
    description:
      "Meet the teachers and leaders of Alluwal Education Hub: educators from around the world teaching religious studies, languages, and academic subjects online.",
  },
  about: {
    path: "/about/",
    title: "About Us | Alluwal Education Hub",
    description:
      "Alluwal Education Hub brings together Islamic, African, and Western knowledge in one online learning community. Read about our mission and vision.",
  },
  contact: {
    path: "/contact/",
    title: "Contact Us | Alluwal Education Hub",
    description: "Questions about classes, pricing, or enrollment? Send a message to the Alluwal Education Hub team.",
  },
  enroll: {
    path: "/enroll/",
    title: "Enroll in Online Classes | Alluwal Education Hub",
    description:
      "Enroll yourself or your children in live online classes. Choose a program, pick days and times that suit your family, and send your request online.",
  },
  teacherApplication: {
    path: "/teacher-application/",
    title: "Apply to Teach Online | Alluwal Education Hub",
    description:
      "Apply to teach online with Alluwal Education Hub: Quran and Islamic studies, languages, tutoring, and adult literacy.",
  },
  leadershipApplication: {
    path: "/leadership-application/",
    title: "Join Our Leadership Team | Alluwal Education Hub",
    description: "Apply for a leadership role and help run the Alluwal Education Hub online learning community.",
  },
  privacy: {
    path: "/privacy-policy/",
    title: "Privacy Policy | Alluwal Education Hub",
    description: "Privacy Policy for the Alluwal mobile app and Alluwal Education Hub services.",
  },
} as const satisfies Record<string, SeoPage>;

export const absoluteUrl = (path: string) => `${SITE_URL}${path}`;

/** Title, description, one official address, and the card shown when the link is shared. */
export function pageMetadata({ path, title, description }: SeoPage): Metadata {
  return {
    title,
    description,
    alternates: { canonical: absoluteUrl(path) },
    openGraph: {
      title,
      description,
      url: absoluteUrl(path),
      siteName: SITE_NAME,
      images: [{ url: "/logo-512.png", width: 512, height: 512, alt: SITE_NAME }],
      type: "website",
    },
    twitter: { card: "summary", title, description, images: ["/logo-512.png"] },
  };
}

export const NO_INDEX: Metadata = { robots: { index: false, follow: false } };

export const ORGANIZATION_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "EducationalOrganization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      alternateName: "Alluwal",
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/logo-512.png`,
      description: PUBLIC_PAGES.home.description,
      email: "support@alluwaleducationhub.org",
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: SITE_NAME,
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
  ],
};
