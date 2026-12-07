# Admin Settings — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data and the dev switch docs were deleted afterwards. Production was only read (firebase-admin, no writes, no callables).

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

| ID | Result | Notes |
|---|---|---|
| S-1 | not tested | Only admins open this page; non-admins get the shared access prompt used by every embedded admin page. |
| S-2 | pass |  |
| S-3 | pass | Production read: document present, email not set, notify-all off, 4 saved recipients, read the same. |
| S-4 | pass |  |
| S-5 | pass | Invalid and trailing-space emails rejected with the same message; valid save wrote the trimmed `notification_email` + `updated_at`. |
| S-6 | pass |  |
| S-7 | pass | Ticking/unticking wrote `no_show_recipient_admin_ids` in click order plus `updated_at`; a saved id no longer in the admin list is kept and written back, as in Flutter. |
| S-8 | pass | Production read: 12 admins in both, same order. |
| S-9 | not tested | The dev document kept a removed admin id, so the list was never empty; same condition in code. |
| S-10 | pass |  |
| S-11 | pass | On/off wrote `mobile_classes_allow_all_teachers` + `updated_at` to `app_settings/global`, same messages. Production read: off. |
| S-12 | pass | "Manage teachers" opens the Flutter screen full screen; Back returns. |
| S-13 | pass | Shows the Flutter build number. |
| S-14 | pass | French strings copied from the Flutter French file, English-only sections stay English. |

**Totals:** 12 pass · 0 differs · 2 not tested.

All three pages show messages in the shared web snackbar (a centred floating bar) instead of Flutter's full-width bar; text and timing are the same.
