# Send Notification — parity results

Tested on `alluwal-dev` on 2026-12-06 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data was deleted afterwards.

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

| ID | Result | Notes |
|---|---|---|
| S-1 | pass |  |
| S-2 | pass | Same active users and order (dev data). |
| S-3 | pass |  |
| S-4 | differs | Switching Send To now always recomputes the list; Flutter left a stale role filter on the list after switching to Selected Users. |
| S-5 | pass |  |
| S-6 | differs | Broken ARB English fixed: "Choose ARole" → "Choose a role", "Please Select ARole" → "Please select a role"; error snackbars drop the trailing " E". |
| S-7 | pass |  |
| S-8 | pass |  |
| S-9 | pass |  |
| S-10 | pass |  |
| S-11 | differs | Going back from Selected to Individual keeps only the one person the radio shows; Flutter kept every ticked id and sent to all of them without showing it. |
| S-12 | pass |  |
| S-13 | pass | Payload captured for individual, role and selected modes and compared field by field; one real dev call (individual, fake user with no devices, email off) returned "Total Recipients: 1". |
| S-14 | pass | Intercepted response → same snackbar + results dialog; email lines only when ticked. |
| S-15 | pass |  |
| S-16 | pass | Intercepted 500 → red snackbar, form kept. |
| S-17 | pass |  |
| S-18 | pass | Map key order inside "Summary" follows Firestore's order, as in Flutter. |
| S-19 | pass |  |
| S-20 | pass |  |
| S-21 | pass |  |

**Totals:** 18 pass · 3 differs on purpose · 0 not tested.

Rows without a note were compared by sight in both apps on the same seeded data.
