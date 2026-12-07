# Public Site CMS — parity results

Tested on `alluwal-dev` on 2026-12-06 with fake `zz_` data and the dev test admin, old (Flutter dev build, switch off) and new (Next, switch on) side by side through one local origin that serves Flutter at `/app/` and Next for the rest, so the Flutter dashboard embedded the Next page exactly as it will in production. Seeded data was deleted afterwards.

Result key: **pass** = same behaviour seen in both; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" means covered by `apps/web/src/lib/__tests__/` instead of the browser.

| ID | Result | Notes |
|---|---|---|
| P-101 | pass |  |
| P-102 | pass | Rail shown inside the 1024-px window although the content area is narrower — same as Flutter (both use the window width). |
| P-103 | pass |  |
| P-104 | pass | Uploads succeeded on dev, so the claim sync ran. |
| P-105 | pass |  |
| P-106 | pass |  |
| P-110 | pass |  |
| P-111 | not tested | The loader cannot throw, so Retry is unreachable (same in Flutter). |
| P-112 | pass |  |
| P-113 | pass |  |
| P-114 | pass |  |
| P-115 | pass | unit (legacy field fallbacks). |
| P-116 | pass |  |
| P-117 | pass |  |
| P-118 | pass | Real write read back: only parsed fields written, bullets trimmed/empties dropped, all three tracks, `updatedAt`; Flutter then showed the saved values. Whole numbers are stored as integers (Dart wrote doubles); every reader accepts both. |
| P-119 | pass |  |
| P-201 | differs | The team list re-reads straight after save/delete/import; Flutter web waited up to 30 s for its next poll. |
| P-202 | pass |  |
| P-203 | not tested | Broken-image tooltip not provoked. |
| P-204 | pass |  |
| P-205 | pass | 18 imported inactive; a second import skips existing ids. |
| P-206 | pass |  |
| P-207 | pass |  |
| P-208 | pass |  |
| P-209 | pass |  |
| P-210 | not tested | Team photo upload not run in the browser; same uploader as the hero image (tested) and the path is unit-tested. |
| P-211 | pass |  |
| P-212 | pass | Linked user → city order checked. |
| P-213 | pass | Linking a user already used by another profile is refused with the same message. |
| P-214 | differs | Clearing the photo URL now removes `imageUrl`; Flutter left it out of the merge, so the old photo came back. Rest of the payload read back (active true, photoAsset kept). |
| P-215 | pass |  |
| P-220 | pass |  |
| P-221 | differs | A slower older search can no longer overwrite newer results. |
| P-222 | pass |  |
| P-223 | pass |  |
| P-224 | pass |  |
| P-301 | pass |  |
| P-302 | pass |  |
| P-303 | pass |  |
| P-304 | pass |  |
| P-305 | pass | 3 imported, then 0 imported / 3 skipped. |
| P-306 | pass |  |
| P-307 | pass |  |
| P-308 | not tested | Testimonial photo upload not run in the browser; same uploader, path unit-tested. |
| P-309 | pass |  |
| P-310 | pass |  |
| P-401 | pass |  |
| P-402 | pass |  |
| P-403 | pass | Real write read back (URLs trimmed, enabled flags). |
| P-501 | pass |  |
| P-502 | pass |  |
| P-503 | differs | Browser colour picker instead of flutter_colorpicker; still saves `#RRGGBB` upper case. |
| P-504 | pass |  |
| P-505 | pass | Real upload: `public_site_assets/cms/{uid}/landing/main_{ms}_zz_pixel.png`, content type sniffed `image/png` from the bytes. |
| P-506 | pass | Real write read back. |

**Totals:** 47 pass · 4 differs on purpose · 4 not tested.

Rows without a note were compared by sight in both apps on the same dev data.
