# Decision History — parity results

Tested on `alluwal-dev` on 2026-12-06 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data was deleted afterwards.

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

| ID | Result | Notes |
|---|---|---|
| D-1 | pass |  |
| D-2 | pass |  |
| D-3 | pass | Searches by id fragment (`zzinv1`), email, name all matched; unit-tested field by field. |
| D-4 | pass |  |
| D-5 | pass | Same 200 rows; a seeded camelCase-only event (no `recorded_at`) is absent in both. |
| D-6 | pass | unit |
| D-7 | pass |  |
| D-8 | pass | unit (query error path renders the same text). |
| D-9 | pass |  |
| D-10 | pass |  |
| D-11 | pass |  |
| D-12 | pass | System, service account, phone-like and email-like names checked with seeded events. |
| D-13 | pass |  |
| D-14 | pass | `title` tooltip shows the same string. |
| D-15 | pass |  |
| D-16 | pass | "Dec 6, 2026 9:27 PM" / "6 déc. 2026 21:27". |
| D-17 | pass | French checked by setting the Flutter language to fr. |

**Totals:** 17 pass · 0 differs on purpose · 0 not tested.

Rows without a note were compared by sight in both apps on the same seeded data.
