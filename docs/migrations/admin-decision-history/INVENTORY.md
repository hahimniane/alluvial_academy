# Decision History — Flutter inventory

Source: `lib/features/audit/screens/decision_history_screen.dart`, `lib/features/audit/utils/decision_history_filter.dart`, `lib/core/widgets/decision_history_card.dart` (`DecisionHistoryEventTile`), `lib/core/models/decision_audit_event.dart` (dashboard case 37).
Next route: `/admin/decision-history` (embedded), switch `settings/admin_decision_history_web_cutover`. Port: `apps/web/src/components/admin-embed/DecisionHistoryAdmin.tsx`, logic `apps/web/src/lib/decisionHistory.ts`.

| ID | Flutter behaviour |
|---|---|
| D-1 | White header: indigo fact-check icon, "Decision history", description line. |
| D-2 | Search field, hint "Search by person, email, ID, record, or action". |
| D-3 | Search = AppSearch: names actorName; emails actorEmail; ids actorUid + entityId; extra entityLabel, action, actorRole. |
| D-4 | Twelve choice chips in order: All decisions, Users, Shifts, Invoices, Timesheets, Applications, Tasks, Forms, No-show reviews, Enrollments, Audits, Settings; selected chip indigo with a check. |
| D-5 | Data: live stream of `decision_audit_events` orderBy `recorded_at` desc limit 200; docs without `recorded_at` are not returned by the query. |
| D-6 | Fields read snake_case first, camelCase second; `recorded_at` Timestamp / DateTime / ISO string. |
| D-7 | Loading spinner (first load only). |
| D-8 | Error: red "Decision history could not be loaded." |
| D-9 | Empty after filtering: "No matching decisions found." |
| D-10 | Tile title = action label (63 known actions), anything else "Decision". |
| D-11 | Entity label line shown when non-empty and not equal to the entity id. |
| D-12 | "By {actor}": System automation (actor_kind system, or a service-account uid/email/name), else the name unless it looks like a phone or email, else "Unknown person". |
| D-13 | Icons: settings icons for system, person icons otherwise. |
| D-14 | Tooltip on the actor line: "Technical details: email · role · uid" (service-account values skipped). |
| D-15 | Role line under the actor (not for system). |
| D-16 | Date on the right: `yMMMd + jm`, local time, in the app's locale. |
| D-17 | All texts localized (en/fr from `app_*.arb`). |
