# Admin Chat — Flutter inventory

Flutter: `ChatPage` (`lib/features/chat/screens/chat_page.dart`) with `ChatScreen`, `GroupCreationScreen`, `MediaPreviewScreen`, `ChatService`, `ChatPermissionService`, `ChatUser` / `ChatMessage`, `ChatUserListItem`, `MessageBubble` / `ChatMessageBubble`, `GroupInfoDialog` and `VoiceMessagePlayer`. Dashboard case 5 (sidebar "Chat"). Only admins in admin mode (`UserRoleService.isAdmin`: active role admin or super_admin, admin-teachers included) move; teachers, parents, students and the native apps keep the Flutter screen.

Next: `/admin/chat/?embed=1`, switch `settings/admin_chat_web_cutover`. Pure logic in `apps/web/src/lib/adminChat.ts` (tests in `apps/web/src/lib/__tests__/adminChat.test.ts`), IO in `apps/web/src/lib/adminChatData.ts`, text in `apps/web/src/lib/adminChatText.ts`, UI in `apps/web/src/components/admin-embed/chat/`. Bubbles, sheets, viewers and dialogs are shared with the parent chat (`ParentConversationPage.tsx`). The old `/admin/chat` prototype (`ChatAdmin.tsx`) is removed.

Data touched — reads: `chats` (participant listener + `admin_support` listener), `chats/{id}/messages`, `users`, `teaching_shifts` (contacts and the permission check only, read-only); writes: `chats`, `chats/{id}/messages`, `users/{uid}.blocked_users`, Storage `chat_*` folders. Push notifications come from the existing `onChatMessageCreated` trigger, which fires on any new message doc. No class, shift or Zoom data is changed.

## C-1xx — list

| ID | Flutter behaviour |
|---|---|
| C-101 | Tabs "Recent Chats" / "My Contacts"; one search box filters both (name, email, phone, role). |
| C-102 | Recent Chats: chats where the admin is a participant and `last_message` is a map; groups and direct chats with a known user or `admin_support`; preview/time from the last message not hidden for the viewer (`deleted_for_users`), else the newest visible of the last 20; newest first. |
| C-103 | Unread per row = messages with `is_read == false` that are incoming for the viewer (C-104) and not hidden for them. |
| C-104 | Shared-thread rule (`isIncomingFor`): in a thread whose id names a support member who isn't the viewer, only that member's messages count as incoming; otherwise any message not sent by the viewer. |
| C-105 | Support Inbox (admins): every chat with `admin_support` as participant that has a last message or `chat_type == admin_support`; collapsible header with thread count chip (red when any unread) and red dot; rows show the member's name, role tag, preview, time, unread. |
| C-106 | Row (`ChatUserListItem`): avatar/initials, online dot, name, role tag (leader title when set), group tag + member count, preview prefixed "You: " for own messages, time chip, unread badge, "Last sent" when offline. |
| C-107 | My Contacts: grouped by role (Administrators, Teachers, Students, Parents, …) from `ChatPermissionService` rules, plus the admin's taught students; long-press on a contact offers "Direct Message" / "Support Chat". |
| C-108 | Long-press on a group row opens `GroupInfoDialog`. |
| C-109 | FAB "Create Group" (admins). |

## C-2xx — conversation

| ID | Flutter behaviour |
|---|---|
| C-201 | Pushed `ChatScreen`; header: back, avatar, name, status (group description chip, Online, "Last sent …", leader title / role, Offline). |
| C-202 | Messages newest at the bottom; own bubbles blue on the right; in support threads other admins' replies teal on the right with their name; system messages centred grey. |
| C-203 | On open and whenever new incoming unread arrives: marks incoming unread (C-104) `is_read: true` and writes `last_read_by.{uid}`; errors ignored. |
| C-204 | Permission check (`canMessage`): checking → allowed / locked banner; an inbound message unlocks; relationship strip ("Administrator", "Admin Support", teacher/student context). |
| C-205 | Composer: multi-line text (Enter adds a line, send button sends), @mentions in groups ("All" + members), reply preview, attachments Photo / Camera / Video / Document / Location, mic for voice (recording cannot upload on web). |
| C-206 | Message menu (`MessageBubble`): React, Reply, Copy, Forward, Edit (own text), Delete; delete sheet "Delete for me" / "Delete for everyone" (own within window, or group admin) with Undo toast for delete-for-me. |
| C-207 | Header menu: Clear Chat (all); Group Info, Edit Group, Add Members, Manage Members, Leave Group (groups); Block / Unblock (direct). |
| C-208 | Media: image viewer, video viewer, document open, voice playback, location card. |

## C-3xx — writes

| ID | Flutter behaviour |
|---|---|
| C-301 | Send: message `{sender_id, sender_name, sender_profile_picture, content, timestamp: serverTS, is_read: false, message_type, metadata}`; chat `last_message` = same map, `updated_at`; new direct chat created with `{participants, chat_type: 'individual', created_at, updated_at, last_message}`. |
| C-302 | Chat id: composite id or group id as given, else sorted pair `a_b`; support thread `sorted(member, 'admin_support')` created/repaired with `chat_type: 'admin_support'`. |
| C-303 | Attachments: Storage upload then message with `metadata.{file_url, file_name, file_size, mime_type, caption?}`; web images rescaled to fit 1920 (quality 0.85, renamed `scaled_<name>`), documents raw bytes with no content type, location content "Current location" with `{latitude, longitude, location_name, location_subtitle: null}`. |
| C-304 | Reply metadata `reply_to.{message_id, content, sender_name}`; forward copies the original metadata plus `forwarded: true`, `original_sender`. |
| C-305 | Edit: `content`, `is_edited`, `edited_at`; `last_message.content` when the last message's sender is the editor. |
| C-306 | Delete for me: `deleted_for_users.{uid}` + chat `visibility_updated_at.{uid}`; delete for everyone: `content: ''`, `message_type: 'deleted'`, `metadata: {}`, `reactions: {}`, `is_edited: false`, `edited_at` removed, `deleted_for_everyone`, `deleted_by`, `deleted_by_name`, `deleted_by_admin`, `deleted_at`; last message refreshed. |
| C-307 | Reaction: one per person, `reactions.{uid}: emoji`; the same emoji again removes it; refused on deleted messages. |
| C-308 | Clear Chat: hard-deletes every message. |
| C-309 | Block / Unblock: `users/{uid}.blocked_users` arrayUnion/arrayRemove of the other id (the chat id on a support thread). |
| C-310 | Create group: requires active role exactly `admin`; `{chat_type: 'group', group_name, group_description, participants (+ creator), admin_ids: [uid], created_at, updated_at, created_by}` + system message "X created this group" (`sender_id: 'system'`, `sender_name: ''`, no metadata). |
| C-311 | Group edits: name/description update, add members, remove member, leave (successor admin), each with a system message. |

## C-4xx — text

| ID | Flutter behaviour |
|---|---|
| C-401 | English/French strings from the ARB (`chat*`, `group*` keys); roles translated; snackbars as written in the screens. |
