"use client";

import type { User } from "firebase/auth";
import { LayoutDashboard, ShieldUser, User as UserIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { tr } from "@/lib/i18n";
import { activeRoleOf } from "@/lib/roles";
import { storedActiveRole } from "@/lib/parentCutover";
import { getCurrentUserRecord } from "@/lib/userRoles";
import {
  ADMIN_HOME_MOBILE_BREAKPOINT,
  desktopFirstName,
  greetingFor,
  mobileFirstName,
  navigateMessage,
  roleDisplayName,
  roleGradient,
  roleIconIsAdmin,
  roleWelcomeMessage,
} from "@/lib/adminHome";
import type { LeaderSummary } from "@/lib/adminHome";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { SnackView, useSnack } from "../ui";
import { useWindowWidth } from "../public-site-cms/cmsUi";
import { loadLeaderAttendance } from "./adminHomeIo";
import { ApplicantsToReviewCard, OverdueTasksCard, PendingTimesheetsCard, PublicWebsiteToolsCard, RecentSubmissionsCard, UpcomingShiftsCard } from "./ActionCards";
import { AnnouncementsAdminCard } from "./AnnouncementsAdminCard";
import { LeaderAttendanceOverviewCard, LeaderWorkSummaryCard } from "./LeaderCards";

type Data = Record<string, unknown>;
export type Navigate = (screenIndex: number) => void;
export type LeaderLoad = { state: "loading" } | { state: "error" } | { state: "ready"; summaries: LeaderSummary[] };

/**
 * Admin home (dashboard index 0, AdminDashboard's admin view) inside the
 * Flutter dashboard. Only for admins that settings/admin_home_web_cutover moves
 * here; a direct visit goes to the Flutter app. Inventory and parity:
 * docs/migrations/admin-home.
 */
export function AdminHomeAdmin() {
  const { access, user } = useEmbeddedAdmin("adminHome");
  if (access !== "allowed" || !user) return <AccessPrompt access={access} screenTitle={tr("Dashboard")} />;
  return <AdminHome user={user} />;
}

function AdminHome({ user }: { user: User }) {
  const width = useWindowWidth();
  const isMobile = width < ADMIN_HOME_MOBILE_BREAKPOINT;
  const { snack, say } = useSnack();
  const [userData, setUserData] = useState<Data | null>(null);
  const [role, setRole] = useState<string>("admin");
  const [frame, setFrame] = useState<string | null>(null);
  const [leaders, setLeaders] = useState<LeaderLoad>({ state: "loading" });
  const [leaderKey, setLeaderKey] = useState(0);

  useEffect(() => {
    setFrame(new URLSearchParams(window.location.search).get("frame"));
    let active = true;
    getCurrentUserRecord(user)
      .then((record) => {
        if (!active || !record) return;
        setUserData(record);
        // The role the Flutter app is showing (its switcher's saved role when the
        // account still holds it), which names the header.
        const current = activeRoleOf(record, storedActiveRole());
        if (current) setRole(current);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user]);

  // One read feeds both leader cards; the refresh button reloads both.
  useEffect(() => {
    let active = true;
    setLeaders({ state: "loading" });
    loadLeaderAttendance(new Date())
      .then((summaries) => active && setLeaders({ state: "ready", summaries }))
      .catch(() => active && setLeaders({ state: "error" }));
    return () => {
      active = false;
    };
  }, [leaderKey]);

  const navigate = useCallback<Navigate>(
    (screenIndex) => {
      const message = frame ? navigateMessage(frame, screenIndex) : null;
      if (message && window.parent && window.parent !== window) window.parent.postMessage(message, window.location.origin);
    },
    [frame],
  );
  const reloadLeaders = useCallback(() => setLeaderKey((key) => key + 1), []);

  const gap = isMobile ? "gap-4" : "gap-6";
  const cards = (
    <>
      <AnnouncementsAdminCard uid={user.uid} userData={userData} say={say} />
      {isMobile ? (
        <>
          <PendingTimesheetsCard navigate={navigate} />
          <OverdueTasksCard navigate={navigate} />
          <RecentSubmissionsCard navigate={navigate} />
          <UpcomingShiftsCard navigate={navigate} />
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 items-start gap-6">
            <PendingTimesheetsCard navigate={navigate} />
            <OverdueTasksCard navigate={navigate} />
          </div>
          <div className="grid grid-cols-2 items-start gap-6">
            <RecentSubmissionsCard navigate={navigate} />
            <UpcomingShiftsCard navigate={navigate} />
          </div>
        </>
      )}
      <LeaderWorkSummaryCard uid={user.uid} load={leaders} isMobile={isMobile} navigate={navigate} />
      <LeaderAttendanceOverviewCard load={leaders} onRefresh={reloadLeaders} />
      <ApplicantsToReviewCard navigate={navigate} />
      <PublicWebsiteToolsCard navigate={navigate} />
    </>
  );

  return (
    <main className="min-h-screen bg-[#F8FAFC] text-[#111827]">
      {isMobile ? (
        <div className="px-4 pb-6">
          <div className="h-3" />
          <MobileWelcomeCard userData={userData} role={role} />
          <div className={`mt-4 flex flex-col ${gap} pb-5`}>{cards}</div>
        </div>
      ) : (
        <div className="px-6 pb-6 pt-6">
          <WelcomeHeader userData={userData} role={role} />
          <div className={`mt-6 flex flex-col ${gap} pb-6`}>{cards}</div>
        </div>
      )}
      <SnackView snack={snack} />
    </main>
  );
}

/** _buildWelcomeHeader (wide screens). Its text is English in both languages, as in Flutter. */
function WelcomeHeader({ userData, role }: { userData: Data | null; role: string }) {
  const [from, to] = roleGradient(role);
  const Icon = roleIconIsAdmin(role) ? ShieldUser : UserIcon;
  return (
    <section className="flex items-center rounded-2xl p-6 shadow-[0_4px_10px_rgba(0,0,0,0.1)]" style={{ backgroundImage: `linear-gradient(to right, ${from}, ${to})` }}>
      <div className="min-w-0 flex-1">
        <h1 className="text-[28px] font-bold leading-tight text-white">Welcome Back, {desktopFirstName(userData)}</h1>
        <p className="mt-2 text-base text-white/90">You&apos;re signed in as {roleDisplayName(role)}</p>
        <p className="mt-4 text-sm text-white/80">{roleWelcomeMessage(role)}</p>
      </div>
      <div className="ml-4 rounded-xl bg-white/20 p-4">
        <Icon size={48} className="text-white" aria-hidden />
      </div>
    </section>
  );
}

/** _buildMobileAdminWelcomeCard (narrow screens). English in both languages, as in Flutter. */
function MobileWelcomeCard({ userData, role }: { userData: Data | null; role: string }) {
  const [greeting, setGreeting] = useState("");
  useEffect(() => setGreeting(greetingFor(new Date().getHours())), []);
  return (
    <section className="rounded-3xl bg-gradient-to-br from-[#0386FF] to-[#048BF5] p-[22px] shadow-[0_12px_24px_rgba(3,134,255,0.3)]">
      <div className="flex items-start">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white/90">{greeting}</p>
          <p className="text-[26px] font-extrabold leading-tight text-white">{mobileFirstName(userData)}</p>
          <p className="mt-1.5 text-[13px] font-medium text-white/75">You&apos;re managing as {roleDisplayName(role)}</p>
        </div>
        <div className="rounded-[18px] bg-white/[0.18] p-3">
          <LayoutDashboard size={32} className="text-white" aria-hidden />
        </div>
      </div>
      <p className="mt-8 text-[13px] font-medium text-white/80">Quick actions are available below.</p>
    </section>
  );
}
