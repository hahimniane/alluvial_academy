import test from "node:test";
import assert from "node:assert/strict";
import { toSubmission } from "../adminSubmissions.ts";
import {
  NO_FORM_ID_BUCKET,
  buildExportPdf,
  buildExportSheets,
  excelSafeCellText,
  exportFieldKeys,
  exportFileBase,
  formatExportValue,
  formatShiftSummary,
  groupSelectedByForm,
  reviewStatusForExport,
  sanitizeSheetName,
  sortedFormIds,
} from "../adminSubmissionsExport.ts";
import { pdfSafeText, wrapToWidth } from "../pdfFlow.ts";

const ts = (d: Date) => ({ toMillis: () => d.getTime() });

test("grouping and form order", () => {
  const subs = [
    toSubmission("a", { formId: "f1", submittedAt: ts(new Date(2026, 0, 1)) }),
    toSubmission("b", { formId: "f1", submittedAt: ts(new Date(2026, 0, 3)) }),
    toSubmission("c", {}),
  ];
  const byForm = groupSelectedByForm(subs);
  assert.deepEqual(byForm.get("f1")?.map((s) => s.id), ["b", "a"]);
  assert.deepEqual(byForm.get(NO_FORM_ID_BUCKET)?.map((s) => s.id), ["c"]);
  assert.deepEqual(sortedFormIds(byForm, { f1: "Zeta" }), [NO_FORM_ID_BUCKET, "f1"]);
});

test("value and text formatting match the export service", () => {
  assert.equal(formatExportValue(null), "-");
  assert.equal(formatExportValue(true), "Yes");
  assert.equal(formatExportValue(["a", 2]), "a, 2");
  assert.equal(formatExportValue({ k: "v", n: null }), "k: v | n: -");
  assert.equal(formatExportValue(ts(new Date(2026, 4, 9, 13))), "2026-05-09");
  assert.equal(excelSafeCellText("it’s  `fine`\u0001"), "it's 'fine' ");
  assert.equal(excelSafeCellText("x".repeat(32005)).length, 32001);
  assert.equal(reviewStatusForExport({}), "not reviewed");
  assert.equal(reviewStatusForExport({ reviewStatus: " Accepted " }), "Accepted");
  assert.equal(sanitizeSheetName("a/b:c", []), "a_b_c");
  assert.equal(sanitizeSheetName("Leave", ["leave"]), "Leave_1");
  assert.equal(sanitizeSheetName("x".repeat(40), ["x".repeat(31)]).length, 31);
  assert.equal(formatShiftSummary({ startMs: new Date(2026, 11, 7, 9, 5).getTime(), endMs: new Date(2026, 11, 7, 10, 0).getTime() }), "Mon 07 Dec 09:05-10:00");
  assert.equal(exportFileBase(new Date(2026, 0, 2, 3, 4, 5)), "admin_submissions_export_2026-01-02_03-04-05");
});

test("excel sheets: headers, question order, missing answers", () => {
  const sub1 = toSubmission("d1", {
    userId: "t1",
    userEmail: "t1@example.com",
    formId: "f1",
    submittedAt: ts(new Date(2026, 10, 2, 8, 30)),
    shiftId: "s1",
    reviewStatus: "rejected",
    adminNote: "Fixed",
    responses: { q_b: "two", q_a: "one", _meta: "hidden" },
  });
  const sub2 = toSubmission("d2", { userId: "t2", formId: "f1", responses: { q_a: "uno", extra: true } });
  const order = { q_b: 0, q_a: 1 };
  assert.deepEqual(exportFieldKeys([sub1, sub2], order), ["q_b", "q_a", "extra"]);
  const sheets = buildExportSheets({
    byForm: groupSelectedByForm([sub1, sub2]),
    teacherNames: { t1: "Amina Bah" },
    formTitles: { f1: "Leave: request" },
    shifts: { s1: { startMs: new Date(2026, 10, 2, 8).getTime(), endMs: new Date(2026, 10, 2, 9).getTime() } },
    labelsByForm: { f1: { q_a: "First question", q_b: "Second" } },
    orderByForm: { f1: order },
  });
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, "Leave_ request");
  assert.deepEqual(sheets[0].headers, ["Teacher Name", "Email", "Submitted At", "Shift", "Second", "First question", "extra", "Status", "Admin Notes", "#", "Document ID"]);
  assert.deepEqual(sheets[0].rows[0], ["Amina Bah", "t1@example.com", "2026-11-02 08:30", "Mon 02 Nov 08:00-09:00", "two", "one", "-", "REJECTED", "Fixed", "1", "d1"]);
  assert.deepEqual(sheets[0].rows[1], ["t2", "", "", "-", "-", "uno", "Yes", "NOT REVIEWED", "", "2", "d2"]);
});

test("pdf: summary links, one section per form, readable file", () => {
  const subs = [
    toSubmission("d1", { userId: "t1", formId: "f1", responses: { q: "Réponse longue ".repeat(200) } }),
    toSubmission("d2", { userId: "t1", formId: "f2", responses: { q: "ok" } }),
  ];
  const pdf = buildExportPdf(
    {
      byForm: groupSelectedByForm(subs),
      teacherNames: { t1: "Amina" },
      formTitles: { f1: "Alpha", f2: "Beta" },
      shifts: {},
      labelsByForm: {},
      orderByForm: {},
    },
    "fr",
    new Date(2026, 11, 6, 12, 0),
  );
  assert.ok(pdf.pages.length >= 3, "summary + Alpha (long, spans pages) + Beta");
  const pages = pdf.pageContents();
  assert.match(pages[0], /Export des soumissions selectionnees/);
  assert.match(pages[1], /Formulaire: Alpha/);
  assert.match(pages[1], /Alpha - 2/);
  assert.match(pages.at(-1) ?? "", /Formulaire: Beta/);
  const text = new TextDecoder("latin1").decode(pdf.bytes());
  assert.match(text, /^%PDF-1\.4/);
  assert.match(text, /\/Subtype \/Link/);
  assert.match(text, /\/Outlines/);
  assert.match(text, /%%EOF\n$/);
});

test("pdf text: Latin-1 kept, accents stripped beyond it, other scripts marked", () => {
  assert.equal(pdfSafeText("Élève café"), "Élève café");
  assert.equal(pdfSafeText("Erdős"), "Erdos");
  assert.equal(pdfSafeText("سلام"), "????");
  const lines = wrapToWidth("word ".repeat(50), 10, 100);
  assert.ok(lines.length > 5);
});
