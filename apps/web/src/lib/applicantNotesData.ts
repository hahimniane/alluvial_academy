import type { User } from "firebase/auth";
import {
  arrayUnion,
  collection,
  doc,
  documentId,
  getDocs,
  query,
  runTransaction,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { adminOptions } from "@/lib/adminSettings";
import { loadAdminProfile } from "@/lib/shifts";
import {
  buildAssignment,
  buildHistoryEntry,
  buildNote,
  removeNote,
  replaceNoteText,
  sortAssignable,
  type NotesCollection,
  type Person,
} from "@/lib/applicantNotes";

export type { NotesCollection };

/**
 * Firestore side of applicant notes and ownership. Every write is an update()
 * or a transaction — never set({merge:true}), which deep-merges and could
 * bring back a note that was removed.
 */

/** The signed-in admin, named the way notes and assignments show them. */
export async function loadCurrentAdmin(user: User): Promise<Person> {
  const profile = await loadAdminProfile(user);
  return { id: user.uid, name: profile.name };
}

/** Appends a note. A fresh id per note means arrayUnion can never fold two together. */
export async function addApplicantNote(target: NotesCollection, docId: string, author: Person, text: string) {
  const note = buildNote({ id: crypto.randomUUID(), text, author, createdAt: Timestamp.now() });
  await updateDoc(doc(db, target, docId), { admin_notes: arrayUnion(note) });
}

/** Replaces one note's text. Only its author may; the transaction re-checks on the stored copy. */
export async function editApplicantNote(
  target: NotesCollection,
  docId: string,
  noteId: string,
  editor: Person,
  text: string,
) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, target, docId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("This application no longer exists.");
    const next = replaceNoteText(snap.data().admin_notes, noteId, editor, text, Timestamp.now());
    tx.update(ref, { admin_notes: next });
  });
}

export async function deleteApplicantNote(target: NotesCollection, docId: string, noteId: string, uid: string) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, target, docId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("This application no longer exists.");
    tx.update(ref, { admin_notes: removeNote(snap.data().admin_notes, noteId, uid) });
  });
}

/**
 * Assigns (or, with `to` null, unassigns) every document behind one card in a
 * single batch, so a family class never ends up with two owners.
 */
export async function setApplicantAssignment(
  target: NotesCollection,
  docIds: string[],
  to: Person | null,
  by: Person,
) {
  if (docIds.length === 0) return;
  const at = Timestamp.now();
  const batch = writeBatch(db);
  const entry = buildHistoryEntry(to, by, at);
  const assigned = to ? buildAssignment(to, by, at) : null;
  for (const id of docIds) {
    batch.update(doc(db, target, id), {
      assigned_admin: assigned,
      assignment_history: arrayUnion(entry),
    });
  }
  await batch.commit();
}

/**
 * Everyone who can open this screen, loaded the way Admin Settings loads its
 * no-show recipients (plus super admins), with switched-off accounts left out.
 */
export async function loadAssignableAdmins(uid: string | null): Promise<Person[]> {
  const users = collection(db, "users");
  const snaps = await Promise.all([
    getDocs(query(users, where("user_type", "==", "admin"))),
    getDocs(query(users, where("user_type", "==", "super_admin"))),
    getDocs(query(users, where("secondary_roles", "array-contains", "admin"))),
    getDocs(query(users, where("is_admin_teacher", "==", true))),
  ]);
  return sortAssignable(adminOptions(snaps.map((s) => s.docs.map((d) => ({ id: d.id, data: d.data() })))), uid);
}

/** Fresh notes and ownership for some documents, after a write. */
export async function reloadNotesFields(target: NotesCollection, docIds: string[]) {
  const found = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < docIds.length; i += 30) {
    const chunk = docIds.slice(i, i + 30);
    const snap = await getDocs(query(collection(db, target), where(documentId(), "in", chunk)));
    for (const d of snap.docs) found.set(d.id, d.data() as Record<string, unknown>);
  }
  return found;
}
