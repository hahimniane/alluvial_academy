# No-Show Alerts (Class Presence) — parity results

Tested on `alluwal-dev` on 2026-12-06 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data was deleted afterwards.

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

| ID | Result | Notes |
|---|---|---|
| N-101 | pass |  |
| N-102 | pass |  |
| N-103 | pass |  |
| N-104 | pass |  |
| N-105 | pass | unit / seen briefly on load. |
| N-106 | pass | unit (error state renders the same text and Retry). |
| N-107 | pass | Teacher and student pickers filled from dev users. |
| N-108 | pass | Seen merging in; the 500-row cap itself is unit-tested (dev has fewer rows). |
| N-109 | pass |  |
| N-110 | pass |  |
| N-111 | pass | Overlapping windows merged to 40 min, 10 min late, open/closed windows, never joined — identical to Flutter on the same seeded data. |
| N-112 | pass | unit |
| N-113 | pass |  |
| N-114 | pass |  |
| N-201 | differs | The search text survives a refresh or month change; in Flutter the box came back empty while the old search kept filtering. |
| N-202 | pass |  |
| N-203 | pass |  |
| N-204 | pass |  |
| N-205 | pass |  |
| N-206 | pass |  |
| N-207 | pass |  |
| N-208 | differs | "No users found" is translated; Flutter hard-coded it in English. |
| N-209 | differs | Browser date inputs instead of the Material picker; same 2024-01-01 … now+30 days bounds. |
| N-210 | pass | Never joined 10 / Joined late 2 on the seeded data, same in both. |
| N-211 | pass | unit |
| N-212 | pass | unit; "Last 7 days" gave 3 rows in both. |
| N-213 | pass |  |
| N-214 | pass |  |
| N-301 | pass |  |
| N-302 | pass |  |
| N-303 | pass |  |
| N-304 | pass |  |
| N-305 | pass |  |
| N-306 | differs | Same clipboard text (checked); falls back to the older copy command if the browser refuses the clipboard. |
| N-307 | pass |  |
| N-308 | pass |  |
| N-309 | pass | Real write on a fake alert read back: status, reviewed_at, actions, labels, reviewer uid/name/email, note. |
| N-310 | not tested | Local "reviewed" display checked; the failure snackbar was not provoked. |
| N-311 | differs | No pull-to-refresh on the web; the title-bar refresh does the same reload. |
| N-401 | pass |  |
| N-402 | pass | Previous month steps back to November; next disabled on the current period; labels switch "This month" → "Monthly". |
| N-403 | pass | `getPresenceOverview` called on dev with `{periodType, referenceDate: Monday 12:00Z}`; populated states checked with an intercepted response. |
| N-404 | pass |  |
| N-405 | pass | Intercepted response. |
| N-406 | pass | Intercepted response. |
| N-407 | pass | Intercepted response. |
| N-408 | pass | Counts checked with an intercepted response. |
| N-409 | pass | Intercepted response. |
| N-410 | pass | Intercepted response. |
| N-411 | pass | Intercepted response. |
| N-412 | not tested | `reviewPresenceDrop` is not deployed on alluwal-dev; the call was intercepted and its payload `{shiftId, reviewerName, actions, actionLabels, note}` matched Flutter's. |
| N-413 | pass | Intercepted response. |

**Totals:** 45 pass · 5 differs on purpose · 2 not tested.

Rows without a note were compared by sight in both apps on the same seeded data.
