# Admin Chat — parity record

Tested 2026-12-07 on `alluwal-dev` with seeded fake users (a student and a second admin) and a seeded support thread holding one unread member message and one reply from the other admin, signed in as the dev test admin with the switch on (allowlist). The Next page ran from `next dev` at `/admin/chat/?embed=1`. Unit tests: `apps/web/src/lib/__tests__/adminChat.test.ts` (30) and `adminWebCutover.test.ts`; `test/core/web_cutover/admin_web_cutover_test.dart`. All seed and test data (users, threads, the test group, the switch doc) was deleted afterwards.

## Production check (read-only)

One real admin, the one in the most chats, was picked. An independent JavaScript port of Flutter's `ChatService.getUserChats` / `getAdminSupportChats` and the new lib ran over the same read-only snapshot. Recent Chats rows, total unread and order matched, and so did Support Inbox threads, unread, threads with unread and order. Per-row unread matched on every row. (Counts were reported privately, not recorded here.)

## Totals

| Result | Count |
|---|---|
| pass | 15 |
| differs on purpose | 5 |
| untested in the browser (unit or code only) | 9 |
| **total** | **29** |

## Behaviour

| ID | Result | Evidence |
|---|---|---|
| C-101 | pass | Dev: both tabs; search "pupil" narrowed contacts to the student. Unit `rowMatches` / `contactMatches` |
| C-102 | pass | Production check (rows and order); dev: own rows show direct + group, newest first |
| C-103 | pass | Production check (per-row unread) |
| C-104 | pass | Unit `isIncomingFor`; dev: the other admin's reply is not counted (badge 1), production support unread matched |
| C-105 | pass | Production check; dev: collapsible "Support Inbox" with count chip, red dot, member row with role tag |
| C-106 | pass | Dev screenshot (role tag, group tag + "3 members", time chip, unread badge); unit `rowPreview` |
| C-107 | pass | Dev: contacts grouped by role with counts; long-press "Direct Message" / "Support Chat" checked in code only |
| C-108 | untested | Code: long-press on a group row opens the same Group Information dialog that was checked from the header (C-207) |
| C-109 | pass | Dev: FAB opens group creation |
| C-201 | differs on purpose | The conversation opens inside the embedded page (the list stays mounted) instead of a pushed route, so the Flutter sidebar stays in place. Header and status checked on dev |
| C-202 | pass | Dev: own bubble blue on the right, other admin teal on the right with name, system message centred |
| C-203 | pass | Dev Firestore: opening marked the member message `is_read: true`, left the other admin's reply unread, wrote `last_read_by.{uid}` |
| C-204 | pass | Dev: "Checking chat permissions…" then allowed, strip "Administrator" (direct) and "Admin Support" (support thread). Locked state checked in code only |
| C-205 | differs on purpose | Enter sends, Shift+Enter adds a line (Flutter web adds a line on Enter). No mic button: Flutter web records but cannot upload; voice messages still play. Mentions ("All" + members) checked on dev |
| C-206 | untested | Unit `messageActions`, `withinDeleteWindow`, `canDeleteForEveryone`, `deletePayload`, `toggledReaction`; menus reuse the parent chat sheets |
| C-207 | pass | Dev: group menu (Clear Chat, Group Info, Edit Group, Add Members, Manage Members, Leave Group); Group Information and Manage Members (You / Creator tags) opened. Block / Unblock checked in code only |
| C-208 | untested | Image / video viewers, document open and voice playback are the parent chat's components, live for parents |
| C-301 | pass | Dev Firestore: message and `last_message` keys identical to `ChatMessage.toMap`; new direct chat `{participants, chat_type: 'individual', created_at, updated_at, last_message}` |
| C-302 | pass | Unit `resolveChatId` / `supportChatIdFor`; dev: reply landed in the support thread, direct chat id is the sorted pair |
| C-303 | untested | Unit `uploadPlan`, `pickedImageName`, `downscaledSize` (Dart truncation: 4000×3000 → 1919×1440), `locationPayload` |
| C-304 | untested | Unit `replyMetadata`, `forwardMetadata` |
| C-305 | untested | Code: same fields and the same `last_message.content` rule |
| C-306 | untested | Unit `deletePayload`; code for delete-for-me and the last-message refresh |
| C-307 | untested | Unit `toggledReaction`; code refuses deleted messages |
| C-308 | differs on purpose | Clear Chat deletes in batches of 500. Flutter reuses one batch after committing it, so chats over 500 messages fail part-way |
| C-309 | untested | Code: same arrayUnion / arrayRemove, including Flutter's habit of storing the chat id when blocking from a support thread |
| C-310 | pass | Dev Firestore: group doc keys identical (`group_description: ""` when empty, as Flutter), system message `{sender_id: 'system', sender_name: '', content, timestamp, is_read, message_type: 'system'}`; super_admin refused as in Flutter. Success toast shown |
| C-311 | differs on purpose | Same writes and system messages. Group Info reads member names in batches of 30 (Flutter's single `whereIn` fails above 30 members); "Members added successfully!" shows green (Flutter shows this success in red) |
| C-401 | differs on purpose | Same English/French as the ARB, held in `adminChatText.ts` because `fr.ts` already has other wording for "Recent Chats" / "Admin Support". One fix: French "Block" is "Bloquer" (ARB says "Bloc") |

## Write diff (Flutter → Next)

| Write | Flutter fields | Next fields | Same |
|---|---|---|---|
| Send message | sender_id, sender_name, sender_profile_picture, content, timestamp (server), is_read: false, message_type, metadata (null for text) | same | yes (dev) |
| Chat after send | last_message (same map), updated_at | same | yes (dev) |
| New direct chat | participants, chat_type 'individual', created_at, updated_at, last_message | same | yes (dev) |
| Support thread create/repair | participants [member, admin_support], chat_type 'admin_support', created_at, updated_at | same | yes (code) |
| Mark read | messages is_read: true (incoming only); chat last_read_by.{uid} | same | yes (dev) |
| Edit | content, is_edited, edited_at; last_message.content when last sender is editor | same | yes (code) |
| Delete for me | deleted_for_users.{uid}; chat visibility_updated_at.{uid} | same | yes (code) |
| Delete for everyone | content '', message_type 'deleted', metadata {}, reactions {}, is_edited false, edited_at deleted, deleted_for_everyone, deleted_by, deleted_by_name, deleted_by_admin, deleted_at | same | yes (unit) |
| Reaction | reactions.{uid} = emoji / deleted | same | yes (code) |
| Clear chat | delete every message | same, batched by 500 | yes (C-308) |
| Block / unblock | users/{uid}.blocked_users arrayUnion / arrayRemove | same | yes (code) |
| Create group | chat_type 'group', group_name, group_description, participants, admin_ids [uid], created_at, updated_at, created_by + system message | same | yes (dev) |
| Group edits | group_name / group_description, participants, admin_ids + system message | same | yes (code) |
| Uploads | Storage `chat_images` / `chat_videos` / `chat_files` paths, image content type `image/{ext}`, documents no content type | same | yes (unit) |

## Same quirks kept on purpose

- The group-member picker hides the signed-in user by comparing the `email` field, which most user docs don't have, so the admin can appear in their own list (same as Flutter).
- Forwarding to the `admin_support` row resolves to the chat id `admin_support`.
- Group creation requires the active role exactly `admin`; a super_admin is refused.
- A new group starts with the creator's own system message counted as unread.
