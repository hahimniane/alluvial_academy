"use client";

import ParentCurriculumBooksPage from "@/components/ParentCurriculumBooksPage";
import { BOOKS_TEXT } from "@/lib/parentLearning";
import { AccessPrompt } from "./AccessPrompt";
import { useEmbeddedAdmin } from "./useEmbeddedAdmin";

/**
 * Curriculum Books for admins, inside the Flutter dashboard. The screen is the
 * same one every role sees (CurriculumBooksScreen on Flutter web), so it reuses
 * the parent area's port.
 */
export function CurriculumBooksAdmin() {
  const { access } = useEmbeddedAdmin("curriculumBooks");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={BOOKS_TEXT.title} />;
  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <ParentCurriculumBooksPage />
    </div>
  );
}
