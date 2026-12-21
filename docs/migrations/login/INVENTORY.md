# Web sign-in: inventory of the Flutter screen

Source: `lib/main.dart` (`AuthenticationWrapper`, `EmployeeHubApp` = wide
layout), `lib/features/auth/screens/mobile_login_screen.dart` (narrow layout,
used on the web when the window's shortest side is under 600 px),
`lib/core/services/auth_service.dart` (`handleSuccessfulLogin`,
`sendPasswordResetEmail`), `user_role_service.dart`, `timezone_service.dart`,
`join_link_service.dart`.

## Entry
| ID | Behaviour |
|---|---|
| L-001 | Signed-out visitor on `/app/` (any hash route, `#/login`, `#/signup`) sees the sign-in screen |
| L-002 | Signed-in visitor is not shown the form; they get their dashboard (role routing in `RoleBasedDashboard`) |
| L-003 | `?joinShift=<id>` link: after sign-in the class opens (`VideoCallService.joinClass`) |
| L-004 | `?guestShift=<id>` link: guest join screen, no sign-in |
| L-005 | Layout: narrow when shortest side < 600 px, else wide; changes live on resize |
| L-006 | Waiting screen (logo + spinner) while the session restores; "no internet" dialog |

## Wide layout
| ID | Behaviour |
|---|---|
| L-100 | Card max 450 px; language switcher (English/French) top right |
| L-101 | Logo 170 px, "Welcome Back", "Please Sign In To Your Account" |
| L-102 | "Use Student Id" switch; toggling clears the identifier field |
| L-103 | Label Email / Student ID; placeholder "Enter your email" / "Enter your student ID" |
| L-104 | Password with show/hide eye |
| L-105 | Enter in either field signs in |
| L-106 | Forgot Password: uses the email field; empty → "Enter your email address first."; no `@`/`.` → invalid format; else branded reset (callable `sendCustomPasswordResetEmail` {email, displayName}); success dialog "Password Reset Email Sent" + body with the address; errors: no account / invalid / too many / network / failed |
| L-107 | Sign In; errors in a dialog (Error / Okay) |
| L-108 | "Or" divider, "Continue With Google" → `/login/google/` on the web |

## Narrow layout
| ID | Behaviour |
|---|---|
| L-200 | Language switcher, small logo (36 px, hidden while the keyboard is up), "Welcome Back", "Sign in to continue" |
| L-201 | Email / Student ID tabs; switching clears the field |
| L-202 | Validation: required; email mode needs `@`; password required |
| L-203 | Forgot Password opens a dialog prefilled with the email field: instructions, Email, Cancel, Send Reset Link; success/failure as a toast |
| L-204 | Sign In button with spinner while signing in; errors as a red toast; no-account message says "Student ID" in ID mode |
| L-205 | "Sign in with Phone" → phone sign-in screen (stays Flutter) |
| L-206 | "Sign up for a class" → `/enroll/` (new window); error toast if it cannot open |
| L-207 | Footer "Alluwal Education Hub" |

## Sign-in rules
| ID | Behaviour |
|---|---|
| L-300 | Student ID → `<id lowercased>@alluwaleducationhub.org` |
| L-301 | Error codes: deactivated → archived; not-found → no account; wrong-password/invalid-credential → incorrect password; invalid-email; user-disabled; too-many-requests; network (wide); else "Login failed" |
| L-302 | Refresh the ID token before reading anything (web) |
| L-303 | No profile (uid doc, doc id = email, `email`, `e-mail`, `phone_number`) → signed out, refused |
| L-304 | `is_active == false` (uid doc, else `e-mail` match) → signed out, archived message; read error = active |
| L-305 | `last_login` = server time (uid doc, doc id = email, `e-mail`, `email`, alias `student_code`/`studentCode`/`kiosk_code`, `phone_number`) |
| L-306 | `timezone` + `timezone_last_updated` when the browser zone differs (uid doc, `uid` field, `e-mail`) |
| L-307 | Language: saved `flutter.language_code`, else profile `language_preference` after sign-in, else browser language; switching saves `flutter.language_code` |
| L-308 | Session kept in localStorage (shared with every page on the domain) |
