import type { User } from "firebase/auth";
import { collection, doc, getDoc, getDocs, limit, query, where } from "firebase/firestore";
import { ADMIN_SHELL_DOC, adminShellAllows, isAdminRole } from "@/lib/adminShell";
import { db } from "@/lib/firebase";
import { teacherUsesWebConsole } from "@/lib/teacherCutover";
import { activeRoleOf } from "@/lib/roles";
import { parentUsesWebAreaSafe, storedActiveRole } from "@/lib/parentCutover";

type UserRecord = Record<string, unknown>;

export async function isCurrentUserAdmin(user: User) {
  const data = await getUserRecord(user);
  if (!data) return false;
  const roles = availableRoles(data);
  return roles.has("admin") || roles.has("super_admin");
}

export async function isCurrentUserTeacher(user: User) {
  const data = await getUserRecord(user);
  if (!data) return false;
  return availableRoles(data).has("teacher");
}

export async function isCurrentUserStudent(user: User) {
  const data = await getUserRecord(user);
  if (!data) return false;
  return availableRoles(data).has("student");
}

/**
 * Adult students pay their own tuition, so they get the Finance section a
 * parent would. Minors never see it — their parent handles billing.
 */
export function isAdultStudentRecord(data: UserRecord | null) {
  return data?.is_adult_student === true;
}

export async function dashboardPathForUser(user: User) {
  const data = await getUserRecord(user);
  if (!data) return "/app/";
  const roles = availableRoles(data);
  // A parent opening as parent goes to the parent area once
  // settings/parent_web_cutover names them. "Opening as parent" is the role the
  // Flutter app would open with — its switcher's saved role when the account
  // still holds it, otherwise user_type — so a parent who is also a student
  // lands where Flutter would have put them. Until the switch names a parent
  // this branch never fires and they keep today's route.
  if (
    roles.has("parent") &&
    activeRoleOf(data, storedActiveRole()) === "parent" &&
    (await parentUsesWebAreaSafe(user.uid))
  ) {
    return "/parent/";
  }
  // An admin opening as admin goes to the console once
  // settings/admin_shell_web_cutover names them; in teacher mode they use the
  // Flutter dashboard at /app/.
  if (isAdminRole(activeRoleOf(data, storedActiveRole())) && (await usesAdminConsole(user.uid))) return "/admin/";
  // Students and teachers use the ported Next.js dashboards. Everyone else
  // stays on the Flutter app at /app/ — they are already
  // authenticated by the time this runs, so /app/ (not its login) is correct.
  // A student who is also an admin is routed to Flutter with that role.
  const studentOnly =
    roles.has("student") &&
    !roles.has("admin") &&
    !roles.has("super_admin") &&
    !roles.has("teacher");
  if (studentOnly) return "/student/";
  // A teacher who is not also an admin belongs on the teacher console whenever
  // the cutover says so, so signing back in never returns them to the Flutter
  // dashboard they were moved off.
  const teacherOnly = roles.has("teacher") && !roles.has("admin") && !roles.has("super_admin");
  if (teacherOnly && (await teacherUsesWebConsole(user.uid))) return "/teacher/";
  return "/app/";
}

/** Never throws: an unreadable switch means "not moved". */
async function usesAdminConsole(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, "settings", ADMIN_SHELL_DOC));
    return adminShellAllows(snap.exists() ? snap.data() : null, uid);
  } catch {
    return false;
  }
}

export async function getCurrentUserRecord(user: User): Promise<UserRecord | null> {
  return getUserRecord(user);
}

export function rolesForUserRecord(data: UserRecord) {
  return availableRoles(data);
}

async function getUserRecord(user: User): Promise<UserRecord | null> {
  const byUid = await getDoc(doc(db, "users", user.uid));
  if (byUid.exists()) return byUid.data() as UserRecord;

  const email = user.email?.trim().toLowerCase();
  if (email) {
    const byEmailId = await getDoc(doc(db, "users", email));
    if (byEmailId.exists()) return byEmailId.data() as UserRecord;

    for (const field of ["email", "e-mail"]) {
      const snap = await getDocs(query(collection(db, "users"), where(field, "==", email), limit(1)));
      if (!snap.empty) return snap.docs[0].data() as UserRecord;
    }
  }

  if (user.phoneNumber) {
    const snap = await getDocs(query(collection(db, "users"), where("phone_number", "==", user.phoneNumber), limit(1)));
    if (!snap.empty) return snap.docs[0].data() as UserRecord;
  }

  return null;
}

function availableRoles(data: UserRecord) {
  const roles = new Set<string>();
  const primaryRole = stringValue(data.user_type).toLowerCase();
  if (primaryRole) roles.add(primaryRole);
  if (primaryRole === "admin" || primaryRole === "super_admin") roles.add("teacher");
  if (primaryRole === "teacher" && data.is_admin_teacher === true) roles.add("admin");
  if (Array.isArray(data.secondary_roles)) {
    data.secondary_roles.forEach((role) => {
      const normalized = stringValue(role).toLowerCase();
      if (normalized) roles.add(normalized);
    });
  }
  return roles;
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}
