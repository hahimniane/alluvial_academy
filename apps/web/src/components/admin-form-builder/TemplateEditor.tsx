"use client";

import { ArrowDown, ArrowUp, Check, HelpCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { tr } from "@/lib/i18n";
import {
  EDITOR_FIELD_TYPES,
  conditionFromFirestore,
  conditionLabel,
  deleteField,
  editorConditionsFor,
  editorOptionsForType,
  editorSetConditionKind,
  editorTypeLabel,
  fieldTypeLabel,
  isMultiChoiceType,
  moveField,
  needsOptions,
  newEditorField,
  saveEditorField,
  usesExpectedValues,
  needsValue,
  validateTemplateEdit,
  type Condition,
  type FieldDef,
  type TemplateRow,
} from "@/lib/adminFormBuilder";
import { saveTemplateEdit } from "@/lib/adminFormBuilderData";
import { ConfirmDialog, Dialog, PrimaryButton, TextButton, type Toast } from "./ui";

const inputClass = "w-full rounded-lg border border-[#D1D5DB] px-3 py-2.5 text-sm text-[#111827] outline-none focus:border-[#673AB7] focus:ring-1 focus:ring-[#673AB7]";
const labelClass = "mb-2 block text-sm font-semibold text-[#374151]";

/** Edit Template (F-120..F-122): name, description and the field list. */
export function TemplateEditorDialog({ row, onClose, onToast }: { row: TemplateRow; onClose: () => void; onToast: (toast: Toast) => void }) {
  const [name, setName] = useState(row.name);
  const [description, setDescription] = useState(row.description ?? "");
  const [fields, setFields] = useState<FieldDef[]>(() => row.fields.map((f) => ({ ...f, options: f.options ? [...f.options] : null })));
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  function addField() {
    const next = [...fields, newEditorField(fields.length, Date.now())];
    setFields(next);
    setEditing(next.length - 1);
  }

  async function save() {
    const problem = validateTemplateEdit(name, fields);
    if (problem === "nameEmpty") {
      onToast({ text: tr("Template name cannot be empty"), tone: "info" });
      return;
    }
    if (problem === "noFields") {
      onToast({ text: tr("Add at least one field before saving."), tone: "info" });
      return;
    }
    setSaving(true);
    try {
      await saveTemplateEdit(row.id, name, description, fields);
      onToast({ text: tr("Template updated"), tone: "ok" });
      onClose();
    } catch {
      setSaving(false);
      onToast({ text: tr("Could not save the template. Check your connection and try again."), tone: "error" });
    }
  }

  return (
    <>
      <Dialog
        title={tr("Edit Template")}
        header="purple"
        width="max-w-[600px]"
        dismissible={false}
        onClose={() => !saving && editing === null && deleting === null && onClose()}
        footer={
          <>
            <TextButton onClick={onClose} disabled={saving}>
              {tr("Cancel")}
            </TextButton>
            <PrimaryButton onClick={save} busy={saving}>
              {tr("Save Changes")}
            </PrimaryButton>
          </>
        }
      >
        <div className="max-h-[560px] px-6 py-6">
          <label className={labelClass} htmlFor="tpl-name">
            {tr("Template Name")}
          </label>
          <input id="tpl-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Enter template name")} />
          <label className={`${labelClass} mt-5`} htmlFor="tpl-desc">
            {tr("Description")}
          </label>
          <textarea id="tpl-desc" rows={3} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tr("Enter template description")} />

          <div className="mt-6 flex items-center justify-between">
            <h3 className="text-base font-semibold text-[#1F2937]">{tr("Form Fields ({count})", { count: fields.length })}</h3>
            <button type="button" onClick={addField} className="inline-flex items-center gap-1.5 rounded-md bg-[#673AB7] px-4 py-2 text-sm font-semibold text-white hover:opacity-95">
              <Plus size={18} />
              {tr("Add Field")}
            </button>
          </div>

          <div className="mt-3">
            {fields.length === 0 ? (
              <div className="grid place-items-center rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] p-6 text-center">
                <HelpCircle size={40} className="text-[#9CA3AF]" />
                <p className="mt-3 text-sm text-[#4B5563]">{tr("No fields yet. Add your first field.")}</p>
              </div>
            ) : (
              fields.map((field, index) => (
                <div
                  key={field.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setEditing(index)}
                  onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && setEditing(index)}
                  className="mb-3 flex cursor-pointer items-center gap-3 rounded-lg border border-[#D1D5DB] bg-white p-4 hover:bg-[#FAFAFA]"
                >
                  <span className="rounded-md bg-[#F3F4F6] px-2.5 py-1.5 text-xs font-semibold text-[#374151]">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-sm font-semibold text-[#111827]">{field.label}</span>
                      {field.required ? <span className="rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-medium text-[#B91C1C]">{tr("Required")}</span> : null}
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <span className="rounded bg-[#EFF6FF] px-2 py-1 text-[11px] font-medium text-[#1D4ED8]">{tr(fieldTypeLabel(field.type))}</span>
                      {field.options && field.options.length > 0 ? <span className="text-[11px] text-[#4B5563]">{tr("{count} options", { count: field.options.length })}</span> : null}
                    </div>
                  </div>
                  <IconBtn label={tr("Move up")} disabled={index === 0} onClick={() => setFields(moveField(fields, index, -1))}>
                    <ArrowUp size={18} />
                  </IconBtn>
                  <IconBtn label={tr("Move down")} disabled={index === fields.length - 1} onClick={() => setFields(moveField(fields, index, 1))}>
                    <ArrowDown size={18} />
                  </IconBtn>
                  <IconBtn label={tr("Edit")} onClick={() => setEditing(index)} color="text-[#673AB7]">
                    <Pencil size={18} />
                  </IconBtn>
                  <IconBtn label={tr("Delete")} onClick={() => setDeleting(index)} color="text-[#DC2626]">
                    <Trash2 size={18} />
                  </IconBtn>
                </div>
              ))
            )}
          </div>
        </div>
      </Dialog>

      {editing !== null && fields[editing] ? (
        <FieldEditorDialog
          field={fields[editing]}
          earlierFields={fields.slice(0, editing)}
          number={editing + 1}
          onToast={onToast}
          onClose={() => setEditing(null)}
          onSave={(updated) => {
            const index = editing;
            setFields((prev) => prev.map((f, i) => (i === index ? { ...updated, order: index } : f)));
            setEditing(null);
          }}
        />
      ) : null}

      {deleting !== null && fields[deleting] ? (
        <ConfirmDialog
          title={tr("Delete Field")}
          body={tr('Are you sure you want to delete "{label}"?', { label: fields[deleting].label })}
          confirmLabel={tr("Delete")}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setFields(deleteField(fields, deleting));
            setDeleting(null);
          }}
        />
      ) : null}
    </>
  );
}

function IconBtn({ children, label, onClick, disabled = false, color = "text-[#4B5563]" }: { children: ReactNode; label: string; onClick: () => void; disabled?: boolean; color?: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${color} hover:bg-[#F3F4F6] disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent`}
    >
      {children}
    </button>
  );
}

/** Edit Field (F-123/F-124): label, type, placeholder, options, "Show only if", Required. */
function FieldEditorDialog({
  field,
  earlierFields,
  number,
  onSave,
  onClose,
  onToast,
}: {
  field: FieldDef;
  earlierFields: FieldDef[];
  number: number;
  onSave: (field: FieldDef) => void;
  onClose: () => void;
  onToast: (toast: Toast) => void;
}) {
  const [label, setLabel] = useState(field.label);
  const [type, setType] = useState(field.type);
  const [placeholder, setPlaceholder] = useState(field.placeholder ?? "");
  const [required, setRequired] = useState(field.required);
  const [options, setOptions] = useState<string[]>(() => editorOptionsForType(field.type, field.options ?? []));
  const [condition, setCondition] = useState<Condition | null>(() => conditionFromFirestore(field.conditionalLogic));
  const [textValue, setTextValue] = useState(() => {
    const c = conditionFromFirestore(field.conditionalLogic);
    return c?.expectedValue === null || c?.expectedValue === undefined ? "" : String(c.expectedValue);
  });

  // A stored type outside the picker stays selectable so saving keeps it.
  const typeChoices: string[] = (EDITOR_FIELD_TYPES as readonly string[]).includes(type) ? [...EDITOR_FIELD_TYPES] : [...EDITOR_FIELD_TYPES, type];
  const parent = condition ? earlierFields.find((f) => f.id === condition.dependsOnFieldId) ?? null : null;
  const multi = parent !== null && isMultiChoiceType(parent.type);
  const parentOptions = parent?.options ?? [];

  function save() {
    const result = saveEditorField(field, { label, type, placeholder, required, options, condition }, earlierFields);
    if (!result.ok) {
      const text =
        result.error === "labelEmpty"
          ? tr("Field label cannot be empty")
          : result.error === "noOptions"
            ? tr("Please provide at least one option")
            : tr('Question {number} has a "Show only if" rule with no answer to compare. Pick one or choose "Always show".', { number });
      onToast({ text, tone: "info" });
      return;
    }
    onSave(result.field);
  }

  function setParent(parentId: string) {
    if (!parentId) {
      setCondition(null);
    } else {
      const p = earlierFields.find((f) => f.id === parentId);
      if (!p) return;
      setCondition({ dependsOnFieldId: parentId, condition: editorConditionsFor(p.type)[0], expectedValue: null, expectedValues: null, isVisible: condition?.isVisible ?? true });
    }
    setTextValue("");
  }

  const showRule = earlierFields.length > 0 || condition !== null;
  const kinds = parent ? editorConditionsFor(parent.type) : [];

  return (
    <Dialog
      title={tr("Edit Field")}
      header="purple"
      width="max-w-[500px]"
      onClose={onClose}
      footer={
        <>
          <TextButton onClick={onClose}>{tr("Cancel")}</TextButton>
          <PrimaryButton onClick={save}>{tr("Save Field")}</PrimaryButton>
        </>
      }
    >
      <div className="px-6 py-6">
        <label className={labelClass} htmlFor="fld-label">
          {tr("Question label")}
        </label>
        <input id="fld-label" className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr("e.g. What lesson did you teach?")} />

        <label className={`${labelClass} mt-5`} htmlFor="fld-type">
          {tr("Field Type")}
        </label>
        <select
          id="fld-type"
          className={inputClass}
          value={type}
          onChange={(e) => {
            const next = e.target.value;
            setType(next);
            setOptions((prev) => editorOptionsForType(next, needsOptions(next) ? prev : []));
          }}
        >
          {typeChoices.map((t) => (
            <option key={t} value={t}>
              {tr(editorTypeLabel(t))}
            </option>
          ))}
        </select>

        <label className={`${labelClass} mt-5`} htmlFor="fld-ph">
          {tr("Placeholder (optional)")}
        </label>
        <input id="fld-ph" className={inputClass} value={placeholder} onChange={(e) => setPlaceholder(e.target.value)} placeholder={tr("e.g. Enter your answer here")} />

        {needsOptions(type) ? (
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-[#374151]">{tr("Options")}</span>
              <button type="button" onClick={() => setOptions([...options, ""])} className="inline-flex items-center gap-1 rounded px-2 py-1 text-sm font-semibold text-[#673AB7] hover:bg-[#F5F3FF]">
                <Plus size={16} />
                {tr("Add Option")}
              </button>
            </div>
            {options.map((option, index) => (
              <div key={index} className="mb-2 flex items-center gap-2">
                <input
                  className={inputClass}
                  value={option}
                  aria-label={tr("Option {number}", { number: index + 1 })}
                  placeholder={tr("Option {number}", { number: index + 1 })}
                  onChange={(e) => setOptions(options.map((o, i) => (i === index ? e.target.value : o)))}
                />
                {options.length > 1 ? (
                  <button type="button" aria-label={tr("Delete")} onClick={() => setOptions(options.filter((_, i) => i !== index))} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#DC2626] hover:bg-[#FEF2F2]">
                    <Trash2 size={18} />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {showRule ? (
          <div className="mt-5">
            <span className="mb-2 block text-sm font-semibold text-[#374151]">{condition && !condition.isVisible ? tr("Hide if") : tr("Show only if")}</span>
            <select className={inputClass} value={parent?.id ?? ""} onChange={(e) => setParent(e.target.value)} aria-label={tr("Show only if")}>
              <option value="">{tr("Always show")}</option>
              {earlierFields.map((f, i) => (
                <option key={f.id} value={f.id}>
                  {`${i + 1}. ${f.label}`}
                </option>
              ))}
            </select>
            {parent && condition ? (
              <>
                <select
                  className={`${inputClass} mt-2`}
                  aria-label={tr("Condition")}
                  value={kinds.includes(condition.condition) ? condition.condition : ""}
                  onChange={(e) => e.target.value && setCondition(editorSetConditionKind(condition, e.target.value, multi))}
                >
                  {kinds.includes(condition.condition) ? null : <option value="" disabled />}
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {tr(conditionLabel(k, multi))}
                    </option>
                  ))}
                </select>
                {needsValue(condition.condition) ? (
                  <div className="mt-2">
                    {parentOptions.length > 0 && usesExpectedValues(condition.condition, multi) ? (
                      <div className="flex flex-wrap gap-1.5">
                        {parentOptions.map((option) => {
                          const picked = condition.expectedValues ?? [];
                          const on = picked.includes(option);
                          return (
                            <button
                              key={option}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setCondition({ ...condition, expectedValues: on ? picked.filter((v) => v !== option) : [...picked, option] })}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-sm ${on ? "border-[#673AB7] bg-[#EDE7F6] text-[#4527A0]" : "border-[#D1D5DB] text-[#374151]"}`}
                            >
                              {on ? <Check size={13} /> : null}
                              {option}
                            </button>
                          );
                        })}
                      </div>
                    ) : parentOptions.length > 0 ? (
                      <select
                        className={inputClass}
                        aria-label={tr("Pick an answer")}
                        value={parentOptions.includes(String(condition.expectedValue ?? "")) ? String(condition.expectedValue) : ""}
                        onChange={(e) => setCondition({ ...condition, expectedValue: e.target.value || null })}
                      >
                        <option value="" disabled>
                          {tr("Pick an answer")}
                        </option>
                        {parentOptions.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className={inputClass}
                        value={textValue}
                        placeholder={tr("Answer")}
                        aria-label={tr("Answer")}
                        onChange={(e) => {
                          setTextValue(e.target.value);
                          setCondition({ ...condition, expectedValue: e.target.value.trim() });
                        }}
                      />
                    )}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        <label className="mt-5 flex cursor-pointer items-center gap-3 text-sm font-medium text-[#111827]">
          <input type="checkbox" className="h-4 w-4 accent-[#673AB7]" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          {tr("Required field")}
        </label>
      </div>
    </Dialog>
  );
}
