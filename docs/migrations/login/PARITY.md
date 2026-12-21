# Web sign-in: parity

The Flutter app's web sign-in screen moves to the Next.js page `/login/`
(`apps/web/src/components/login/WebLoginPage.tsx`, rules in
`apps/web/src/lib/webLogin.ts`, post-sign-in steps in `loginFlow.ts`).
Phone-number sign-in stays on the Flutter screen (`/app/?flutterLogin=1#/phone-login`).

Switch: `settings/login_web_cutover` `{mode: off|all}` (readable signed out;
there is no allowlist, the visitor is not known yet). Both apps fail closed.
Rollback: `node prod_switch.js login off`; signed-out visitors get the
Flutter sign-in again on their next page load. `/login/?preview=1` shows the
new page while the switch is off.

Checked on alluwal-dev (static export + Flutter dev build behind one local
origin; `~/alluwal-scratch/login-test/e2e.cjs`, 45 checks):

| Inventory | Behaviour | New page | Checked |
|---|---|---|---|
| L-001 | Signed out on `/app/`, `#/login` | Flutter sends the visitor to `/login/` | dev |
| L-002 | Signed in: dashboard for the role | forwards (student → /student/, teacher → /teacher/, admin/parent per their switches) | dev, 4 roles |
| L-003 | `?joinShift=` link opens the class after sign-in | carried as `?next=/app/?joinShift=…`, only that form is followed | dev |
| L-004 | `?guestShift=` guest join | unchanged (Flutter, no sign-in) | code |
| L-005 | Narrow layout when the shortest side < 600 px | same rule, live on resize | dev 390×844 |
| L-006 | Waiting screen | logo + spinner while deciding | dev |
| L-100–L-108 | Wide layout: switcher, header, Student Id switch, fields, eye, Enter, Forgot Password checks + branded reset, error dialogs, Google | same | dev; reset "no account" checked on prod (the dev reset function is an older build that fails for every address, the Flutter app included) |
| L-200–L-207 | Narrow layout: tabs, validation, reset dialog, spinner, toasts, phone, sign up, footer | same | dev |
| L-300–L-306 | Student ID alias, error wording, token refresh, no-profile and archived refusals, last_login, timezone | same lookups and writes | dev: Firestore read back |
| L-307 | Language: saved choice, else browser | same; switching saves `flutter.language_code` and the site's choice | dev fr/en |
| L-308 | Session in localStorage | `browserLocalPersistence` | dev |
| — | Signing out inside the app still leaves for the home page | the hand-off only runs for a page that never had a signed-in user | dev |
| — | Switch off / missing / unreadable | `/login/` goes to the Flutter sign-in with `?flutterLogin=1` (no loop), class link kept | dev |

Differs on purpose:
- The narrow layout's reset now uses the branded reset email (the wide layout already did); its no-account message works the same way.
- Site "Log In" links point at `/login/` instead of an absolute production URL.

## `/student/login/` and `/teacher/login/`

Both addresses show the same page (parents are given the student one, and
sign-out returns to them). They differ from `/login/` in two ways, kept from the
form they had before:
- Someone already signed in sees "Signed in as …" with Open dashboard and Sign
  Out, so a child can take over from a parent on a shared computer.
- With the switch off they show that earlier form (`LoginForm.tsx`) instead of
  sending the visitor to the Flutter sign-in.
