# Admin Audit — parity

IDs refer to [INVENTORY.md](INVENTORY.md).

| Screen | Next route | Switch doc |
|---|---|---|
| Audits (dashboard case 19) | `/admin/audits/?embed=1` inside the Flutter content area | `settings/admin_audit_web_cutover` |
| My Report (case 20, `TeacherAuditDetailScreen`) | not moved (teacher screen, see below) | — |

Flutter entry: `AdminAuditEntry` (case 19, and the two "open audit" links in
All Submissions). Web + admin + switch on → `AdminAuditWebFrame`; anything else
→ `AdminAuditScreen`, unchanged.

## How the work is split

- **Native in Next**: list, header figures, period, search, sort, paging,
  teacher CSV, the read-only audit panel (header, payslip confirmation,
  dispute summary, makeup banner, class log, payment summary, share text), the
  leader list, leader pay, CEO notes and the leader CSV.
- **Runs the Flutter code, in the Flutter frame** (asked for by `postMessage`,
  `source: alluwal-admin-audit`): teacher generation, leader generation, the
  Excel export dialog, Review Mode, the CEO/Founder review, the coach
  evaluation, the full audit panel (teaching forms, assignments, evaluation,
  change log, chat), the dispute dialog, the leader evaluation workspace and
  the teacher's submissions. These are the same Dart widgets and service calls
  as the Flutter screen, so their writes are unchanged by construction.
- Generation is client-side Dart (`TeacherAuditService.computeAuditsBatch`,
  `AdminAuditService.generateAdminAudits`), not a callable. It is never
  re-implemented in the browser; the page asks the frame to run it.

Pure logic (all hours/pay maths) lives in `apps/web/src/lib/adminAuditPay.ts`
and `apps/web/src/lib/adminAudit.ts`, with tests in
`apps/web/src/lib/__tests__/adminAudit*.test.ts` mirroring
`test/features/audit/*_test.dart`, `functions/tests/aggregator.test.js` and the
class log builder.

## Counts

| | IDs |
|---|---|
| Same, native | 53 |
| Same, Flutter code in the frame | 86 |
| Differs on purpose | 15 |
| Not moved (TR, teacher screen) | 7 |
| Total | 161 |

The native IDs are covered by unit tests, the production check and a browser
run on the dev project (see "Browser check on dev").

## Same, native

L-101 (back arrow when opened from All Submissions: `back=1`), L-103, L-104,
L-105, L-106, F-102, F-105, F-106, F-107, F-108 (status and tier stay "all"), T-101 to T-107, T-109, A-102 to A-106, P-101 to P-106, X-101, X-108,
LA-101, LA-103, LA-126, LA-130 to LA-138, D-101, D-104, D-106, D-108, D-109,
CL-101 to CL-105. X-101 and X-108 produce identical files; only their
snackbar wording differs (table below).

Money figures checked line by line against the Flutter classes: every class log
row (source, worked, billed, form hours, base, manual adjustment, final, rate,
scheduled, start), the totals, gross by source, the panel's net (gross −
penalties + bonuses + admin adjustment ± coach lines − advances), the stored
payment summary fields, `netAfterAdvances`, the pending-makeup count, the
share/chat summary text in English and French, the teacher CSV and the leader
CSV, and leader base / bonus / cut / final / locked pay. See "Production check".

## Same, Flutter code in the frame

R-101 to R-109, G-101 to G-111 (trigger is native, dialogs and generator are
Flutter), X-102 to X-107, X-109, LA-104 to LA-106, LA-110 to LA-115, LA-120 to LA-125, D-102,
D-107, D-111, TF-101 to TF-110, AS-101 to AS-103, EV-101
to EV-107, PL-101 to PL-107, DS-101 to DS-105, RS-101 to RS-103, CE-101 to
CE-107.

The full panel opens from the native panel ("Open full audit", the Teaching
forms / Assignments / Evaluation tabs, "Performance Evaluation", "Open Teaching
forms"), at the matching tab (`AuditDetailFullPanel.initialTab`, new, default
0). The leader workspace opens with "Open evaluation" and shows its four
evaluation tabs; its Form breakdown and CEO notes tabs are omitted there
because the page shows both (`breakdownTab` / `ceoNotesTab` are now optional;
the Flutter screen still passes both).

## Differs on purpose

| ID | Difference | Why |
|---|---|---|
| A-101 | The eye icon opens a native read-only panel; edits happen in the Flutter panel it links to. | Display moved, writes stay on the tested Dart code. |
| D-103 | The chat opens in Flutter as before, but the chat icon has no unread-message badge. | The badge stream is Flutter chat code. |
| D-105 | Overview figures (classes, hours, forms) sit at the top of the panel instead of a ⋮ dialog. | Same figures, one click fewer. |
| D-110 | With pending makeups the native panel opens on Class log (banner + "Open Teaching forms"), not on Teaching forms. | Teaching forms is a Flutter tab. |
| L-102 | French title "Gestion de l'audit" (Flutter: "Gestion de l ' audit"). | Typo in the French text. |
| L-107 | No grey overlay during a refresh; the list stays until new data arrives. | — |
| F-103, F-104 | The empty "All Departments" dropdown and the filter icon are not shown. | They do nothing in Flutter. |
| G-101 | Generate bar is always open (no collapse toggle). | — |
| T-108 | Spinner instead of skeleton rows. | — |
| T-110 | "Showing 1–10 of 25" with real numbers. | Flutter shows the raw key text. |
| T-111, P-107 | Changing the period or the search goes back to page 1. | Flutter can open on an empty page. |
| X-101, X-108 | Snackbars read "Generating CSV", "CSV exported", "Could not export the CSV." | Flutter shows raw key text ("Csv Exported Successfully", "Error Exporting Csv E"). The files are identical. |
| LA-102 | Leader picker is a plain select (name and score); counts are in the option tooltip. | — |
| LA-136 | Save error reads "Error: message" (Flutter: "Error E: message"). | Raw key text. |
| F-101 | Extra search fields (phone, student and kiosk codes) are read for the audited teachers by id, instead of from the teacher/admin-who-teaches queries. | Same fields for every listed audit; avoids a classes query per admin. |
| — | The native panel covers the frame (content area), not the whole Flutter window. | It lives in the embedded page. |
| — | The period dialog's mode buttons wrap onto two lines; Flutter scrolls them sideways. | All four stay visible in the narrow dialog. |

Kept as Flutter has them (owner decision, 2026-12-07: leave them for now):
- the teacher CSV writes the audit date unquoted ("Nov 1, 2026"), so its comma
  splits that cell, exactly like the Flutter file;
- labels that show raw key text in Flutter keep their meaning here, and
  Flutter-hardcoded English labels (stat cards, table headers, status badges,
  class log) stay English in French;
- generating for a range only covers the start month (the generator is the
  Flutter one).

The header "Total payment" uses each audit's stored net (`totalNetPayment`),
as Flutter does (owner decision, 2026-12-07). The panel's own net can differ
from it in Flutter too; that is unchanged.

## Writes, field by field

| Action | Where it runs | Fields |
|---|---|---|
| Save notes (LA-136) | Next | `admin_audits/{id}` set-merge `{ceoNotes, ceoBonusMonthlyUsd, ceoPaycutMonthlyUsd, ceoAdjustmentRationale, leaderBasePayUsd}` — same keys and values as `updateCeoWrittenFields` (amounts through the same `parseUsdAmount`). Checked on dev against the Flutter web screen: same keys, values and Firestore value types (a whole amount is an integer from both; Flutter web numbers are JS numbers too). |
| Approve / Reopen pay (LA-137, LA-138) | Next | Callable `approveLeaderPay` `{audit_id, approve}`, after the same save, then re-reads the doc. The server locks/clears the pay as before. |
| Leader evaluation draft (LA-106) | Flutter frame | unchanged (`updateAdminEvalDraft`). |
| Review, evaluation, disputes, makeups, form acceptance, generation, advances | Flutter frame | unchanged (same Dart calls). |

## Production check (read-only, November and October 2026)

The stored `teacher_audits` and `admin_audits` of each month were read with
firebase-admin and run through both the Dart classes (`TeacherAuditFull.fromMap`,
`AuditClassLogRowBuilder`, `AuditMessageComposer`, `OptimizedCSVExporter`,
`AdminAudit`, `AdminAuditCsvExport`) and the new TS code. Result: every teacher
audit (25 per month, about 1,800 class rows) and every leader audit (14 per
month) gave identical figures, texts and CSV files. Status counts and header
figures match. Scripts live outside the repo.

## Browser check on dev (2026-12-07)

Flutter dev web build (`FIREBASE_ENV=dev`) at `/app/` and the Next dev server
on one origin, signed in as the dev test admin, switch on (allowlist) for that
admin. Inside the Flutter dashboard:

| Checked | Result |
|---|---|
| Audits opens the embedded page; standalone `/admin/audits/` bounces to `/app/` | yes |
| List, period change (one month), search, paging (12 audits, "Showing 11–12 of 12") | yes |
| Generate (teachers): Flutter dialog over the page, 12 teachers selected, generator wrote 2 audits, page reloaded on Flutter's message | yes |
| Read-only panel; Teaching forms / Evaluation open the full Flutter panel at that tab; closing returns to the native panel | yes |
| Review Mode (Flutter route) and back | yes |
| Leader "Open evaluation" opens the Flutter workspace with its four tabs | yes |
| Teacher CSV export, Excel export dialog (filtered set, "Exporting 1 audit(s)") | both ran; file contents were compared in the production check, the browser pane does not keep downloads |
| Leader Save → Approve → Reopen on two made-up leader audits, one from Next and one from the Flutter screen (switch off), same inputs | every field identical in value and Firestore type after each step; only `lastUpdated` / `leaderPayApprovedAt` timestamps differ |
| Switch off | dashboard shows the Flutter screen; an already-open page locks itself |

Two bugs found and fixed in this run:
- Flutter dialogs and panels drawn over the page did not get clicks (the
  iframe under them did). The frame now sets `pointer-events: none` on the
  iframe whenever another route is on top (`ModalRoute.isCurrentOf`).
- The period dialog's mode buttons collapsed to nothing under the month list.

Seeded and generated documents and the dev switch were removed afterwards;
dev counts are back to what they were before the run.

## Not moved

TR-101 to TR-107: index 20 is the teacher's own "My Report"
(`TeacherAuditDetailScreen`); the admin list never opens it. It stays on
Flutter (owner decision, 2026-12-07).

## Not verified

- The CEO/Founder review dialog, coach evaluation submit, dispute dialog and
  audit chat were not exercised in the browser (they are the unchanged Flutter
  widgets, opened through the same bridge path as the panels above).
- Leader generation was not run on dev (it would rewrite the dev leader audits).
