# Curriculum Books — parity results

Tested on `alluwal-dev` on 2026-12-06 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data was deleted afterwards.

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

| ID | Result | Notes |
|---|---|---|
| C-1 | pass |  |
| C-2 | pass |  |
| C-3 | pass | `window.open` captured: `…alphabet_and_fatha.pdf#view=Fit`, `_blank`. |
| C-4 | pass | `…alphabet_and_fatha.pptx`, `_blank`. |
| C-5 | pass | Blocked tab → same snackbar text. |
| C-6 | pass | Phones never get the Next page (kIsWeb gate). |
| C-7 | pass |  |
| C-8 | pass | Switch off → "Open Curriculum Books from the dashboard menu."; allowlist → page; direct visit without `embed` → `/app/`. |

**Totals:** 8 pass · 0 differs on purpose · 0 not tested.

Rows without a note were compared by sight in both apps on the same seeded data.
