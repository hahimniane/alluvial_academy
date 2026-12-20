"use client";

import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, getDocFromServer } from "firebase/firestore";
import { useEffect, useRef, useState } from "react";
import { adminRoleOf, adminShellAllows, ADMIN_SHELL_DOC, isAdminRole } from "@/lib/adminShell";
import { ADMIN_CUTOVER_COLLECTION, flutterAppLocale } from "@/lib/adminWebCutover";
import { auth, db } from "@/lib/firebase";
import { markLocaleHydrated, setPageLocale } from "@/lib/localeStore";
import { storedActiveRole } from "@/lib/parentCutover";
import { activeRoleOf, allRolesOf } from "@/lib/roles";
import { getCurrentUserRecord } from "@/lib/userRoles";

type Data = Record<string, unknown>;

export type AdminSession = { uid: string; role: string; roles: string[]; profile: Data };

export type AdminGate =
  | { kind: "checking" }
  | { kind: "signedOut" }
  /** Not an admin, or not moved to this console: the Flutter app decides. */
  | { kind: "elsewhere" }
  | { kind: "error" }
  | { kind: "ready"; session: AdminSession };

const ROLE_KEY = "flutter.active_user_role";
const LANGUAGE_KEY = "flutter.language_code";

/** The role the Flutter app opens with (UserRoleService.switchActiveRole). */
export function saveActiveRole(role: string): boolean {
  try {
    window.localStorage.setItem(ROLE_KEY, JSON.stringify(role));
    return true;
  } catch {
    return false;
  }
}

function followLanguage(profileLanguage: unknown) {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LANGUAGE_KEY);
  } catch {
    // Fall back to the browser's language.
  }
  setPageLocale(flutterAppLocale(profileLanguage, stored, navigator.language));
  markLocaleHydrated();
}

/**
 * Who may use the console: a signed-in account holding an admin role, once
 * settings/admin_shell_web_cutover names it. Opening it makes admin the active
 * role, which the Flutter frame and the pages inside it follow. A failed check
 * is shown as an error rather than sent to /app/, which would send the admin
 * straight back here.
 */
export function useAdminSession(): { gate: AdminGate; retry: () => void; refreshProfile: () => Promise<void> } {
  const [gate, setGate] = useState<AdminGate>({ kind: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = 0;
    const stop = onAuthStateChanged(auth, async (user) => {
      const mine = ++current;
      const settle = (next: AdminGate) => {
        if (mine === current) setGate(next);
      };
      if (!user) return settle({ kind: "signedOut" });
      try {
        const [profile, snap] = await Promise.all([loadProfile(user), getDoc(doc(db, ADMIN_CUTOVER_COLLECTION, ADMIN_SHELL_DOC))]);
        const roles = allRolesOf(profile ?? undefined);
        const role = adminRoleOf(roles, activeRoleOf(profile ?? undefined, storedActiveRole()));
        if (!profile || !role || !adminShellAllows(snap.exists() ? snap.data() : null, user.uid)) return settle({ kind: "elsewhere" });
        saveActiveRole(role);
        followLanguage(profile.language_preference);
        settle({ kind: "ready", session: { uid: user.uid, role, roles, profile } });
      } catch {
        settle({ kind: "error" });
      }
    });
    return () => {
      current = -1;
      stop();
    };
  }, [attempt]);

  // Settings (in the Flutter frame) changes the language on this browser.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_KEY) followLanguage(null);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const refreshProfile = async () => {
    const user = auth.currentUser;
    if (!user) return;
    const profile = await loadProfile(user).catch(() => null);
    if (profile) setGate((now) => (now.kind === "ready" ? { kind: "ready", session: { ...now.session, profile } } : now));
  };

  return {
    gate,
    retry: () => {
      setGate({ kind: "checking" });
      setAttempt((value) => value + 1);
    },
    refreshProfile,
  };
}

const loadProfile = (user: User): Promise<Data | null> => getCurrentUserRecord(user);

/**
 * Re-reads the account every 30 seconds (RoleSwitcher). New or removed roles
 * show at once; `onLost` runs when no admin role is left.
 */
export function useWatchedRoles(session: AdminSession, onLost: (primaryRole: string) => void): string[] {
  const [roles, setRoles] = useState(session.roles);
  const lost = useRef(onLost);
  lost.current = onLost;
  useEffect(() => {
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const snap = await getDocFromServer(doc(db, "users", session.uid));
        if (stopped || !snap.exists()) return;
        const next = allRolesOf(snap.data());
        setRoles((now) => (now.join() === next.join() ? now : next));
        if (!next.some(isAdminRole)) {
          stopped = true;
          window.clearInterval(timer);
          lost.current(String(snap.data().user_type ?? "").trim().toLowerCase());
        }
      } catch {
        // Keep what we have; the next check tries again.
      }
    }, 30_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [session.uid]);
  return roles;
}
