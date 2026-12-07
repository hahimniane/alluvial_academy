# Class Recordings — parity results

Tested 2026-12-07 on `alluwal-dev` with the dev test admin, Next page at `/admin/recordings/?embed=1` (Next dev server), against the real dev callables, with six fake `zz_` recordings (two teachers, a name-only teacher, a recording with no student, a processing one, a failed one, one expiring in two days) pointing at a 4-second test clip in dev storage, plus four fake users. All of it was deleted afterwards. The Flutter screen was not run side by side; Flutter behaviour comes from the Dart source (the parent-area port of the same screen, reused here, was compared side by side in the parent migration).

Result key: **pass** = same behaviour; **differs** = changed on purpose (reason given); **not tested** = could not be exercised (reason given). "unit" = `apps/web/src/lib/__tests__/adminRecordings.test.ts` / `parentRecordings.test.ts`.

| ID | Result | Notes |
|---|---|---|
| R-1 | pass | Real dev callable; failed recording absent; role answered `admin`. |
| R-2 | pass | Seeded names shown; teacher found by phone digits. |
| R-3 | pass |  |
| R-4 | pass | unit (error texts); same card as the parent port. |
| R-5 | pass | Teachers → Students → Dates → Shifts → Fragments walked end to end. |
| R-6 | pass | "Teachers / 3 teachers", "Students / 2 students", "Dates / 2 dates with recordings", "Shifts / 1 shift on this date", "Quran Hifz / 2 fragments · …". |
| R-7 | pass | Refresh from the Fragments level went back to Teachers. |
| R-8 | differs | Picking a card or going back also empties the visible box. Flutter clears the query but its controller-less field keeps showing the old text (which then no longer filters). |
| R-9 | pass | Order by latest date; "2 students · 3 recordings"; name-only teacher card; unit for the unknown teacher and sort ties. |
| R-10 | pass | Only the chosen teacher's recordings; "Unknown Student" for the recording without students. |
| R-11 | pass | "Saturday, Dec 5, 2026 / 2 recordings". |
| R-12 | pass | "Quran Hifz / 2 fragments · Ready: 2 · Quran"; "Class Recording" for a recording without a class name. |
| R-13 | pass | "Fragment 1", Ready chip, "Auto-deletes in about 2 months · Feb 5, 2027". |
| R-14 | pass | Processing / Not Ready labels: unit. |
| R-15 | pass | Real dev `getClassRecordingPlaybackUrl`; the video loaded the stored file (`zz_recordings/zz_clip.mp4`) through the signed link and played (4 s). |
| R-16 | pass | Player shown with ±10 s, seek bar, times, full screen, Close Player. |
| R-17 | pass | Production has no recordings today: both apps show "No recordings yet" (see below). |
| R-18 | pass |  |
| R-19 | pass | Switch off → "Open Recordings from the dashboard menu."; teachers/students/parents keep Flutter through `AdminWebPageEntry`. |

**Totals:** 18 pass · 1 differs on purpose · 0 not tested.

## Production read-only check (2026-12-07)

The deployed `listClassRecordings` handler code was run locally against production as an admin with Flutter's arguments (it only reads `users` and `class_recordings`): role `admin`, 0 recordings, 0 scanned. A direct read of `class_recordings` also returned 0 documents. So on production both Flutter and Next show the Teachers header with "0 teachers" and "No recordings yet". Bucket logic was therefore checked on dev data and in unit tests only.
