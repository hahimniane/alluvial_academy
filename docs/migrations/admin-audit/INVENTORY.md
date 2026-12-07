# Admin Audit — Flutter inventory

Inventory of the live Flutter UI behind the admin sidebar item **Audits** ("Audits"), taken before the Next.js migration. Labels are the English text the user sees, with the French in parentheses. "hardcoded" means the label is an English (or French) literal with no French version. **[broken]** means it does not do what its label says. **[unreachable]** means the code exists but no live path reaches it. **[junk]** means the l10n key name is shown as the label.

## Flutter files

- `lib/features/audit/screens/admin_audit_screen.dart`: list, filters, table, review dialog, generate, period dialog and exports. Most of the file is dead code (see the last section).
- `lib/features/audit/widgets/audit_detail_panel.dart`: the slide-in detail panel and its header, menu and banners.
- `lib/features/audit/widgets/audit_tabs/audit_class_log_tab.dart`, `audit_forms_tab.dart`, `audit_assignments_tab.dart`, `audit_evaluation_tab.dart`
- Shared widgets: payment line dialog, penalty reason codes, advance-payment card, `teacher_dispute_resolution_dialog` (`openTeacherDisputeResolutionDialog`).
- `lib/features/audit/widgets/admin_audit_detail/*`: the leader workspace (`AdminAuditEvaluationWorkspace`, `admin_audit_metrics_sidebar.dart` and the tab widgets).
- `lib/features/audit/screens/admin_audit_review_screen.dart`, `coach_evaluation_screen.dart`, `teacher_audit_detail_screen.dart`
- Services:
  - `teacher_audit_service.dart`
  - `optimized_audit_loader.dart` / `OptimizedTeacherLoader` / `OptimizedCSVExporter`
  - `advanced_excel_export_service.dart`
  - `admin_audit_service.dart`
  - `admin_audit_ceo_submissions_service.dart`
  - `admin_audit_tasks_query_service.dart`
  - `admin_audit_form_title_resolver.dart`
  - `admin_audit_csv_export.dart`
- Server: `functions/handlers/leader_pay.js` (`approveLeaderPay`, `getLeaderPayMonth`) and the `sendAuditNotification` callable.

## Entry points

- Admin dashboard case 19 is `AdminAuditScreen()`, reached from the sidebar item "Audits" (`screenIndex: 19`).
- Cross-navigation calls `AdminAuditScreen(initialTeacherId, initialYearMonth)` from two places:
  - the All Submissions Flutter screen (icon "View Audit" / "Voir l'audit");
  - the web frame message `openTeacherAudit`.
- Case 20 is `TeacherAuditDetailScreen()`. It sits only in the teacher sidebar ("Reports" → "My Report", id `my_audit`). The `audit_notification` push handler (`core/services/notification_service.dart`) also opens it.
- Case 21 is the debug-only sidebar item "Test Audit Génération". It is not migrated.

## Data touched

**Reads**
- `teacher_audits`:
  - one month: `yearMonth ==`, ordered by `overallScore` desc;
  - all-time mode and the export dialog read the **whole collection**.
- `users`:
  - teacher search: role or user_type teacher/Teacher, plus admins who teach (checked with `teaching_shifts` limit 5);
  - admin and leader lists.
- `form_responses`:
  - the month's labels: `submittedAt` in the month, limit 500;
  - per-teacher forms and advance forms;
  - leader submissions: every response for the month, filtered on the client.
- `tasks`: by `dueDate` in the month.
- `admin_audits`: `yearMonth ==`.
- `staff_payouts`: read on the server when pay is reopened.

**Writes**
- `teacher_audits/{teacherId}_{yyyy-MM}`:
  - review chain, status, auditFactors, coachEvaluation, paymentSummary, changeLog;
  - adminFormAcceptanceOverrides, discussionChatId, teacherAcknowledgedAt;
  - full regeneration through `computeAuditsBatch`.
- `form_responses`: makeup approval fields.
- `teaching_shifts`: status repair during generation.
- `audit_notifications/{auditId}_{status}`
- `admin_audits/{adminId}_{yyyy-MM}`:
  - regenerated metrics;
  - CEO fields;
  - evaluation drafts;
  - leader pay, through the callable.
- Chat messages in the teacher's Admin Support thread.

**Callables**
- `sendAuditNotification`
- `getLeaderPayMonth`
- `approveLeaderPay`

**RECOMPUTE**

`TeacherAuditService.recomputeSingleAuditPreservingCoach` reruns the generator for one teacher. It merges with the existing doc and keeps these fields: coachEvaluation, auditFactors, status, reviewChain, changeLog, adminFormAcceptanceOverrides, teacherAcknowledgedAt, discussionChatId, coachScore and the merged paymentSummary. Overall = auto×0.6 + coach×0.4.

Only three writes go through it:
- `appendAdminFormAcceptanceOverrides`
- `approveMakeupClassForms`
- `rejectMakeupClassForms`

Every other write below is marked "no RECOMPUTE".

**Strict clock policy**

From 2026-11 onward (`AuditPolicyConstants.isYearMonthAfterStrictPolicy`), forms no longer change hours or pay, and bulk-accept and makeup actions are hidden.

**Rules**
- `teacher_audits`:
  - read: admin or the owner;
  - create and delete: admin only;
  - update: admin; the owner may only set `teacherAcknowledgedAt`, or `reviewChain` together with `status = disputed`.
- `audit_notifications`:
  - create: admin;
  - update: admin or the teacher.
- `admin_audits`: no explicit rule. It falls through to the catch-all.

---

## L-1xx — List header and stats

| ID | Flutter behaviour |
|---|---|
| L-101 | Back arrow. Only shown when the screen can pop (pushed by cross-navigation). |
| L-102 | Title "Audit Management" ("Gestion de l ' audit"; the stray spaces are in the French text). The subtitle uses key `manageTeacherPerformanceAndPayments`. |
| L-103 | Segmented button "Teachers" / "Admins" ("Enseignants" / "Administrateurs"). Default Teachers. In Admins mode the control moves to the left of the title. The first switch to Admins loads admin audits for the month (LA-101). |
| L-104 | Period button. Label: "MMM yyyy" for one month, "start – end" for a range, or "All time" ("Tout"). Opens P-101. Default is the current month, or `initialYearMonth`. |
| L-105 | "Refresh" ("Actualiser"). Force-reloads teacher audits; in Admins mode it reloads admin audits. |
| L-106 | Stat cards. Teachers mode only, hidden while loading and when the list is empty. Labels are hardcoded English. Values come from all loaded audits, **not** the filtered list: "Teachers" (count), "Avg Score" (x.x%), "Total Payment" (sum of net, falling back to gross when net is 0; "$0.00" when there is none), "Pending" (pending + coachSubmitted, orange "!" badge when > 0). |
| L-107 | Refresh overlay. A grey layer with a spinner covers the screen while a reload runs. |

## F-1xx — Filters and toolbar

| ID | Flutter behaviour |
|---|---|
| F-101 | Search field. Hint "Search by name, email, phone, or ID" ("Rechercher par nom, e-mail, téléphone ou identifiant"). Uses `AppSearch.matchesMap` over teacher search data (name, email, phone, studentCode, kioskCode) plus the audit's name, email, userId and doc id. Resets the page to 0. Hidden while loading. |
| F-102 | Cross-nav teacher chip. Shows the teacher's name (or the id when there is no name) with an × that clears the filter. Only shown when opened with `initialTeacherId`. |
| F-103 | "All Departments" ("Tous les départements") dropdown. **[broken]** It has no items and does nothing. |
| F-104 | Filter icon button. **[broken]** `onPressed: (){}`. |
| F-105 | "Review Mode" ("Mode révision"). Disabled when the filtered list is empty. Pushes `AdminAuditReviewScreen(audits: filtered, teacherSearchData)` and force-reloads on return. |
| F-106 | "Csv" button. Runs X-101. |
| F-107 | "Export" ("Exporter") button. Opens X-102. |
| F-108 | Status filter and tier filter state (`_statusFilter`, `_tierFilter`, default 'all'). **[unreachable]** Only dead code can set them, so the live list is never filtered by status or tier. |

## T-1xx — Table

Loading uses `OptimizedAuditLoader.loadAuditsOptimized`. Load errors are swallowed and show the empty state. Server order is overallScore desc; multi-month mode orders by yearMonth desc, then score. There is no client sort by default. Page size is 10.

| ID | Flutter behaviour |
|---|---|
| T-101 | Column headers. "Teacher Profile" (sorts by name), "Department" (not sortable), "Audit Date" (sorts by yearMonth) and "Score" (sortable) are hardcoded English. "Status" ("Statut") and "Actions" ("Actions") are localized. |
| T-102 | Sorting. Tapping the active column flips asc/desc; a new column starts ascending; the active arrow is blue. Sorting does not reset the page. |
| T-103 | Teacher cell. Avatar initial in the tier colour (excellent green, good blue, needsImprovement amber, anything else red), then name and email. |
| T-104 | Department cell. First key of `hoursTaughtBySubject`, or "N/A". |
| T-105 | Audit Date cell. "MMM d, yyyy" for the first day of the month, plus "Generated up to: MMM d" from `lastUpdated` (hardcoded). |
| T-106 | Score cell. Progress bar and value. |
| T-107 | Status badge (hardcoded). pending "Pending Review" orange; completed "Approved" green; disputed "Disputed" red; coachSubmitted "Submitted" blue. Any other status shows the raw enum name (e.g. "ceoApproved"). |
| T-108 | Loading state. Linear progress bar, "Loading audits…" ("Chargement des audits…") and 6 skeleton rows. |
| T-109 | Empty state. "No Audits Found" ("Aucun audit trouvé"), "Try Changing The Month Or Generating" ("Essayez de changer le mois ou de générer"), and an outlined button "Generate Now" ("Générer maintenant") that opens G-101. |
| T-110 | Pagination text. **[junk]** It literally reads "Showing Start End Of Total Results" ("Affichage de la fin du début des résultats totaux"), with no numbers. |
| T-111 | "Previous" ("Précédent") and "Next" ("Suivant"). **[broken]** Changing the period does not reset `_currentPage`, so the list can open on an empty page. |

## A-1xx — Row actions

| ID | Flutter behaviour |
|---|---|
| A-101 | Eye icon, tooltip "View Audit Details" ("Voir les détails de l'audit"). All statuses. Opens a 680px panel sliding in from the right: `AuditDetailFullPanel(enableEditing: true)` (D-1xx). `onAuditChanged` replaces the row locally. |
| A-102 | Description icon, tooltip "View Submissions" ("Voir les soumissions"). All statuses. Pushes `AdminAllSubmissionsEntry(initialTeacherId, initialYearMonth, pushed: true)`. |
| A-103 | "Review" ("Révision") button. coachSubmitted only. Opens R-101. |
| A-104 | Edit icon, tooltip "Edit Evaluation" ("Modifier l'évaluation"). coachSubmitted and completed. Opens CoachEvaluationScreen (CE-1xx). |
| A-105 | Dispute button. disputed only. Label "Resolve dispute" ("Traiter la contestation") when the dispute is pending, otherwise "View dispute" ("Voir la contestation"). Opens DS-101 with `readOnly: !pending`, then updates the row and force-reloads. |
| A-106 | pending and ceoApproved rows have only A-101 and A-102. **[unreachable]** Once the CEO approves, the row has no Review button, so the founder step (ceoApproved → completed) cannot be done from the table. The only way to reach completed is to pick "Founder" in R-101 on a coachSubmitted row, which skips the CEO step. |

## R-1xx — Review dialog (`_showReviewDialog`)

| ID | Flutter behaviour |
|---|---|
| R-101 | Title "Admin Review" ("Examen administratif"). |
| R-102 | Teacher box. Name, "Score: N% • tier" and "Current Status: STATUS" (both hardcoded). |
| R-103 | "Review As" ("Révision") radios. "Ceo" ("Ceo", default) and "Founder" ("Fondateur"). |
| R-104 | "Decision" ("Décision") dropdown. "Approve" ("Approuver", `approved`, default), "Needs Revision" ("Révision des besoins", `needs_revision`), "Reject" ("Rejet", `rejected`). |
| R-105 | Comment field. Default text "Reviewed" ("Révision"); label "Review Comment" ("Commentaire du réexamen"); hint "Add Any Comments Or Corrections"; helper **[junk]** "Required Field Default Reviewed". If cleared, the English literal 'reviewed' is saved. |
| R-106 | "Cancel" and "Submit Review" / "Submitting..." (hardcoded). |
| R-107 | Save: `TeacherAuditService.submitReview(auditId, role, status, notes)` writes to `teacher_audits` (no RECOMPUTE). ceo writes `reviewChain.ceoReview` and sets status ceoApproved when approved, otherwise coachSubmitted. founder writes `reviewChain.founderReview` and sets completed when approved, otherwise ceoApproved. Each ReviewEntry stores {reviewerId, reviewerName, role, reviewedAt, status, notes, signature}, plus `lastUpdated`. On approval it also runs R-108. |
| R-108 | `_createAuditNotification`. Sets `audit_notifications/{auditId}_{status}` to {auditId, teacherId, yearMonth, newStatus, read: false, createdAt}. Calls the `sendAuditNotification` callable (teacherId, auditId, yearMonth, status, bodyText). Posts an in-app message in the teacher's Admin Support chat, which also writes `discussionChatId`. |
| R-109 | Result. Snackbar "Review Submitted", then the list reloads. **[broken]** The method's `false` return is ignored, so a failed write still reports success. Exceptions show **[junk]** "Error E". |

## G-1xx — Generate audits

| ID | Flutter behaviour |
|---|---|
| G-101 | Trigger. Black bottom bar "Generate Audits" / "Generating..." (hardcoded). It starts collapsed as a bolt icon with tooltip "Generate Audits"; the toggle tooltip is "Expand" / "Collapse". The T-109 button also opens it. In Admins mode the bar runs LA-104 instead. |
| G-102 | Loading teachers. Spinner dialog "Loading Teachers". No teachers: orange snackbar "No teachers found. Make sure teachers have audits for the selected period." Error: "Error Fetching Teachers E". |
| G-103 | Picker dialog. Title "Generate Audits" ("Générer des audits"); info text **[junk]** "Select Teachers To Generate Regenerate Audit". |
| G-104 | Search field, same hint as F-101. |
| G-105 | "Select All" selects visible teachers. "Select New Only" ("Sélectionner seulement Nouveau") selects visible teachers with no audit in the loaded period. "Clear" ("Effacer") empties the selection. |
| G-106 | Teacher list. One CheckboxListTile per teacher: name, a "Has Audit" ("Vérification") chip, email underneath. Empty states "No Teachers Found" / "No teachers found. Make sure…". |
| G-107 | "Cancel" and "Generate (N)" (hardcoded). Disabled when nothing is selected. |
| G-108 | Write: `TeacherAuditService.computeAuditsBatch(teacherIds, _selectedYearMonth)`. Reads `teaching_shifts` up to now, `timesheet_entries`, `form_responses` (`yearMonth ==`), `tasks` by dueDate and `users`. It may repair `teaching_shifts` from missed to `partiallyCompleted` (`status_repaired_missed_with_timesheet`, `last_modified`). Batch-sets `teacher_audits`, merged with existing docs (same fields kept as RECOMPUTE). **[broken]** It always uses `_selectedYearMonth`, which is the start month in range mode and all-time mode. |
| G-109 | Progress dialog (`_EnhancedProgressDialog`, hardcoded): percent ring; "Generating Audits" / "✨ Complete!"; "n / N teachers" / "N teachers processed"; an emoji message that changes every 3s; the current teacher name; "Elapsed: Xs" and "• ~Xs remaining"; a progress bar. **[broken]** The name comes from `allTeachers[completed]` rather than the selected list, so it shows the wrong teacher. |
| G-110 | Result snackbar (hardcoded): "Generated N audit(s). N teacher(s) with no data. N error(s) in Xs". |
| G-111 | Error dialog when errors > 0: "Audit Generation Errors"; a "Summary" box ("✅ n successful / ❌ n errors / ⏭️ n skipped (no data)"); "Error Details" listing each name (or "Teacher xxxxxxxx...") with its error as selectable text; "Close" / "OK". |

## P-1xx — Period dialog

| ID | Flutter behaviour |
|---|---|
| P-101 | 380px dialog, title "Select Period" ("Sélectionner une période"), close ×. |
| P-102 | Mode chips: "One month" ("Un mois", default), "Two months" ("Deux mois"), "Custom range" ("Plage personnalisée"), "All time" ("Tout"). |
| P-103 | One month. The last 24 months as "MMMM yyyy", with a check on the selected one. |
| P-104 | Two months. 23 consecutive pairs as "MMM yyyy – MMM yyyy". |
| P-105 | Custom range. "Start month" ("Mois de début") and "End month" ("Mois de fin") lists. End months before the start are disabled; picking a start after the end moves the end. |
| P-106 | All time. Loads `getAvailableYearMonths`, which reads the whole `teacher_audits` collection, then every month. |
| P-107 | "Cancel" / "Apply" ("Appliquer"). Apply clears the list, force-reloads, and also reloads admin audits in Admins mode. The page is not reset (T-111). |

## X-1xx — Exports

| ID | Flutter behaviour |
|---|---|
| X-101 | Teacher CSV (`_exportToCSV` → `OptimizedCSVExporter`), built from the **filtered** list. Header: `Teacher Name,Email,Department,Audit Date,Score,Status,Total Hours,Total Classes,Payout,Coach Review,CEO Review,Founder Review` (Payout = net). File `teacher_audits_{yyyy-MM}.csv`. Snackbars: "Generating Csv", "Csv Exported Successfully", "Error Exporting Csv E". |
| X-102 | Excel export dialog (`_ExportDialog`). Title "Export Audit Report" ("Rapport de vérification des exportations"); subtitle "Excel With Monthly Pivot Tables". |
| X-103 | "Filter By Teacher" dropdown. "All Teachers" plus one "name (email)" entry per loaded audit. |
| X-104 | Checkbox "Export All Months Pivot View". Status line "Loading available months..." / "N months available - Parallel loading" (hardcoded). `_loadAvailableMonths` reads the **whole** `teacher_audits` collection. |
| X-105 | "Sheets Included In Export" chips (hardcoded, mixed French and English): 🎯 Dashboard, 📋 Activité, 💰 Paiement, 📝 Evaluation, ✅ Reviews, 🏖️ Leave Requests. |
| X-106 | Summary text: "Exporting N audit(s) for yyyy-MM" or "Export N months with pivot tables…" (hardcoded). |
| X-107 | "Cancel" and "Export Excel" / "Exporting..." (hardcoded). Runs `AdvancedExcelExportService.exportToExcel(audits, yearMonth or 'all_months', locale)`. Errors: **[junk]** "No Data To Export With Current" and "Error Exporting E". All-months mode throws 'No audit data found' when empty. |
| X-108 | Admin CSV (`_exportAdminAuditsToCsv` → `AdminAuditCsvExport`). Admins-mode bottom bar button "Export admin CSV" ("Exporter CSV admins"); disabled when there are no admin audits ("No admin audits to export for this month."). Columns: admin_name, admin_email, year_month, overall_score_pct, form_compliance_pct, task_efficiency_pct, forms_submitted, tasks_completed, tasks_assigned_total, tasks_overdue, tasks_acknowledged, tasks_created_by_admin, avg_completion_days, sub_tasks_ratio_pct, forms_breakdown (`id:count\|…`), ceo_notes. **[broken]** Leader pay fields (base, bonus, cut, net, approval) are left out. File `admin_audits_{yyyy-MM}.csv`. |
| X-109 | Leader evaluation PDF / Excel, from LA-1xx summary tab. Files `admin_eval_{adminId}_{ym}_{yyyyMMdd_HHmm}.pdf` / `.xlsx`. |

## LA-1xx — Leader / admin view (Admins mode)

| ID | Flutter behaviour |
|---|---|
| LA-101 | Load. `AdminAuditService.loadAdminAudits(ym)` reads `admin_audits` where `yearMonth ==`; missing names are filled from `users`. Runs on the first switch to Admins and on refresh or period change. The first audit is selected automatically. |
| LA-102 | Admin picker. Spinner while loading; hidden when there are no audits. 180px dropdown sorted by name; hint "Administrators" ("Administrateurs"); tooltip "{n} admins" plus "Open the menu to switch administrators…". The selected item shows "Name (score%)". Each item shows name, score% and "Forms N% · Tasks eff. N%", with a tooltip listing email, "Forms submitted: n", "Tasks completed: c / t", "Overdue: n" and "Acknowledged: a / t". |
| LA-103 | Empty state (hardcoded): "No admin audits for yyyy-MM" / 'Click "Generate Audits" to compute admin metrics'. |
| LA-104 | Generate (bottom bar in Admins mode): `AdminAuditService.generateAdminAudits(ym)`. People: users with user_type admin/super_admin, teachers with `is_admin_teacher`, and leaders from the `getLeaderPayMonth` callable {month}; inactive users are skipped. Reads `form_responses` by yearMonth and `tasks` by dueDate in the month. Batch `set(merge: true)` with `toFirestoreRegenerationMap`: adminId, adminName, adminEmail, yearMonth, formsBreakdown, formsSubmitted, totalTasksAssigned, tasksCompleted, tasksOverdue, tasksAcknowledged, tasksCreatedByAdmin, avgTaskCompletionDays, tasksByLabel (top 25), formComplianceScore, taskEfficiencyScore, overallScore (0.55 form + 0.45 task), subTasksRatio, leadershipHours, leadershipHoursPayUsd, lastUpdated. CEO fields are kept. Reloads after. Error snackbar "Error generating admin audits: e" (hardcoded). |
| LA-105 | Workspace (`AdminAuditEvaluationWorkspace`). Metrics sidebar (LA-11x) plus 6 tabs: "Forms review" ("Formulaires"), "Tasks" ("Tâches"), "Context forms" ("Formulaires contexte"), "Evaluation summary" ("Synthèse évaluation"), "Submissions by form" ("Soumissions par formulaire"), "CEO notes" ("Notes CEO"). |
| LA-106 | Draft autosave, debounced 500ms, for criterion scores and section comments. `updateAdminEvalDraft` does a set-merge of {adminEvalScores, adminEvalSectionComments} on `admin_audits`. **[broken]** Because of the merge trap, setting a score back to N/A or clearing a comment never removes the stored value. |
| LA-110 | Sidebar, collapsed (default, 86px). "Score" and N% (hardcoded); chevron tooltip "Expand metrics". |
| LA-111 | Sidebar, expanded (268px). Title "Computed metrics"; chevron tooltip "Collapse metrics"; rows Score (blue), "Forms" N%, "Tasks eff." N%. |
| LA-112 | "How is this score calculated?" expansion, closed by default. The help text shows the 55 / 45 weights. |
| LA-113 | KPI rows: "Forms submitted"; "Tasks completed" c / t; "Overdue" (red when > 0); "Acknowledged" a / t; "Tasks created" ("Tâches créées"); "Sub-task intensity" N%; "Avg completion (days)" (one decimal, or "—"). |
| LA-114 | "Submissions by form". Only when formsBreakdown is not empty. Top 12 by count. Titles come from `AdminAuditFormTitleResolver` (spinner while loading); `_unknown` shows "Unknown form"; a small id footnote appears when a title was found. |
| LA-115 | "Task labels" ("Étiquettes de tâches"). Only when tasksByLabel is not empty. Label → count. |
| LA-120 | Forms review tab. "Theme / filter" dropdown; theme names come from the taxonomy `titleEn` (hardcoded English, e.g. "All CEO forms"). `AdminAuditCeoSubmissionsService.loadSubmissions` reads all of the month's `form_responses`, then filters by submitter and the template allowlist, newest first. |
| LA-121 | Submission dropdown "title · MMM d, HH:mm" and a `FormSubmissionDetailsView` preview. **[unreachable]** "No matching submissions for this month." never shows; with no submissions the tab shows "Select a submission to preview". |
| LA-122 | Criteria rail (shared by the forms and tasks tabs). "Evaluation criteria (0–5, N/A)"; criterion labels and hints from `labelEn` / `hintEn` (hardcoded English); chips 0–5 and "N/A"; "Evaluator comment" with hint "Optional. Included in PDF/Excel under this section." Saves through LA-106. |
| LA-123 | Tasks tab. `AdminAuditTasksQueryService` loads tasks in the month where the admin is assignee or creator. Header "Tasks in month" and "Assigned: a · Done: d · Overdue flag: o". Expansion tiles show due date, raw status enum, role "Assignee" / "Creator" (hardcoded), description, labels and "Sub-tasks: n". **[broken]** The empty state says "No matching submissions for this month.". |
| LA-124 | Context forms tab. Hint "Facts-finding and payment / advance submissions for this admin."; list plus preview; empty state "No matching submissions…". |
| LA-125 | Evaluation summary tab. "Manual evaluation scores"; "Average (entered scores only): x%" with a progress bar; "Export evaluation PDF" / "Export evaluation Excel" (X-109); "Entered scores" list showing "v / 5" or "N/A". |
| LA-126 | Submissions by form tab. Top 40 rows. Empty state "No per-form breakdown". |
| LA-130 | CEO notes tab header. "Monthly payment adjustments" with the hint text. |
| LA-131 | "Leader pay" box. "Leadership hours this month: {h} h, {amt} from timesheets" or "No leadership hours clocked this month."; "Use this amount" copies the hours pay into the base field (only when not locked and hours pay > 0). |
| LA-132 | Amount fields "Pay for the month (USD)", "Bonus (monthly, USD)", "Pay cut (monthly, USD)". Read-only when locked. |
| LA-133 | "Justification (bonus or pay cut)". **[broken]** Still editable while pay is locked. |
| LA-134 | Live "Final pay: {amount}" = base + bonus − cut, floored at 0, or the locked net. Hint "Pay for the month + bonus − pay cut. Finance counts it once approved." or, when locked, "Reopen the pay to change these amounts." |
| LA-135 | Locked state. "Approved by {name} on {date}: {amount}" and a "Reopen" ("Rouvrir") button. |
| LA-136 | "CEO notes" text field (6 lines). "Save notes" ("Enregistrer les notes") / "Saving..." (hardcoded). `saveNotes` validates amounts with `parseUsdAmount` ("Amounts must be numbers, like 1500 or 1500.50. Nothing was saved."). `updateCeoWrittenFields` does a set-merge on `admin_audits` of {ceoNotes, ceoBonusMonthlyUsd, ceoPaycutMonthlyUsd, ceoAdjustmentRationale, leaderBasePayUsd}. The success snackbar reuses the label "Save notes". |
| LA-137 | "Approve pay" ("Approuver le salaire"). Needs base > 0 ("Enter the pay for the month first."). Saves first (LA-136), then calls `approveLeaderPay` {audit_id, approve: true}. On the server: verifyAdmin, assertMonthOpen, then write leaderPayStatus 'approved', leaderNetPayUsd, leaderPayApprovedBy / ByName / At and lastUpdated. Re-reads the doc afterwards. Errors show `FirebaseFunctionsException.message`. |
| LA-138 | Reopen. `approveLeaderPay` {approve: false} deletes those approval fields. The server refuses when `staff_payouts/{month}_{leaderId}_leader` is already paid. |

## D-1xx — Detail panel (`AuditDetailFullPanel`)

| ID | Flutter behaviour |
|---|---|
| D-101 | Header. Avatar, name, "email · yyyy-MM", score pill, status pill: "Completed" ("Terminé"), "Submitted" ("Soumis"), "Disputed" ("Contesté"), anything else "Pending" ("En attente"). |
| D-102 | "Performance Evaluation" button. Switches to the Evaluation tab (EV-1xx). |
| D-103 | Chat icon, tooltip "Open chat with teacher", with an unread badge from `watchUnreadIncomingMessageCount`. Tap: `ensureAuditDiscussionChatId` finds or creates the Admin Support chat and writes `discussionChatId` + `lastUpdated` on `teacher_audits` (no RECOMPUTE). Then opens ChatScreen with a prepared draft summary. Error **[junk]** "Error E". |
| D-104 | Share icon, tooltip "Share with teacher (copy)". Copies the same summary text; snackbar "Audit summary copied to clipboard". |
| D-105 | ⋮ "Overview". KPI dialog: "Classes completed", "Hours taught", "Forms". |
| D-106 | ⋮ "Payment summary". "Gross salary" / "Net salary", or "No payment data" (hardcoded). |
| D-107 | ⋮ "Change Log". Entries newest first, with factor field labels "· Rating / Observation / Payment impact / Action plan …", "Coach payment lines", "Removed:" / "Added:", "Reason:", Yes / No (hardcoded). Empty state "No changes recorded". |
| D-108 | Payslip strip. "Payslip read confirmation" with "Acknowledged {date}" or "Not confirmed yet". |
| D-109 | Dispute box, when the audit has a dispute. "Teacher dispute", status in capitals, "Field: …", reason, "Suggested correction". A Resolve / View button opens DS-101, but only when `enableEditing` is on. |
| D-110 | Makeup banner. "{n} missed-class report(s) still need Approve or Reject…" with "Open Teaching forms". When makeups are pending, the panel opens on the Teaching forms tab. |
| D-111 | Tabs (hardcoded): "Class log", "Teaching forms", "Assignments & assessments", "Evaluation". **[broken]** `enableEditing` is not passed down, so the tabs can always be edited. |

## CL-1xx — Class log tab (read-only)

| ID | Flutter behaviour |
|---|---|
| CL-101 | Stat strip. "Scheduled", "Completed", "Missed" and "Gross pay" are hardcoded; "Hours taught" is localized. |
| CL-102 | Column-group chips "All", "Operations", "Time & Pay", plus the hint "Scroll right for more columns". Default columns: Date, Students, Subject, Sched., Worked, Pay. Other columns: Clock-in, Clock-out, Billed, Rate, Form, Status. |
| CL-103 | Cells. Status "✗ Missed" / "✓ Done"; Form "✓ Filed". |
| CL-104 | Expanded row. "Billed hours rule: Min(worked, scheduled)", "Theoretical (billed × rate)", "Recorded base pay (source)", "Manual adjustment", "Final pay", "Form linked". |
| CL-105 | Empty state "No Classes Found". |

## TF-1xx — Teaching forms tab

| ID | Flutter behaviour |
|---|---|
| TF-101 | Top notice. From the strict-policy month on: "Hours and pay for this month come from clock-in and clock-out only…". Earlier months show the makeup banner instead. |
| TF-102 | Stats: "Total teaching forms", "Accepted", "Rejected (no shift)", "Rejected (no timesheet)", "Rejected (duplicate)", "Readiness forms". |
| TF-103 | Sections: "Accepted ({n})", "Rejected — no linked shift ({n})", "Rejected — no timesheet ({n})", "Rejected — duplicate ({n})". |
| TF-104 | Row badges: Accepted; Makeup approved / Makeup pending review / Makeup rejected; Rejected (…). Missed-slot hint "Missed on schedule; report filed (no timesheet on that slot)." |
| TF-105 | Bulk accept (months before the strict policy only). Checkboxes on the no-shift and no-timesheet sections; bar showing the count, "Select all in this section" and "Accept selected (override rules)". |
| TF-106 | Reason dialog "Reason for manual acceptance", hint "Short note (stored on the audit)", default 'Admin override'. Write: `appendAdminFormAcceptanceOverrides` updates `teacher_audits.adminFormAcceptanceOverrides` and sets `form_responses` {makeupApprovalStatus: 'approved', makeupReviewedAt, makeupReviewerAdminId, makeupReviewerAdminName}, **then RECOMPUTE**. Snackbar "Forms accepted; audit metrics were recalculated". |
| TF-107 | "Approve makeup" (before the strict policy). Confirm "Mark this makeup as approved?". `approveMakeupClassForms` sets the `form_responses` makeup fields to approved, **then RECOMPUTE**. Snackbar "Makeup approved". **[broken]** No message on failure. |
| TF-108 | "Reject makeup" (before the strict policy). Reason field, hint "Reason shown in audit history", default 'Rejected'. `rejectMakeupClassForms` sets `form_responses` makeupApprovalStatus 'rejected' and makeupRejectionReason, **then RECOMPUTE**. Snackbar "Makeup rejected; pay updated". **[broken]** No message on failure. |
| TF-109 | Right pane. Nothing selected: "Select a form to view its content". Unmatched: "No matching shift found". Otherwise `FormSubmissionDetailsView`. |
| TF-110 | Empty state "No forms submitted". |

## AS-1xx — Assignments & assessments tab (read-only)

| ID | Flutter behaviour |
|---|---|
| AS-101 | Stats (hardcoded): "Assignments", "Quizzes", "Student assessments", and "Midterm" / "Final exam" shown as Yes / No. |
| AS-102 | List header "Assessments & assignments (N shown)" (hardcoded). A row without a form id shows "Missing form id". |
| AS-103 | Empty states "No forms submitted" and "No assignment or assessment forms in this snapshot…". |

## EV-1xx — Evaluation tab

| ID | Flutter behaviour |
|---|---|
| EV-101 | Left panel "Live audit data" (hardcoded): Completion, Hours, Missed, Late clock-ins, Daily reports, Assignments, Quizzes, Student assessments, Midterm, Final exam, Overdue tasks. |
| EV-102 | "Coach payment lines" card. "Estimated net after lines and advances: $x"; one delete icon per line; "Add payment line" opens PL-101. |
| EV-103 | "Advance payments" card with a subtitle and "Load from advance forms". `fetchAdvancePaymentSubmissions` reads `form_responses` where formId is the advance template, plus userId and yearMonth. Individual rows cannot be removed. |
| EV-104 | Factor cards. "N/A (skip score)" chip; rating 0–5 labelled Critical / Below / Meets / Good / Excellent / Outstanding (hardcoded); "Observations..." field (hardcoded). |
| EV-105 | Footer "Overall: t / max" and a submit button labelled "Performance Evaluation". Disabled while makeups are pending, re-checked against fresh data on tap: "{n} missed-class report(s) must be approved…". A makeup hint appears in the footer. |
| EV-106 | Submit: `TeacherAuditService.updateAuditFactors` writes `teacher_audits` (no RECOMPUTE): auditFactors, coachScore, overallScore, performanceTier, status = coachSubmitted, lastUpdated, paymentSummary (coachAdjustmentLines + net), changeLog (arrayUnion), and coachEvaluation stamped {coachId, coachName, evaluatedAt}. Refused while makeups are pending. Notifies the teacher. Then `syncAuditAdvancePayments` writes paymentSummary.advancePayments and the net. **[broken]** Status is always set to coachSubmitted, which sends a completed or ceoApproved audit back into review. |
| EV-107 | Snackbars (hardcoded): "Evaluation submitted successfully", "Evaluation saved, but advance payments did not sync…", "Failed to submit evaluation". |

## PL-1xx — Payment line dialog (shared by EV and CE)

| ID | Flutter behaviour |
|---|---|
| PL-101 | Title "Add payment line". |
| PL-102 | Type: "Penalty (subtract)" (default) or "Bonus (add)". |
| PL-103 | "Amount (USD)". Validation **[junk]** "Please Enter AValid Number". |
| PL-104 | Penalty "Reason" dropdown, hint "Select a reason". Codes: late_clock_in "Late clock-in" (Retard au pointage); missed_class "Missed a class without notice" (Cours manqué sans préavis); late_class_report "Late class report" (Rapport de cours en retard); left_class_early "Left class early" (Cours quitté trop tôt); no_camera_or_setup "Camera/setup not as required" (Caméra ou installation non conforme); conduct "Conduct" (Comportement); other "Other" (Autre). |
| PL-105 | Penalty note. "Note (required)" when the reason is Other, otherwise "Note (optional)". Errors "Choose a reason." and "Add a note when the reason is Other." |
| PL-106 | Bonus "Reason" text field, default '—'. |
| PL-107 | "Cancel" / "OK". Adds the line locally; nothing is saved until EV-106 / CE-107. |

## DS-1xx — Dispute dialog (`openTeacherDisputeResolutionDialog`)

| ID | Flutter behaviour |
|---|---|
| DS-101 | Title "Resolve teacher dispute", or "View dispute" when read-only. |
| DS-102 | Shows field, reason, "Suggested correction", resolved date and "Admin Response". |
| DS-103 | Pending only. "Response to teacher" chips "Accept" (default) / "Reject"; text field with hint "Explain your decision. The teacher will see this message."; checkboxes "Require the teacher to confirm they read the payslip again" (off) and "Notify the teacher (in-app)" (on). |
| DS-104 | "Cancel" / "Close" and "Submit resolution" (disabled while the text is empty). |
| DS-105 | Write: `resolveTeacherDispute` on `teacher_audits` (no RECOMPUTE). Sets `reviewChain.teacherDispute` {status, adminResponse, resolvedAt}; restores status to `auditStatusBeforeDispute` (or coachSubmitted); deletes `teacherAcknowledgedAt` when re-confirmation is required; notifies the teacher when asked and the restored status is visible to teachers. Messages "Dispute resolution saved." / "Could not save resolution. Check permissions and try again.". |

## RS-1xx — Review mode screen (`AdminAuditReviewScreen`, summary)

| ID | Flutter behaviour |
|---|---|
| RS-101 | AppBar "Audit Review Mode". 260px list pane headed "Audit Management" with the month, the F-101 search hint, and chips "All" / "Pending" / "Done". Pending = neither completed nor coachSubmitted; Done = completed or coachSubmitted. |
| RS-102 | Rows: avatar, name, "dept · N%", status dot. Width ≥ 900px shows the D-1xx panel beside the list; narrower screens show the panel full screen with "Back to list". Nothing selected: "Select a teacher audit to review". |
| RS-103 | **[broken]** The list keeps the audits it was opened with and does not update after edits in the panel. |

## CE-1xx — Coach evaluation screen (`CoachEvaluationScreen`, summary)

| ID | Flutter behaviour |
|---|---|
| CE-101 | 550px side panel. Header "Performance Evaluation", name, "Audit: ym" (hardcoded), "Overall Score: t / max (p%)". Uses default factors when the audit has none; "Loading Evaluation Factors" while the list is empty. |
| CE-102 | Suggested scores. `getFormSuggestedScores` matches the bi-weekly form by teacher name. Only loaded when every rating is 5. Chip "Suggested: n/5" with "Apply". |
| CE-103 | Factor card: "Rating (0 to 5)", "OBSERVATIONS", "Explain your rating..." (hardcoded). |
| CE-104 | Rating < 5 box. **[broken]** Its label reads "Required for ratings below 9". Fields "Payment impact (e.g., -10%)" and "Corrective action plan..." (hardcoded). |
| CE-105 | Same payment line (PL) and advance-payment cards as EV-102 / EV-103. |
| CE-106 | "Cancel" and "Submit Evaluation". |
| CE-107 | Calls `updateAuditFactors` + `syncAuditAdvancePayments`, same writes as EV-106 (no RECOMPUTE). **[broken]** The `false` return is ignored and "Audit Submitted Successfully" always shows. `onSaved` closes the panel and force-reloads the list. |

## TR-1xx — Teacher "My Report" (`TeacherAuditDetailScreen`, summary)

| ID | Flutter behaviour |
|---|---|
| TR-101 | Title "My Monthly Report"; month picker (the teacher's audit months, or the last 12); Refresh. |
| TR-102 | Shows the audit in any status, pending included. When the doc id is not the teacher's own: "Report not available" / "Your report for {month} is not yet finalized or does not exist." |
| TR-103 | Marks the teacher's `audit_notifications` read and shows the banner "Your audit report has been updated…". |
| TR-104 | Body: ConnectionReportCard; summary (with hardcoded French 'Taux' and 'Conformité'); actions card; "Classes this month"; dispute form. |
| TR-105 | "I confirm I have read this payslip" writes `teacherAcknowledgedAt`. Done state: "Acknowledged on {date}". |
| TR-106 | "Open discussion" opens a personal chat with `coachId` (or ChatPage), **not** the Admin Support thread that D-103 uses. |
| TR-107 | Dispute. Allowed when there is no dispute or the last one was rejected; the reason needs at least 20 characters. `submitDispute` writes `reviewChain.teacherDispute` (pending), `auditStatusBeforeDispute` and status disputed. **[broken]** The `false` return is ignored. |

---

## Dead code (not migrated)

All of these live in `admin_audit_screen.dart`. A grep finds no live caller: each name appears only at its own declaration or is called from other dead code.

- Old list UI: `_buildSummaryGrid`, `_buildAnimatedAuditCard`, `_ModernAuditCard` (+ `_ModernStatusPill`, `_MetricItem`, `_SecondaryActionButton`), `_buildModernFilters`, `_buildModernSkeletonLoader`, `_buildFilterChips` / `_buildFilterChip` (the only setters of the status and tier filters, F-108), `_buildModernActionButton`, `_onModernCardReviewTap`.
- `_exportToExcel` (superseded by X-102).
- `_showAdminAuditDetailDialog`.
- `_showPaymentAdjustmentDialog`, the only caller of `TeacherAuditService.updatePaymentAdjustment`.
- `_AuditDetailSheet` and its helpers. These are the only callers of `linkFormToShift`, `createShiftFromUnlinkedForm`, `applyFormPenalty` and the per-teacher `computeAuditForTeacher`:
  - `_DaySection`, `_ShiftRow`, `_FormRow`;
  - `_FormsComplianceSummary`, `_OrphanShiftsPenaltySection`, `_AdminFormCard`;
  - `_StatBox`, `_DetailRow`, `_MetadataRow`;
  - `_AuditDayItem`, `_ShiftItem`, `_FormItem`;
  - the link, ban and create-shift dialogs.
- `_DraggableFullScreenDialog`.
- `_AdminAuditDetailPanel`, which is inside a `/* */` comment (about lines 2889–3235).
- Small widgets: `_SummaryCard`, `_StatTile`, `_CompactStat`, `_StatusBadge`, `_QuickStat`.
- `_animationController`, used only by the dead code above.
