"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { EmailAuthProvider, deleteUser, reauthenticateWithCredential, updatePassword } from "firebase/auth";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { auth } from "@/lib/firebase";

type Result = { onClose: () => void; onDone: () => void; french: boolean };

const codeOf = (error: unknown): string => (typeof error === "object" && error && "code" in error ? String((error as { code: unknown }).code) : "");

function reason(error: unknown, french: boolean): string {
  const code = codeOf(error);
  const t = (en: string, fr: string) => (french ? fr : en);
  if (code.includes("wrong-password") || code.includes("invalid-credential")) return t("Current password is incorrect.", "Le mot de passe actuel est incorrect.");
  if (code.includes("weak-password")) return t("The new password is too weak.", "Le nouveau mot de passe est trop faible.");
  if (code.includes("requires-recent-login")) return t("Please sign out, sign in again, and retry.", "Déconnectez-vous, reconnectez-vous, puis réessayez.");
  if (code.includes("too-many-requests")) return t("Too many attempts. Please wait a few minutes.", "Trop de tentatives. Veuillez patienter quelques minutes.");
  if (code.includes("network")) return t("No connection. Check your internet and try again.", "Pas de connexion. Vérifiez votre internet et réessayez.");
  return t("Something went wrong. Please try again.", "Une erreur est survenue. Veuillez réessayer.");
}

async function confirmIdentity(password: string) {
  const user = auth.currentUser;
  if (!user?.email) throw Object.assign(new Error("No signed-in account"), { code: "auth/requires-recent-login" });
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
  return user;
}

/** Current, new and confirm, each with a show/hide eye; re-authenticates, then updates. */
export function ChangePasswordDialog({ onClose, onDone, french }: Result) {
  const t = (en: string, fr: string) => (french ? fr : en);
  const [values, setValues] = useState({ current: "", next: "", confirm: "" });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const problems = {
    current: values.current ? "" : t("Please enter your current password", "Saisissez votre mot de passe actuel"),
    next: !values.next ? t("Please enter a new password", "Saisissez un nouveau mot de passe") : values.next.length < 6 ? t("Password must be at least 6 characters", "Le mot de passe doit contenir au moins 6 caractères") : "",
    confirm: !values.confirm ? t("Please confirm your new password", "Confirmez votre nouveau mot de passe") : values.confirm !== values.next ? t("Passwords do not match", "Les mots de passe ne correspondent pas") : "",
  };

  const submit = async () => {
    setTried(true);
    if (problems.current || problems.next || problems.confirm) return;
    setBusy(true);
    setFailure("");
    try {
      await updatePassword(await confirmIdentity(values.current), values.next);
      onDone();
    } catch (error) {
      setFailure(reason(error, french));
      setBusy(false);
    }
  };

  const field = (key: keyof typeof values, label: string, autoComplete: string) => (
    <PasswordField label={label} value={values[key]} error={tried ? problems[key] : ""} autoComplete={autoComplete} french={french} onChange={(value) => setValues({ ...values, [key]: value })} />
  );

  return (
    <Dialog title={t("Change Password", "Changer le mot de passe")} busy={busy} failure={failure} french={french} action={t("Change Password", "Changer le mot de passe")} onClose={onClose} onSubmit={() => void submit()}>
      {field("current", t("Current Password", "Mot de passe actuel"), "current-password")}
      {field("next", t("New Password", "Nouveau mot de passe"), "new-password")}
      {field("confirm", t("Confirm New Password", "Confirmer le nouveau mot de passe"), "new-password")}
      <p className="rounded-lg bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E40AF]">{t("At least 6 characters.", "Au moins 6 caractères.")}</p>
    </Dialog>
  );
}

/** Deletes the signed-in person's own sign-in, after their password. */
export function DeleteAccountDialog({ onClose, onDone, french }: Result) {
  const t = (en: string, fr: string) => (french ? fr : en);
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");

  const submit = async () => {
    setTried(true);
    if (!password) return;
    setBusy(true);
    setFailure("");
    try {
      await deleteUser(await confirmIdentity(password));
      onDone();
    } catch (error) {
      setFailure(reason(error, french));
      setBusy(false);
    }
  };

  return (
    <Dialog title={t("Delete Account", "Supprimer le compte")} busy={busy} failure={failure} french={french} action={t("Delete Account", "Supprimer le compte")} destructive onClose={onClose} onSubmit={() => void submit()}>
      <p className="text-sm text-[#374151]">
        {t("Are you sure you want to delete your account? This action cannot be undone.", "Voulez-vous vraiment supprimer votre compte ? Cette action est irréversible.")}
      </p>
      <PasswordField
        label={t("Password", "Mot de passe")}
        value={password}
        error={tried && !password ? t("Please enter your password", "Saisissez votre mot de passe") : ""}
        autoComplete="current-password"
        french={french}
        onChange={setPassword}
      />
    </Dialog>
  );
}

function Dialog({ title, action, busy, failure, french, destructive = false, onClose, onSubmit, children }: { title: string; action: string; busy: boolean; failure: string; french: boolean; destructive?: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-black/45 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <form
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!busy) onSubmit();
        }}
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
      >
        <h2 className={`text-xl font-bold ${destructive ? "text-[#DC2626]" : "text-[#111827]"}`}>{title}</h2>
        <div className="mt-5 grid gap-4">{children}</div>
        {failure ? (
          <p role="alert" className="mt-4 rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">
            {failure}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" disabled={busy} onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm font-semibold text-[#6B7280] hover:bg-[#F3F4F6]">
            {french ? "Annuler" : "Cancel"}
          </button>
          <button type="submit" disabled={busy} className={`inline-flex min-h-11 min-w-[150px] items-center justify-center rounded-xl px-5 text-sm font-semibold text-white disabled:opacity-70 ${destructive ? "bg-[#DC2626]" : "bg-[#0386FF]"}`}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : action}
          </button>
        </div>
      </form>
    </div>
  );
}

function PasswordField({ label, value, error, autoComplete, french, onChange }: { label: string; value: string; error: string; autoComplete: string; french: boolean; onChange: (value: string) => void }) {
  const [shown, setShown] = useState(false);
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-[#374151]">{label}</span>
      <span className="relative block">
        <input
          type={shown ? "text" : "password"}
          value={value}
          autoComplete={autoComplete}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={!!error}
          className={`min-h-12 w-full rounded-lg border bg-white pl-3 pr-12 text-sm outline-none focus:border-[#0386FF] ${error ? "border-[#DC2626]" : "border-[#D1D5DB]"}`}
        />
        <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? (french ? "Masquer" : "Hide password") : french ? "Afficher" : "Show password"} className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6]">
          {shown ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </span>
      {error ? <span className="mt-1.5 block text-xs text-[#DC2626]">{error}</span> : null}
    </label>
  );
}
