import test from "node:test";
import assert from "node:assert/strict";
import {
  DECISION_ACTION_LABELS,
  DECISION_ENTITY_FILTERS,
  decisionActionLabel,
  decisionActor,
  decisionDateLabel,
  decisionEventFromMap,
  decisionTechnicalDetails,
  matchesDecisionEvent,
  readableEntityLabel,
} from "../decisionHistory.ts";

const base = decisionEventFromMap({
  entity_type: "invoice",
  entity_id: "inv_123",
  entity_label: "Invoice ZZ-1",
  action: "invoice.paid",
  actor_uid: "zz_admin_uid",
  actor_name: "Zed Admin",
  actor_email: "zed@test.alluwal.invalid",
  actor_role: "admin",
  recorded_at: new Date("2026-12-01T15:04:00Z"),
}, "e1");

test("reads snake_case first, then camelCase", () => {
  const event = decisionEventFromMap({ entityType: "task", entity_id: "t1", actorName: "A", recordedAt: "2026-01-02T03:04:05Z" });
  assert.equal(event.entityType, "task");
  assert.equal(event.entityId, "t1");
  assert.equal(event.actorName, "A");
  assert.equal(event.recordedAt?.toISOString(), "2026-01-02T03:04:05.000Z");
  assert.equal(decisionEventFromMap({ recorded_at: { toDate: () => new Date(0) } }).recordedAt?.getTime(), 0);
  assert.equal(decisionEventFromMap({ recorded_at: "nope" }).recordedAt, null);
});

test("twelve entity chips in Flutter's order", () => {
  assert.deepEqual(DECISION_ENTITY_FILTERS.map((f) => f.value), [
    "all", "user", "shift", "invoice", "timesheet", "application", "task", "form_response", "no_show", "enrollment", "audit", "setting",
  ]);
});

test("filter by entity then AppSearch over the same fields", () => {
  assert.equal(matchesDecisionEvent(base, "", "all"), true);
  assert.equal(matchesDecisionEvent(base, "", "task"), false);
  assert.equal(matchesDecisionEvent(base, "", "invoice"), true);
  assert.equal(matchesDecisionEvent(base, "zed adm", "all"), true);
  assert.equal(matchesDecisionEvent(base, "alluwal.invalid", "all"), true);
  assert.equal(matchesDecisionEvent(base, "inv123", "all"), true);
  assert.equal(matchesDecisionEvent(base, "zz-1", "all"), true);
  assert.equal(matchesDecisionEvent(base, "invoice.paid", "all"), true);
  assert.equal(matchesDecisionEvent(base, "admin", "all"), true);
  assert.equal(matchesDecisionEvent(base, "nobody", "all"), false);
});

test("63 action labels, unknown falls back to Decision", () => {
  assert.equal(Object.keys(DECISION_ACTION_LABELS).length, 63);
  assert.equal(decisionActionLabel("invoice.paid"), "Marked invoice paid");
  assert.equal(decisionActionLabel("weird.thing"), "Decision");
  assert.equal(decisionActionLabel("toString"), "Decision");
});

test("actor display: system, person, unknown", () => {
  assert.deepEqual(decisionActor(base), { kind: "person", name: "Zed Admin" });
  assert.deepEqual(decisionActor({ ...base, actorKind: "System" }), { kind: "system" });
  assert.deepEqual(decisionActor({ ...base, actorEmail: "x@proj.iam.gserviceaccount.com" }), { kind: "system" });
  assert.deepEqual(decisionActor({ ...base, actorUid: "firebase-adminsdk-abc" }), { kind: "system" });
  assert.deepEqual(decisionActor({ ...base, actorName: "+1 (555) 010-0000" }), { kind: "unknown" });
  assert.deepEqual(decisionActor({ ...base, actorName: "zed@test.alluwal.invalid" }), { kind: "unknown" });
  assert.deepEqual(decisionActor({ ...base, actorName: "  " }), { kind: "unknown" });
});

test("technical details skip service accounts", () => {
  assert.deepEqual(decisionTechnicalDetails(base), ["zed@test.alluwal.invalid", "admin", "zz_admin_uid"]);
  assert.deepEqual(decisionTechnicalDetails({ ...base, actorEmail: "a@x.iam.gserviceaccount.com", actorRole: "", actorUid: "" }), []);
});

test("entity label hidden when blank or equal to the id", () => {
  assert.equal(readableEntityLabel(base), "Invoice ZZ-1");
  assert.equal(readableEntityLabel({ ...base, entityLabel: " inv_123 " }), "");
  assert.equal(readableEntityLabel({ ...base, entityLabel: "" }), "");
});

test("date label like yMMMd + jm", () => {
  const date = new Date(2026, 11, 6, 15, 4);
  assert.match(decisionDateLabel(date, "en"), /^Dec 6, 2026 3:04\sPM$/);
  assert.equal(decisionDateLabel(date, "fr"), "6 déc. 2026 15:04");
  assert.equal(decisionDateLabel(null, "en"), "");
});
