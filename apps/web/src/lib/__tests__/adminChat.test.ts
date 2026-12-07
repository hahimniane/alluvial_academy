import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMemberCandidates,
  buildInboxRow,
  buildOwnRow,
  canDeleteForEveryone,
  contactMatches,
  countsUnreadIn,
  deletePayload,
  downscaledSize,
  fallbackSupportUser,
  fileSizeText,
  firstVisible,
  forwardMetadata,
  groupContacts,
  groupInfoUpdate,
  groupParticipants,
  inboxMemberId,
  inboxSummary,
  includeInSupportInbox,
  isGroupAdmin,
  isIncomingFor,
  isOtherAdminMessage,
  lastExtension,
  locationPayload,
  mayCreateGroup,
  memberName,
  mentionQuery,
  messageActions,
  messagePayload,
  newChatDoc,
  newGroupDoc,
  pickedImageName,
  removeRefusal,
  replyMetadata,
  resolveChatId,
  rowMatches,
  senderNameFor,
  sortByTime,
  sortMembers,
  storedVisibleLast,
  successorAdmin,
  supportChatIdFor,
  supportMemberId,
  systemPayload,
  taughtStudentIds,
  uploadPlan,
  userDisplayName,
  voiceDuration,
  voiceMime,
  type GroupMember,
} from "../adminChat.ts";
import { parseMessage, personFromDoc } from "../parentChat.ts";

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const NOW = new Date("2026-03-10T12:00:00Z");
const msg = (id: string, data: Record<string, unknown>) => parseMessage(id, { timestamp: ts("2026-03-10T11:00:00Z"), ...data });

test("support member id comes from either end of the thread id", () => {
  assert.equal(supportMemberId("m1_admin_support"), "m1");
  assert.equal(supportMemberId("admin_support_zz9"), "zz9");
  assert.equal(supportMemberId("admin_support"), null);
  assert.equal(supportMemberId("a_b"), null);
  assert.equal(supportChatIdFor("m1"), "admin_support_m1");
  assert.equal(supportChatIdFor("zz9"), "admin_support_zz9");
  assert.equal(supportChatIdFor("Abc"), "Abc_admin_support");
});

test("shared thread: staff only read the member, the member reads everything else", () => {
  const chat = "admin_support_m1";
  assert.equal(isIncomingFor(chat, "m1", "adminA"), true);
  assert.equal(isIncomingFor(chat, "adminB", "adminA"), false, "another admin's reply is not waiting on me");
  assert.equal(isIncomingFor(chat, "adminA", "m1"), true);
  assert.equal(isIncomingFor(chat, "m1", "m1"), false);
  assert.equal(isIncomingFor("a_b", "b", "a"), true);
  assert.equal(isIncomingFor("a_b", "a", "a"), false);
  assert.equal(isIncomingFor("groupX", "system", "a"), true);
});

test("unread in a support thread ignores other admins and hidden messages", () => {
  const chat = "admin_support_m1";
  assert.equal(countsUnreadIn(chat, msg("1", { sender_id: "m1", is_read: false }), "adminA"), true);
  assert.equal(countsUnreadIn(chat, msg("2", { sender_id: "adminB", is_read: false }), "adminA"), false);
  assert.equal(countsUnreadIn(chat, msg("3", { sender_id: "m1", is_read: true }), "adminA"), false);
  assert.equal(countsUnreadIn(chat, msg("4", { sender_id: "m1", is_read: false, deleted_for_users: { adminA: true } }), "adminA"), false);
});

test("support inbox lists threads with no message yet", () => {
  assert.equal(includeInSupportInbox({ chat_type: "admin_support" }), true);
  assert.equal(includeInSupportInbox({ last_message: { content: "x" } }), true);
  assert.equal(includeInSupportInbox({ chat_type: "individual" }), false);
  assert.equal(includeInSupportInbox({ last_message: "x" }), false);
});

test("visible last message: stored unless hidden, else first unhidden", () => {
  assert.equal(storedVisibleLast({ last_message: { content: "hi", sender_id: "a" } }, "u")?.content, "hi");
  assert.equal(storedVisibleLast({ last_message: { content: "hi", deleted_for_users: { u: true } } }, "u"), null);
  const list = [msg("1", { content: "a", deleted_for_users: { u: true } }), msg("2", { content: "b" })];
  assert.equal(firstVisible(list, "u")?.content, "b");
  assert.equal(firstVisible([], "u"), null);
});

test("own rows: group, admin's own support thread, direct, and skipped cases", () => {
  const last = msg("x", { sender_id: "o", content: "hello" });
  const group = buildOwnRow({ id: "g1", data: { chat_type: "group", participants: ["u", "o"], created_by: "u" } }, "u", { unread: 2, lastVisible: last }, null, NOW);
  assert.equal(group?.kind, "group");
  assert.equal(group?.name, "Unnamed Group");
  assert.equal(group?.email, "Group chat");
  assert.equal(group?.key, "g1");
  assert.equal(group?.unread, 2);
  const support = buildOwnRow({ id: "admin_support_u", data: { participants: ["u", "admin_support"] } }, "u", { unread: 0, lastVisible: last }, null, NOW);
  assert.equal(support?.key, "admin_support");
  assert.equal(support?.name, "Admin Support");
  assert.equal(support?.email, "Message the school administrators");
  const direct = buildOwnRow({ id: "o_u", data: { participants: ["u", "o"] } }, "u", { unread: 1, lastVisible: last }, { id: "o", data: { first_name: "Ada", last_name: "Test", user_type: "teacher" } }, NOW);
  assert.equal(direct?.key, "o");
  assert.equal(direct?.chatId, "o_u");
  assert.equal(direct?.name, "Ada Test");
  assert.equal(buildOwnRow({ id: "o_u", data: { participants: ["u", "o"] } }, "u", { unread: 0, lastVisible: last }, null, NOW), null, "no user doc, no row");
  assert.equal(buildOwnRow({ id: "g1", data: { chat_type: "group", participants: ["u"] } }, "u", { unread: 0, lastVisible: null }, null, NOW), null);
});

test("inbox rows: member info, chat id key, created_at when empty, fallback name", () => {
  const chat = { id: "admin_support_m1234567890xyz", data: { participants: ["m1234567890xyz", "admin_support"], chat_type: "admin_support", created_at: ts("2026-03-01T00:00:00Z") } };
  assert.equal(inboxMemberId(chat.data), "m1234567890xyz");
  const row = buildInboxRow(chat, "adminA", null, { unread: 0, lastVisible: null }, NOW);
  assert.equal(row?.key, chat.id);
  assert.equal(row?.name, "User m123456789…");
  assert.equal(row?.time?.toISOString(), "2026-03-01T00:00:00.000Z");
  assert.equal(row?.preview, "");
  const deleted = msg("d", { deleted_for_everyone: true, deleted_by: "adminA" });
  const withMember = buildInboxRow(chat, "adminA", { first_name: "Sam", last_name: "Pupil", user_type: "student" }, { unread: 3, lastVisible: deleted }, NOW);
  assert.equal(withMember?.name, "Sam Pupil");
  assert.equal(withMember?.preview, "You deleted this message");
  assert.equal(withMember?.unread, 3);
  assert.deepEqual(fallbackSupportUser("short").last_name, "short");
});

test("rows sort newest first, missing time last; inbox summary", () => {
  const rows = sortByTime([{ time: null, unread: 0 }, { time: new Date("2026-01-02"), unread: 2 }, { time: new Date("2026-01-03"), unread: 1 }]);
  assert.deepEqual(rows.map((r) => r.unread), [1, 2, 0]);
  assert.deepEqual(inboxSummary(rows as never), { count: 3, unread: 3 });
});

test("row search uses name, email, phone and the row key", () => {
  const row = { name: "Ada Test", email: "ada@example.test", phone: "+1 555 0100", key: "uidAda" };
  assert.equal(rowMatches(row, "ada"), true);
  assert.equal(rowMatches(row, "example.test"), true);
  assert.equal(rowMatches(row, "5550100"), true);
  assert.equal(rowMatches(row, "zzz"), false);
  assert.equal(rowMatches(row, ""), true);
});

test("contacts for an admin: leaders first, then everyone by role, self excluded", () => {
  const groups = groupContacts({
    uid: "me",
    me: { user_type: "admin" },
    admins: [
      { id: "me", data: { user_type: "admin" } },
      { id: "a2", data: { user_type: "admin", first_name: "B" } },
      { id: "t1", data: { user_type: "teacher", is_admin_teacher: true } },
      { id: "t1", data: { user_type: "teacher", is_admin_teacher: true } },
    ],
    everyone: [
      { id: "me", data: { user_type: "admin" } },
      { id: "t1", data: { user_type: "teacher" } },
      { id: "s1", data: { user_type: "student" } },
      { id: "p1", data: { user_type: "parent" } },
      { id: "x1", data: { user_type: "circle_member" } },
    ],
    now: NOW,
  });
  assert.deepEqual(groups.map((g) => g.group), ["Administrators", "Teachers", "Students", "Parents"]);
  assert.deepEqual(groups[0].people.map((p) => p.id), ["a2", "t1"]);
  assert.deepEqual(groups[1].people.map((p) => p.id), ["t1"]);
});

test("contacts for an admin-teacher: taught people, everyone only when none", () => {
  const base = { uid: "me", me: { user_type: "teacher", is_admin_teacher: true }, admins: [], everyone: [{ id: "s9", data: { user_type: "student" } }], now: NOW };
  const taught = groupContacts({ ...base, taught: { students: [{ id: "s1", data: { user_type: "student" } }], parents: [] } });
  assert.deepEqual(taught.map((g) => g.group), ["Students"]);
  assert.deepEqual(taught[0].people.map((p) => p.id), ["s1"]);
  const none = groupContacts({ ...base, taught: { students: [], parents: [] } });
  assert.deepEqual(none[0].people.map((p) => p.id), ["s9"]);
});

test("contact picture is profile_picture only", () => {
  const groups = groupContacts({ uid: "me", me: { user_type: "admin" }, admins: [], everyone: [{ id: "t", data: { user_type: "teacher", profile_picture_url: "u.png" } }], now: NOW });
  assert.equal(groups[0].people[0].profilePicture, null);
  assert.equal(contactMatches(groups[0].people[0], "t"), true);
});

test("taught students: not cancelled, ended in the last 30 days or later", () => {
  const ids = taughtStudentIds(
    [
      { status: "scheduled", shiftEnd: new Date("2026-03-01"), studentIds: ["a", "b"] },
      { status: "cancelled", shiftEnd: new Date("2026-03-09"), studentIds: ["c"] },
      { status: "completed", shiftEnd: new Date("2026-01-01"), studentIds: ["d"] },
      { status: "scheduled", shiftEnd: null, studentIds: ["e"] },
    ],
    NOW,
  );
  assert.deepEqual(ids, ["a", "b"]);
});

test("chat id resolution", () => {
  assert.equal(resolveChatId("b", "a", false), "a_b");
  assert.equal(resolveChatId("groupDoc", "a", true), "groupDoc");
  assert.equal(resolveChatId("admin_support_m1", "a", false), "admin_support_m1");
});

test("other admins' replies in a support thread", () => {
  assert.equal(isOtherAdminMessage("admin_support_m1", { senderId: "adminB" }, "adminA", true), true);
  assert.equal(isOtherAdminMessage("admin_support_m1", { senderId: "m1" }, "adminA", true), false);
  assert.equal(isOtherAdminMessage("admin_support_m1", { senderId: "adminA" }, "adminA", true), false);
  assert.equal(isOtherAdminMessage("a_b", { senderId: "b" }, "a", false), false);
});

test("message payload is ChatMessage.toMap exactly", () => {
  const p = messagePayload({ uid: "u", me: { first_name: "Ada", last_name: "", profile_picture_url: "x.png" }, authEmail: "a@example.test", content: "hi", timestamp: "TS" });
  assert.deepEqual(Object.keys(p), ["sender_id", "sender_name", "sender_profile_picture", "content", "timestamp", "is_read", "message_type", "metadata"]);
  assert.deepEqual(p, { sender_id: "u", sender_name: "Ada", sender_profile_picture: null, content: "hi", timestamp: "TS", is_read: false, message_type: "text", metadata: null });
  assert.equal(senderNameFor({}, "a@example.test"), "a@example.test");
  assert.equal(senderNameFor({}, null), "Unknown");
  assert.equal(messagePayload({ uid: "u", me: { profile_picture: "p.png" }, authEmail: null, content: "c", type: "image", metadata: { a: 1 }, timestamp: 0 }).sender_profile_picture, "p.png");
});

test("new chat documents", () => {
  assert.equal(newChatDoc("g", "g", "u", true, {}, 0), null);
  assert.deepEqual(newChatDoc("admin_support_m1", "admin_support_m1", "adminA", false, { m: 1 }, "T"), {
    participants: ["m1", "admin_support"],
    chat_type: "admin_support",
    created_at: "T",
    updated_at: "T",
    last_message: { m: 1 },
  });
  assert.deepEqual(newChatDoc("a_b", "b", "a", false, {}, "T")?.participants, ["a", "b"]);
  assert.equal(newChatDoc("a_b", "b", "a", false, {}, "T")?.chat_type, "individual");
});

test("system and delete payloads", () => {
  assert.deepEqual(systemPayload("Ada created this group", "T"), { sender_id: "system", sender_name: "", content: "Ada created this group", timestamp: "T", is_read: false, message_type: "system" });
  const d = deletePayload("u", "Ada", true, "T", "DEL");
  assert.deepEqual(Object.keys(d), ["content", "message_type", "metadata", "reactions", "is_edited", "edited_at", "deleted_for_everyone", "deleted_by", "deleted_by_name", "deleted_by_admin", "deleted_at"]);
  assert.equal(d.edited_at, "DEL");
  assert.equal(d.deleted_by_admin, true);
  assert.equal(userDisplayName(null), "Unknown");
  assert.equal(userDisplayName({ email: "e@example.test" }), "e@example.test");
  assert.equal(userDisplayName({}), "Unknown");
});

test("reply and forward metadata", () => {
  assert.deepEqual(replyMetadata({ id: "m", content: "c", senderName: "S" }), { reply_to: { message_id: "m", content: "c", sender_name: "S" } });
  assert.deepEqual(forwardMetadata({ metadata: { file_url: "f" }, senderName: "S" }), { file_url: "f", forwarded: true, original_sender: "S" });
});

test("upload plans match ChatService paths and metadata", () => {
  const img = uploadPlan("image", "scaled_Photo.JPG", 10, 111, "  cap ");
  assert.equal(img.folder, "chat_images");
  assert.equal(img.fileName, "111_scaled_Photo.JPG");
  assert.equal(img.contentType, "image/jpg");
  assert.equal(img.content, "cap");
  assert.deepEqual(img.metadata("U"), { file_url: "U", file_name: "111_scaled_Photo.JPG", file_size: 10, mime_type: "image/jpg", caption: "cap" });
  assert.equal(uploadPlan("image", "a.png", 1, 1).content, "📷 Photo");
  assert.equal("caption" in uploadPlan("image", "a.png", 1, 1).metadata("U"), false);
  const vid = uploadPlan("video", "clip.mp4", 5, 222);
  assert.equal(vid.folder, "chat_videos");
  assert.equal(vid.fileName, "video_222_clip.mp4");
  assert.equal(vid.content, "🎥 Video");
  assert.equal(vid.metadata("U").file_name, "video_222_clip.mp4");
  const file = uploadPlan("file", "report.pdf", 7, 333);
  assert.equal(file.folder, "chat_files");
  assert.equal(file.fileName, "333_report.pdf");
  assert.equal(file.contentType, null);
  assert.equal(file.content, "📎 report.pdf");
  assert.deepEqual(file.metadata("U"), { file_url: "U", file_name: "report.pdf", file_size: 7 });
  assert.equal(lastExtension("noext"), "noext");
  assert.equal(pickedImageName("a.png", true), "scaled_a.png");
});

test("web location payload", () => {
  assert.deepEqual(locationPayload(1.5, 2), { content: "Current location", metadata: { latitude: 1.5, longitude: 2, location_name: "Current location", location_subtitle: null } });
});

test("image downscale matches image_picker_for_web", () => {
  // Dart `4000 ~/ (4000 / 1920)` truncates the float 1919.999… to 1919.
  assert.deepEqual(downscaledSize(4000, 3000), { width: 1919, height: 1440 });
  assert.deepEqual(downscaledSize(1000, 5000), { width: 384, height: 1920 });
  assert.deepEqual(downscaledSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(downscaledSize(1921, 1000), { width: 1920, height: 999 });
});

test("bubble menu follows MessageBubble", () => {
  const own = msg("1", { sender_id: "u", message_type: "text" });
  assert.deepEqual(messageActions(own, "u"), { react: true, reply: true, copy: true, forward: true, edit: true, delete: true });
  const image = msg("2", { sender_id: "u", message_type: "image" });
  assert.equal(messageActions(image, "u").copy, false);
  assert.equal(messageActions(image, "u").edit, false);
  const gone = msg("3", { sender_id: "o", deleted_for_everyone: true });
  assert.deepEqual(messageActions(gone, "u"), { react: false, reply: false, copy: false, forward: false, edit: false, delete: true });
});

test("delete for everyone: own within 2 days, or anyone's as group admin", () => {
  const recent = msg("1", { sender_id: "o", timestamp: ts("2026-03-09T12:00:00Z") });
  const old = msg("2", { sender_id: "u", timestamp: ts("2026-03-07T11:00:00Z") });
  assert.equal(canDeleteForEveryone(msg("0", { sender_id: "u" }), "u", NOW, false, false), true);
  assert.equal(canDeleteForEveryone(recent, "u", NOW, false, true), false);
  assert.equal(canDeleteForEveryone(recent, "u", NOW, true, true), true);
  assert.equal(canDeleteForEveryone(recent, "u", NOW, true, false), false);
  assert.equal(canDeleteForEveryone(old, "u", NOW, false, false), false);
  assert.equal(canDeleteForEveryone(msg("3", { sender_id: "system", message_type: "system" }), "u", NOW, true, true), false);
});

test("group rules", () => {
  assert.equal(isGroupAdmin(["x"], "u", "admin"), true);
  assert.equal(isGroupAdmin(["x"], "u", "super_admin"), false);
  assert.equal(isGroupAdmin(["u"], "u", "teacher"), true);
  assert.equal(mayCreateGroup("admin"), true);
  assert.equal(mayCreateGroup("teacher"), false);
  assert.equal(mayCreateGroup(null), false);
  assert.deepEqual(groupParticipants(["a", "b"], "u"), ["a", "b", "u"]);
  assert.deepEqual(groupParticipants(["u", "a"], "u"), ["u", "a"]);
  assert.deepEqual(newGroupDoc("N", "D", ["a", "u"], "u", "T"), { chat_type: "group", group_name: "N", group_description: "D", participants: ["a", "u"], admin_ids: ["u"], created_at: "T", updated_at: "T", created_by: "u" });
  assert.deepEqual(groupInfoUpdate("  New ", " d ", "T"), { updated_at: "T", group_name: "New", group_description: "d" });
  assert.deepEqual(groupInfoUpdate(" ", null, "T"), { updated_at: "T" });
  assert.equal(removeRefusal("u", "u", []), "Admins cannot remove themselves. Use leave group instead.");
  assert.equal(removeRefusal("a", "u", ["a"]), "Cannot remove another admin from the group");
  assert.equal(removeRefusal("b", "u", ["u"]), null);
  assert.equal(successorAdmin(["u"], ["u", "a", "b"], "u"), "a");
  assert.equal(successorAdmin(["u", "a"], ["u", "a"], "u"), null);
  assert.equal(successorAdmin(["u"], ["u"], "u"), null);
});

test("group members sort creator, admins, then name", () => {
  const m = (id: string, name: string, isAdmin = false, isCreator = false): GroupMember => ({ id, name, email: "", picture: null, role: null, isOnline: false, isAdmin, isCreator });
  assert.deepEqual(sortMembers([m("1", "Zed"), m("2", "Amy"), m("3", "Bob", true), m("4", "Cat", true, true)]).map((x) => x.id), ["4", "3", "2", "1"]);
});

test("add-members candidates: not in group, role chip, search", () => {
  const people = [personFromDoc("a", { first_name: "Ann", user_type: "teacher" }, NOW), personFromDoc("b", { first_name: "Ben", user_type: "student" }, NOW), personFromDoc("c", { first_name: "Cy", user_type: "teacher" }, NOW)];
  assert.deepEqual(addMemberCandidates(people, ["c"], "teacher", "").map((p) => p.id), ["a"]);
  assert.deepEqual(addMemberCandidates(people, [], "all", "be").map((p) => p.id), ["b"]);
});

test("group info names", () => {
  assert.equal(memberName({ first_name: "A", last_name: "B" }), "A B");
  assert.equal(memberName({ "e-mail": "x@example.test" }), "x@example.test");
  assert.equal(memberName({}), "Unknown User");
  assert.equal(memberName(undefined), null);
});

test("small formatting", () => {
  assert.equal(fileSizeText(512), "512 B");
  assert.equal(fileSizeText(2048), "2.0 KB");
  assert.equal(fileSizeText(3 * 1024 * 1024), "3.0 MB");
  assert.equal(voiceDuration(75), "01:15");
  assert.equal(voiceMime({ file_name: "voice_1.m4a" }), "audio/mp4");
  assert.equal(voiceMime({ mime_type: "audio/webm" }), "audio/webm");
  assert.equal(voiceMime({}), null);
});

test("mention trigger", () => {
  assert.deepEqual(mentionQuery("hi @Am"), { query: "am", start: 3 });
  assert.deepEqual(mentionQuery("@"), { query: "", start: 0 });
  assert.equal(mentionQuery("mail@x"), null);
  assert.equal(mentionQuery("hi @Amy Lee"), null);
});
