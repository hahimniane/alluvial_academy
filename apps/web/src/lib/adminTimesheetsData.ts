"use client";

/**
 * Firestore reads and writes for the admin Timesheet Review page. The logic
 * (what a row shows, what each action writes) lives in adminTimesheets.ts;
 * this file only moves documents.
 */
import {
  collection,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  AUDIT_COLLECTION,
  REJECT_BATCH_SIZE,
  SHIFT_ARCHIVE_COLLECTION,
  SHIFT_COLLECTION,
  TIMESHEET_COLLECTION,
  USERS_COLLECTION,
  auditHoursText,
  buildTimesheetRows,
  rejectionFor,
  shiftIdsToRead,
  teacherIdsToRead,
  type Sentinels,
  type StatusFilter,
  type TimesheetDoc,
  type TimesheetRow,
} from "@/lib/adminTimesheets";

type Data = Record<string, unknown>;

export const SENTINELS: Sentinels = { serverTimestamp, deleteField };

const chunks = <T,>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** Documents by id from one collection; ids with no document are left out. */
async function docsById(collectionName: string, ids: readonly string[]): Promise<Map<string, Data>> {
  const found = new Map<string, Data>();
  const snaps = await Promise.all(chunks(ids, 30).map((chunk) => getDocs(query(collection(db, collectionName), where(documentId(), "in", chunk)))));
  for (const snap of snaps) for (const d of snap.docs) found.set(d.id, d.data());
  return found;
}

/**
 * The query behind the list: every timesheet, or one status (the status chips
 * re-query the server, as in Flutter).
 */
function timesheetQuery(status: StatusFilter): Query<DocumentData> {
  const base = collection(db, TIMESHEET_COLLECTION);
  return status === "All" ? query(base) : query(base, where("status", "==", status.toLowerCase()));
}

/**
 * Live rows for a status. Teacher and shift documents are read once per
 * subscription and reused while it lasts. Shifts come from the live
 * collection and, for classes older than 60 days, the archive.
 */
export function listenTimesheetRows(status: StatusFilter, onRows: (rows: TimesheetRow[]) => void, onError: (error: unknown) => void): () => void {
  const users = new Map<string, Data | null>();
  const shifts = new Map<string, Data | null>();
  let latest = 0;
  let stopped = false;

  const process = async (docs: TimesheetDoc[], seq: number) => {
    const missingUsers = teacherIdsToRead(docs).filter((id) => !users.has(id));
    if (missingUsers.length) {
      const found = await docsById(USERS_COLLECTION, missingUsers);
      for (const id of missingUsers) users.set(id, found.get(id) ?? null);
    }
    const missingShifts = shiftIdsToRead(docs, users).filter((id) => !shifts.has(id));
    if (missingShifts.length) {
      const live = await docsById(SHIFT_COLLECTION, missingShifts);
      const notLive = missingShifts.filter((id) => !live.has(id));
      let archived = new Map<string, Data>();
      if (notLive.length) {
        try {
          archived = await docsById(SHIFT_ARCHIVE_COLLECTION, notLive);
        } catch {
          // Only administrators may read the archive; the row still shows.
        }
      }
      for (const id of missingShifts) shifts.set(id, live.get(id) ?? archived.get(id) ?? null);
    }
    if (stopped || seq !== latest) return;
    onRows(buildTimesheetRows(docs, users, shifts));
  };

  const stop = onSnapshot(
    timesheetQuery(status),
    (snap) => {
      const seq = ++latest;
      const docs = snap.docs.map((d) => ({ id: d.id, data: d.data() as Data }));
      process(docs, seq).catch((error) => {
        if (!stopped && seq === latest) onError(error);
      });
    },
    (error) => {
      if (!stopped) onError(error);
    },
  );
  return () => {
    stopped = true;
    stop();
  };
}

/** The grid's "Audit hours (month)" value for one teacher and month. */
export async function fetchAuditMonthHours(teacherId: string, yearMonth: string): Promise<string> {
  try {
    const snap = await getDoc(doc(db, AUDIT_COLLECTION, `${teacherId}_${yearMonth}`));
    return auditHoursText(snap.exists() ? snap.data() : null);
  } catch {
    return "—";
  }
}

export const updateTimesheet = (id: string, data: Data) => updateDoc(doc(db, TIMESHEET_COLLECTION, id), data);

/** A bulk approve, committed as one batch (as Flutter does). */
export async function commitTimesheetUpdates(updates: readonly { id: string; data: Data }[]): Promise<void> {
  const batch = writeBatch(db);
  for (const u of updates) batch.update(doc(db, TIMESHEET_COLLECTION, u.id), u.data);
  await batch.commit();
}

/**
 * Rejects documents with one reason. Each document is read just before the
 * write: a stored teacher edit is declined (restored), anything else is
 * rejected. Committed every 400 writes.
 */
export async function rejectTimesheets(rows: readonly TimesheetRow[], reason: string): Promise<void> {
  let batch = writeBatch(db);
  let ops = 0;
  for (const row of rows) {
    if (!row.documentId) continue;
    const ref = doc(db, TIMESHEET_COLLECTION, row.documentId);
    const snap = await getDoc(ref);
    batch.update(ref, rejectionFor(snap.exists() ? snap.data() : null, reason, SENTINELS).update);
    ops++;
    if (ops >= REJECT_BATCH_SIZE) {
      await batch.commit();
      batch = writeBatch(db);
      ops = 0;
    }
  }
  if (ops > 0) await batch.commit();
}

/** Rejects one document; says whether it was a teacher edit that got declined. */
export async function rejectTimesheet(row: TimesheetRow, reason: string): Promise<{ editDeclined: boolean }> {
  const ref = doc(db, TIMESHEET_COLLECTION, row.documentId);
  const snap = await getDoc(ref);
  const { update, editDeclined } = rejectionFor(snap.exists() ? snap.data() : null, reason, SENTINELS);
  await updateDoc(ref, update);
  return { editDeclined };
}
