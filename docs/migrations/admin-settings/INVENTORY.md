# Admin Settings — Flutter inventory

Source: `lib/features/settings/screens/admin_settings_screen.dart`, `lib/features/shift_management/services/mobile_classes_access_service.dart`, `lib/core/constants/build_info.dart` (dashboard case 18, admins only).
Next route: `/admin/settings` (embedded), switch `settings/admin_settings_web_cutover`. Port: `apps/web/src/components/admin-embed/settings/AdminSettingsAdmin.tsx`, logic `apps/web/src/lib/adminSettings.ts`.
"Manage teachers" (`MobileClassesAccessScreen`, who may teach from the phone app) is a class setting and stays the Flutter screen; the Next page asks Flutter to push it full screen, as the Flutter screen did.

| ID | Flutter behaviour |
|---|---|
| S-1 | Access: admin, super_admin, or admin among available roles; otherwise "Access Restricted". |
| S-2 | Header: settings icon, "Admin Settings", "Configure Application Settings", grey bottom border. |
| S-3 | Load `settings/admin` once: `notification_email` (else ""), `no_show_notify_all_admins` (on unless literally false), `no_show_recipient_admin_ids`. Spinner while loading; failure → snack "Error Loading Settings E". |
| S-4 | "Notification Settings" (English): label "Notification Email", hint "email@example.com", helper "This Email Will Receive Notifications For". |
| S-5 | Save Changes (200 wide, blue, spinner while saving): validates — empty allowed, else `^[\w-\.]+@([\w-]+\.)+[\w-]{2,4}$` or "Please enter a valid email address" — then merges `{notification_email: trimmed, updated_at: serverTimestamp}` into `settings/admin`; green "Settings Saved Successfully" / red "Error Saving Settings E". Enter in the field does nothing. |
| S-6 | "No-Show Alert Recipients": card with amber bell, "Notify all administrators", "Turn off to choose which administrators receive no-show alerts.", switch. |
| S-7 | Switch change saves at once: merge `{no_show_notify_all_admins, no_show_recipient_admin_ids, updated_at: serverTimestamp}`; turning it off loads the admin list. Switch and boxes disabled while saving; failure red "Error Saving Settings E". |
| S-8 | Admin list (when notify-all is off): users with `user_type == 'admin'`, `secondary_roles` contains admin, or `is_admin_teacher == true`; merged by id, inactive skipped, name "first last" else `e-mail` else id, sorted by lower-cased name; spinner while loading; "No administrators found" when empty; checkbox rows (max 260 high) that save on every tick. |
| S-9 | Red "No administrators selected — all administrators will still be notified until you select at least one." when none ticked. |
| S-10 | "Mobile Classes" (English): card with tablet icon, "Allow teachers to teach from mobile", "Enable for all teachers, or restrict to selected teachers.", switch on live `app_settings/global.mobile_classes_allow_all_teachers` (disabled while loading or updating). |
| S-11 | Switch → merge `{mobile_classes_allow_all_teachers, updated_at: serverTimestamp}` into `app_settings/global`; green "All teachers can now teach from the mobile app." / "Mobile app classes are now restricted to selected teachers."; red "Failed to update mobile classes setting: {e}". |
| S-12 | "Manage teachers" (outlined) pushes `MobileClassesAccessScreen`; status line "Currently enabled for all teachers." / "Currently enabled only for selected teachers.". |
| S-13 | "About" (English): grey card, "New version" and the Flutter build number (`WEB_BUILD_VERSION`, the `?v=` of the build), else "Not set". |
| S-14 | Localized: header, field label/helper, Save Changes, no-show card, snacks for settings; the rest is English in both languages. |
