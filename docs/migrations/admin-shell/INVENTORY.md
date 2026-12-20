# Admin web shell: Flutter inventory

What the Flutter web app at `/app/` does around the admin screens, taken from `main` at `e24ada2d` (Flutter web v352), before the shell moves to Next.js. Every admin screen is already a Next.js page in an iframe; this covers the sidebar, top bar, role switch, account menu, global behaviours, and the Flutter code those pages still call.

How to read it:

- IDs are stable: build and test against them. A `PARITY.md` next to this file should mark each one pass / differs on purpose / could not test.
- English label first, French in brackets. "hardcoded" = an English literal, never translated. **[junk]** = text generated from a key name rather than written for a reader.
- Paths without a folder: `dashboard.dart`, `role_based_dashboard.dart` are in `lib/features/dashboard/screens/`; `custom_sidebar.dart`, `command_palette.dart` in `lib/features/dashboard/widgets/`; `teacher_audit_service.dart` and the other audit services in `lib/features/audit/services/`; `.tsx` pages in `apps/web/src/components/`; `.ts` in `apps/web/src/lib/`.
- All of it was read from code. Nothing was run in a browser and no database was read. Anything not confirmed says "unverified".
- "Admin" = active role `admin` or `super_admin`. Both see the same shell unless noted.

Sections: 1 Sign-in routing (S-001) · 2 Sidebar (S-100) · 3 Top bar (S-200) · 4 Screens (S-300) · 5 Bridge (S-400) · 6 Global (S-500) · 7 Broken or dead today (S-600) · 8 Sizes.

---

## 1. Sign-in routing

### Getting to the shell

- **S-001 Public login entry.** `/login/` (`apps/web/src/app/login/page.tsx`) renders `LoginRedirect.tsx`, which replaces itself with `https://alluwaleducationhub.org/app/#/login` (`flutterApp.ts:12-19`, override `NEXT_PUBLIC_FLUTTER_APP_URL`). So **the general login page is Flutter**. `SiteHeader.tsx:230,241`, `SiteFooter.tsx:18` ("Staff login"), `PublicFormPage.tsx:108` and `GoogleSignIn.tsx:57` link to it too. The Next form (`LoginForm.tsx`) is only used at `/student/login/` and `/teacher/login/`.
- **S-002 Flutter login screen.** `EmployeeHubApp` (`lib/main.dart:1048`), or `MobileLoginScreen` on a narrow window. Email or Student ID (`<id lowercase>@alluwaleducationhub.org`), password, Google. Errors by code: archived, no account, wrong password, invalid email, disabled, too many attempts, network, unexpected (`main.dart:1190-1255`). Password reset goes through `AuthService.sendPasswordResetEmail` (callable `sendCustomPasswordResetEmail`); the Next form uses Firebase's own `sendPasswordResetEmail`, so the email differs.
- **S-003 Google.** On the web the Flutter button only does `location.assign('/login/google/')` (`main.dart:1272`, `lib/core/utils/web_redirect_web.dart:36`), because `/app/` is cross-origin isolated and that kills the popup. `GoogleSignIn.tsx` signs in, then `requireRegistered` signs out anyone without a profile.
- **S-004 After sign-in, Flutter.** `AuthService.handleSuccessfulLogin`: profile must exist (else signed out, `user-not-registered`); `is_active === false` is signed out; writes `users.last_login`; `TimezoneService.updateUserTimezoneOnLogin` (`lib/core/services/timezone_service.dart:56`) writes `users.timezone` + `timezone_last_updated` when the browser's zone differs.
- **S-005 After sign-in, Next.** `signInChecks.ts` does the same archived check and `last_login` write. It does **not** update the timezone. If admins sign in through Next, port S-004's timezone write or their zone goes stale.
- **S-006 Where Next sends each account.** `dashboardPathForUser` (`userRoles.ts:37`): no profile → `/app/`; active role parent and parent switch → `/parent/`; student only → `/student/`; teacher only and teacher switch → `/teacher/`; everyone else, so every admin, super_admin and admin-teacher → `/app/`. This is the line to change for the cutover.
- **S-007 Session.** Same origin, same Firebase project. Flutter pins `Persistence.LOCAL` (`main.dart:199`); Next pins `browserLocalPersistence`. One sign-in covers both.

### Inside `/app/`

- **S-010 URL handling.** `onGenerateRoute` (`main.dart:562`): every route name ends at the same `AuthenticationWrapper`, except a guest join link. **There are no deep links to a section.** The address never changes when a menu item is opened; refresh, bookmark and Back always land on Dashboard (index 0).
- **S-011 Guest link** `/app/?guestShift=<shiftId>` → `GuestJoinScreen`, no sign-in (`main.dart:436`, `lib/core/services/join_link_service.dart`). Admins create these with "copy link" on Classes (S-446).
- **S-012 Signed-in link** `/app/?joinShift=<shiftId>` → after sign-in, loads the class and joins it (`main.dart:857-905`). Messages: "This Class Link Is No Longer" ("Ce lien de classe n'est plus long") **[junk]**, "Failed To Open Class Link E" **[junk]**. No function or Next code creates `joinShift` links any more; old ones may exist.
- **S-013 Connection check.** Once at start: spinner "checkingConnection", then a "No Internet" ("Pas d'Internet") dialog with Retry that cannot be dismissed (`main.dart:846`, `lib/core/services/connectivity_service.dart`).
- **S-014 Auth state.** `StreamBuilder` on `authStateChanges` (`main.dart:1038`). Signing out in another tab returns this one to the login screen.

### Role routing (`role_based_dashboard.dart`)

- **S-020 Profile load.** Reads `users/{uid}` once a second for up to 30 s (`:58-59,138-230`), then resolves the role (S-220).
- **S-021 Loading screen** `:378` "Loading User Profile" ("Chargement du profil utilisateur").
- **S-022 Error screen** `:427` "Error Loading Profile" + Sign Out. Role load retries after 2 s first (`:54`).
- **S-023 No role** `:477` "Account Not Set Up" / "Your Account Has Not Been Set" **[junk]**, Retry + Sign Out. This is what an account with a profile but no `user_type` gets.
- **S-024 Unknown role** `:554` "Unknown User Role", "Role: X / Please contact an administrator.", Sign Out.
- **S-025 Web routing by active role** (`:330-375`):

| Active role | Goes to |
|---|---|
| admin, super_admin | `DashboardPage` (this shell) |
| teacher, account also has admin | **Flutter teacher dashboard** (S-026) |
| teacher | `/teacher/` when `settings/teacher_web_cutover` allows, else Flutter |
| student | `/student/` always |
| parent | `/parent/` when `settings/parent_web_cutover` allows, else Flutter (`/parent/classroom/?shiftId=` with a pending join) |
| circle_member | Flutter `MobileDashboardScreen` |
| anything else | unknown-role screen |

- **S-026 Admins in teacher mode.** `_TeacherDashboardOrWebRedirect` (`:716-742`) keeps anyone holding an admin role on the Flutter teacher dashboard, on purpose: `/teacher/`'s "Switch to Admin" points at `/admin/`, which forwards to `/app/`, which would bounce them back. The loop disappears once `/admin/` is the shell. `/teacher/*` already admits admins (`isCurrentUserTeacher`, `userRoles.ts:20`; admins get `teacher` implicitly).
- **S-027 Who counts as admin.** `availableRoles` (`userRoles.ts:102`, mirrors `UserRoleService.getAvailableRoles`): `user_type`; admin and super_admin also get teacher; `user_type == teacher` with `is_admin_teacher == true` also gets admin; plus `secondary_roles[]`.
- **S-028 circle_member** accounts have no Next home at all. Out of scope for admins, but `/app/` must stay for them.

### Next side today

- **S-030 `AdminRouteGate.tsx`** renders 25 listed `/admin/*` prefixes; everything else under `/admin/` (including `/admin/` itself) goes to `/app/`.
- **S-031 Nine "not framed → `/app/`" guards.** Pages refuse to open unless `window.self !== window.top` or `?embed` is present: `admin-embed/useEmbeddedAdmin.ts:33` (17 screens), `ShiftsAdmin.tsx:295`, `StudentApplicantsAdmin.tsx:567`, `FormBuilderAdmin.tsx:53`, `TeacherApplicantsAdmin.tsx:55`, `AllSubmissionsAdmin.tsx:105`, `admin-tasks/TasksAdminPage.tsx:73`, `admin-users/UsersAdminPage.tsx:77`, `finance/FinanceShell.tsx:60`. All nine must change together.
- **S-032 The page guards check "holds an admin role", not the active role** (`isCurrentUserAdmin`). Flutter checks the active role. In Next, decide whether an admin in teacher mode may open `/admin/*` by URL.
- **S-033 Screen switches.** `useEmbeddedAdmin` re-reads `settings/<doc>` per page and shows a "not moved" state when it is off. Once Flutter is not behind it, "off" has nowhere to go. Retire the per-screen switches for one shell switch.
- **S-034 Language inside pages.** `setPageLocale(flutterAppLocale(...))`: `users.language_preference` → `localStorage["flutter.language_code"]` (JSON string) → browser. Keep the order.

---

## 2. Sidebar

Files: `custom_sidebar.dart` (1015 lines), `lib/features/dashboard/config/sidebar_config.dart` (admin list `:28-320`), `services/sidebar_service.dart` (108), `utils/sidebar_localization.dart` (103), `models/sidebar_model.dart`.

### Contents

Every item is visible to both admin and super_admin. There is no per-person rule.

| ID | Section / item id | Label (French) | Index | Icon | Colour |
|---|---|---|---|---|---|
| S-100 | **overview** | Overview (Aperçu général) | | | |
| S-101 | dashboard | Dashboard (Tableau de bord) | 0 | dashboard | #0386FF |
| S-102 | **people** | People (People, untranslated) | | | |
| S-103 | users | Users (Comptes) | 1 | people | #10B981 |
| S-104 | student_attendance | Student Attendance (Présence des élèves) | 34 | insights_rounded | #2563EB |
| S-105 | enrollment | Student Applicants (Candidats étudiants) | 16 | school | #8B5CF6 |
| S-106 | applications | Teacher Applicants (Candidats enseignants) | 17 | assignment_ind | #F59E0B |
| S-107 | **operations** | Operations (Operations, untranslated) | | | |
| S-108 | my_shifts | My Shifts (My Shifts, untranslated) | 4 | event_available | #059669 |
| S-109 | available_shifts | Available shifts (Créneaux disponibles) | 40 | swap_horiz | #7C3AED |
| S-110 | time_clock | Time Clock (Pointage) | 6 | timer | #EF4444 |
| S-111 | shifts | Shifts (Cours) | 3 | schedule | #F59E0B |
| S-112 | timesheets | Timesheets (Feuilles horaires) | 7 | receipt_long | #8B5CF6 |
| S-113 | tasks | Tasks (Tâches) | 11 | task_alt | #14B8A6 |
| S-114 | audits | Audits (Audits) | 19 | assessment | #DC2626 |
| S-115 | decision_history | Decision history (Historique des décisions) | 37 | fact_check_outlined | #4F46E5 |
| S-116 | no_show_alerts | Class Presence (Présence en cours) | 32 | co_present_outlined | #F59E0B |
| S-117 | **communication** | Communication (Communication) | | | |
| S-118 | chat | Chat (Chat) | 5 | chat | #A646F2 |
| S-119 | zoom | Classes (Cours) | 12 | videocam | #2D8CFF |
| S-120 | recordings | Recordings, hardcoded | 26 | video_library_outlined | #0E72ED |
| S-121 | surah_podcasts | Surah Podcasts (Podcasts des Sourates) | 27 | podcasts | #0E72ED |
| S-122 | quran | Quran, hardcoded | 39 | auto_stories_rounded | #0E7490 |
| S-123 | curriculum_books | Curriculum Books, hardcoded | 30 | menu_book | #0F766E |
| S-124 | quiz_review | Quiz Review (Révision des quiz) | 35 | quiz_rounded | #6366F1 |
| S-125 | bayanah_live | Bayanah Live, hardcoded | 38 | emoji_events_rounded | #0E7490 |
| S-126 | notifications | Notifications (Notifications) | 15 | notifications | #F43F5E |
| S-127 | **forms** | Forms (Forms, untranslated) | | | |
| S-128 | form_builder | Form Builder (Form Builder, untranslated) | 10 | build | #F97316 |
| S-129 | all_submissions | All Submissions, hardcoded | 24 | assignment_ind | #0EA5E9 |
| S-130 | submit_form | Submit Form (Soumettre le formulaire) | 22 | description | #EC4899 |
| S-131 | **finance** | Finance (no French entry, shows English) | | | |
| S-132 | invoices (id kept for favourites) | Finance | 31 | account_balance_wallet_rounded | #10B981 |
| S-133 | **website** | Website (Website, untranslated) | | | |
| S-134 | public_site_cms | Pricing & public team (Tarifs & équipe (site public)) | 28 | groups | #059669 |
| S-135 | **system** | System (Système) | | | |
| S-136 | settings | Settings (Paramètres) | 18 | settings | #6B7280 |

- **S-137 Hidden.** Section `savings` (Circles) is off (`showCircles = false`, `:273`). Debug builds add `test_audit` 21, `roles` 13, `debug` 14.
- **S-138 Languages.** Only English and French are offered. `app_ar.arb` exists but Arabic is commented out of the picker.
- **S-139 Note.** French "Cours" is both Shifts (3) and Classes (12).

### Behaviour

- **S-140 Widths.** 260 px open, 72 px collapsed, 200 px when the collapsed rail is hovered (`:182,731`). Loading: 220 px with a spinner.
- **S-141 Header** (`:394`): "menu" label, edit-layout toggle (pencil / handle), collapse chevron.
- **S-142 Sections** fold on click. Default open. The open/closed state is saved.
- **S-143 Auto-fold on navigation** (`:77`): opens the target's section and closes the rest, except sections in an in-memory "opened by hand" set. Every section that is open at load is put in that set, so in practice only sections the admin folded this session are affected. Auto changes are only saved when something else saves. Not applied while collapsed.
- **S-144 Reorder.** Edit mode lists **sections only**, drag to reorder, saved on drop (`:133`). Items cannot be reordered or hidden.
- **S-145 Favourites.** Pin/Unpin (tooltips hardcoded) on each item (`:711`). Pinned items also appear in a "Favorites" (hardcoded) box on top, max 180 px high, in section order, and stay there while searching.
- **S-146 Search** (`:295`), hint "Search..." hardcoded. Matches the translated section title (then shows all its items) or item label; ignores folding; X clears it. Not saved.
- **S-147 Reset Layout** (Réinitialiser la mise en page) in the footer (`:465`): no confirmation; deletes the saved layout and favourites; does not touch the collapsed flag.
- **S-148 Collapsed rail** (`:728-1015`): at rest it shows only a grid icon per section. Items appear only while hovered and only in open sections. Section titles in the rail are untranslated.
- **S-149 Badges.** One mechanism: a red dot on given indexes. `_checkAuditNotifications` (`dashboard.dart:271`) lights index 20 (a teacher's My Report) from `audit_notifications` where `teacherId == uid` and unread. **Index 20 is not in the admin menu, so an admin never sees a badge or counter.** There is no unread-chat, applicants or tasks count in the shell.

### Where the layout is kept

- **S-150** `localStorage["flutter.admin_sidebar_preferences"]`: a JSON **string containing JSON** (SharedPreferences encodes twice):
  `"{\"sectionOrder\":[\"overview\",…],\"sectionExpansionState\":{\"overview\":true,…},\"favoritedItemIds\":[\"users\",…]}"`
- **S-151** `localStorage["flutter.sidebar_collapsed"]`: `true` or `false`.
- **S-152** Per browser, not per person, and **shared by every role and every account** on that browser. Saving in teacher mode overwrites the admin's section order. Unknown ids are ignored; sections missing from the saved order go last (`sidebar_service.dart:75`).
- **S-153 Already ported.** `parentWeb.ts` reads and writes both keys in the same shape (`parseSidebarPreferences`, `serializeSidebarPreferences`, `applySidebarPreferences`, `autoCollapseForSection`, `filterSidebar`, `reorderSections`); `ParentSidebar` (`ParentArea.tsx:502`) renders search, favourites, reorder, rail and reset. Use these and admins keep their layout.

### Phone width (under 800 px)

- **S-160 Drawer** (`dashboard.dart:1961-2108`): hamburger (tooltip "Menu" hardcoded), header with picture, first name and raw role, then a flat item list in the saved order, ignoring folding. **Labels are the raw English ones**, not translated. No search, favourites or section headings. "Switch Role" button at the bottom (hardcoded).
- **S-161** While the drawer or any Flutter dialog is open, `EmbeddedPageView` (`lib/core/web_cutover/embedded_page_view_web.dart`) turns off clicks on the iframe. Not needed in Next.

---

## 3. Top bar

- **S-200 Layout** (`dashboard.dart:1539`). White. Desktop: logo `assets/logo_navigation_bar.PNG`, role chips, bell, profile. Phone: hamburger, "Alluwal Education Hub" (hardcoded), swap icon, avatar.
- **S-201 Logo** grows on hover; a click only prints to the console (`:1588`).
- **S-202 Breadcrumb** (`:1505`): "Section / Item", translated, 12 px, desktop only, not clickable.
- **S-203 Back arrow:** none in the shell. Pushed Flutter screens (Profile, Settings, full-screen bridge screens) have their own.
- **S-204 Language:** no control in the shell. It is in account menu → Settings (S-232).
- **S-205 Bell** (`:1909-1940`): an icon with a hardcoded red "1". Not clickable, no data. Desktop only.
- **S-206 Name and role** beside the avatar; role badge colour red/blue/green/orange, grey for super_admin (`_getRoleColor` has no case for it, `:1893`).
- **S-207 Avatar:** `users/{uid}.profile_picture_url`, else initials, else "U". Re-read after Profile or Settings closes.

### Role switch

- **S-220 What is stored.** `localStorage["flutter.active_user_role"]` = JSON string, e.g. `"teacher"` (`lib/core/services/user_role_service.dart:127`). Used only when the account still holds that role; otherwise `user_type`. Profile cached 5 minutes. Nothing is written to Firestore. Per browser; **sign-out from the shell does not clear it**.
- **S-221 Desktop** (`lib/core/widgets/role_switcher.dart`): one chip per role, or a plain badge with a single role. Every admin has at least Administrator and Teacher. Names (hardcoded): Administrator, Super Administrator, Teacher, Student, Parent, Member, User.
- **S-222 On switch:** saves, shows "Switched to X mode" 2 s in the role's colour (hardcoded), then `_handleRoleChange` (`dashboard.dart:249`). Failure: "Failed To Switch Role Please Try" **[junk]**.
- **S-223 Where each goes.** Teacher → stays in Flutter, menu becomes the teacher menu, index 0 (S-026). Student → `/student/`. Parent → `/parent/` or the Flutter parent dashboard. Administrator → this shell, index 0.
- **S-224 Phone:** dialog "Switch Role" listing raw role keys ("admin", not "Administrator"), Cancel; "No other roles available" otherwise (all hardcoded). No "Switched to" message.
- **S-225 Role watch:** every 30 s reads the user document from the server. If the account no longer has more than one role: saves `user_type` as the active role, reloads, orange "Admin Privileges Have Been Revoked" 3 s (`:141-185`). `useWatchedRoles` in `ParentArea.tsx:869` is the Next version to adapt.
- **S-226 Coming back.** Student area writes the key, then `/app/` (`StudentDashboardHome.tsx:535`); parent area the same (`ParentArea.tsx:380`). **Teacher area's "Switch to Admin" is a plain link to `/admin/` and does not write the key** (`TeacherDashboardHome.tsx:597,690`). All three must point at the new shell and write the key.

### Account menu (`dashboard.dart:1643-1800`)

- **S-230 Items:** Profile, Settings (both hardcoded) · Change Password, Delete Account · Sign Out.
- **S-231 Profile** → `TeacherProfileScreen` full screen (1122 lines). Reads `users`, `teacher_profiles/{uid}`; photo to Storage `profile_pictures/{uid}/…`, writes `users.profile_picture_url`, `profile_picture_updated_at`. Next equivalent: `/teacher/profile/` (same fields and paths), inside the teacher shell.
- **S-232 Settings** → `MobileSettingsScreen` full screen (1644 lines): photo, change password, notification preferences, language (English/French; writes `users.language_preference` and `flutter.language_code`), dark mode, Help, About, Privacy Policy, Contact, Sign out. For admins also a phone-teaching section: "allow all teachers" switch (`app_settings/global.mobile_classes_allow_all_teachers`) and "Manage Teachers" (S-403). Next `/teacher/settings/` covers all but the admin section. Notification, prayer and dark-mode settings have no effect on admin web pages.
- **S-233 Change password** dialog (`:712-1100`), not closable by clicking outside. Hint "Please Enter Your Current Password And" **[junk]**. Fields, all with show/hide:
  - Current: "Please enter your current password".
  - New: "Please enter a new password"; under 6 characters: "Password must be at least 6 characters".
  - Confirm: "Please confirm your new password"; "Passwords do not match".
  - Requirements box: "Password Requirements" + "At Least6Characters Long N" **[junk]**.
  - Cancel / Change Password. Re-authenticates, then `updatePassword` (`:1103`). Success 4 s: "Password Changed Successfully".
  - Errors: "Current password is incorrect." · "The new password is too weak." · "Please log out and log in again before changing your password." · "Failed to change password: …" · "An unexpected error occurred. Please try again." · "Authentication error. Please log in again."
  - Writes Auth only (students also record it; not admins). A Google-only account has no password, so it always fails.
- **S-234 Delete account** dialog (`:1168-1400`): "Are you sure you want to delete your account? This action cannot be undone." plus password ("Please enter your password"). Re-authenticates, then deletes **only the Firebase sign-in**. The `users` document, classes and everything else stay, so the person still shows as active but can never sign in. Errors: "Incorrect password." · "Please log out and log in again." · "Failed to delete account: …" · "An unexpected error occurred." Decide whether admins should have this at all.
- **S-235 Sign out** (`:596-705`): confirm "Sign Out" / "Are You Sure You Want To" **[junk]**, Cancel / Sign Out. Clears the role cache, signs out, goes to the public home page `/`.
- **S-236 Error messages** are red floating bars, 5 s (`:1406`).

---

## 4. Screens

`_buildScreenForIndex` (`dashboard.dart:297-515`). Switches are `settings/<doc>` `{mode: off|allowlist|all, adminIds:[uid]}`; a missing document or an error means Flutter. Read once per page load (`lib/core/web_cutover/admin_web_cutover.dart`). Project notes say all are `all` in production; not read here, so unverified. `frame` is a random id the page echoes in messages.

| ID | Index | Screen | Next route and query | Switch | Today |
|---|---|---|---|---|---|
| S-300 | 0 | Dashboard | `/admin/home/?embed=1&frame=` | `admin_home_web_cutover` | Next |
| S-301 | 1 | Users | `/admin/users/?embed=1` | `admin_users_web_cutover` | Next |
| S-302 | 3 | Shifts | `/admin/shifts/?embed=1` | none, always on web | Next |
| S-303 | 4 | **My Shifts** | none | none | **Flutter only** |
| S-304 | 5 | Chat | `/admin/chat/?embed=1` | `admin_chat_web_cutover` | Next |
| S-305 | 6 | **Time Clock** | none | none | **Flutter only** |
| S-306 | 7 | Timesheets | `/admin/timesheets/?embed=1` | `admin_timesheet_review_web_cutover` | Next |
| S-307 | 10 | Form Builder | `/admin/form-builder/?embed=1&frame=[&view=create]` | `admin_forms_builder_web_cutover` | Next |
| S-308 | 11 | Tasks | `/admin/tasks/?embed=1` | `admin_tasks_web_cutover` | Next |
| S-309 | 12 | Classes | `/admin/classes/?embed=1&frame=` | `admin_zoom_web_cutover` | Next + bridge |
| S-310 | 15 | Notifications | `/admin/notifications/?embed=1` | `admin_send_notification_web_cutover` | Next |
| S-311 | 16 | Student Applicants | `/admin/student-applicants/?embed=1` | none, always on web | Next |
| S-312 | 17 | Teacher Applicants | `/admin/teacher-applicants/?embed=1` | `admin_teacher_applicants_web_cutover` | Next |
| S-313 | 18 | Settings | `/admin/settings/?embed=1&frame=` | `admin_settings_web_cutover` | Next + bridge |
| S-314 | 19 | Audits | `/admin/audits/?embed=1&frame=[&teacher=&month=&back=1]` | `admin_audit_web_cutover` | Next + **large bridge** |
| S-315 | 22 | **Submit Form** | none (`/admin/submit-form/` is dead, S-609) | none | **Flutter only** |
| S-316 | 24 | All Submissions | `/admin/all-submissions/?embed=1&frame=[&teacher=&month=&back=1]` | `admin_forms_submissions_web_cutover` | Next |
| S-317 | 26 | Recordings | `/admin/recordings/?embed=1` | `admin_class_recordings_web_cutover` | Next |
| S-318 | 27 | Surah Podcasts | `/admin/surah-podcasts/?embed=1` | `admin_surah_podcasts_web_cutover` | Next |
| S-319 | 28 (and 2) | Pricing & public team | `/admin/public-site-cms/?embed=1` | `admin_public_site_cms_web_cutover` | Next |
| S-320 | 30 | Curriculum Books | `/admin/curriculum-books/?embed=1` | `admin_curriculum_books_web_cutover` | Next |
| S-321 | 31 | Finance | `/admin/finance/?embed=1` | none, always on web | Next |
| S-322 | 32 | Class Presence | `/admin/no-show-alerts/?embed=1` | `admin_no_show_alerts_web_cutover` | Next |
| S-323 | 34 | Student Attendance | `/admin/student-attendance/?embed=1` | `admin_student_attendance_web_cutover` | Next |
| S-324 | 35 | Quiz Review | `/admin/quiz-review/?embed=1&frame=` | `admin_quiz_review_web_cutover` | Next + bridge |
| S-325 | 37 | Decision history | `/admin/decision-history/?embed=1` | `admin_decision_history_web_cutover` | Next |
| S-326 | 38 | Bayanah Live | `/admin/bayanah/?embed=1&frame=[&view=event&eventId=]` | `admin_bayanah_web_cutover` | Next |
| S-327 | 39 | **Quran** | none | none | **Flutter only** |
| S-328 | 40 | **Available shifts** | none | none | **Flutter only** |
| S-329 | 25 | Student Progress | `/admin/student-progress/?embed=1` | `admin_student_progress_web_cutover` | Next, but **not in the admin menu** |

Not reachable by an admin in a release build: 8, 9, 13, 14, 20, 21, 23, 29, 33, 36.

- **S-340 Keep-alive** (`:524-555`). A screen loads on first visit, then stays mounted and hidden. Going away and back keeps scroll, filters, half-typed forms, open dialogs. Hidden pages keep their live listeners. Next routing unmounts by default; **losing a half-written form or a filter on a menu click would be a visible regression**. Decide: keep pages mounted, or save state per page.
- **S-341 Reload rule** (`:579-587`). Opening Submit Form or All Submissions clears the whole cache, so **every other open screen also reloads and loses its state**. A side effect; do not copy it. Those two do always open fresh.
- **S-342 Role change** clears the cache and returns to index 0.
- **S-343 Refused index:** "This section is not available for your current role." (hardcoded).

### Flutter-only screens and their Next counterparts

The `/teacher/*` pages admit admins, but each draws its own teacher shell, so each needs a shell option (only `QuranReaderPage` has one, `renderShell`).

- **S-350 My Shifts** (`teacher_shift_screen.dart`, 977 lines). Own shifts (`teaching_shifts.teacher_id == uid`): day/week/month, clock in/out, leadership duties, programmed clock-in (`flutter.programmed_start_<shiftId>`). `TeacherShiftsPage.tsx` (1581) has the same and knows leadership shifts. The programmed clock-in is absent from it.
- **S-351 Available shifts** (`available_shifts_screen.dart`, 659 lines). `teaching_shifts` where `is_published` and `status == scheduled`; leaders also see leadership duties; claims via callable `claimShift`. `TeacherAvailableShiftsPage.tsx:67` **removes every leadership duty**, so an admin would stop seeing the duties only leaders can take. Needs the leader rule.
- **S-352 Time Clock** (`time_clock_screen.dart`, 2678 lines). Clock in/out with location, own timesheet history. `TeacherTimeClockPage.tsx` (1449) does the same against `timesheet_entries`. Money-relevant: clock-in drives leader pay. Test with an admin account.
- **S-353 Submit Form** (`teacher_forms_screen.dart`, 2272 lines). Admins see **every** form template, plus three built-ins (Admin Self-Assessment, Parent Feedback, Coach Performance Review; `:368-395`). `TeacherSubmitFormPage.tsx:365,397,443` hardcodes the role `"teacher"`, so admin-only forms would vanish, and it lacks those built-ins. Leader audits are scored from forms submitted here (S-422).
- **S-354 Quran** (`quran_reader_screen.dart`, 1153 lines). `QuranReaderPage` is the same reader, keyed by uid.

---

## 5. Messages between the pages and Flutter

All are `window.postMessage`, same origin, with a `source`, and a `frame` id Flutter checks. Frames with **no** messages: Shifts, Student and Teacher Applicants, Tasks, Users, Finance, Chat, Timesheets, Notifications, Recordings, Surah Podcasts, public-site CMS, Curriculum Books, Class Presence, Attendance, Progress, Decision history.

Class: **(a)** already possible in Next, **(b)** small rebuild, **(c)** large rebuild.

### `alluwal-admin-page` (Settings, Quiz Review, Bayanah)

`admin-embed/flutterBridge.ts` ↔ `lib/core/web_cutover/admin_web_page_frame_web.dart` (96), `admin_web_screens.dart`. Payload `{source, frame, type:"open", screen, params}` or `{type:"close"}`. Flutter pushes the named screen full screen; `close` pops it.

- **S-400 `open bayanahEvent {eventId}`** (`BayanahAdmin.tsx:64`) pushes the same Next page with `view=event`. The page already falls back to an in-page view. **(a)**
- **S-401 `close`** (`BayanahEventView.tsx:142`). **(a)**
- **S-402 `open quizCompetition`** (`QuizReviewAdmin.tsx:152`) → `AdminQuizCompetitionScreen` (483 lines + service). Month picker, division leaderboard, participation list, winners. Actions: counting window (two dates inside the month), assign a division with a reason, finalize with a reason. Callables only: `getQuizCompetitionLeaderboard`, `setQuizCompetitionWindow`, `setQuizCompetitionDivision`, `finalizeQuizCompetition`. No Next equivalent. **(b)**
- **S-403 `open mobileClassesAccess`** (`AdminSettingsAdmin.tsx:327`) → `MobileClassesAccessScreen` (428 lines). Teachers with a switch each, an "all teachers" switch, search. Writes `app_settings/global.mobile_classes_allow_all_teachers`, and `users.mobile_classes_enabled` on **every** document for that person (uid, lowercase-email id, `email` and `e-mail` matches) in one batch. Requires `user_type` admin, so an admin-teacher is refused. No Next equivalent. Also reached from S-232. **(b)**

### `alluwal-admin-home`

- **S-405 `navigate {screenIndex}`** (`adminHome.ts:42`, `AdminHomeAdmin.tsx:90` → `utils/admin_home_web_messages.dart`). Allowed: 3, 6, 7, 11, 16, 17, 24, 28; opens that item. Becomes links; 6 needs S-352. **(a)**

### `alluwal-admin-forms`

- **S-410 `openTeacherAudit {teacherId, yearMonth}`** (`AllSubmissionsAdmin.tsx:341`) → Audits full screen for that teacher and month with a back arrow. Link to `/admin/audits/?teacher=&month=&back=1`. **(a)**
- **S-411 `close`** (`AllSubmissionsAdmin.tsx:322`). **(a)**
- **S-412 `openCreateForm`** (`FormBuilderAdmin.tsx:111`) → Form Builder with `view=create`; already falls back in-page. **(a)**
- **S-413 `close {toast}`** (`FormBuilderAdmin.tsx:99`) → back, green message with that text. **(a)**

### `alluwal-admin-audit`

`admin-embed/audit/bridge.ts` ↔ `lib/features/audit/screens/admin_audit_web_frame_web.dart` (443). One action at a time; others are ignored while one is open. Without a Flutter frame the buttons are disabled. Errors: red bar with the raw error.

Flutter → page: **S-415** `reload {changed?}`, `reloadLeaders`, `generating {value}`. Plain state once everything is in Next. **(a)**

- **S-420 `generateTeachers {yearMonth}`** (`AuditAdmin.tsx`). **The teacher pay calculation for the month, run in the admin's browser in Dart.** **(c)**, money.
  1. `AdminAuditGenerateFlow` (`admin_audit_screen.dart:4499-5165`) + progress dialog (`:9324-9721`): teacher list from `OptimizedTeacherLoader` (`audit_performance_optimizer.dart`): `users` by `role`/`user_type` teacher, **plus admins who are the teacher on a class with students**. Search, All / New only / Clear, "has audit" mark, "Generate (n)".
  2. `TeacherAuditService.computeAuditsBatch` (`teacher_audit_service.dart:198`). Loads the whole month for the whole school: `teaching_shifts` **and archived shifts** (`shift_archive_reader.dart`), `timesheet_entries` by `created_at`, `form_responses` by `yearMonth`, `tasks` by `dueDate`, `users`, `subject_hourly_rates` (5-minute cache).
  3. **Writes to `teaching_shifts` first**: missed classes that have a real, non-rejected clock-in become `partiallyCompleted` with `status_repaired_missed_with_timesheet: true` (`:1619`), for every teacher in the month, not only those picked.
  4. Per teacher (`_buildAuditFromCache :760`): approved leave; completed/missed/cancelled/excused; punctuality; form acceptance and rejection reasons (`:1261-2070` + `lib/core/audit/teaching_form_acceptance_for_month.dart`, `teaching_form_classification.dart`, `makeup_class_attestation.dart`, `readiness_form_kpi.dart`, `audit_assignment_metrics.dart`, `teacher_leave_periods.dart`); pay through the shared aggregator (`:72,2338`); issues, score, tier.
  5. `_writeAuditsBatch` (`:919`) merges with the existing `teacher_audits/{uid}_{yyyy-MM}`: keeps evaluation, factors, status, reviews, change log, overrides, acknowledgement, chat id and adjustments; replaces the computed figures (`:2177-2270`).
  6. "Generated N audit(s). … in Ns", or an error list. The reload message follows.
  - About 2,450 lines in the service, about 1,100 in helpers, and the 1,588-line model whose `toMap` is the stored shape.
  - **Month boundaries use the admin's browser timezone** (`_parseYearMonth :2071`, ±1 h). Two admins in different countries can get different totals. A rebuild must fix one zone; that can move classes at the edge of a month, so compare with stored audits first.
  - Closing the tab stops it part-way; the repair in step 3 may already be saved.
  - Ported already: session and pay rules (`shiftSessionAggregator.ts`, `functions/utils/shiftSessionAggregator.js`, with tests) and reading/adding up a stored audit (`adminAuditPay.ts`, 820 lines). **Not ported anywhere, functions included:** form acceptance, issues/scoring, repair, merge.
  - `docs/migrations/admin-audit/PARITY.md` says generation "is never re-implemented in the browser". The safest home is a callable, since S-424 needs the same code.
- **S-422 `generateLeaders {yearMonth}`** (`LeaderAudits.tsx:206`) → `AdminAuditService.generateAdminAudits` (`admin_audit_service.dart`, 484 lines, + `admin_audit_compliance_config.dart`). Callable `getLeaderPayMonth`, `users` (admins, super_admins, `is_admin_teacher`, plus that callable's leaders), `form_responses` by month, `tasks` by due date; form compliance, task and overall scores; batched merge into `admin_audits/{uid}_{yyyy-MM}`. Pay comes from the server. If the callable fails it continues with no leaders. **(b)**
- **S-423 `exportExcel {auditIds, months, allTime, yearMonth}`** → `_ExportDialog` (`admin_audit_screen.dart:8862-9322`): teacher filter, "all months" (reads every `teacher_audits` document to list the months). Then `AdvancedExcelExportService.exportToExcel` (`advanced_excel_export_service.dart:217`). File `teacher_audit_report_{month|all_months}_{timestamp}.xlsx`, English/French headings in part. **(c)**, but self-contained.
  - Six sheets: **Dashboard** (average score, hours, payroll, issues; a row per teacher; awards), **Activity** (a row per class: hours, form, payment source, base, adjustment, final pay), **Payment** (per teacher and subject, penalties, bonuses, net, adjustment, final; issues table), **Evaluation** (a column per factor), **Reviews** (coach/CEO/founder), **Leave Requests** (`form_responses` with `formId == leave_request`, one query per teacher). About 1,050 lines used; the other ~3,500 are never called.
  - The rows can come from `buildClassLogRows`/`payFigures` in `adminAuditPay.ts`. `xlsx.ts` writes plain sheets only: no colours, bold, merged cells, number formats or second table on a sheet. Either extend it or agree a plain workbook, which would make this **(b)**.
- **S-424 `openDetail {auditId, tab}`** (`AuditDetail.tsx:132,145,153-155`; tabs 1 Teaching forms, 2 Assignments, 3 Evaluation, 0 full) → `AuditDetailFullPanel` (`audit_detail_panel.dart`, 972 lines + ~2,900 in tabs). **(c)**
  - Already in Next: header, acknowledgement, dispute summary, class log, payment summary, share text. To build: tabs 1-3, overview, change log.
  - **Teaching forms** (`audit_forms_tab.dart`, 855): accepted / rejected by reason; opens on the first make-up form awaiting a decision. **Approve / Reject** writes `form_responses.makeupApprovalStatus`, `makeupRejectionReason`, `makeupReviewedAt`, `makeupReviewerAdminId/Name`. **Accept selected** with a reason writes `teacher_audits.adminFormAcceptanceOverrides` and the same fields; hidden from November 2026 on (strict clock policy). **All three then rerun the S-420 calculation for that teacher** (`recomputeSingleAuditPreservingCoach :3569`) and change pay. They cannot be ported without S-420.
  - **Evaluation** (`audit_evaluation_tab.dart`, 606): same save as S-426. Disabled while make-up decisions are pending.
  - **Assignments** (184): read-only counts and answers.
- **S-425 `reviewMode {auditIds, months, allTime}`** → `AdminAuditReviewScreen` (339 lines): list with search and All / Pending / Done beside the S-424 panel. Small once the panel exists. **(b)** after S-424.
- **S-426 `editEvaluation {auditId}`** → `CoachEvaluationScreen` (907 lines, right-hand panel). Factors scored 0-5 or N/A with outcome, pay cut and action plan; suggested scores from the Bi-Weekly Coachees form (template `0Nsvp0FofwFKa67mNVBX`, matched on teacher name, `:2829`); bonus/penalty lines (penalty needs a reason code, "other" needs a note; `payment_line_dialog.dart`); advance payments loaded from form `ILMi0ShOhMvL6UUvXGLO`. **(b)**, upper end, money.
  - Refused while make-up decisions are pending, with a message.
  - Save (`updateAuditFactors :3218`, then `syncAuditAdvancePayments :3479`): `auditFactors`, `coachScore`, `overallScore = 0.6 × automatic + 0.4 × coach`, `performanceTier`, `status: coachSubmitted`, `paymentSummary` with recalculated net, `changeLog`, `coachEvaluation` stamp. Then S-433.
- **S-427 `review {auditId}`** → dialog in `AdminAuditReviewFlow` (`admin_audit_screen.dart:4236-4474`): CEO or Founder; Approve / Needs revision / Reject; comment defaults to "reviewed". `submitReview :3967` writes `reviewChain.ceoReview` or `.founderReview` and `status` (CEO approve → `ceoApproved`, otherwise `coachSubmitted`; Founder approve → `completed`, otherwise `ceoApproved`). Approve also does S-433. Any admin can pick either role. **(b)**
- **S-428 `dispute {auditId, readOnly}`** → `teacher_dispute_resolution_dialog.dart` (255): Accept / Reject, response required, "clear the teacher's confirmation", "notify the teacher". `resolveTeacherDispute :3898` writes `reviewChain.teacherDispute`, restores the earlier status, may delete `teacherAcknowledgedAt`, then S-433. Accepting changes no figures. **(b)**
- **S-429 `openChat {auditId}`** → makes sure the teacher's Admin Support thread exists, stores `discussionChatId`, opens the chat with a drafted audit summary. Next has `ensureSupportThread` and `auditDetailedMessage`, but **`/admin/chat/` takes no "open this chat" or draft in its address**. Add that. **(b)**, very small.
- **S-430 `openLeaderEvaluation {auditId}`** → `AdminAuditEvaluationWorkspace` (332 + ~1,200 in tabs + 237 taxonomy): forms scores by theme, task scores, context forms, summary. Saves itself 0.5 s after each change to `admin_audits.adminEvalScores` and `adminEvalSectionComments`. Reads `form_responses` and `tasks` for the month. Pay, CEO notes and breakdown are already in Next. **(b)**, upper end.
- **S-431 `openSubmissions {teacherId, yearMonth}`** → `/admin/all-submissions/?teacher=&month=&back=1`. **(a)**
- **S-432 `close`.** **(a)**
- **S-433 Teacher notification**, shared by S-424, 426, 427, 428 (`_createAuditNotification :2986`): `audit_notifications/{auditId}_{status}`, callable `sendAuditNotification`, and a message in the Admin Support thread (always English). Needs one Next helper. The pieces exist: `auditNotificationBody` (`adminAudit.ts:787`), `ensureSupportThread`, `sendMessage` (`adminChatData.ts`). **(b)**

### `alluwal-admin-classes`

`admin-embed/classes/bridge.ts` ↔ `lib/features/zoom/screens/admin_zoom_web_frame_web.dart` (189).

- **S-440 `join {shiftId}`** → `VideoCallService.joinClass` (`lib/core/services/class_video_service.dart:541`). Opens 10 min before to 10 min after. Zoom: callable `getZoomJoinInfo` with `activeRole`; computers with a hub-routed class open the Zoom app (`zoommtg://`), otherwise `/app/zoom_meeting.html`; waiting room with countdown while the hub reconnects. RealtimeKit: `getRealtimeKitJoinToken`. **(a) with adjustments:** `TeacherClassroomPage.tsx` does all of this and admits admins, but:
  - its return address is fixed to `/teacher/classes/` (`:491`);
  - it opens `/zoom_meeting.html` at the site root, which is **not** cross-origin isolated; parents use `/app/zoom_meeting.html` for that reason (`parentClasses.ts:132`);
  - it does not send `activeRole`. The server then treats an admin as admin unless they are that class's teacher (`functions/handlers/zoom.js:303`).
- **S-441 `openRecordings`** → `/admin/recordings/`. **(a)**
- **S-442 `pickTeacher {selectedId}`** → searchable teacher dialog (`EmployeeSelectionDialog`, `create_shift_dialog.dart:3910`). Replies `teachersLoaded`, then `teacherPicked {teacher:{id,email,firstName,lastName}}`. **(b)**, very small.
- **S-443 `pickDateRange {start, end}`** → Material range picker, one year back to two years ahead. Replies `dateRangePicked {start, end, label}`. **(b)**, very small.

### Dependencies that are not messages

- **S-445** `ClassesAdmin.tsx:280` and `cmsUi.tsx:163,175`, `SurahPodcastsAdmin.tsx:237` read the **parent window's** width to choose phone or desktop layout. With the shell in the same window the content is narrower than the window; check the breakpoints.
- **S-446 Guest link.** `guestJoinLink(flutterHref(), id)` (`adminClasses.ts:519`, `classes/bridge.ts:69`) builds the link from the **parent page's address**. Opened inside a Next shell, a shared link would become `/admin/classes/?guestShift=…`, which a guest cannot open. Point it at `/classroom/join/?guestShift=` (exists, public) and keep `/app/?guestShift=` working for links already sent. **(a), must not be missed.**
- **S-447** Admin Settings shows the app version by reading Flutter's script tag in the parent page (`AdminSettingsAdmin.tsx:41-50`). Blank without Flutter. **(b)**, trivial.
- **S-448** "Reload" buttons reload the top window (`TasksAdminPage.tsx:128`, `UsersAdminPage.tsx:132`). Fine as is.
- **S-449** `web/zoom_meeting.html:704,984` posts the string `alluwal-zoom-left` to its parent when someone leaves an embedded class. No Next code listens for it. It does not matter while the class opens as a full page with a return address, as the Next classrooms do.

---

## 6. Global behaviours for a signed-in web admin

- **S-500 Online status** (`role_based_dashboard.dart:79-135`): `users/{uid}` `is_online`, `last_seen`; at start, every 60 s, offline when hidden or closed, at most every 20 s. Chat and Users show it. `usePresenceHeartbeat` (`ParentArea.tsx:831`) is an exact port. **Without it every admin shows offline.**
- **S-501 Push notifications:** none on the web; setup is phones only (`notification_service.dart:37`).
- **S-502 Class reminders, prayer notifications:** phones only.
- **S-503 Session timeout:** none found.
- **S-504 New version:** inline script in `web/index.html:80-125`. Compares 352 with `localStorage.flutter_web_version`, clears caches, removes service workers, reloads. Only at page load; an open tab stays on the old version. The Remote Config forced update is phones only. Next pages are `no-cache` and need nothing at load.
- **S-505 Connectivity:** one check at start (S-013). Ongoing monitoring does nothing on the web (`connectivity_service.dart:183`).
- **S-506 Flutter watchdog:** `web_app_stability_service_web.dart` probes `users/{uid}` every 20 s when idle and restarts a stuck Firestore; a banner offers Recover / Reload. Works around a Flutter web fault; not needed.
- **S-507 Keyboard:** Ctrl+K / Cmd+K opens the command palette (`dashboard.dart:1443`, `command_palette.dart`, 133 lines): "Type to search...", "No results" (hardcoded), the admin's menu items translated. Mouse only: no arrows, no Enter. Very likely does nothing once focus is inside a page, because the iframe gets the key (unverified in a browser). No other shortcuts.
- **S-508 Analytics:** none in Flutter. Next logs Firebase `page_view` on every route (`AnalyticsTracker.tsx`), so framed admin pages are counted today. A shell that navigates by route changes the numbers.
- **S-509 Error logging:** `lib/core/services/error_reporting_service.dart` collects uncaught errors with user, page trail and stack and writes them in batches to `error_logs/{id}`. Admins may write there only through the admin catch-all rule (`firestore.rules:1469`). Read with `functions/scripts/dev/query_error_logs.js`. **Next has no error logging at all**, so this trail ends for admins unless a small version is built. **(b)**, very small.
- **S-510 Title, icon:** "Alluwal Education Hub" on every screen; never changes; `noindex`. `/admin/` is `noindex` in Next too.
- **S-511 Unread counts:** none in the shell (S-149, S-205).
- **S-512 Language:** adopts `users.language_preference` at sign-in; the shell redraws at once when changed in Settings. Framed pages keep the old language until reloaded.
- **S-513 Dark mode:** `flutter.theme_mode`. Changes Flutter's own surfaces; framed pages stay light. Next's teacher pages use another key, `alluwal-theme`.
- **S-514 Headers.** `/app/` is cross-origin isolated for Zoom; `apps/web/scripts/package-hostinger.mjs:56-97` adds a matching header to 25 admin routes so Flutter may frame them. Keep both while Flutter or the fallback exists. `/app/zoom_meeting.html` and `/app/realtimekit_meeting.html` are used by `/parent/` and by S-440, so **`/app/` cannot be removed**.
- **S-515 Links into `/app/` from outside:** the welcome e-mail button (`functions/handlers/enrollments.js:1220`), bookmarks, S-001. `/app/` needs to forward admins to the new shell, as it does for students.

### Reusable in Next

`ParentArea.tsx` (917 lines) and `parentWeb.ts` (406) already give: gate, sidebar with search/favourites/reorder/rail/reset on the same storage keys, role chips, account menu, presence, 30 s role watch. Missing: command palette, breadcrumb, change password (a dialog exists in `TeacherSettingsPage.tsx`), delete account, page keep-alive.

---

## 7. Broken or dead today

Shown to admins:

- **S-600** The bell always shows "1" and does nothing (S-205). Drop it or make it real.
- **S-601** Refresh, Back and bookmarks lose the current screen (S-010).
- **S-602** Opening All Submissions or Submit Form reloads every other open screen (S-341).
- **S-603** Delete Account leaves an active-looking user who can never sign in (S-234).
- **S-604** Coach evaluation panel (S-426) **says "submitted" even when nothing was saved**: `coach_evaluation_screen.dart:140-160` ignores the `false` both calls return on failure. The Evaluation tab (S-424) checks it.
- **S-605** A **super_admin sees almost no forms** in Submit Form: the "admins see everything" test compares with `admin` only and `super_admin` is not mapped to it (`teacher_forms_screen.dart:105-125,237,272-290`). From code; no super_admin account was checked.
- **S-606** Excel error, review error and "open chat" error show "Error E"-style text with the real reason dropped.
- **S-607** Untranslated or junk text: S-102, 107, 108, 120, 122, 123, 125, 127-129, 131, 133, 145, 146, 160, 222-225, 230, 233, 235; grey super_admin badge (S-206).
- **S-608** Collapsed rail shows no items until hovered (S-148). Layout shared between roles and people on one browser (S-152).

Dead code or unreachable pages:

- **S-609** Behind `AdminRouteGate`, never rendered: `/admin/` (`app/admin/page.tsx`), `AdminDashboardShell.tsx` (469), `/admin/circles/`, `/admin/invoices/`, `/admin/routing-control/` (`RoutingControlAdmin.tsx`, 679), `/admin/submit-form/` (`SubmitFormAdmin.tsx`, 712: lists forms but has no code that saves one). Do not build on the old shell: its Settings links go to `/app/#/login`.
- **S-610** `ops.`, `routing.` and `control.alluwaleducationhub.org` redirect to `/admin/routing-control/`, which goes to `/app/`. The routing control tool is unreachable.
- **S-611** Student Progress for admins (index 25) is built and switched, but no menu item opens it.
- **S-612** Unused Flutter: `navigation_menu.dart`, `top_nav_bar.dart`; `RoutePersistenceService` (only ever cleared); `TeacherDashboard`, `StudentDashboard` in `role_based_dashboard.dart:610-635`; `_AuditDetailSheet` and what only it uses in `admin_audit_screen.dart` (link form, apply penalty, create shift from a form); `submitCoachEvaluation`, `editAuditField`; ~18 Excel sheets. `updatePaymentAdjustment` runs only from the old Flutter Audits list. Do not port these.
- **S-613** Index 9 repeats All Submissions. Index 2 repeats 28.

---

## 8. Size of each dependency

Lines are the Dart to replace, not counting reused services.

| ID | Dependency | Class | Dart lines | Already in Next |
|---|---|---|---|---|
| S-420 | Generate teacher audits | **(c)** money | ~2,450 service + ~1,100 helpers + 1,588 model + ~1,060 dialogs | pay aggregator, audit reader, class-log rows |
| S-424 | Audit panel: forms, assignments, evaluation, change log | **(c)** money, needs S-420 | ~3,900 | header, class log, payment, dispute summary |
| S-423 | Excel export | **(c)**; (b) if a plain workbook is accepted | ~460 dialog + ~1,050 sheets | rows and totals, unstyled writer |
| S-426 | Coach evaluation panel | (b), upper end, money | 907 + ~220 + ~250 service | penalty codes, net-pay maths |
| S-430 | Leader evaluation workspace | (b), upper end | ~1,770 | pay, notes, breakdown |
| S-422 | Generate leader audits | (b) | ~550 | `getLeaderPayMonth` |
| S-402 | Quiz competition | (b) | ~570 | callables |
| S-403 | Phone-teaching access (+ switch in S-232) | (b) | ~570 | none |
| S-425 | Review Mode | (b), after S-424 | 339 | list data |
| S-427 | CEO / Founder review | (b) | ~300 | none |
| S-428 | Dispute answer | (b) | ~325 | summary |
| S-433 | Teacher notification helper | (b) | ~160 | text, chat functions |
| S-429 | Open chat with a draft | (b), very small | ~60 | thread, text |
| S-442, S-443 | Teacher and date pickers | (b), very small | ~350 | similar pickers |
| S-447 | App version text | (b), trivial | 0 | |
| S-509 | Error logging | (b), very small | ~200 | none |
| S-353 | Submit Form for admins | (b) | 2,272 | teacher page; needs role + 3 built-in forms |
| S-351 | Available shifts for leaders | (b), very small | 659 | teacher page; needs leader rule |
| S-350, 352, 354 | My Shifts, Time Clock, Quran | (a) + shell option | 4,808 | teacher pages |
| S-231, 232 | Profile, Settings | (a) + shell option | 2,766 | teacher pages |
| S-440 | Join a class | (a), three adjustments | 887 + 350 | `TeacherClassroomPage` |
| S-400, 401, 405, 410-413, 415, 431, 432, 441, 446 | Navigation, close, reload, guest link | (a) | small | routes exist |

The shell itself (sections 2, 3 and 6) is (b): most of it exists in `ParentArea.tsx`.

### What stops an admin working without Flutter

1. **Audits.** No teacher or leader audit can be generated, make-up form decided, evaluation saved, review approved, dispute answered or Excel exported. This is how monthly pay is settled.
2. **Submit Form** for admin-only forms, which feed leader audits.
3. **Leadership duties** in Available shifts.
4. **Quiz competition** and **phone-teaching access**.

Everything else has a Next page or is a small adjustment.

### Suggested order

1. Build the shell behind one new switch, with the (a) items, and the teacher pages given a shell option.
2. Small (b) items: pickers, chat link, phone access, quiz competition, Submit Form role, leader duties, leader audits, review, dispute, notification helper.
3. Audit calculation as a callable, checked against stored audits for several past months with no differences, then the audit panel and evaluation.
4. Excel export.

If the shell is wanted before step 3, keep the Flutter audit screen as a fallback: a link from Audits to `/app/`. It needs a way to open `/app/` at Audits (S-010: none today) and `/app/` not forwarding that visit to the new shell. Only the admins who do audits would then download Flutter.

### Decisions for the owner

- Keep pages alive between menu clicks, or save state per page (S-340)?
- Drop or build the bell (S-600)? Keep Delete Account for admins (S-234)?
- Excel: match today's styling, or a plain workbook (S-423)?
- Which timezone sets the audit month (S-420)?
- Add Student Progress to the menu (S-611)?
