/**
 * Admin → Form Builder: the pure rules behind the Forms list, its dialogs and
 * the Create Form builder, ported from lib/features/forms/screens/
 * forms_list_screen.dart, form_builder.dart, widgets/form_share_link_dialog.dart,
 * models/form_template.dart, models/question_condition.dart,
 * utils/form_audience.dart and FormTemplateService.saveTemplateWithVersioning,
 * so every document is written exactly as the Flutter screens wrote it.
 * Feature IDs (F-1xx) refer to docs/migrations/admin-forms/INVENTORY.md.
 */

type Data = Record<string, unknown>;

// ─── Cutover switch ────────────────────────────────────────────────────────

export const BUILDER_CUTOVER_DOC = {
  collection: "settings",
  id: "admin_forms_builder_web_cutover",
} as const;

/**
 * settings/admin_forms_builder_web_cutover { mode: off | allowlist | all, adminIds }.
 * Fails closed. Mirrors AdminFormsBuilderWebCutover.allows in Dart.
 */
export function builderCutoverAllows(data: Data | null | undefined, uid: string): boolean {
  if (!data || !uid) return false;
  const mode = String(data.mode ?? "off").trim().toLowerCase();
  if (mode === "all") return true;
  if (mode !== "allowlist") return false;
  const ids = data.adminIds;
  return Array.isArray(ids) && ids.map(String).includes(uid);
}

// ─── Small readers ─────────────────────────────────────────────────────────

export function timestampMillis(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (value && typeof value === "object") {
    const ts = value as { toMillis?: () => number; seconds?: unknown; nanoseconds?: unknown };
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.seconds === "number") return ts.seconds * 1000 + Math.floor(Number(ts.nanoseconds ?? 0) / 1e6);
  }
  return null;
}

function intOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isPlainMap(value: unknown): value is Data {
  return !!value && typeof value === "object" && !Array.isArray(value) && timestampMillis(value) === null;
}

// ─── Audience (FormAudience + describeAudience) ───────────────────────────

export const FORM_AUDIENCES: ReadonlyArray<{ key: string; label: string }> = [
  { key: "teacher", label: "Teachers" },
  { key: "admin", label: "Admins" },
  { key: "coach", label: "Coaches" },
  { key: "student", label: "Students" },
  { key: "parent", label: "Parents" },
];

const AUDIENCE_KEYS = ["allowedRoles", "audience", "targetRoles", "roles"];

function roleList(value: unknown): string[] | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    return value
      .split(/[,;|]/)
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === null || item === undefined ? "" : String(item).trim())).filter((item) => item !== "");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Data);
    if (entries.every(([, v]) => typeof v === "boolean")) {
      return entries
        .filter(([, v]) => v === true)
        .map(([k]) => k.trim())
        .filter((k) => k !== "");
    }
    return entries.map(([, v]) => (v === null || v === undefined ? "" : String(v).trim())).filter((v) => v !== "");
  }
  return null;
}

/** Who a form is for, however it was stored (FormAudience.parse); null when it names no one. */
export function parseAudience(data: Data): string[] | null {
  for (const key of AUDIENCE_KEYS) {
    const roles = roleList(data[key]);
    if (roles && roles.length > 0) return roles;
  }
  const permissions = data.permissions;
  if (permissions && typeof permissions === "object" && !Array.isArray(permissions)) {
    const p = permissions as Data;
    const type = p.type === null || p.type === undefined ? null : String(p.type).trim().toLowerCase();
    if (type !== "public") {
      const roles = roleList(p.roles) ?? roleList(p.role);
      if (roles && roles.length > 0) return roles;
    }
  }
  for (const key of AUDIENCE_KEYS) {
    const roles = roleList(data[key]);
    if (roles) return roles;
  }
  return null;
}

/** 'No one' / 'Teachers, Parents' in the fixed order; unknown roles as stored (F-108). */
export function describeAudience(roles: string[] | null): string {
  if (!roles || roles.length === 0) return "No one";
  const labels = FORM_AUDIENCES.filter((a) => roles.some((r) => r.trim().toLowerCase() === a.key)).map((a) => a.label);
  return labels.length === 0 ? roles.join(", ") : labels.join(", ");
}

/** The roles picked in "Who can see this", in the canonical order (F-114). */
export function canonicalRoles(selected: Iterable<string>): string[] {
  const set = new Set(selected);
  return FORM_AUDIENCES.map((a) => a.key).filter((key) => set.has(key));
}

// ─── Fields (FormFieldDefinition) ──────────────────────────────────────────

export type FieldDef = {
  id: string;
  label: string;
  type: string;
  placeholder: string | null;
  required: boolean;
  order: number;
  options: string[] | null;
  conditionalLogic: Data | null;
  validation: Data | null;
};

function fieldFromMap(id: string, map: Data): FieldDef {
  return {
    id,
    label: typeof map.label === "string" ? map.label : "",
    type: typeof map.type === "string" ? map.type : "text",
    placeholder: strOrNull(map.placeholder),
    required: map.required === true,
    order: intOr(map.order, 0),
    options: Array.isArray(map.options) ? map.options.map(String) : null,
    conditionalLogic: isPlainMap(map.conditionalLogic) ? { ...map.conditionalLogic } : null,
    validation: isPlainMap(map.validation) ? { ...map.validation } : null,
  };
}

/** Fields stored as a map or a list, sorted by `order` (FormTemplate.fromFirestore). */
export function parseFields(raw: unknown): FieldDef[] {
  let fields: FieldDef[] = [];
  if (Array.isArray(raw)) {
    fields = raw.map((entry, index) => {
      const map = isPlainMap(entry) ? entry : {};
      const id = typeof map.id === "string" ? map.id : `field_${index}`;
      return fieldFromMap(id, map);
    });
  } else if (isPlainMap(raw)) {
    fields = Object.entries(raw).map(([id, value]) => fieldFromMap(id, isPlainMap(value) ? value : {}));
  }
  return fields.map((f, i) => ({ f, i })).sort((a, b) => a.f.order - b.f.order || a.i - b.i).map(({ f }) => f);
}

/** FormFieldDefinition.toMap: what Duplicate and the builder write per field. */
export function fieldToMap(field: FieldDef): Data {
  return {
    id: field.id,
    label: field.label,
    type: field.type,
    placeholder: field.placeholder,
    required: field.required,
    order: field.order,
    ...(field.options !== null ? { options: field.options } : {}),
    ...(field.conditionalLogic !== null ? { conditionalLogic: field.conditionalLogic } : {}),
    ...(field.validation !== null ? { validation: field.validation } : {}),
  };
}

// ─── Templates (list) ──────────────────────────────────────────────────────

export const FREQUENCIES = ["perSession", "weekly", "monthly", "onDemand"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const CATEGORIES = ["teaching", "studentAssessment", "feedback", "administrative", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export type TemplateRow = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  version: number;
  createdAtMs: number | null;
  updatedAtMs: number | null;
  fields: FieldDef[];
  allowedRoles: string[] | null;
  data: Data;
};

export function toTemplateRow(id: string, data: Data): TemplateRow {
  return {
    id,
    name: typeof data.name === "string" ? data.name : "Untitled",
    description: strOrNull(data.description),
    isActive: typeof data.isActive === "boolean" ? data.isActive : true,
    version: intOr(data.version, 1),
    createdAtMs: timestampMillis(data.createdAt),
    updatedAtMs: timestampMillis(data.updatedAt),
    fields: parseFields(data.fields),
    allowedRoles: parseAudience(data),
    data,
  };
}

/** trim, lower case, single spaces: the list's duplicate key (F-103). */
export function listNameKey(name: unknown): string {
  return (typeof name === "string" ? name : "").trim().toLowerCase().replace(/\s+/g, " ");
}

export type StatusFilter = "all" | "active" | "inactive";
export type SortBy = "newest" | "oldest" | "name";

/**
 * Search + status, then one card per name (active > higher version > later
 * updatedAt/createdAt), then the sort — in the Flutter order (F-103..F-106).
 */
export function visibleTemplates(rows: TemplateRow[], opts: { search: string; status: StatusFilter; sortBy: SortBy }): TemplateRow[] {
  const query = opts.search.toLowerCase();
  const filtered = rows.filter((row) => {
    const rawName = typeof row.data.name === "string" ? row.data.name : "";
    if (query && !rawName.toLowerCase().includes(query)) return false;
    if (opts.status === "active" && !row.isActive) return false;
    if (opts.status === "inactive" && row.isActive) return false;
    return true;
  });

  const timeOf = (row: TemplateRow) => row.updatedAtMs ?? row.createdAtMs ?? 0;
  const best = new Map<string, TemplateRow>();
  for (const row of filtered) {
    const key = listNameKey(row.data.name);
    const existing = best.get(key);
    if (!existing) {
      best.set(key, row);
      continue;
    }
    let replace = false;
    if (row.isActive && !existing.isActive) replace = true;
    else if (row.isActive === existing.isActive) {
      if (row.version > existing.version) replace = true;
      else if (row.version === existing.version && timeOf(row) > timeOf(existing)) replace = true;
    }
    if (replace) best.set(key, row);
  }

  const out = [...best.values()];
  out.sort((a, b) => {
    if (opts.sortBy === "name") {
      const an = (typeof a.data.name === "string" ? a.data.name : "").toLowerCase();
      const bn = (typeof b.data.name === "string" ? b.data.name : "").toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    }
    const ac = a.createdAtMs ?? 0;
    const bc = b.createdAtMs ?? 0;
    return opts.sortBy === "newest" ? bc - ac : ac - bc;
  });
  return out;
}

function enumOr<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return (values as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

/** AutoFillRule list (List or Map), normalised as AutoFillRule.toMap. */
function autoFillRules(raw: unknown): Data[] {
  const list = Array.isArray(raw) ? raw : isPlainMap(raw) ? Object.values(raw) : [];
  return list
    .filter((r): r is Data => !!r && typeof r === "object" && !Array.isArray(r))
    .map((r) => ({
      fieldId: typeof r.fieldId === "string" ? r.fieldId : "",
      sourceField: typeof r.sourceField === "string" ? r.sourceField : "teacherName",
      editable: r.editable === true,
    }));
}

/**
 * The copy Duplicate adds (FormTemplate.toMap with "(Copy)"), without the two
 * timestamps the data layer sets to the server time (F-111).
 */
export function duplicateTemplateData(row: TemplateRow): Data {
  const d = row.data;
  return {
    name: `${row.name} (Copy)`,
    description: row.description,
    frequency: enumOr(FREQUENCIES, d.frequency, "perSession"),
    category: enumOr(CATEGORIES, d.category, "other"),
    version: row.version,
    fields: Object.fromEntries(row.fields.map((f) => [f.id, fieldToMap(f)])),
    autoFillRules: autoFillRules(d.autoFillRules),
    isActive: row.isActive,
    createdBy: strOrNull(d.createdBy),
    subjectId: strOrNull(d.subjectId),
    ...(row.allowedRoles !== null ? { allowedRoles: row.allowedRoles } : {}),
    ...(typeof d.themeColor === "string" ? { themeColor: d.themeColor } : {}),
  };
}

// ─── Edit dialog + field editor (F-120..F-124) ─────────────────────────────

export const EDITOR_FIELD_TYPES = ["text", "long_text", "number", "radio", "dropdown", "multi_select", "date", "time"] as const;

/** Type badge on the edit dialog's field rows. */
export function fieldTypeLabel(type: string): string {
  switch (type) {
    case "text":
      return "Short Text";
    case "long_text":
      return "Long Text";
    case "number":
      return "Number";
    case "radio":
      return "Radio";
    case "dropdown":
      return "Dropdown";
    case "multi_select":
      return "Multi Select";
    case "date":
      return "Date";
    case "time":
      return "Time";
    default:
      return type;
  }
}

/** Type names in the field editor's picker. */
export function editorTypeLabel(type: string): string {
  if (type === "radio") return "Radio (Single Choice)";
  if (type === "multi_select") return "Multi Select (Checkboxes)";
  return fieldTypeLabel(type);
}

export function needsOptions(type: string): boolean {
  return type === "radio" || type === "dropdown" || type === "multi_select";
}

/** A new question from Add Field: 'New Question', short text, at the end. */
export function newEditorField(index: number, nowMs: number): FieldDef {
  return {
    id: `field_${nowMs}`,
    label: "New Question",
    type: "text",
    placeholder: null,
    required: false,
    order: index,
    options: null,
    conditionalLogic: null,
    validation: null,
  };
}

/** Move / delete renumber every field 0..n-1. */
export function renumber(fields: FieldDef[]): FieldDef[] {
  return fields.map((f, i) => ({ ...f, order: i }));
}

export function moveField(fields: FieldDef[], index: number, direction: -1 | 1): FieldDef[] {
  const target = index + direction;
  if (target < 0 || target >= fields.length) return fields;
  const next = [...fields];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return renumber(next);
}

export function deleteField(fields: FieldDef[], index: number): FieldDef[] {
  return renumber(fields.filter((_, i) => i !== index));
}

/** The `update` the edit dialog sends, minus updatedAt (F-122). */
export function templateEditUpdate(name: string, description: string, fields: FieldDef[]): Data {
  const map: Data = {};
  for (const f of fields) {
    map[f.id] = {
      label: f.label,
      type: f.type,
      placeholder: f.placeholder,
      required: f.required,
      order: f.order,
      ...(f.options !== null ? { options: f.options } : {}),
      ...(f.conditionalLogic !== null ? { conditionalLogic: f.conditionalLogic } : {}),
      ...(f.validation !== null ? { validation: f.validation } : {}),
    };
  }
  const trimmedDescription = description.trim();
  return { name: name.trim(), description: trimmedDescription === "" ? null : trimmedDescription, fields: map };
}

export type EditValidation = "nameEmpty" | "noFields" | null;

export function validateTemplateEdit(name: string, fields: FieldDef[]): EditValidation {
  if (name.trim() === "") return "nameEmpty";
  if (fields.length === 0) return "noFields";
  return null;
}

// ─── "Show only if" (QuestionCondition) ────────────────────────────────────

export const COND = {
  equals: "equals",
  notEquals: "not_equals",
  contains: "contains",
  containsAll: "contains_all",
  containsExactly: "contains_exactly",
  isEmpty: "is_empty",
  isNotEmpty: "is_not_empty",
} as const;

export type Condition = {
  dependsOnFieldId: string;
  condition: string;
  expectedValue: unknown;
  expectedValues: unknown[] | null;
  isVisible: boolean;
};

export function conditionFromFirestore(raw: unknown): Condition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Data;
  if (r.dependsOnFieldId === null || r.dependsOnFieldId === undefined || r.condition === null || r.condition === undefined) return null;
  const dependsOnFieldId = String(r.dependsOnFieldId).trim();
  const condition = String(r.condition).trim();
  if (!dependsOnFieldId || !condition) return null;
  return {
    dependsOnFieldId,
    condition,
    expectedValue: r.expectedValue ?? null,
    expectedValues: Array.isArray(r.expectedValues) ? [...r.expectedValues] : null,
    isVisible: typeof r.isVisible === "boolean" ? r.isVisible : true,
  };
}

export function conditionToFirestore(c: Condition): Data {
  return {
    dependsOnFieldId: c.dependsOnFieldId,
    condition: c.condition,
    expectedValue: c.expectedValue === undefined ? null : c.expectedValue,
    expectedValues: c.expectedValues,
    isVisible: c.isVisible,
  };
}

export function needsValue(condition: string): boolean {
  return condition !== COND.isEmpty && condition !== COND.isNotEmpty;
}

export function usesExpectedValues(condition: string, multiSelect: boolean): boolean {
  if (condition === COND.containsAll || condition === COND.containsExactly) return true;
  return condition === COND.contains && multiSelect;
}

/** QuestionCondition.isComplete (the builder's save check). */
export function conditionComplete(c: Condition): boolean {
  if (!needsValue(c.condition)) return true;
  if (c.expectedValues && c.expectedValues.length > 0) return true;
  const value = c.expectedValue;
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

const SINGLE_CHOICE = new Set(["radio", "dropdown"]);
const MULTI_CHOICE = new Set(["multi_select", "checkbox", "checkboxes"]);

export function isMultiChoiceType(type: string): boolean {
  return MULTI_CHOICE.has(type);
}

/** Comparisons offered in the edit dialog's field editor, by the parent's stored type. */
export function editorConditionsFor(parentType: string): string[] {
  if (SINGLE_CHOICE.has(parentType)) return [COND.equals, COND.notEquals, COND.isNotEmpty, COND.isEmpty];
  if (MULTI_CHOICE.has(parentType)) return [COND.contains, COND.containsAll, COND.containsExactly, COND.isNotEmpty, COND.isEmpty];
  return [COND.equals, COND.notEquals, COND.contains, COND.isNotEmpty, COND.isEmpty];
}

/** Comparisons offered in the builder, by the parent question's builder type. */
export function builderConditionsFor(parentType: QuestionType): string[] {
  switch (parentType) {
    case "multipleChoice":
    case "dropdown":
      return [COND.equals, COND.notEquals, COND.isNotEmpty, COND.isEmpty];
    case "checkboxes":
      return [COND.contains, COND.containsAll, COND.containsExactly, COND.isNotEmpty, COND.isEmpty];
    case "fileUpload":
      return [COND.isNotEmpty, COND.isEmpty];
    default:
      return [COND.equals, COND.notEquals, COND.contains, COND.isNotEmpty, COND.isEmpty];
  }
}

/** Display text of a comparison ("contains" reads "includes any of" for checkboxes). */
export function conditionLabel(condition: string, multiSelect: boolean): string {
  switch (condition) {
    case COND.equals:
      return "is";
    case COND.notEquals:
      return "is not";
    case COND.contains:
      return multiSelect ? "includes any of" : "contains";
    case COND.containsAll:
      return "includes all of";
    case COND.containsExactly:
      return "is exactly";
    case COND.isEmpty:
      return "is not answered";
    case COND.isNotEmpty:
      return "is answered";
    default:
      return condition;
  }
}

/** Field editor: switching the comparison (keeps a value across single/list where it can). */
export function editorSetConditionKind(c: Condition, kind: string, multi: boolean): Condition {
  const next: Condition = { ...c, condition: kind };
  if (!needsValue(kind)) {
    next.expectedValue = null;
    next.expectedValues = null;
  } else if (usesExpectedValues(kind, multi)) {
    next.expectedValues = c.expectedValues ?? (c.expectedValue === null || c.expectedValue === undefined ? [] : [c.expectedValue]);
    next.expectedValue = null;
  } else {
    const values = c.expectedValues;
    next.expectedValue = c.expectedValue ?? (values && values.length > 0 ? values[0] : null);
    next.expectedValues = null;
  }
  return next;
}

/** Builder: switching the comparison (converts only when single/list changes). */
export function builderSetConditionKind(c: Condition, kind: string, multi: boolean): Condition {
  const wasList = usesExpectedValues(c.condition, multi);
  const isList = usesExpectedValues(kind, multi);
  const next: Condition = { ...c, condition: kind };
  if (!needsValue(kind)) {
    next.expectedValue = null;
    next.expectedValues = null;
  } else if (isList && !wasList) {
    next.expectedValues = c.expectedValue === null || c.expectedValue === undefined ? [] : [c.expectedValue];
    next.expectedValue = null;
  } else if (!isList && wasList) {
    const values = c.expectedValues;
    next.expectedValue = values && values.length > 0 ? values[0] : null;
    next.expectedValues = null;
  }
  return next;
}

export type FieldEditorDraft = {
  label: string;
  type: string;
  placeholder: string;
  required: boolean;
  options: string[];
  condition: Condition | null;
};

export type FieldEditorResult = { ok: true; field: FieldDef } | { ok: false; error: "labelEmpty" | "noOptions" | "conditionIncomplete" };

/** Field editor Save (F-123/F-124): label, options, and the rule's value checked first. */
export function saveEditorField(original: FieldDef, draft: FieldEditorDraft, earlierFields: FieldDef[]): FieldEditorResult {
  if (draft.label.trim() === "") return { ok: false, error: "labelEmpty" };
  const choice = needsOptions(draft.type);
  const options = choice ? draft.options.map((o) => o.trim()).filter((o) => o !== "") : null;
  if (choice && (!options || options.length === 0)) return { ok: false, error: "noOptions" };

  let condition = draft.condition;
  const parent = condition ? earlierFields.find((f) => f.id === condition!.dependsOnFieldId) : undefined;
  if (condition && !parent) {
    condition = null;
  } else if (condition && needsValue(condition.condition)) {
    const hasValue = condition.expectedValues !== null
      ? condition.expectedValues.length > 0
      : condition.expectedValue !== null && condition.expectedValue !== undefined && String(condition.expectedValue).trim() !== "";
    if (!hasValue) return { ok: false, error: "conditionIncomplete" };
  }

  const placeholder = draft.placeholder.trim();
  return {
    ok: true,
    field: {
      id: original.id,
      label: draft.label.trim(),
      type: draft.type,
      placeholder: placeholder === "" ? null : placeholder,
      required: draft.required,
      order: original.order,
      options,
      conditionalLogic: condition ? conditionToFirestore(condition) : null,
      validation: original.validation,
    },
  };
}

/** Field editor: the type picker clears options for non-choice types and seeds one blank for choice types. */
export function editorOptionsForType(type: string, options: string[]): string[] {
  if (!needsOptions(type)) return [];
  return options.length === 0 ? [""] : options;
}

// ─── Share link (F-115) ────────────────────────────────────────────────────

export const PUBLIC_LINK_FIELD = "public_link_enabled";

const FILE_FIELD_TYPES = new Set(["image_upload", "imageUpload", "signature", "file", "file_upload", "fileUpload"]);

/** Uri.encodeQueryComponent: spaces as '+'. */
function encodeQueryComponent(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, "+");
}

export function formShareLink(templateId: string): string {
  return `https://alluwaleducationhub.org/form/?id=${encodeQueryComponent(templateId)}`;
}

export function formHasFileQuestions(fields: unknown): boolean {
  const values = Array.isArray(fields) ? fields : isPlainMap(fields) ? Object.values(fields) : [];
  return values.some((f) => !!f && typeof f === "object" && !Array.isArray(f) && FILE_FIELD_TYPES.has(String((f as Data).type)));
}

// ─── Create Form builder (F-130..F-139) ────────────────────────────────────

export const QUESTION_TYPES = [
  "shortAnswer",
  "paragraph",
  "multipleChoice",
  "checkboxes",
  "dropdown",
  "linearScale",
  "date",
  "time",
  "fileUpload",
  "number",
  "sectionHeader",
  "imageBlock",
  "sectionBreak",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const DISPLAY_ONLY_TYPES: ReadonlySet<QuestionType> = new Set<QuestionType>(["sectionHeader", "imageBlock", "sectionBreak"]);

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  shortAnswer: "Short answer",
  paragraph: "Paragraph",
  multipleChoice: "Multiple choice",
  checkboxes: "Checkboxes",
  dropdown: "Dropdown",
  linearScale: "Linear scale",
  date: "Date",
  time: "Time",
  fileUpload: "File upload",
  number: "Number",
  sectionHeader: "Title & text",
  imageBlock: "Image",
  sectionBreak: "Section",
};

const FIRESTORE_TYPES: Record<QuestionType, string> = {
  shortAnswer: "text",
  paragraph: "long_text",
  multipleChoice: "radio",
  checkboxes: "multi_select",
  dropdown: "dropdown",
  linearScale: "scale",
  date: "date",
  time: "time",
  fileUpload: "file_upload",
  number: "number",
  sectionHeader: "heading",
  imageBlock: "image",
  sectionBreak: "section",
};

export function firestoreType(type: QuestionType): string {
  return FIRESTORE_TYPES[type];
}

/** Types offered in a card's type picker: blocks switch among blocks, questions among questions. */
export function typeChoicesFor(type: QuestionType): QuestionType[] {
  const display = DISPLAY_ONLY_TYPES.has(type);
  return QUESTION_TYPES.filter((t) => DISPLAY_ONLY_TYPES.has(t) === display);
}

export function hasOptions(type: QuestionType): boolean {
  return type === "multipleChoice" || type === "checkboxes" || type === "dropdown";
}

export type Question = {
  id: string;
  type: QuestionType;
  title: string;
  required: boolean;
  options: string[];
  scaleMin: number;
  scaleMax: number;
  scaleLabelMin: string;
  scaleLabelMax: string;
  /** Body text of a title/section block, or the image URL of an image block. */
  content: string;
  condition: Condition | null;
};

export function newQuestion(id: string, type: QuestionType, title: string): Question {
  return { id, type, title, required: false, options: ["Option 1"], scaleMin: 1, scaleMax: 5, scaleLabelMin: "", scaleLabelMax: "", content: "", condition: null };
}

/**
 * Duplicate a card: "(copy)", same settings and rule. The block's text or
 * image comes along too (the Flutter copy left it behind).
 */
export function duplicateQuestion(q: Question, newId: string): Question {
  return {
    ...q,
    id: newId,
    title: `${q.title} (copy)`,
    options: [...q.options],
    condition: q.condition ? { ...q.condition, expectedValues: q.condition.expectedValues ? [...q.condition.expectedValues] : null } : null,
  };
}

/** Insert below the focused card (or at the end); returns the list and the new focus. */
export function insertQuestion(list: Question[], focused: number | null, q: Question): { list: Question[]; focused: number } {
  const next = [...list];
  if (focused !== null) {
    next.splice(focused + 1, 0, q);
    return { list: next, focused: focused + 1 };
  }
  next.push(q);
  return { list: next, focused: next.length - 1 };
}

export function deleteQuestion(list: Question[], index: number, focused: number | null): { list: Question[]; focused: number | null } {
  if (list.length <= 1) return { list, focused };
  const next = list.filter((_, i) => i !== index);
  return { list: next, focused: focused !== null && focused >= next.length ? next.length - 1 : focused };
}

/** ReorderableListView.onReorder semantics with an already-adjusted target index. */
export function reorderQuestion(list: Question[], from: number, to: number, focused: number | null): { list: Question[]; focused: number | null } {
  if (from === to || to < 0 || to >= list.length) return { list, focused };
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  let f = focused;
  if (f === from) f = to;
  else if (f !== null && f > from && f <= to) f -= 1;
  else if (f !== null && f < from && f >= to) f += 1;
  return { list: next, focused: f };
}

/** Earlier answerable questions, plus the current parent if a move put it below (F-136). */
export function conditionCandidates(list: Question[], index: number): Question[] {
  const self = list[index];
  const candidates = list.slice(0, index).filter((q) => !DISPLAY_ONLY_TYPES.has(q.type));
  const parent = self?.condition ? list.find((q) => q.id === self.condition!.dependsOnFieldId && q.id !== self.id) : undefined;
  if (parent && !candidates.includes(parent)) candidates.push(parent);
  return candidates;
}

export function conditionParentExists(q: Question, list: Question[]): boolean {
  const parentId = q.condition?.dependsOnFieldId;
  if (!parentId || parentId === q.id) return false;
  return list.some((other) => other.id === parentId);
}

/** Index of the first question whose rule still needs an answer, or -1 (F-138). */
export function firstIncompleteRule(list: Question[]): number {
  return list.findIndex((q) => q.condition !== null && conditionParentExists(q, list) && !conditionComplete(q.condition));
}

/** Builder fields, as FormFieldDefinition (1-based order) (F-138). */
export function builderFields(list: Question[]): FieldDef[] {
  return list.map((q, i) => {
    const display = DISPLAY_ONLY_TYPES.has(q.type);
    return {
      id: q.id,
      label: q.title,
      type: firestoreType(q.type),
      placeholder: display ? q.content : q.title,
      required: display ? false : q.required,
      order: i + 1,
      options: hasOptions(q.type) ? [...q.options] : null,
      conditionalLogic: q.condition && conditionParentExists(q, list) ? conditionToFirestore(q.condition) : null,
      validation: q.type === "linearScale" || q.type === "number" ? { min: q.scaleMin, max: q.scaleMax } : null,
    };
  });
}

export const THEME_COLORS = ["#673AB7", "#1A73E8", "#0F9D58", "#F4B400", "#DB4437", "#FF6D00", "#00ACC1", "#AB47BC"];

/** "PerSession" — the builder labels enum names by capitalising the first letter. */
export function capitalizeFirst(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export type BuilderSettings = {
  title: string;
  description: string;
  frequency: Frequency;
  category: Category;
  roles: Record<string, boolean>;
  themeColor: string;
};

export const DEFAULT_BUILDER_ROLES: Record<string, boolean> = { teacher: true, admin: false, coach: false, student: false, parent: false };

/** Picked roles in the chip order; none picked means ['teacher']. */
export function builderRoles(roles: Record<string, boolean>): string[] {
  const active = Object.keys(DEFAULT_BUILDER_ROLES).filter((key) => roles[key]);
  return active.length > 0 ? active : ["teacher"];
}

/**
 * The new template document (FormTemplate.toMap as the versioned save writes
 * it) without version, timestamps and createdBy, which the save fills in.
 */
export function builderTemplateData(settings: BuilderSettings, questions: Question[]): Data {
  const fields = builderFields(questions);
  return {
    name: settings.title.trim(),
    description: settings.description.trim(),
    frequency: settings.frequency,
    category: settings.category,
    fields: Object.fromEntries(fields.map((f) => [f.id, fieldToMap(f)])),
    autoFillRules: [],
    isActive: true,
    subjectId: null,
    allowedRoles: builderRoles(settings.roles),
    themeColor: settings.themeColor,
  };
}

/** saveTemplateWithVersioning: same trimmed lower-case name → deactivate the active ones, version = max + 1. */
export function versioningPlan(existing: Array<{ id: string; data: Data }>, name: string): { deactivateIds: string[]; version: number } {
  const key = name.trim().toLowerCase();
  let maxVersion = 0;
  const deactivateIds: string[] = [];
  for (const { id, data } of existing) {
    const docName = (typeof data.name === "string" ? data.name : "").trim().toLowerCase();
    if (docName !== key) continue;
    const version = intOr(data.version, 0);
    if (version > maxVersion) maxVersion = version;
    if (data.isActive === true) deactivateIds.push(id);
  }
  return { deactivateIds, version: maxVersion + 1 };
}

/** settings/form_config field kept in sync for scheduled forms; on-demand forms have none. */
export function formConfigField(frequency: Frequency): string | null {
  switch (frequency) {
    case "perSession":
      return "dailyTemplateId";
    case "weekly":
      return "weeklyTemplateId";
    case "monthly":
      return "monthlyTemplateId";
    default:
      return null;
  }
}

// ─── Image block upload (F-135) ────────────────────────────────────────────

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, "_");
}

export function imageContentType(fileName: string): string {
  const ext = fileName.toLowerCase().split(".").pop();
  switch (ext) {
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "heic":
      return "image/heic";
    default:
      return "image/jpeg";
  }
}

export function formImagePath(uid: string, nowMs: number, fileName: string): string {
  return `form_images/${uid}/${nowMs}_${safeFileName(fileName)}`;
}
