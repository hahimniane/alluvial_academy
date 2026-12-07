"use client";

import {
  addDoc,
  collection,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type Query,
  type QueryConstraint,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { parseAnnouncement, type Announcement } from "@/lib/announcements";
import {
  ACTION_CARD_LIMIT,
  ADMIN_ANNOUNCEMENTS_LIMIT,
  APPLICANTS_READ_LIMIT,
  LEADER_SHIFT_CATEGORIES,
  OVERDUE_TASKS_READ_LIMIT,
  announcementCreateFields,
  leaderMonthRange,
  leaderShiftFromDoc,
  leaderTimesheetFromDoc,
  summarizeLeaders,
  type LeaderShift,
  type LeaderSummary,
  type LeaderTimesheet,
} from "@/lib/adminHome";

type Data = Record<string, unknown>;
export type Rows = { state: "loading" } | { state: "error" } | { state: "ready"; rows: Data[] };

/** A live query, like the Flutter cards' StreamBuilder over `.snapshots()`. */
function listen(q: Query<DocumentData>, onRows: (rows: Rows) => void): Unsubscribe {
  return onSnapshot(
    q,
    (snap) => onRows({ state: "ready", rows: snap.docs.map((d) => d.data()) }),
    () => onRows({ state: "error" }),
  );
}

/** PendingTimesheetsCard: five pending timesheets, in Firestore's order. */
export function listenPendingTimesheets(onRows: (rows: Rows) => void): Unsubscribe {
  return listen(query(collection(db, "timesheet_entries"), where("status", "==", "pending"), limit(ACTION_CARD_LIMIT)), onRows);
}

/** OverdueTasksCard: twenty tasks due before the moment the card opened. */
export function listenOverdueTasks(now: Date, onRows: (rows: Rows) => void): Unsubscribe {
  return listen(query(collection(db, "tasks"), where("dueDate", "<", Timestamp.fromDate(now)), limit(OVERDUE_TASKS_READ_LIMIT)), onRows);
}

/** RecentSubmissionsCard: the five newest form responses. */
export function listenRecentSubmissions(onRows: (rows: Rows) => void): Unsubscribe {
  return listen(query(collection(db, "form_responses"), orderBy("submittedAt", "desc"), limit(ACTION_CARD_LIMIT)), onRows);
}

/** UpcomingShiftsCard: the next five classes from the moment the card opened. */
export function listenUpcomingShifts(now: Date, onRows: (rows: Rows) => void): Unsubscribe {
  return listen(
    query(collection(db, "teaching_shifts"), where("shift_start", ">=", Timestamp.fromDate(now)), orderBy("shift_start", "asc"), limit(ACTION_CARD_LIMIT)),
    onRows,
  );
}

/** ApplicantsToReviewCard: twenty pending student enrollments. */
export function listenPendingEnrollments(onRows: (rows: Rows) => void): Unsubscribe {
  return listen(query(collection(db, "enrollments"), where("metadata.status", "==", "pending"), limit(APPLICANTS_READ_LIMIT)), onRows);
}

/** ApplicantsToReviewCard: the twenty newest pending teacher applications. */
export function listenPendingTeacherApplications(onRows: (rows: Rows) => void): Unsubscribe {
  return listen(
    query(collection(db, "teacher_applications"), where("status", "==", "pending"), orderBy("submitted_at", "desc"), limit(APPLICANTS_READ_LIMIT)),
    onRows,
  );
}

/**
 * PublicWebsiteToolsCard: how many people are on the website's Team page.
 * An aggregate count (one read per thousand) rather than every document; a
 * refused read counts as 0, as in Flutter.
 */
export async function countTeamMembers(): Promise<number> {
  try {
    const snap = await getCountFromServer(collection(db, "public_site_cms_team"));
    return snap.data().count;
  } catch {
    return 0;
  }
}

// ─── Announcements ─────────────────────────────────────────────────────────

/** Every published announcement, newest first (AnnouncementService.fetchAllPublished). */
export async function fetchAllPublishedAnnouncements(): Promise<Announcement[]> {
  const snap = await getDocs(
    query(collection(db, "announcements"), where("status", "==", "published"), orderBy("created_at", "desc"), limit(ADMIN_ANNOUNCEMENTS_LIMIT)),
  );
  return snap.docs.map((d) => parseAnnouncement(d.id, d.data())).filter((item): item is Announcement => item !== null);
}

/** AnnouncementService.create: the same fields, with server timestamps. */
export async function createAnnouncement(input: Parameters<typeof announcementCreateFields>[0]): Promise<void> {
  const fields = announcementCreateFields(input);
  await addDoc(collection(db, "announcements"), {
    ...fields,
    expires_at: fields.expires_at ? Timestamp.fromDate(fields.expires_at) : null,
    created_at: serverTimestamp(),
  });
}

/** AnnouncementService.archive: soft-remove, recording who and when. */
export async function archiveAnnouncement(id: string, uid: string): Promise<void> {
  await updateDoc(doc(db, "announcements", id), { status: "archived", archived_at: serverTimestamp(), archived_by: uid });
}

// ─── Leader attendance ─────────────────────────────────────────────────────

const LIVE_SHIFTS = "teaching_shifts";
const ARCHIVED_SHIFTS = "teaching_shifts_archive";

/**
 * This month's leader duties from the live collection AND the archive (classes
 * move there 60 days after they end), merged by id — ShiftArchiveReader.inRange
 * with an exclusive end and the leader categories. Only non-teaching classes
 * are read (about a tenth of the month). A refused archive read keeps the live
 * rows on their own.
 */
async function monthLeaderShifts(start: Date, end: Date): Promise<{ id: string; data: Data }[]> {
  const range: QueryConstraint[] = [
    where("shift_category", "in", [...LEADER_SHIFT_CATEGORIES]),
    where("shift_start", ">=", Timestamp.fromDate(start)),
    where("shift_start", "<", Timestamp.fromDate(end)),
  ];
  const [live, archived] = await Promise.all([
    getDocs(query(collection(db, LIVE_SHIFTS), ...range)),
    getDocs(query(collection(db, ARCHIVED_SHIFTS), ...range)).catch(() => null),
  ]);
  const rows = live.docs.map((d) => ({ id: d.id, data: d.data() as Data }));
  const seen = new Set(rows.map((row) => row.id));
  for (const d of archived?.docs ?? []) {
    if (!seen.has(d.id)) {
      seen.add(d.id);
      rows.push({ id: d.id, data: d.data() as Data });
    }
  }
  return rows;
}

/** LeaderAttendanceService.loadMonthly: every leader's month so far and live state. */
export async function loadLeaderAttendance(now: Date = new Date()): Promise<LeaderSummary[]> {
  const { start, end } = leaderMonthRange(now);
  const shifts: LeaderShift[] = [];
  for (const row of await monthLeaderShifts(start, end)) {
    const shift = leaderShiftFromDoc(row.id, row.data);
    if (shift) shifts.push(shift);
  }
  const ids = shifts.map((shift) => shift.id);
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += 10) batches.push(ids.slice(index, index + 10));
  const snaps = await Promise.all(batches.map((batch) => getDocs(query(collection(db, "timesheet_entries"), where("shift_id", "in", batch)))));
  const timesheets: LeaderTimesheet[] = [];
  for (const snap of snaps) {
    for (const d of snap.docs) {
      const row = leaderTimesheetFromDoc(d.data());
      if (row) timesheets.push(row);
    }
  }
  return summarizeLeaders(shifts, timesheets, now);
}
