# Surah Podcasts — parity results

Tested on `alluwal-dev` on 2026-12-07 with fake `zz_` data and the dev test admin, Next page at `/admin/surah-podcasts/?embed=1` on a local dev server. Flutter behaviour was taken from the source files listed in INVENTORY.md; it was not run side by side. Seeded data and uploaded files were deleted afterwards.

Result key: **pass** = seen working in the Next page and matching the Flutter source; **unit** = covered by `apps/web/src/lib/__tests__/adminSurahPodcasts.test.ts`, not seen in the browser; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given).

| ID | Result | Notes |
|---|---|---|
| P-1 | not tested | Shared access hook (`useEmbeddedAdmin`); switch-off / direct-visit states not exercised for this page. |
| P-2 | pass | Production read-only check: 8 docs, both rule sets give the same 8 (see below). Fallback queries: code only. |
| P-3 | pass | Archived seeded item hidden ("4 items across 3 surahs"). None-active → all: unit. |
| P-4 | pass |  |
| P-5 | pass | Name match and "No results found" seen. Untrimmed match: unit. |
| P-6 | pass | Tile widths follow the same max-extent rule; window width read from the top frame. |
| P-7 | pass | Out-of-range surah: unit (production has none). |
| P-8 | pass | "No results found" seen; "No content uploaded yet" not seen (dev had data). |
| P-9 | not tested | Unreachable in practice: the loader never throws (returns nothing). See D-1. |
| P-10 | pass | Opens with no surah chosen. |
| P-11 | pass |  |
| P-12 | pass | Audio, PDF and Text sections seen; Video not seeded. |
| P-13 | not tested | Every seeded surah kept at least one item. |
| P-14 | pass | Meta row, badge and dates seen; size/duration formats: unit. |
| P-15 | pass | WAV played to the end and reset. Speed cycle: unit. |
| P-16 | pass | M4A/WAV notice shown before play and again after the end. |
| P-17 | unit | Error texts by media error code; see D-7. |
| P-18 | not tested | No video seeded; uses the same player port as Parent Recordings. |
| P-19 | pass | `window.open(url, "_blank", "noopener")` captured. Failure snackbar: code only (see D-5). |
| P-20 | pass |  |
| P-21 | not tested | Needs two players at once; see D-6. |
| P-22 | pass |  |
| P-23 | pass | Text and Cancel seen. |
| P-24 | pass | Item deleted, "Deleted successfully", surah stayed open. Both apps now delete the documents first, then the stored file; `storage.rules` lets admins (the Firestore `isAdmin()` check) delete under `surah_podcasts/` (checked in the Storage + Firestore emulators). |
| P-25 | pass | See D-4. |
| P-26 | unit |  |
| P-27 | pass | Pre-selected from detail, empty from the library button. Default title: unit. |
| P-28 | pass |  |
| P-29 | pass | Text item saved; detail refreshed. |
| P-30 | pass | WAV picked; name and size shown. |
| P-31 | not tested | Unit only (needs a >100 MB file). |
| P-32 | pass | "Duration: 00:02". |
| P-33 | pass | Progress and "Saving..." seen. |
| P-34 | differs | See D-3. |
| P-35 | pass | Written doc read back field by field (table below). |
| P-36 | pass | Empty list seen (dev admin teaches no classes). Student list building: unit. |
| P-37 | unit |  |
| P-38 | unit |  |
| P-39 | pass |  |
| P-40 | not tested | No dev classes for the admin, and seeding shifts could fire shift triggers. Write maps: unit (table below). |
| P-41 | not tested | French not checked in the browser; the four localized strings come from a local map with the app_fr.arb text. |

## Changed on purpose

| ID | Change | Reason |
|---|---|---|
| D-1 | Try Again clears the error card. | Flutter never cleared it; unreachable either way. |
| D-2 | After a reload the search box still shows the active query. | Flutter emptied the box but kept filtering. |
| D-3 | Text after "Upload failed: " / "Failed to save: " is the web SDK's message. | Dart's exception text does not exist on the web. |
| D-4 | Dialogs are always centered (max 540 / 480 px). | Flutter's bottom sheet is for windows under 600 px; phones keep Flutter. |
| D-5 | Open PDF uses `window.open` with `noopener`; snackbar only if it throws. | Browser equivalent of `launchUrl`. |
| D-6 | One-player-at-a-time is done by pausing other media on play. | Same effect as Flutter's `shouldPause`. |
| D-7 | Audio format errors come from media error codes 3/4. | Flutter retried mime candidates; the browser reports support directly. |
| D-8 | The cache-only fallback is a plain read. | The web SDK page has no offline cache. |

## Writes compared field by field

`surah_podcasts/{uuid}` — file upload (read back from dev after a real upload)

| Field | Flutter | Next |
|---|---|---|
| id (doc id) | uuid v4 | uuid v4 |
| surahNumber, surahNameEn, surahNameAr | from the picked surah | same |
| title, description, language | form | same |
| mediaType | audio / video / pdf | same |
| storagePath | `surah_podcasts/{uuid}_surah{n}.{ext}` | same |
| audioUrl | download URL | same |
| durationSeconds | detected, else 0 | same |
| fileSizeBytes | file size | same |
| uploadedBy, uploadedByName | uid; first+last, else name, else "Admin" | same |
| status | "active" | same |
| createdAt, updatedAt | server timestamp | same |
| Storage content type | by extension | same |

`surah_podcasts/{uuid}` — text: same fields with mediaType "text", `textContent`, audioUrl/storagePath empty, duration and size 0 (unit, and read back from dev).

`podcast_assignments` (unit only)

| Case | Fields (both apps) |
|---|---|
| Existing row for (podcastId, teacherId, active) | update `studentIds`, `classId: null`, `active: true`, `assignedAt` |
| New row | `podcastId`, `surahNumber`, `surahNameEn`, `podcastTitle`, `teacherId`, `teacherName` (first+last, else "Teacher"), `studentIds`, `classId: null`, `active: true`, `assignedAt` |

Delete: read item → stop if missing → one batch deleting every assignment with that `podcastId` plus the item → delete the stored file, ignore errors (unit: `deletePodcastInOrder`).

## Production check (read-only, 2026-12-07)

| Measure | Flutter rules | Next rules |
|---|---|---|
| Docs read | 8 | 8 |
| Shown to admin | 8 items across 3 surahs | 8 items across 3 surahs |
| By type (audio / video / pdf / text) | 3 / 2 / 1 / 2 | 3 / 2 / 1 / 2 |
| Unknown-surah folders | 0 | 0 |
| Assignment rows | 4 | 4 |

Match: yes.

**Totals (P-1…P-41):** 28 pass · 4 unit · 1 differs (P-34) · 8 not tested. Plus 8 changes on purpose (D-1…D-8).
