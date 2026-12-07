# Public Site CMS — Flutter inventory

Source: `lib/features/website_management/public_site_cms/**`, `lib/core/services/public_site_cms_service.dart`, `lib/core/models/public_site_cms_models.dart` (dashboard cases 2 and 28).
Next route: `/admin/public-site-cms` (embedded, `?embed=1`), switch `settings/admin_public_site_cms_web_cutover`.
Each line says what Flutter does today. Next port: `apps/web/src/components/admin-embed/public-site-cms/*`, logic in `apps/web/src/lib/adminPublicSiteCms.ts`.

## Shell (P-1xx)

| ID | Flutter behaviour |
|---|---|
| P-101 | Five sections in this order: Pricing, Team on website, Testimonials, Social links, Home hero. Opens on Pricing. |
| P-102 | Window width ≥ 1024 → left navigation rail (globe icon on top, icon + label per section); narrower → app bar titled "Public website — pricing & team" and a bottom navigation bar. Width is the whole window (MediaQuery), not the content area. |
| P-103 | Section header: product line "Public website — pricing & team" (rail layout only), section title (28 px bold), section subtitle (pricing help / team import hint / testimonials intro / social intro / landing intro). Content max width 1200. |
| P-104 | On open, calls the `syncPublicSiteAdminClaim` callable (us-central1) and refreshes the ID token; skipped if it ran in the last 50 minutes; failures ignored. |
| P-105 | Switching sections rebuilds the Team, Testimonials, Social and Home hero tabs (they re-read); Pricing edits are kept while switching. |
| P-106 | Text on the screen is selectable (SelectionArea). |

## Pricing (P-1xx)

| ID | Flutter behaviour |
|---|---|
| P-110 | Reads `public_site_cms_pricing/main` once on open. A missing doc or a failed read gives empty fields (the service swallows read errors). |
| P-111 | While loading: three placeholder (shimmer) cards. An exception in the loader shows the message with a Retry button. |
| P-112 | Three collapsible cards, collapsed at start: Islamic & AdLam, Tutoring & Literacy, Group Classes, each with its one-line description. |
| P-113 | Islamic and Tutoring cards: Base hourly rate (USD), Discount hourly rate (USD), Volume discount threshold (weekly hours) with helper text; threshold accepts digits only and shows 4 when unset. |
| P-114 | Group card: Hourly rate (USD). |
| P-115 | Reads fall back to legacy fields: islamicBase ← islamicHrUnder5Usd, islamicDiscount ← islamicHr5PlusUsd, tutoringBase ← tutoringHrUnder4Usd, tutoringDiscount ← tutoringHr4PlusUsd, groupHourly ← hourlyUsd. Stored numbers display as Dart doubles ("20.0"). |
| P-116 | Each card: bullets hint, 5-line bullets box (placeholder), "Save this track" tonal button. |
| P-117 | Bottom bar "Save pricing to website" (navy, full width, spinner while saving). All save buttons disabled while saving. |
| P-118 | Every save (either button) writes all three tracks: `set(merge)` `{plans: {id: {fields that parse (double / int), bullets: lines trimmed, blanks dropped}}, updatedAt: serverTimestamp}`. Unparseable or empty numbers are left out (merge keeps the stored value). |
| P-119 | Snackbar: "Pricing saved. …" for the bottom button; "Pricing saved including {track}. …" for a card button; failure → red "Error: …". |

## Team (P-2xx)

| ID | Flutter behaviour |
|---|---|
| P-201 | Reads every `public_site_cms_team` doc (drafts and inactive included), sorted by sortOrder; on web re-reads every 30 s. Spinner until the first read; a failed read shows an empty list. |
| P-202 | Empty list: empty text, import hint, outlined "Import profiles from website defaults". |
| P-203 | Row: avatar (imageUrl → bundled photoAsset → initial; a broken image shows the initial on grey with tooltip "Could not load image…"), name, subtitle "role · category · #sortOrder[ · inactive]", edit and delete icons. Hover lifts the card. |
| P-204 | Bottom: import button (only when the list is not empty) and "Add profile". |
| P-205 | Import reads `assets/data/staff.json` (18 rows); for each row with an id: skip if the doc exists, else `set(merge)` with the row's fields, `photoAsset`, `linkedUserUid: ''`, `active: false`, updatedAt. Snackbar "Imported {n} profile(s). Skipped {m} …"; failure → red raw error. |
| P-206 | Delete: dialog "Delete this profile from the website?" with the name, Cancel / Delete. Delete removes the doc then best-effort deletes the Storage photo (refFromURL). No success snackbar; failure → red raw error. |
| P-207 | Edit / Add opens an end drawer (width min(520, 90% of window)); a new profile gets a pre-generated doc id. Closing the drawer clears the editing state. |
| P-208 | Sheet fields: Name, Title / role, Section (Leadership / Teachers; default Teachers; anything but "leadership" loads as Teachers), City, Education, Bio (3 lines), Why Alluwal (2 lines), Languages (comma-separated), Sort order (default 0). |
| P-209 | Photo zone: "Photo URL (optional)" field, preview (hint text when empty or broken), "Upload photo" button with spinner. |
| P-210 | Upload: forced claim sync + token refresh, path `public_site_assets/cms/{uid}/team/{memberId}_{ms}_{safeName}` (non `[\w.-]` → `_`), content type sniffed from bytes then name; fills the URL; snackbar "Upload complete — URL filled in."; failure → red raw error. |
| P-211 | Linked user section: title "Linked user (required)"; resolves the summary from `users/{uid}` as "First Last · email" (else email, else uid) with a progress bar while resolving; shows summary + uid (monospace) + remove-link icon, or the "No user linked yet…" hint; "Search users…" opens the picker. |
| P-212 | Save checks in order: linked user → "Link this profile…", city → "City / location is required…", name → "Name is required." (plain snackbars). |
| P-213 | Service then rejects a `linkedUserUid` already used by another doc (`where ==`, limit 8) → red "Another team profile already uses this user…". |
| P-214 | Save writes `set(merge)`: name/role/city/education/bio/whyAlluwal trimmed, languages list, imageUrl only when not empty, photoAsset kept from the existing doc, linkedUserUid, category, sortOrder (int or 0), `active: true`, updatedAt. Closes the drawer; snackbar "Profile saved". Other failures → red raw error. |
| P-215 | Header shows "Add profile" or "Edit"; close icon and Cancel are disabled while saving. |

## Directory picker (P-2xx)

| ID | Flutter behaviour |
|---|---|
| P-220 | Dialog "Link to a user", search field (label "Search by email or UID", hint "Name, email, phone, or ID (2+ characters)"), Cancel. |
| P-221 | Search runs 400 ms after typing stops; under 2 characters clears the list. Progress bar while searching; errors in red. |
| P-222 | Lookups in order: `users/{query}` when the query is ≥ 20 characters; `e-mail ==` lower-cased query; `e-mail` prefix range; then (if under 25) the teacher pool (active teachers, retried without is_active if none, plus active secondary-role teachers) and leader pool (active admins, super admins, admin-teachers), matched with AppSearch on name, email, phone, ids. |
| P-223 | Inactive users (`is_active == false`) are left out; de-duplicated by uid; at most 25 rows. |
| P-224 | Row: display name, then email / phone (if any) / uid on separate lines. Tapping picks it; the sheet shows "Name · email". Empty text "No matches…". |

## Testimonials (P-3xx)

| ID | Flutter behaviour |
|---|---|
| P-301 | Reads every `public_site_cms_testimonials` doc, sorted by sortOrder; re-read every 30 s and straight after save, delete or import. |
| P-302 | Empty list: "No testimonials yet…" plus the intro. |
| P-303 | Row: round avatar (photo or initials), name, subtitle "Category[ · role] · #sort[ · Draft]", quote in two lines in curly quotes, edit and delete icons. |
| P-304 | Bottom: "Import the built-in quotes" (always shown) and "Add testimonial". |
| P-305 | Import batch-writes the three built-in quotes whose ids are missing (merge, imageUrl null, active true); snackbar "Imported {n} quote(s). Skipped {m} …". |
| P-306 | Delete dialog "Delete this testimonial?" with `name: “quote”`; deletes the doc then best-effort the photo; snackbar "Testimonial deleted.". |
| P-307 | Editor dialog: Quote (4 lines), Name, Who they are (Parent default / Student / Teacher / Community), role line, photo (Upload photo / Replace photo, Remove photo or hint), Sort order (default highest + 1), Published switch (default on). New testimonials get a pre-generated id. |
| P-308 | Photo upload: forced claim sync, path `…/testimonials/{id}_{ms}_{safeName}`, sniffed content type; snackbar "Upload complete…". Submit disabled while uploading. |
| P-309 | Submit button reads "Publish" or "Save draft"; quote and name required → red "Write the quote and the person's name…". |
| P-310 | Save `set(merge)`: quote/name/role trimmed, category, imageUrl (null when empty), sortOrder (int or the default), active, updatedAt. Snackbar "Testimonial published." / "Testimonial saved as a draft."; failure → red raw error. |

## Social (P-4xx)

| ID | Flutter behaviour |
|---|---|
| P-401 | Reads `public_site_cms_social/main` each time the tab opens; spinner while loading; missing doc → all off and empty. |
| P-402 | Intro text, then Instagram, Facebook and TikTok cards, each with its brand icon, a "Show on website" switch and a "Link URL" field. |
| P-403 | "Save social links" writes `set(merge)` `{instagram|facebook|tiktok: {enabled, url trimmed}, updatedAt}`; snackbar "Social links saved…"; failure → red "Error: …". |

## Home hero / Landing (P-5xx)

| ID | Flutter behaviour |
|---|---|
| P-501 | Reads `public_site_cms_landing/main` each time the tab opens (spinner); missing doc → `#00484E` and empty URLs; also runs the throttled claim sync. |
| P-502 | Intro text; "Hero background color" block with a swatch (current colour; 6 hex digits opaque, 8 digits ARGB, anything else teal) and a hex field (hint "#RRGGBB (example: #00484E)"). |
| P-503 | Swatch opens a colour picker dialog; Save writes `#RRGGBB` upper case into the field; Cancel leaves it. |
| P-504 | Three image zones: Center hero image, Left circle image, Right panel image — side by side when the tab is wider than 960, stacked otherwise. Only one upload at a time. |
| P-505 | Upload: forced claim sync, path `…/landing/{slot}_{ms}_{safeName}`, content type from the file name (png/webp/gif, else jpeg); fills that slot; snackbar "Upload complete…". |
| P-506 | "Save landing hero" writes `set(merge)` `{heroBackgroundColorHex (blank → #00484E), heroMain/Left/RightImageUrl trimmed, updatedAt}`; snackbar "Landing hero saved…"; failure → red "Error: …". |
