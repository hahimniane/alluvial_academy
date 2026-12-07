/**
 * Pure rules behind the admin chat (ChatPage + ChatScreen for an admin, see
 * docs/migrations/admin-chat/INVENTORY.md). Builds on the shared chat rules in
 * parentChat.ts and adds what only an admin has: the shared Admin Support
 * inbox, the "who reads what" rule of a shared thread, contacts for everyone,
 * group administration, and message payloads written field for field as
 * ChatService writes them (teachers, parents and the native apps read the same
 * documents). No Firebase imports; each rule names the Dart it mirrors:
 *
 *   lib/features/chat/services/chat_service.dart
 *   lib/features/chat/services/chat_permission_service.dart
 *   lib/features/chat/screens/chat_page.dart, chat_screen.dart
 *   lib/features/chat/widgets/message_bubble.dart, chat_user_list_item.dart
 */
import { appSearchMatches } from "./appSearch.ts";
import {
  ADMIN_SUPPORT_ID,
  directChatId,
  hiddenForMe,
  isPrivilegedAdmin,
  parseMessage,
  personFromDoc,
  previewText,
  type ChatMessage,
  type ChatPerson,
} from "./parentChat.ts";

type Data = Record<string, unknown>;

const str = (v: unknown) => (v == null ? "" : String(v));
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const isMap = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);

function toDate(value: unknown): Date | null {
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    const d = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (value instanceof Date) return value;
  return null;
}

export { ADMIN_SUPPORT_ID, isPrivilegedAdmin };

// ─── The shared Admin Support thread ───────────────────────────────────────

/** ChatService.humanUserIdFromAdminSupportChatDocId: the member of a support thread, or null. */
export function supportMemberId(chatDocId: string): string | null {
  if (chatDocId === ADMIN_SUPPORT_ID) return null;
  const prefix = `${ADMIN_SUPPORT_ID}_`;
  if (chatDocId.startsWith(prefix)) return chatDocId.slice(prefix.length);
  const suffix = `_${ADMIN_SUPPORT_ID}`;
  if (chatDocId.endsWith(suffix)) return chatDocId.slice(0, chatDocId.length - suffix.length);
  return null;
}

/** ChatService.adminSupportChatIdFor: the member's thread id (the same one their own app opens). */
export const supportChatIdFor = (memberId: string) => directChatId(memberId, ADMIN_SUPPORT_ID);

/**
 * ChatService.isIncomingFor. In a shared support thread every admin answers
 * as the school, so a reply from one admin is not something another admin has
 * to read: staff read only the member's messages, the member reads everything
 * that is not theirs. Unread counts and "mark as read" both follow it, which
 * keeps a second admin from clearing the member's unread badge.
 */
export function isIncomingFor(chatId: string, senderId: unknown, viewerId: string | null): boolean {
  const member = supportMemberId(chatId);
  if (member !== null && member !== viewerId) return senderId === member;
  return senderId !== viewerId;
}

/** `_getUnreadCount` / `markMessagesAsRead` filter, applied to an `is_read == false` message. */
export function countsUnreadIn(chatId: string, m: ChatMessage, uid: string): boolean {
  return !m.isRead && isIncomingFor(chatId, m.senderId, uid) && !hiddenForMe(m, uid);
}

/** `_hasRecentMessage`: the chat doc carries a `last_message` map. */
export const hasRecentMessage = (data: Data) => isMap(data.last_message);

/** `_includeDocInAdminSupportInbox`: listed even before its `last_message` exists. */
export const includeInSupportInbox = (data: Data) => hasRecentMessage(data) || data.chat_type === "admin_support";

/** `_extractVisibleLastMessage`: the stored copy, unless the viewer hid it. */
export function storedVisibleLast(data: Data, uid: string): ChatMessage | null {
  if (!hasRecentMessage(data)) return null;
  const m = parseMessage("last", data.last_message as Data);
  return hiddenForMe(m, uid) ? null : m;
}

/** `_resolveVisibleLastMessage` second step: newest of the last 20 not hidden for the viewer. */
export function firstVisible(messages: ChatMessage[], uid: string): ChatMessage | null {
  return messages.find((m) => !hiddenForMe(m, uid)) ?? null;
}

// ─── Chat list rows (ChatUser) ─────────────────────────────────────────────

/**
 * One row of the Recent tab. `key` is Flutter's ChatUser.id (the other
 * person's uid for a 1:1, the chat id for a group or a Support Inbox thread,
 * `admin_support` for the admin's own support thread); search matches it.
 */
export type AdminChatRow = {
  key: string;
  chatId: string;
  kind: "direct" | "group" | "support" | "inbox";
  /** 1:1: the other person. Inbox: the member. */
  otherId: string | null;
  name: string;
  email: string;
  phone: string;
  picture: string | null;
  role: string | null;
  jobTitle: string | null;
  isOnline: boolean;
  lastSeen: Date | null;
  preview: string;
  time: Date | null;
  unread: number;
  participants: string[];
  createdBy: string | null;
};

/** ChatUser.displayName. */
export const rowTitle = (r: { name: string; email: string }) => (r.name ? r.name : r.email);

export type ChatDoc = { id: string; data: Data };
export type RowExtras = { unread: number; lastVisible: ChatMessage | null };

/** `_recentMessagePreview`. */
export const rowPreview = (last: ChatMessage | null, uid: string) => (last ? previewText(last, uid) : "");

/**
 * `_processChatSnapshot` for one chat the admin takes part in, or null when
 * Flutter leaves it out (no visible message, or the other person has no user
 * document).
 */
export function buildOwnRow(chat: ChatDoc, uid: string, extras: RowExtras, other: { id: string; data: Data } | null, now: Date): AdminChatRow | null {
  const participants = list(chat.data.participants);
  const last = extras.lastVisible;
  if (!last) return null;
  const preview = rowPreview(last, uid);
  if (chat.data.chat_type === "group") {
    return {
      key: chat.id,
      chatId: chat.id,
      kind: "group",
      otherId: null,
      name: chat.data.group_name == null ? "Unnamed Group" : str(chat.data.group_name),
      email: chat.data.group_description == null ? "Group chat" : str(chat.data.group_description),
      phone: "",
      picture: null,
      role: null,
      jobTitle: null,
      isOnline: false,
      lastSeen: null,
      preview,
      time: last.timestamp ?? toDate(chat.data.created_at),
      unread: extras.unread,
      participants,
      createdBy: chat.data.created_by == null ? null : str(chat.data.created_by),
    };
  }
  const otherId = participants.find((p) => p !== uid) ?? "";
  if (otherId === ADMIN_SUPPORT_ID) {
    return {
      key: ADMIN_SUPPORT_ID,
      chatId: chat.id,
      kind: "support",
      otherId: ADMIN_SUPPORT_ID,
      name: "Admin Support",
      email: "Message the school administrators",
      phone: "",
      picture: null,
      role: "admin",
      jobTitle: null,
      isOnline: false,
      lastSeen: null,
      preview,
      time: last.timestamp,
      unread: extras.unread,
      participants,
      createdBy: null,
    };
  }
  if (!otherId || !other || other.id !== otherId) return null;
  const person = personFromDoc(otherId, other.data, now);
  return {
    key: otherId,
    chatId: chat.id,
    kind: "direct",
    otherId,
    ...personFields(person),
    preview,
    time: last.timestamp,
    unread: extras.unread,
    participants,
    createdBy: null,
  };
}

/** `_fallbackUserRowForSupportInbox`: a member whose user document is gone. */
export function fallbackSupportUser(memberId: string): Data {
  return {
    first_name: "User",
    last_name: memberId.length > 10 ? `${memberId.slice(0, 10)}…` : memberId,
    email: "",
    "e-mail": "",
    user_type: null,
    profile_picture: null,
    profile_picture_url: null,
  };
}

/** The member of a support thread as `_processAdminSupportSnapshot` finds them. */
export const inboxMemberId = (data: Data) => list(data.participants).find((p) => p !== ADMIN_SUPPORT_ID) ?? "";

/** `_createAdminSupportChatUser`: the member's name and picture, routed by the thread id. */
export function buildInboxRow(chat: ChatDoc, uid: string, memberData: Data | null, extras: RowExtras, now: Date): AdminChatRow | null {
  const memberId = inboxMemberId(chat.data);
  if (!memberId) return null;
  const person = personFromDoc(memberId, memberData ?? fallbackSupportUser(memberId), now);
  const last = extras.lastVisible;
  return {
    key: chat.id,
    chatId: chat.id,
    kind: "inbox",
    otherId: memberId,
    ...personFields(person),
    preview: rowPreview(last, uid),
    time: last ? last.timestamp : toDate(chat.data.created_at),
    unread: extras.unread,
    participants: list(chat.data.participants),
    createdBy: null,
  };
}

function personFields(p: ChatPerson) {
  return {
    name: p.name,
    email: p.email,
    phone: p.phone,
    picture: p.profilePicture,
    role: p.role,
    jobTitle: p.jobTitle,
    isOnline: p.isOnline,
    lastSeen: p.lastSeen,
  };
}

/** Newest first; a row without a time sorts as year 0. */
export const sortByTime = <T extends { time: Date | null }>(rows: T[]) => [...rows].sort((a, b) => (b.time?.getTime() ?? -62135596800000) - (a.time?.getTime() ?? -62135596800000));

/** ChatPage `_matchesUserSearch`. */
export function rowMatches(r: { name: string; email: string; phone: string; key: string }, query: string) {
  return appSearchMatches(query, { names: [rowTitle(r)], emails: [r.email], phones: [r.phone], ids: [r.key] });
}

/** Support Inbox header: thread count and whether any thread waits on the admins. */
export function inboxSummary(rows: AdminChatRow[]) {
  return { count: rows.length, unread: rows.reduce((sum, r) => sum + r.unread, 0) };
}

// ─── Contacts (getEligibleContactsGrouped) ─────────────────────────────────

export const CONTACT_GROUPS = ["Administrators", "Teachers", "Students", "Parents"] as const;
export type ContactGroup = (typeof CONTACT_GROUPS)[number];

/** `_docToChatUser`: as personFromDoc, but the picture is `profile_picture` only. */
export function contactFromDoc(id: string, data: Data, now: Date): ChatPerson {
  const p = personFromDoc(id, data, now);
  return { ...p, profilePicture: data.profile_picture ? str(data.profile_picture) : null };
}

/**
 * `getEligibleContactsGrouped` for an admin. `admins` are the two leader
 * queries in Flutter's order (user_type in leaders, then is_admin_teacher);
 * `everyone` is the whole users collection; `taught` is the teacher branch
 * (students of the last 30 days' classes, then their guardians) for an
 * admin-teacher whose user_type is still `teacher`.
 */
export function groupContacts(input: {
  uid: string;
  me: Data;
  admins: Array<{ id: string; data: Data }>;
  everyone: Array<{ id: string; data: Data }>;
  taught?: { students: Array<{ id: string; data: Data }>; parents: Array<{ id: string; data: Data }> };
  now: Date;
}): Array<{ group: ContactGroup; people: ChatPerson[] }> {
  const { uid, me, now } = input;
  const role = str(me.user_type).toLowerCase();
  const groups: Record<ContactGroup, ChatPerson[]> = { Administrators: [], Teachers: [], Students: [], Parents: [] };
  const leaders = new Map<string, ChatPerson>();
  for (const d of input.admins) if (isPrivilegedAdmin(d.data)) leaders.set(d.id, contactFromDoc(d.id, d.data, now));
  groups.Administrators = [...leaders.values()].filter((p) => p.id !== uid);

  const byRole = () => {
    for (const d of input.everyone) {
      if (d.id === uid) continue;
      const person = contactFromDoc(d.id, d.data, now);
      const r = (person.role ?? "").toLowerCase();
      if (r === "teacher") groups.Teachers.push(person);
      else if (r === "student") groups.Students.push(person);
      else if (r === "parent") groups.Parents.push(person);
    }
  };

  if (role === "admin" || role === "super_admin") byRole();
  else if (role === "teacher") {
    groups.Students = (input.taught?.students ?? []).map((d) => contactFromDoc(d.id, d.data, now));
    groups.Parents = (input.taught?.parents ?? []).map((d) => contactFromDoc(d.id, d.data, now));
  }
  if (isPrivilegedAdmin(me) && !groups.Teachers.length && !groups.Students.length && !groups.Parents.length) byRole();

  return CONTACT_GROUPS.map((group) => ({ group, people: groups[group] })).filter((g) => g.people.length > 0);
}

/** Students of a teacher's classes ending in the last 30 days or later, not cancelled (`_getTeacherStudents`). */
export function taughtStudentIds(shifts: Array<{ status: string; shiftEnd: Date | null; studentIds: string[] }>, now: Date) {
  const cutoff = now.getTime() - 30 * 86_400_000;
  const ids = new Set<string>();
  for (const s of shifts) if (s.status !== "cancelled" && s.shiftEnd && s.shiftEnd.getTime() > cutoff) s.studentIds.forEach((id) => ids.add(id));
  return [...ids];
}

/** ChatPage contact search (same rule as the Recent tab, by the person's uid). */
export function contactMatches(p: ChatPerson, query: string) {
  return appSearchMatches(query, { names: [p.name ? p.name : p.email], emails: [p.email], phones: [p.phone], ids: [p.id] });
}

/** `getAllUsers`: everyone whose `email` field differs from the signed-in account's email. */
export function allUsersExceptMe(docs: Array<{ id: string; data: Data }>, authEmail: string | null, now: Date): ChatPerson[] {
  return docs.filter((d) => d.data.email !== authEmail).map((d) => personFromDoc(d.id, d.data, now));
}

// ─── Opening a thread ──────────────────────────────────────────────────────

/** ChatService chat-id resolution: a composite id or a group id as given, else the sorted pair. */
export function resolveChatId(idOrUser: string, uid: string, isGroup: boolean) {
  if (idOrUser.includes("_") || isGroup) return idOrUser;
  return directChatId(uid, idOrUser);
}

/**
 * ChatScreen bubble side: in a support thread, another admin's reply sits on
 * the right in teal (MessageBubble isOtherAdmin).
 */
export function isOtherAdminMessage(chatId: string, m: { senderId: string }, uid: string, isSupport: boolean) {
  if (!isSupport || m.senderId === uid) return false;
  const member = supportMemberId(chatId);
  return member !== null && m.senderId !== member;
}

// ─── Message payloads (ChatMessage.toMap) ──────────────────────────────────

/**
 * The sender name ChatService.sendMessage stores: first + last name, else the
 * signed-in account's e-mail, else "Unknown".
 */
export function senderNameFor(me: Data, authEmail: string | null) {
  const name = `${str(me.first_name ?? "")} ${str(me.last_name ?? "")}`.trim();
  return name ? name : authEmail ?? "Unknown";
}

/**
 * ChatMessage(...).toMap() exactly: key order, `sender_profile_picture` from
 * `profile_picture` only, `metadata` null for a plain message. `timestamp` is
 * the server-timestamp sentinel the caller passes in.
 */
export function messagePayload<T>(input: { uid: string; me: Data; authEmail: string | null; content: string; type?: string; metadata?: Data | null; timestamp: T }) {
  return {
    sender_id: input.uid,
    sender_name: senderNameFor(input.me, input.authEmail),
    sender_profile_picture: input.me.profile_picture ?? null,
    content: input.content,
    timestamp: input.timestamp,
    is_read: false,
    message_type: input.type ?? "text",
    metadata: input.metadata ?? null,
  };
}

/**
 * What sendMessage writes on the chat document when it does not exist yet:
 * a support thread (composite id) stores the member and the literal
 * `admin_support`; a 1:1 stores [me, the id it was given]. A group thread gets
 * no chat write (null).
 */
export function newChatDoc<T, M>(chatId: string, idOrUser: string, uid: string, isGroup: boolean, message: M, ts: T) {
  if (isGroup) return null;
  const member = supportMemberId(chatId);
  if (member !== null) return { participants: [member, ADMIN_SUPPORT_ID], chat_type: "admin_support", created_at: ts, updated_at: ts, last_message: message };
  return { participants: [uid, idOrUser], chat_type: "individual", created_at: ts, updated_at: ts, last_message: message };
}

/** `_sendSystemMessage` payload ("X created this group", "X added Y", …). */
export function systemPayload<T>(content: string, timestamp: T) {
  return { sender_id: "system", sender_name: "", content, timestamp, is_read: false, message_type: "system" };
}

/** `_getUserDisplayName`: name, else the document's e-mail, else "Unknown". */
export function userDisplayName(data: Data | null) {
  if (!data) return "Unknown";
  const name = `${str(data.first_name ?? "")} ${str(data.last_name ?? "")}`.trim();
  return name ? name : data.email == null ? "Unknown" : str(data.email);
}

/** The reply quote ChatScreen attaches (`metadata.reply_to`). */
export const replyMetadata = (m: { id: string; content: string; senderName: string }) => ({ reply_to: { message_id: m.id, content: m.content, sender_name: m.senderName } });

/** forwardMessage: the original metadata plus `forwarded` and `original_sender`. */
export const forwardMetadata = (m: { metadata: Data; senderName: string }) => ({ ...m.metadata, forwarded: true, original_sender: m.senderName });

// ─── Attachments (sendImage/File/Video/Voice/LocationMessage) ──────────────

/** Dart `name.split('.').last.toLowerCase()`. */
export const lastExtension = (name: string) => (name.split(".").pop() ?? "").toLowerCase();

/** image_picker on the web re-encodes a picked photo and names it `scaled_<name>` (gifs are kept). */
export const pickedImageName = (name: string, resized: boolean) => (resized ? `scaled_${name}` : name);

export type Upload = { folder: string; fileName: string; contentType: string | null; content: string; metadata: Data };

/**
 * Storage path pieces, content and metadata for each attachment kind, as
 * ChatService builds them. `fileName` goes under `{folder}/{uid}/`.
 */
export function uploadPlan(kind: "image" | "video" | "file", name: string, size: number, nowMs: number, caption?: string): Omit<Upload, "metadata"> & { metadata: (url: string) => Data } {
  const cap = (caption ?? "").trim();
  if (kind === "image") {
    const ext = lastExtension(name);
    const fileName = `${nowMs}_${name}`;
    return {
      folder: "chat_images",
      fileName,
      contentType: `image/${ext}`,
      content: cap || "📷 Photo",
      metadata: (url) => ({ file_url: url, file_name: fileName, file_size: size, mime_type: `image/${ext}`, ...(cap ? { caption: cap } : {}) }),
    };
  }
  if (kind === "video") {
    const ext = lastExtension(name);
    const fileName = `video_${nowMs}_${name}`;
    return {
      folder: "chat_videos",
      fileName,
      contentType: `video/${ext}`,
      content: cap || "🎥 Video",
      metadata: (url) => ({ file_url: url, file_name: fileName, file_size: size, mime_type: `video/${ext}`, ...(cap ? { caption: cap } : {}) }),
    };
  }
  const fileName = `${nowMs}_${name}`;
  return {
    folder: "chat_files",
    fileName,
    contentType: null,
    content: `📎 ${name}`,
    metadata: (url) => ({ file_url: url, file_name: name, file_size: size }),
  };
}

/**
 * ChatScreen on the web shares a location without a place name (reverse
 * geocoding has no web implementation): "Current location", no subtitle.
 */
export function locationPayload(lat: number, lng: number) {
  return { content: "Current location", metadata: { latitude: lat, longitude: lng, location_name: "Current location", location_subtitle: null } };
}

/** `_formatCoordinates`. */
export const coordinates = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

/**
 * image_picker_for_web `calculateSizeOfDownScaledImage` for maxWidth =
 * maxHeight = 1920: shrink by the larger overflow factor, truncating
 * (Dart `Size ~/ factor`); never enlarge.
 */
export function downscaledSize(width: number, height: number, max = 1920) {
  const factor = Math.max(width / max, height / max);
  if (factor <= 1) return { width, height };
  return { width: Math.trunc(width / factor), height: Math.trunc(height / factor) };
}

// ─── Message actions (MessageBubble menu, ChatScreen) ──────────────────────

/** Menu items of a bubble (long press). Delete is always offered. */
export function messageActions(m: ChatMessage, uid: string) {
  const live = !m.deletedForEveryone;
  const textLike = m.type === "text";
  return {
    react: live,
    reply: live,
    copy: live && textLike,
    forward: live,
    edit: live && textLike && m.senderId === uid,
    delete: true,
  };
}

/** `deleteForEveryoneWindow` = 2 days. */
export const withinDeleteWindow = (t: Date, now: Date) => now.getTime() - t.getTime() <= 2 * 86_400_000;

/**
 * `_canDeleteMessageForEveryone`: own message within 2 days, or — in a group —
 * anyone's when the admin may administer the group.
 */
export function canDeleteForEveryone(m: ChatMessage, uid: string, now: Date, isGroup: boolean, groupAdmin: boolean) {
  if (m.deletedForEveryone || m.type === "system" || !m.timestamp) return false;
  if (!withinDeleteWindow(m.timestamp, now)) return false;
  if (m.senderId === uid) return true;
  return isGroup && groupAdmin;
}

/** The everyone-delete stamp (deleteMessage). */
export function deletePayload<T, D>(uid: string, name: string, byAdminForOthers: boolean, ts: T, del: D) {
  return {
    content: "",
    message_type: "deleted",
    metadata: {},
    reactions: {},
    is_edited: false,
    edited_at: del,
    deleted_for_everyone: true,
    deleted_by: uid,
    deleted_by_name: name,
    deleted_by_admin: byAdminForOthers,
    deleted_at: ts,
  };
}

/** One reaction per person: the same emoji again removes it. */
export const toggledReaction = (current: string | undefined, chosen: string): string | null => (current === chosen ? null : chosen);

// ─── Groups ────────────────────────────────────────────────────────────────

/** isGroupAdmin: in `admin_ids`, or an app admin (`user_type == 'admin'` exactly). */
export const isGroupAdmin = (adminIds: string[], uid: string, myUserType: unknown) => adminIds.includes(uid) || myUserType === "admin";

/** createGroupChat: only the active role `admin` may create a group. */
export const mayCreateGroup = (role: string | null) => (role ?? "").toLowerCase() === "admin";

/** createGroupChat: the chosen members plus the creator (appended when missing). */
export function groupParticipants(selected: string[], uid: string) {
  return selected.includes(uid) ? [...selected] : [...selected, uid];
}

/** The new group document. */
export function newGroupDoc<T>(name: string, description: string, participants: string[], uid: string, ts: T) {
  return { chat_type: "group", group_name: name, group_description: description, participants, admin_ids: [uid], created_at: ts, updated_at: ts, created_by: uid };
}

/** updateGroupInfo field set. */
export function groupInfoUpdate<T>(name: string | null, description: string | null, ts: T) {
  const out: Data = { updated_at: ts };
  if (name != null && name.trim()) out.group_name = name.trim();
  if (description != null) out.group_description = description.trim();
  return out;
}

/** removeMemberFromGroup guard: never yourself, never another group admin. */
export function removeRefusal(memberId: string, uid: string, adminIds: string[]): string | null {
  if (memberId === uid) return "Admins cannot remove themselves. Use leave group instead.";
  if (adminIds.includes(memberId)) return "Cannot remove another admin from the group";
  return null;
}

/** leaveGroup: a sole admin hands admin to the first other member before leaving. */
export function successorAdmin(adminIds: string[], participants: string[], uid: string): string | null {
  if (!adminIds.includes(uid) || adminIds.length !== 1 || participants.length <= 1) return null;
  return participants.find((p) => p !== uid) ?? null;
}

export type GroupMember = { id: string; name: string; email: string; picture: string | null; role: string | null; isOnline: boolean; isAdmin: boolean; isCreator: boolean };

/** getGroupMembers: creator first, then group admins, then by name. */
export function sortMembers(members: GroupMember[]) {
  return [...members].sort((a, b) => {
    if (a.isCreator) return -1;
    if (b.isCreator) return 1;
    if (a.isAdmin && !b.isAdmin) return -1;
    if (b.isAdmin && !a.isAdmin) return 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

/** getGroupMembers row. */
export function memberFromDoc(id: string, data: Data, adminIds: string[], createdBy: string | null, now: Date): GroupMember {
  const p = personFromDoc(id, data, now);
  return { id, name: p.name, email: p.email, picture: p.profilePicture, role: p.role, isOnline: p.isOnline, isAdmin: adminIds.includes(id), isCreator: id === createdBy };
}

/** `_getInitials` of the members dialog. */
export function memberInitials(name: string) {
  if (!name) return "?";
  const parts = name.trim().split(" ");
  if (parts.length >= 2 && parts[0] && parts[1]) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name[0].toUpperCase();
}

/** Add Members dialog: not already in the group, the role chip, then search. */
export function addMemberCandidates(users: ChatPerson[], current: string[], roleFilter: "all" | "admin" | "teacher" | "student", query: string) {
  return users
    .filter((u) => !current.includes(u.id))
    .filter((u) => roleFilter === "all" || (u.role ?? "").toLowerCase() === roleFilter)
    .filter((u) => !query || appSearchMatches(query, { names: [u.name ? u.name : u.email], emails: [u.email], phones: [u.phone], ids: [u.id] }));
}

/** Create Group member search (the role counts too). */
export function groupCandidateMatches(u: ChatPerson, query: string) {
  return appSearchMatches(query, { names: [u.name ? u.name : u.email], emails: [u.email], phones: [u.phone], ids: [u.id], additionalValues: [u.role ?? ""] });
}

/** getUserNames (Group Info dialog): name, else e-mail, else "Unknown User". */
export function memberName(data: Data | undefined) {
  if (!data) return null;
  const full = `${str(data.first_name ?? "")} ${str(data.last_name ?? "")}`.trim();
  const email = str(data.email ?? data["e-mail"] ?? "");
  return full ? full : email ? email : "Unknown User";
}

// ─── Small formatting ──────────────────────────────────────────────────────

/** ChatUser.initials. */
export function rowInitials(r: { name: string; email: string }) {
  if (!r.name) return r.email ? r.email[0].toUpperCase() : "?";
  const parts = r.name.trim().split(" ");
  if (parts.length >= 2 && parts[0] && parts[1]) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return parts[0][0].toUpperCase();
}

/** MessageBubble avatar initials: first letter of up to two words. */
export const bubbleInitials = (senderName: string) =>
  senderName
    ? senderName
        .split(" ")
        .map((w) => (w ? w[0] : ""))
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "?";

/** ChatMessage.fileSizeFormatted. */
export function fileSizeText(size: unknown) {
  if (typeof size !== "number" || !Number.isFinite(size)) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** ChatMessage.voiceDurationFormatted. */
export function voiceDuration(seconds: unknown) {
  const d = typeof seconds === "number" && Number.isFinite(seconds) ? Math.trunc(seconds) : 0;
  return `${String(Math.floor(d / 60)).padStart(2, "0")}:${String(d % 60).padStart(2, "0")}`;
}

/** ChatMessage.voiceMimeType: stored, else guessed from the file name / URL. */
export function voiceMime(metadata: Data) {
  const stored = str(metadata.mime_type).trim();
  if (stored) return stored;
  const source = (str(metadata.file_name) || str(metadata.file_url)).toLowerCase();
  if (source.endsWith(".m4a") || source.endsWith(".mp4")) return "audio/mp4";
  if (source.endsWith(".mp3")) return "audio/mpeg";
  if (source.endsWith(".wav")) return "audio/wav";
  if (source.endsWith(".webm")) return "audio/webm";
  if (source.endsWith(".ogg") || source.endsWith(".opus")) return "audio/ogg";
  if (source.endsWith(".aac")) return "audio/aac";
  return null;
}

/** ChatScreen group-mention trigger: an `@` at the start or after a space/newline, no space after it. */
export function mentionQuery(textBeforeCursor: string): { query: string; start: number } | null {
  const at = textBeforeCursor.lastIndexOf("@");
  if (at < 0) return null;
  const before = at > 0 ? textBeforeCursor[at - 1] : " ";
  if (!(before === " " || before === "\n" || at === 0)) return null;
  const q = textBeforeCursor.slice(at + 1);
  if (q.includes(" ") && q !== "") return null;
  return { query: q.toLowerCase(), start: at };
}
