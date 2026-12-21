import type { SeoPage } from "./seo.ts";

/**
 * The subjects that have their own page at /programs/<slug>/. `category` is the
 * catalog category it opens; `heading` and `intro` are shown on the page (their
 * French is in translations/public/enroll.ts).
 */
export type ProgramSubject = { slug: string; category: string; heading: string; intro: string };

export const PROGRAM_SUBJECTS: ProgramSubject[] = [
  {
    slug: "quran-islamic-studies",
    category: "islamic",
    heading: "Online Quran, Arabic & Islamic Studies Classes",
    intro: "Live online classes in Quran recitation and memorization, Arabic, Hadith, Tawhid, Tafsir, and Fiqh, for children and adults.",
  },
  {
    slug: "african-languages",
    category: "languages",
    heading: "Online African Language Classes",
    intro: "Learn Swahili, Yoruba, Wolof, Hausa, Amharic, and the Adlam script for Pular, along with English and French, live with a tutor.",
  },
  {
    slug: "english-literacy",
    category: "english",
    heading: "Online English & Literacy Classes",
    intro: "Live online help with grammar, reading, writing, and literature, plus preparation for the SAT, ACT, IELTS, and TOEFL.",
  },
  {
    slug: "math-tutoring",
    category: "math",
    heading: "Online Math Tutoring",
    intro: "Live online math tutoring from elementary arithmetic through algebra, geometry, trigonometry, calculus, and statistics.",
  },
  {
    slug: "coding-classes",
    category: "programming",
    heading: "Online Coding Classes",
    intro: "Live online coding classes for kids, teens, and adults: Scratch, Python, web, mobile apps, and game development.",
  },
  {
    slug: "after-school-tutoring",
    category: "afterschool",
    heading: "Online After-School Tutoring",
    intro: "Live online tutoring for elementary, middle, and high school students: homework help, study habits, and exam preparation.",
  },
];

export const subjectPath = (subject: Pick<ProgramSubject, "slug">) => `/programs/${subject.slug}/`;
export const subjectBySlug = (slug: string) => PROGRAM_SUBJECTS.find((subject) => subject.slug === slug) ?? null;

export const subjectSeo = (subject: ProgramSubject): SeoPage => ({
  path: subjectPath(subject),
  title: `${subject.heading} | Alluwal`,
  description: subject.intro,
});
