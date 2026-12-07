# Surah Podcasts — Flutter inventory (admin path)

Source: `lib/features/surah_podcast/screens/surah_podcast_screen.dart` (`SurahPodcastScreen`, dashboard case 27) with role admin / super_admin, plus what it opens: `screens/surah_detail_screen.dart`, `widgets/upload_podcast_dialog.dart`, `widgets/assign_podcast_dialog.dart`, `widgets/podcast_player_widget.dart`, `widgets/video_player_widget.dart`, `services/surah_podcast_service.dart`, `constants/surah_data.dart`.
Next route: `/admin/surah-podcasts` (embedded, `?embed=1`), switch `settings/admin_surah_podcasts_web_cutover`.
Next port: `apps/web/src/components/admin-embed/surah-podcasts/*`, rules in `apps/web/src/lib/adminSurahPodcasts.ts`.

Out of scope: the teacher view (Library / Shared tabs) and the student / parent view (assigned content only) of the same screen. Teachers and students also reach index 27 (and teachers open it from their home screen); they never get the Next page and keep Flutter.

| ID | Flutter behaviour (web, admin) |
|---|---|
| P-1 | Access: admins on web named by the switch get the Next page; every other role and every phone keeps Flutter. |
| P-2 | Load: `surah_podcasts` ordered by `surahNumber`, limit 100, from the server; on failure the same 100 without ordering (server, then cache) sorted by surah; on failure nothing. Full-page spinner while loading (also on every reload). |
| P-3 | Admin list: only `status == 'active'` items; if none is active but some exist, all of them. |
| P-4 | Header: library icon, "Surah Library", "{items} items across {surahs} surahs" (no singular), refresh button. |
| P-5 | Search "Search by surah name or number...": surah English name (case-insensitive), Arabic name or number contains the text; the text is not trimmed. |
| P-6 | Grid of surah folders, ascending surah number; max tile width 280 px and 1.1 ratio on a window wider than 600 px, else 200 px and 0.95; 12 px gaps. |
| P-7 | Folder: navy number badge, English name, Arabic name, then count chips (audio blue, video purple, PDF red, text green) for types present. A surah number outside 1–114 leaves an empty cell. |
| P-8 | Empty states: no items → "No content uploaded yet" / "Upload audio, video, or text content for any surah."; no match → "No results found" / "Try a different search term." |
| P-9 | Error card (text "Failed to load content", "Try Again" localized). |
| P-10 | Floating "Add Content" button opens the add dialog with no surah chosen. |
| P-11 | Tapping a folder opens the surah detail inline: back arrow, "{n}. {English}", "{Arabic} · {ayahs} Ayahs", "+" (tooltip "Add content"). |
| P-12 | Detail sections in order Audio, Video, PDF, Text, each "Title (count)" with an icon; empty sections hidden; other media types not listed. |
| P-13 | Detail empty: folder icon, "No content yet" (localized), "Add audio, video, PDF, or text content for this surah.", "Add Content" button. |
| P-14 | Cards: title, language badge (EN/FR/AR/upper-cased), ⋯ menu; description (audio/video 2 lines, PDF 1 line); meta row (duration mm:ss, size B/KB/MB, date "Dec 7, 2026") hidden when duration and size are both 0. |
| P-15 | Audio player: play/pause, seek bar, elapsed/total (stored duration until the file reports its own), speed chip 0.75x→1.0x→1.25x→1.5x→2.0x. |
| P-16 | Audio M4A/WAV links: amber "M4A/WAV may not play on web. Use the mobile app or upload MP3." with a play button until played (again after it ends). |
| P-17 | Audio failure: red banner "This audio format is not supported on web. Try MP3 format or use the mobile app." (format errors) or "Failed to play audio", with retry. |
| P-18 | Video card: `VideoPlayerWidget` (same player the recordings screen uses). |
| P-19 | PDF card: red "Open PDF" (localized) opens the download URL in a new tab; on an exception "Could not open PDF" (localized) red snackbar. |
| P-20 | Text card: green icon, text in a grey box, "Added {date}". |
| P-21 | Starting one player pauses the others. |
| P-22 | ⋯ menu: "Share with Students", "Delete" (red). |
| P-23 | Delete dialog: "Delete {audio/video/PDF/text}", `Are you sure you want to delete "{title}"?`, Cancel / Delete (red). |
| P-24 | Delete: reads the item; if gone, nothing; deletes all `podcast_assignments` with that `podcastId` and the item in one batch, then the stored file (only directly under `surah_podcasts/`; a missing file or refused delete is ignored). Snackbar "Deleted successfully" (dark) or "Failed to delete" (red); the page reloads and the surah stays open. |
| P-25 | Add dialog header "Add Surah Content" / "Audio, video, PDF, or text content", close X (disabled while saving). |
| P-26 | Media tabs Audio / Video / PDF / Text; switching clears the picked file, error and duration. |
| P-27 | "Select Surah" dropdown of all 114 ("1. Al-Fatiha (الفاتحة)"); choosing one fills the title "Introduction to Surah {name}" only when the title is empty; opening from a surah pre-selects it and pre-fills the title. |
| P-28 | "Language": English / French / Arabic, default English. "Title", "Description (optional)". |
| P-29 | Text tab: "Enter text content..." (8 lines). |
| P-30 | File tabs: drop zone "Tap to select {type} file" / "MP3, M4A, WAV · Max 100 MB" (video MP4, WEBM, MOV · 500 MB; PDF · 50 MB); after a pick, file name in green and size "x.x MB". |
| P-31 | Too large: "File is too large. Maximum size is {limit}." |
| P-32 | Duration line after a pick (not PDF): "Detecting duration..." → "Duration: mm:ss" or "Duration could not be detected" (browser media element, 15 s limit). |
| P-33 | Upload / Save enabled with a surah, a non-blank title and a file (or non-blank text); label "Upload" / "Save" / "Saving..."; progress bar "Uploading... n%". |
| P-34 | Errors under the form: "Upload failed: {error}". |
| P-35 | Save writes (see PARITY write table); success closes the dialog and reloads the page (detail stays open). |
| P-36 | Share dialog "Share with Students" + item title; students = the signed-in admin's own `teaching_shifts` (status scheduled/active) students, names from `student_names` (else "Student"), sorted by name; already-shared ticked. |
| P-37 | Share search "Search students..." (AppSearch.matchesMap over name / email / phone / id / student code / kiosk code). |
| P-38 | "{n} of {total} selected", Select All / Deselect All. |
| P-39 | Empty: "No students found" / "No students in your assigned classes." |
| P-40 | "Share ({n})" / "Saving..."; error "Failed to save: {error}"; success closes and shows "Shared with students successfully" (dark snackbar). |
| P-41 | French: only the four localized strings (No content yet, Open PDF, Could not open PDF, Try Again) change; everything else is English in Flutter. |
