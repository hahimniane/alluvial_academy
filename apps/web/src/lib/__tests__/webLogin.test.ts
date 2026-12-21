import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  flutterLoginHref,
  googleErrorKey,
  initialLoginLang,
  isNarrow,
  loginSwitchAllows,
  loginText,
  looksLikeEmail,
  resetErrorKey,
  safeNext,
  signInErrorKey,
  studentIdEmail,
  type LoginKey,
} from "../webLogin.ts";

const arb = (lang: string) =>
  JSON.parse(readFileSync(new URL(`../../../../../lib/l10n/app_${lang}.arb`, import.meta.url), "utf8")) as Record<string, string>;

// Page key → the Flutter screen's l10n key.
const FROM_APP: Partial<Record<LoginKey, string>> = {
  welcomeBack: "loginWelcomeBack",
  pleaseSignIn: "pleaseSignInToYourAccount",
  signInContinue: "loginSignInContinue",
  useStudentId: "useStudentId",
  studentId: "loginStudentId",
  email: "loginEmail",
  enterEmail: "loginEnterEmail",
  enterStudentId: "loginEnterStudentId",
  password: "loginPassword",
  enterPassword: "loginEnterPassword",
  forgotPassword: "forgotPassword",
  signIn: "loginSignIn",
  or: "or",
  continueWithGoogle: "continueWithGoogle",
  signInWithPhone: "publicSignInWithPhone",
  signUpForClass: "loginSignUpForClass",
  hubName: "loginAlluvialHub",
  signUpOpenError: "loginSignUpOpenError",
  enterEmailFirst: "publicEnterEmailFirst",
  invalidEmailFormat: "loginInvalidEmailFormat",
  resetTitle: "publicResetTitle",
  noAccountEmail: "loginNoAccountEmail",
  noAccountStudentId: "loginNoAccountStudentId",
  resetTooMany: "publicResetTooMany",
  networkError: "publicNetworkError",
  resetFailed: "publicResetFailed",
  unexpectedError: "loginUnexpectedError",
  accountArchived: "loginAccountArchived",
  incorrectPassword: "loginIncorrectPassword",
  loginFailed: "loginFailed",
  accountDisabled: "loginAccountDisabled",
  tooManyAttempts: "loginTooManyAttempts",
  googleNoAccount: "publicGoogleNoAccount",
  googleDifferentMethod: "publicGoogleDifferentMethod",
  googleFailed: "publicGoogleFailed",
  error: "commonError",
  okay: "okay",
  resetInstructions: "publicResetInstructions",
  fieldRequired: "loginFieldRequired",
  invalidEmail: "loginInvalidEmail",
  cancel: "commonCancel",
  resetSent: "publicResetSent",
  resetNoAccount: "publicResetNoAccount",
  sendResetLink: "publicSendResetLink",
  passwordRequired: "loginPasswordRequired",
  loading: "commonLoading",
  english: "languageEnglish",
  french: "languageFrench",
  signOut: "settingsSignOut",
};

test("every string is the Flutter screen's, in English and French", () => {
  const en = arb("en");
  const fr = arb("fr");
  for (const [key, appKey] of Object.entries(FROM_APP) as [LoginKey, string][]) {
    assert.equal(loginText("en", key), en[appKey], `en ${key}`);
    assert.equal(loginText("fr", key), fr[appKey], `fr ${key}`);
  }
  assert.equal(
    loginText("en", "resetBody", { email: "a@b.org" }),
    en.publicResetBody.replace("{email}", "a@b.org"),
  );
  assert.equal(loginText("fr", "resetBody", { email: "a@b.org" }), fr.publicResetBody.replace("{email}", "a@b.org"));
});

test("sign-in errors are worded per layout like the Flutter screens", () => {
  const wide = { narrow: false, studentId: false };
  const narrowId = { narrow: true, studentId: true };
  assert.equal(signInErrorKey("user-deactivated", wide), "accountArchived");
  assert.equal(signInErrorKey("user-not-found", wide), "noAccountEmail");
  assert.equal(signInErrorKey("user-not-found", { narrow: false, studentId: true }), "noAccountEmail");
  assert.equal(signInErrorKey("user-not-found", narrowId), "noAccountStudentId");
  assert.equal(signInErrorKey("invalid-credential", wide), "incorrectPassword");
  assert.equal(signInErrorKey("wrong-password", narrowId), "incorrectPassword");
  assert.equal(signInErrorKey("invalid-email", wide), "invalidEmailFormat");
  assert.equal(signInErrorKey("user-disabled", wide), "accountDisabled");
  assert.equal(signInErrorKey("too-many-requests", wide), "tooManyAttempts");
  assert.equal(signInErrorKey("network-request-failed", wide), "networkError");
  assert.equal(signInErrorKey("network-request-failed", narrowId), "loginFailed");
  assert.equal(signInErrorKey("user-not-registered", wide), "loginFailed");
  assert.equal(signInErrorKey("anything", wide), "loginFailed");
});

test("reset and Google errors", () => {
  assert.equal(resetErrorKey("functions/not-found"), "noAccountEmail");
  assert.equal(resetErrorKey("functions/invalid-argument"), "invalidEmailFormat");
  assert.equal(resetErrorKey("functions/internal"), "resetFailed");
  assert.equal(googleErrorKey("popup-closed-by-user"), null);
  assert.equal(googleErrorKey("user-not-registered"), "googleNoAccount");
  assert.equal(googleErrorKey("user-deactivated"), "accountArchived");
  assert.equal(googleErrorKey("account-exists-with-different-credential"), "googleDifferentMethod");
  assert.equal(googleErrorKey("internal-error"), "googleFailed");
});

test("student ID, email check, layout", () => {
  assert.equal(studentIdEmail("  A7Q4-MZ2N "), "a7q4-mz2n@alluwaleducationhub.org");
  assert.equal(looksLikeEmail("a@b.org"), true);
  assert.equal(looksLikeEmail("a@b"), false);
  assert.equal(isNarrow(390, 844), true);
  assert.equal(isNarrow(1024, 560), true);
  assert.equal(isNarrow(1440, 900), false);
});

test("only a class link back into the app is followed after sign-in", () => {
  assert.equal(safeNext("/app/?joinShift=abc_12-X"), "/app/?joinShift=abc_12-X");
  assert.equal(safeNext("/app/?joinShift=abc&x=1#/login"), "/app/?joinShift=abc");
  assert.equal(safeNext("https://evil.example/app/?joinShift=abc"), null);
  assert.equal(safeNext("//evil.example/app/?joinShift=abc"), null);
  assert.equal(safeNext("/app/"), null);
  assert.equal(safeNext("/admin/?joinShift=abc"), null);
  assert.equal(safeNext("/app/?joinShift=a%22b"), null);
  assert.equal(safeNext(null), null);
});

test("switch, Flutter fallback link, language", () => {
  assert.equal(loginSwitchAllows({ mode: "all" }), true);
  assert.equal(loginSwitchAllows({ mode: "allowlist" }), false);
  assert.equal(loginSwitchAllows(undefined), false);
  assert.equal(flutterLoginHref(), "/app/?flutterLogin=1#/login");
  assert.equal(flutterLoginHref("/phone-login"), "/app/?flutterLogin=1#/phone-login");
  assert.equal(initialLoginLang('"fr"', "en", "en-US"), "fr");
  assert.equal(initialLoginLang(null, "fr", "en-US"), "fr");
  assert.equal(initialLoginLang(null, null, "fr-CA"), "fr");
  assert.equal(initialLoginLang('"ar"', null, "en"), "en");
});
