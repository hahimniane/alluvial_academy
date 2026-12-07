/**
 * Review mode exports (F-036 / F-037), ported from
 * lib/features/audit/services/admin_submissions_export_service.dart.
 */
import { orderResponseEntries } from "./formAnswerOrder.ts";
import { FlowPdf, wrapToWidth, type TextStyle } from "./pdfFlow.ts";
import { timestampMillis, type Submission } from "./adminSubmissions.ts";
import type { CellValue, Sheet } from "./xlsx.ts";

type Data = Record<string, unknown>;

export const NO_FORM_ID_BUCKET = "(No Form ID)";

export type ShiftSummary = { startMs: number; endMs: number };

export type ExportContext = {
  /** formId (or NO_FORM_ID_BUCKET) → selected submissions, newest first. */
  byForm: Map<string, Submission[]>;
  teacherNames: Record<string, string>;
  formTitles: Record<string, string>;
  shifts: Record<string, ShiftSummary>;
  labelsByForm: Record<string, Record<string, string>>;
  /** Question order per form (id → rank), from the template. */
  orderByForm: Record<string, Record<string, number>>;
};

/** Selected submissions by formId, each list newest first. */
export function groupSelectedByForm(selected: Submission[]): Map<string, Submission[]> {
  const out = new Map<string, Submission[]>();
  for (const sub of selected) {
    const key = sub.formId || NO_FORM_ID_BUCKET;
    const bucket = out.get(key);
    if (bucket) bucket.push(sub);
    else out.set(key, [sub]);
  }
  for (const list of out.values()) list.sort((a, b) => (b.submittedAtMs ?? 0) - (a.submittedAtMs ?? 0));
  return out;
}

/** Forms sorted by title (case-insensitive), as the export service did. */
export function sortedFormIds(byForm: Map<string, Submission[]>, titles: Record<string, string>): string[] {
  return [...byForm.keys()].sort((a, b) => {
    const ta = (titles[a] ?? a).toLowerCase();
    const tb = (titles[b] ?? b).toLowerCase();
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function exportFileBase(now: Date): string {
  return `admin_submissions_export_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 'EEE dd MMM HH:mm-HH:mm'. */
export function formatShiftSummary(shift: ShiftSummary): string {
  const s = new Date(shift.startMs);
  const e = new Date(shift.endMs);
  return `${DAYS[s.getDay()]} ${pad(s.getDate())} ${MONTHS[s.getMonth()]} ${pad(s.getHours())}:${pad(s.getMinutes())}-${pad(e.getHours())}:${pad(e.getMinutes())}`;
}

/** Curly quotes and replacement characters to ', whitespace collapsed. */
export function normalizeExportText(raw: string): string {
  return raw.replace(/�/g, "'").replace(/’/g, "'").replace(/`/g, "'").replace(/\s+/g, " ").trim();
}

/** Characters XML 1.0 forbids become spaces; capped at 32,000. */
export function excelSafeCellText(raw: string): string {
  const base = normalizeExportText(raw);
  if (!base) return "";
  let out = "";
  for (const ch of base) {
    const r = ch.codePointAt(0) ?? 0;
    const ok = r === 0x9 || r === 0xa || r === 0xd || (r >= 0x20 && r <= 0xd7ff) || (r >= 0xe000 && r <= 0xfffd) || (r >= 0x10000 && r <= 0x10ffff);
    out += ok ? ch : " ";
  }
  return out.length > 32000 ? `${out.slice(0, 32000)}…` : out;
}

/** Forbidden characters to '_', 31 characters, '_N' when the name is taken. */
export function sanitizeSheetName(rawName: string, existing: string[]): string {
  let name = rawName.trim() || "Sheet";
  name = name.replace(/[:\\/?*[\]]/g, "_");
  if (name.length > 31) name = name.slice(0, 31);
  const taken = new Set(existing.map((item) => item.toLowerCase()));
  let candidate = name;
  let counter = 1;
  while (taken.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    candidate = name.length + suffix.length > 31 ? name.slice(0, Math.max(0, 31 - suffix.length)) + suffix : name + suffix;
    counter += 1;
  }
  return candidate;
}

/** One answer as export text. */
export function formatExportValue(value: unknown): string {
  if (value === null || value === undefined) return "-";
  const ms = timestampMillis(value);
  if (ms !== null) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(formatExportValue).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Data)
      .map(([key, item]) => `${key}: ${formatExportValue(item)}`)
      .join(" | ");
  }
  return String(value);
}

export function reviewStatusForExport(data: Data): string {
  const status = data.reviewStatus === null || data.reviewStatus === undefined ? "" : String(data.reviewStatus).trim();
  return status || "not reviewed";
}

function submittedAtText(data: Data): string {
  const ms = timestampMillis(data.submittedAt ?? data.createdAt);
  return ms === null ? "" : formatDateTime(ms);
}

function shiftText(sub: Submission, shifts: Record<string, ShiftSummary>): string {
  if (!sub.shiftId) return "";
  const shift = shifts[sub.shiftId];
  return shift ? normalizeExportText(formatShiftSummary(shift)) : sub.shiftId;
}

function responsesOf(data: Data): Data {
  const value = data.responses ?? data.answers;
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
}

/** Answer keys (no "_" prefix) in question order; keys not on the template after, alphabetically. */
export function exportFieldKeys(subs: Submission[], order: Record<string, number>): string[] {
  const keys = new Set<string>();
  for (const sub of subs) for (const key of Object.keys(responsesOf(sub.data))) if (!key.startsWith("_")) keys.add(key);
  return [...keys].sort((a, b) => {
    const ra = Object.prototype.hasOwnProperty.call(order, a) ? order[a] : Number.POSITIVE_INFINITY;
    const rb = Object.prototype.hasOwnProperty.call(order, b) ? order[b] : Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

export function buildExportSheets(ctx: ExportContext): Sheet[] {
  const sheets: Sheet[] = [];
  const names: string[] = [];
  for (const formId of sortedFormIds(ctx.byForm, ctx.formTitles)) {
    const subs = ctx.byForm.get(formId) ?? [];
    if (subs.length === 0) continue;
    const name = sanitizeSheetName(ctx.formTitles[formId] ?? formId, names);
    names.push(name);
    const labels = ctx.labelsByForm[formId] ?? {};
    const keys = exportFieldKeys(subs, ctx.orderByForm[formId] ?? {});
    const headers = ["Teacher Name", "Email", "Submitted At", "Shift", ...keys.map((key) => excelSafeCellText(labels[key] ?? key)), "Status", "Admin Notes", "#", "Document ID"];
    const rows: CellValue[][] = subs.map((sub, index) => {
      const responses = responsesOf(sub.data);
      const uid = String(sub.data.userId ?? "");
      const shift = shiftText(sub, ctx.shifts);
      return [
        excelSafeCellText(ctx.teacherNames[uid] ?? uid),
        excelSafeCellText(String(sub.data.userEmail ?? "")),
        excelSafeCellText(submittedAtText(sub.data)),
        excelSafeCellText(shift || "-"),
        ...keys.map((key) => excelSafeCellText(Object.prototype.hasOwnProperty.call(responses, key) ? formatExportValue(responses[key]) : "-")),
        excelSafeCellText(reviewStatusForExport(sub.data).toUpperCase()),
        excelSafeCellText(String(sub.data.adminNote ?? "")),
        excelSafeCellText(String(index + 1)),
        excelSafeCellText(sub.id),
      ];
    });
    sheets.push({ name, headers: headers.map((header) => excelSafeCellText(header)), rows });
  }
  return sheets;
}

export type PdfStrings = {
  title: string;
  summary: string;
  generatedAt: string;
  submissions: string;
  submitted: string;
  shift: string;
  question: string;
  answer: string;
  form: string;
};

export function pdfStrings(locale: string): PdfStrings {
  const fr = locale.toLowerCase().startsWith("fr");
  return {
    title: fr ? "Export des soumissions selectionnees" : "Selected submissions export",
    summary: fr ? "Sommaire (cliquez pour aller à la section)" : "Summary (click to jump to section)",
    generatedAt: fr ? "Genere le" : "Generated at",
    submissions: fr ? "soumission(s)" : "submission(s)",
    submitted: fr ? "Soumis" : "Submitted",
    shift: "Shift",
    question: "Question",
    answer: fr ? "Reponse" : "Answer",
    form: fr ? "Formulaire" : "Form",
  };
}

const BLUE = "#1D4ED8";

export function buildExportPdf(ctx: ExportContext, locale: string, now: Date): FlowPdf {
  const s = pdfStrings(locale);
  const pdf = new FlowPdf(28);
  const formIds = sortedFormIds(ctx.byForm, ctx.formTitles).filter((id) => (ctx.byForm.get(id) ?? []).length > 0);
  const anchorOf = (index: number) => `form_section_${index}`;

  // Summary page(s).
  pdf.newPage();
  const titleLines: Array<[string, TextStyle]> = [
    [s.title, { size: 20, bold: true, color: BLUE }],
    [`${s.generatedAt}: ${formatDateTime(now.getTime())}`, { size: 11 }],
  ];
  pdf.boxedLines(titleLines, { x: pdf.margin, w: pdf.inner, pad: 14, fill: "#EAF2FF", gap: 16 });
  pdf.ensure(24);
  pdf.text(pdf.margin, pdf.y, s.summary, { size: 15, bold: true });
  pdf.y += 26;
  formIds.forEach((formId, index) => {
    const title = normalizeExportText(ctx.formTitles[formId] ?? formId);
    const count = ctx.byForm.get(formId)?.length ?? 0;
    const prefix = `${index + 1}. `;
    const indent = pdf.margin + 18;
    const lines = wrapToWidth(`${title} — ${count} ${s.submissions}`, 11, pdf.inner - 18);
    pdf.ensure(lines.length * 15 + 4);
    pdf.text(pdf.margin, pdf.y, prefix, { size: 11 });
    for (const line of lines) {
      pdf.text(indent, pdf.y, line, { size: 11, color: BLUE, underline: true });
      pdf.link(indent, pdf.y - 1, pdf.inner - 18, 15, anchorOf(index));
      pdf.y += 15;
    }
    pdf.y += 4;
  });

  // One section per form, each starting on its own page.
  formIds.forEach((formId, index) => {
    const title = normalizeExportText(ctx.formTitles[formId] ?? formId);
    const subs = ctx.byForm.get(formId) ?? [];
    const labels = ctx.labelsByForm[formId] ?? {};
    const order = ctx.orderByForm[formId] ?? {};
    pdf.newPage(title);
    pdf.anchor(anchorOf(index));
    pdf.bookmark(title, anchorOf(index));

    const position = `${index + 1}/${formIds.length}`;
    const headLines = wrapToWidth(`${s.form}: ${title}`, 15, pdf.inner - 70, true);
    const headHeight = FlowPdf.boxHeight(headLines.map((line) => [line, { size: 15, bold: true }]), 12);
    const top = pdf.y;
    pdf.fillRect(pdf.margin, top, pdf.inner, headHeight, "#F8FAFC", "#E2E8F0");
    headLines.forEach((line, i) => pdf.text(pdf.margin + 12, top + 12 + i * 19.5, line, { size: 15, bold: true }));
    pdf.textRight(pdf.margin + pdf.inner - 12, top + 14, position, { size: 10 });
    pdf.y = top + headHeight + 12;

    for (const sub of subs) {
      const uid = String(sub.data.userId ?? "");
      const teacher = normalizeExportText(ctx.teacherNames[uid] ?? uid);
      const metaWidth = pdf.inner - 24;
      const meta: Array<[string, TextStyle]> = [
        ...wrapToWidth(teacher, 12, metaWidth, true).map((line): [string, TextStyle] => [line, { size: 12, bold: true }]),
        ...wrapToWidth(`${s.submitted}: ${submittedAtText(sub.data)}`, 10, metaWidth).map((line): [string, TextStyle] => [line, { size: 10 }]),
        ...wrapToWidth(`${s.shift}: ${shiftText(sub, ctx.shifts)}`, 10, metaWidth).map((line): [string, TextStyle] => [line, { size: 10 }]),
      ];
      pdf.ensure(FlowPdf.boxHeight(meta, 10) + 40);
      pdf.boxedLines(meta, { x: pdf.margin, w: pdf.inner, pad: 10, fill: "#F3F4F6", stroke: "#D1D5DB", gap: 6 });

      const responses = responsesOf(sub.data);
      const entries = orderResponseEntries(responses, order).filter(([key]) => !key.startsWith("_"));
      for (const [key, value] of entries) {
        const label = normalizeExportText(labels[key] ?? key);
        const answer = normalizeExportText(formatExportValue(value));
        const width = pdf.inner - 16 - 16;
        const lines: Array<[string, TextStyle]> = [
          ...wrapToWidth(`${s.question}: ${label}`, 10, width, true).map((line): [string, TextStyle] => [line, { size: 10, bold: true, color: "#1F2937" }]),
          ...wrapToWidth(`${s.answer}: ${answer}`, 10, width).map((line): [string, TextStyle] => [line, { size: 10 }]),
        ];
        const height = FlowPdf.boxHeight(lines, 8);
        if (height <= pdf.bottom - pdf.margin) pdf.ensure(height);
        pdf.boxedLines(lines, { x: pdf.margin + 8, w: pdf.inner - 16, pad: 8, fill: "#FFFFFF", stroke: "#E5E7EB", gap: 6 });
      }
      pdf.y += 10;
    }
  });
  return pdf;
}
