/**
 * Everything Class Presence reads and writes, as NoShowService and
 * PresenceReportService do it. Reads only from the shift, archive and session
 * collections; the only writes are the review fields on an alert's own
 * document and the reviewPresenceDrop callable.
 */
import { collection, deleteField, doc, documentId, getDoc, getDocs, limit, orderBy, query, serverTimestamp, Timestamp, updateDoc, where, type QuerySnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "@/lib/firebase";
import {
  ALERT_COLLECTION,
  MANUAL_COLLECTION,
  SESSION_COLLECTION,
  SHIFT_ARCHIVE_COLLECTION,
  SHIFT_COLLECTION,
  chunks,
  dedupeAndSortPeople,
  enrichReport,
  markReviewedUpdate,
  mergeReports,
  overviewFrom,
  overviewPayload,
  personFromDoc,
  reportFromAlert,
  reportFromManual,
  reviewDropPayload,
  reviewerIdentity,
  sessionShiftId,
  shiftIdsOf,
  shiftMetaFromMap,
  type NoShowReport,
  type Period,
  type Person,
  type ReviewDraft,
  type ShiftMeta,
  type TeacherReport,
} from "@/lib/adminNoShow";

type Data = Record<string, unknown>;

/** fetchReports(enrich: false): the newest of each collection, merged and capped. */
export async function fetchLatestReports(cap: number): Promise<NoShowReport[]> {
  const [manual, alerts] = await Promise.all([
    getDocs(query(collection(db, MANUAL_COLLECTION), orderBy("createdAt", "desc"), limit(cap))),
    getDocs(query(collection(db, ALERT_COLLECTION), orderBy("first_detected_at", "desc"), limit(cap))),
  ]);
  return mergeReports(
    manual.docs.map((d) => reportFromManual(d.id, d.data())),
    alerts.docs.map((d) => reportFromAlert(d.id, d.data())),
    cap,
  );
}

/** fetchReportsBetween: a whole month, uncapped. */
export async function fetchReportsBetween(start: Date, end: Date): Promise<NoShowReport[]> {
  const from = Timestamp.fromDate(start);
  const to = Timestamp.fromDate(end);
  const [manual, alerts] = await Promise.all([
    getDocs(query(collection(db, MANUAL_COLLECTION), where("createdAt", ">=", from), where("createdAt", "<", to))),
    getDocs(query(collection(db, ALERT_COLLECTION), where("first_detected_at", ">=", from), where("first_detected_at", "<", to))),
  ]);
  return mergeReports(
    manual.docs.map((d) => reportFromManual(d.id, d.data())),
    alerts.docs.map((d) => reportFromAlert(d.id, d.data())),
  );
}

async function fetchShiftMeta(ids: string[]): Promise<Map<string, ShiftMeta>> {
  const result = new Map<string, ShiftMeta>();
  const snaps = await Promise.all(chunks(ids, 10).map((chunk) => getDocs(query(collection(db, SHIFT_COLLECTION), where(documentId(), "in", chunk)))));
  for (const snap of snaps) for (const d of snap.docs) result.set(d.id, shiftMetaFromMap(d.data()));
  // Classes older than sixty days have moved to the archive.
  const missing = ids.filter((id) => !result.has(id));
  if (missing.length) {
    try {
      const archived = await Promise.all(chunks(missing, 10).map((chunk) => getDocs(query(collection(db, SHIFT_ARCHIVE_COLLECTION), where(documentId(), "in", chunk)))));
      for (const snap of archived) for (const d of snap.docs) result.set(d.id, shiftMetaFromMap(d.data()));
    } catch {
      // Only administrators may read the archive; the alert still shows.
    }
  }
  return result;
}

async function fetchSessions(ids: string[]): Promise<Map<string, Data[]>> {
  const result = new Map<string, Data[]>();
  const snaps = await Promise.all(chunks(ids, 10).map((chunk) => getDocs(query(collection(db, SESSION_COLLECTION), where("shift_id", "in", chunk)))));
  for (const snap of snaps) {
    for (const d of snap.docs) {
      const data = d.data();
      const shiftId = sessionShiftId(data);
      if (!shiftId) continue;
      const list = result.get(shiftId);
      if (list) list.push(data);
      else result.set(shiftId, [data]);
    }
  }
  return result;
}

/** NoShowService.enrichReports. */
export async function enrichReports(reports: NoShowReport[]): Promise<NoShowReport[]> {
  const ids = shiftIdsOf(reports);
  if (!ids.length) return reports;
  const [meta, sessions] = await Promise.all([fetchShiftMeta(ids), fetchSessions(ids)]);
  const now = new Date();
  return reports.map((r) => enrichReport(r, meta.get(r.shiftId), sessions.get(r.shiftId) ?? [], now));
}

const toPeople = (snap: QuerySnapshot) => snap.docs.map((d) => personFromDoc(d.id, d.data() as Data));

/** NoShowService._fetchAvailablePeople: active by role (or everyone with it), plus secondary roles. */
export async function fetchPeople(role: string): Promise<Person[]> {
  const lists: Person[][] = [];
  const users = collection(db, "users");
  try {
    const primary = toPeople(await getDocs(query(users, where("user_type", "==", role), where("is_active", "==", true))));
    lists.push(primary);
    if (!primary.length) lists.push(toPeople(await getDocs(query(users, where("user_type", "==", role)))));
  } catch {
    try {
      lists.push(toPeople(await getDocs(query(users, where("user_type", "==", role)))));
    } catch {}
  }
  try {
    lists.push(toPeople(await getDocs(query(users, where("secondary_roles", "array-contains", role), where("is_active", "==", true)))));
  } catch {
    try {
      lists.push(toPeople(await getDocs(query(users, where("secondary_roles", "array-contains", role)))));
    } catch {}
  }
  return dedupeAndSortPeople(lists);
}

/** NoShowService.fetchAvailableStaff: teachers and admins, who teach too. */
export async function fetchStaff(): Promise<Person[]> {
  const [teachers, admins] = await Promise.all([fetchPeople("teacher"), fetchPeople("admin")]);
  return dedupeAndSortPeople([teachers, admins]);
}

/** NoShowService.markReviewed: the review written to whichever collection raised the alert. */
export async function markReviewed(report: NoShowReport, draft: ReviewDraft) {
  const user = auth.currentUser;
  const uid = user?.uid ?? null;
  let userData: Data | null = null;
  if (user) {
    try {
      const snap = await getDoc(doc(db, "users", user.uid));
      userData = snap.exists() ? (snap.data() as Data) : null;
    } catch {}
  }
  const reviewer = user ? reviewerIdentity({ uid: user.uid, email: user.email, displayName: user.displayName }, userData) : { name: null, email: null };
  const update = markReviewedUpdate(uid, reviewer, draft, { serverTimestamp, deleteField });
  await updateDoc(doc(db, report.sourceCollection, report.id), update);
  return { uid, reviewer, reviewedAt: new Date() };
}

/** PresenceReportService.overview: any failure reads as nobody, as in Flutter. */
export async function fetchOverview(period: Period, start: Date): Promise<TeacherReport[]> {
  try {
    const result = await httpsCallable(functions, "getPresenceOverview")(overviewPayload(period, start));
    return overviewFrom(result.data);
  } catch {
    return [];
  }
}

/** PresenceReportService.review: throws on refusal so a failure is never shown as saved. */
export async function reviewDrop(shiftId: string, draft: ReviewDraft): Promise<string> {
  const reviewerName = (auth.currentUser?.displayName ?? "").trim();
  await httpsCallable(functions, "reviewPresenceDrop")(reviewDropPayload(shiftId, reviewerName, draft));
  return reviewerName;
}

/** Clipboard.setData, with the old copy command when the async clipboard is refused. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {}
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

/** The message Flutter puts in its red snackbar: the error as text. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
