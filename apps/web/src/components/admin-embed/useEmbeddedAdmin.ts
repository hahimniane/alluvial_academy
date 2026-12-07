"use client";

import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { useEffect, useState } from "react";
import { auth, db } from "@/lib/firebase";
import { markLocaleHydrated, setPageLocale } from "@/lib/localeStore";
import { getCurrentUserRecord, isCurrentUserAdmin } from "@/lib/userRoles";
import { ADMIN_CUTOVER_COLLECTION, ADMIN_CUTOVER_DOCS, adminCutoverAllows, flutterAppLocale, type AdminCutoverScreen } from "@/lib/adminWebCutover";

export type EmbeddedAccess = "checking" | "signedOut" | "denied" | "notMoved" | "allowed";

function storedFlutterLanguage(): string | null {
  try {
    return window.localStorage.getItem("flutter.language_code");
  } catch {
    return null;
  }
}

/**
 * Gate for an admin page that lives inside the Flutter web app's content area
 * (same-origin iframe, `?embed=1`). A direct visit goes to the Flutter app.
 * Then: signed in → admin → the screen's switch names this admin. Any error
 * fails closed. The page follows the Flutter app's language.
 */
export function useEmbeddedAdmin(screen: AdminCutoverScreen): { access: EmbeddedAccess; user: User | null } {
  const [access, setAccess] = useState<EmbeddedAccess>("checking");
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const inFlutterFrame = window.self !== window.top || search.has("embed");
    if (!inFlutterFrame) {
      window.location.replace("/app/");
      return;
    }
    let mounted = true;
    const stop = onAuthStateChanged(auth, async (nextUser) => {
      if (!mounted) return;
      setUser(nextUser);
      if (!nextUser) {
        setAccess("signedOut");
        return;
      }
      setAccess("checking");
      try {
        if (!(await isCurrentUserAdmin(nextUser))) {
          if (mounted) setAccess("denied");
          return;
        }
        const record = await getCurrentUserRecord(nextUser).catch(() => null);
        setPageLocale(flutterAppLocale(record?.language_preference, storedFlutterLanguage(), navigator.language));
        markLocaleHydrated();
        const snap = await getDoc(doc(db, ADMIN_CUTOVER_COLLECTION, ADMIN_CUTOVER_DOCS[screen]));
        if (mounted) setAccess(adminCutoverAllows(snap.exists() ? snap.data() : null, nextUser.uid) ? "allowed" : "notMoved");
      } catch {
        if (mounted) setAccess("denied");
      }
    });
    return () => {
      mounted = false;
      stop();
    };
  }, [screen]);

  return { access, user };
}
