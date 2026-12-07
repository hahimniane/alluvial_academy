# Admin Tasks — parity record (Flutter `QuickTasksScreen` → Next `/admin/tasks/`)

Every ID from [INVENTORY.md](INVENTORY.md), tested on **alluwal-dev** only
(2026-12-06), signed in as the dev test admin, page at
`/admin/tasks/?embed=1` and inside a same-origin iframe. Seed data were fake
users (Ada Lane, Bo Kim, Cy Moss, Old Gone) and tasks `zz_t01…zz_t12`. Every
write was read back with the Admin SDK. Callables were intercepted in the
page (payload recorded, no e-mail sent) so no real dev admin was mailed.

Result: **pass** = same as Flutter; **D#** = differs on purpose (see the
list below); **could not test** = see the reason.

## Results

| ID | Item | Result | Evidence |
|---|---|---|---|
| T-001 | Way in | pass | Flutter `AdminTasksEntry` (case 11) → iframe for allow-listed admins on web; unit test `admin_tasks_web_cutover_test.dart` |
| T-002 | Role decision | pass | Only an admin with the active role switches; teachers/students keep `QuickTasksScreen` (entry code + test) |
| T-003 | Role-change polling | D1 | Role checked when the page opens |
| T-004 | Admin-only chrome | pass | Drafts, Offered, Assigned By, bulk, Add Task, trade bar all present |
| T-005 | Rules | pass | No rule change; every write below succeeded under the existing rules |
| T-010 | Title | pass | "Tasks" |
| T-011 | Search | pass | Title and description match; no match → T-142 |
| T-012 | Tabs | pass | Five tabs, default All Tasks |
| T-013 | All Tasks | pass | Draft and archived seeds hidden |
| T-014 | My Tasks | pass | Only tasks assigned to me |
| T-015 | Today | D2 | Task due today 00:00 now listed |
| T-016 | Drafts | pass | Only my drafts |
| T-017 | Offered tasks | pass | "Offered tasks (1)" → "Offered tasks" after taking it |
| T-018 | Archived / Created by me | pass | Still absent (unreachable today) |
| T-019 | Filter panel toggle | pass | Hidden: "Show filters" + "Filters (1)" + Clear All; chip reopens panel |
| T-020 | Status | pass | Dialog, radio, picking closes; filter correct |
| T-021 | Priority | pass | As T-020 |
| T-022 | Assigned To | pass | Inactive user not listed; search; "1 selected"; any-assignee match |
| T-023 | Assigned By | pass | Single select; chip shows "Bo Kim"; createdBy match |
| T-024 | Due Date | D3 | Chip "Dec 7 - Dec 10"; six expected tasks; whole last day included |
| T-025 | Recurring | pass | Recurring Only / One Time Only |
| T-026 | Labels | pass | All labels listed; chip "1 label" |
| T-027 | Clear All | pass | Resets filters, keeps tab and search |
| T-028 | Assignee popup filter | pass | Picking Cy Moss → Assigned To = [Cy] |
| T-030 | Data | pass | Live list, createdAt desc |
| T-031 | Summary line | pass | "10 tasks · 8 open · 2 done"; open → To Do, done → Completed |
| T-032 | View mode | pass | List only (grid unreachable today) |
| T-033 | Row | pass | Offered / High badges; overdue due date red; tap opens details, toggles in bulk mode |
| T-034 | Quick complete | pass | `TaskStatus.done`, no `completedAt`; status callable payload matches |
| T-035 | Assignee avatars | pass | "Ada +2", "Ada Lane" |
| T-036 | Assignee popup | pass | "Assigned To (3)", Close |
| T-037 | Name resolution | pass | Email-only user shown as "Cy Moss"; unit tests for fallbacks |
| T-038 | Bottom padding | pass | Last row clears the Add Task button |
| T-040 | Toggle | pass | Select Multiple / Exit Selection; hidden on an empty view |
| T-041 | Bar | pass | "2 selected", three actions, × |
| T-042 | Change Status | D4 | Writes `TaskStatus.inProgress`; "Updated 2 tasks"; no callables |
| T-043 | Change Priority | D4 | Writes `TaskPriority.low` |
| T-044 | Delete | pass | Other creator's task only → "You can only delete tasks you created" (stays in bulk); mixed → "Deleted 1 task(s)", other task kept |
| T-045 | Selection highlight | pass | Checkboxes replace quick complete; selected rows tinted |
| T-050 | Add Task | pass | Opens "New Task" |
| T-051 | Add multiple | D5 | Chevron menu "Add Single Task / Add Multiple Tasks" |
| T-052 | After a dialog closes | pass | List is live; new tasks appear at once |
| T-060 | Header | pass | "New Task" / "Edit Task", Close |
| T-061 | Creator vs not | pass | Bo's task: only description editable, no Add File; dueDate unchanged on save |
| T-062 | Title | pass | Empty → "Please fill in all required fields." |
| T-063 | Assignees | D6 | Picker search, "Confirm Selection (2)"; none → "Please assign the task to at least one user."; chips show names |
| T-064 | Priority | pass | Default Medium; High saved |
| T-065 | Schedule | pass | Picked due date saved at 00:00; non-creator sees read-only due text |
| T-066 | Recurrence | D7 | Weekly Fri, Mon (click order kept); description "Weekly on Fri, Mon"; Clear end date works |
| T-067 | Description | pass | Multi-line saved |
| T-068 | Attachments | pass | Add File list, extension/size filter |
| T-069 | Location & tags | D8 | "Room 2" + tag "ops" saved; empty tag not added |
| T-070 | Footer | pass | Save Draft / Cancel / Publish Task · Publish Draft · Update |
| T-071 | Save — fields | D9 | Doc read back matches the field list; `subTaskIds` kept on edit |
| T-072 | Save — messages | pass | All three success texts seen |
| T-073 | New-task id | D10 | Doc id = attachment folder id |
| T-080 | Layout | pass | Header, "Creating 1 Task", cards, Add Another Task, "Create 2 Tasks" |
| T-081 | Per task | pass | Assignee list without search, "Done (1)", time fields, labels without duplicates, sub-task rows |
| T-082 | Validation | pass | "Task 1: Please enter a title", "Task 1: Please assign to at least one user" |
| T-083 | Save | D11 | Child created first, parent `subTaskIds` = real child id; HH:mm times, location, labels; due = now + 1 day; no startDate; three assignment callables |
| T-090 | Open | pass | From row and offered card |
| T-091 | View tracking | pass | `firstViewedAt`, `firstOpenedAt`, `assigneeFirstOpenedAt{uid}` written; legacy string assignee opens with no write |
| T-092 | Header | pass | Status colour, chips incl. Recurring, Edit tooltip "Edit Task" / "Edit & Publish Draft" |
| T-093 | Info | pass | Due, Assigned To, Assigned By, Created |
| T-094 | Recurrence block | pass | Next Due "Tomorrow …", three upcoming occurrences (same now-based times as Flutter) |
| T-095 | Open tracking | pass | Box with per-assignee Opened / Not opened yet |
| T-096 | Description | pass | Copy → clipboard text + "Copied!" |
| T-097 | Status picker | pass | Three buttons, local selection |
| T-098 | Progress notes | D12 | Note "Halfway there" saved as a task comment (+ comment callable) |
| T-099 | Save status | pass | Overdue task → Completed: `completedAt`, `overdueDaysAtCompletion: 1`, "Task submitted successfully!"; no-match application task: button disabled with tooltip |
| T-100 | Decision history | pass / could not test | Fallback "Created task" entry shows; dev produced no recorded audit events to list |
| T-101 | Trade bar | pass | See T-132…T-135 |
| T-110 | List | pass | Icon, name, "12 B • Dec 06, 2026"; Remove/Add hidden when Completed is selected |
| T-111 | Add Files | D13 | `.txt` uploaded to `task_attachments/zz_t12/{uuid}.txt` with metadata; `.exe` dropped; only `attachments` written |
| T-112 | Remove | D13 | Confirm text; "Attachment removed successfully"; only `attachments` written. Storage file stays (see Open questions) |
| T-113 | Download | pass | Fetch + save under the original name; on dev the fetch is blocked (bucket CORS) and it falls back to opening the URL, as Flutter does |
| T-120 | List | D14 | Live count, "Edited" marker, empty state with full hint text |
| T-121 | Add | pass | Comment doc fields + `sendTaskCommentNotification` payload match |
| T-122 | Edit / delete own | D14 | Edit → "Comment updated successfully", `isEdited`; Delete → confirm → "Comment deleted successfully" |
| T-130 | Offers stream | pass | Offered chip + tab count live |
| T-131 | Offered tab list | pass | Card "Offered by Bo Kim", due, Take; empty texts |
| T-132 | Trade bar states | pass | Offer / take back / take captions seen |
| T-133 | Offer | pass | Four offer fields written; "Task offered to the other leaders." |
| T-134 | Take back | pass | Fields deleted; "Offer taken back." |
| T-135 | Take | pass | Confirm text; assignedTo = taker; comment "… took this task from Bo Kim."; no comment e-mail; "The task is yours." |
| M-SER | Document shape | pass | Read-back docs match the field list; Timestamps kept |
| M-PARSE | Reading | D4 | Bare `done` / `high` (from today's bulk bug) shown as Completed / High |
| M-CREATE | createTask | pass | Assignment payload incl. Dart-style `dueDate` string |
| M-UPD | updateTask | pass | Added-assignee, status and edit payloads match |
| M-DEL | deleteTask | pass | Creator only; deletion payload matches; doc gone |
| M-VIEW | recordTaskDetailViewed | pass | See T-091 |
| M-COMMENT | addComment | pass | See T-121 |
| M-ARCH | archive | pass | Still absent (unreachable today) |
| M-BULK | Bulk writes | D4 | See T-042 |
| M-AUDIT | Decision audit | could not test | Server trigger, unchanged; no events appeared on dev |
| M-REMIND | Reminders | pass | Server only; same fields written |
| T-140 | Loading | pass | "Loading…" then list |
| T-141 | Error | could not test | Needs a forced Firestore failure; message path reviewed in code |
| T-142 | Empty | pass | "No Tasks Found / Try adjusting your filters or search", no bulk toggle |
| T-143 | Offered empty | pass | "No tasks are on offer." |
| T-150 | Teacher / student view | pass | Stays on Flutter (entry test) |
| T-151 | Native apps | pass | Untouched |
| T-152 | Unused files | pass | Not ported |
| T-153 | Unused builders | pass | Not ported |
| — | Cutover switch off | pass | Mode `off` → "Reload the page to open Tasks."; back to allowlist |
| — | Opened outside the Flutter frame | pass | `/admin/tasks/` top-level → `/app/`; inside an iframe it renders |
| — | Real Flutter shell | could not test | The iframe in a built Flutter web app was not run; the frame widget is the Users/Finance one |
| — | Real e-mail delivery | could not test | Callables intercepted on purpose; payloads compared instead |

**Totals:** 108 rows — 85 pass, 19 differ on purpose (D1–D14), 4 could not test
(M-AUDIT, T-141, real Flutter shell, real e-mail). T-100 passes for the
fallback entry; its recorded events fall under M-AUDIT.

## Differences on purpose

| # | IDs | Today | Now |
|---|---|---|---|
| D1 | T-003, T-052 | Re-checks the role every 3 s | Checks on open; the page is admin-only and reloads with the Flutter shell |
| D2 | T-015 | Task due at 00:00 today missing from Today | Included |
| D3 | T-024 | Tasks due later on the last day left out | Whole last day included |
| D4 | T-042, T-043, M-PARSE, M-BULK | Bulk writes `done` / `high`, read back as To Do / Medium | Writes `TaskStatus.*` / `TaskPriority.*`; bare values read correctly |
| D5 | T-051 | Multi-create menu never opens | Chevron next to Add Task opens it |
| D6 | T-063 | Assignee chips show emails | Show names |
| D7 | T-066 | Clear end date does nothing | Clears it |
| D8 | T-069 | Empty tag added as an empty label | Ignored |
| D9 | T-071 | Editing wipes `subTaskIds` | Kept |
| D10 | T-073 | Doc saved under a second id; attachments orphaned | One id for both |
| D11 | T-083 | Parent `subTaskIds` point at ids that do not exist | Point at the created sub-tasks |
| D12 | T-098 | Progress notes thrown away | Saved as a comment when the status is updated |
| D13 | T-111, T-112 | Attachment add/remove rewrites the whole doc (labels, recurrence, draft… wiped); upload toast is junk text | Only `attachments` written; "N file(s) uploaded successfully" |
| D14 | T-120, T-122 | Empty hint cut off; edit says "Comment added successfully" | Full hint; "Comment updated successfully" |

## Open questions (default: same as today)

1. Existing docs with bare `done` / `high` values from the old bulk bug display
   correctly now; should they be rewritten to `TaskStatus.*` once?
2. Storage rules deny deletes on `task_attachments` (`request.resource.size`
   on a delete), so removing an attachment or deleting a task never removes
   the file — in Flutter too. A rules change is needed to fix it; not done here.
3. Archive, Archived tab and "Created by me" stay hidden, as today. Wanted?
4. Quick complete still does not set `completedAt` / `overdueDaysAtCompletion`
   (Update Status does). Align them?
5. A location cannot be cleared once set (empty keeps the old value), as today.
6. The page is English only; the Flutter screen follows the app language.
7. Progress notes are now posted as a comment (D12). Keep, or drop the box?
8. The filter user picker searches name, email, phone, ids and role; the
   Flutter picker used the same fields through AppSearch — confirm nothing is
   missed for your data.
