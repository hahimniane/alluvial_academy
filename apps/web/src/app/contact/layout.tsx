import { PUBLIC_PAGES, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(PUBLIC_PAGES.contact);

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return children;
}
