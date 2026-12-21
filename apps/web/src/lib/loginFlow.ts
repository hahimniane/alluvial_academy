"use client";

import { signOut, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentReference,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "@/lib/firebase";

/**
 * What the Flutter app does right after a sign-in on the web
 * (AuthService.handleSuccessfulLogin), step for step, so the web sign-in page
 * leaves the same records behind. Phone accounts sign in on the Flutter screen,
 * so the phone-only steps (auto-creating a circle member) are not here.
 */

type Found = { ref: DocumentReference; data: Record<string, unknown> };
const users = () => collection(db, "users");

async function firstWhere(field: string, value: string): Promise<Found | null> {
  const snap = await getDocs(query(users(), where(field, "==", value), limit(1)));
  const d = snap.docs[0];
  return d ? { ref: d.ref, data: d.data() } : null;
}

async function byId(id: string): Promise<Found | null> {
  const snap = await getDoc(doc(db, "users", id));
  return snap.exists() ? { ref: snap.ref, data: snap.data() } : null;
}

/** UserRoleService.getCurrentUserData: uid doc, doc named by the email, `email`, `e-mail`, `phone_number`. */
async function findAccount(user: User): Promise<Found | null> {
  const found = await byId(user.uid);
  if (found) return found;
  const email = user.email?.toLowerCase();
  if (email) {
    const named = await byId(email);
    if (named) return named;
    const byField = (await firstWhere("email", email)) ?? (await firstWhere("e-mail", email));
    if (byField) return byField;
  }
  if (user.phoneNumber) return firstWhere("phone_number", user.phoneNumber);
  return null;
}

/** UserRoleService.isUserActive: uid doc, else the `e-mail` match; missing or unreadable = active. */
async function isActive(user: User): Promise<boolean> {
  try {
    const found = (await byId(user.uid)) ?? (user.email ? await firstWhere("e-mail", user.email.toLowerCase()) : null);
    const v = found?.data.is_active;
    return typeof v === "boolean" ? v : true;
  } catch {
    return true;
  }
}

/** AuthService._updateLastLoginTime, same lookup order; failures are ignored. */
async function recordLastLogin(user: User): Promise<void> {
  const stamp = { last_login: serverTimestamp() };
  try {
    const own = await byId(user.uid).catch(() => null);
    if (own) {
      await updateDoc(own.ref, stamp);
      return;
    }
    const email = user.email?.toLowerCase();
    if (email) {
      const named = await byId(email).catch(() => null);
      if (named) {
        await updateDoc(named.ref, stamp);
        return;
      }
      let found = (await firstWhere("e-mail", email)) ?? (await firstWhere("email", email));
      if (!found && email.endsWith("@alluwaleducationhub.org")) {
        const alias = email.split("@")[0];
        found =
          (await firstWhere("student_code", alias)) ??
          (await firstWhere("studentCode", alias)) ??
          (await firstWhere("kiosk_code", alias));
      }
      if (found) {
        await updateDoc(found.ref, stamp);
        return;
      }
    }
    if (user.phoneNumber) {
      const byPhone = await firstWhere("phone_number", user.phoneNumber);
      if (byPhone) await updateDoc(byPhone.ref, stamp);
    }
  } catch {
    // Not needed to use the app (TimesheetService and the admin lists only display it).
  }
}

/** The browser's IANA zone, as Flutter reads it on the web (Intl), "UTC" if unavailable. */
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** TimezoneService.updateUserTimezoneOnLogin: uid doc, `uid` field, `e-mail`; write only when it changed. */
async function recordTimezone(user: User): Promise<void> {
  try {
    const found =
      (await byId(user.uid)) ??
      (await firstWhere("uid", user.uid)) ??
      (user.email ? await firstWhere("e-mail", user.email.toLowerCase()) : null);
    if (!found) return;
    const zone = browserTimezone();
    if (found.data.timezone === zone) return;
    await updateDoc(found.ref, { timezone: zone, timezone_last_updated: serverTimestamp() });
  } catch {
    // Non-blocking in Flutter too.
  }
}

const refuse = async (code: string) => {
  await signOut(auth).catch(() => undefined);
  throw Object.assign(new Error(code), { code });
};

/**
 * Runs after Firebase accepted the password (or Google): refuses accounts with
 * no profile or an archived one (signing them back out), then records the login
 * time and the timezone. Returns the profile so the caller can adopt its language.
 */
export async function completeSignIn(user: User): Promise<Record<string, unknown>> {
  await user.getIdToken(true).catch(() => undefined);
  let account: Found | null = null;
  try {
    account = await findAccount(user);
  } catch {
    // Flutter treats an unreadable profile like a missing one.
    account = null;
  }
  if (!account) await refuse("user-not-registered");
  if (!(await isActive(user))) await refuse("user-deactivated");
  await recordLastLogin(user);
  void recordTimezone(user);
  return account!.data;
}

/**
 * AuthService.sendPasswordResetEmail: the branded reset email through the
 * `sendCustomPasswordResetEmail` callable, with the person's name when their
 * profile can be read. Errors carry the callable's code.
 */
export async function sendResetEmail(email: string): Promise<void> {
  let displayName = "";
  try {
    const found = await firstWhere("e-mail", email.toLowerCase());
    if (found) displayName = `${found.data["first-name"] ?? ""} ${found.data["last-name"] ?? ""}`.trim();
  } catch {
    // Signed out, the profile is usually unreadable: sent without a name, as in Flutter.
  }
  await httpsCallable(functions, "sendCustomPasswordResetEmail")({ email, displayName });
}
