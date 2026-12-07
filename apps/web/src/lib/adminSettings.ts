/**
 * Admin Settings (AdminSettingsScreen + MobileClassesAccessService) — pure
 * logic. The three writes are field-for-field the Flutter ones; the mobile
 * classes switch is carried over unchanged.
 */

type Data = Record<string, unknown>;

export const ADMIN_SETTINGS_DOC = { collection: "settings", id: "admin" } as const;
export const MOBILE_CLASSES_DOC = { collection: "app_settings", id: "global" } as const;
export const MOBILE_CLASSES_FIELD = "mobile_classes_allow_all_teachers";

/** What the screen reads from settings/admin. A missing document leaves the defaults. */
export type AdminSettingsState = { notificationEmail: string; noShowNotifyAll: boolean; noShowRecipientIds: string[] };

export function adminSettingsFromDoc(data: Data | null | undefined): AdminSettingsState {
  if (!data) return { notificationEmail: "", noShowNotifyAll: true, noShowRecipientIds: [] };
  const ids = Array.isArray(data.no_show_recipient_admin_ids) ? data.no_show_recipient_admin_ids.map((v) => String(v)) : [];
  return {
    notificationEmail: typeof data.notification_email === "string" ? data.notification_email : "",
    noShowNotifyAll: data.no_show_notify_all_admins !== false,
    noShowRecipientIds: [...new Set(ids)],
  };
}

/** The screen's email check: empty is fine, otherwise this pattern. */
const EMAIL = new RegExp("^[\\w-\\.]+@([\\w-]+\\.)+[\\w-]{2,4}$");
export const INVALID_EMAIL_MESSAGE = "Please enter a valid email address";
export function notificationEmailError(value: string): string | null {
  if (value !== "" && !EMAIL.test(value)) return INVALID_EMAIL_MESSAGE;
  return null;
}

/** Save Changes: merge into settings/admin. `updated_at` is the server timestamp sentinel passed in. */
export function notificationEmailWrite<T>(email: string, serverTimestamp: T) {
  return { notification_email: email.trim(), updated_at: serverTimestamp };
}

/** Each no-show switch/checkbox change: merge into settings/admin. */
export function noShowWrite<T>(notifyAll: boolean, recipientIds: string[], serverTimestamp: T) {
  return { no_show_notify_all_admins: notifyAll, no_show_recipient_admin_ids: [...recipientIds], updated_at: serverTimestamp };
}

/** The mobile classes switch: merge into app_settings/global. */
export function mobileClassesWrite<T>(allowAll: boolean, serverTimestamp: T) {
  return { [MOBILE_CLASSES_FIELD]: allowAll, updated_at: serverTimestamp };
}

export function mobileClassesAllowAll(data: Data | null | undefined): boolean {
  return data?.[MOBILE_CLASSES_FIELD] === true;
}

export type AdminOption = { id: string; name: string };

/**
 * The no-show recipient list: users that are admins by user_type, by
 * secondary_roles, or as admin-teachers — merged by id (a later query
 * overwrites an earlier one), inactive ones skipped, sorted by lower-cased
 * name. Name = "first last" trimmed, else `e-mail`, else the id.
 */
export function adminOptions(groups: { id: string; data: Data }[][]): AdminOption[] {
  const byId = new Map<string, AdminOption>();
  for (const docs of groups) {
    for (const d of docs) {
      if (d.data.is_active === false) continue;
      const part = (v: unknown) => (v === null || v === undefined ? "" : String(v));
      let name = `${part(d.data.first_name)} ${part(d.data.last_name)}`.trim();
      if (!name) name = typeof d.data["e-mail"] === "string" ? (d.data["e-mail"] as string) : d.id;
      byId.set(d.id, { id: d.id, name });
    }
  }
  return [...byId.values()].sort((a, b) => compareCodeUnits(a.name.toLowerCase(), b.name.toLowerCase()));
}

/** Dart's String.compareTo: plain UTF-16 code unit order. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Ticking keeps insertion order, like the Dart Set. */
export function toggleRecipient(ids: string[], id: string, checked: boolean): string[] {
  if (checked) return ids.includes(id) ? ids : [...ids, id];
  return ids.filter((x) => x !== id);
}

/**
 * The Flutter web build number the screen shows as "New version": the `?v=`
 * on flutter_bootstrap.js in the Flutter page around the frame. Empty when it
 * cannot be read ("Not set").
 */
export function flutterBuildVersion(scriptSrcs: string[]): string {
  for (const src of scriptSrcs) {
    const match = /flutter_bootstrap\.js\?v=(\d+)/.exec(src);
    if (match) return match[1];
  }
  return "";
}
