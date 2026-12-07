"use client";

/**
 * Firestore reads and writes behind Admin → All Submissions. Same collections,
 * fields and callable as the Flutter screen (docs/migrations/admin-forms).
 */
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { buildFieldLayout, type FieldLayout } from "@/lib/formAnswerOrder";
import type { ReviewStatus } from "@/lib/formReview";
import {
  adminNoteUpdate,
  decisionNotificationPayload,
  deliveryFromResult,
  notificationAttemptUpdate,
  resolveFormTitle,
  reviewStatusUpdate,
  teacherFromUser,
  timestampMillis,
  toSubmission,
  type AdminPreferences,
  type DeliveryResult,
  type Submission,
  type TeacherInfo,
} from "@/lib/adminSubmissions";

type Data = Record<string, unknown>;

export const PAGE_SIZE = 500;

/** Every submission of a month, page by page (F-005). */
export async function fetchMonthSubmissions(yearMonth: string): Promise<Submission[]> {
  const out: Submission[] = [];
  let last: QueryDocumentSnapshot | null = null;
  for (;;) {
    const base = query(collection(db, "form_responses"), where("yearMonth", "==", yearMonth), orderBy("submittedAt", "desc"), limit(PAGE_SIZE));
    const snap: QuerySnapshot = await getDocs(last ? query(base, startAfter(last)) : base);
    out.push(...snap.docs.map((d) => toSubmission(d.id, d.data())));
    if (snap.docs.length < PAGE_SIZE) break;
    last = snap.docs[snap.docs.length - 1];
  }
  return out;
}

/**
 * Every submission, newest first, a page at a time; `onPage` gets each page as
 * it arrives. Stops early when `cancelled()` turns true.
 */
export async function fetchAllSubmissions(onPage: (page: Submission[]) => void, cancelled: () => boolean): Promise<void> {
  let last: QueryDocumentSnapshot | null = null;
  for (;;) {
    if (cancelled()) return;
    const base = query(collection(db, "form_responses"), orderBy("submittedAt", "desc"), limit(PAGE_SIZE));
    const snap: QuerySnapshot = await getDocs(last ? query(base, startAfter(last)) : base);
    if (cancelled()) return;
    onPage(snap.docs.map((d) => toSubmission(d.id, d.data())));
    if (snap.docs.length < PAGE_SIZE) return;
    last = snap.docs[snap.docs.length - 1];
  }
}

/** Teachers for the picker: `role == teacher` (as Flutter) plus `user_type == teacher`. */
export async function fetchTeachers(): Promise<Record<string, TeacherInfo>> {
  const users = collection(db, "users");
  const [byRole, byType] = await Promise.all([
    getDocs(query(users, where("role", "==", "teacher"))),
    getDocs(query(users, where("user_type", "==", "teacher"))).catch(() => null),
  ]);
  const out: Record<string, TeacherInfo> = {};
  for (const snap of [byRole, byType]) {
    for (const d of snap?.docs ?? []) out[d.id] = teacherFromUser(d.id, d.data());
  }
  return out;
}

export async function fetchUsers(ids: string[]): Promise<Record<string, TeacherInfo>> {
  const out: Record<string, TeacherInfo> = {};
  await Promise.all(
    ids.map(async (id) => {
      try {
        const snap = await getDoc(doc(db, "users", id));
        if (snap.exists()) out[id] = teacherFromUser(id, snap.data());
      } catch {
        // A user we may not read keeps the "Unknown" name.
      }
    }),
  );
  return out;
}

/** Titles for forms whose submissions carry none (F-008): form_templates, then the legacy form doc. */
export async function fetchFormTitles(toTry: Record<string, string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(
    Object.entries(toTry).map(async ([formId, templateDocId]) => {
      const [template, legacy] = await Promise.all([
        getDoc(doc(db, "form_templates", templateDocId)).catch(() => null),
        getDoc(doc(db, "form", formId)).catch(() => null),
      ]);
      const title = resolveFormTitle(template?.exists() ? template.data() : null, legacy?.exists() ? legacy.data() : null);
      if (title) out[formId] = title;
    }),
  );
  return out;
}

const layoutCache = new Map<string, Promise<FieldLayout>>();

async function layoutOf(collectionName: "form" | "form_templates", id: string): Promise<FieldLayout> {
  const key = `${collectionName}/${id}`;
  let pending = layoutCache.get(key);
  if (!pending) {
    pending = getDoc(doc(db, collectionName, id))
      .then((snap) => buildFieldLayout(snap.exists() ? snap.data().fields : null))
      .catch(() => ({ labels: {}, order: {} }));
    layoutCache.set(key, pending);
  }
  return pending;
}

/** Labels + question order for one submission: form/{formId}, then form_templates/{templateId}, then form_templates/{formId} (F-027). */
export async function loadSubmissionLayout(formId: string | null, templateId: string | null): Promise<FieldLayout> {
  const tries: Array<["form" | "form_templates", string]> = [];
  if (formId) tries.push(["form", formId]);
  if (templateId) tries.push(["form_templates", templateId]);
  if (formId) tries.push(["form_templates", formId]);
  for (const [name, id] of tries) {
    const layout = await layoutOf(name, id);
    if (Object.keys(layout.labels).length > 0) return layout;
  }
  return { labels: {}, order: {} };
}

/** Export labels per form: the docs' templates, then form_templates/{formId}, then form/{formId}, later ones winning. */
export async function loadExportLayout(formId: string, templateIds: string[]): Promise<FieldLayout> {
  const sources = await Promise.all([
    ...templateIds.map((id) => layoutOf("form_templates", id)),
    layoutOf("form_templates", formId),
    layoutOf("form", formId),
  ]);
  const labels: Record<string, string> = {};
  for (const source of sources) Object.assign(labels, source.labels);
  const ordered = [...sources].reverse().find((source) => Object.keys(source.order).length > 0);
  return { labels, order: ordered?.order ?? {} };
}

export type ShiftInfo = {
  studentNames: string[];
  subjectDisplayName: string;
  startMs: number;
  endMs: number;
  teacherName: string;
};

const shiftCache = new Map<string, Promise<ShiftInfo | null>>();

export function loadShift(id: string): Promise<ShiftInfo | null> {
  let pending = shiftCache.get(id);
  if (!pending) {
    pending = getDoc(doc(db, "teaching_shifts", id))
      .then((snap) => {
        if (!snap.exists()) return null;
        const data = snap.data();
        const startMs = timestampMillis(data.shift_start);
        const endMs = timestampMillis(data.shift_end);
        if (startMs === null || endMs === null) return null;
        return {
          studentNames: Array.isArray(data.student_names) ? data.student_names.map(String) : [],
          subjectDisplayName: typeof data.subject_display_name === "string" ? data.subject_display_name : "",
          startMs,
          endMs,
          teacherName: typeof data.teacher_name === "string" ? data.teacher_name : "",
        };
      })
      .catch(() => {
        shiftCache.delete(id);
        return null;
      });
    shiftCache.set(id, pending);
  }
  return pending;
}

export async function loadShifts(ids: Iterable<string>): Promise<Record<string, ShiftInfo>> {
  const unique = [...new Set(ids)].filter(Boolean);
  const out: Record<string, ShiftInfo> = {};
  await Promise.all(
    unique.map(async (id) => {
      const shift = await loadShift(id);
      if (shift) out[id] = shift;
    }),
  );
  return out;
}

const nameCache = new Map<string, Promise<string>>();

/** first_name + last_name, as the review panel shows reviewers. */
export function reviewerName(uid: string): Promise<string> {
  let pending = nameCache.get(uid);
  if (!pending) {
    pending = getDoc(doc(db, "users", uid))
      .then((snap) => {
        const data = (snap.data() ?? {}) as Data;
        return [data.first_name, data.last_name]
          .filter((part): part is string => typeof part === "string" && part.trim() !== "")
          .join(" ");
      })
      .catch(() => "");
    nameCache.set(uid, pending);
  }
  return pending;
}

export async function setReviewStatus(responseId: string, status: ReviewStatus, uid: string) {
  await updateDoc(doc(db, "form_responses", responseId), reviewStatusUpdate(status, uid, serverTimestamp(), deleteField()));
}

export async function saveAdminNote(responseId: string, note: string, uid: string) {
  await updateDoc(doc(db, "form_responses", responseId), adminNoteUpdate(note, uid, serverTimestamp(), deleteField()));
}

/** Tells the submitter about an accepted/rejected decision (F-031). */
export async function notifySubmitter(input: {
  responseId: string;
  data: Data;
  status: ReviewStatus;
  adminId: string | null;
  title: string;
  body: string;
}): Promise<DeliveryResult> {
  const payload = decisionNotificationPayload(input);
  if (!payload || !input.adminId) return "noTeacher";
  try {
    const result = await httpsCallable(functions, "sendAdminNotification")(payload);
    const delivery = deliveryFromResult(result.data);
    await updateDoc(
      doc(db, "form_responses", input.responseId),
      notificationAttemptUpdate(input.status, delivery === "pushed", input.adminId, serverTimestamp()),
    );
    return delivery;
  } catch {
    return "failed";
  }
}

export async function loadPreferences(uid: string): Promise<Data | null> {
  const snap = await getDoc(doc(db, "admin_preferences", uid));
  return snap.exists() ? snap.data() : null;
}

export async function savePreferences(uid: string, prefs: AdminPreferences) {
  await setDoc(
    doc(db, "admin_preferences", uid),
    {
      favoriteTeacherIds: prefs.favoriteTeacherIds,
      defaultViewMode: prefs.defaultViewMode,
      defaultShowAllMonths: prefs.defaultShowAllMonths,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}
