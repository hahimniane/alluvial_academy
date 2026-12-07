# Admin Forms — Flutter inventory

Two slices, each behind its own switch (`settings/<doc>`, `{mode: 'off'|'allowlist'|'all', adminIds}`,
fails closed):

| Slice | Switch doc | Next route | Flutter entry (dashboard index) |
|---|---|---|---|
| A — All Submissions | `admin_forms_submissions_web_cutover` | `/admin/all-submissions` | 24 (sidebar "All Submissions", Recent Submissions card), 9 (dead duplicate), audit screen "View submissions" push |
| B — Forms list + builder | `admin_forms_builder_web_cutover` | `/admin/form-builder` | 10 (sidebar "Form Builder") |

FormScreen (dashboard index 8) is **not** reachable from the admin sidebar (8 belongs to the student
structure). Admins fill forms through Submit Form (22), which stays on Flutter. FormScreen is out of scope.

Sources:
- A: `lib/features/forms/screens/admin_all_submissions_screen.dart`, `widgets/form_details_modal.dart`,
  `widgets/form_review_panel.dart`, `services/form_review_service.dart`,
  `screens/admin_submissions_review_screen.dart`, `lib/features/audit/services/admin_submissions_export_service.dart`,
  `services/form_labels_cache_service.dart`, `utils/form_submission_view_mode.dart`.
- B: `lib/features/forms/screens/forms_list_screen.dart` (list, card menu, audience editor, edit dialog,
  field editor), `widgets/form_share_link_dialog.dart`, `screens/form_builder.dart` (Create Form),
  `services/form_template_service.dart` (`saveTemplateWithVersioning`).

## Slice A — All Submissions

| ID | Feature (Flutter today) |
|---|---|
| F-001 | Access: admins only (dashboard role gate); web opens the screen inside the dashboard shell |
| F-002 | Opening with `initialTeacherId` + `initialYearMonth` (from the audit screen) pre-selects that teacher and month |
| F-003 | On open reads `admin_preferences/{uid}`: `favoriteTeacherIds`, `defaultViewMode`, `defaultShowAllMonths` |
| F-004 | Teachers list: `users where role == 'teacher'`; name = displayName → first+last → email prefix → 'Unknown'; email = `email`/`e-mail`; phone from phone_number/phoneNumber/mobile_phone/mobilePhone/phone |
| F-005 | Month mode (default, current month): `form_responses where yearMonth == ym orderBy submittedAt desc`, paged 500 until a short page |
| F-006 | `yearMonth` missing → derived from `submittedAt` |
| F-007 | All-time mode: per-formType queries (daily/weekly/monthly/legacy, 500 each), "Load other forms" and "Load more" buttons, background paging |
| F-008 | Form titles: `formTitle`/`form_title`/`title` (not 'Untitled Form'), else `form_templates/{templateId or formId}` name/title, else `form/{formId}` title/formTitle/name |
| F-009 | Submitters not in the teacher list are fetched by uid; public-link submissions (`public_submission == true`) show `submitter_name` / `submitter_phone` |
| F-010 | Form keys: daily → Daily Class Report, weekly → Weekly Report, monthly → Monthly Report, others by formId; order daily, weekly, monthly, then title |
| F-011 | Header "All Submissions" + stats "N total · T teachers · C done · P pending" (over the filtered set) |
| F-012 | Search box (300 ms debounce, clear X): AppSearch over the response data + teacher data + doc id + formId + formTitle |
| F-013 | Teacher picker: search, Select all / Clear all (filtered), favourites first, star toggle (saves prefs), "Apply (N selected)" |
| F-014 | Month picker: "All time" + available months ∪ last 24 months (desc), "Current month" badge; choosing reloads |
| F-015 | Status filter: All / Completed / Pending / Draft (`status`, default completed) + review: Not reviewed / Seen / In review / Accepted / Rejected (normalized `reviewStatus`) |
| F-016 | Forms filter: multi-select of form keys present under the other filters; chip "All forms" or two titles + "+N" |
| F-017 | Red "Clear" button when any filter is active: resets filters and switches to all time |
| F-018 | Month banner: prev/next arrows, "MMM yyyy", "N submission(s)", "View all" → all time |
| F-019 | "View teacher audit" icon when exactly one teacher is selected → AdminAuditScreen(teacher, month) |
| F-020 | Settings dialog: "Show all months by default" switch, favourites count, Save → `admin_preferences/{uid}` merge `{favoriteTeacherIds, defaultViewMode, defaultShowAllMonths, updatedAt}`, "Preferences saved" |
| F-021 | Loading placeholder: spinner, progress bar, cycling messages every 1.6 s |
| F-022 | Empty state: "No submissions" / "Try adjusting your filters"; load error → "Error loading data: …" |
| F-023 | Teacher rows: favourites first then name; avatar initial, name, submission count, star, chevron |
| F-024 | Wide (>600 px) row click → popup 360 px wide titled with the teacher: groups by form title (expanded); daily class reports with shifts are sub-grouped by the shift's first student ('General / Unknown' last); compact row 'MMM d, h:mm a', Done/Pending pill, review badge, eye |
| F-025 | Narrow (≤600 px) row click → bottom sheet "N submissions" with form cards "N submissions · C completed" → list sheet (date, review badge, status pill) |
| F-026 | Submission details (dialog 600×700, "Form Details"): shift box (Students, Subject, Schedule, Duration, Teacher) when a shift is linked; "Loading shift information" |
| F-027 | Answer labels from `form/{formId}` → `form_templates/{templateId}` → `form_templates/{formId}` (label/question/name); order by FormAnswerOrder; numeric id → "Question N"; snake_case → Title Case |
| F-028 | Answer values: empty → "Not provided"; string (4 lines max); bool → Yes/No pill; number; other → toString; no answers → "No responses" |
| F-029 | Review panel: live doc; chips Not reviewed / Seen / In review / Accepted / Rejected with their colours |
| F-030 | Status write: `reviewStatus`, `reviewedAt`, `reviewedBy` (deleted when cleared), clears `reviewNotifiedAt/By/Status`; "Status updated to X" |
| F-031 | Accepted/Rejected notify the submitter via `sendAdminNotification` (`recipientType 'selected'`, `form_decision` data, `sendEmail false`), then write `reviewNotificationAttemptedAt`, `reviewNotifiedStatus` (+ `reviewNotifiedAt/By` when pushed); messages for pushed / visible only / failed / no teacher; public-link submissions are never notified |
| F-032 | "{label} by {name} on {MMM d, h:mm a}" line |
| F-033 | Admin note: textarea, Save enabled when changed → `adminNote` (trimmed or deleted), `adminNoteAt`, `adminNoteBy`; "Note by {name}, {when}"; another admin's note replaces ours unless typing |
| F-034 | Review mode (icon): teacher groups with tri-state checkbox, item checkbox "title · MMM d, h:mm a", Select all / Clear all, "N of M selected" |
| F-035 | Review mode wide (≥900): detail panel with "View form details" + details + review panel; "Select a submission to view details"; narrow: tap opens a sheet |
| F-036 | Review mode export Excel: one sheet per form (sorted title, sanitised ≤31 chars, `_N` dedupe); columns Teacher Name, Email, Submitted At, Shift, answers (alphabetical keys, labels), Status, Admin Notes, #, Document ID; `admin_submissions_export_yyyy-MM-dd_HH-mm-ss.xlsx` |
| F-037 | Review mode export PDF: summary page with links, per-form sections, per submission teacher/submitted/shift + Question/Answer blocks, footer; French strings when locale is fr |
| F-038 | Export progress dialog; nothing selected → nothing to export |
| F-039 | Leaving review mode reloads the list |
| F-040 | Phones (native app) keep the Flutter screen |

## Slice B — Forms list + builder

| ID | Feature (Flutter today) |
|---|---|
| F-101 | Header "Form Templates", "Create and manage your form templates", "Create Form" button |
| F-102 | Live list of every `form_templates` doc |
| F-103 | Duplicate names collapsed: normalized name (trim, lowercase, single spaces); keep active > higher version > later updatedAt/createdAt |
| F-104 | Search (name contains, case-insensitive) |
| F-105 | Status filter All Forms / Active / Inactive (`isActive`, default true) |
| F-106 | Sort Newest first / Oldest first / Name A-Z (`createdAt`, missing = oldest) |
| F-107 | Card: green band, Active/Inactive badge, name (2 lines), description (2 lines), audience summary, "N field(s)", created 'MMM d'; click → Edit |
| F-108 | Audience summary: 'No one' when empty; Teachers / Admins / Coaches / Students / Parents in that order; unknown roles raw |
| F-109 | Empty state "No forms yet" + Create; no results "No forms found" / "Try adjusting your search or filters" |
| F-110 | Card menu: Edit, Who can see this, Share link, Duplicate, Deactivate/Activate, Delete |
| F-111 | Duplicate: copy with name "X (Copy)", new createdAt/updatedAt, `add()` |
| F-112 | Activate/Deactivate: `{isActive, updatedAt}`; "Template activated/deactivated" |
| F-113 | Delete: "Delete Template" confirm → hard delete; "Template deleted" |
| F-114 | Who can see this: form name, explainer, 5 role chips, empty refused ("Pick at least one group, or deactivate the form instead."), Save → `{allowedRoles (canonical order), updatedAt}`, `"Name" is now for X.`, error text |
| F-115 | Share link: `https://alluwaleducationhub.org/form/?id=<id>`, Copy ("copied"), live switch → `{public_link_enabled, updatedAt}`; notes for file questions when public, inactive form, save error |
| F-120 | Edit dialog: Template name, Description, "Form Fields (N)", Add Field (`field_<ms>`, 'New Question', text → opens editor) |
| F-121 | Field rows: number, label, Required badge, type label, "N options"; move up/down, edit, delete (confirm) — order renumbered 0..n-1 |
| F-122 | Edit save: name required, ≥1 field; `update {name, description|null, fields map {label,type,placeholder,required,order,options?,conditionalLogic?,validation?}, updatedAt}`; "Template updated successfully" / "Error saving template" |
| F-123 | Field editor: label, type (Short Text, Long Text, Number, Radio, Dropdown, Multi Select, Date, Time), placeholder, options (choice types; add/remove, ≥1, blanks dropped), Required |
| F-124 | Field editor "Show only if": parent = earlier field; conditions by parent type (choice: equals/not_equals/is_not_empty/is_empty; multi: contains any/contains_all/contains_exactly/is_not_empty/is_empty; other: equals/not_equals/contains/is_not_empty/is_empty); value chips / option dropdown / text; "Hide if" when isVisible false; incomplete rule refused |
| F-130 | Create Form opens the builder: "Untitled form", description, one 'New question' (short answer) |
| F-131 | Builder settings: theme colour (8), frequency (per session / weekly / monthly / on demand), category (5), roles (teacher default) |
| F-132 | Builder questions: types short answer, paragraph, multiple choice, checkboxes, dropdown, linear scale, date, time, file upload, number; blocks title, image, section |
| F-133 | Add question / title / image / section below the focused card; duplicate "(copy)"; delete (not the last); reorder |
| F-134 | Options editor ("Option N", remove when >1); linear scale min 0/1, max 2–10, end labels |
| F-135 | Image block upload: images only, ≤10 MB, `form_images/{uid}/{ms}_{name}` with contentType + `{uploadedBy, usage: 'form_builder_image_block'}`, progress %, Replace / Remove, error messages, "This image could not be loaded." |
| F-136 | Builder "Show only if" on earlier questions (file upload parent: is_not_empty / is_empty only) |
| F-137 | Unsaved-changes indicator; leaving with changes asks first |
| F-138 | Builder save: title required; incomplete rule focuses the card; fields `{id,label,type,required,order i+1,options,validation{min,max} for scale/number,placeholder,conditionalLogic}`; roles default ['teacher'] |
| F-139 | Versioning: same normalized name → deactivate active ones, new doc with version max+1, isActive true, createdAt/updatedAt, createdBy, frequency, category, autoFillRules [], subjectId null, allowedRoles, themeColor; per session/weekly/monthly also set `settings/form_config {daily|weekly|monthlyTemplateId, lastUpdated}`; one batch; "Form saved successfully, previous versions deactivated" |
| F-140 | Phones (native app) keep the Flutter screen |

## Firestore / services touched (both slices)

Reads: `form_responses`, `users`, `admin_preferences/{uid}`, `teaching_shifts/{id}`, `form_templates`, `form`.
Writes: `form_responses/{id}` (review fields, note fields), `admin_preferences/{uid}`, `form_templates`
(add / update / delete), `settings/form_config`. Storage: `form_images/{uid}/…`. Callable: `sendAdminNotification`.
No new collections, fields, rules, indexes or functions.
