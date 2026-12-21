import { WebLoginPage } from "@/components/login/WebLoginPage";

export const metadata = {
  title: "Log in — Alluwal Education Hub",
  robots: { index: false, follow: false },
};

/**
 * The web sign-in for every role (the Flutter app's sign-in screen, moved
 * here). settings/login_web_cutover decides whether it is used: when it is not
 * "all" the visitor is sent to the Flutter sign-in as before.
 */
export default function LoginPage() {
  return <WebLoginPage />;
}
