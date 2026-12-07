/**
 * The admin-only part of the Flutter `ClassRecordingsScreen`
 * (lib/features/recordings/screens/class_recordings_screen.dart): the
 * Teachers level an admin sees first, and the header, search hint and back
 * rules once that level exists. Everything below it (students, dates, shifts,
 * fragments, status, retention, play button) is the same screen every role
 * sees and lives in parentRecordings.ts.
 */

import {
  appSearchMatches,
  displayDate,
  headerSubtitle as baseSubtitle,
  headerTitle as baseTitle,
  searchHint as baseHint,
  teacherName,
  type Level,
  type ParentRecording,
  type People,
  type ShiftBucket,
} from "./parentRecordings.ts";

/** `_isAdminRole`, from the role the list call answered with. */
export const isAdminRole = (role: string | null | undefined) => role === "admin" || role === "super_admin";

/**
 * The role an admin's page asks the recording callables for: the Flutter
 * active role when it is an admin one (UserRoleService.getCurrentUserRole),
 * else "admin".
 */
export function adminActiveRole(activeRole: string | null | undefined) {
  const role = (activeRole ?? "").trim().toLowerCase();
  return role === "super_admin" || role === "admin" ? role : "admin";
}

/** `_teacherKeyForRecording`: the teacher id, else "name:<name>", else "unknown_teacher". */
export function teacherKey(r: ParentRecording) {
  const id = r.teacherId?.trim() ?? "";
  if (id) return id;
  const name = r.teacherName.trim();
  if (name) return `name:${name}`;
  return "unknown_teacher";
}

export type TeacherBucket = { key: string; name: string; recordings: ParentRecording[]; latestDate: Date | null; studentCount: number };

const compare = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

function latestDate(items: ParentRecording[]) {
  let latest: Date | null = null;
  for (const item of items) {
    const d = displayDate(item);
    if (d && (!latest || d > latest)) latest = d;
  }
  return latest;
}

function studentCount(items: ParentRecording[]) {
  const ids = new Set<string>();
  for (const r of items) for (const id of r.studentIds) if (id.trim()) ids.add(id);
  return ids.size;
}

/**
 * `_teacherBuckets`: one card per teacher (the name shown is the one worked out
 * for the last recording of that teacher), filtered by name, e-mail, phone and
 * id, newest first, undated last, then by lower-cased name.
 */
export function teacherBuckets(recordings: ParentRecording[], people: People, query: string): TeacherBucket[] {
  const grouped = new Map<string, ParentRecording[]>();
  const names = new Map<string, string>();
  for (const r of recordings) {
    const key = teacherKey(r);
    grouped.set(key, [...(grouped.get(key) ?? []), r]);
    names.set(key, teacherName(r, people));
  }
  let buckets = [...grouped.entries()].map(([key, items]) => ({
    key,
    name: names.get(key) ?? "Unknown Teacher",
    recordings: items,
    latestDate: latestDate(items),
    studentCount: studentCount(items),
  }));
  if (query.trim()) {
    buckets = buckets.filter((b) => {
      const person = people[b.key];
      return appSearchMatches({ query, names: [b.name], emails: [person?.email ?? ""], phones: [person?.phone ?? ""], ids: [b.key, person?.id ?? ""] });
    });
  }
  return buckets.sort((a, b) => {
    const ad = a.latestDate;
    const bd = b.latestDate;
    if (!ad && !bd) return compare(a.name.toLowerCase(), b.name.toLowerCase());
    if (!ad) return 1;
    if (!bd) return -1;
    const diff = bd.getTime() - ad.getTime();
    if (diff !== 0) return diff;
    return compare(a.name.toLowerCase(), b.name.toLowerCase());
  });
}

/** `_recordingsForSelectedTeacher`: every recording until a teacher is picked. */
export function recordingsForTeacher(recordings: ParentRecording[], key: string | null, showTeacherLevel: boolean) {
  if (!showTeacherLevel || key === null) return recordings;
  return recordings.filter((r) => teacherKey(r) === key);
}

export type AdminLevel = "teachers" | Level;

export type Selection = { teacherKey: string | null; studentId: string | null; dateKey: string | null; shiftKey: string | null };

/** `_buildCurrentLevel`'s order: fragments, shifts, dates, then teachers (admins) or students. */
export function adminLevelOf(sel: Selection, showTeacherLevel: boolean): AdminLevel {
  if (sel.shiftKey !== null) return "fragments";
  if (sel.dateKey !== null) return "shifts";
  if (sel.studentId !== null) return "dates";
  if (showTeacherLevel && sel.teacherKey === null) return "teachers";
  return "students";
}

/** `_canGoBack`. */
export function canGoBack(sel: Selection, showTeacherLevel: boolean) {
  if (showTeacherLevel) return sel.teacherKey !== null || sel.studentId !== null || sel.dateKey !== null || sel.shiftKey !== null;
  return sel.studentId !== null || sel.dateKey !== null || sel.shiftKey !== null;
}

/** `_goBackOneLevel`: clears the deepest choice only. */
export function backOneLevel(sel: Selection): Selection {
  if (sel.shiftKey !== null) return { ...sel, shiftKey: null };
  if (sel.dateKey !== null) return { ...sel, dateKey: null };
  if (sel.studentId !== null) return { ...sel, studentId: null };
  if (sel.teacherKey !== null) return { ...sel, teacherKey: null };
  return sel;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `_headerTitle`. */
export function adminHeaderTitle(level: AdminLevel, shift: ShiftBucket | null) {
  if (level === "teachers") return "Teachers";
  return baseTitle(level, shift);
}

/** `_headerSubtitle`. */
export function adminHeaderSubtitle(level: AdminLevel, counts: { teachers: number; students: number; dates: number; shifts: number }, shift: ShiftBucket | null) {
  if (level === "teachers") return plural(counts.teachers, "teacher");
  return baseSubtitle(level, counts, shift);
}

/** `_searchHint`. */
export function adminSearchHint(level: AdminLevel) {
  if (level === "teachers") return "Search teacher...";
  return baseHint(level);
}

/** A teacher card's second line: "N students · M recordings". */
export const teacherSubtitle = (b: TeacherBucket) => `${plural(b.studentCount, "student")} · ${plural(b.recordings.length, "recording")}`;
