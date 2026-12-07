"use client";

/**
 * Firestore and Storage access for the admin chat, write for write as
 * ChatService / ChatPermissionService do it (docs/migrations/admin-chat/PARITY.md
 * lists every write). Teachers, parents, students and the native apps read the
 * same documents, and the `onChatMessageCreated` trigger sends the push for
 * every message added here, exactly as for a message sent from Flutter.
 *
 * Reads that the parent chat already does the same way (users by id, the
 * newest 50 messages, one chat document) come from parentChatData.
 */
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import {
  ADMIN_SUPPORT_ID,
  buildInboxRow,
  buildOwnRow,
  countsUnreadIn,
  deletePayload,
  downscaledSize,
  firstVisible,
  forwardMetadata,
  groupContacts,
  groupInfoUpdate,
  groupParticipants,
  hasRecentMessage,
  inboxMemberId,
  includeInSupportInbox,
  isGroupAdmin,
  isIncomingFor,
  isPrivilegedAdmin,
  locationPayload,
  mayCreateGroup,
  memberFromDoc,
  memberName,
  messagePayload,
  newChatDoc,
  newGroupDoc,
  pickedImageName,
  removeRefusal,
  resolveChatId,
  sortByTime,
  sortMembers,
  storedVisibleLast,
  successorAdmin,
  supportChatIdFor,
  systemPayload,
  taughtStudentIds,
  uploadPlan,
  userDisplayName,
  withinDeleteWindow,
  type AdminChatRow,
  type ContactGroup,
  type GroupMember,
} from "@/lib/adminChat";
import { parseMessage, personFromDoc, type ChatMessage, type ChatPerson } from "@/lib/parentChat";
import { fetchUser, fetchUsers } from "@/lib/parentChatData";

export { fetchUser, fetchUsers, watchChat, watchMessages } from "@/lib/parentChatData";

type Data = Record<string, unknown>;
type Unsubscribe = () => void;

const chunks = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));
const ids = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const chatRef = (chatId: string) => doc(db, "chats", chatId);
const messageRef = (chatId: string, id: string) => doc(db, "chats", chatId, "messages", id);

// ─── Chat lists ────────────────────────────────────────────────────────────

/** `_getUnreadCount`: unread messages waiting on this viewer (shared-thread rule). */
async function unreadIn(chatId: string, uid: string) {
  const snap = await getDocs(query(collection(db, "chats", chatId, "messages"), where("is_read", "==", false)));
  return snap.docs.map((d) => parseMessage(d.id, d.data())).filter((m) => countsUnreadIn(chatId, m, uid)).length;
}

/** `_resolveVisibleLastMessage`. */
async function lastVisible(chatId: string, data: Data, uid: string): Promise<ChatMessage | null> {
  const stored = storedVisibleLast(data, uid);
  if (stored) return stored;
  const snap = await getDocs(query(collection(db, "chats", chatId, "messages"), orderBy("timestamp", "desc"), limit(20)));
  return firstVisible(
    snap.docs.map((d) => parseMessage(d.id, d.data())),
    uid,
  );
}

/** getUserChats: chats the admin takes part in that carry a last message, newest first. */
export function watchOwnRows(uid: string, onRows: (rows: AdminChatRow[]) => void, onError: () => void): Unsubscribe {
  let revision = 0;
  return onSnapshot(
    query(collection(db, "chats"), where("participants", "array-contains", uid)),
    async (snap) => {
      const mine = ++revision;
      try {
        const docs = snap.docs.filter((d) => hasRecentMessage(d.data())).map((d) => ({ id: d.id, data: d.data() }));
        const others = docs.filter((d) => d.data.chat_type !== "group").map((d) => ids(d.data.participants).find((p) => p !== uid) ?? "").filter((p) => p && p !== ADMIN_SUPPORT_ID);
        const users = await fetchUsers(others);
        const now = new Date();
        const rows = await Promise.all(
          docs.map(async (chat) => {
            const otherId = ids(chat.data.participants).find((p) => p !== uid) ?? "";
            const isGroup = chat.data.chat_type === "group";
            if (!isGroup && otherId !== ADMIN_SUPPORT_ID && !users.has(otherId)) return null;
            const last = await lastVisible(chat.id, chat.data, uid);
            if (!last) return null;
            const unread = await unreadIn(chat.id, uid);
            const other = users.has(otherId) ? { id: otherId, data: users.get(otherId)! } : null;
            return buildOwnRow(chat, uid, { unread, lastVisible: last }, other, now);
          }),
        );
        if (mine === revision) onRows(sortByTime(rows.filter((r): r is AdminChatRow => r !== null)));
      } catch {
        if (mine === revision) onRows([]);
      }
    },
    () => onError(),
  );
}

/** getAdminSupportChats: every member's Admin Support thread, newest first. */
export function watchInboxRows(uid: string, onRows: (rows: AdminChatRow[]) => void, onError: () => void): Unsubscribe {
  let revision = 0;
  return onSnapshot(
    query(collection(db, "chats"), where("participants", "array-contains", ADMIN_SUPPORT_ID)),
    async (snap) => {
      const mine = ++revision;
      try {
        const docs = snap.docs.filter((d) => includeInSupportInbox(d.data())).map((d) => ({ id: d.id, data: d.data() }));
        const users = await fetchUsers(docs.map((d) => inboxMemberId(d.data)).filter(Boolean));
        const now = new Date();
        const rows = await Promise.all(
          docs.map(async (chat) => {
            const memberId = inboxMemberId(chat.data);
            if (!memberId) return null;
            const last = await lastVisible(chat.id, chat.data, uid);
            const unread = await unreadIn(chat.id, uid);
            return buildInboxRow(chat, uid, users.get(memberId) ?? null, { unread, lastVisible: last }, now);
          }),
        );
        if (mine === revision) onRows(sortByTime(rows.filter((r): r is AdminChatRow => r !== null)));
      } catch {
        if (mine === revision) onRows([]);
      }
    },
    () => onError(),
  );
}

// ─── Contacts ──────────────────────────────────────────────────────────────

const docsOf = (snap: { docs: Array<{ id: string; data: () => Data }> }) => snap.docs.map((d) => ({ id: d.id, data: d.data() }));

/** getEligibleContactsGrouped for an admin (or an admin-teacher acting as admin). */
export async function loadContacts(uid: string): Promise<Array<{ group: ContactGroup; people: ChatPerson[] }>> {
  const me = await fetchUser(uid);
  if (!me) return [];
  const role = String(me.user_type ?? "").toLowerCase();
  const [leaderSnap, adminTeacherSnap] = await Promise.all([
    getDocs(query(collection(db, "users"), where("user_type", "in", ["admin", "super_admin", "ceo", "founder"]))),
    getDocs(query(collection(db, "users"), where("is_admin_teacher", "==", true))),
  ]);
  const admins = [...docsOf(leaderSnap), ...docsOf(adminTeacherSnap)];
  let everyone: Array<{ id: string; data: Data }> = [];
  let taught: { students: Array<{ id: string; data: Data }>; parents: Array<{ id: string; data: Data }> } | undefined;
  const loadEveryone = async () => docsOf(await getDocs(collection(db, "users")));
  if (role === "admin" || role === "super_admin") everyone = await loadEveryone();
  else if (role === "teacher") {
    const shifts = await getDocs(query(collection(db, "teaching_shifts"), where("teacher_id", "==", uid)));
    const studentIds = taughtStudentIds(
      shifts.docs.map((d) => {
        const data = d.data();
        const end = data.shift_end as { toDate?: () => Date } | undefined;
        return { status: String(data.status ?? ""), shiftEnd: end?.toDate ? end.toDate() : null, studentIds: ids(data.student_ids) };
      }),
      new Date(),
    );
    const studentDocs = await fetchUsers(studentIds);
    const students = studentIds.filter((id) => studentDocs.has(id)).map((id) => ({ id, data: studentDocs.get(id)! }));
    const parentIds = [...new Set(students.flatMap((s) => ids(s.data.guardian_ids)))];
    const parentDocs = await fetchUsers(parentIds);
    taught = { students, parents: parentIds.filter((id) => parentDocs.has(id)).map((id) => ({ id, data: parentDocs.get(id)! })) };
    if (isPrivilegedAdmin(me) && !students.length && !taught.parents.length) everyone = await loadEveryone();
  }
  return groupContacts({ uid, me, admins, everyone, taught, now: new Date() });
}

/** getAllUsers (Create Group, Add Members): everyone but the signed-in account's e-mail. */
export async function loadAllUsers(authEmail: string | null): Promise<ChatPerson[]> {
  const snap = await getDocs(collection(db, "users"));
  const now = new Date();
  return snap.docs.filter((d) => d.data().email !== authEmail).map((d) => personFromDoc(d.id, d.data(), now));
}

/** getOrCreateAdminSupportChatForUser: the member's thread, created or repaired. */
export async function ensureSupportThread(memberId: string) {
  const chatId = supportChatIdFor(memberId);
  const snap = await getDoc(chatRef(chatId));
  if (!snap.exists()) {
    await setDoc(chatRef(chatId), { participants: [memberId, ADMIN_SUPPORT_ID], chat_type: "admin_support", created_at: serverTimestamp(), updated_at: serverTimestamp() });
  } else {
    const data = snap.data();
    if (!ids(data.participants).includes(ADMIN_SUPPORT_ID) || data.chat_type !== "admin_support") {
      await updateDoc(chatRef(chatId), { participants: [memberId, ADMIN_SUPPORT_ID], chat_type: "admin_support" });
    }
  }
  return chatId;
}

// ─── Reading a conversation ────────────────────────────────────────────────

/** markMessagesAsRead: only messages waiting on this viewer, then `last_read_by.{uid}`. */
export async function markReadFor(chatId: string, uid: string) {
  const snap = await getDocs(query(collection(db, "chats", chatId, "messages"), where("is_read", "==", false)));
  const batch = writeBatch(db);
  snap.docs.forEach((d) => {
    const data = d.data();
    const hidden = !!data.deleted_for_users && typeof data.deleted_for_users === "object" && uid in (data.deleted_for_users as Data);
    if (isIncomingFor(chatId, data.sender_id, uid) && !hidden) batch.update(d.ref, { is_read: true });
  });
  await batch.commit();
  await updateDoc(chatRef(chatId), { [`last_read_by.${uid}`]: serverTimestamp() }).catch(() => undefined);
}

/** Has the other person written in the 1:1 thread (`_otherPartyHasMessagedInDirectChat`)? */
async function otherHasWritten(uid: string, otherId: string) {
  const chatId = [uid, otherId].sort().join("_");
  const chat = await getDoc(chatRef(chatId)).catch(() => null);
  if (!chat?.exists()) return false;
  const last = chat.data().last_message as Data | undefined;
  if (last?.sender_id === otherId) return true;
  const snap = await getDocs(query(collection(db, "chats", chatId, "messages"), where("sender_id", "==", otherId), limit(1))).catch(() => null);
  return !!snap && !snap.empty;
}

/** Teaches this student in a class not cancelled that ended in the last 30 days or later. */
async function teachesStudent(teacherId: string, studentId: string) {
  const cutoff = Date.now() - 30 * 86_400_000;
  const snap = await getDocs(query(collection(db, "teaching_shifts"), where("teacher_id", "==", teacherId), where("student_ids", "array-contains", studentId)));
  return snap.docs.some((d) => {
    const data = d.data();
    const end = data.shift_end as { toDate?: () => Date } | undefined;
    return data.status !== "cancelled" && !!end?.toDate && end.toDate().getTime() > cutoff;
  });
}

/** canTeacherMessageParent: teaches one of the parent's children. */
async function teachesChildOf(teacherId: string, parentId: string, parentData: Data) {
  let children = ids(parentData.children_ids);
  if (!children.length) children = (await getDocs(query(collection(db, "users"), where("guardian_ids", "array-contains", parentId)))).docs.map((d) => d.id);
  for (const child of children) if (await teachesStudent(teacherId, child)) return true;
  return false;
}

/** ChatPermissionService.canMessage (a leader may message anyone). */
export async function canMessage(uid: string, otherId: string) {
  if (uid === otherId) return false;
  try {
    const [me, other] = await Promise.all([fetchUser(uid), fetchUser(otherId)]);
    if (!me || !other) return false;
    if (isPrivilegedAdmin(me) || isPrivilegedAdmin(other)) return true;
    const a = String(me.user_type ?? "").toLowerCase();
    const b = String(other.user_type ?? "").toLowerCase();
    if (a === "student") return b === "teacher" ? teachesStudent(otherId, uid) : false;
    if (a === "teacher") {
      if (b === "student") return teachesStudent(uid, otherId);
      if (b === "parent") return teachesChildOf(uid, otherId, other);
      return otherHasWritten(uid, otherId);
    }
    if (a === "parent") return b === "teacher" ? teachesChildOf(otherId, uid, me) : false;
    return otherHasWritten(uid, otherId);
  } catch {
    return false;
  }
}

/** ChatPermissionService.getRelationshipContext (the strip above the composer). */
export async function relationshipContext(uid: string, otherId: string): Promise<string | null> {
  try {
    const [me, other] = await Promise.all([fetchUser(uid), fetchUser(otherId)]);
    if (!me || !other) return null;
    const a = String(me.user_type ?? "").toLowerCase();
    const b = String(other.user_type ?? "").toLowerCase();
    if (a === "admin" || a === "super_admin" || b === "admin" || b === "super_admin") return "Administrator";
    if ((a === "teacher" && b === "student" && (await teachesStudent(uid, otherId))) || (a === "student" && b === "teacher" && (await teachesStudent(otherId, uid)))) return "Your teacher";
    if ((a === "teacher" && b === "parent" && (await teachesChildOf(uid, otherId, other))) || (a === "parent" && b === "teacher" && (await teachesChildOf(otherId, uid, me)))) return "Parent of your student";
    if (!(await otherHasWritten(uid, otherId))) return null;
    if (isPrivilegedAdmin(other)) return "Administrator";
    return b === "teacher" ? "Staff / coach" : "Conversation";
  } catch {
    return null;
  }
}

// ─── Sending ───────────────────────────────────────────────────────────────

/**
 * ChatService.sendMessage. `idOrUser` is what Flutter passes: the other
 * person's uid for a 1:1, the chat id for a group or a support thread.
 */
export async function sendMessage(idOrUser: string, isGroup: boolean, uid: string, authEmail: string | null, content: string, type = "text", metadata: Data | null = null) {
  const chatId = resolveChatId(idOrUser, uid, isGroup);
  const me = (await fetchUser(uid)) ?? {};
  const message = messagePayload({ uid, me, authEmail, content, type, metadata, timestamp: serverTimestamp() });
  const existing = await getDoc(chatRef(chatId));
  if (!existing.exists()) {
    const created = newChatDoc(chatId, idOrUser, uid, isGroup, message, serverTimestamp());
    if (!created) {
      await addDoc(collection(db, "chats", chatId, "messages"), message);
      return;
    }
    await setDoc(chatRef(chatId), created);
  } else {
    await updateDoc(chatRef(chatId), { updated_at: serverTimestamp(), last_message: message });
  }
  await addDoc(collection(db, "chats", chatId, "messages"), message);
}

/**
 * image_picker on the web: a photo is redrawn to fit 1920×1920 at quality
 * 0.85 in its own format and renamed `scaled_<name>`; gifs pass through.
 */
export async function preparePickedImage(file: File): Promise<File> {
  if (file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const size = downscaledSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type || undefined, 0.85));
    if (!blob) return file;
    return new File([blob], pickedImageName(file.name, true), { type: file.type });
  } catch {
    return file;
  }
}

/** sendImageMessage / sendVideoMessage / sendFileMessage. */
export async function sendAttachment(idOrUser: string, isGroup: boolean, uid: string, authEmail: string | null, file: File, kind: "image" | "video" | "file", caption?: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const plan = uploadPlan(kind, file.name, bytes.length, Date.now(), caption);
  const storageRef = ref(storage, `${plan.folder}/${uid}/${plan.fileName}`);
  // A document goes up as raw bytes with no content type, as Flutter's putData(bytes).
  const task = plan.contentType ? await uploadBytes(storageRef, bytes, { contentType: plan.contentType }) : await uploadBytes(storageRef, bytes);
  const url = await getDownloadURL(task.ref);
  await sendMessage(idOrUser, isGroup, uid, authEmail, plan.content, kind, plan.metadata(url));
}

/** sendLocationMessage as the web sends it (no place name). */
export async function sendLocation(idOrUser: string, isGroup: boolean, uid: string, authEmail: string | null, lat: number, lng: number) {
  const p = locationPayload(lat, lng);
  await sendMessage(idOrUser, isGroup, uid, authEmail, p.content, "location", p.metadata);
}

/** forwardMessage: same content and type, metadata plus `forwarded` / `original_sender`. */
export async function forwardMessage(m: ChatMessage, target: AdminChatRow, uid: string, authEmail: string | null) {
  await sendMessage(target.key, target.kind === "group", uid, authEmail, m.content, m.type || "text", forwardMetadata(m));
}

// ─── Message actions ───────────────────────────────────────────────────────

/** editMessage: own, not deleted; the preview follows whenever the last message is the editor's. */
export async function editMessage(chatId: string, messageId: string, uid: string, content: string) {
  const snap = await getDoc(messageRef(chatId, messageId));
  if (!snap.exists()) return false;
  const data = snap.data();
  if (data.sender_id !== uid || data.deleted_for_everyone === true || data.message_type === "deleted") return false;
  await updateDoc(messageRef(chatId, messageId), { content, is_edited: true, edited_at: serverTimestamp() });
  const chat = await getDoc(chatRef(chatId));
  if (chat.exists()) {
    const last = chat.data().last_message as Data | undefined;
    if (last && last.sender_id === uid) await updateDoc(chatRef(chatId), { "last_message.content": content });
  }
  return true;
}

async function touchVisibility(chatId: string, uid: string) {
  await updateDoc(chatRef(chatId), { [`visibility_updated_at.${uid}`]: serverTimestamp() }).catch(() => undefined);
}

/** deleteMessageForMe / restoreDeletedMessageForMe. */
export async function setHiddenForMe(chatId: string, messageId: string, uid: string, hidden: boolean) {
  const snap = await getDoc(messageRef(chatId, messageId));
  if (!snap.exists()) return false;
  await updateDoc(messageRef(chatId, messageId), { [`deleted_for_users.${uid}`]: hidden ? true : deleteField() });
  await touchVisibility(chatId, uid);
  return true;
}

/** `_refreshLastMessage`: the newest message becomes the preview, or none. */
async function refreshLastMessage(chatId: string) {
  const latest = await getDocs(query(collection(db, "chats", chatId, "messages"), orderBy("timestamp", "desc"), limit(1)));
  if (!latest.empty) await updateDoc(chatRef(chatId), { last_message: latest.docs[0].data(), updated_at: serverTimestamp() });
  else await updateDoc(chatRef(chatId), { last_message: deleteField(), updated_at: serverTimestamp() });
}

/** isGroupAdmin: in `admin_ids`, or `user_type == 'admin'`. */
async function groupAdminCheck(chatId: string, uid: string) {
  const [chat, me] = await Promise.all([getDoc(chatRef(chatId)), fetchUser(uid)]);
  if (!chat.exists()) return false;
  return isGroupAdmin(ids(chat.data().admin_ids), uid, me?.user_type);
}

export async function mayAdministerGroup(chatId: string, uid: string) {
  return groupAdminCheck(chatId, uid).catch(() => false);
}

/** deleteMessage: the WhatsApp-style placeholder for everyone. */
export async function deleteForEveryone(chatId: string, messageId: string, uid: string, isGroup: boolean) {
  const snap = await getDoc(messageRef(chatId, messageId));
  if (!snap.exists()) return false;
  const data = snap.data();
  if (data.deleted_for_everyone === true || data.message_type === "deleted") return false;
  const ts = data.timestamp as { toDate?: () => Date } | undefined;
  if (!ts?.toDate || !withinDeleteWindow(ts.toDate(), new Date())) return false;
  const isSender = data.sender_id === uid;
  if (!isSender) {
    if (!isGroup) return false;
    if (!(await groupAdminCheck(chatId, uid))) return false;
  }
  const name = userDisplayName(await fetchUser(uid));
  await updateDoc(messageRef(chatId, messageId), deletePayload(uid, name, !isSender, serverTimestamp(), deleteField()));
  await refreshLastMessage(chatId);
  return true;
}

/** addReaction / removeReaction (null removes). Refused on a deleted message. */
export async function setReaction(chatId: string, messageId: string, uid: string, emoji: string | null) {
  const snap = await getDoc(messageRef(chatId, messageId));
  if (!snap.exists()) return false;
  const data = snap.data();
  if (data.deleted_for_everyone === true || data.message_type === "deleted") return false;
  await updateDoc(messageRef(chatId, messageId), { [`reactions.${uid}`]: emoji ?? deleteField() });
  return true;
}

/** clearChat: every message deleted for everyone, then the preview removed. */
export async function clearChat(chatId: string) {
  const snap = await getDocs(collection(db, "chats", chatId, "messages"));
  for (const part of chunks(snap.docs, 500)) {
    const batch = writeBatch(db);
    part.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await updateDoc(chatRef(chatId), { last_message: deleteField(), updated_at: serverTimestamp() });
}

/** blockUser / unblockUser. */
export async function setBlocked(uid: string, otherId: string, blocked: boolean) {
  await updateDoc(doc(db, "users", uid), { blocked_users: blocked ? arrayUnion(otherId) : arrayRemove(otherId) });
}

export async function isBlocked(uid: string, otherId: string) {
  const me = await fetchUser(uid);
  return ids(me?.blocked_users).includes(otherId);
}

// ─── Groups ────────────────────────────────────────────────────────────────

/** `_sendSystemMessage`: the notice, then the chat preview. */
async function systemMessage(chatId: string, content: string) {
  const message = systemPayload(content, serverTimestamp());
  await addDoc(collection(db, "chats", chatId, "messages"), message);
  await updateDoc(chatRef(chatId), { updated_at: serverTimestamp(), last_message: message });
}

const nameOf = async (uid: string) => userDisplayName(await fetchUser(uid).catch(() => null));

/** createGroupChat. Throws "Only administrators…" unless the active role is admin. */
export async function createGroup(name: string, selected: string[], description: string, uid: string, activeRole: string | null) {
  if (!mayCreateGroup(activeRole)) throw new Error(`Only administrators can create group chats. Current role: ${activeRole}`);
  const created = await addDoc(collection(db, "chats"), newGroupDoc(name, description, groupParticipants(selected, uid), uid, serverTimestamp()));
  await systemMessage(created.id, `${await nameOf(uid)} created this group`);
  return created.id;
}

/** addMembersToGroup. */
export async function addMembers(chatId: string, newIds: string[], uid: string) {
  try {
    const snap = await getDoc(chatRef(chatId));
    if (!snap.exists()) return false;
    const data = snap.data();
    const me = await fetchUser(uid);
    if (!isGroupAdmin(ids(data.admin_ids), uid, me?.user_type)) return false;
    const current = ids(data.participants);
    const toAdd = newIds.filter((id) => !current.includes(id));
    if (!toAdd.length) return true;
    await updateDoc(chatRef(chatId), { participants: arrayUnion(...toAdd), updated_at: serverTimestamp() });
    const adder = await nameOf(uid);
    for (const memberId of toAdd) await systemMessage(chatId, `${adder} added ${await nameOf(memberId)}`);
    return true;
  } catch {
    return false;
  }
}

/** updateGroupInfo. */
export async function updateGroup(chatId: string, uid: string, name: string | null, description: string | null) {
  try {
    const snap = await getDoc(chatRef(chatId));
    if (!snap.exists()) return false;
    const me = await fetchUser(uid);
    if (!isGroupAdmin(ids(snap.data().admin_ids), uid, me?.user_type)) return false;
    await updateDoc(chatRef(chatId), groupInfoUpdate(name, description, serverTimestamp()));
    return true;
  } catch {
    return false;
  }
}

/** removeMemberFromGroup. */
export async function removeMember(chatId: string, memberId: string, uid: string) {
  try {
    const snap = await getDoc(chatRef(chatId));
    if (!snap.exists()) return false;
    const data = snap.data();
    const adminIds = ids(data.admin_ids);
    const me = await fetchUser(uid);
    if (!isGroupAdmin(adminIds, uid, me?.user_type)) return false;
    if (removeRefusal(memberId, uid, adminIds)) return false;
    if (!ids(data.participants).includes(memberId)) return true;
    await updateDoc(chatRef(chatId), { participants: arrayRemove(memberId), updated_at: serverTimestamp() });
    await systemMessage(chatId, `${await nameOf(uid)} removed ${await nameOf(memberId)}`);
    return true;
  } catch {
    return false;
  }
}

/** leaveGroup: hand admin on if needed, leave, post the notice, delete an empty group. */
export async function leaveGroup(chatId: string, uid: string) {
  try {
    const snap = await getDoc(chatRef(chatId));
    if (!snap.exists()) return false;
    const data = snap.data();
    const participants = ids(data.participants);
    if (!participants.includes(uid)) return true;
    const next = successorAdmin(ids(data.admin_ids), participants, uid);
    if (next) await updateDoc(chatRef(chatId), { admin_ids: arrayUnion(next) });
    const leaver = await nameOf(uid);
    await updateDoc(chatRef(chatId), { participants: arrayRemove(uid), admin_ids: arrayRemove(uid), updated_at: serverTimestamp() });
    await systemMessage(chatId, `${leaver} left`);
    const after = await getDoc(chatRef(chatId));
    if (after.exists() && ids(after.data().participants).length === 0) await deleteDoc(chatRef(chatId));
    return true;
  } catch {
    return false;
  }
}

/** getGroupMembers: creator, admins, then by name. */
export async function loadGroupMembers(chatId: string): Promise<GroupMember[]> {
  const snap = await getDoc(chatRef(chatId));
  if (!snap.exists()) return [];
  const data = snap.data();
  const participants = ids(data.participants);
  const adminIds = ids(data.admin_ids);
  const createdBy = data.created_by == null ? null : String(data.created_by);
  const now = new Date();
  const members: GroupMember[] = [];
  for (const part of chunks(participants, 10)) {
    const users = await getDocs(query(collection(db, "users"), where(documentId(), "in", part)));
    users.docs.forEach((d) => members.push(memberFromDoc(d.id, d.data(), adminIds, createdBy, now)));
  }
  return sortMembers(members);
}

/** getUserNames (Group Info dialog). */
export async function loadUserNames(participants: string[]): Promise<Map<string, string>> {
  const users = await fetchUsers(participants);
  const out = new Map<string, string>();
  users.forEach((data, id) => {
    const name = memberName(data);
    if (name) out.set(id, name);
  });
  return out;
}
