import { collection, getDocs, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { parsePauseRequest, type PauseRequest } from "@/lib/pauseRequests";

const COLLECTION = "class_pause_requests";

const newestFirst = (a: PauseRequest, b: PauseRequest) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);

/** Asks an admin to pause these classes. The server checks each one is the caller's and still ahead. */
export async function requestClassPause(input: { shiftIds: string[]; reasonCategory: string; notes: string }): Promise<string> {
  const result = await httpsCallable(functions, "requestClassPause")(input);
  return String(((result.data ?? {}) as { requestId?: unknown }).requestId ?? "");
}

/** A teacher's own requests (the rules only show a teacher their own). */
export async function loadTeacherPauseRequests(uid: string): Promise<PauseRequest[]> {
  const snap = await getDocs(query(collection(db, COLLECTION), where("teacher_id", "==", uid)));
  return snap.docs.map((d) => parsePauseRequest(d.id, d.data() as Record<string, unknown>)).sort(newestFirst);
}

/** For admins: the requests still waiting and the approved ones. */
export async function loadPauseRequestsForReview(): Promise<{ pending: PauseRequest[]; approved: PauseRequest[] }> {
  const [pending, approved] = await Promise.all(
    ["pending", "approved"].map((status) => getDocs(query(collection(db, COLLECTION), where("status", "==", status)))),
  );
  const rows = (snap: typeof pending) => snap.docs.map((d) => parsePauseRequest(d.id, d.data() as Record<string, unknown>));
  return {
    pending: rows(pending).sort((a, b) => (a.classes[0]?.start?.getTime() ?? 0) - (b.classes[0]?.start?.getTime() ?? 0)),
    approved: rows(approved).sort(newestFirst),
  };
}

export type PauseReview =
  | { requestId: string; decision: "approve" | "resume" | "withdraw" }
  | { requestId: string; decision: "decline"; reason: string };

export type PauseReviewResult = { pausedShiftIds: string[]; skipped: number; resumedShiftIds: string[] };

/** approve / decline / resume are admin-only; withdraw is for the teacher who asked. */
export async function reviewPauseRequest(review: PauseReview): Promise<PauseReviewResult> {
  const result = await httpsCallable(functions, "reviewClassPauseRequest")(review);
  const data = (result.data ?? {}) as { pausedShiftIds?: unknown; skipped?: unknown; resumedShiftIds?: unknown };
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  return {
    pausedShiftIds: ids(data.pausedShiftIds),
    skipped: Array.isArray(data.skipped) ? data.skipped.length : 0,
    resumedShiftIds: ids(data.resumedShiftIds),
  };
}
