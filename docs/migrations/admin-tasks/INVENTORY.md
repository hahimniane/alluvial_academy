# Admin Tasks — Flutter inventory (source of truth for the Next.js port)

Every behaviour of the Tasks screen the admin web dashboard opens today
(`dashboard.dart` case 11 → `QuickTasksScreen`), read from:

- `lib/features/tasks/screens/quick_tasks_screen.dart`
- `lib/features/tasks/widgets/` — `add_edit_task_dialog.dart` (incl. its
  `UserSelectionDialog`), `multiple_task_creation_dialog.dart` (incl.
  `_MultiSelectUserDialog`), `task_details_view.dart`,
  `task_comments_section.dart`, `task_trade_bar.dart`,
  `user_selection_dialog.dart` (filter picker), `connectteam_task_list.dart`
- `lib/features/tasks/services/` — `task_service.dart`,
  `task_comment_service.dart`, `task_trade_service.dart`,
  `file_attachment_service.dart`, `task_repository.dart`
- `lib/features/tasks/models/` — `task.dart`, `task_comment.dart`,
  `task_trade_offer.dart`; `enums/task_enums.dart`
- shared pieces it renders: `shift_management/widgets/enhanced_recurrence_picker.dart`,
  `shift_management/models/enhanced_recurrence.dart`,
  `core/widgets/decision_history_card.dart`
- server side it calls: `functions/handlers/tasks.js`,
  `functions/handlers/decision_audits.js` (`onTaskDecisionWritten`),
  `firestore.rules` (`tasks`, catch-all for `task_comments`),
  `storage.rules` (`task_attachments`)

"Leader" in the trade code means the same thing as admin: `QuickTasksScreen`
passes `isLeader: _isAdmin`, and `_isAdmin` is `UserRoleService.isAdmin()`
(the active role is `admin` or `super_admin`).

Status / priority values are stored as Dart enum strings:
`TaskStatus.todo | TaskStatus.inProgress | TaskStatus.done`,
`TaskPriority.low | TaskPriority.medium | TaskPriority.high`.

Notes column: **[broken]** = plainly broken today (dead control, data loss,
junk text) — the port makes it work and says so in PARITY.md;
**[unreachable]** = code exists but no admin can reach it in today's UI.

---

## A. Entry, access, roles

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-001 | Way in | Admin web dashboard sidebar "Tasks" (`screenIndex: 11`) → `QuickTasksScreen`. The same index is in the teacher and student sidebars, so teachers/students on web also reach case 11. Native apps open `QuickTasksScreen` from `mobile_dashboard_screen.dart` / `teacher_home_screen.dart`. | Only the admin web case moves. |
| T-002 | Role decision | `UserRoleService.isAdmin()` (active role). Admin → `getTasks()` (all tasks); anyone else → `getAssignedTasks()` (`assignedTo array-contains uid`). | |
| T-003 | Role-change polling | Every 3 s re-checks `isAdmin()`; on change reloads the stream; also reloads on every auth state change. On error retries every 2 s. | |
| T-004 | Admin-only chrome | Admin: Drafts tab, Offered tasks tab, "Assigned By" filter, bulk-select toggle, Add Task button, trade actions. Non-admin: none of those; tab "offered" falls back to "all". | |
| T-005 | Rules | `tasks`: read if assignee, admin or parent; write admin only. `task_comments`, `decision_audits`: catch-all → admin read/write (audits: read only). Storage `task_attachments/{taskId}/{file}`: any signed-in user read/write, < 50 MB. | Admin page needs no rule change. |

## B. Top chrome

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-010 | Title | "Tasks". | |
| T-011 | Search | Pill text field "Search Tasks"; filters live on every keystroke: title OR description contains the text (case-insensitive). | |
| T-012 | Tabs (admin) | All Tasks · My Tasks · Today · Drafts · Offered tasks. Selected tab blue + underline. Default "All Tasks". | |
| T-013 | All Tasks | Not archived and not draft. | |
| T-014 | My Tasks | `assignedTo` contains my uid, not archived, not draft. | |
| T-015 | Today | Not archived/draft, `dueDate` strictly after today 00:00 and before tomorrow 00:00. | **[broken]** a task due exactly at 00:00 today — every due date set with the date picker — is left out. |
| T-016 | Drafts | `isDraft`, not archived, **created by me**. | |
| T-017 | Offered tasks | Tasks other leaders offered that I can take (see L). Label "Offered tasks (N)" when N > 0, else "Offered tasks". | |
| T-018 | Archived / Created by me tabs | Tab keys `archived`, `created_by_me` and their filters exist; no tab button shows them. | **[unreachable]** |
| T-019 | Filter panel toggle | Collapsed by default: "Show filters" button; when filters are active also a "Filters (N)" chip (opens the panel) and red "Clear All". Expanded: "Hide filters" + the chip row. | |

## C. Filters (chip row)

A chip shows its value when active (blue, with ×). **Clicking an active chip
clears that filter without opening anything.** All filters combine (AND)
before the tab filter.

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-020 | Status | Dialog "Filter By Status": All Statuses / To Do / In Progress / Completed (radio; picking closes). | |
| T-021 | Priority | Dialog "Filter By Priority": All Priorities / Low / Medium / High. | |
| T-022 | Assigned To | Loads all users (`users` collection, `is_active != false`), `UserSelectionDialog` "Filter By Assigned To" (multi): search by name / email / phone / ids / role (AppSearch), avatar initial, name + email; "N selected", Cancel, "Select Users" (disabled when none). Match: any assignee in the set. Chip "N selected". | |
| T-023 | Assigned By (admin) | Same dialog, single select, "Filter By Assigned By"; match `createdBy`. Chip shows the name (or "Unknown"). | |
| T-024 | Due Date | Date range picker (2020 … now+5y). Match `start ≤ dueDate ≤ end` where end is the last day at 00:00. Chip "MMM d - MMM d". | **[broken]** tasks due later on the last selected day are left out. |
| T-025 | Recurring | Dialog: All Tasks / Recurring Only / One Time Only (on `isRecurring`). | |
| T-026 | Labels | Collects every label on every loaded task; checkbox list, Cancel / Apply; "No Labels Available" when none. Match: any label in the set. Chip "N label(s)". | |
| T-027 | Clear All | Resets the seven filters (not search, not tab). | |
| T-028 | Assignee popup filter | From a row's assignee avatars (T-036): picking a person sets Assigned To = [that person]. | |

## D. Summary and list

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-030 | Data | Admin: `tasks` ordered by `createdAt desc`, live snapshot, whole collection. | |
| T-031 | Summary line | "The View Contains · N task(s) · X open · Y done" over the filtered view. "open" = To Do + In Progress; clicking "open" sets Status = To Do, clicking "done" sets Status = Completed. | |
| T-032 | View mode | List only (grid view and its card actions exist, but the toggle that reaches them is in an unused toolbar). | Grid **[unreachable]** |
| T-033 | Row | Tap → details (or toggles selection in bulk mode). Left: quick-complete checkbox (green tick when done). Title (struck through + grey when done), "Offered" chip if offered, red "High" badge for high priority. Meta: calendar icon + due "MMM d, h:mm a" (red when past due and not done) and assignee avatars. | |
| T-034 | Quick complete | Checkbox → status `done` (or back to `todo` when done) through `updateTask` (whole document, see M-UPD); `completedAt` not set. Error: "Error updating task" snackbar. | |
| T-035 | Assignee avatars | Up to 3 initials; 1 assignee → full name; 2 → first names "A, B"; more → "First +N"; "Loading..." / "..." while resolving. | |
| T-036 | Assignee popup | Click avatars → "Assigned To (N)" dialog listing names; click a name → closes and filters by that person (T-028); Close. | |
| T-037 | Name resolution | Per id: `users/{id}` → "first last", else email-derived ("john.doe@x" → "John Doe"), else "User abcdef..."; missing doc → "Unknown User"; error → "User". Cached for the session. | |
| T-038 | Bottom padding | List leaves room for the floating Add Task button. | |

## E. Bulk actions (admin)

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-040 | Toggle | "Select Multiple" / "Exit Selection" text button under the list (only when the view has tasks). Leaving clears the selection. | |
| T-041 | Bar | When ≥ 1 selected: "N selected", Change Status, Change Priority, Delete (red), × (clears and leaves bulk mode). | |
| T-042 | Change Status | Dialog "Change Status for N Tasks" with To Do / In Progress / Completed → one batch: `status: <name>` only. Snackbar "Updated N task(s)"; leaves bulk mode. No notifications. | **[broken]** writes `done` / `inProgress` / `todo` instead of `TaskStatus.done`…; Flutter then reads every changed task as To Do. |
| T-043 | Change Priority | Same, "Change Priority for N Tasks", `priority: <name>`. | **[broken]** same format bug (`high` instead of `TaskPriority.high`) → read back as Medium. |
| T-044 | Delete | Confirm "Delete Tasks — Are you sure you want to delete N task(s)? This action cannot be undone." → keeps only tasks **I created** (re-reads each); none → "You can only delete tasks you created"; each through `deleteTask` (M-DEL); "Deleted N task(s)" / "Deleted N task(s), M failed". | |
| T-045 | Selection highlight | Selected rows tinted, checkbox icons replace the quick-complete box. | |

## F. Add button

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-050 | Add Task | Floating "Add Task" button (admin) → single-task dialog (G). | |
| T-051 | Add multiple | The button is wrapped in a popup menu (Add Single Task / Add Multiple Tasks), but the button's own tap wins, so the menu never opens. | **[broken]** the multi-create dialog (H) is unreachable. |
| T-052 | After a dialog closes | Reloads role and stream. | |

## G. Create / edit dialog (`AddEditTaskDialog`)

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-060 | Header | "New Task" / "Edit Task", ×. | |
| T-061 | Creator vs not | `isCreator` = new task or `createdBy == my uid`. Non-creator editing: title, assignees, priority, schedule, location, tags are read-only; only description is editable; no Add File. | |
| T-062 | Title | Large borderless field "What needs to be done?"; required ("Title is required"). | |
| T-063 | Assignees | Box "ASSIGNED TO" → `UserSelectionDialog` (all active users, search name/email/phone/id/kiosque/role, avatar, name + role, "N selected", Cancel, "Confirm Selection (N)"). Chips show each assignee. Save requires ≥ 1 ("Please assign the task to at least one user."). | Chip label is the user's **email** (`_getUserName` returns email). |
| T-064 | Priority | Dropdown LOW / MEDIUM / HIGH, default Medium. | |
| T-065 | Schedule | "STARTS" (default now) and "DUE DATE" (default now + 1 day) date pickers (2020–2030); picking sets that date at 00:00. Read-only for non-creators: due "MMM dd, yyyy • h:mm a" and recurrence text. | |
| T-066 | Recurrence | `EnhancedRecurrencePicker` (showEndDate): type No Recurrence / Daily / Weekly / Monthly / Yearly (switching clears the other types' lists). Daily: exclude weekdays (chips) + exclude specific dates (date picker from today, 2 y, deduped, sorted). Weekly: weekday chips (click order kept). Monthly: 1–31 grid (sorted). Yearly: 12 month buttons (sorted). End date (from today, 3 y) with Clear. Blue info line with the English description. Legacy fix-up on open: type `none` but lists present → monthly/weekly/yearly; old `recurrenceType` daily/weekly/monthly → enhanced type from the start date. | **[broken]** "Clear" end date does nothing (`copyWith(endDate: null)` keeps it). |
| T-067 | Description | Multi-line "Add details, subtasks or files" (everyone can edit). | |
| T-068 | Attachments | Existing attachments listed (icon, name, size), no remove. "Add File" (creator) → file picker (multi, ≤ 10 MB, allowed extensions) → pending list with ×; uploaded on save. | |
| T-069 | Location & tags | Hidden behind "Add Location & Tags". Location text field; tags as chips (× removes) + "Add Tag" dialog (Enter adds). Non-creator: read-only. | Empty tag text is added as an empty label. |
| T-070 | Footer | "Save Draft" (left), Cancel, primary "Publish Task" (new) / "Publish Draft" (editing a draft) / "Update". | |
| T-071 | Save — fields | See M-CREATE / M-UPD. Creator: everything from the form; `isRecurring` = type ≠ none; `recurrenceType` mirrored (daily/weekly/monthly; yearly → monthly; else none). Non-creator: original values except description, attachments, `isDraft`, `publishedAt`, and `startDate` (original or now). `status` kept (new: To Do). `subTaskIds: []`. `startTime`/`endTime` never set by this dialog (stay as stored). `isDraft` = which button; `publishedAt` = existing or now when publishing, omitted for drafts. | Location cannot be cleared (empty → omitted → old value kept). |
| T-072 | Save — messages | "Draft saved successfully!" / "Task published successfully!" / "Task updated successfully!"; errors "Please fill in all required fields.", "Failed to save task. Please try again." | |
| T-073 | New-task id | Attachments are uploaded under an id generated in the dialog, but `createTask` writes the document under a **second** new id. | **[broken]** attachments added at creation live under a different storage folder than their task; deleting them later never removes the files. |

## H. Create multiple tasks (`MultipleTaskCreationDialog`) — reachable only if T-051 is fixed

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-080 | Layout | Header "Create Multiple Tasks / Add multiple tasks in one go", summary "Creating N Task(s)", one card per task "Task N" (remove button unless it is the only one), "Add Another Task". Footer Cancel + "Create N Task(s)". | |
| T-081 | Per task | Title*, description, assignee box ("Assign To", tap → `_MultiSelectUserDialog`: list without search, name + email, "Done (N)"), priority (Low/Medium/High), Start Date (shows today until picked; picked date only), Due Date* (shows now+1d), location, start time / end time (time pickers, "Tap to set"), labels (field + Add/Enter, no duplicates), sub-tasks (Add rows, remove). | |
| T-082 | Validation | "Please add at least one task"; "Task N: Please enter a title"; "Task N: Please assign to at least one user". | |
| T-083 | Save | For each card: every non-empty sub-task becomes its own task first (title, description "Sub-task of: {title}", same assignees/due/priority/start/labels, not recurring, not draft, published now) via `createTask`; then the main task with `subTaskIds`, `location`, `startTime`/`endTime` "HH:mm", labels; not recurring. Due date = picked date at 00:00 or now + 1 day. `startDate` only when picked. Success "N task(s) created successfully!"; error "Error creating tasks: …". | |

## I. Task details (`TaskDetailsView` in a dialog)

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-090 | Open | From a row or an offered card. Dialog ≤ 500 × 580 px. | |
| T-091 | View tracking | On open: `recordTaskDetailViewed` (M-VIEW). | |
| T-092 | Header | Coloured by the selected status (To Do blue, In Progress purple, Completed green), status icon, selectable title, Edit (tooltip "Edit Task" / "Edit & Publish Draft") → closes details and opens G with the task, ×. Chips: status, priority (flag), "Recurring" when recurring and type ≠ none. | |
| T-093 | Info | Due Date "MMM dd, yyyy • h:mm a"; Assigned To (names, "Unassigned", "Loading..."); Assigned By (creator name); Created "MMM dd, yyyy". Name lookup: `users/{id}`, then `uid ==` id, then email doc id, then `e-mail ==`; fallbacks as T-037, then `displayName`/`name`, then the id (12 chars). | |
| T-094 | Recurrence block | When recurring: Recurrence (localized description), Next Due (first future occurrence: "Today h:mm a" / "Tomorrow h:mm a" / "EEEE, MMM d • h:mm a" within a week / "MMM d, yyyy • h:mm a"; else "No more occurrences"), Ends On (if end date), "Upcoming Occurrences" (next 3 after the first). Occurrences: from max(now, due date), 5 generated, respect exclusions and end date. | |
| T-095 | Open tracking (creator) | If I created the task: green box "When assignees opened this task", "First time someone opened details: …", one line per assignee "Opened …" / "Not opened yet"; live from the task document. | |
| T-096 | Description | "Description" + Copy (disabled when empty) → "Copied!"; "No description provided". | |
| T-097 | Status picker | "Update Status": three buttons To Do / In Progress / Completed set the *selected* status locally. | |
| T-098 | Progress notes | When the selected status ≠ To Do: "Progress Notes" text box ("Add progress notes or comments..." / "Add completion notes or summary..."). | **[broken]** the text is never saved anywhere. |
| T-099 | Save status | Footer Cancel + "Update Status" / "Submit Task" (enabled only when the status changed and the task is not a "no-match application" task: title contains "application form" or "update application" and description contains "unable to"; tooltip explains). Writes the whole task (M-UPD) with the new status; first move to done sets `completedAt` = now and `overdueDaysAtCompletion` = whole days past due (0 if not late); leaving done keeps both. Closes; "Task submitted successfully!" / "Task status updated!"; error "Failed to update task. Please try again." | |
| T-100 | Decision history | `DecisionHistoryCard('task', id)`: last 20 of `decision_audits/task__{id}/events` (by `recorded_at` desc) merged with a fallback "Created task" by `createdBy` at `createdAt` when none recorded; each: action label, "By {name}" / "System automation", date. Hidden when empty. | |
| T-101 | Trade bar | Under the details for admins (and for anyone when the task is offered): see L. | |

## J. Attachments (details)

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-110 | List | Icon by type, original name, "size • MMM dd, yyyy", Download; Remove (hidden when the *selected* status is Completed). Empty: "No attachments yet" + hint. | |
| T-111 | Add Files | Hidden when the selected status is Completed. Picker: multiple, ≤ 10 MB each, extensions pdf doc docx txt rtf xls xlsx csv ppt pptx jpg jpeg png gif bmp mp4 avi mov wmv mp3 wav aac zip rar 7z; invalid ones dropped; none valid → error; cancel → "No files selected". Each file: upload to `task_attachments/{taskId}/{uuid}.{ext}` (content type by extension, metadata `originalName`, `uploadedBy`, `taskId`), then `addAttachmentToTask`; success "N file(s) uploaded successfully"; per-file failure message. "Uploading..." while busy. | **[broken]** `addAttachmentToTask` rebuilds the task from a handful of fields and writes the whole document: labels, sub-tasks, recurrence, draft flag, archive flag, location/start/end are wiped or reset. |
| T-112 | Remove | Confirm "Remove Attachment — Are you sure you want to remove "{name}"?" → delete the storage file (errors ignored) → `removeAttachmentFromTask` → "Attachment removed successfully" / "Failed to remove attachment: …". | **[broken]** same whole-document rewrite as T-111. |
| T-113 | Download | Web: fetch the file and save it under its original name; fallbacks open the URL. Error "Failed to download file: …". | |

## K. Comments (`TaskCommentsSection`)

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-120 | List | "Comments" + live count; `task_comments where taskId == id orderBy createdAt asc` (live). Each: avatar initial, author name, "MMM dd, yyyy • hh:mm a", "Edited" when edited, selectable text. Empty: "No comments yet" + "Be The First To Leave A". Error text on failure. | Hint text is cut off **[broken]**. |
| T-121 | Add | Box "Leave a comment..." + "Post Comment" → M-COMMENT; "Comment added successfully". | |
| T-122 | Edit / delete own | ⋮ menu on my comments: Edit (loads text, "Editing Comment" + Cancel, button "Update") → `comment`, `updatedAt` now, `isEdited: true`; Delete → confirm → delete doc, "Comment deleted successfully". | The success message after an edit says "Comment added successfully" **[broken]**. |

## L. Trading tasks between leaders

Offer fields on the task document: `offeredForTrade: true`, `offeredBy`
(uid), `offeredByName`, `offeredAt` (server time). A task is *open* when not
`TaskStatus.done`, not archived, not draft; an offer on a closed task does not
count.

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-130 | Offers stream | Leader: `tasks where offeredForTrade == true` (live). Drives the "Offered" chips on rows and the Offered tab. | |
| T-131 | Offered tab list | Takeable offers (open, offered, not mine), earliest `offeredAt` first (missing time last). Card: title, Offered chip, "Offered by {name}" (stored name or resolved), "Due {MMM d, y h:mm a}" (red when past), "Take this task" (spinner while taking). Tap card → details. Empty: "No tasks are on offer." / "A task another leader offers appears here." | |
| T-132 | Trade bar states | Live on the task document. Offer button "Offer to another leader" when I am assigned and it is open and not offered; "Take the offer back" when I offered it; "Take this task" when someone else offered it; caption "You offered this task to another leader." / "Offered by {name}" / "Offered to another leader."; Offered chip; hidden when nothing applies. | |
| T-133 | Offer | Transaction: missing → "This task does not exist."; not open → "A finished or archived task cannot be offered."; not assigned → "Only someone assigned to this task can offer it."; already offered → no-op; else write the four offer fields (name = my first+last, else my email). "Task offered to the other leaders." | |
| T-134 | Take back | Transaction: if the offer is mine, delete the four fields; otherwise no-op. "Offer taken back." | |
| T-135 | Take | Confirm "Take this task" — ""{title}" becomes your task in place of {name}." (or without the name). Transaction: offer gone or mine → "This task is not on offer."; else `assignedTo` = taker replaces offerer (offerer just removed if taker already on it; taker appended if offerer already gone) and the four fields deleted. Then a comment `{taker} took this task from {offerer}.` (author me, `authorEmail` = my auth email; failure ignored; no comment email). "The task is yours."; the details dialog closes. Other errors "That did not work. Please try again." | |

## M. Firestore / Storage writes and callables

| ID | Item | Exact behaviour | Notes |
|---|---|---|---|
| M-SER | Task document shape (`Task.toFirestore`) | `title, description, createdBy, assignedTo[], dueDate (Timestamp), priority, status, isRecurring, recurrenceType ('RecurrenceType.none' …), enhancedRecurrence {type, endDate (Timestamp or null), excludedDates[Timestamp], excludedWeekdays[int 1–7], selectedWeekdays[int], weekdayTimeSlots[], useDifferentTimesPerDay, selectedMonthDays[int], selectedMonths[int]}, createdAt, attachments[{id, fileName, originalName, downloadUrl, fileType, fileSize, uploadedAt (Timestamp), uploadedBy}], isArchived, isDraft, labels[], subTaskIds[]` plus, only when set: `completedAt, overdueDaysAtCompletion, archivedAt, startDate, publishedAt, location, startTime, endTime, firstOpenedAt, firstViewedAt, assigneeFirstOpenedAt`. | |
| M-PARSE | Reading (`Task.fromFirestore`) | `assignedTo` list or legacy single string; status/priority matched exactly against the enum strings (anything else → To Do / Medium); `enhancedRecurrence` missing → built from legacy `recurrenceType` (weekly → Mon–Fri, monthly → day 1); `dueDate` required (a task without one breaks the whole list). | |
| M-CREATE | `createTask` | New doc id, `set(toFirestore)` (no completion/archive/view fields), then `sendTaskAssignmentNotification` {taskId, taskTitle, taskDescription, dueDate (Dart local ISO string), assignedUserIds, assignedByName (my first+last, else my email, else "System Administrator")}; failures ignored. | |
| M-UPD | `updateTask(id, task)` | Reads the old doc, `update(toFirestore)` (whole document; unset optional fields left as stored), then: (1) newly added assignees → `sendTaskAssignmentNotification` for them only; (2) status changed → `sendTaskStatusUpdateNotification` {taskId, taskTitle, oldStatus, newStatus ('todo'/'inProgress'/'done'), updatedByName (else email, else "Unknown User"), createdBy}; (3) title / description / dueDate / assignee-set changed → `sendTaskEditNotification` {taskId, taskTitle, changes {field: {old, new}} (dueDate as ISO strings), editedByName, editedByEmail, editedAt, originalCreatorId}. All failures ignored. | |
| M-DEL | `deleteTask` | Only the creator ("Only the task creator can delete this task"); `sendTaskDeletionNotification` {taskId, taskTitle, taskDescription, deletedByName, deletedByEmail, deletedAt, originalCreatorId}; delete each attachment file (errors ignored); delete the doc. | Single delete only reachable through bulk delete (grid card delete **[unreachable]**). |
| M-VIEW | `recordTaskDetailViewed` | Transaction: `firstViewedAt` = server time if missing; if I am an assignee (uid, or email, case-insensitive) and `firstOpenedAt` missing → server time; `assigneeFirstOpenedAt` map gains my uid (+ matching assignee entries, lower-cased emails) = client now, only keys not already there. No write when nothing changes. | |
| M-COMMENT | `addComment` | Reads `users/{me}` (`first_name`, `last_name`, `e-mail`) → adds `task_comments` {taskId, authorId, authorName (full name else email), authorEmail, comment, createdAt (client now), updatedAt: null, isEdited: false}; then `sendTaskCommentNotification` {taskId, commentAuthorId, commentAuthorName, commentText, commentDate}; failure of the email ignored. | |
| M-ARCH | `archiveTask` / `unarchiveTask` | `isArchived` + `archivedAt` through `updateTask`. | **[unreachable]** |
| M-BULK | Bulk writes | T-042/T-043 batches; `bulkMarkAsDone`, `bulkArchiveTasks`, `bulkDeleteTasks`, `bulkUpdateTasks` exist but are unused. | |
| M-AUDIT | Decision audit | Server trigger `onTaskDecisionWritten` records created / deleted / archived / restored / assignees changed / due date changed / status changed from any write, so web and phone writes are audited the same way. | |
| M-REMIND | Recurring reminders | `sendRecurringTaskReminders` (scheduled, server) reads `isRecurring` / `enhancedRecurrence`. | Server only. |

## N. States

| ID | Item | Behaviour today | Notes |
|---|---|---|---|
| T-140 | Loading | Spinner until role + stream are ready. | |
| T-141 | Error | "Error: {error}" in the middle of the page. | |
| T-142 | Empty | No tasks at all, or none after filters: "No Tasks Found" / "Try adjusting your filters or search" (no summary, no bulk toggle). | |
| T-143 | Offered empty | T-131 empty text. | |

## O. Not in the admin web case (stay on Flutter)

| ID | Item |
|---|---|
| T-150 | Teacher / student view of the same screen (assigned tasks only, no admin chrome) on web and phones. |
| T-151 | Native phone apps (admin, teacher, student) — `QuickTasksScreen` untouched. |
| T-152 | `connectteam_task_list.dart`, `task_repository.dart` — not used by this screen. |
| T-153 | Unused builders in `quick_tasks_screen.dart`: toolbar, grid view + cards, overdue badge, group-by menu, date chip, simple list, archive/unarchive, single-delete confirmation, empty-state "Create task" button. |

## Open questions

Listed with the test results in [PARITY.md](PARITY.md#open-questions-default-same-as-today).
