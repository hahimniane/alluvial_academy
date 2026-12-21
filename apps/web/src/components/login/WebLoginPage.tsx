"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { Badge, ChevronDown, Eye, EyeOff, Globe, GraduationCap, LockKeyhole, Mail, Smartphone } from "lucide-react";
import { auth, db, ensureAuthPersistence, requireAuth } from "@/lib/firebase";
import { applyLocale } from "@/lib/localeStore";
import { completeSignIn, sendResetEmail } from "@/lib/loginFlow";
import { dashboardPathForUser } from "@/lib/userRoles";
import {
  FLUTTER_LOGIN_PARAM,
  LOGIN_SWITCH_DOC,
  NARROW_QUERY,
  errorCode,
  flutterLoginHref,
  googleErrorKey,
  initialLoginLang,
  loginSwitchAllows,
  loginText,
  looksLikeEmail,
  resetErrorKey,
  safeNext,
  signInErrorKey,
  studentIdEmail,
  type LoginKey,
  type LoginLang,
} from "@/lib/webLogin";

import "./web-login.css";

const LOGO = "/assets/Alluwal_Education_Hub_Logo.png";
const FLUTTER_LANG_KEY = "flutter.language_code";

type Stage = "deciding" | "form" | "leaving" | "signedIn" | "fallback";
type Dialog = { tone: "error" | "success"; title: string; body: string } | null;
type Toast = { tone: "error" | "success"; text: string } | null;

function readQuery() {
  const q = new URLSearchParams(window.location.search);
  return { next: safeNext(q.get("next")), preview: q.get("preview") === "1" };
}

/** Where a signed-in person goes: back to their class link, else their dashboard. */
async function destinationFor(user: User, next: string | null) {
  return next ?? (await dashboardPathForUser(user).catch(() => "/app/"));
}

/** The Flutter sign-in, for when this page is switched off (the class link is kept). */
function flutterFallback(next: string | null) {
  return next ? `${next}&${FLUTTER_LOGIN_PARAM}=1` : flutterLoginHref();
}

async function switchAllows(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, "settings", LOGIN_SWITCH_DOC));
    return loginSwitchAllows(snap.data());
  } catch {
    return false;
  }
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(NARROW_QUERY);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** True while the on-screen keyboard takes a large part of the window (Flutter hides the logo then). */
function useKeyboardUp() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const on = () => setUp(window.innerHeight - vv.height > 150);
    vv.addEventListener("resize", on);
    return () => vv.removeEventListener("resize", on);
  }, []);
  return up;
}

/**
 * `fallback` marks the /student/login/ and /teacher/login/ addresses. There, a
 * visitor who is already signed in chooses between their dashboard and signing
 * out (parents open the student address for a child on a shared computer), and
 * `fallback` is shown instead of the Flutter sign-in when the switch is off.
 */
export function WebLoginPage({ fallback }: { fallback?: React.ReactNode }) {
  const [stage, setStage] = useState<Stage>("deciding");
  const [account, setAccount] = useState<{ email: string; path: string } | null>(null);
  const hasFallback = !!fallback;
  const [lang, setLang] = useState<LoginLang>("en");
  const narrow = useNarrow();
  const keyboardUp = useKeyboardUp();
  const nextRef = useRef<string | null>(null);
  const signingIn = useRef(false);

  const t = useCallback((key: LoginKey, vars?: Record<string, string>) => loginText(lang, key, vars), [lang]);

  useEffect(() => {
    let saved: string | null = null;
    let site: string | null = null;
    try {
      saved = localStorage.getItem(FLUTTER_LANG_KEY);
      site = localStorage.getItem("student-locale");
    } catch {}
    setLang(initialLoginLang(saved, site, navigator.language));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const { next, preview } = readQuery();
    nextRef.current = next;
    let decided = false;
    const allowed = hasFallback ? (preview ? Promise.resolve(true) : switchAllows()) : null;
    const stop = onAuthStateChanged(requireAuth(), async (user) => {
      if (signingIn.current) return;
      if (allowed) {
        if (!(await allowed)) return setStage("fallback");
        if (!user) return setStage("form");
        const path = await destinationFor(user, next);
        if (requireAuth().currentUser?.uid !== user.uid || signingIn.current) return;
        setAccount({ email: user.email ?? user.phoneNumber ?? "", path });
        return setStage("signedIn");
      }
      if (user) {
        // Already signed in: Flutter shows the dashboard instead of the form.
        decided = true;
        setStage("leaving");
        window.location.replace(await destinationFor(user, next));
        return;
      }
      if (decided) {
        setStage("form");
        return;
      }
      decided = true;
      if (preview || (await switchAllows())) setStage("form");
      else {
        setStage("leaving");
        window.location.replace(flutterFallback(next));
      }
    });
    return stop;
  }, [hasFallback]);

  function chooseLang(next: LoginLang) {
    setLang(next);
    try {
      localStorage.setItem(FLUTTER_LANG_KEY, JSON.stringify(next));
    } catch {}
    applyLocale(next);
  }

  /** Signed in with Firebase: run Flutter's checks, then leave. Throws the refusal. */
  async function finish(user: User) {
    await completeSignIn(user);
    setStage("leaving");
    window.location.replace(await destinationFor(user, nextRef.current));
  }

  if (stage === "fallback") return <>{fallback}</>;

  if (stage === "signedIn" && account) {
    return (
      <div className="web-login">
        <main className="flex min-h-[100dvh] items-center justify-center bg-[#F8FAFC] p-5">
          <div className="w-full max-w-[450px] rounded-2xl bg-white p-5 shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
            <div className="flex justify-end">
              <LanguageSwitcher t={t} lang={lang} chooseLang={chooseLang} />
            </div>
            <div className="mx-auto flex h-[120px] w-[120px] items-center justify-center overflow-hidden rounded-[20px] bg-[#F8FAFC] shadow-[0_6px_20px_rgba(0,0,0,0.08)]">
              <img src={LOGO} alt="Alluwal Education Hub" className="h-full w-full object-contain" />
            </div>
            <h1 className="mt-6 break-words text-center text-base font-semibold text-[#111827]">{t("signedInAs", { email: account.email })}</h1>
            <a href={account.path} className="mt-6 flex min-h-12 items-center justify-center rounded-xl bg-[#0386FF] text-base font-bold text-white transition hover:bg-[#0276DF]">
              {t("openDashboard")}
            </a>
            <button
              type="button"
              onClick={() => void signOut(requireAuth())}
              className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl border border-[#D1D5DB] bg-white text-base font-medium text-[#374151] transition hover:bg-[#F9FAFB]"
            >
              {t("signOut")}
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (stage !== "form") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC]" aria-busy="true">
        <div className="flex h-[120px] w-[120px] items-center justify-center overflow-hidden rounded-2xl bg-white shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
          <img src={LOGO} alt="Alluwal Education Hub" className="h-full w-full object-contain" />
        </div>
        <span className="mt-6 h-9 w-9 animate-spin rounded-full border-4 border-[#0386FF] border-t-transparent" role="status" aria-label={t("loading")} />
        <p className="mt-4 text-base text-[#6B7280]">{t("loading")}</p>
      </main>
    );
  }

  const props = { t, lang, chooseLang, finish, signingIn };
  return <div className="web-login">{narrow ? <NarrowLogin {...props} keyboardUp={keyboardUp} /> : <WideLogin {...props} />}</div>;
}

type FormProps = {
  t: (key: LoginKey, vars?: Record<string, string>) => string;
  lang: LoginLang;
  chooseLang: (l: LoginLang) => void;
  finish: (user: User) => Promise<void>;
  signingIn: React.MutableRefObject<boolean>;
};

async function passwordSignIn(email: string, password: string, props: FormProps) {
  props.signingIn.current = true;
  try {
    await ensureAuthPersistence();
    const { user } = await signInWithEmailAndPassword(requireAuth(), email, password);
    await props.finish(user);
  } catch (error) {
    props.signingIn.current = false;
    throw error;
  }
}

/* ---------------- wide layout (EmployeeHubApp) ---------------- */

function WideLogin(props: FormProps) {
  const { t } = props;
  const [studentId, setStudentId] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);

  const fail = (key: LoginKey) => setDialog({ tone: "error", title: t("error"), body: t(key) });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const value = identifier.trim();
    try {
      await passwordSignIn(studentId ? studentIdEmail(value) : value, password, props);
    } catch (error) {
      fail(signInErrorKey(errorCode(error), { narrow: false, studentId }));
      setBusy(false);
    }
  }

  async function forgot() {
    const email = identifier.trim();
    if (!email) return fail("enterEmailFirst");
    if (!looksLikeEmail(email)) return fail("invalidEmailFormat");
    try {
      await sendResetEmail(email);
      setDialog({ tone: "success", title: t("resetTitle"), body: t("resetBody", { email }) });
    } catch (error) {
      fail(resetErrorKey(errorCode(error)));
    }
  }

  async function google() {
    if (busy) return;
    setBusy(true);
    props.signingIn.current = true;
    try {
      await ensureAuthPersistence();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const { user } = await signInWithPopup(requireAuth(), provider);
      await props.finish(user);
    } catch (error) {
      props.signingIn.current = false;
      const key = googleErrorKey(errorCode(error));
      if (key) fail(key);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center overflow-y-auto bg-[#F8FAFC]">
      <div className="m-6 w-full max-w-[450px] rounded-2xl bg-white p-5 shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
        <div className="flex justify-end">
          <LanguageSwitcher {...props} />
        </div>
        <div className="flex flex-col items-center">
          <div className="flex h-[170px] w-[170px] items-center justify-center overflow-hidden rounded-[20px] bg-[#F8FAFC] shadow-[0_6px_20px_rgba(0,0,0,0.08)]">
            <img src={LOGO} alt="Alluwal Education Hub" className="h-full w-full object-contain" />
          </div>
          <h1 className="mt-6 text-xl font-bold text-[#111827]">{t("welcomeBack")}</h1>
          <p className="mt-2 text-base text-[#6B7280]">{t("pleaseSignIn")}</p>
        </div>
        <form onSubmit={onSubmit} className="mt-5 grid">
          <label className="flex items-center gap-2 text-sm font-medium text-[#374151]">
            <button
              type="button"
              role="switch"
              aria-checked={studentId}
              onClick={() => {
                setStudentId(!studentId);
                setIdentifier("");
              }}
              className={`flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 px-[2px] transition ${studentId ? "border-[#0386FF] bg-[#0386FF]" : "border-[#79747E] bg-[#E7E0EC]"}`}
            >
              <span className={`rounded-full transition-all ${studentId ? "ml-[20px] h-6 w-6 bg-white" : "ml-[4px] h-4 w-4 bg-[#79747E]"}`} />
            </button>
            {t("useStudentId")}
          </label>
          <Field className="mt-[14px]" label={studentId ? t("studentId") : t("email")}>
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              type="text"
              inputMode={studentId ? "text" : "email"}
              autoComplete={studentId ? "username" : "email"}
              placeholder={studentId ? t("enterStudentId") : t("enterEmail")}
              className="min-w-0 flex-1 bg-transparent text-base text-[#111827] outline-none placeholder:text-[#9CA3AF]"
            />
          </Field>
          <Field className="mt-4" label={t("password")}>
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={show ? "text" : "password"}
              autoComplete="current-password"
              placeholder={t("enterPassword")}
              className="min-w-0 flex-1 bg-transparent text-base text-[#111827] outline-none placeholder:text-[#9CA3AF]"
            />
            <EyeButton show={show} setShow={setShow} t={t} />
          </Field>
          <button type="button" onClick={forgot} className="mt-3 justify-self-end text-sm font-medium text-[#0386FF] hover:underline">
            {t("forgotPassword")}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="mt-4 min-h-12 rounded-xl bg-[#0386FF] text-base font-bold text-white transition hover:bg-[#0276DF] disabled:cursor-wait disabled:opacity-80"
          >
            {t("signIn")}
          </button>
          <div className="my-5 flex items-center gap-4">
            <span className="h-px flex-1 bg-[#E5E7EB]" />
            <span className="text-sm text-[#6B7280]">{t("or")}</span>
            <span className="h-px flex-1 bg-[#E5E7EB]" />
          </div>
          <button
            type="button"
            onClick={google}
            disabled={busy}
            className="flex min-h-12 items-center justify-center gap-3 rounded-xl border border-[#D1D5DB] bg-white text-base font-medium text-[#374151] transition hover:bg-[#F9FAFB] disabled:cursor-wait disabled:opacity-80"
          >
            <GoogleLogo />
            {t("continueWithGoogle")}
          </button>
        </form>
      </div>
      {dialog ? <MessageDialog dialog={dialog} okay={t("okay")} close={() => setDialog(null)} /> : null}
    </main>
  );
}

/* ---------------- narrow layout (MobileLoginScreen) ---------------- */

function NarrowLogin(props: FormProps & { keyboardUp: boolean }) {
  const { t } = props;
  const [studentId, setStudentId] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ id?: LoginKey; pw?: LoginKey }>({});
  const [toast, setToast] = useState<Toast>(null);
  const [resetOpen, setResetOpen] = useState(false);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const switchMode = (next: boolean) => {
    setStudentId(next);
    setIdentifier("");
    setErrors({});
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const value = identifier.trim();
    const next: typeof errors = {};
    if (!value) next.id = "fieldRequired";
    else if (!studentId && !value.includes("@")) next.id = "invalidEmail";
    if (!password) next.pw = "passwordRequired";
    setErrors(next);
    if (next.id || next.pw) return;
    setBusy(true);
    try {
      await passwordSignIn(studentId ? studentIdEmail(value) : value, password, props);
    } catch (error) {
      setToast({ tone: "error", text: t(signInErrorKey(errorCode(error), { narrow: true, studentId })) });
      setBusy(false);
    }
  }

  function signUp() {
    // Not "noopener": with it the browser always returns null, so a blocked window could not be told apart.
    const opened = window.open("/enroll/", "_blank");
    if (opened) opened.opener = null;
    else setToast({ tone: "error", text: t("signUpOpenError") });
  }

  return (
    <main className="min-h-[100dvh] bg-[#F8FAFC] px-5">
      <div className="mx-auto flex min-h-[100dvh] max-w-[480px] flex-col justify-center py-4">
        <div className="flex justify-end">
          <LanguageSwitcher {...props} />
        </div>
        {props.keyboardUp ? null : (
          <div className="mx-auto flex h-9 w-9 items-center justify-center overflow-hidden rounded-[10px] bg-white shadow-[0_1px_8px_rgba(3,134,255,0.1)]">
            <img src={LOGO} alt="Alluwal Education Hub" className="h-full w-full object-contain" />
          </div>
        )}
        <h1 className="mt-3 text-center text-xl font-bold text-[#111827]">{t("welcomeBack")}</h1>
        <p className="mt-1 text-center text-sm text-[#6B7280]">{t("signInContinue")}</p>

        <form onSubmit={onSubmit} noValidate className="mt-5 grid rounded-[24px] bg-white p-5 shadow-[0_8px_24px_rgba(0,0,0,0.05)]">
          <div className="grid grid-cols-2 rounded-xl bg-[#F3F4F6] p-[3px]" role="tablist">
            {[false, true].map((mode) => (
              <button
                key={String(mode)}
                type="button"
                role="tab"
                aria-selected={studentId === mode}
                onClick={() => switchMode(mode)}
                className={`rounded-lg py-2 text-xs font-semibold transition ${studentId === mode ? "bg-white text-[#111827] shadow-sm" : "text-[#6B7280]"}`}
              >
                {mode ? t("studentId") : t("email")}
              </button>
            ))}
          </div>
          <Field
            className="mt-4"
            label={studentId ? t("studentId") : t("email")}
            icon={studentId ? <Badge size={20} /> : <Mail size={20} />}
            error={errors.id ? t(errors.id) : undefined}
          >
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              type="text"
              inputMode={studentId ? "text" : "email"}
              autoCapitalize="none"
              autoComplete={studentId ? "username" : "email"}
              placeholder={studentId ? t("enterStudentId") : t("enterEmail")}
              className="min-w-0 flex-1 bg-transparent text-base text-[#111827] outline-none placeholder:text-[#9CA3AF]"
            />
          </Field>
          <Field className="mt-4" label={t("password")} icon={<LockKeyhole size={20} />} error={errors.pw ? t(errors.pw) : undefined}>
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={show ? "text" : "password"}
              autoComplete="current-password"
              placeholder={t("enterPassword")}
              className="min-w-0 flex-1 bg-transparent text-base text-[#111827] outline-none placeholder:text-[#9CA3AF]"
            />
            <EyeButton show={show} setShow={setShow} t={t} />
          </Field>
          <button type="button" disabled={busy} onClick={() => setResetOpen(true)} className="mt-2 justify-self-end py-1 text-xs font-semibold text-[#0386FF]">
            {t("forgotPassword")}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="mt-3 flex min-h-12 items-center justify-center rounded-xl bg-[#0386FF] text-base font-bold text-white disabled:opacity-80"
          >
            {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" role="status" aria-label={t("loading")} /> : t("signIn")}
          </button>
          <a
            href={flutterLoginHref("/phone-login")}
            aria-disabled={busy}
            className={`mt-3 flex min-h-12 items-center justify-center gap-3 rounded-xl border border-[#E5E7EB] bg-white text-[15px] font-semibold text-[#111827] ${busy ? "pointer-events-none opacity-60" : ""}`}
          >
            <Smartphone size={20} />
            {t("signInWithPhone")}
          </a>
          <button type="button" onClick={signUp} disabled={busy} className="mt-3 flex min-h-11 items-center justify-center gap-2 text-sm font-semibold text-[#0386FF]">
            <GraduationCap size={18} />
            {t("signUpForClass")}
          </button>
        </form>
        <p className="mt-5 text-center text-xs text-[#9CA3AF]">{t("hubName")}</p>
      </div>
      {resetOpen ? (
        <ResetDialog
          t={t}
          initial={identifier.trim()}
          close={() => setResetOpen(false)}
          done={(tone, text) => setToast({ tone, text })}
        />
      ) : null}
      {toast ? (
        <div
          role={toast.tone === "error" ? "alert" : "status"}
          data-login-toast
          className={`fixed inset-x-4 bottom-4 z-50 mx-auto max-w-[480px] rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-lg ${toast.tone === "error" ? "bg-[#DC2626]" : "bg-[#10B981]"}`}
        >
          {toast.text}
        </div>
      ) : null}
    </main>
  );
}

function ResetDialog({
  t,
  initial,
  close,
  done,
}: {
  t: FormProps["t"];
  initial: string;
  close: () => void;
  done: (tone: "error" | "success", text: string) => void;
}) {
  const [email, setEmail] = useState(initial);
  const [error, setError] = useState<LoginKey | null>(null);
  const [sending, setSending] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    const value = email.trim();
    if (!value) return setError("fieldRequired");
    if (!value.includes("@")) return setError("invalidEmail");
    setError(null);
    setSending(true);
    try {
      await sendResetEmail(value);
      close();
      done("success", t("resetSent"));
    } catch (err) {
      setSending(false);
      done("error", t(resetErrorKey(errorCode(err)) === "noAccountEmail" ? "resetNoAccount" : "resetFailed"));
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-6" onClick={sending ? undefined : close}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-title"
        onSubmit={send}
        noValidate
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[400px] rounded-[20px] bg-white p-6"
      >
        <h2 id="reset-title" className="text-lg font-bold text-[#111827]">
          {t("forgotPassword")}
        </h2>
        <p className="mt-3 text-sm text-[#6B7280]">{t("resetInstructions")}</p>
        <Field className="mt-4" label={t("email")} icon={<Mail size={20} />} error={error ? t(error) : undefined}>
          <input
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            autoComplete="email"
            className="min-w-0 flex-1 bg-transparent text-base text-[#111827] outline-none"
          />
        </Field>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={close} disabled={sending} className="rounded-lg px-4 py-2 text-sm font-medium text-[#6B7280]">
            {t("cancel")}
          </button>
          <button type="submit" disabled={sending} className="flex min-w-[130px] items-center justify-center rounded-xl bg-[#0386FF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-80">
            {sending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" role="status" aria-label={t("loading")} /> : t("sendResetLink")}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------------- shared pieces ---------------- */

function Field({
  label,
  icon,
  error,
  className = "",
  children,
}: {
  label: string;
  icon?: React.ReactNode;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`grid gap-1.5 text-sm font-medium text-[#374151] ${className}`}>
      <span>{label}</span>
      <span
        className={`flex min-h-[50px] items-center gap-3 rounded-xl border bg-[#F9FAFB] px-3 text-[#6B7280] focus-within:border-[#0386FF] focus-within:ring-2 focus-within:ring-[#0386FF]/15 ${error ? "border-[#EF4444]" : "border-[#D1D5DB]"}`}
      >
        {icon}
        {children}
      </span>
      {error ? <span className="text-xs font-normal text-[#EF4444]">{error}</span> : null}
    </label>
  );
}

function EyeButton({ show, setShow, t }: { show: boolean; setShow: (v: boolean) => void; t: FormProps["t"] }) {
  return (
    <button type="button" onClick={() => setShow(!show)} aria-label={show ? t("hidePassword") : t("showPassword")} className="text-[#6B7280]">
      {show ? <Eye size={21} /> : <EyeOff size={21} />}
    </button>
  );
}

function LanguageSwitcher({ t, lang, chooseLang }: Pick<FormProps, "t" | "lang" | "chooseLang">) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("language")}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 rounded-lg border border-[#0386FF]/30 bg-[#EFF6FF] px-2 py-1 text-xs font-semibold text-[#0386FF] hover:bg-[#DBEAFE]"
      >
        <Globe size={14} />
        {lang.toUpperCase()}
        <ChevronDown size={12} />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-30 mt-1 min-w-[140px] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white py-1 shadow-lg">
          {(["en", "fr"] as const).map((code) => (
            <button
              key={code}
              type="button"
              role="menuitemradio"
              aria-checked={lang === code}
              onClick={() => {
                chooseLang(code);
                setOpen(false);
              }}
              className={`block w-full px-4 py-2 text-left text-sm hover:bg-[#F3F4F6] ${lang === code ? "font-semibold text-[#0386FF]" : "text-[#374151]"}`}
            >
              {loginText(code, code === "fr" ? "french" : "english")}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MessageDialog({ dialog, okay, close }: { dialog: NonNullable<Dialog>; okay: string; close: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-6" onClick={close}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="login-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-[28px] bg-white p-6 shadow-xl"
      >
        <h2 id="login-dialog-title" className={`text-lg font-bold ${dialog.tone === "success" ? "text-[#059669]" : "text-[#111827]"}`}>
          {dialog.title}
        </h2>
        <p className="mt-4 text-sm text-[#374151]">{dialog.body}</p>
        <div className="mt-6 flex justify-end">
          <button autoFocus type="button" onClick={close} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#04ABC1] hover:bg-[#04ABC1]/10">
            {okay}
          </button>
        </div>
      </div>
    </div>
  );
}

function GoogleLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
