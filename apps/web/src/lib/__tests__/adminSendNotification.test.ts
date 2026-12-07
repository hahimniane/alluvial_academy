import test from "node:test";
import assert from "node:assert/strict";
import {
  avatarLetter,
  capacityForecasts,
  changeRecipientType,
  composeErrors,
  filterNotifyUsers,
  forecastCard,
  forecastDetails,
  formatAttemptTimestamp,
  formatAttemptValue,
  guardrailAttempts,
  guardrailCard,
  guardrailDetails,
  notifyUserFromDoc,
  recipientProblem,
  roleColor,
  roleName,
  sendPayload,
  sortNotifyUsers,
  toggleRecipient,
  type ComposeState,
} from "../adminSendNotification.ts";

const users = sortNotifyUsers([
  notifyUserFromDoc("u3", { first_name: "zed", last_name: "Low", "e-mail": "zed@test.alluwal.invalid", user_type: "student", phone_number: "5550100111" }),
  notifyUserFromDoc("u1", { first_name: "Amy", last_name: "Bee", email: "amy@test.alluwal.invalid", user_type: "teacher", country_code: "+44", kiosk_code: "K-77" }),
  notifyUserFromDoc("u2", { first_name: "Bob", last_name: "", user_type: "parent" }),
]);

test("user fields and Dart-style sort (uppercase before lowercase)", () => {
  assert.deepEqual(users.map((u) => u.id), ["u1", "u2", "u3"]);
  assert.equal(users[0].countryCode, "+44");
  assert.equal(users[1].countryCode, "+1");
  assert.equal(users[2].email, "zed@test.alluwal.invalid");
});

test("filter by search and role", () => {
  assert.equal(filterNotifyUsers(users, "", null), users);
  assert.deepEqual(filterNotifyUsers(users, "BEE AMY", null).map((u) => u.id), ["u1"]);
  assert.deepEqual(filterNotifyUsers(users, "k77", null).map((u) => u.id), ["u1"]);
  assert.deepEqual(filterNotifyUsers(users, "555 010 0111", null).map((u) => u.id), ["u3"]);
  assert.deepEqual(filterNotifyUsers(users, "", "parent").map((u) => u.id), ["u2"]);
  assert.deepEqual(filterNotifyUsers(users, "amy", "parent").map((u) => u.id), []);
});

test("changing Send to", () => {
  const s: ComposeState = { recipientType: "selected", role: "teacher", selectedIds: ["a", "b"] };
  assert.deepEqual(changeRecipientType(s, "role"), { recipientType: "role", role: "teacher", selectedIds: [] });
  assert.deepEqual(changeRecipientType(s, "individual"), { recipientType: "individual", role: null, selectedIds: ["a"] });
  assert.deepEqual(changeRecipientType({ ...s, recipientType: "individual", selectedIds: ["a"] }, "selected"), { recipientType: "selected", role: null, selectedIds: ["a"] });
});

test("tapping a person", () => {
  assert.deepEqual(toggleRecipient({ recipientType: "individual", role: null, selectedIds: ["a"] }, "b"), ["b"]);
  assert.deepEqual(toggleRecipient({ recipientType: "selected", role: null, selectedIds: ["a"] }, "b"), ["a", "b"]);
  assert.deepEqual(toggleRecipient({ recipientType: "selected", role: null, selectedIds: ["a", "b"] }, "a"), ["b"]);
});

test("validation: field errors first, then recipients", () => {
  const role: ComposeState = { recipientType: "role", role: null, selectedIds: [] };
  assert.deepEqual(composeErrors(role, " ", ""), { role: "Please select a role", title: "Please enter a title", body: "Please enter a message" });
  assert.deepEqual(composeErrors({ ...role, role: "admin" }, "t", "b"), {});
  assert.equal(recipientProblem({ recipientType: "individual", role: null, selectedIds: [] }), "Please select at least one recipient");
  assert.equal(recipientProblem({ recipientType: "selected", role: null, selectedIds: ["x"] }), null);
  assert.equal(recipientProblem({ ...role, role: "admin" }), null);
});

test("payload matches Flutter's", () => {
  assert.deepEqual(sendPayload({ recipientType: "individual", role: "teacher", selectedIds: ["u1"] }, " Hi ", " There ", true, "adm"), {
    recipientType: "individual",
    recipientRole: "teacher",
    recipientIds: ["u1"],
    notificationTitle: "Hi",
    notificationBody: "There",
    sendEmail: true,
    adminId: "adm",
  });
  assert.equal(sendPayload({ recipientType: "role", role: "parent", selectedIds: [] }, "a", "b", false, "adm").recipientRole, "parent");
});

test("list row helpers", () => {
  assert.equal(roleColor("admin"), "#EF4444");
  assert.equal(roleColor("ceo"), "#6B7280");
  assert.equal(roleName("parent"), "Parent");
  assert.equal(roleName("ceo"), "ceo");
  assert.equal(avatarLetter(users[2]), "Z");
  assert.equal(avatarLetter({ ...users[2], firstName: "" }), "?");
});

const ts = (d: Date) => ({ toDate: () => d });

test("zoom panels pick the same notices", () => {
  const docs = [
    { type: "zoom_hub_capacity_forecast", open: false },
    { type: "zoom_hub_capacity_forecast", resolved: true },
    { type: "zoom_hub_capacity_forecast", id: 1 },
    { type: "zoom_hub_shift_guardrail", id: 2 },
    { type: "other" },
    ...Array.from({ length: 6 }, (_, i) => ({ type: "zoom_hub_shift_guardrail", id: 10 + i })),
    { type: "zoom_hub_capacity_forecast", id: 3 },
    { type: "zoom_hub_capacity_forecast", id: 4 },
    { type: "zoom_hub_capacity_forecast", id: 5 },
  ];
  assert.deepEqual(capacityForecasts(docs).map((d) => d.id), [1, 3, 4]);
  assert.deepEqual(guardrailAttempts(docs).map((d) => d.id), [2, 10, 11, 12, 13]);
});

test("zoom value formatting", () => {
  const when = new Date(2026, 0, 2, 3, 4);
  assert.equal(formatAttemptTimestamp(ts(when)), "2026-01-02 03:04");
  assert.equal(formatAttemptTimestamp("2026-01-02"), "Time unavailable");
  assert.equal(formatAttemptValue(null), "");
  assert.equal(formatAttemptValue(["a", null, ts(when)]), "a, 2026-01-02 03:04");
  assert.equal(formatAttemptValue({ a: 1, b: { c: true } }), "a: 1\nb: c: true");
  const g = guardrailCard({ shiftAttempt: { subjectName: "Quran" }, attemptedByEmail: "x@test.alluwal.invalid", createdAt: ts(when) });
  assert.deepEqual(g, { className: "Quran", teacher: "Unknown teacher", actor: "x@test.alluwal.invalid", when: "2026-01-02 03:04" });
  assert.deepEqual(guardrailDetails({ shiftAttempt: { a: 1 }, operation: "create" }).entries, ["a: 1"]);
  assert.deepEqual(forecastCard({ problemCount: 1, horizonEnd: "2026-02-01" }), { title: "1 future Zoom risk", through: "Through 2026-02-01", body: "Review Zoom schedule risk." });
  assert.equal(forecastCard({}).title, "0 future Zoom risks");
  const f = forecastDetails({ problems: [{ x: 1 }, "y"], horizonStart: "a", horizonEnd: "b" });
  assert.equal(f.problemCount, "2");
  assert.deepEqual(f.problems, ["1. x: 1", "2. y"]);
  assert.equal(f.horizon, "a to b");
});
