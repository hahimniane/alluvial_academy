import test from "node:test";
import assert from "node:assert/strict";
import {
  builderCutoverAllows,
  builderFields,
  builderConditionsFor,
  builderSetConditionKind,
  builderTemplateData,
  canonicalRoles,
  conditionCandidates,
  conditionFromFirestore,
  deleteField,
  deleteQuestion,
  describeAudience,
  duplicateQuestion,
  duplicateTemplateData,
  editorSetConditionKind,
  firstIncompleteRule,
  formConfigField,
  formHasFileQuestions,
  formImagePath,
  formShareLink,
  imageContentType,
  insertQuestion,
  moveField,
  newQuestion,
  parseAudience,
  parseFields,
  reorderQuestion,
  saveEditorField,
  templateEditUpdate,
  toTemplateRow,
  typeChoicesFor,
  versioningPlan,
  visibleTemplates,
  type FieldDef,
} from "../adminFormBuilder.ts";

const ts = (ms: number) => ({ toMillis: () => ms });

test("switch fails closed", () => {
  assert.equal(builderCutoverAllows(null, "a"), false);
  assert.equal(builderCutoverAllows({ mode: "off", adminIds: ["a"] }, "a"), false);
  assert.equal(builderCutoverAllows({ mode: "allowlist", adminIds: ["a"] }, "a"), true);
  assert.equal(builderCutoverAllows({ mode: "allowlist", adminIds: ["a"] }, "b"), false);
  assert.equal(builderCutoverAllows({ mode: " ALL " }, "b"), true);
  assert.equal(builderCutoverAllows({ mode: "all" }, ""), false);
});

test("audience: every stored shape, fixed order, unknown roles raw", () => {
  assert.deepEqual(parseAudience({ allowedRoles: ["parent", " teacher "] }), ["parent", "teacher"]);
  assert.deepEqual(parseAudience({ audience: "Teachers, parents" }), ["Teachers", "parents"]);
  assert.deepEqual(parseAudience({ targetRoles: { teacher: true, parent: false } }), ["teacher"]);
  assert.deepEqual(parseAudience({ permissions: { type: "role", role: "coach" } }), ["coach"]);
  assert.equal(parseAudience({ permissions: { type: "public", role: "coach" } }), null);
  assert.deepEqual(parseAudience({ allowedRoles: [] }), []);
  assert.equal(describeAudience(null), "No one");
  assert.equal(describeAudience(["parent", "Teacher"]), "Teachers, Parents");
  assert.equal(describeAudience(["staff"]), "staff");
  assert.deepEqual(canonicalRoles(["parent", "teacher"]), ["teacher", "parent"]);
});

test("fields: map or list, sorted by order", () => {
  const fromMap = parseFields({ b: { label: "B", order: 2 }, a: { label: "A", order: 1, options: ["x"], required: true } });
  assert.deepEqual(fromMap.map((f) => f.id), ["a", "b"]);
  assert.equal(fromMap[0].required, true);
  assert.deepEqual(fromMap[0].options, ["x"]);
  assert.equal(fromMap[1].type, "text");
  const fromList = parseFields([{ label: "One", order: 1 }, { id: "z", label: "Zero", order: 0 }]);
  assert.deepEqual(fromList.map((f) => f.id), ["z", "field_0"]);
});

test("list: filter, then one card per name, then sort", () => {
  const rows = [
    toTemplateRow("old", { name: "Leave Request", version: 1, isActive: false, createdAt: ts(1000) }),
    toTemplateRow("new", { name: "leave  request ", version: 2, isActive: true, createdAt: ts(2000) }),
    toTemplateRow("x", { name: "Weekly", createdAt: ts(3000) }),
    toTemplateRow("y", { name: "Alpha", isActive: false }),
  ];
  assert.deepEqual(visibleTemplates(rows, { search: "", status: "all", sortBy: "newest" }).map((r) => r.id), ["x", "new", "y"]);
  assert.deepEqual(visibleTemplates(rows, { search: "", status: "all", sortBy: "name" }).map((r) => r.id), ["y", "new", "x"]);
  // Inactive filter runs before the de-duplication, so the old version shows.
  assert.deepEqual(visibleTemplates(rows, { search: "leave", status: "inactive", sortBy: "oldest" }).map((r) => r.id), ["old"]);
  // Same activity and version: later updatedAt wins.
  const tie = [toTemplateRow("p", { name: "T", updatedAt: ts(5) }), toTemplateRow("q", { name: "t", updatedAt: ts(9) })];
  assert.deepEqual(visibleTemplates(tie, { search: "", status: "all", sortBy: "newest" }).map((r) => r.id), ["q"]);
});

test("duplicate copies the template as FormTemplate.toMap would", () => {
  const row = toTemplateRow("t1", {
    name: "Daily",
    frequency: "weekly",
    category: "nonsense",
    version: 3,
    isActive: true,
    fields: { q1: { label: "Q", type: "radio", order: 0, options: ["a"], extra: 1 } },
    autoFillRules: { r: { fieldId: "q1", sourceField: "teacherName" } },
    audience: "teacher",
    themeColor: "#123456",
  });
  const copy = duplicateTemplateData(row);
  assert.equal(copy.name, "Daily (Copy)");
  assert.equal(copy.frequency, "weekly");
  assert.equal(copy.category, "other");
  assert.equal(copy.version, 3);
  assert.equal(copy.description, null);
  assert.equal(copy.createdBy, null);
  assert.equal(copy.subjectId, null);
  assert.deepEqual(copy.allowedRoles, ["teacher"]);
  assert.deepEqual(copy.fields, { q1: { id: "q1", label: "Q", type: "radio", placeholder: null, required: false, order: 0, options: ["a"] } });
  assert.deepEqual(copy.autoFillRules, [{ fieldId: "q1", sourceField: "teacherName", editable: false }]);
});

test("edit dialog: move/delete renumber; update shape", () => {
  const fields = parseFields({ a: { label: "A", order: 5 }, b: { label: "B", order: 7, validation: { min: 1 } } });
  assert.deepEqual(moveField(fields, 1, -1).map((f) => [f.id, f.order]), [["b", 0], ["a", 1]]);
  assert.deepEqual(deleteField(fields, 0).map((f) => [f.id, f.order]), [["b", 0]]);
  const update = templateEditUpdate("  Name ", "   ", fields);
  assert.equal(update.name, "Name");
  assert.equal(update.description, null);
  assert.deepEqual((update.fields as Record<string, unknown>).b, { label: "B", type: "text", placeholder: null, required: false, order: 7, validation: { min: 1 } });
});

test("field editor save: label, options, rule checks", () => {
  const parent: FieldDef = { id: "p", label: "P", type: "radio", placeholder: null, required: false, order: 0, options: ["Yes", "No"], conditionalLogic: null, validation: null };
  const field: FieldDef = { id: "f", label: "F", type: "text", placeholder: "x", required: false, order: 1, options: null, conditionalLogic: null, validation: { k: 1 } };
  const draft = { label: " Label ", type: "dropdown", placeholder: "  ", required: true, options: [" a ", "", "b"], condition: null };
  const ok = saveEditorField(field, draft, [parent]);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.field.label, "Label");
    assert.deepEqual(ok.field.options, ["a", "b"]);
    assert.equal(ok.field.placeholder, null);
    assert.deepEqual(ok.field.validation, { k: 1 });
  }
  assert.deepEqual(saveEditorField(field, { ...draft, label: " " }, [parent]), { ok: false, error: "labelEmpty" });
  assert.deepEqual(saveEditorField(field, { ...draft, options: ["", " "] }, [parent]), { ok: false, error: "noOptions" });
  const rule = { dependsOnFieldId: "p", condition: "equals", expectedValue: null, expectedValues: null, isVisible: true };
  assert.deepEqual(saveEditorField(field, { ...draft, condition: rule }, [parent]), { ok: false, error: "conditionIncomplete" });
  const saved = saveEditorField(field, { ...draft, condition: { ...rule, expectedValue: "Yes" } }, [parent]);
  assert.ok(saved.ok && saved.field.conditionalLogic?.expectedValue === "Yes");
  // A rule whose question is gone is dropped.
  const orphan = saveEditorField(field, { ...draft, condition: { ...rule, dependsOnFieldId: "gone" } }, [parent]);
  assert.ok(orphan.ok && orphan.field.conditionalLogic === null);
});

test("conditions: parsing and switching comparisons", () => {
  assert.equal(conditionFromFirestore({ dependsOnFieldId: null, condition: null }), null);
  const c = conditionFromFirestore({ dependsOnFieldId: " p ", condition: "equals", expectedValue: "a" });
  assert.deepEqual(c, { dependsOnFieldId: "p", condition: "equals", expectedValue: "a", expectedValues: null, isVisible: true });
  const list = editorSetConditionKind(c!, "contains_all", true);
  assert.deepEqual([list.expectedValue, list.expectedValues], [null, ["a"]]);
  const back = builderSetConditionKind(list, "equals", true);
  assert.deepEqual([back.expectedValue, back.expectedValues], ["a", null]);
  const cleared = builderSetConditionKind(c!, "is_empty", false);
  assert.deepEqual([cleared.expectedValue, cleared.expectedValues], [null, null]);
  assert.deepEqual(builderConditionsFor("fileUpload"), ["is_not_empty", "is_empty"]);
  assert.deepEqual(builderConditionsFor("checkboxes"), ["contains", "contains_all", "contains_exactly", "is_not_empty", "is_empty"]);
});

test("share link and file questions", () => {
  assert.equal(formShareLink("abc 1"), "https://alluwaleducationhub.org/form/?id=abc+1");
  assert.equal(formHasFileQuestions({ a: { type: "text" }, b: { type: "image_upload" } }), true);
  assert.equal(formHasFileQuestions([{ type: "radio" }]), false);
});

test("builder: insert, duplicate, delete, reorder, candidates", () => {
  const a = newQuestion("a", "shortAnswer", "A");
  const t = newQuestion("t", "sectionHeader", "Title");
  let r = insertQuestion([a], null, t);
  assert.deepEqual([r.list.map((q) => q.id), r.focused], [["a", "t"], 1]);
  r = insertQuestion(r.list, 0, newQuestion("b", "multipleChoice", "B"));
  assert.deepEqual([r.list.map((q) => q.id), r.focused], [["a", "b", "t"], 1]);
  const dup = duplicateQuestion({ ...t, content: "Body" }, "t2");
  assert.equal(dup.title, "Title (copy)");
  assert.equal(dup.content, "Body");
  assert.deepEqual(deleteQuestion([a], 0, 0).list.map((q) => q.id), ["a"]);
  assert.deepEqual(reorderQuestion(r.list, 0, 2, 1), { list: [r.list[1], r.list[2], r.list[0]], focused: 0 });
  const withRule = { ...newQuestion("c", "shortAnswer", "C"), condition: { dependsOnFieldId: "a", condition: "equals", expectedValue: null, expectedValues: null, isVisible: true } };
  const list = [a, t, withRule];
  assert.deepEqual(conditionCandidates(list, 2).map((q) => q.id), ["a"]);
  assert.equal(firstIncompleteRule(list), 2);
  assert.deepEqual(typeChoicesFor("imageBlock"), ["sectionHeader", "imageBlock", "sectionBreak"]);
  assert.equal(typeChoicesFor("number").length, 10);
});

test("builder save: fields, document, versioning, form_config", () => {
  const q1 = { ...newQuestion("q1", "linearScale", "Rate"), scaleMin: 0, scaleMax: 10, scaleLabelMin: "bad", required: true };
  const q2 = { ...newQuestion("q2", "imageBlock", "Image"), content: "https://x/y.png", required: true };
  const q3 = { ...newQuestion("q3", "checkboxes", "Pick"), condition: { dependsOnFieldId: "gone", condition: "contains", expectedValue: null, expectedValues: [], isVisible: true } };
  const q4 = newQuestion("q4", "number", "How many");
  const fields = builderFields([q1, q2, q3, q4]);
  assert.deepEqual(fields[0], { id: "q1", label: "Rate", type: "scale", placeholder: "Rate", required: true, order: 1, options: null, conditionalLogic: null, validation: { min: 0, max: 10 } });
  assert.deepEqual([fields[1].type, fields[1].placeholder, fields[1].required], ["image", "https://x/y.png", false]);
  assert.deepEqual([fields[2].options, fields[2].conditionalLogic], [["Option 1"], null]);
  assert.deepEqual(fields[3].validation, { min: 1, max: 5 });

  const data = builderTemplateData(
    { title: " Survey ", description: " ", frequency: "weekly", category: "feedback", roles: { teacher: false, admin: false, coach: false, student: false, parent: false }, themeColor: "#1A73E8" },
    [q1],
  );
  assert.equal(data.name, "Survey");
  assert.equal(data.description, "");
  assert.deepEqual(data.allowedRoles, ["teacher"]);
  assert.deepEqual(data.autoFillRules, []);
  assert.equal(data.subjectId, null);
  assert.equal("scaleLabels" in (data.fields as Record<string, Record<string, unknown>>).q1, false);

  const plan = versioningPlan(
    [
      { id: "a", data: { name: "survey", version: 2, isActive: true } },
      { id: "b", data: { name: " Survey", version: 4, isActive: false } },
      { id: "c", data: { name: "Other", version: 9, isActive: true } },
    ],
    "Survey",
  );
  assert.deepEqual(plan, { deactivateIds: ["a"], version: 5 });
  assert.equal(formConfigField("perSession"), "dailyTemplateId");
  assert.equal(formConfigField("onDemand"), null);
});

test("image upload path and type", () => {
  assert.equal(formImagePath("u1", 42, "my photo (1).PNG"), "form_images/u1/42_my_photo__1_.PNG");
  assert.equal(imageContentType("a.PNG"), "image/png");
  assert.equal(imageContentType("a.bmp"), "image/jpeg");
});
