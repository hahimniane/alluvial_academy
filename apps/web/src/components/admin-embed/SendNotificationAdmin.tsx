"use client";

import { collection, getDocs, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { AlertTriangle, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/admin-submissions/ui";
import { auth, db, functions } from "@/lib/firebase";
import { tr } from "@/lib/i18n";
import {
  ADMIN_NOTIFICATIONS_COLLECTION,
  ADMIN_NOTIFICATIONS_LIMIT,
  NOTIFY_ROLES,
  avatarLetter,
  capacityForecasts,
  changeRecipientType,
  composeErrors,
  filterNotifyUsers,
  forecastCard,
  forecastDetails,
  guardrailAttempts,
  guardrailCard,
  guardrailDetails,
  notifyUserFromDoc,
  recipientProblem,
  roleColor,
  roleName,
  sendPayload,
  sortNotifyUsers,
  toggleRecipient,
  type ComposeErrors,
  type ComposeState,
  type NotifyRole,
  type NotifyUser,
  type RecipientType,
  type SendResults,
} from "@/lib/adminSendNotification";
import { AccessPrompt } from "./AccessPrompt";
import { FIELD, FIELD_ERROR, SnackView, useSnack } from "./ui";
import { useEmbeddedAdmin } from "./useEmbeddedAdmin";

type Data = Record<string, unknown>;

/** Send Notification (SendNotificationScreen) inside the Flutter dashboard. */
export function SendNotificationAdmin() {
  const { access } = useEmbeddedAdmin("sendNotification");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("Send Notification")} />;
  return <SendNotification />;
}

const LABEL = "mb-2 block text-sm font-medium text-[#374151]";
const CARD = "rounded-xl bg-white p-6 shadow-[0_4px_10px_rgba(0,0,0,0.05)]";

function SendNotification() {
  const { snack, say } = useSnack();
  const [users, setUsers] = useState<NotifyUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [state, setState] = useState<ComposeState>({ recipientType: "individual", role: null, selectedIds: [] });
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sendEmail, setSendEmail] = useState(false);
  const [errors, setErrors] = useState<ComposeErrors>({});
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<{ results: SendResults; email: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    getDocs(query(collection(db, "users"), where("is_active", "==", true)))
      .then((snap) => {
        if (alive) setUsers(sortNotifyUsers(snap.docs.map((d) => notifyUserFromDoc(d.id, d.data()))));
      })
      .catch(() => {
        if (alive) say(tr("Error loading users"));
      })
      .finally(() => {
        if (alive) setLoadingUsers(false);
      });
    return () => {
      alive = false;
    };
  }, [say]);

  const shownUsers = useMemo(() => filterNotifyUsers(users, search, state.role), [users, search, state.role]);

  const setType = (next: RecipientType) => setState((s) => changeRecipientType(s, next));
  const setRole = (role: NotifyRole | null) => setState((s) => ({ ...s, role }));

  const send = async () => {
    const fieldErrors = composeErrors(state, title, body);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) return;
    const problem = recipientProblem(state);
    if (problem) {
      say(tr(problem));
      return;
    }
    setSending(true);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("User not authenticated");
      const result = await httpsCallable(functions, "sendAdminNotification")(sendPayload(state, title, body, sendEmail, user.uid));
      const data = (result.data ?? {}) as Data;
      say(typeof data.message === "string" && data.message ? data.message : tr("Notifications sent successfully"), "ok");
      if (data.results && typeof data.results === "object") setResults({ results: data.results as SendResults, email: sendEmail });
      setTitle("");
      setBody("");
      setState((s) => ({ ...s, selectedIds: [] }));
      setSendEmail(false);
    } catch {
      say(tr("Error sending notification"), "error");
    } finally {
      setSending(false);
    }
  };

  const roleOptions = NOTIFY_ROLES.map((r) => (
    <option key={r.value} value={r.value}>
      {tr(r.label)}
    </option>
  ));

  return (
    <main className="flex h-screen flex-col bg-[#F8FAFC] text-[#111827]">
      <header className="border-b border-black/10 bg-white px-4 py-4 shadow-sm">
        <h1 className="text-2xl font-bold text-[#111827]">{tr("Send Notification")}</h1>
      </header>
      <ZoomPanels />
      <div className="flex min-h-0 flex-1 gap-6 p-6">
        <form
          className={`${CARD} min-h-0 flex-[3] overflow-y-auto`}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <h2 className="text-xl font-semibold">{tr("Compose Notification")}</h2>
          <p className={`${LABEL} mt-6`}>{tr("Send To")}</p>
          <div className="divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB]" role="radiogroup" aria-label={tr("Send To")}>
            {(
              [
                ["individual", "Individual User"],
                ["role", "All Users In Role"],
                ["selected", "Selected Users"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-4 px-4 py-3 text-sm hover:bg-[#F9FAFB]">
                <input type="radio" name="recipientType" aria-label={tr(label)} className="h-4 w-4 accent-[#3B82F6]" checked={state.recipientType === value} onChange={() => setType(value)} />
                {tr(label)}
              </label>
            ))}
          </div>

          {state.recipientType === "role" ? (
            <div className="mt-4">
              <label className={LABEL} htmlFor="notify-role">
                {tr("Select Role")}
              </label>
              <select
                id="notify-role"
                value={state.role ?? ""}
                onChange={(e) => setRole((e.target.value || null) as NotifyRole | null)}
                className={`${FIELD} ${errors.role ? FIELD_ERROR : ""}`}
              >
                <option value="" disabled>
                  {tr("Choose a role")}
                </option>
                {roleOptions}
              </select>
              {errors.role ? <p className="mt-1 text-xs text-[#DC2626]">{tr(errors.role)}</p> : null}
            </div>
          ) : null}

          <label className={`${LABEL} mt-6`} htmlFor="notify-title">
            {tr("Notification Title")}
          </label>
          <input id="notify-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Enter Notification Title")} className={`${FIELD} ${errors.title ? FIELD_ERROR : ""}`} />
          {errors.title ? <p className="mt-1 text-xs text-[#DC2626]">{tr(errors.title)}</p> : null}

          <label className={`${LABEL} mt-4`} htmlFor="notify-body">
            {tr("Notification Message")}
          </label>
          <textarea id="notify-body" rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder={tr("Enter Notification Message")} className={`${FIELD} resize-y ${errors.body ? FIELD_ERROR : ""}`} />
          {errors.body ? <p className="mt-1 text-xs text-[#DC2626]">{tr(errors.body)}</p> : null}

          <label className="mt-4 flex cursor-pointer items-start gap-4 px-4 py-2">
            <input type="checkbox" aria-label={tr("Also Send As Email Notification")} className="mt-1 h-4 w-4 accent-[#3B82F6]" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
            <span>
              <span className="block text-sm">{tr("Also Send As Email Notification")}</span>
              <span className="block text-xs text-[#6B7280]">{tr("Recipients Will Receive Both Push Notification")}</span>
            </span>
          </label>

          <button type="submit" disabled={sending} className="mt-6 flex w-full items-center justify-center rounded-lg bg-[#3B82F6] py-4 text-base font-semibold text-white hover:bg-[#2563EB] disabled:opacity-60">
            {sending ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-label={tr("Sending…")} /> : tr("Send Notification")}
          </button>
        </form>

        {state.recipientType !== "role" ? (
          <section className={`${CARD} flex min-h-0 flex-[2] flex-col`}>
            <h2 className="text-lg font-semibold">{state.recipientType === "individual" ? tr("Select User") : tr("Select Users")}</h2>
            <label className="mt-4 flex items-center gap-3 rounded-lg border border-[#E5E7EB] px-3 focus-within:border-[#3B82F6]">
              <Search size={20} className="text-[#6B7280]" aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Search users...")} aria-label={tr("Search users...")} className="h-12 flex-1 bg-transparent text-sm outline-none" />
            </label>
            <select
              value={state.role ?? ""}
              onChange={(e) => setRole((e.target.value || null) as NotifyRole | null)}
              aria-label={tr("Filter By Role")}
              className="mt-3 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-3 text-sm outline-none"
            >
              <option value="">{tr("All Roles")}</option>
              {roleOptions}
            </select>
            {state.recipientType === "selected" ? (
              <p className="mt-4 rounded-md bg-[#F3F4F6] px-3 py-2 text-sm font-medium text-[#374151]">{tr("{count} users selected", { count: state.selectedIds.length })}</p>
            ) : null}
            <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
              {loadingUsers ? (
                <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
                  <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#3B82F6]" />
                </div>
              ) : (
                <ul>
                  {shownUsers.map((user) => {
                    const checked = state.recipientType === "individual" ? state.selectedIds[0] === user.id : state.selectedIds.includes(user.id);
                    return (
                      <li key={user.id}>
                        <label className="flex cursor-pointer items-center gap-4 rounded-lg px-4 py-2 hover:bg-[#F9FAFB]">
                          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: roleColor(user.userType) }} aria-hidden>
                            {avatarLetter(user)}
                          </span>
                          <span className="min-w-0 flex-1 select-text">
                            <span className="block truncate text-sm font-medium">{`${user.firstName} ${user.lastName}`.trim()}</span>
                            <span className="block truncate text-xs text-[#6B7280]">{`${user.email} • ${roleName(user.userType)}`}</span>
                          </span>
                          <input
                            type={state.recipientType === "individual" ? "radio" : "checkbox"}
                            name="recipient"
                            aria-label={`${user.firstName} ${user.lastName}`.trim() || user.email}
                            className="h-4 w-4 accent-[#3B82F6]"
                            checked={checked}
                            onChange={() => setState((s) => ({ ...s, selectedIds: toggleRecipient(s, user.id) }))}
                          />
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        ) : null}
      </div>

      {results ? (
        <Dialog
          title={tr("Notification Results")}
          onClose={() => setResults(null)}
          footer={
            <button type="button" onClick={() => setResults(null)} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-[#3B82F6] hover:bg-[#EFF6FF]">
              {tr("OK")}
            </button>
          }
        >
          <div className="space-y-0.5 px-5 py-4 text-sm text-[#1F2937]">
            <p>{tr("Total Recipients: {count}", { count: String(results.results.totalRecipients) })}</p>
            <p className="pt-2">{tr("Push Notifications")}</p>
            <p>{tr("✓ Success: {count}", { count: String(results.results.fcmSuccess) })}</p>
            <p>{tr("✗ Failed: {count}", { count: String(results.results.fcmFailed) })}</p>
            {results.email ? (
              <>
                <p className="pt-2">{tr("Email Notifications")}</p>
                <p>{tr("✓ Sent: {count}", { count: String(results.results.emailsSent ?? "null") })}</p>
                <p>{tr("✗ Failed: {count}", { count: String(results.results.emailsFailed ?? "null") })}</p>
              </>
            ) : null}
          </div>
        </Dialog>
      ) : null}
      <SnackView snack={snack} />
    </main>
  );
}

/** The two read-only Zoom panels above the form (English only, as in Flutter). */
function ZoomPanels() {
  const [docs, setDocs] = useState<Data[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [forecast, setForecast] = useState<Data | null>(null);
  const [attempt, setAttempt] = useState<Data | null>(null);

  useEffect(() => {
    const q = query(collection(db, ADMIN_NOTIFICATIONS_COLLECTION), orderBy("createdAt", "desc"), limit(ADMIN_NOTIFICATIONS_LIMIT));
    return onSnapshot(
      q,
      (snap) => {
        setFailed(false);
        setDocs(snap.docs.map((d) => d.data()));
      },
      () => setFailed(true),
    );
  }, []);

  const forecasts = capacityForecasts(docs ?? []);
  const attempts = guardrailAttempts(docs ?? []);
  const waiting = docs === null && !failed;

  return (
    <>
      {forecasts.length > 0 ? (
        <section className="mx-6 mt-4 rounded-xl border border-[#FDBA74] bg-white p-4 shadow-[0_4px_10px_rgba(0,0,0,0.04)]">
          <div className="flex items-center gap-2">
            <AlertTriangle size={22} className="text-[#EA580C]" aria-hidden />
            <h2 className="flex-1 text-base font-bold">Zoom schedule risks</h2>
          </div>
          <p className="mt-1 text-xs text-[#6B7280]">Daily hub forecast found future classes that need review.</p>
          <div className="mt-3 flex gap-3 overflow-x-auto">
            {forecasts.map((data, index) => {
              const card = forecastCard(data);
              return (
                <button key={index} type="button" onClick={() => setForecast(data)} className="h-[98px] w-[340px] shrink-0 rounded-lg bg-[#FFF7ED] p-3 text-left hover:bg-[#FFEDD5]">
                  <p className="truncate text-[13px] font-bold text-[#9A3412]">{card.title}</p>
                  <p className="mt-1 truncate text-xs text-[#374151]">{card.through}</p>
                  <p className="mt-1 line-clamp-2 text-[11px] text-[#6B7280]">{card.body}</p>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      <section className="mx-6 mt-4 rounded-xl border border-[#FCA5A5] bg-white p-4 shadow-[0_4px_10px_rgba(0,0,0,0.04)]">
        <div className="flex items-center gap-2">
          <AlertTriangle size={22} className="text-[#DC2626]" aria-hidden />
          <h2 className="flex-1 text-base font-bold">Blocked Zoom shift attempts</h2>
          {waiting ? <span className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-[#DBEAFE] border-t-[#3B82F6]" role="status" /> : null}
        </div>
        <p className="mt-1 text-xs text-[#6B7280]">Review unsafe class attempts that were blocked before saving.</p>
        <div className="mt-3">
          {failed ? (
            <p className="text-[13px] text-[#DC2626]">Could not load blocked Zoom shift attempts.</p>
          ) : attempts.length === 0 ? (
            <p className="text-[13px] text-[#6B7280]">{waiting ? "Loading blocked attempts..." : "No blocked Zoom shift attempts yet."}</p>
          ) : (
            <div className="flex gap-3 overflow-x-auto">
              {attempts.map((data, index) => {
                const card = guardrailCard(data);
                return (
                  <button key={index} type="button" onClick={() => setAttempt(data)} className="flex h-[92px] w-[300px] shrink-0 flex-col rounded-lg bg-[#FEF2F2] p-3 text-left hover:bg-[#FEE2E2]">
                    <p className="w-full truncate text-[13px] font-bold text-[#991B1B]">{card.className}</p>
                    <p className="mt-1 w-full truncate text-xs text-[#374151]">{`${card.teacher} • ${card.actor}`}</p>
                    <span className="flex-1" />
                    <p className="text-[11px] text-[#6B7280]">{card.when}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {attempt ? <AttemptDialog data={attempt} onClose={() => setAttempt(null)} /> : null}
      {forecast ? <ForecastDialog data={forecast} onClose={() => setForecast(null)} /> : null}
    </>
  );
}

function CloseFooter({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-[#3B82F6] hover:bg-[#EFF6FF]">
      {tr("Close")}
    </button>
  );
}

function AttemptDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const d = guardrailDetails(data);
  return (
    <Dialog title="Blocked Zoom shift attempt" onClose={onClose} width="max-w-[680px]" footer={<CloseFooter onClose={onClose} />}>
      <div className="select-text whitespace-pre-wrap px-5 py-4 text-sm text-[#1F2937]">
        <p>Attempted by: {d.attemptedBy}</p>
        <p>Email: {d.email}</p>
        <p>Operation: {d.operation}</p>
        <p>When: {d.when}</p>
        <p className="mt-3 font-bold">Warning shown</p>
        <p>{d.warning}</p>
        <p className="mt-3 font-bold">Entered shift information</p>
        <div className="mt-2 space-y-1.5">
          {d.entries.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

function ForecastDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const d = forecastDetails(data);
  return (
    <Dialog title="Zoom schedule risk forecast" onClose={onClose} width="max-w-[740px]" footer={<CloseFooter onClose={onClose} />}>
      <div className="select-text whitespace-pre-wrap px-5 py-4 text-sm text-[#1F2937]">
        <p>When: {d.when}</p>
        <p>Horizon: {d.horizon}</p>
        <p>Problem count: {d.problemCount}</p>
        <p className="mt-3 font-bold">Summary</p>
        <p>{d.summary}</p>
        <p className="mt-3 font-bold">Problems</p>
        <div className="mt-2 space-y-3">
          {d.problems.length === 0 ? <p>No problem details available.</p> : d.problems.map((line, index) => <p key={index}>{line}</p>)}
        </div>
      </div>
    </Dialog>
  );
}
