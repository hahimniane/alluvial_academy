# Admin console frame: parity

The frame around every admin screen (menu, top bar, account menu) moves from
the Flutter dashboard to the Next.js page `/admin/`. Screens are not changed:
ported screens are the same pages, in the same frames; the remaining Flutter
screens are drawn by the Flutter app in one shared frame (`name="alluwal-admin-pane"`).

Switch: `settings/admin_shell_web_cutover` `{mode: off|allowlist|all, adminIds}`.
Both apps read it and fail closed. Rollback: `node prod_switch.js shell off`;
admins land on the Flutter dashboard again on their next page load.

| Inventory | Behaviour | Next console | Checked |
|---|---|---|---|
| S-001 | Admin signing in on the web lands on the dashboard | Flutter forwards to `/admin/` when the switch names them; a `?joinShift=` link stays in Flutter | dev, both switch states |
| S-100–S-136 | Menu: sections, items, order, labels (en/fr), colours | `adminShell.ts` `ADMIN_MENU`; unit test compares with `sidebar_config.dart` | unit + dev |
| S-140–S-153 | Search, favourites, fold/reorder sections, Reset Layout, narrow rail | `AdminSidebar.tsx`, same browser keys (`flutter.admin_sidebar_preferences`, `flutter.sidebar_collapsed`) | dev |
| S-200–S-202 | Logo (goes to Dashboard), title, breadcrumb | top bar | dev |
| S-205 | Bell with a fixed red "1", no data | not carried over (it never worked) | — |
| S-206–S-207 | Name, role, avatar from `profile_picture_url`, initials | account button; profile re-read when Profile/Settings closes | dev |
| S-220–S-226 | Role chips; switching saves `flutter.active_user_role` and opens the Flutter app | same key, then `/app/` | dev |
| S-230–S-235 | Profile, Settings, Change Password, Delete Account, Sign Out (confirm, then `/`) | Profile/Settings are the Flutter screens in the pane; the rest are dialogs here | dev |
| S-300–S-328 | Each screen; ported ones keep their state once opened; All Submissions and Submit Form open fresh | `AdminPanes.tsx` | dev, every menu item |
| S-400–S-449 | Page requests: go to a screen, one teacher's audit, create form, Bayanah event, close + toast | `parsePageRequest`; overlays as before | unit + dev |
| S-500 | Phone width (< 800 px): menu as a drawer | drawer | dev 390 px |
| S-504 | Language follows `flutter.language_code` / profile | same, and follows a change made in Settings | dev fr/en |
| S-506 | Presence heartbeat | shared `usePresenceHeartbeat` | code |
| S-507 | Role watch every 30 s; losing admin sends them back | `useWatchedRoles` | code |
| — | Joining a class from the pane opens the meeting in the whole window and returns to Classes | `zoom_meeting_screen_web.dart`, pane only | code |
| — | Starting the Flutter app no longer moves the saved sign-in out of localStorage (other open pages saw a sign-out) | `web/index.html` | dev, before/after |

Known: Ctrl/Cmd+K does not open the screen finder while the cursor is inside
a framed page (same as before). Delete Account still removes only the
sign-in (S-234, unchanged).
