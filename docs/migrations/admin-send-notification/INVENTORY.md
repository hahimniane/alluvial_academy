# Send Notification — Flutter inventory

Source: `lib/features/notifications/screens/send_notification_screen.dart` (dashboard case 15); callable `sendAdminNotification` (`functions/handlers/notifications.js`).
Next route: `/admin/notifications` (embedded), switch `settings/admin_send_notification_web_cutover`. Port: `apps/web/src/components/admin-embed/SendNotificationAdmin.tsx`, logic `apps/web/src/lib/adminSendNotification.ts`.

| ID | Flutter behaviour |
|---|---|
| S-1 | Title "Send Notification"; two read-only Zoom panels above a form (left) and a user picker (right). |
| S-2 | Users: `users where is_active == true`, sorted by "first last" (code-unit order); load error snackbar. |
| S-3 | "Send To" radios: Individual User / All Users In Role / Selected Users. |
| S-4 | Role mode: "Select Role" dropdown (Teachers, Students, Parents, Admins), hint "Choose a role"; the right panel is hidden; switching to role clears picked users. |
| S-5 | The role dropdown and the list's role filter share one value; it travels as `recipientRole` even in individual/selected mode. |
| S-6 | Title and message fields with inline errors "Please enter a title" / "Please enter a message"; role error "Please select a role". |
| S-7 | "Also Send As Email Notification" checkbox with subtitle. |
| S-8 | Send button (spinner while sending). |
| S-9 | Right panel: "Select User"/"Select Users", search (AppSearch: both name orders, email, phone + country code, uid, kiosk code), "Filter By Role" (All Roles + 4 roles). |
| S-10 | Selected mode shows "{n} users selected". |
| S-11 | Rows: avatar coloured by role with the first initial, "first last", "email • Role"; radio (individual) or checkbox (selected); tapping the row toggles. |
| S-12 | Recipient check after the form validates: "Please select at least one recipient". |
| S-13 | Callable `sendAdminNotification` with `{recipientType, recipientRole, recipientIds, notificationTitle (trim), notificationBody (trim), sendEmail, adminId}`. |
| S-14 | Success: green snackbar with the server `message` (or "Notifications sent successfully"); results dialog when `results` present (total, push success/failed, email sent/failed only when email was ticked), OK. |
| S-15 | After success: title, message, picked users and email tick cleared. |
| S-16 | Failure: red "Error sending notification"; the form is kept. |
| S-17 | Zoom capacity panel: `admin_notifications` orderBy createdAt desc limit 25, type `zoom_hub_capacity_forecast`, not resolved, `open != false`, top 3; hidden when none; card "{n} future Zoom risk(s)", "Through {horizonEnd}", body. |
| S-18 | Forecast details dialog: When, Horizon, Problem count, Summary, Problems (numbered) or "No problem details available.", Close. |
| S-19 | Guardrail panel (always shown): type `zoom_hub_shift_guardrail`, top 5; loading / error / empty texts; card class name, "teacher • actor", time `yyyy-MM-dd HH:mm`. |
| S-20 | Guardrail details dialog: Attempted by, Email, Operation, When, Warning shown, Entered shift information (each field), Close. |
| S-21 | Zoom panel texts are English-only in Flutter. |
