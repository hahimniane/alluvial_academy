"use client";

import { collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { BellRing, Settings, TabletSmartphone, UserCog } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { db } from "@/lib/firebase";
import { tr } from "@/lib/i18n";
import {
  ADMIN_SETTINGS_DOC,
  MOBILE_CLASSES_DOC,
  adminOptions,
  adminSettingsFromDoc,
  flutterBuildVersion,
  mobileClassesAllowAll,
  mobileClassesWrite,
  noShowWrite,
  notificationEmailError,
  notificationEmailWrite,
  toggleRecipient,
  type AdminOption,
} from "@/lib/adminSettings";
import { AccessPrompt } from "../AccessPrompt";
import { openFlutterScreen } from "../flutterBridge";
import { MaterialSwitch, Spinner } from "../quiz/ui";
import { SnackView, useSnack } from "../ui";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";

/**
 * Settings (AdminSettingsScreen) inside the Flutter dashboard. Texts the
 * Flutter screen hard-codes in English stay English here; "Manage teachers"
 * opens the Flutter screen full screen, as it did.
 */
export function AdminSettingsAdmin() {
  const { access } = useEmbeddedAdmin("settings");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("Admin Settings")} />;
  return <AdminSettings />;
}

const adminRef = () => doc(db, ADMIN_SETTINGS_DOC.collection, ADMIN_SETTINGS_DOC.id);

function readFlutterVersion(): string {
  try {
    const parentDoc = window.parent && window.parent !== window ? window.parent.document : null;
    if (!parentDoc) return "";
    return flutterBuildVersion(Array.from(parentDoc.querySelectorAll("script[src]")).map((s) => (s as HTMLScriptElement).src));
  } catch {
    return "";
  }
}

function AdminSettings() {
  const { snack, say } = useSnack();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notifyAll, setNotifyAll] = useState(true);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [admins, setAdmins] = useState<AdminOption[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState(false);
  const [savingNoShow, setSavingNoShow] = useState(false);
  const [version, setVersion] = useState("");
  const adminsRequested = useRef(false);

  const ensureAdminsLoaded = async () => {
    if (adminsRequested.current) return;
    adminsRequested.current = true;
    setLoadingAdmins(true);
    try {
      const users = collection(db, "users");
      const snaps = await Promise.all([
        getDocs(query(users, where("user_type", "==", "admin"))),
        getDocs(query(users, where("secondary_roles", "array-contains", "admin"))),
        getDocs(query(users, where("is_admin_teacher", "==", true))),
      ]);
      const list = adminOptions(snaps.map((s) => s.docs.map((d) => ({ id: d.id, data: d.data() }))));
      setAdmins(list);
      // An empty answer lets a later switch-off try again, as in Flutter.
      if (list.length === 0) adminsRequested.current = false;
    } catch {
      adminsRequested.current = false;
    } finally {
      setLoadingAdmins(false);
    }
  };

  useEffect(() => {
    setVersion(readFlutterVersion());
    let mounted = true;
    (async () => {
      try {
        const snap = await getDoc(adminRef());
        const state = adminSettingsFromDoc(snap.exists() ? snap.data() : null);
        if (!mounted) return;
        setEmail(state.notificationEmail);
        setNotifyAll(state.noShowNotifyAll);
        setRecipients(state.noShowRecipientIds);
        if (!state.noShowNotifyAll) await ensureAdminsLoaded();
      } catch {
        if (mounted) say(tr("Error Loading Settings E"));
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
    // Runs once, like initState.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveSettings = async () => {
    const problem = notificationEmailError(email);
    setEmailError(problem);
    if (problem) return;
    setSaving(true);
    try {
      await setDoc(adminRef(), notificationEmailWrite(email, serverTimestamp()), { merge: true });
      say(tr("Settings Saved Successfully"), "ok");
    } catch {
      say(tr("Error Saving Settings E"), "error");
    } finally {
      setSaving(false);
    }
  };

  const saveNoShow = async (nextNotifyAll: boolean, nextRecipients: string[]) => {
    if (savingNoShow) return;
    setSavingNoShow(true);
    try {
      await setDoc(adminRef(), noShowWrite(nextNotifyAll, nextRecipients, serverTimestamp()), { merge: true });
    } catch {
      say(tr("Error Saving Settings E"), "error");
    } finally {
      setSavingNoShow(false);
    }
  };

  return (
    <main className="flex h-screen flex-col bg-white text-[#111827]">
      <header className="flex items-center gap-4 border-b border-[#EEEEEE] bg-white p-6">
        <Settings size={32} className="shrink-0 text-[#6B7280]" aria-hidden />
        <div>
          <h1 className="text-2xl font-bold text-[#111827]">{tr("Admin Settings")}</h1>
          <p className="text-sm text-[#6B7280]">{tr("Configure Application Settings")}</p>
        </div>
      </header>
      <section className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
            <Spinner size={36} className="border-[4px] border-[#0386FF]" />
          </div>
        ) : (
          <div className="p-6">
            <SectionTitle>Notification Settings</SectionTitle>
            <div className="mt-4">
              <label htmlFor="notification-email" className="text-sm font-medium text-[#374151]">
                {tr("Notification Email")}
              </label>
              <input
                id="notification-email"
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@example.com"
                aria-invalid={emailError !== null}
                aria-describedby="notification-email-help"
                className={`mt-2 block h-14 w-full rounded-lg border bg-white px-3 text-base outline-none focus:border-2 ${emailError ? "border-[#B3261E] focus:border-[#B3261E]" : "border-[#D1D5DB] focus:border-[#0386FF]"}`}
              />
              <p id="notification-email-help" className={`mt-1 px-3 text-xs ${emailError ? "text-[#B3261E]" : "text-[#49454F]"}`} role={emailError ? "alert" : undefined}>
                {emailError ?? tr("This Email Will Receive Notifications For")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void saveSettings()}
              disabled={saving}
              className="mt-8 flex h-[52px] w-[200px] items-center justify-center rounded-lg bg-[#0386FF] font-semibold text-white shadow-sm disabled:bg-[#1D1B20]/10 disabled:text-[#1D1B20]/40"
            >
              {saving ? <Spinner size={20} className="border-white" /> : tr("Save Changes")}
            </button>

            <div className="mt-12">
              <SectionTitle>{tr("No-Show Alert Recipients")}</SectionTitle>
            </div>
            <div className="mt-4 rounded-xl border border-[#EEEEEE] bg-white p-4">
              <div className="flex items-center gap-3">
                <IconBadge color="#F59E0B">
                  <BellRing size={18} />
                </IconBadge>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold text-[#111827]">{tr("Notify all administrators")}</p>
                  <p className="mt-1 text-[13px] text-[#6B7280]">{tr("Turn off to choose which administrators receive no-show alerts.")}</p>
                </div>
                <MaterialSwitch
                  checked={notifyAll}
                  disabled={savingNoShow}
                  label={tr("Notify all administrators")}
                  onChange={(value) => {
                    setNotifyAll(value);
                    if (!value) void ensureAdminsLoaded();
                    void saveNoShow(value, recipients);
                  }}
                />
              </div>
              {!notifyAll ? (
                <>
                  <div className="mt-3">
                    {loadingAdmins ? (
                      <div className="grid place-items-center p-4">
                        <Spinner size={20} className="border-[#0386FF]" />
                      </div>
                    ) : admins.length === 0 ? (
                      <p className="p-2 text-[13px] text-[#6B7280]">{tr("No administrators found")}</p>
                    ) : (
                      <ul className="max-h-[260px] overflow-y-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
                        {admins.map((a) => (
                          <li key={a.id}>
                            <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5">
                              <input
                                type="checkbox"
                                checked={recipients.includes(a.id)}
                                disabled={savingNoShow}
                                onChange={(e) => {
                                  const next = toggleRecipient(recipients, a.id, e.target.checked);
                                  setRecipients(next);
                                  void saveNoShow(notifyAll, next);
                                }}
                                className="h-[18px] w-[18px] accent-[#0386FF]"
                              />
                              <span className="text-[13px] text-[#1E293B]">{a.name}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {recipients.length === 0 ? (
                    <p className="mt-2 text-xs font-semibold text-[#DC2626]">
                      {tr("No administrators selected — all administrators will still be notified until you select at least one.")}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>

            <div className="mt-12">
              <SectionTitle>Mobile Classes</SectionTitle>
            </div>
            <div className="mt-4">
              <MobileClassesCard say={say} />
            </div>

            <div className="mt-12">
              <SectionTitle>About</SectionTitle>
            </div>
            <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="flex items-start text-[13px]">
                <span className="w-[110px] shrink-0 font-semibold text-[#111827]">New version</span>
                <span className="flex-1 text-[#374151]">{version.trim() || "Not set"}</span>
              </div>
            </div>
          </div>
        )}
      </section>
      <SnackView snack={snack} />
    </main>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-lg font-semibold text-[#111827]">{children}</h2>;
}

function IconBadge({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px]" style={{ color, backgroundColor: `${color}1F` }}>
      {children}
    </span>
  );
}

/** "Allow teachers to teach from mobile": app_settings/global, live, unchanged from Flutter. */
function MobileClassesCard({ say }: { say: (text: string, tone?: "plain" | "ok" | "error") => void }) {
  const [allowAll, setAllowAll] = useState<boolean | null>(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    return onSnapshot(
      doc(db, MOBILE_CLASSES_DOC.collection, MOBILE_CLASSES_DOC.id),
      (snap) => setAllowAll(mobileClassesAllowAll(snap.exists() ? snap.data() : null)),
      () => setAllowAll((prev) => prev ?? false),
    );
  }, []);

  const loading = allowAll === null;
  const enabled = allowAll === true;

  const setAllow = async (next: boolean) => {
    if (updating) return;
    setUpdating(true);
    try {
      await setDoc(doc(db, MOBILE_CLASSES_DOC.collection, MOBILE_CLASSES_DOC.id), mobileClassesWrite(next, serverTimestamp()), { merge: true });
      say(next ? "All teachers can now teach from the mobile app." : "Mobile app classes are now restricted to selected teachers.", "ok");
    } catch (e) {
      say(`Failed to update mobile classes setting: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#EEEEEE] bg-white p-4">
      <div className="flex items-center gap-3">
        <IconBadge color="#0EA5E9">
          <TabletSmartphone size={18} />
        </IconBadge>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold text-[#111827]">Allow teachers to teach from mobile</p>
          <p className="mt-1 text-[13px] text-[#6B7280]">Enable for all teachers, or restrict to selected teachers.</p>
        </div>
        <MaterialSwitch checked={enabled} disabled={loading || updating} label="Allow teachers to teach from mobile" onChange={(v) => void setAllow(v)} />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => openFlutterScreen("mobileClassesAccess")}
          className="inline-flex items-center gap-2 rounded-[10px] border border-[#0386FF] px-4 py-3 text-sm font-semibold text-[#0386FF] hover:bg-[#0386FF]/5"
        >
          <UserCog size={18} aria-hidden />
          Manage teachers
        </button>
        <p className="min-w-0 flex-1 text-xs text-[#6B7280]">{enabled ? "Currently enabled for all teachers." : "Currently enabled only for selected teachers."}</p>
      </div>
    </div>
  );
}
