/**
 * Pure rules for the web sign-in page (/login/): its text in English and
 * French (the Flutter screen's own strings), error messages, where to go
 * afterwards and the switch. No Firebase here, so it is unit-tested.
 */

export type LoginLang = "en" | "fr";

/** settings/login_web_cutover: {mode: "off" | "all"}. Anything else is off. */
export const LOGIN_SWITCH_DOC = "login_web_cutover";
export const loginSwitchAllows = (data: unknown) =>
  !!data && typeof data === "object" && (data as { mode?: unknown }).mode === "all";

/** Added to /app/ links so the Flutter app keeps its own sign-in instead of sending the visitor back here. */
export const FLUTTER_LOGIN_PARAM = "flutterLogin";
export const flutterLoginHref = (route = "/login") => `/app/?${FLUTTER_LOGIN_PARAM}=1#${route}`;

const STRINGS = {
  welcomeBack: ["Welcome Back", "Bon retour"],
  pleaseSignIn: ["Please Sign In To Your Account", "Veuillez vous connecter à votre compte"],
  signInContinue: ["Sign in to continue", "Connectez-vous pour continuer"],
  useStudentId: ["Use Student Id", "Utiliser la carte d'étudiant"],
  studentId: ["Student ID", "ID Étudiant"],
  email: ["Email", "Email"],
  enterEmail: ["Enter your email", "Entrez votre email"],
  enterStudentId: ["Enter your student ID", "Entrez votre ID étudiant"],
  password: ["Password", "Mot de passe"],
  enterPassword: ["Enter your password", "Entrez votre mot de passe"],
  showPassword: ["Show password", "Afficher le mot de passe"],
  hidePassword: ["Hide password", "Masquer le mot de passe"],
  forgotPassword: ["Forgot Password", "Mot de passe oublié"],
  signIn: ["Sign In", "Se connecter"],
  or: ["Or", "Ou"],
  continueWithGoogle: ["Continue With Google", "Continuer avec Google"],
  signInWithPhone: ["Sign in with Phone", "Se connecter par téléphone"],
  signUpForClass: ["Sign up for a class", "S'inscrire à un cours"],
  hubName: ["Alluwal Education Hub", "Hub Éducatif Alluwal"],
  signUpOpenError: [
    "The sign-up page could not be opened. Visit alluwaleducationhub.org/enroll in your browser.",
    "La page d'inscription n'a pas pu s'ouvrir. Rendez-vous sur alluwaleducationhub.org/enroll dans votre navigateur.",
  ],
  enterEmailFirst: ["Enter your email address first.", "Saisissez d’abord votre adresse courriel."],
  invalidEmailFormat: ["Please enter a valid email address.", "Veuillez entrer une adresse email valide."],
  resetTitle: ["Password Reset Email Sent", "Courriel de réinitialisation envoyé"],
  resetBody: [
    "A password reset link was sent to {email}. Check your inbox and follow the instructions.",
    "Un lien de réinitialisation a été envoyé à {email}. Consultez votre boîte de réception et suivez les instructions.",
  ],
  noAccountEmail: ["No account found with this email.", "Aucun compte trouvé avec cet email."],
  noAccountStudentId: ["No account found with this Student ID.", "Aucun compte trouvé avec cet ID étudiant."],
  resetTooMany: [
    "Too many password reset requests. Wait a few minutes and try again.",
    "Trop de demandes de réinitialisation. Attendez quelques minutes puis réessayez.",
  ],
  networkError: ["Check your internet connection and try again.", "Vérifiez votre connexion Internet puis réessayez."],
  resetFailed: ["Could not send the reset email. Please try again.", "Impossible d’envoyer le courriel de réinitialisation. Veuillez réessayer."],
  unexpectedError: ["An unexpected error occurred.", "Une erreur inattendue s'est produite."],
  accountArchived: [
    "Your account has been archived. Please contact an administrator for assistance.",
    "Votre compte a été archivé. Veuillez contacter un administrateur pour obtenir de l'aide.",
  ],
  incorrectPassword: ["Incorrect password. Please try again.", "Mot de passe incorrect. Veuillez réessayer."],
  loginFailed: ["Login failed. Please try again.", "Échec de la connexion. Veuillez réessayer."],
  accountDisabled: ["This account has been disabled.", "Ce compte a été désactivé."],
  tooManyAttempts: ["Too many failed attempts. Please wait and try again.", "Trop de tentatives échouées. Veuillez patienter et réessayer."],
  googleNoAccount: [
    "No account was found for this Google email. Contact an administrator first.",
    "Aucun compte ne correspond à cette adresse Google. Contactez d’abord un administrateur.",
  ],
  googleDifferentMethod: [
    "This email uses a different sign-in method. Sign in with your email and password.",
    "Cette adresse utilise une autre méthode de connexion. Connectez-vous avec votre adresse courriel et votre mot de passe.",
  ],
  googleFailed: ["Google sign-in failed. Please try again.", "La connexion avec Google a échoué. Veuillez réessayer."],
  googleBlocked: [
    "The Google window was blocked. Allow pop-ups for this site and try again.",
    "La fenêtre Google a été bloquée. Autorisez les fenêtres pop-up pour ce site et réessayez.",
  ],
  error: ["Error", "Erreur"],
  okay: ["Okay", "Très bien."],
  resetInstructions: [
    "Enter your email and we’ll send you a link to reset your password.",
    "Saisissez votre adresse courriel et nous vous enverrons un lien pour réinitialiser votre mot de passe.",
  ],
  fieldRequired: ["This field is required", "Ce champ est obligatoire"],
  invalidEmail: ["Please enter a valid email", "Veuillez entrer un email valide"],
  cancel: ["Cancel", "Annuler"],
  resetSent: ["Password reset email sent. Check your inbox.", "Courriel de réinitialisation envoyé. Consultez votre boîte de réception."],
  resetNoAccount: ["No account was found with this email.", "Aucun compte ne correspond à cette adresse courriel."],
  sendResetLink: ["Send Reset Link", "Envoyer le lien"],
  passwordRequired: ["Password is required", "Le mot de passe est obligatoire"],
  loading: ["Loading...", "Chargement..."],
  english: ["English", "Anglais"],
  french: ["French", "Français"],
  language: ["Language", "Langue"],
  signedInAs: ["Signed in as {email}", "Connecté avec {email}"],
  openDashboard: ["Open dashboard", "Ouvrir le tableau de bord"],
  signOut: ["Sign Out", "Déconnexion"],
} as const satisfies Record<string, readonly [string, string]>;

export type LoginKey = keyof typeof STRINGS;
export const LOGIN_KEYS = Object.keys(STRINGS) as LoginKey[];

export function loginText(lang: LoginLang, key: LoginKey, vars?: Record<string, string>): string {
  let s: string = STRINGS[key][lang === "fr" ? 1 : 0];
  for (const [k, v] of Object.entries(vars ?? {})) s = s.split(`{${k}}`).join(v);
  return s;
}

/** Student ID → the sign-in address Flutter builds for it. */
export const studentIdEmail = (id: string) => `${id.trim().toLowerCase()}@alluwaleducationhub.org`;

/** The Firebase error code with the `auth/` prefix removed. */
export function errorCode(error: unknown): string {
  return String((error as { code?: unknown })?.code ?? "").replace(/^auth\//, "");
}

/** Sign-in error text, per layout, as the Flutter screens word it. */
export function signInErrorKey(code: string, opts: { narrow: boolean; studentId: boolean }): LoginKey {
  switch (code) {
    case "user-deactivated":
      return "accountArchived";
    case "user-not-found":
      return opts.narrow && opts.studentId ? "noAccountStudentId" : "noAccountEmail";
    case "wrong-password":
    case "invalid-credential":
    case "invalid-login-credentials":
      return "incorrectPassword";
    case "invalid-email":
      return "invalidEmailFormat";
    case "user-disabled":
      return "accountDisabled";
    case "too-many-requests":
      return "tooManyAttempts";
    case "network-request-failed":
      return opts.narrow ? "loginFailed" : "networkError";
    case "unknown-error":
      return "unexpectedError";
    default:
      return "loginFailed";
  }
}

/** Reset-email error text (the callable's codes, as AuthService converts them). */
export function resetErrorKey(code: string): LoginKey {
  switch (code) {
    case "not-found":
    case "functions/not-found":
    case "user-not-found":
      return "noAccountEmail";
    case "invalid-argument":
    case "functions/invalid-argument":
    case "invalid-email":
      return "invalidEmailFormat";
    default:
      return "resetFailed";
  }
}

/** Google sign-in error text; null when the person closed the Google window. */
export function googleErrorKey(code: string): LoginKey | null {
  switch (code) {
    case "popup-closed-by-user":
    case "cancelled-popup-request":
      return null;
    case "user-not-registered":
      return "googleNoAccount";
    case "user-deactivated":
      return "accountArchived";
    case "account-exists-with-different-credential":
      return "googleDifferentMethod";
    case "popup-blocked":
      return "googleBlocked";
    case "network-request-failed":
      return "networkError";
    default:
      return "googleFailed";
  }
}

/** The wide layout's check before sending a reset: Flutter asks for an `@` and a `.`. */
export const looksLikeEmail = (s: string) => s.includes("@") && s.includes(".");

/**
 * Where to go after signing in when the page was opened with `?next=`: only a
 * class link back into the Flutter app on this site (`/app/?joinShift=<id>`).
 * Anything else falls back to the dashboard for the person's role.
 */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw, "https://alluwal.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://alluwal.invalid" || !raw.startsWith("/")) return null;
  if (url.pathname !== "/app/") return null;
  const shift = url.searchParams.get("joinShift")?.trim();
  if (!shift || !/^[A-Za-z0-9_-]{1,128}$/.test(shift)) return null;
  return `/app/?joinShift=${encodeURIComponent(shift)}`;
}

/**
 * The language the Flutter screen would open in: its saved choice
 * (`flutter.language_code`, a JSON string), else the site's choice, else the
 * browser's language. French or English only.
 */
export function initialLoginLang(flutterSaved: string | null, siteSaved: string | null, browser: string | null | undefined): LoginLang {
  let saved: unknown = null;
  try {
    saved = flutterSaved ? JSON.parse(flutterSaved) : null;
  } catch {
    saved = flutterSaved;
  }
  if (saved === "fr" || saved === "en") return saved;
  if (siteSaved === "fr" || siteSaved === "en") return siteSaved;
  return (browser ?? "").toLowerCase().startsWith("fr") ? "fr" : "en";
}

/** Flutter's narrow layout: the window's shortest side under 600 px. */
export const NARROW_QUERY = "(max-width: 599.98px), (max-height: 599.98px)";
export const isNarrow = (width: number, height: number) => Math.min(width, height) < 600;
