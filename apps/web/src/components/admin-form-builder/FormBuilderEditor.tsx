"use client";

import {
  AlignLeft,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  CircleDot,
  Clock,
  CloudUpload,
  Copy,
  FileText,
  GitBranch,
  Hash,
  Image as ImageIcon,
  ImagePlus,
  Palette,
  PlusCircle,
  Repeat,
  Rows3,
  SlidersHorizontal,
  Square,
  Trash2,
  Type,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { auth } from "@/lib/firebase";
import { tr } from "@/lib/i18n";
import {
  CATEGORIES,
  DEFAULT_BUILDER_ROLES,
  DISPLAY_ONLY_TYPES,
  FREQUENCIES,
  MAX_IMAGE_BYTES,
  QUESTION_TYPE_LABELS,
  THEME_COLORS,
  builderConditionsFor,
  builderSetConditionKind,
  builderTemplateData,
  conditionCandidates,
  conditionLabel,
  deleteQuestion,
  duplicateQuestion,
  firstIncompleteRule,
  hasOptions,
  insertQuestion,
  needsValue,
  newQuestion,
  reorderQuestion,
  typeChoicesFor,
  usesExpectedValues,
  type BuilderSettings,
  type Category,
  type Frequency,
  type Question,
  type QuestionType,
} from "@/lib/adminFormBuilder";
import { saveNewTemplateVersion, uploadFormImage } from "@/lib/adminFormBuilderData";
import { ConfirmDialog, Spinner, ToastView, type Toast } from "./ui";

const TYPE_ICONS: Record<QuestionType, LucideIcon> = {
  shortAnswer: AlignLeft,
  paragraph: FileText,
  multipleChoice: CircleDot,
  checkboxes: CheckSquare,
  dropdown: ChevronDown,
  linearScale: SlidersHorizontal,
  date: Calendar,
  time: Clock,
  fileUpload: CloudUpload,
  number: Hash,
  sectionHeader: Type,
  imageBlock: ImageIcon,
  sectionBreak: Rows3,
};

const FREQUENCY_LABELS: Record<Frequency, string> = { perSession: "Per session", weekly: "Weekly", monthly: "Monthly", onDemand: "On demand" };
const CATEGORY_LABELS: Record<Category, string> = {
  teaching: "Teaching reports",
  studentAssessment: "Student assessment",
  feedback: "Feedback & complaints",
  administrative: "Administrative",
  other: "Other forms",
};
const ROLE_LABELS: Record<string, string> = { teacher: "Teacher", admin: "Admin", coach: "Coach", student: "Student", parent: "Parent" };

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Create Form (F-130..F-139): the Google-Forms-style builder. Saving adds a
 * new versioned form_templates document exactly as the Flutter builder did.
 */
export function FormBuilderEditor({ onLeave, onSaved }: { onLeave: () => void; onSaved: (message: string) => void }) {
  const [settings, setSettings] = useState<BuilderSettings>(() => ({
    title: tr("Untitled Form"),
    description: "",
    frequency: "onDemand",
    category: "other",
    roles: { ...DEFAULT_BUILDER_ROLES },
    themeColor: THEME_COLORS[0],
  }));
  const [questions, setQuestions] = useState<Question[]>(() => [newQuestion(newId(), "shortAnswer", tr("New Question"))]);
  const [focused, setFocused] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const theme = settings.themeColor;

  function showToast(next: Toast) {
    setToast(next);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }

  function patchSettings(patch: Partial<BuilderSettings>) {
    setSettings((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  }

  function updateQuestion(index: number, patch: Partial<Question>) {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
    setDirty(true);
  }

  function insert(type: QuestionType, title: string) {
    const result = insertQuestion(questions, focused, newQuestion(newId(), type, title));
    setQuestions(result.list);
    setFocused(result.focused);
    setDirty(true);
  }

  function duplicate(index: number) {
    const next = [...questions];
    next.splice(index + 1, 0, duplicateQuestion(questions[index], newId()));
    setQuestions(next);
    setFocused(index + 1);
    setDirty(true);
  }

  function remove(index: number) {
    if (questions.length <= 1) return;
    const result = deleteQuestion(questions, index, focused);
    setQuestions(result.list);
    setFocused(result.focused);
    setDirty(true);
  }

  function move(from: number, to: number) {
    const result = reorderQuestion(questions, from, to, focused);
    if (result.list === questions) return;
    setQuestions(result.list);
    setFocused(result.focused);
    setDirty(true);
  }

  async function save() {
    if (settings.title.trim() === "") {
      showToast({ text: tr("Please enter a form title"), tone: "info" });
      return;
    }
    const incomplete = firstIncompleteRule(questions);
    if (incomplete >= 0) {
      setFocused(incomplete);
      showToast({ text: tr('Question {number} has a "Show only if" rule with no answer to compare. Pick one or choose "Always show".', { number: incomplete + 1 }), tone: "info" });
      return;
    }
    setSaving(true);
    try {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error("signed out");
      const { replaced } = await saveNewTemplateVersion(builderTemplateData(settings, questions), settings.frequency, uid);
      setDirty(false);
      onSaved(replaced > 0 ? tr("Form saved. Older versions of this form were turned off.") : tr("Form saved"));
    } catch {
      setSaving(false);
      showToast({ text: tr("Could not save the form. Check your connection and try again."), tone: "error" });
    }
  }

  function back() {
    if (dirty) setConfirmLeave(true);
    else onLeave();
  }

  // Leaving the page with unsaved work asks the browser to confirm.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#F0EBF8]">
      <header className="relative z-10 flex h-16 shrink-0 items-center gap-3 bg-white px-4 shadow-[0_2px_4px_rgba(0,0,0,0.05)]">
        <button type="button" onClick={back} aria-label={tr("Back")} className="grid h-10 w-10 place-items-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6]">
          <ArrowLeft size={22} />
        </button>
        <FileText size={30} style={{ color: theme }} />
        <h1 className="min-w-0 flex-1 truncate text-lg text-[#1F2937]">{settings.title === "" ? tr("Untitled Form") : settings.title}</h1>
        {dirty ? <span className="hidden text-xs text-[#6B7280] sm:inline">{tr("Unsaved changes")}</span> : null}
        <div className="relative">
          <button
            type="button"
            aria-label={tr("Theme colour")}
            aria-expanded={paletteOpen}
            onClick={() => setPaletteOpen((v) => !v)}
            className="grid h-8 w-8 place-items-center rounded-full text-white"
            style={{ backgroundColor: theme }}
          >
            <Palette size={16} />
          </button>
          {paletteOpen ? (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setPaletteOpen(false)} aria-hidden />
              <div role="menu" className="absolute right-0 top-10 z-20 w-40 rounded-md border border-[#E5E7EB] bg-white py-1 shadow-lg">
                {THEME_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="menuitemradio"
                    aria-checked={c === theme}
                    onClick={() => {
                      patchSettings({ themeColor: c });
                      setPaletteOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#F9FAFB]"
                  >
                    <span className="h-5 w-5 rounded-full" style={{ backgroundColor: c, outline: c === theme ? "2px solid #000" : undefined, outlineOffset: 1 }} />
                    {c === theme ? <span className="text-[#374151]">{tr("Selected")}</span> : null}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex min-w-[84px] items-center justify-center rounded-md px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-70"
          style={{ backgroundColor: theme }}
        >
          {saving ? <Spinner light /> : tr("Save")}
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto pb-24" onMouseDown={(e) => e.target === e.currentTarget && setFocused(null)}>
        <div className="mx-auto flex max-w-[770px] items-start gap-3 px-3" onMouseDown={(e) => e.target === e.currentTarget && setFocused(null)}>
          <div className="min-w-0 flex-1">
            <HeaderCard settings={settings} theme={theme} onChange={patchSettings} onFocus={() => setFocused(null)} />
            <div className="mt-3">
              {questions.map((q, index) => (
                <QuestionCard
                  key={q.id}
                  question={q}
                  index={index}
                  questions={questions}
                  theme={theme}
                  active={focused === index}
                  onFocus={() => setFocused(index)}
                  onChange={(patch) => updateQuestion(index, patch)}
                  onDuplicate={() => duplicate(index)}
                  onDelete={() => remove(index)}
                  onMove={(dir) => move(index, index + dir)}
                  onToast={showToast}
                  dragging={dragFrom === index}
                  onDragStart={() => setDragFrom(index)}
                  onDragEnd={() => setDragFrom(null)}
                  onDropHere={() => {
                    if (dragFrom !== null) move(dragFrom, index);
                    setDragFrom(null);
                  }}
                />
              ))}
            </div>
          </div>
          <nav aria-label={tr("Add to form")} className="sticky top-3 mt-3 flex w-[50px] shrink-0 flex-col items-center rounded-lg bg-white py-1 shadow-[0_2px_5px_rgba(0,0,0,0.12)]">
            <SideButton label={tr("Add question")} onClick={() => insert("shortAnswer", tr("New Question"))}>
              <PlusCircle size={22} />
            </SideButton>
            <hr className="my-0.5 w-7 border-[#E5E7EB]" />
            <SideButton label={tr("Add title")} onClick={() => insert("sectionHeader", "Title")}>
              <Type size={22} />
            </SideButton>
            <SideButton label={tr("Add image")} onClick={() => insert("imageBlock", "Image")}>
              <ImageIcon size={22} />
            </SideButton>
            <hr className="my-0.5 w-7 border-[#E5E7EB]" />
            <SideButton label={tr("Add section")} onClick={() => insert("sectionBreak", "Section")}>
              <Rows3 size={22} />
            </SideButton>
          </nav>
        </div>
      </div>

      {confirmLeave ? (
        <ConfirmDialog
          title={tr("Unsaved changes")}
          body={tr("You have unsaved changes. Leave without saving?")}
          confirmLabel={tr("Leave")}
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            setConfirmLeave(false);
            setDirty(false);
            onLeave();
          }}
        />
      ) : null}
      <ToastView toast={toast} />
    </div>
  );
}

function SideButton({ children, label, onClick }: { children: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="grid h-11 w-11 place-items-center rounded-full text-[#374151] hover:bg-[#F3F4F6]">
      {children}
    </button>
  );
}

function HeaderCard({ settings, theme, onChange, onFocus }: { settings: BuilderSettings; theme: string; onChange: (patch: Partial<BuilderSettings>) => void; onFocus: () => void }) {
  return (
    <section className="mt-3 overflow-hidden rounded-lg bg-white shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
      <div className="h-2.5" style={{ backgroundColor: theme }} />
      <div className="p-6">
        <input
          aria-label={tr("Form title")}
          value={settings.title}
          placeholder={tr("Untitled Form")}
          onFocus={onFocus}
          onChange={(e) => onChange({ title: e.target.value })}
          className="w-full border-b border-transparent pb-1 text-[32px] leading-tight text-[#111827] outline-none focus:border-[#D1D5DB]"
        />
        <AutoTextarea
          ariaLabel={tr("Form description")}
          value={settings.description}
          placeholder={tr("Form description")}
          onFocus={onFocus}
          onChange={(v) => onChange({ description: v })}
          className="mt-2 w-full resize-none border-b border-transparent text-sm text-[#111827] outline-none focus:border-[#D1D5DB]"
        />
        <hr className="my-6 border-[#E5E7EB]" />
        <h2 className="text-base font-medium text-[#374151]">{tr("Form settings")}</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs text-[#4B5563]">{tr("Frequency")}</span>
            <select value={settings.frequency} onChange={(e) => onChange({ frequency: e.target.value as Frequency })} className="w-full rounded border border-[#D1D5DB] bg-white px-3 py-2 text-sm">
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {tr(FREQUENCY_LABELS[f])}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-[#4B5563]">{tr("Category")}</span>
            <select value={settings.category} onChange={(e) => onChange({ category: e.target.value as Category })} className="w-full rounded border border-[#D1D5DB] bg-white px-3 py-2 text-sm">
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {tr(CATEGORY_LABELS[c])}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mb-2 mt-4 text-xs text-[#4B5563]">{tr("Who can fill this form")}</p>
        <div className="flex flex-wrap gap-3">
          {Object.keys(DEFAULT_BUILDER_ROLES).map((role) => {
            const on = settings.roles[role];
            return (
              <button
                key={role}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ roles: { ...settings.roles, [role]: !on } })}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm"
                style={on ? { borderColor: theme, backgroundColor: `${theme}33`, color: theme, fontWeight: 700 } : { borderColor: "#D1D5DB", color: "#1F2937" }}
              >
                {on ? <Check size={14} /> : null}
                {tr(ROLE_LABELS[role])}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function AutoTextarea({
  value,
  onChange,
  placeholder,
  className,
  onFocus,
  ariaLabel,
  minRows = 1,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  onFocus?: () => void;
  ariaLabel: string;
  minRows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return <textarea ref={ref} aria-label={ariaLabel} rows={minRows} value={value} placeholder={placeholder} onFocus={onFocus} onChange={(e) => onChange(e.target.value)} className={className} />;
}

type CardProps = {
  question: Question;
  index: number;
  questions: Question[];
  theme: string;
  active: boolean;
  onFocus: () => void;
  onChange: (patch: Partial<Question>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onToast: (toast: Toast) => void;
  dragging: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropHere: () => void;
};

function QuestionCard(props: CardProps) {
  const { question: q, index, questions, theme, active } = props;
  const parent = q.condition ? questions.find((other) => other.id === q.condition!.dependsOnFieldId && other.id !== q.id) ?? null : null;
  const display = DISPLAY_ONLY_TYPES.has(q.type);

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        props.onDropHere();
      }}
      className={`mb-3 flex rounded-lg bg-white transition-shadow ${active ? "shadow-[0_1px_5px_rgba(0,0,0,0.2)]" : "shadow-[0_1px_2px_rgba(0,0,0,0.05)]"} ${props.dragging ? "opacity-60" : ""}`}
    >
      <div className="shrink-0 rounded-l-lg transition-all" style={{ width: active ? 6 : 0, backgroundColor: theme }} />
      <div className="min-w-0 flex-1 cursor-pointer p-6" onMouseDown={() => !active && props.onFocus()}>
        {active ? (
          <EditMode {...props} parent={parent} display={display} />
        ) : (
          <>
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-base text-[#1F2937]">{q.title === "" ? tr("Question") : q.title}</p>
              {q.required ? <span className="text-base text-[#DC2626]">{tr("Required")}</span> : null}
            </div>
            {parent && q.condition ? (
              <p className="mt-1.5 flex items-center gap-1 truncate text-xs text-[#374151]">
                <GitBranch size={14} className="shrink-0 text-[#4B5563]" />
                {`${q.condition.isVisible ? tr("Show only if") : tr("Hide if")}: ${questionLabel(parent, questions)}`}
              </p>
            ) : null}
            <div className="pointer-events-none mt-4">
              <InputPreview question={q} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function questionLabel(q: Question, questions: Question[]): string {
  const number = questions.indexOf(q) + 1;
  const title = q.title.trim() === "" ? tr("Question") : q.title.trim();
  return `${number}. ${title}`;
}

function EditMode(props: CardProps & { parent: Question | null; display: boolean }) {
  const { question: q, index, questions, theme, display } = props;
  const choices = typeChoicesFor(q.type);
  return (
    <div>
      <div className="flex items-center justify-center gap-1">
        <button
          type="button"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", q.id);
            props.onDragStart();
          }}
          onDragEnd={props.onDragEnd}
          aria-label={tr("Drag to reorder")}
          title={tr("Drag to reorder")}
          className="flex h-5 w-10 cursor-grab items-center justify-center gap-[3px] rounded bg-[#E5E7EB]"
        >
          {Array.from({ length: 6 }).map((_, i) => (
            <span key={i} className="h-[3px] w-[3px] rounded-full bg-[#9CA3AF]" />
          ))}
        </button>
      </div>
      <div className="mt-2 flex flex-col gap-4 sm:flex-row">
        <div className="min-w-0 flex-[3] bg-[#F8F9FA] p-3">
          <input
            aria-label={tr("Question")}
            value={q.title}
            placeholder={tr("Question")}
            onChange={(e) => props.onChange({ title: e.target.value })}
            className="w-full bg-transparent text-base outline-none"
            autoFocus
          />
        </div>
        <div className="relative flex-[2]">
          <TypePicker value={q.type} choices={choices} onChange={(type) => props.onChange({ type })} />
        </div>
      </div>

      <div className="mt-4">
        <EditorContent {...props} />
      </div>

      <ConditionEditor {...props} />

      <hr className="mt-6 border-[#E5E7EB]" />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
        <ToolButton label={tr("Move up")} disabled={index === 0} onClick={() => props.onMove(-1)}>
          <ArrowUp size={20} />
        </ToolButton>
        <ToolButton label={tr("Move down")} disabled={index === questions.length - 1} onClick={() => props.onMove(1)}>
          <ArrowDown size={20} />
        </ToolButton>
        <ToolButton label={tr("Duplicate")} onClick={props.onDuplicate}>
          <Copy size={20} />
        </ToolButton>
        <ToolButton label={tr("Delete")} disabled={questions.length <= 1} onClick={props.onDelete}>
          <Trash2 size={20} />
        </ToolButton>
        <span className="mx-2 h-6 w-px bg-[#D1D5DB]" />
        {!display ? (
          <label className="flex items-center gap-2 text-[13px] text-[#111827]">
            {tr("Required")}
            <button
              type="button"
              role="switch"
              aria-checked={q.required}
              aria-label={tr("Required")}
              onClick={() => props.onChange({ required: !q.required })}
              className="relative h-6 w-11 rounded-full transition-colors"
              style={{ backgroundColor: q.required ? theme : "#D1D5DB" }}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${q.required ? "left-[22px]" : "left-0.5"}`} />
            </button>
          </label>
        ) : null}
      </div>
    </div>
  );
}

function ToolButton({ children, label, onClick, disabled = false }: { children: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-10 w-10 place-items-center rounded-full text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function TypePicker({ value, choices, onChange }: { value: QuestionType; choices: QuestionType[]; onChange: (type: QuestionType) => void }) {
  const [open, setOpen] = useState(false);
  const Icon = TYPE_ICONS[value];
  return (
    <>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={tr("Question type")}
        onClick={() => setOpen((v) => !v)}
        className="flex h-12 w-full items-center gap-3 rounded border border-[#D1D5DB] bg-white px-3 text-left text-[13px]"
      >
        <Icon size={20} className="text-[#374151]" />
        <span className="flex-1">{tr(QUESTION_TYPE_LABELS[value])}</span>
        <ChevronDown size={18} className="text-[#6B7280]" />
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden />
          <ul role="listbox" className="absolute left-0 right-0 top-12 z-20 max-h-80 overflow-y-auto rounded-md border border-[#E5E7EB] bg-white py-1 shadow-lg">
            {choices.map((type) => {
              const ChoiceIcon = TYPE_ICONS[type];
              return (
                <li key={type}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={type === value}
                    onClick={() => {
                      onChange(type);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px] hover:bg-[#F3F4F6] ${type === value ? "bg-[#F5F3FF]" : ""}`}
                  >
                    <ChoiceIcon size={20} className="text-[#374151]" />
                    {tr(QUESTION_TYPE_LABELS[type])}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </>
  );
}

function EditorContent(props: CardProps) {
  const { question: q } = props;
  if (hasOptions(q.type)) return <OptionsEditor {...props} />;
  if (q.type === "linearScale") return <ScaleEditor {...props} />;
  if (q.type === "sectionHeader" || q.type === "sectionBreak") {
    return (
      <AutoTextarea
        ariaLabel={tr("Text shown under the title (optional)")}
        value={q.content}
        minRows={3}
        placeholder={tr("Text shown under the title (optional)")}
        onChange={(v) => props.onChange({ content: v })}
        className="mt-2 w-full resize-none border-b border-[#D1D5DB] text-sm outline-none focus:border-[#6B7280]"
      />
    );
  }
  if (q.type === "imageBlock") return <ImageBlockEditor {...props} />;
  return <InputPreview question={q} editing />;
}

function OptionsEditor({ question: q, onChange }: CardProps) {
  const marker = (index: number) =>
    q.type === "multipleChoice" ? <CircleDot size={20} className="shrink-0 text-[#9CA3AF]" /> : q.type === "checkboxes" ? <Square size={20} className="shrink-0 text-[#9CA3AF]" /> : <span className="w-5 shrink-0 text-sm text-[#9CA3AF]">{index + 1}.</span>;
  return (
    <div>
      {q.options.map((option, index) => (
        <div key={index} className="mb-2 flex items-center gap-3">
          {marker(index)}
          <input
            aria-label={tr("Option {number}", { number: index + 1 })}
            value={option}
            onChange={(e) => onChange({ options: q.options.map((o, i) => (i === index ? e.target.value : o)) })}
            className="min-w-0 flex-1 border-b border-transparent py-2 text-sm outline-none hover:border-[#E5E7EB] focus:border-[#9CA3AF]"
          />
          {q.options.length > 1 ? (
            <button type="button" aria-label={tr("Remove option")} onClick={() => onChange({ options: q.options.filter((_, i) => i !== index) })} className="grid h-8 w-8 place-items-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6]">
              <X size={18} />
            </button>
          ) : null}
        </div>
      ))}
      <button type="button" onClick={() => onChange({ options: [...q.options, `Option ${q.options.length + 1}`] })} className="flex items-center gap-3 py-2 text-sm text-[#4B5563] hover:text-[#111827]">
        <span className="w-5" />
        {tr("Add option")}
      </button>
    </div>
  );
}

function ScaleEditor({ question: q, onChange }: CardProps) {
  return (
    <div>
      <div className="flex items-center gap-4 text-sm">
        <select aria-label={tr("Lowest value")} value={q.scaleMin} onChange={(e) => onChange({ scaleMin: Number(e.target.value) })} className="w-16 border-b border-[#D1D5DB] bg-white py-1 outline-none">
          {[0, 1].map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <span className="text-[#374151]">{tr("to")}</span>
        <select aria-label={tr("Highest value")} value={q.scaleMax} onChange={(e) => onChange({ scaleMax: Number(e.target.value) })} className="w-16 border-b border-[#D1D5DB] bg-white py-1 outline-none">
          {Array.from({ length: 9 }, (_, i) => i + 2).map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-3 flex gap-6">
        {(["scaleLabelMin", "scaleLabelMax"] as const).map((key) => (
          <label key={key} className="flex flex-1 items-center gap-1 border-b border-[#D1D5DB] text-sm focus-within:border-[#6B7280]">
            <span className="text-[#9CA3AF]">{key === "scaleLabelMin" ? q.scaleMin : q.scaleMax}</span>
            <input
              aria-label={key === "scaleLabelMin" ? tr("Label for the lowest value (optional)") : tr("Label for the highest value (optional)")}
              value={q[key]}
              placeholder={tr("Label (optional)")}
              onChange={(e) => onChange({ [key]: e.target.value } as Partial<Question>)}
              className="min-w-0 flex-1 py-2 outline-none placeholder:text-xs"
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function ImageBlockEditor({ question: q, onChange }: CardProps) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setBroken(false), [q.content]);

  async function upload(file: File) {
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError(tr("That file could not be read."));
      return;
    }
    // Storage rules cap uploads at 10 MB; say so instead of a permission error.
    if (file.size > MAX_IMAGE_BYTES) {
      setError(tr("That image is larger than 10 MB. Pick a smaller one."));
      return;
    }
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setError(tr("Sign in again to upload an image."));
      return;
    }
    setUploading(true);
    setProgress(0);
    try {
      const url = await uploadFormImage(file, uid, setProgress);
      onChange({ content: url });
    } catch {
      setError(tr("The image could not be uploaded. Check your connection and try again."));
    } finally {
      setUploading(false);
      setProgress(0);
    }
  }

  return (
    <div className="mt-2">
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void upload(file);
        }}
      />
      {uploading ? (
        <div>
          <div className="h-1 w-full overflow-hidden rounded bg-[#E5E7EB]">
            <div className={`h-full bg-[#673AB7] ${progress === 0 ? "w-1/3 animate-pulse" : ""}`} style={progress === 0 ? undefined : { width: `${Math.round(progress * 100)}%` }} />
          </div>
          <p className="mt-2 text-xs text-[#4B5563]">{tr("Uploading… {percent}%", { percent: Math.round(progress * 100) })}</p>
        </div>
      ) : q.content === "" ? (
        <button type="button" onClick={() => input.current?.click()} className="flex w-full flex-col items-center rounded border border-[#D1D5DB] bg-[#F9FAFB] py-7 hover:bg-[#F3F4F6]">
          <ImagePlus size={28} className="text-[#6B7280]" />
          <span className="mt-2 text-sm text-[#374151]">{tr("Upload an image")}</span>
          <span className="mt-0.5 text-xs text-[#6B7280]">{tr("PNG, JPG or GIF, up to 10 MB")}</span>
        </button>
      ) : (
        <div>
          {broken ? (
            <div className="flex h-20 items-center rounded bg-[#F3F4F6] px-3 text-[13px] text-[#4B5563]">{tr("This image could not be loaded.")}</div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={q.content} alt="" className="max-h-[200px] max-w-full rounded object-contain" onError={() => setBroken(true)} />
          )}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => input.current?.click()} className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium text-[#673AB7] hover:bg-[#F5F3FF]">
              <Repeat size={16} />
              {tr("Replace")}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                onChange({ content: "" });
              }}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
            >
              <X size={16} />
              {tr("Remove")}
            </button>
          </div>
        </div>
      )}
      {error ? <p className="mt-1.5 text-xs text-[#B91C1C]">{error}</p> : null}
    </div>
  );
}

function ConditionEditor(props: CardProps & { parent: Question | null }) {
  const { question: q, index, questions, parent, onChange } = props;
  const candidates = conditionCandidates(questions, index);
  const condition = q.condition;
  if (candidates.length === 0 && condition === null) return null;
  const multi = parent?.type === "checkboxes";
  const kinds = parent ? builderConditionsFor(parent.type) : [];
  const kindChoices = condition && parent ? [...kinds, ...(kinds.includes(condition.condition) ? [] : [condition.condition])] : [];

  function setParent(parentId: string) {
    if (!parentId) {
      onChange({ condition: null });
      return;
    }
    const p = questions.find((other) => other.id === parentId);
    if (!p) return;
    onChange({ condition: { dependsOnFieldId: parentId, condition: builderConditionsFor(p.type)[0], expectedValue: null, expectedValues: null, isVisible: condition?.isVisible ?? true } });
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <GitBranch size={18} className="text-[#374151]" />
      <span className="text-[13px] text-[#1F2937]">{condition && !condition.isVisible ? tr("Hide if") : tr("Show only if")}</span>
      <select aria-label={tr("Show only if")} value={parent?.id ?? ""} onChange={(e) => setParent(e.target.value)} className="h-10 w-60 rounded border border-[#D1D5DB] bg-white px-2 text-[13px]">
        <option value="">{tr("Always show")}</option>
        {candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {questionLabel(c, questions)}
          </option>
        ))}
      </select>
      {condition && parent ? (
        <>
          <select
            aria-label={tr("Condition")}
            value={condition.condition}
            onChange={(e) => onChange({ condition: builderSetConditionKind(condition, e.target.value, multi) })}
            className="h-10 w-[170px] rounded border border-[#D1D5DB] bg-white px-2 text-[13px]"
          >
            {kindChoices.map((k) => (
              <option key={k} value={k}>
                {tr(conditionLabel(k, multi))}
              </option>
            ))}
          </select>
          {needsValue(condition.condition) ? <ConditionValue question={q} parent={parent} onChange={onChange} multi={multi} /> : null}
        </>
      ) : null}
    </div>
  );
}

function ConditionValue({ question: q, parent, onChange, multi }: { question: Question; parent: Question; onChange: (patch: Partial<Question>) => void; multi: boolean }) {
  const condition = q.condition!;
  if (usesExpectedValues(condition.condition, multi)) {
    const picked = condition.expectedValues ?? [];
    const options = [...parent.options, ...picked.map(String).filter((v) => !parent.options.includes(v))];
    return (
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const on = picked.includes(option);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={on}
              onClick={() => {
                const next = picked.filter((v) => v !== option);
                if (!on) next.push(option);
                onChange({ condition: { ...condition, expectedValues: next } });
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs ${on ? "border-[#673AB7] bg-[#EDE7F6] text-[#4527A0]" : "border-[#D1D5DB] text-[#374151]"}`}
            >
              {on ? <Check size={12} /> : null}
              {option}
            </button>
          );
        })}
      </div>
    );
  }
  if (hasOptions(parent.type)) {
    const current = condition.expectedValue === null || condition.expectedValue === undefined ? null : String(condition.expectedValue);
    const options = [...parent.options, ...(current !== null && !parent.options.includes(current) ? [current] : [])];
    return (
      <select
        aria-label={tr("Pick an answer")}
        value={current ?? ""}
        onChange={(e) => onChange({ condition: { ...condition, expectedValue: e.target.value } })}
        className="h-10 w-[200px] rounded border border-[#D1D5DB] bg-white px-2 text-[13px]"
      >
        <option value="" disabled>
          {tr("Pick an answer")}
        </option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      key={`condition_${parent.id}_${condition.condition}`}
      aria-label={tr("Answer")}
      defaultValue={condition.expectedValue === null || condition.expectedValue === undefined ? "" : String(condition.expectedValue)}
      placeholder={tr("Answer")}
      onChange={(e) => onChange({ condition: { ...condition, expectedValue: e.target.value } })}
      className="h-10 w-[200px] rounded border border-[#9CA3AF] px-2.5 text-[13px] outline-none focus:border-[#673AB7]"
    />
  );
}

function InputPreview({ question: q, editing = false }: { question: Question; editing?: boolean }) {
  const line = editing ? "border-b border-dotted border-[#9CA3AF]" : "";
  switch (q.type) {
    case "shortAnswer":
      return <p className={`w-1/2 py-2 text-sm text-[#6B7280] ${line}`}>{tr("Short answer text")}</p>;
    case "paragraph":
      return <p className={`w-4/5 py-2 pb-8 text-sm text-[#6B7280] ${line}`}>{tr("Long answer text")}</p>;
    case "number":
      return <p className={`w-1/2 py-2 text-sm text-[#6B7280] ${line}`}>{tr("Number")}</p>;
    case "multipleChoice":
      return (
        <div className="space-y-2">
          {q.options.map((o, i) => (
            <p key={i} className="flex items-center gap-3 text-sm text-[#1F2937]">
              <span className="h-4 w-4 rounded-full border-2 border-[#9CA3AF]" />
              {o}
            </p>
          ))}
        </div>
      );
    case "checkboxes":
      return (
        <div className="space-y-2">
          {q.options.map((o, i) => (
            <p key={i} className="flex items-center gap-3 text-sm text-[#1F2937]">
              <span className="h-4 w-4 rounded-sm border-2 border-[#9CA3AF]" />
              {o}
            </p>
          ))}
        </div>
      );
    case "dropdown":
      return (
        <div className="flex w-56 items-center justify-between rounded border border-[#D1D5DB] px-3 py-2 text-sm text-[#374151]">
          {tr("Select")}
          <ChevronDown size={18} />
        </div>
      );
    case "linearScale":
      return (
        <div className="flex justify-evenly">
          {Array.from({ length: Math.max(0, q.scaleMax - q.scaleMin + 1) }, (_, i) => (
            <span key={i} className="grid h-6 w-6 place-items-center rounded-full bg-[#F3F4F6] text-[10px] text-[#6B7280]">
              {q.scaleMin + i}
            </span>
          ))}
        </div>
      );
    case "date":
      return (
        <p className="flex items-center gap-2 text-sm text-[#9CA3AF]">
          <Calendar size={20} />
          {tr("Date picker")}
        </p>
      );
    case "time":
      return (
        <p className="flex items-center gap-2 text-sm text-[#9CA3AF]">
          <Clock size={20} />
          {tr("Time picker")}
        </p>
      );
    case "fileUpload":
      return (
        <div className="flex items-center justify-center gap-2 rounded border border-[#D1D5DB] p-4 text-sm text-[#9CA3AF]">
          <CloudUpload size={20} />
          {tr("File upload")}
        </div>
      );
    case "sectionHeader":
    case "sectionBreak":
      return <p className={`whitespace-pre-wrap text-sm ${q.content === "" ? "text-[#9CA3AF]" : "text-[#374151]"}`}>{q.content === "" ? tr("Text shown under the title") : q.content}</p>;
    case "imageBlock":
      return q.content === "" ? (
        <div className="flex w-full flex-col items-center rounded border border-[#D1D5DB] bg-[#F9FAFB] py-7">
          <ImagePlus size={28} className="text-[#6B7280]" />
          <span className="mt-2 text-sm text-[#374151]">{tr("Upload an image")}</span>
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={q.content} alt="" className="max-h-[200px] max-w-full rounded object-contain" />
      );
  }
}
