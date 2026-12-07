# Curriculum Books — Flutter inventory

Source: `lib/features/curriculum/screens/curriculum_books_screen.dart` (`CurriculumBooksScreen`, dashboard case 30; every role reaches it).
Next route: `/admin/curriculum-books` (embedded, `?embed=1`), switch `settings/admin_curriculum_books_web_cutover`.
Next port: `apps/web/src/components/admin-embed/CurriculumBooksAdmin.tsx`, which reuses the parent area's port `ParentCurriculumBooksPage` (C-300…C-310).

| ID | Flutter behaviour (web) |
|---|---|
| C-1 | Hero: "Shared Learning Materials" badge, "Curriculum Books" title, intro text, three chips (All roles, PowerPoint files, Arabic curriculum). |
| C-2 | Four hard-coded books, same order; each card shows the Arabic title (Cairo 800), English subtitle and description. |
| C-3 | "Open" opens `pdfUrl#view=Fit` in a new tab. |
| C-4 | "Download" opens the PowerPoint URL in a new tab. |
| C-5 | If the tab cannot open: snackbar "Unable to open this curriculum book right now." |
| C-6 | Non-web info banner and in-app viewer: phones only (unchanged, phones keep Flutter). |
| C-7 | Only the hero chips and buttons are localized (same French as `app_fr.arb`). |
| C-8 | Access: admins only get the Next page, and only when the switch names them; everyone else keeps Flutter. |
