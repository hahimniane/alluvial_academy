"use client";

/**
 * Firestore and callable reads behind the admin Classes page. Nothing here
 * writes. Ports of ShiftService.getAllShifts (the admin stream),
 * ClassRosterContactService.loadContacts and ClassVideoService.getRoomPresence.
 */

import { collection, doc, getDoc, getDocs, onSnapshot, query, where, type DocumentSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "@/lib/firebase";
import {
  classesFromDocs,
  contactDisplayName,
  contactPhone,
  contactStudentId,
  guardianIds,
  presenceErrorText,
  readPresenceAnswer,
  sortParents,
  type ClassShift,
  type ParentContact,
  type Presence,
  type StudentContact,
} from "@/lib/adminClasses";

/**
 * Every teaching shift, live, as ZoomScreen streams them for an admin: the
 * whole collection (in document order, which also decides the order of
 * classes that start at the same minute), parsed and sorted like Flutter.
 */
export function subscribeClasses(onData: (classes: ClassShift[]) => void, onError: (error: unknown) => void): () => void {
  return onSnapshot(
    collection(db, "teaching_shifts"),
    (snap) => onData(classesFromDocs(snap.docs.map((d) => ({ id: d.id, data: d.data() })))),
    onError,
  );
}

type Data = Record<string, unknown>;

async function loadParents(studentId: string, studentData: Data): Promise<{ parents: ParentContact[]; failed: boolean }> {
  const found = new Map<string, Data>();
  const unavailable: ParentContact[] = [];
  const ids = guardianIds(studentData);
  let failed = false;
  for (const id of ids) {
    try {
      const snap: DocumentSnapshot = await getDoc(doc(db, "users", id));
      found.set(id, (snap.data() as Data | undefined) ?? {});
    } catch {
      failed = true;
      unavailable.push({ id, name: id, phone: null });
    }
  }
  if (ids.length === 0) {
    for (const field of ["children_ids", "childrenIds"]) {
      try {
        const snap = await getDocs(query(collection(db, "users"), where(field, "array-contains", studentId)));
        for (const d of snap.docs) found.set(d.id, d.data());
      } catch {
        failed = true;
      }
    }
  }
  const parents: ParentContact[] = [...unavailable];
  for (const [id, data] of found) parents.push({ id, name: contactDisplayName(data, id), phone: contactPhone(data) });
  return { parents: sortParents(parents), failed };
}

/** ClassRosterContactService.loadContacts: each student with their parents' phones. */
export async function loadRosterContacts(studentIds: string[], studentNames: string[]): Promise<StudentContact[]> {
  const contacts: StudentContact[] = [];
  const count = Math.max(studentIds.length, studentNames.length);
  for (let i = 0; i < count; i++) {
    const accountId = i < studentIds.length ? studentIds[i].trim() : "";
    const fallbackName = i < studentNames.length ? studentNames[i].trim() : "";
    if (!accountId) {
      contacts.push({ accountId: "", studentId: "", name: fallbackName, parents: [], parentLookupFailed: false });
      continue;
    }
    try {
      const snap = await getDoc(doc(db, "users", accountId));
      const data = (snap.data() as Data | undefined) ?? {};
      const lookup = await loadParents(accountId, data);
      contacts.push({
        accountId,
        studentId: contactStudentId(data, accountId),
        name: contactDisplayName(data, fallbackName || accountId),
        parents: lookup.parents,
        parentLookupFailed: lookup.failed,
      });
    } catch {
      contacts.push({ accountId, studentId: accountId, name: fallbackName || accountId, parents: [], parentLookupFailed: true });
    }
  }
  return contacts;
}

/** getRealtimeKitRoomPresence, read as the Flutter row reads it. */
export async function loadPresence(shiftId: string): Promise<Presence> {
  if (!auth.currentUser) return { state: "error", message: "User not logged in" };
  try {
    const result = await httpsCallable(functions, "getRealtimeKitRoomPresence")({ shiftId });
    return readPresenceAnswer(result.data);
  } catch (error) {
    return { state: "error", message: presenceErrorText(error) };
  }
}
