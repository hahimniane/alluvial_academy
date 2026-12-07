# Admin home — Flutter inventory

Source: `lib/features/dashboard/screens/admin_dashboard_screen.dart` (`AdminDashboard`, admin branch: `build`, `_buildWelcomeHeader`, `_buildAdminDashboard`, `_buildMobileAdminDashboard`, `_buildMobileAdminWelcomeCard`, `_buildLeaderWorkSummaryCard`, `_buildLeaderAttendanceOverviewCard`), `lib/features/dashboard/widgets/admin_cards/admin_action_cards.dart`, `announcements_admin_card.dart`, `public_website_tools_card.dart`, `lib/features/dashboard/services/leader_attendance_service.dart`, `lib/core/services/announcement_service.dart`, `lib/core/widgets/announcements_card.dart` (`AnnouncementTile`), `lib/core/models/announcement.dart`. Dashboard case 0.
Next route: `/admin/home` (embedded), switch `settings/admin_home_web_cutover`. Port: `apps/web/src/components/admin-embed/admin-home/`, logic `apps/web/src/lib/adminHome.ts`. Flutter side: `AdminHomeEntry` + `AdminHomeWebFrame` (`lib/features/dashboard/screens/`).

## Who sees what at index 0 (web)

| ID | Flutter behaviour |
|---|---|
| H-1 | `AdminDashboard` reads the active role (`UserRoleService.getCurrentUserRole`, the role switcher's saved role). Teacher → `TeacherHomeScreen`; admin / super_admin → admin view; student / parent / other → their own legacy layouts. |
| H-2 | On the web, teachers, students and parents are already routed to their Next areas by earlier cutovers; an admin switched to teacher still reaches index 0 and gets the teacher home. |
| H-3 | Native apps (phones) build the same widget. `MobileDashboardScreen` also builds `AdminDashboard` directly. |

## Layout

| ID | Flutter behaviour |
|---|---|
| H-4 | Wide screens (window ≥ 600 px): 24 px padding; welcome header scrolls with the page; then cards in one column with 24 px gaps; Pending timesheets + Overdue tasks side by side, Recent submissions + Upcoming shifts side by side (top-aligned). |
| H-5 | Narrow screens (window < 600 px): 16 px side padding, mobile welcome card, every card full width, 16 px gaps; pull-to-refresh reloads user data and leader attendance. |
| H-6 | Card order: Announcements, Pending timesheets, Overdue tasks, Recent submissions, Upcoming shifts, Scheduled work, Leader attendance, Applicants to review, Public pricing & team. |
| H-7 | The whole page is text-selectable (`SelectionArea`). |

## Welcome header (English in every language)

| ID | Flutter behaviour |
|---|---|
| H-8 | Wide: gradient by role (admin purple #667EEA→#764BA2; super_admin and anything else grey #6C757D→#495057), "Welcome Back, {first_name ?? 'User'}", "You're signed in as {Administrator / Super Administrator}", role message ("Manage your educational institution with powerful admin tools." for admin, "Welcome to Alluwal Education Hub." otherwise), white role icon (admin shield, person otherwise). |
| H-9 | Narrow: blue gradient card, greeting by hour (morning < 12, afternoon < 17, evening < 21, night), first name (`first_name ?? name ?? 'Admin'`), "You're managing as {role}", dashboard icon, "Quick actions are available below." |

## Action cards (shell: white, tinted border, icon chip, title, content, right-aligned "view all" with an arrow)

| ID | Flutter behaviour |
|---|---|
| H-10 | Pending timesheets (purple): live `timesheet_entries` where status == pending limit 5; row "{student_name ?? subject, else 'Pending'} • {date}"; "Timesheet review" → index 7. |
| H-11 | Overdue tasks (teal): live `tasks` where dueDate < now limit 20; drops status containing "done"; first 5; row "{title ?? 'Task'} • Due {yyyy-MM-dd}"; "Open tasks" → index 11. |
| H-12 | Recent submissions (sky): live `form_responses` orderBy submittedAt desc limit 5; row "{formTitle ?? form_title ?? title ?? 'Form'} • {yyyy-MM-dd}"; "All submissions" → index 24. |
| H-13 | Upcoming shifts (amber): live `teaching_shifts` where shift_start ≥ now orderBy shift_start limit 5; row "{first student ?? 'Shift'} • {subject_display_name ?? subject} • {yyyy-MM-dd}"; "Open shifts" → index 3. |
| H-14 | List card states: 5 grey placeholder rows while waiting; grey error line on failure ("Error loading …"); grey empty line ("No pending timesheets", "No overdue tasks", "No submissions yet", "No upcoming shifts"). |
| H-15 | Applicants to review (red): live pending `enrollments` (metadata.status, limit 20) sorted by metadata.submittedAt desc (undated last), 5 rows "{student.name ?? studentName ?? 'Student'} • {programTitle ?? subject}", "View students" → 16; then live pending `teacher_applications` orderBy submitted_at desc limit 20, 5 rows (name, else email, else "Applicant"), "View teachers" → 17. A section shows nothing until its data arrives or when its query fails; an empty section shows "No student applicants" / "No teacher applicants". "Review applications" → 16. |
| H-16 | Public pricing & team (green): description line; spinner, then "Team on website: {n}" (`public_site_cms_team` size; a refused read is 0); "Open editor" → index 28. |
| H-17 | Card navigation goes through the dashboard's `_onItemTapped`, which refuses sections the role does not have with "This section is not available for your current role." |

## Leader cards (one shared month load)

| ID | Flutter behaviour |
|---|---|
| H-18 | Data: this calendar month's leader duties (`shift_category in [leadership, meeting, training]`) from `teaching_shifts` AND `teaching_shifts_archive` (merged by id, archive refusal tolerated); keeps non-teaching, non-cancelled ones with a teacher_id and times (category = shift_category ?? category); timesheets by shift_id in batches of 10. |
| H-19 | Per leader: scheduled, completed (any clock-out), absences (ended and never clocked in), late (first clock-in status "late" or > 5 min after start); live state working / late now / awaiting clock-in / scheduled later / off duty; sorted by urgency then name. |
| H-20 | Scheduled work: title + subtitle, "Open time clock" (top right on wide, under the title on narrow) → index 6; thin progress bar while loading; error line; four tiles (Scheduled, Completed, Absences, Late clock-ins) for the signed-in admin, zeros when they have no duties; tiles 4 across (2 under 560 px), 120–260 px. |
| H-21 | Leader attendance: title + subtitle, refresh icon (reloads both leader cards); progress bar; error line; empty "No leader duties are scheduled this month."; a row per leader: initials avatar, name, "Scheduled until h:mm a" (working) / "Next/current shift: MMM d, h:mm a" / "No remaining shift this month", state pill, counts Scheduled / Late clock-ins / Absences; stacked under 640 px; dividers between rows. |

## Announcements card

| ID | Flutter behaviour |
|---|---|
| H-22 | Data: `announcements` where status == published orderBy created_at desc limit 20 (one read; reloads after posting or removing); untitled docs dropped. |
| H-23 | "New announcement" filled button; thin progress bar while loading; error line with "Try Again"; empty "No announcements right now." |
| H-24 | Tile: pinned ones blue with a pin; title; byline "{author} · {medium date}"; body folded to 4 lines past 220 characters or 4 line breaks with "Show more"/"Show less"; delete icon (tooltip "Remove"); chips: "Everyone" or the groups, "Pinned", "Shown until {date}" / "Ended {date}". |
| H-25 | Remove: confirm dialog "Remove this announcement?" / "It will no longer show on anyone's dashboard." Cancel / red Remove → update status archived, archived_at server time, archived_by uid → "Announcement removed." (failure: "The announcement could not be removed. Please try again."). |
| H-26 | New announcement dialog (520 wide): Title (max 120, counter), Message (max 2000, 4–10 lines, counter), "Who sees it" four checkboxes (all ticked), "Pin to the top" switch + helper, "Show until" (No end date; date picker today … +366 days, opening a week out; clear button), "Send as a phone notification too" switch, red error line; Cancel / Post (spinner while saving). |
| H-27 | Validation order: title missing, title too long, message missing, message too long, no group. |
| H-28 | Post writes `announcements` {title, body (trimmed), audience (canonical order), pinned, expires_at (end of chosen day 23:59:59 local, or null), send_push, status published, created_at server time, created_by uid, created_by_name first + last}; "Announcement posted." then reload. Failure: "The announcement could not be posted. Please try again." |

## Unreachable in the admin view (not ported)

`_AssignmentDialog`, `_MyAssignmentsDialog`, quick-action tiles, the form-responses export dialog, KPI/system-health/recent-activity cards, prayer time and Islamic calendar cards, teacher/student/parent sections. They are only built by the teacher/student/parent branches (teachers render `TeacherHomeScreen` instead) or by the narrow-screen branch for `refreshTrigger == null`, which the dashboard never passes.
