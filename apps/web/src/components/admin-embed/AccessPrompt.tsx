"use client";

import { Lock } from "lucide-react";
import { tr } from "@/lib/i18n";
import type { EmbeddedAccess } from "./useEmbeddedAdmin";

/** What an embedded admin page shows until access is settled or when it is refused. */
export function AccessPrompt({ access, screenTitle }: { access: EmbeddedAccess; screenTitle: string }) {
  const checking = access === "checking";
  const title = checking
    ? tr("Checking admin access")
    : access === "signedOut"
      ? tr("Admin sign-in required")
      : access === "notMoved"
        ? screenTitle
        : tr("Access Restricted");
  const body = checking
    ? tr("Please wait while we verify your dashboard permissions.")
    : access === "signedOut"
      ? tr("Sign in with an administrator account to open this page.")
      : access === "notMoved"
        ? tr("Open {page} from the dashboard menu.", { page: screenTitle })
        : tr("Your signed-in account does not have administrator permissions for this module.");
  return (
    <main className="grid min-h-screen place-items-center bg-[#F8FAFC] px-5 text-[#0F172A]">
      <section className="w-full max-w-md rounded-2xl border border-black/10 bg-white px-6 py-10 text-center shadow-sm">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#EFF6FF] text-[#0386FF]">
          {checking ? <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#BFDBFE] border-t-[#0386FF]" /> : <Lock size={24} />}
        </div>
        <h1 className="mt-4 text-xl font-bold">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-[#64748B]">{body}</p>
      </section>
    </main>
  );
}
