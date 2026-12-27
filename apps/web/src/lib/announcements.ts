/**
 * School announcements (Firestore `announcements`), shared by the teacher,
 * student and parent home pages. Pure helpers only, so they run under
 * node:test; Firestore reads live in announcementsData.ts.
 *
 * Mirrors lib/core/models/announcement.dart in the Flutter app.
 */
export const ANNOUNCEMENT_ROLES = ["teacher", "student", "parent", "admin"] as const;
export type AnnouncementRole = (typeof ANNOUNCEMENT_ROLES)[number];

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 2000;

/** One reaction per person. Keys are what the server stores; labels are English source text for t(). */
export const ANNOUNCEMENT_REACTIONS = [
  { key: "like", emoji: "👍", label: "Like" },
  { key: "love", emoji: "❤️", label: "Love" },
  { key: "dua", emoji: "🤲", label: "Dua" },
  { key: "celebrate", emoji: "🎉", label: "Celebrate" },
  { key: "clap", emoji: "👏", label: "Applause" },
] as const;
export type ReactionKey = (typeof ANNOUNCEMENT_REACTIONS)[number]["key"];
export type ReactionCounts = Record<ReactionKey, number>;

export const ANNOUNCEMENT_REPLY_MAX = 1000;
/** The most replies one person can send to one announcement. */
export const ANNOUNCEMENT_REPLIES_PER_PERSON = 10;

export type Announcement = {
  id: string;
  title: string;
  body: string;
  audience: AnnouncementRole[];
  pinned: boolean;
  expiresAt: Date | null;
  createdAt: Date | null;
  createdByName: string;
  status: "published" | "archived";
  reactionCounts: ReactionCounts;
  replyCount: number;
};

export function isReactionKey(value: unknown): value is ReactionKey {
  return ANNOUNCEMENT_REACTIONS.some((reaction) => reaction.key === value);
}

/** The totals stored on the announcement; anything missing or negative reads as zero. */
export function reactionCountsOf(value: unknown): ReactionCounts {
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const counts = {} as ReactionCounts;
  for (const { key } of ANNOUNCEMENT_REACTIONS) {
    const count = source[key];
    counts[key] = typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  }
  return counts;
}

function countOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** The totals after one person moves from `previous` to `next` (null is no reaction). */
export function countsAfterReaction(counts: ReactionCounts, previous: ReactionKey | null, next: ReactionKey | null): ReactionCounts {
  if (previous === next) return counts;
  const result = { ...counts };
  if (previous) result[previous] = Math.max(0, result[previous] - 1);
  if (next) result[next] += 1;
  return result;
}

export function totalReactions(counts: ReactionCounts): number {
  return ANNOUNCEMENT_REACTIONS.reduce((sum, { key }) => sum + counts[key], 0);
}

/** A person's own reaction and replies on one announcement (users/{uid}/announcement_feedback/{id}). */
export type MyAnnouncementReply = { id: string; text: string; createdAt: Date | null };
export type MyAnnouncementFeedback = { reaction: ReactionKey | null; replies: MyAnnouncementReply[] };

export const NO_FEEDBACK: MyAnnouncementFeedback = { reaction: null, replies: [] };

export function parseMyFeedback(data: Record<string, unknown>): MyAnnouncementFeedback {
  const replies = (Array.isArray(data.replies) ? data.replies : [])
    .map((entry) => {
      const item = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
      const id = text(item.id);
      const body = typeof item.text === "string" ? item.text.trim() : "";
      if (!id || !body) return null;
      return { id, text: body, createdAt: dateOf(item.created_at_ms) };
    })
    .filter((item): item is MyAnnouncementReply => item !== null);
  return { reaction: isReactionKey(data.reaction) ? data.reaction : null, replies };
}

/** A reply as an admin reads it (announcements/{id}/replies). */
export type AnnouncementReply = { id: string; uid: string; name: string; role: string; text: string; createdAt: Date | null };

export function parseAnnouncementReply(id: string, data: Record<string, unknown>): AnnouncementReply | null {
  const body = typeof data.text === "string" ? data.text.trim() : "";
  if (!body) return null;
  return { id, uid: text(data.uid), name: text(data.name) || "User", role: text(data.role), text: body, createdAt: dateOf(data.created_at) };
}

/** Why a reply cannot be sent yet, as English source text, or null when it can. */
export function replyProblem(body: string, sentSoFar: number): string | null {
  const trimmed = body.trim();
  if (!trimmed) return "Write a reply first.";
  if (trimmed.length > ANNOUNCEMENT_REPLY_MAX) return "A reply can be up to 1000 characters.";
  if (sentSoFar >= ANNOUNCEMENT_REPLIES_PER_PERSON) return "You can send up to 10 replies to one announcement.";
  return null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A Firestore Timestamp, a Date or epoch millis. */
function dateOf(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value);
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  }
  return null;
}

export function audienceOf(value: unknown): AnnouncementRole[] {
  if (!Array.isArray(value)) return [];
  const roles = new Set<AnnouncementRole>();
  for (const entry of value) {
    const role = text(entry).toLowerCase();
    if ((ANNOUNCEMENT_ROLES as readonly string[]).includes(role)) roles.add(role as AnnouncementRole);
  }
  return ANNOUNCEMENT_ROLES.filter((role) => roles.has(role));
}

/** A document as an Announcement, or null when it has no title. */
export function parseAnnouncement(id: string, data: Record<string, unknown>): Announcement | null {
  const title = text(data.title);
  if (!title) return null;
  return {
    id,
    title,
    body: typeof data.body === "string" ? data.body.trim() : "",
    audience: audienceOf(data.audience),
    pinned: data.pinned === true,
    expiresAt: dateOf(data.expires_at),
    createdAt: dateOf(data.created_at),
    createdByName: text(data.created_by_name),
    status: data.status === "published" ? "published" : "archived",
    reactionCounts: reactionCountsOf(data.reaction_counts),
    replyCount: countOf(data.reply_count),
  };
}

export function isActiveAnnouncement(item: Announcement, now: Date): boolean {
  if (item.status !== "published") return false;
  return !item.expiresAt || item.expiresAt.getTime() > now.getTime();
}

/** Published, unexpired, addressed to `role`; pinned first, then newest first. */
export function activeAnnouncements(items: Announcement[], role: AnnouncementRole, now: Date): Announcement[] {
  return items
    .filter((item) => isActiveAnnouncement(item, now) && item.audience.includes(role))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
    });
}

/** The pinned announcement to pop up: the newest pinned one not yet seen. */
export function nextUnseenPinned(active: Announcement[], seenIds: ReadonlySet<string>): Announcement | null {
  return active.find((item) => item.pinned && !seenIds.has(item.id)) ?? null;
}
