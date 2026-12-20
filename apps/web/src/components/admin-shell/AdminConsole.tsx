"use client";

import Link from "next/link";
import { signOut } from "firebase/auth";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, GraduationCap, KeyRound, Loader2, LogOut, Menu, Search, Settings, ShieldCheck, Trash2, UserRound, Users, type LucideIcon } from "lucide-react";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ConfirmDialog";
import { FlutterRedirect } from "@/components/FlutterRedirect";
import { ADMIN_ITEMS, adminDisplayName, adminInitials, adminItem, adminSectionOf, isAdminRole, menuLabel, screenFromSearch, screenHref } from "@/lib/adminShell";
import { auth } from "@/lib/firebase";
import { useLocale } from "@/lib/localeStore";
import { roleColor, roleDisplayName } from "@/lib/parentWeb";
import { usePresenceHeartbeat } from "@/lib/usePresenceHeartbeat";
import { ChangePasswordDialog, DeleteAccountDialog } from "./AccountDialogs";
import { AdminPanes, type AdminPanesHandle } from "./AdminPanes";
import { AdminSidebar } from "./AdminSidebar";
import { adminIcon } from "./adminIcons";
import { saveActiveRole, useAdminSession, useWatchedRoles, type AdminGate, type AdminSession } from "./useAdminSession";
import "./admin-shell.css";

const ROLE_ICONS: Record<string, LucideIcon> = { admin: ShieldCheck, super_admin: ShieldCheck, teacher: GraduationCap, parent: Users };

/** The admin console: menu, top bar and account menu around every admin screen. */
export function AdminConsole() {
  const { gate, retry, refreshProfile } = useAdminSession();
  // Signed out here or in another tab: the public site, as the app does.
  const wasReady = useRef(false);
  useEffect(() => {
    if (gate.kind === "ready") wasReady.current = true;
    else if (gate.kind === "signedOut" && wasReady.current) window.location.assign("/");
  }, [gate.kind]);

  if (gate.kind === "elsewhere") return <FlutterRedirect />;
  return (
    <div className="admin-shell">
      {gate.kind === "ready" ? <Console key={gate.session.uid} session={gate.session} onProfileChanged={refreshProfile} /> : <GatePrompt gate={gate} onRetry={retry} />}
    </div>
  );
}

function GatePrompt({ gate, onRetry }: { gate: AdminGate; onRetry: () => void }) {
  const french = useLocale() === "fr";
  const t = (en: string, fr: string) => (french ? fr : en);
  if (gate.kind === "checking") {
    return (
      <main className="grid min-h-screen place-items-center bg-[#F8FAFC]" aria-busy="true">
        <Loader2 className="animate-spin text-[#0386FF]" size={30} aria-label={t("Loading", "Chargement")} />
      </main>
    );
  }
  const signedOut = gate.kind === "signedOut";
  return (
    <main className="grid min-h-screen place-items-center bg-[#F8FAFC] px-4 text-[#111827]">
      <section className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-bold">{signedOut ? t("Sign in required", "Connexion requise") : t("Could not open the console", "Impossible d'ouvrir la console")}</h1>
        <p className="mt-2 text-sm leading-6 text-[#6B7280]">
          {signedOut ? t("Sign in to open the admin console.", "Connectez-vous pour ouvrir la console d'administration.") : t("Check your connection and try again.", "Vérifiez votre connexion et réessayez.")}
        </p>
        {signedOut ? (
          <Link href="/login/" className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-[#0386FF] px-5 text-sm font-bold text-white">
            {t("Sign In", "Se connecter")}
          </Link>
        ) : (
          <button type="button" onClick={onRetry} className="mt-5 min-h-11 rounded-xl bg-[#0386FF] px-5 text-sm font-bold text-white">
            {t("Try again", "Réessayer")}
          </button>
        )}
      </section>
    </main>
  );
}

type Toast = { text: string; color: string };

function Console({ session, onProfileChanged }: { session: AdminSession; onProfileChanged: () => Promise<void> }) {
  const french = useLocale() === "fr";
  const t = (en: string, fr: string) => (french ? fr : en);
  const [active, setActive] = useState(() => screenFromSearch(window.location.search));
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [dialog, setDialog] = useState<"password" | "delete" | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const panes = useRef<AdminPanesHandle | null>(null);
  usePresenceHeartbeat(session.uid);

  const roles = useWatchedRoles(session, (primary) => {
    setToast({ text: t("Your admin access was removed.", "Votre accès administrateur a été retiré."), color: "#D97706" });
    if (primary) saveActiveRole(primary);
    window.setTimeout(() => window.location.assign("/app/"), 3000);
  });

  const show = useCallback((screen: string) => {
    setActive(screen);
    setDrawer(false);
    setPalette(false);
    panes.current?.visit(screen);
  }, []);

  const go = useCallback(
    (screen: string) => {
      if (screenFromSearch(window.location.search) !== screen) window.history.pushState(null, "", screenHref(screen));
      show(screen);
    },
    [show],
  );

  useEffect(() => {
    const onBack = () => show(screenFromSearch(window.location.search));
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener("popstate", onBack);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("popstate", onBack);
      window.removeEventListener("keydown", onKey);
    };
  }, [show]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const item = adminItem(active)!;
  const section = adminSectionOf(active)!;
  useEffect(() => {
    document.title = `${menuLabel(item, french)} | Alluwal Education Hub`;
  }, [french, item]);

  const switchRole = (role: string) => {
    if (isAdminRole(role)) return;
    if (!saveActiveRole(role)) return setToast({ text: t("Could not switch role. Please try again.", "Impossible de changer de rôle. Veuillez réessayer."), color: "#DC2626" });
    window.location.assign("/app/");
  };

  const leave = () => {
    window.location.assign("/");
  };

  const accountActions = {
    profile: () => panes.current?.openProfile(),
    settings: () => panes.current?.openSettings(),
    password: () => setDialog("password"),
    delete: () => setDialog("delete"),
    signOut: () =>
      setConfirm({
        title: t("Sign Out", "Déconnexion"),
        body: t("Are you sure you want to sign out?", "Voulez-vous vraiment vous déconnecter ?"),
        confirmLabel: t("Sign Out", "Déconnexion"),
        onConfirm: () => void signOut(auth).finally(leave),
      }),
  };

  const onToast = useCallback((text: string) => setToast({ text, color: "#16A34A" }), []);
  const onAccountScreenClosed = useCallback(() => void onProfileChanged(), [onProfileChanged]);

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-[#F8FAFC] text-[#111827]">
      <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-[#E5E7EB] bg-white px-2 min-[800px]:px-6">
        <button type="button" onClick={() => setDrawer(true)} aria-label="Menu" title="Menu" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-black/5 min-[800px]:hidden">
          <Menu size={24} />
        </button>
        <button type="button" onClick={() => go("dashboard")} className="flex min-w-0 items-center gap-3 text-left">
          <img src="/assets/Alluwal_Education_Hub_Logo.png" alt="" width={40} height={40} className="h-9 w-9 shrink-0 object-contain min-[800px]:h-10 min-[800px]:w-10" />
          <span className="truncate text-sm font-semibold min-[800px]:text-base min-[800px]:font-bold">Alluwal Education Hub</span>
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1 min-[800px]:gap-3">
          <button type="button" onClick={() => setPalette(true)} aria-label={t("Find a screen", "Trouver un écran")} title={`${t("Find a screen", "Trouver un écran")} (Ctrl+K)`} className="grid h-10 w-10 place-items-center rounded-full text-[#6B7280] hover:bg-black/5">
            <Search size={20} />
          </button>
          <div className="hidden items-center gap-1.5 min-[1000px]:flex" role="group" aria-label={t("Role", "Rôle")}>
            {roles.map((role) => (
              <RoleChip key={role} role={role} active={role === session.role} onChoose={switchRole} />
            ))}
          </div>
          <AccountMenu session={session} roles={roles} french={french} actions={accountActions} onRole={switchRole} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="hidden min-[800px]:flex">
          <AdminSidebar active={active} french={french} canCollapse onSelect={go} />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <p className="hidden shrink-0 truncate px-4 pb-2 pt-3 text-xs font-semibold text-[#6B7280] min-[800px]:block">
            {menuLabel(section, french)} / {menuLabel(item, french)}
          </p>
          <AdminPanes ref={panes} active={active} french={french} onGo={go} onToast={onToast} onAccountScreenClosed={onAccountScreenClosed} />
        </div>
      </div>

      {drawer ? (
        <div className="fixed inset-0 z-[80] min-[800px]:hidden">
          <button type="button" aria-label={t("Close menu", "Fermer le menu")} onClick={() => setDrawer(false)} className="absolute inset-0 bg-black/50" />
          <div className="absolute inset-y-0 left-0 max-w-[86vw] bg-white shadow-2xl">
            <AdminSidebar active={active} french={french} canCollapse={false} onSelect={go} />
          </div>
        </div>
      ) : null}
      {palette ? <ScreenFinder french={french} onClose={() => setPalette(false)} onSelect={go} /> : null}
      {dialog === "password" ? (
        <ChangePasswordDialog
          french={french}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onToast(t("Password changed.", "Mot de passe modifié."));
          }}
        />
      ) : null}
      {dialog === "delete" ? <DeleteAccountDialog french={french} onClose={() => setDialog(null)} onDone={leave} /> : null}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      {toast ? (
        <div role="status" className="fixed bottom-6 left-1/2 z-[120] -translate-x-1/2 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-xl" style={{ backgroundColor: toast.color }}>
          {toast.text}
        </div>
      ) : null}
    </main>
  );
}

function RoleChip({ role, active, onChoose }: { role: string; active: boolean; onChoose: (role: string) => void }) {
  const Icon = ROLE_ICONS[role] ?? UserRound;
  return (
    <button
      type="button"
      onClick={() => onChoose(role)}
      aria-pressed={active}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold ${active ? "text-white" : "border border-[#D1D5DB] bg-[#F3F4F6] text-[#4B5563] hover:bg-[#E5E7EB]"}`}
      style={active ? { backgroundColor: roleColor(role) } : undefined}
    >
      <Icon size={16} aria-hidden />
      {roleDisplayName(role)}
    </button>
  );
}

type AccountActions = Record<"profile" | "settings" | "password" | "delete" | "signOut", () => void>;

function AccountMenu({ session, roles, french, actions, onRole }: { session: AdminSession; roles: string[]; french: boolean; actions: AccountActions; onRole: (role: string) => void }) {
  const [open, setOpen] = useState(false);
  const t = (en: string, fr: string) => (french ? fr : en);
  const name = adminDisplayName(session.profile);
  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const entry = (Icon: LucideIcon, label: string, action: () => void, red = false): ReactNode => (
    <button type="button" role="menuitem" onClick={run(action)} className={`flex min-h-11 w-full items-center gap-3 px-4 text-left text-sm ${red ? "text-[#DC2626] hover:bg-[#FEF2F2]" : "hover:bg-[#F3F4F6]"}`}>
      <Icon size={18} className={red ? "" : "text-[#0386FF]"} aria-hidden />
      {label}
    </button>
  );

  return (
    <div className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={t("Account menu", "Menu du compte")} onClick={() => setOpen(!open)} className="flex min-h-11 items-center gap-2 rounded-xl px-1 hover:bg-black/5">
        <span className="hidden max-w-[200px] text-right min-[800px]:block">
          <span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block text-[11px] text-[#6B7280]">{roleDisplayName(session.role)}</span>
        </span>
        <Avatar profile={session.profile} />
        <ChevronDown size={18} className="hidden text-[#6B7280] min-[800px]:block" aria-hidden />
      </button>
      {open ? (
        <>
          {/* A cover rather than a document listener: clicks inside a page's frame never reach this window. */}
          <button type="button" aria-label={t("Close menu", "Fermer le menu")} tabIndex={-1} onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <div role="menu" className="absolute right-0 top-12 z-50 w-60 rounded-xl border border-[#E5E7EB] bg-white py-2 shadow-xl">
            {entry(UserRound, t("Profile", "Profil"), actions.profile)}
            {entry(Settings, t("Settings", "Paramètres"), actions.settings)}
            <div className="my-1 h-px bg-[#E5E7EB] min-[1000px]:hidden" />
            <div className="min-[1000px]:hidden">
              {roles
                .filter((role) => role !== session.role)
                .map((role) => (
                  <div key={role}>{entry(ROLE_ICONS[role] ?? UserRound, `${t("Switch to", "Passer en")} ${roleDisplayName(role)}`, () => onRole(role))}</div>
                ))}
            </div>
            <div className="my-1 h-px bg-[#E5E7EB]" />
            {entry(KeyRound, t("Change Password", "Changer le mot de passe"), actions.password)}
            {entry(Trash2, t("Delete Account", "Supprimer le compte"), actions.delete, true)}
            <div className="my-1 h-px bg-[#E5E7EB]" />
            {entry(LogOut, t("Sign Out", "Déconnexion"), actions.signOut, true)}
          </div>
        </>
      ) : null}
    </div>
  );
}

function Avatar({ profile }: { profile: Record<string, unknown> }) {
  const picture = typeof profile.profile_picture_url === "string" ? profile.profile_picture_url : "";
  const [broken, setBroken] = useState("");
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[#0D9488] text-xs font-semibold text-white">
      {picture && broken !== picture ? <img src={picture} alt="" onError={() => setBroken(picture)} className="h-full w-full object-cover" /> : adminInitials(profile)}
    </span>
  );
}

/** Ctrl+K: type a few letters, Enter opens the first match. */
function ScreenFinder({ french, onClose, onSelect }: { french: boolean; onClose: () => void; onSelect: (screen: string) => void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => input.current?.focus(), []);
  const matches = useMemo(() => {
    const wanted = text.trim().toLowerCase();
    return ADMIN_ITEMS.filter((item) => menuLabel(item, french).toLowerCase().includes(wanted));
  }, [french, text]);
  return (
    <div className="fixed inset-0 z-[90] bg-black/40 p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label={french ? "Trouver un écran" : "Find a screen"} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form
        className="mx-auto max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl"
        onKeyDown={(event) => event.key === "Escape" && onClose()}
        onSubmit={(event) => {
          event.preventDefault();
          if (matches[0]) onSelect(matches[0].id);
        }}
      >
        <input ref={input} value={text} onChange={(event) => setText(event.target.value)} placeholder={french ? "Tapez pour rechercher..." : "Type to search..."} aria-label={french ? "Rechercher un écran" : "Search screens"} className="h-14 w-full border-b border-[#E5E7EB] px-5 text-base outline-none" />
        <ul className="max-h-[50vh] overflow-y-auto py-2">
          {matches.map((item) => {
            const Icon = adminIcon(item.id);
            return (
              <li key={item.id}>
                <button type="button" onClick={() => onSelect(item.id)} className="flex w-full items-center gap-3 px-5 py-2.5 text-left text-sm hover:bg-[#F3F4F6] focus:bg-[#F3F4F6] focus:outline-none">
                  <Icon size={18} style={{ color: item.color }} aria-hidden />
                  {menuLabel(item, french)}
                </button>
              </li>
            );
          })}
          {matches.length === 0 ? <li className="px-5 py-4 text-sm text-[#6B7280]">{french ? "Aucun résultat" : "No results"}</li> : null}
        </ul>
      </form>
    </div>
  );
}
