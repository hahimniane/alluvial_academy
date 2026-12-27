import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeAnnouncements,
  audienceOf,
  countsAfterReaction,
  isActiveAnnouncement,
  nextUnseenPinned,
  parseAnnouncement,
  parseAnnouncementReply,
  parseMyFeedback,
  reactionCountsOf,
  replyProblem,
  totalReactions,
  type Announcement,
} from "../announcements.ts";

const NOW = new Date("2026-11-26T12:00:00Z");
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000);
const ts = (date: Date) => ({ toDate: () => date });

function item(id: string, extra: Partial<Announcement> = {}): Announcement {
  return {
    id,
    title: `Title ${id}`,
    body: "",
    audience: ["teacher", "student", "parent", "admin"],
    pinned: false,
    expiresAt: null,
    createdAt: day(-1),
    createdByName: "",
    status: "published",
    reactionCounts: reactionCountsOf(null),
    replyCount: 0,
    ...extra,
  };
}

test("parses a document, keeping line breaks in the body", () => {
  const parsed = parseAnnouncement("a1", {
    title: "  Bayana update ",
    body: "Line one\nLine two\n",
    audience: ["Parent", "teacher", "circle_member", "parent"],
    pinned: true,
    expires_at: ts(day(3)),
    created_at: ts(day(-2)),
    created_by_name: "Office",
    status: "published",
  });
  assert.ok(parsed);
  assert.equal(parsed.title, "Bayana update");
  assert.equal(parsed.body, "Line one\nLine two");
  assert.deepEqual(parsed.audience, ["teacher", "parent"]);
  assert.equal(parsed.pinned, true);
  assert.equal(parsed.expiresAt?.getTime(), day(3).getTime());
  assert.equal(parsed.createdByName, "Office");
});

test("drops a document without a title and treats unknown status as archived", () => {
  assert.equal(parseAnnouncement("x", { body: "no title" }), null);
  assert.equal(parseAnnouncement("y", { title: "t", status: "draft" })?.status, "archived");
  assert.deepEqual(audienceOf("teacher"), []);
});

test("expired and archived announcements are not active", () => {
  assert.equal(isActiveAnnouncement(item("open"), NOW), true);
  assert.equal(isActiveAnnouncement(item("future", { expiresAt: day(1) }), NOW), true);
  assert.equal(isActiveAnnouncement(item("past", { expiresAt: day(-1) }), NOW), false);
  assert.equal(isActiveAnnouncement(item("now", { expiresAt: NOW }), NOW), false);
  assert.equal(isActiveAnnouncement(item("gone", { status: "archived" }), NOW), false);
});

test("lists pinned first, then newest first, for the given role only", () => {
  const list = activeAnnouncements(
    [
      item("old", { createdAt: day(-5) }),
      item("new", { createdAt: day(-1) }),
      item("pinnedOld", { pinned: true, createdAt: day(-9) }),
      item("pinnedNew", { pinned: true, createdAt: day(-3) }),
      item("parentsOnly", { audience: ["parent"], createdAt: day(0) }),
      item("expired", { expiresAt: day(-1) }),
      item("undated", { createdAt: null }),
    ],
    "teacher",
    NOW,
  );
  assert.deepEqual(
    list.map((entry) => entry.id),
    ["pinnedNew", "pinnedOld", "new", "old", "undated"],
  );
});

test("pops up the newest unseen pinned announcement", () => {
  const list = activeAnnouncements(
    [item("plain"), item("p1", { pinned: true, createdAt: day(-4) }), item("p2", { pinned: true, createdAt: day(-2) })],
    "student",
    NOW,
  );
  assert.equal(nextUnseenPinned(list, new Set())?.id, "p2");
  assert.equal(nextUnseenPinned(list, new Set(["p2"]))?.id, "p1");
  assert.equal(nextUnseenPinned(list, new Set(["p1", "p2"])), null);
});

test("reaction totals read from the announcement; missing, negative or unknown values are zero", () => {
  const parsed = parseAnnouncement("a1", { title: "T", status: "published", reaction_counts: { like: 3, love: -1, dua: "2", angry: 9, clap: 1.9 }, reply_count: 4 });
  assert.deepEqual(parsed?.reactionCounts, { like: 3, love: 0, dua: 0, celebrate: 0, clap: 1 });
  assert.equal(parsed?.replyCount, 4);
  assert.equal(totalReactions(parsed!.reactionCounts), 4);
  const bare = parseAnnouncement("a2", { title: "T" });
  assert.equal(totalReactions(bare!.reactionCounts), 0);
  assert.equal(bare?.replyCount, 0);
});

test("one person's reaction moves, is taken back, and never drives a total below zero", () => {
  const start = reactionCountsOf({ like: 2 });
  const liked = countsAfterReaction(start, null, "like");
  assert.equal(liked.like, 3);
  const moved = countsAfterReaction(liked, "like", "dua");
  assert.deepEqual([moved.like, moved.dua], [2, 1]);
  const none = countsAfterReaction(moved, "dua", null);
  assert.deepEqual([none.like, none.dua], [2, 0]);
  assert.equal(countsAfterReaction(none, "dua", null).dua, 0);
  assert.equal(countsAfterReaction(start, "like", "like"), start);
  assert.equal(start.like, 2);
});

test("a person's own feedback keeps a known reaction and well-formed replies only", () => {
  const mine = parseMyFeedback({
    reaction: "celebrate",
    replies: [{ id: "r1", text: " Thank you ", created_at_ms: Date.UTC(2026, 10, 26) }, { id: "", text: "no id" }, { id: "r3", text: "  " }, "junk"],
  });
  assert.equal(mine.reaction, "celebrate");
  assert.deepEqual(mine.replies.map((reply) => [reply.id, reply.text]), [["r1", "Thank you"]]);
  assert.equal(mine.replies[0].createdAt?.toISOString(), "2026-11-26T00:00:00.000Z");
  assert.deepEqual(parseMyFeedback({ reaction: "angry" }), { reaction: null, replies: [] });
});

test("an admin reads a reply with who wrote it; an empty one is dropped", () => {
  const reply = parseAnnouncementReply("r1", { uid: "u1", name: "", role: "parent", text: "Noted", created_at: ts(day(-1)) });
  assert.deepEqual([reply?.name, reply?.role, reply?.text], ["User", "parent", "Noted"]);
  assert.equal(parseAnnouncementReply("r2", { uid: "u1", text: "   " }), null);
});

test("a reply needs text, fits the limit and stops at ten per person", () => {
  assert.equal(replyProblem("  ", 0), "Write a reply first.");
  assert.equal(replyProblem("x".repeat(1001), 0), "A reply can be up to 1000 characters.");
  assert.equal(replyProblem("Thanks", 10), "You can send up to 10 replies to one announcement.");
  assert.equal(replyProblem("Thanks", 9), null);
});
