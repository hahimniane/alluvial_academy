# Admin Forms — parity record (Slice B)

## Slice B — Form Builder (templates list, edit dialog, create builder)

Tested 2026-12-06 on `alluwal-dev` with the dev test admin and seeded fake templates: two
versions of one name (v1 inactive, v2 active, list fields with a "Show only if" rule), an
inactive template with map fields and a two-role audience, a public-link template with a file
question, and a template whose audience is a bare string. Every write was read back with the
admin SDK; the uploaded image's path, content type and metadata were read from dev Storage.
`settings/form_config` did not exist on dev before the test. Unit tests:
`apps/web/src/lib/__tests__/adminFormBuilder.test.ts`; switch test
`test/features/forms/admin_forms_builder_web_cutover_test.dart`. The Flutter bridge was
checked in a same-origin iframe harness.

| ID | Result | Evidence |
|---|---|---|
| F-101 | pass | Header, subtitle and Create Form button; on a phone-width window the button wraps under the title |
| F-102 | improved | Live `onSnapshot` of `form_templates`; a template with a malformed field or timestamp still gets a card instead of breaking the list |
| F-103 | pass | "ZZ Weekly Check" v1 + v2 → one card (v2, active); after the builder saved "zz weekly check" v3 the list showed only v3 |
| F-104 | pass | "weekly" → one card; "qqqzz" → "No forms found" |
| F-105 | pass | Inactive + "weekly" → the v1 card (filter runs before the one-card-per-name step, as in Flutter) |
| F-106 | pass | Newest / Oldest / Name A-Z orders checked; templates without `createdAt` sort as oldest |
| F-107 | pass | Badge, name, description, audience, "N field(s)", created date; clicking a card opens Edit |
| F-108 | pass | `allowedRoles: 'Admin'` (string) → "Admins"; `['student','parent']` → "Students, Parents"; none → "No one" |
| F-109 | pass | "No forms found / Try adjusting your search or filters" seen; "No forms yet" covered by the same branch with no rows |
| F-110 | pass | Edit, Who can see this, Share link, Duplicate, Activate/Deactivate, Delete |
| F-111 | pass | Read back: name "ZZ Old Survey (Copy)", fields normalised as `FormTemplate.toMap` (`id`, `placeholder` added), `autoFillRules: []`, `subjectId: null`, `createdBy: null`, inactive copied, new server timestamps |
| F-112 | pass | Activate → `{isActive: true, updatedAt}` read back; toast "Template activated" |
| F-113 | pass | Confirm dialog → doc gone (hard delete); toast "Template deleted" |
| F-114 | pass | Empty audience refused with the Flutter sentence; Teachers + Parents → `allowedRoles: ['teacher','parent']` (canonical order); toast `"ZZ Legacy Roles" is now for Teachers, Parents.` |
| F-115 | pass | Link `https://alluwaleducationhub.org/form/?id=<id>`; Copy → "Link copied"; switch off → `public_link_enabled: false` + `updatedAt` read back; file-question note shown while public |
| F-120 | pass | Name, description, "Form Fields (N)"; Add Field adds `field_<ms>` "New Question" (Short Text) and opens the field editor |
| F-121 | pass | Rows show number, label, Required, type, "2 options"; move down then save → orders 0..3 read back; delete asks "Are you sure you want to delete "New Question"?" |
| F-122 | improved | Read back: `{name, description: 'edited desc' (trimmed), fields map without id key, updatedAt}`; empty field list refused ("Add at least one field before saving.") and nothing written. Toasts read "Template updated" / a readable error instead of the "Error Saving Template E" text |
| F-123 | improved | Dropdown with options " A ", blank, "B" saved as `['A','B']`; no options refused; empty placeholder saved as `null`. A stored type outside the picker list stays selectable instead of breaking the dialog |
| F-124 | pass | Seeded `equals 'Bad'` rule on a radio parent loaded as "2. Rating / is / Bad"; changed to "is not / Good" → `{dependsOnFieldId:'q2', condition:'not_equals', expectedValue:'Good', expectedValues:null, isVisible:true}` read back |
| F-130 | pass | Create Form opens the builder with "Untitled Form", description, one "New Question" short answer; via the Flutter route when framed (`openCreateForm` posted), inline otherwise |
| F-131 | improved | Theme palette (8) recoloured the header and Save; frequency, category and roles saved as stored values. Labels read "Per session", "Teaching reports", "Teacher" instead of "PerSession", "Teaching", "teacher" |
| F-132 | pass | Multiple choice, short answer, title & text, image and linear scale built and saved; picker lists every Flutter type |
| F-133 | improved | Add question/title/image below the focused card; duplicate gave "About you (copy)" and kept the block's text (Flutter dropped block text and images); delete removed it; delete is disabled on the last card. Move up/down buttons added next to drag |
| F-134 | improved | "Option 1", Add option → "Option 2"; scale max 10 → `validation {min:1, max:10}`. The scale range menus show numbers (Flutter showed "V") |
| F-135 | pass | 140-byte PNG uploaded to `form_images/<uid>/<ms>_zz_test_image.png`, `image/png`, `{uploadedBy, usage:'form_builder_image_block'}`; progress shown; Replace / Remove shown; URL saved as the block's placeholder |
| F-136 | pass | Rule on question 1 (multiple choice) offered is / is not / answered / not answered; file-upload parent limited to answered / not answered (unit test) |
| F-137 | improved | "Unsaved changes" shown; Back with changes asks "You have unsaved changes. Leave without saving?". An untouched new form leaves without asking, and closing the tab with changes asks the browser's own question |
| F-138 | pass | Empty title refused ("Please enter a form title"); incomplete rule refused and focused ("Question 2 has a …"); read back: title trimmed, `order` 1..5, `placeholder` = title (content/URL for blocks), `validation` on the scale, rule shape as in Flutter, roles `['teacher','parent']` |
| F-139 | improved | One batch: v2 `isActive: false`, new doc `version: 3` (max of v1, v2 + 1), `createdBy` = admin uid, `themeColor`, `autoFillRules: []`, `subjectId: null`; `settings/form_config {weeklyTemplateId, lastUpdated}` written. An on-demand save left `form_config` alone. The toast mentions older versions only when some were turned off |
| F-140 | pass | Off the web `AdminFormsBuilderEntry` returns `FormsListScreen` before any switch read (`kIsWeb` check); switch rules covered by the switch unit test |

Bridge harness: list frame `B1` posted `{source:'alluwal-admin-forms', frame:'B1', type:'openCreateForm'}`;
create frame `B2` posted `close` on Back and `close` with the success toast after Save. Switch
`off` → "Open Form Builder from the dashboard menu."; outside the dashboard frame the page goes
to `/app/`.

Counts: 23 pass, 8 improved, 0 differ on purpose. Not tested: dragging a card with the mouse
(the browser tool cannot drive HTML5 drag and drop; the reorder logic is unit-tested and the
Move buttons were used), and the iframe inside a real Flutter web build (the harness stood in).

### Open questions for the owner (kept as today)

- The create builder does not save linear-scale end labels (Flutter never wrote them).
- The edit dialog and Duplicate drop field keys they do not know.
- Delete is a hard delete.
- Number questions get `validation {min: 1, max: 5}`.
- Cancelling the field editor after Add Field keeps the "New Question" row (Flutter adds the row first).
