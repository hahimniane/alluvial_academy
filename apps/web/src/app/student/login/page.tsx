import { LoginForm } from "@/components/LoginForm";
import { WebLoginPage } from "@/components/login/WebLoginPage";

export const metadata = {
  title: "Log in — Alluwal Education Hub",
  robots: { index: false, follow: false },
};

/**
 * The shared web sign-in at the student address, which sign-out, saved
 * bookmarks and emailed login details point to. It routes by role, so anyone
 * may sign in here. With settings/login_web_cutover off, the earlier form shows.
 */
export default function Page() {
  return <WebLoginPage fallback={<LoginForm />} />;
}
