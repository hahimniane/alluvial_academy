import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions, storage } from "@/lib/firebase";
import { getCurrentUserRecord } from "@/lib/userRoles";
import { decisionDocId, type Decision } from "@/lib/adminUsersActions";
import {
  ADMIN_TASKS_CUTOVER_DOC,
  addedAssignees,
  adminTasksCutoverAllows,
  assigneesAfterTakeOver,
  contentTypeOf,
  criticalChanges,
  dartIsoString,
  detailNameOf,
  extensionOf,
  fullNameOf,
  listNameOf,
  parseTask,
  pickUserOf,
  senderName,
  serializeAttachment,
  serializeTask,
  statusName,
  tradeStateOf,
  tsFromDate,
  tsToDate,
  viewPatch,
  type Converters,
  type PickUser,
  type Task,
  type TaskAttachment,
  type TradeFailure,
  type TradeState,
} from "@/lib/adminTasks";

/**
 * Firestore, Storage and callable side of the admin Tasks page: the same
 * collections, fields and callables as the Flutter TaskService,
 * TaskCommentService, TaskTradeService and FileAttachmentService.
 */

type Data = Record<string, unknown>;

const CONVERT: Converters = {
  ts: (t) => new Timestamp(t.seconds, t.nanoseconds),
  date: (d) => Timestamp.fromDate(d),
};

const tasksCol = () => collection(db, "tasks");

// ─── Switch ────────────────────────────────────────────────────────────────

export async function adminUsesWebTasksPage(uid: string): Promise<boolean> {
  const snap = await getDoc(doc(db, ADMIN_TASKS_CUTOVER_DOC.collection, ADMIN_TASKS_CUTOVER_DOC.id));
  return adminTasksCutoverAllows(snap.exists() ? snap.data() : null, uid);
}

// ─── Reads ─────────────────────────────────────────────────────────────────

/** TaskService.getTasks: every task, newest first, live. */
export function listenTasks(onTasks: (tasks: Task[]) => void, onError: (e: Error) => void): Unsubscribe {
  let fromServer = false;
  return onSnapshot(
    query(tasksCol(), orderBy("createdAt", "desc")),
    { includeMetadataChanges: true },
    (snap) => {
      // Wait for the server's first answer so a cold cache never shows "No Tasks Found".
      if (!fromServer) {
        if (snap.metadata.fromCache) return;
        fromServer = true;
      }
      const now = new Date();
      onTasks(snap.docs.map((d) => parseTask(d.id, d.data(), now)));
    },
    (e) => onError(e),
  );
}

/** TaskTradeService.watchOffers (leader): tasks with offeredForTrade == true that still count as offered. */
export function listenOffers(onStates: (states: TradeState[]) => void): Unsubscribe {
  return onSnapshot(
    query(tasksCol(), where("offeredForTrade", "==", true)),
    (snap) => onStates(snap.docs.map((d) => tradeStateOf(d.id, d.data())).filter((s) => s.offer !== null)),
    () => onStates([]),
  );
}

const userDocs = new Map<string, Promise<Data | null>>();

/** users/{id}, once per page session. */
export function loadUserDoc(id: string): Promise<Data | null> {
  let hit = userDocs.get(id);
  if (!hit) {
    hit = getDoc(doc(db, "users", id)).then((s) => (s.exists() ? (s.data() as Data) : null));
    hit.catch(() => userDocs.delete(id));
    userDocs.set(id, hit);
  }
  return hit;
}

/** The list's name for a user id (QuickTasksScreen._fetchUserNameIfMissing); "User" when the read fails. */
export async function loadListName(id: string): Promise<string> {
  try {
    return listNameOf(id, await loadUserDoc(id));
  } catch {
    return "User";
  }
}

let pickUsers: { at: number; list: Promise<PickUser[]> } | null = null;

/** Active users for the pickers (the whole `users` collection, as Flutter reads it); kept for two minutes. */
export function loadPickUsers(): Promise<PickUser[]> {
  if (!pickUsers || Date.now() - pickUsers.at > 120_000) {
    const list = getDocs(collection(db, "users")).then((snap) =>
      snap.docs.map((d) => pickUserOf(d.id, d.data())).filter((u): u is PickUser => !!u),
    );
    list.catch(() => (pickUsers = null));
    pickUsers = { at: Date.now(), list };
  }
  return pickUsers.list;
}

// ─── E-mail callables (failures never stop the save) ───────────────────────

async function callQuietly(name: string, payload: Data): Promise<void> {
  try {
    await httpsCallable(functions, name)(payload);
  } catch {
    // Same as Flutter: an e-mail that fails does not undo the task change.
  }
}

async function myUsersDoc(): Promise<Data | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    return snap.exists() ? (snap.data() as Data) : null;
  } catch {
    return null;
  }
}

async function notifyAssigned(task: Task, ids: string[]): Promise<void> {
  const user = auth.currentUser;
  if (!user || ids.length === 0) return;
  await callQuietly("sendTaskAssignmentNotification", {
    taskId: task.id,
    taskTitle: task.title,
    taskDescription: task.description,
    dueDate: task.dueDate ? dartIsoString(tsToDate(task.dueDate)) : null,
    assignedUserIds: ids,
    assignedByName: senderName(await myUsersDoc(), user.email, "System Administrator"),
  });
}

// ─── Task writes ───────────────────────────────────────────────────────────

/** A new task id, made before the save so attachments land under the task's own folder. */
export const newTaskId = () => doc(tasksCol()).id;

/** TaskService.createTask: write the document, then e-mail the assignees. */
export async function createTask(task: Task): Promise<void> {
  await setDoc(doc(db, "tasks", task.id), serializeTask(task, new Date(), CONVERT));
  await notifyAssigned(task, task.assignedTo);
}

/**
 * TaskService.updateTask: write every field the model owns, then e-mail new
 * assignees, the status change and critical edits.
 */
export async function updateTask(next: Task): Promise<void> {
  const ref = doc(db, "tasks", next.id);
  const before = await getDoc(ref);
  const old = before.exists() ? parseTask(before.id, before.data()) : null;
  await updateDoc(ref, serializeTask(next, new Date(), CONVERT));
  if (!old) return;
  const user = auth.currentUser;
  if (!user) return;
  const added = addedAssignees(old, next);
  if (added.length > 0) await notifyAssigned(next, added);
  const me = added.length > 0 || old.status !== next.status || criticalChanges(old, next) ? await myUsersDoc() : null;
  if (old.status !== next.status) {
    await callQuietly("sendTaskStatusUpdateNotification", {
      taskId: next.id,
      taskTitle: next.title,
      oldStatus: statusName(old.status),
      newStatus: statusName(next.status),
      updatedByName: senderName(me, user.email, "Unknown User"),
      createdBy: next.createdBy,
    });
  }
  const changes = criticalChanges(old, next);
  if (changes) {
    await callQuietly("sendTaskEditNotification", {
      taskId: next.id,
      taskTitle: next.title,
      changes,
      editedByName: senderName(me, user.email, "Unknown User"),
      editedByEmail: user.email,
      editedAt: dartIsoString(new Date()),
      originalCreatorId: next.createdBy,
    });
  }
}

/** TaskService.deleteTask: creator only; e-mail, attachment files, then the document. */
export async function deleteTask(taskId: string): Promise<void> {
  const ref = doc(db, "tasks", taskId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Task not found");
  const task = parseTask(snap.id, snap.data());
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  if (task.createdBy !== user.uid) throw new Error("Only the task creator can delete this task");
  await callQuietly("sendTaskDeletionNotification", {
    taskId: task.id,
    taskTitle: task.title,
    taskDescription: task.description,
    deletedByName: senderName(await myUsersDoc(), user.email, "Unknown User"),
    deletedByEmail: user.email,
    deletedAt: dartIsoString(new Date()),
    originalCreatorId: task.createdBy,
  });
  for (const a of task.attachments) await deleteAttachmentFile(taskId, a);
  await deleteDoc(ref);
}

/** Who created each task, read fresh (bulk delete keeps only the viewer's own). */
export async function tasksCreatedBy(taskIds: string[], uid: string): Promise<string[]> {
  const out: string[] = [];
  for (const id of taskIds) {
    try {
      const snap = await getDoc(doc(db, "tasks", id));
      if (snap.exists() && snap.data().createdBy === uid) out.push(id);
    } catch {
      // Unreadable: skipped, as Flutter does.
    }
  }
  return out;
}

/** Bulk Change Status / Change Priority: one batch, the one field, stored as the Flutter model reads it. */
export async function bulkUpdate(taskIds: string[], field: "status" | "priority", value: string): Promise<void> {
  const batch = writeBatch(db);
  for (const id of taskIds) batch.update(doc(db, "tasks", id), { [field]: value });
  await batch.commit();
}

/** TaskService.recordTaskDetailViewed. Errors are ignored, as in Flutter. */
export async function recordTaskViewed(taskId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const ref = doc(db, "tasks", taskId);
    await runTransaction(db, async (txn) => {
      const snap = await txn.get(ref);
      if (!snap.exists()) return;
      const patch = viewPatch(snap.data(), user.uid, user.email, serverTimestamp(), Timestamp.now());
      if (patch) txn.update(ref, patch);
    });
  } catch {
    // The open is a record, never a reason to block the page.
  }
}

// ─── Attachments ───────────────────────────────────────────────────────────

/** FileAttachmentService.uploadFile: task_attachments/{taskId}/{uuid}.{ext}. */
export async function uploadAttachment(file: File, taskId: string): Promise<TaskAttachment> {
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  const fileId = crypto.randomUUID();
  const ext = extensionOf(file.name);
  const fileName = `${fileId}.${ext}`;
  const ref = storageRef(storage, `task_attachments/${taskId}/${fileName}`);
  const result = await uploadBytes(ref, file, {
    contentType: contentTypeOf(ext),
    customMetadata: { originalName: file.name, uploadedBy: user.uid, taskId },
  });
  const downloadUrl = await getDownloadURL(result.ref);
  return {
    id: fileId,
    fileName,
    originalName: file.name,
    downloadUrl,
    fileType: ext,
    fileSize: file.size,
    uploadedAt: tsFromDate(new Date()),
    uploadedBy: user.uid,
  };
}

/** FileAttachmentService.deleteFile: errors ignored. */
export async function deleteAttachmentFile(taskId: string, a: TaskAttachment): Promise<void> {
  try {
    await deleteObject(storageRef(storage, `task_attachments/${taskId}/${a.fileName}`));
  } catch {
    // Already gone or not reachable: the list entry is still removed.
  }
}

/**
 * Adds an attachment to the task's list. Only `attachments` is written
 * (Flutter rebuilt the task from a few fields and wiped labels, recurrence
 * and draft state).
 */
export async function addAttachment(taskId: string, attachment: TaskAttachment): Promise<void> {
  const ref = doc(db, "tasks", taskId);
  await runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) return;
    const task = parseTask(snap.id, snap.data());
    txn.update(ref, { attachments: [...task.attachments, attachment].map((a) => serializeAttachment(a, CONVERT)) });
  });
}

export async function removeAttachment(taskId: string, attachment: TaskAttachment): Promise<void> {
  await deleteAttachmentFile(taskId, attachment);
  const ref = doc(db, "tasks", taskId);
  await runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) return;
    const task = parseTask(snap.id, snap.data());
    if (!task.attachments.some((a) => a.id === attachment.id)) throw new Error("Attachment not found");
    txn.update(ref, {
      attachments: task.attachments.filter((a) => a.id !== attachment.id).map((a) => serializeAttachment(a, CONVERT)),
    });
  });
}

// ─── Comments (TaskCommentService) ─────────────────────────────────────────

export type TaskComment = {
  id: string;
  authorId: string;
  authorName: string;
  comment: string;
  createdAt: Date | null;
  isEdited: boolean;
};

export function listenComments(taskId: string, onComments: (c: TaskComment[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "task_comments"), where("taskId", "==", taskId), orderBy("createdAt", "asc")),
    (snap) =>
      onComments(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorId: String(data.authorId ?? ""),
            authorName: String(data.authorName ?? ""),
            comment: String(data.comment ?? ""),
            createdAt: data.createdAt instanceof Timestamp ? data.createdAt.toDate() : null,
            isEdited: data.isEdited === true,
          };
        }),
      ),
    (e) => onError(e),
  );
}

/** addComment: author from users/{uid}, the comment, then the comment e-mail. */
export async function addComment(task: Task, text: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  const data = (await getDoc(doc(db, "users", user.uid))).data() ?? {};
  const fullName = `${String(data.first_name ?? "")} ${String(data.last_name ?? "")}`.trim();
  const email = String(data["e-mail"] ?? user.email ?? "");
  const now = new Date();
  const authorName = fullName || email;
  await addDoc(collection(db, "task_comments"), {
    taskId: task.id,
    authorId: user.uid,
    authorName,
    authorEmail: email,
    comment: text,
    createdAt: Timestamp.fromDate(now),
    updatedAt: null,
    isEdited: false,
  });
  await callQuietly("sendTaskCommentNotification", {
    taskId: task.id,
    commentAuthorId: user.uid,
    commentAuthorName: authorName,
    commentText: text,
    commentDate: dartIsoString(now),
  });
}

export async function updateComment(commentId: string, text: string): Promise<void> {
  await updateDoc(doc(db, "task_comments", commentId), {
    comment: text,
    updatedAt: Timestamp.fromDate(new Date()),
    isEdited: true,
  });
}

export async function deleteComment(commentId: string): Promise<void> {
  await deleteDoc(doc(db, "task_comments", commentId));
}

// ─── Trading (TaskTradeService) ────────────────────────────────────────────

export class TradeError extends Error {
  failure: TradeFailure;
  constructor(failure: TradeFailure) {
    super(failure);
    this.failure = failure;
  }
}

async function myTradeName(): Promise<string> {
  const user = auth.currentUser;
  if (!user) return "";
  try {
    const data = await getCurrentUserRecord(user);
    const name = `${String(data?.first_name ?? "")} ${String(data?.last_name ?? "")}`.trim();
    if (name) return name;
  } catch {
    // Fall back to the e-mail.
  }
  return user.email ?? "";
}

const offerCleared = () => ({
  offeredForTrade: deleteField(),
  offeredBy: deleteField(),
  offeredByName: deleteField(),
  offeredAt: deleteField(),
});

export async function offerTask(taskId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const name = await myTradeName();
  const ref = doc(db, "tasks", taskId);
  await runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new TradeError("notFound");
    const state = tradeStateOf(snap.id, snap.data());
    if (!state.isOpen) throw new TradeError("notOpen");
    if (!state.assignedTo.includes(user.uid)) throw new TradeError("notAssigned");
    if (state.offer) return;
    txn.update(ref, { offeredForTrade: true, offeredBy: user.uid, offeredByName: name, offeredAt: serverTimestamp() });
  });
}

export async function withdrawOffer(taskId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const ref = doc(db, "tasks", taskId);
  await runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new TradeError("notFound");
    const data = snap.data();
    // TaskTradeOffer.fromTaskData, not the open-only view: an offer can be taken back even on a closed task.
    const by = data.offeredForTrade === true ? String(data.offeredBy ?? "").trim() : "";
    if (!by || by !== user.uid) return;
    txn.update(ref, offerCleared());
  });
}

export async function takeTask(taskId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const myName = await myTradeName();
  const ref = doc(db, "tasks", taskId);
  const offerer = await runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new TradeError("notFound");
    const state = tradeStateOf(snap.id, snap.data());
    const offer = state.offer;
    if (!offer || offer.offeredBy === user.uid) throw new TradeError("noLongerOffered");
    txn.update(ref, { assignedTo: assigneesAfterTakeOver(state.assignedTo, offer.offeredBy, user.uid), ...offerCleared() });
    return offer;
  });
  let offererName = offerer.offeredByName;
  if (!offererName) {
    try {
      offererName = fullNameOf((await getDoc(doc(db, "users", offerer.offeredBy))).data() ?? null);
    } catch {
      offererName = "";
    }
  }
  try {
    await addDoc(collection(db, "task_comments"), {
      taskId,
      authorId: user.uid,
      authorName: myName,
      authorEmail: user.email ?? "",
      comment: `${myName} took this task from ${offererName}.`,
      createdAt: Timestamp.fromDate(new Date()),
      updatedAt: null,
      isEdited: false,
    });
  } catch {
    // The hand-over itself is done; the note is best effort, as in Flutter.
  }
}

export const tradeFailureOf = (e: unknown): TradeFailure => (e instanceof TradeError ? e.failure : "failed");

// ─── Decision history (DecisionHistoryCard) ────────────────────────────────

export function listenTaskDecisions(taskId: string, onEvents: (events: Decision[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "decision_audits", decisionDocId("task", taskId), "events"), orderBy("recorded_at", "desc"), limit(20)),
    (snap) =>
      onEvents(
        snap.docs.map((d) => {
          const data = d.data();
          const at = data.recorded_at ?? data.recordedAt;
          return {
            id: d.id,
            action: String(data.action ?? ""),
            actorUid: String(data.actor_uid ?? data.actorUid ?? ""),
            actorName: String(data.actor_name ?? data.actorName ?? ""),
            actorKind: String(data.actor_kind ?? data.actorKind ?? ""),
            at: at instanceof Timestamp ? at.toDate() : null,
            legacy: false,
          };
        }),
      ),
    () => onEvents([]),
  );
}

/** Details view names: users/{id}, then `uid ==`, then the e-mail as id, then `e-mail ==`; "Unknown User" otherwise. */
export async function loadDetailName(id: string): Promise<string> {
  const key = id.trim();
  if (!key) return "Unknown User";
  try {
    let data = await loadUserDoc(key);
    if (!data) {
      const byUid = await getDocs(query(collection(db, "users"), where("uid", "==", key), limit(1)));
      if (!byUid.empty) data = byUid.docs[0].data();
    }
    if (!data && key.includes("@")) {
      const lower = key.toLowerCase();
      const byEmailId = await getDoc(doc(db, "users", lower));
      if (byEmailId.exists()) data = byEmailId.data();
      else {
        const byEmail = await getDocs(query(collection(db, "users"), where("e-mail", "==", lower), limit(1)));
        if (!byEmail.empty) data = byEmail.docs[0].data();
      }
    }
    if (!data) return "Unknown User";
    return detailNameOf(key, data);
  } catch {
    return "Unknown User";
  }
}

