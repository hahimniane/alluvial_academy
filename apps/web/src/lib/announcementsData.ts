import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import {
  parseAnnouncement,
  parseAnnouncementReply,
  parseMyFeedback,
  type Announcement,
  type AnnouncementReply,
  type AnnouncementRole,
  type MyAnnouncementFeedback,
  type ReactionKey,
} from "@/lib/announcements";

const FETCH_LIMIT = 20;

/**
 * Published announcements addressed to `role`, newest first. The audience and
 * status filters are what the Firestore rule checks, so the query is allowed.
 */
export async function fetchAnnouncements(role: AnnouncementRole): Promise<Announcement[]> {
  const snap = await getDocs(
    query(
      collection(db, "announcements"),
      where("audience", "array-contains", role),
      where("status", "==", "published"),
      orderBy("created_at", "desc"),
      limit(FETCH_LIMIT),
    ),
  );
  return snap.docs.map((entry) => parseAnnouncement(entry.id, entry.data())).filter((item): item is Announcement => item !== null);
}

/** Which of `ids` this user has already seen (users/{uid}/announcement_reads). */
export async function fetchSeenAnnouncementIds(uid: string, ids: string[]): Promise<Set<string>> {
  const seen = new Set<string>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const snap = await getDoc(doc(db, "users", uid, "announcement_reads", id));
        if (snap.exists()) seen.add(id);
      } catch {
        // Unknown counts as seen, so a failed read never repeats the pop-up.
        seen.add(id);
      }
    }),
  );
  return seen;
}

export async function markAnnouncementSeen(uid: string, id: string): Promise<void> {
  await setDoc(doc(db, "users", uid, "announcement_reads", id), { read_at: serverTimestamp() });
}

/** The signed-in user's own reactions and replies, by announcement id: one small read for the whole list. */
export async function fetchMyAnnouncementFeedback(uid: string): Promise<Map<string, MyAnnouncementFeedback>> {
  const snap = await getDocs(collection(db, "users", uid, "announcement_feedback"));
  return new Map(snap.docs.map((entry) => [entry.id, parseMyFeedback(entry.data())]));
}

const feedback = (payload: Record<string, unknown>) => httpsCallable(functions, "announcementFeedback")(payload);

/** Sets, moves or (with null) takes back the caller's reaction. The server keeps the totals. */
export async function sendAnnouncementReaction(announcementId: string, reaction: ReactionKey | null): Promise<void> {
  await feedback({ action: "react", announcementId, reaction });
}

export async function sendAnnouncementReply(announcementId: string, text: string): Promise<{ id: string; createdAt: Date }> {
  const result = await feedback({ action: "reply", announcementId, text });
  const data = (result.data ?? {}) as { replyId?: unknown; createdAtMs?: unknown };
  return { id: String(data.replyId ?? ""), createdAt: new Date(typeof data.createdAtMs === "number" ? data.createdAtMs : Date.now()) };
}

/** The writer's own reply, or any reply for an admin. */
export async function deleteAnnouncementReply(announcementId: string, replyId: string): Promise<void> {
  await feedback({ action: "deleteReply", announcementId, replyId });
}

/** Admins only: every reply to an announcement, oldest first. */
export async function fetchAnnouncementReplies(announcementId: string): Promise<AnnouncementReply[]> {
  const snap = await getDocs(query(collection(db, "announcements", announcementId, "replies"), orderBy("created_at", "asc"), limit(200)));
  return snap.docs.map((entry) => parseAnnouncementReply(entry.id, entry.data())).filter((item): item is AnnouncementReply => item !== null);
}
