import { PrivacyPolicyContent } from "@/components/PrivacyPolicyContent";
import { PUBLIC_PAGES, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(PUBLIC_PAGES.privacy);

export default function PrivacyPolicyPage() {
  return <PrivacyPolicyContent />;
}
